"""Check a meal plan against saved shop and nutrition records, then publish it."""
import base64
import json
import re
import sys
from datetime import date, timedelta
from decimal import Decimal as D, ROUND_CEILING, ROUND_HALF_UP
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent
UNITS = {'g': ('g', 1), 'ml': ('ml', 1), 'pcs': ('pcs', 1),
         'dl': ('ml', 100), 'ss': ('ml', 15), 'ts': ('ml', 5)}
# Search compounds and trace statements too. Never infer safety from an empty label.
ALLERGENS = json.loads((ROOT / 'allergens.json').read_text(encoding='utf8'))

def check(ok, message):
    if not ok:
        raise ValueError(message)


def read(name, optional=False):
    p = ROOT / (name + '.json')
    if optional and not p.exists():
        return {}
    try:
        check(p.is_file() and p.stat().st_size <= 8000000, f'Check the size of {p.name}.')
        data = json.loads(p.read_text(encoding='utf8'), parse_float=D)
    except (ValueError, OSError, RecursionError):
        raise ValueError(f'Cannot read {p.name}. Check that it exists and contains valid JSON.')
    check(isinstance(data, dict), f'Use an object in {p.name}.')
    return data


def words(s, field, limit=160, empty=False):
    check(isinstance(s, str) and (empty or s.strip()) and len(s) <= limit and '\0' not in s,
          f'Check {field}. Use text up to {limit} characters.')
    return s.strip()


def number(n, field, low, high, whole=False):
    check(type(n) in (int, D) and low <= n <= high and (not whole or n == int(n)),
          f'Check {field}. Use a {"whole " if whole else ""}number from {low} to {high}.')
    return D(n)


def rounded(n):
    return int(D(n).to_integral_value(rounding=ROUND_HALF_UP))


def target(f):
    for key, choices in dict(country='no se other', goal='eat lose build keep', diet='all vegetarian vegan fish',
                             span='day week', time='quick any', money='less balanced varied').items():
        check(f[key] in choices.split(), f'Check {key} in the profile.')
    for k in ['place', 'shop', 'dislikes']:
        words(f[k], k, 300 if k == 'dislikes' else 60, True)
    check(re.fullmatch(r'[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}', f['language']), 'Check the language.')
    check(isinstance(f['allergies'], list) and all(x in ALLERGENS for x in f['allergies']), 'Check the allergy list.')
    number(f['people'], 'people', 1, 8, True)
    b = f['body']
    if b is None:
        return None
    age = number(b['age'], 'age', 18, 110, True)
    height = number(b['height'], 'height', 120, 230)
    kg = number(b['weight'], 'weight', 30, 350)
    check(b['sex'] in ('female', 'male') and b['active'] in ('low', 'some', 'very'), 'Check sex and activity.')
    bmi = kg / (height / 100) ** 2
    rest = 10 * kg + D('6.25') * height - 5 * age + (5 if b['sex'] == 'male' else -161)
    need = rest * D({'low': '1.4', 'some': '1.6', 'very': '1.8'}[b['active']])
    if f['goal'] == 'lose' and bmi >= 25:
        need -= min(500, need / 10)
    if f['goal'] == 'build':
        need += 250
    if bmi < D('18.5') or need < 1500:
        return None
    return rounded(need), rounded(kg * D('1.6' if f['goal'] == 'build' else '0.83'))


def cut_short(text):
    """A label saved before the whole text was kept: cut at the old 3000 characters, alone or as one source joined to
    another ('; '), or ending mid-word just short of it."""
    return any(len(part) == 3000 or 2990 <= len(part) < 3000 and re.search(r'[^\W_]$', part)
               for part in str(text or '').split('; '))


def record(item, key, records):
    if key not in item:
        return None
    code = words(item[key], key + ' id', 60)
    r = records.get(code)
    check(isinstance(r, dict) and r.get('id') == code, f'Unknown {key} id {code}. Use a saved id.')
    words(r['name'], key + ' name', 300)
    return r


def ingredient(item, f, products, facts, basket):
    product = record(item, 'product', products)
    fact = record(item, 'fact', facts)
    check(product or fact, 'Give each ingredient a product or fact id.')
    source = product or fact
    key = source['id']
    label = words(item.get('label', source['name']), 'ingredient name', 300)
    labels = [label, source['name']]
    if fact:
        labels.append(fact['name'])
    if product:
        check(f['country'] != 'other' and key.startswith(f['country'] + '-'), f'{key} is from another country.')
        check(product['available'] is True, f'{key} is unavailable.')
        labels.append(product['size'])
        labels.extend(words(product[k], k, 6000, True) for k in ('ingredients', 'allergens'))
    for a in f['allergies']:
        check(not re.search(ALLERGENS[a], ' '.join(labels), re.I), f'{key} mentions {a}. Replace it, including any traces.')
    if product and (f['allergies'] or f['diet'] != 'all' or f['dislikes'].strip()):
        # An empty or incomplete label is unknown, never safe, for an owner who leaves anything out. Without allergies a
        # pack plainly named as the one fresh food it was chosen for (marked plain) needs no label.
        check(not product.get('incomplete') and not any(cut_short(product[k]) for k in ('ingredients', 'allergens')),
              f'{key} has an incomplete ingredient list. Replace it.')
        labelled = product.get('declaration') is True or any(product[k].strip() for k in ('ingredients', 'allergens'))
        check(labelled or (not f['allergies'] and product.get('plain') is True), f'{key} has no ingredient list. Replace it.')
    check(item['unit'] in UNITS, f'Use g, ml, pcs, dl, ss or ts for {key}.')
    unit, scale = UNITS[item['unit']]
    amount = number(item['amount'], 'amount for ' + key, D('0.01'), 40000) * scale
    check(amount <= (24 if unit == 'pcs' else 3000) * f['people'], f'Check the portion of {key}. It is too large.')
    if product and product['unit'] is not None:
        check(unit == product['unit'], f'Use {product["unit"]} for {key} to match the pack.')
    grams = amount
    if unit == 'pcs':
        portions = fact['portions'] if fact else []
        piece = next((p for p in portions if re.match(r'^(stk\.?|stykke|stykk|piece|pcs|1 stk\.?)(\s|$)', p['name'], re.I)), None)
        if product and product.get('grams') and product.get('amount'):
            piece = dict(grams=product['grams'] / D(product['amount']))
        check(piece, f'For {key} use a fact with grams per piece or choose a pack in grams.')
        grams *= number(piece['grams'], 'grams per piece', 1, 5000)
    row = basket.setdefault(key, dict(product=product, label=label, unit=unit, amount=D(0)))
    if unit == 'pcs':
        row['piece'] = grams / amount
    if not product and {unit, row['unit']} == {'pcs', 'g'}:
        # A food known only from the table, counted in pieces in one meal and weighed in another: the list adds it up in grams.
        if row['unit'] == 'pcs':
            row.update(amount=row['amount'] * row['piece'], unit='g')
        row['amount'] += grams
    else:
        check(unit == row['unit'], f'Use the same unit for all of {key}.')
        row['amount'] += amount
    # Labels use 100 ml for liquids. Table values approximate 1 ml as 1 g.
    info = product and product.get('per100')
    if not info or any(info.get(k) is None for k in ['kcal', 'protein']):
        info = fact and fact.get('per100')
    check(info, f'Add a matching fact with calories and protein for {key}.')
    kcal = number(info['kcal'], key + ' kcal per 100', 0, 1000)
    protein = number(info['protein'], key + ' protein per 100', 0, 100)
    return (label, item['amount'], item['unit'], key), grams * kcal / 100, grams * protein / 100


def calculate(f, plan, products, facts, aim):
    try:
        start = date.fromisoformat(plan['start'])
        start + timedelta(days=6)
    except (ValueError, TypeError, OverflowError):
        raise ValueError('Give the first date as YYYY-MM-DD.')
    check(isinstance(plan['days'], list) and (len(plan['days']) in (1, 7) or (plan.get('partial') is True and 1 < len(plan['days']) < 7)), 'Plan one day or seven days.')
    basket, days, errors = {}, [], []
    for i, meals in enumerate(plan['days'], 1):
        check(isinstance(meals, list) and len(meals) == 5, f'Day {i} needs five meals in order.')
        day = []
        for j, meal in enumerate(meals, 1):
            name = words(meal['name'], 'meal name', 100)
            cook = words(meal['cook'], 'instructions', 900)
            left = words(meal.get('leftovers', ''), 'leftovers', 300, True)
            mins = int(number(meal['minutes'], 'minutes', 1, 24 if f['time'] == 'quick' else 480, True))
            check(isinstance(meal['items'], list) and 1 <= len(meal['items']) <= 24, f'Give {name} 1 to 24 ingredients.')
            items, kcal, protein = [], D(0), D(0)
            for item in meal['items']:
                try:
                    line, k, p = ingredient(item, f, products, facts, basket)
                except ValueError as err:
                    raise ValueError(f'Day {i}, meal {j}. {err}')
                items.append(line)
                kcal += k
                protein += p
            for allergy in f['allergies']:
                check(not re.search(ALLERGENS[allergy], ' '.join([name, cook, left]), re.I),
                      f'{name} mentions {allergy}.')
            check(0 < kcal <= 5000 * f['people'], f'Check the calories in {name}.')
            day.append(dict(name=name, cook=cook, left=left, mins=mins, items=items,
                            kcal=kcal / f['people'], protein=protein / f['people']))
        k, p = (sum(m[key] for m in day) for key in ('kcal', 'protein'))
        if aim and (k < 1500 or abs(k - aim[0]) > D('0.15') * aim[0]):
            errors.append(f'Day {i} has {rounded(k)} kcal per person. Stay within 15% of {aim[0]} and at least 1500 kcal.')
        elif aim and p < D('0.85') * aim[1]:
            errors.append(f'Day {i} has {rounded(p)} g protein per person. Aim for at least {aim[1]} g.')
        days.append((start + timedelta(days=i-1), day, rounded(k), rounded(p)))
    if errors:
        raise ValueError('\n'.join(errors))
    check(isinstance(plan['pantry'], list) and all(x in basket for x in plan['pantry']), 'Use only ingredient ids from this plan in pantry.')
    check(len(basket) <= 140, 'Reuse more foods. Choose at most 140 ingredients.')
    total, found = D(0), 0
    for key, row in basket.items():
        prod = row['product']
        row.update(have=key in plan['pantry'], packs=None, price=None)
        if not prod:
            continue
        words(prod['size'], 'pack description', 120, prod['amount'] is None)
        if prod['amount'] is None:
            continue
        check(prod['unit'] == row['unit'], f'Check the pack unit for {key}.')
        pack = number(prod['amount'], 'pack size', D('0.01'), 100000, row['unit'] == 'pcs')
        if prod.get('byWeight'):
            check(row['unit'] == 'g' and pack == 1000, 'Check the price per kg.')
            row.update(packs=row['amount'] / pack, left=0)
        count = row['packs'] or int((row['amount'] / pack).to_integral_value(rounding=ROUND_CEILING))
        check(count <= 1000, f'Too many packs of {key}. Check amounts.')
        row.update(packs=count, left=pack * count - row['amount'])
        if prod['price'] is not None and not row['have']:
            check(prod['currency'] == ('NOK' if f['country'] == 'no' else 'SEK'), f'Check currency for {key}.')
            row['price'] = (number(prod['price'], 'price', D('0.01'), 100000) * count).quantize(D('.01'), ROUND_HALF_UP)
            total += row['price']
            # Fresh food left in the last pack is waste; dry goods, oil and spices keep for later weeks.
            if row['left'] and not KEEPS.search(' '.join([row['label'], prod['name'], prod.get('aisle') or ''])):
                row['waste'] = (row['price'] * row['left'] / (pack * count)).quantize(D('.01'), ROUND_HALF_UP)
            found += 1
    return days, basket, total, found


KEEPS = re.compile(r'potet|potatis|potato|\bløk|\blök|onion|rødløk|rödlök|gulrot|morot|carrot|eple|äpple|apple|sitron|citron|lemon|salt|pepper|peppar|krydder|krydda|spice|kanel|olje|olja|oil|eddik|vinäger|vinegar|soya|soja|sukker|socker|sugar|honning|honung|honey|mel\b|mjöl|flour'
                   r'|ris\b|rice|pasta|spaghetti|nudler|nudlar|noodles|havregryn|oats|müsli|musli|bulgur|couscous|quinoa|linser|bönor|bønner|hermetisk|konserv|tomater knuste|frys|fryst|frozen'
                   r'|tørr|torr|dry|nøtter|nötter|nuts|mandler|mandlar|frø|frön|seeds|buljong|kraft|stock|sennep|senap|mustard|majones|ketchup|saus|sås|sauce|tortilla|knekkebrød|knäckebröd', re.I)


# English, Norwegian Bokmål and Swedish, in that order.
TEXT = {
    'progress': ('{} of 7 days ready', '{} av 7 dager klare', '{} av 7 dagar klara'),
    'open': ('Open at {}', 'Åpne hos {}', 'Öppna hos {}'),
    'checked': ('Price checked', 'Pris sjekket', 'Pris kontrollerat'),
    'number': ('Product number', 'Varenummer', 'Varunummer'),
    'copyNumber': ('Copy', 'Kopier', 'Kopiera'),
    'day': ('Tomorrow', 'I morgen', 'I morgon'),
    'week': ('Your week', 'Uken din', 'Din vecka'),
    'people': ('Servings', 'Porsjoner', 'Portioner'),
    'meals': ('Meals', 'Måltider', 'Måltider'),
    'shopping': ('Shopping', 'Handleliste', 'Inköpslista'),
    'cook': ('Cook', 'Lag maten', 'Laga maten'),
    'slots': ('Breakfast|Morning snack|Lunch|Afternoon snack|Dinner',
              'Frokost|Mellommåltid|Lunsj|Ettermiddagsmat|Middag',
              'Frukost|Mellanmål|Lunch|Eftermiddagsmål|Middag'),
    'days': ('Mon Tue Wed Thu Fri Sat Sun', 'Man Tir Ons Tor Fre Lør Søn', 'Mån Tis Ons Tor Fre Lör Sön'),
    'swap': ('Swap this meal', 'Bytt måltid', 'Byt måltid'),
    'like': ('I liked this', 'Dette likte jeg', 'Det här gillade jag'),
    'cheap': ('Make it cheaper', 'Gjør det billigere', 'Gör det billigare'),
    'more': ('Plan the whole week', 'Planlegg hele uken', 'Planera hela veckan'),
    'less': ('Plan tomorrow', 'Planlegg morgendagen', 'Planera morgondagen'),
    'have': ('I have this', 'Dette har jeg', 'Det här har jag'),
    'pantry': ('Already at home', 'Har hjemme', 'Finns hemma'),
    'need': ('Need', 'Trenger', 'Behöver'),
    'left': ('left over', 'til overs', 'över'),
    'check': ('Check the package', 'Sjekk pakken', 'Kontrollera förpackningen'),
    'serves': ('For {}', 'Til {}', 'För {}'),
    'take': ('You need', 'Du trenger', 'Du behöver'),
    'method': ('How to make it', 'Slik gjør du', 'Så gör du'),
    'warning': ('Check every label for allergens and traces before eating.',
                'Sjekk alle pakker for allergener og spor før du spiser.',
                'Kontrollera alla förpackningar för allergener och spår innan du äter.'),
    'copy': ('Copy unticked items', 'Kopier det som gjenstår', 'Kopiera det som återstår'),
    'missing': ('Price unavailable', 'Pris mangler', 'Pris saknas'),
    'prices': ('prices found', 'priser funnet', 'priser hittade'),
    'cost': ('Still to buy', 'Gjenstår å kjøpe', 'Kvar att köpa'),
    'pricesources': ('Price sources for your country', 'Priskilder for landet ditt', 'Priskällor för ditt land'),
    'inuse': ('in use', 'i bruk', 'används'),
    'allowed': ('may be used after a check', 'kan brukes etter en sjekk', 'kan användas efter en kontroll'),
    'notallowed': ('not used', 'brukes ikke', 'används inte'),
    'waste': ('Fresh food left over after the plan', 'Fersk mat til overs etter planen', 'Färsk mat över efter planen'),
    'nowaste': ('No fresh food left over', 'Ingen fersk mat til overs', 'Ingen färsk mat över'),
    'partial': ('Known prices only', 'Bare kjente priser', 'Bara kända priser'),
    'different': ('Names, pack sizes and prices are from {} and may differ at {}.',
                  'Navn, pakningsstørrelser og priser er fra {} og kan være annerledes hos {}.',
                  'Namn, förpackningsstorlekar och priser kommer från {} och kan skilja sig hos {}.'),
    'generic': ('No local shop prices available.', 'Ingen lokale butikkpriser tilgjengelig.', 'Inga lokala butikspriser tillgängliga.'),
    'misc': ('Other groceries', 'Andre varer', 'Övriga varor'),
    'estimate': ('Estimates per person', 'Anslag per person', 'Uppskattning per person'),
    'sources': ('Nutrition estimates based on', 'Næringsinnhold beregnet fra', 'Näringsvärden beräknade från'),
    'from': ('Pack prices', 'Pakkepriser', 'Förpackningspriser'),
    'protein': ('g protein', 'g protein', 'g protein'),
    'price': ('per pack', 'per pakke', 'per förpackning'),
    'pcs': ('pcs', 'stk.', 'st'),
    'ss': ('tbsp', 'ss', 'msk'),
    'ts': ('tsp', 'ts', 'tsk'),
    'for': ('Amounts for', 'Mengder til', 'Mängder för'),
    'aim': ('Daily energy and minimum protein', 'Energi og minste mengde protein per dag', 'Energi och minsta mängd protein per dag'),
    'ordinary': ('Balanced meals without personal targets', 'Balanserte måltider uten personlige mål', 'Balanserade måltider utan personliga mål'),
    'better': ('Eating better without a calorie deficit', 'Spis bedre uten kaloriunderskudd', 'Ät bättre utan kaloriunderskott')
}

STYLE = """
.food{max-width:860px;margin:auto;font:16px/1.45 system-ui,sans-serif;color:var(--fg,#202722);overflow-wrap:anywhere}
.food *{box-sizing:border-box}.food h1,.food h2,.food h3,.food p{margin:0}.food h1{font-size:clamp(24px,5vw,32px);letter-spacing:-.04em}
.food h2{font-size:18px}.food h3{font-size:16px}.food small,.food .note{font-size:13px;color:var(--muted,#59665e)}
.food header,.strip,.actions,.nutrients,.metric,.line,.actions button{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.food header,.strip,.line{justify-content:space-between}.food header{padding:9px 2px 15px}
.food .tag,.food h3{color:var(--on,#127454);font-weight:650}.food .tag{font-size:12px;letter-spacing:.07em;text-transform:uppercase}
.food button,.food nav label,.dates label,.food summary,.food .item{cursor:pointer}
.food button,.food nav label,.dates label{font:inherit;font-size:14px;font-weight:600;min-height:42px;padding:9px 12px;border-radius:12px}
.food button,.food article,.food aside,.groceries,.food nav,.dates{background:var(--card,#fff);border:1px solid var(--line,#d9e1db);color:inherit}
.food article,.food aside,.groceries,.food nav,.dates{border-radius:16px}.food article,.food aside{padding:16px}
.food nav,.dates{display:grid;grid-template-columns:repeat(3,1fr);text-align:center;padding:4px;gap:3px;margin-bottom:12px}
.food nav{position:sticky;top:0;z-index:2;box-shadow:0 3px 8px #00000008}.dates{grid-template-columns:repeat(7,1fr)}
.dates label{padding:7px 0;font-size:12px}.dates b{display:block;font-size:16px}
.food .switch{position:absolute;opacity:0;width:1px;height:1px;padding:0;margin:0}
.food button:hover,.food nav label:hover,.dates label:hover,.food summary:hover{color:var(--on,#127454);border-color:currentColor}
.food section,.food .day,#shopping:checked~.dates{display:none}
#meals:checked~.meals,#shopping:checked~.shopping,#cook:checked~.cook{display:block}
.food .nutrients,.food .strip,.food .alert{border-radius:16px;padding:14px;margin:0 0 12px;background:var(--on-bg,#e4f4eb)}
.food .nutrients{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px}.metric{flex-wrap:nowrap;font-variant-numeric:tabular-nums}
.metric b{font-size:20px;letter-spacing:-.03em}.metric small{display:block}.metric svg{width:42px;height:42px;flex-shrink:0}
.food .wide{grid-column:1/-1}.food .alert,.food .warn{color:var(--warn,#8c5200)}.food .alert{background:var(--card,#fff);border:1px solid currentColor}
.food .grid{display:grid;gap:10px}.food .grid article{display:flex;flex-direction:column;gap:7px}
.food .grid .actions{margin-top:auto;padding-top:6px}.food .actions button{background:none;font-size:13px;padding:7px 10px}
.food .actions button:first-child,.food .primary{color:var(--on,#127454);background:var(--on-bg,#e4f4eb);border-color:transparent}
.food footer,.food .note,.food .sources{margin:14px 0}.food .recipe{margin-top:10px}.recipe summary{font-size:17px;font-weight:600}
.recipe p,.steps p{white-space:pre-line}.recipe ul{padding-left:20px}.recipe li{padding:3px 0}
.food .strip b{font-size:22px}.food .strip small{display:block}.food .aisle{margin:20px 0 6px 4px}
.food .entry{padding:14px}.entry+.entry{border-top:1px solid var(--line,#d9e1db)}
.item{display:grid;align-items:center;grid-template-columns:24px 52px 1fr;gap:10px;min-height:50px}
.food .item input{width:21px;height:21px;margin:0;accent-color:var(--on,#127454)}
.item img,.item i{width:52px;height:52px;border-radius:12px;object-fit:contain;background-color:#fff}
.item i,.ing i{background-color:#fff;background-size:contain;background-position:center;background-repeat:no-repeat}
.ing{list-style:none;padding:0;margin:6px 0 12px}.ing li{display:grid;grid-template-columns:40px 1fr;gap:10px;align-items:center;padding:4px 0}.ing i{width:40px;height:40px;border-radius:9px;display:grid;place-items:center;background-color:var(--on-bg,#e4f4eb);color:var(--on,#127454);font:600 15px system-ui}.ing .from{display:block}.ing .from{color:var(--muted,#5d646f);font-size:13px}
.method{padding-left:22px;margin:6px 0 10px}.method li{padding:4px 0}.recipe h3{font-size:14px;margin:14px 0 2px}.recipe .facts{display:block;margin-top:6px}.warn{margin-left:6px}
.item i{display:grid;place-items:center;background-color:var(--on-bg,#e4f4eb);color:var(--on,#127454);font:600 20px system-ui}
.item input:checked~span{text-decoration:line-through;color:var(--muted,#59665e)}
.item small,.food .block{display:block}.food .foot{margin:7px 0 0 34px}.food .foot button{font-size:13px;padding:7px 10px}
.food .sources{font-size:13px;color:var(--muted,#59665e)}.food .sources a{display:block}
@media(min-width:680px){.food .grid{grid-template-columns:1fr 1fr}.grid article:last-child{grid-column:1/-1}.item{grid-template-columns:28px 62px 1fr}.item img,.item i{width:62px;height:62px}.food .entry{display:grid;grid-template-columns:1.25fr 1fr;gap:18px}.food .foot{margin:0}}
@media(max-width:390px){.food nav label{padding:10px 2px}.food .nutrients{padding:10px;gap:6px}.metric svg{width:30px}.metric b{font-size:17px}.food .metric{gap:4px}}
"""


def esc(value):
    return escape(str(value), quote=True)


def photo(prod):
    """A small picture of the product as a data address, or ''."""
    filename = prod and prod.get('picture')
    if not filename or not re.fullmatch(r'[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)', filename):
        return ''
    path = ROOT / 'pictures' / filename
    try:
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 60000:
            return ''
        data = path.read_bytes()
    except OSError:
        return ''
    mime = path.suffix[1:].replace('jpg', 'jpeg')
    return f'data:image/{mime};base64,{base64.b64encode(data).decode()}'


def render(f, days, basket, total, found, aim, facts, partial=False):
    language = f['language']
    lang = language.split('-')[0].lower()
    index = 1 if lang in ('nb', 'no', 'nn') else 2 if lang == 'sv' else 0
    t = {key: row[index] for key, row in TEXT.items()}
    week, start = len(days) > 1, days[0][0]
    n = sum(not row['have'] for row in basket.values())
    currency = 'NOK' if f['country'] == 'no' else 'SEK'

    def num(x):
        return str(x).replace('.', ',') if index else str(x)

    def amount(value, unit):
        s = format(D(value).normalize(), 'f')
        return f'{num(s)} {t.get(unit, unit)}'

    shared = {}

    def pic(key):
        return shared.setdefault(key, len(shared))

    def say(key, what=''):
        return f'<button data-say="{esc(t[key] + what)}">{t[key]}</button>'

    def switch(group, key, label, first):
        controls.append(f'<input class="switch" type="radio" name="{group}" id="{key}" data-keep="{start}-{key}"{" checked" if first else ""}>')
        css.append(f'#{key}:checked~* label[for="{key}"]{{background:var(--on-bg,#e4f4eb);color:var(--on,#127454)}}'
                   f'#{key}:focus-visible~* label[for="{key}"]{{outline:2px solid var(--on,#127454)}}')
        return f'<label for="{key}">{label}</label>'

    controls, css, tabs, dates, meals, recipes = [], [STYLE], [], [], [], []
    for k in ('meals', 'shopping', 'cook'):
        tabs.append(switch('tab', k, t[k] + (f' · {n}' if k == 'shopping' else ''), k == 'meals'))
    for i, (day, menu, kcal, protein) in enumerate(days):
        if week:
            dates.append(switch('date', f'd{i}', f'{t["days"].split()[day.weekday()]}<b>{day.day}</b>', i == 0))
            css.append(f'#d{i}:checked~section .day{i}{{display:block}}')
        else:
            css.append('.food .day0{display:block}')
        opening = f'<div class="day day{i}">'
        meals.append(opening + '<div class="nutrients">')
        recipes.append(opening + f'<p class="note">{t["for"]} {f["people"]}</p>')
        for j, (value, unit) in enumerate(((kcal, 'kcal'), (protein, t['protein']))):
            ring, goal = '', ''
            if aim:
                arc = min(100, rounded(100 * value / aim[j]))
                ring = ('<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke-width="4">'
                        '<circle cx="20" cy="20" r="15.915" stroke="var(--line,#cddcd3)"/>'
                        f'<circle cx="20" cy="20" r="15.915" stroke="var(--on,#127454)" stroke-linecap="round" stroke-dasharray="{arc} 100" transform="rotate(-90 20 20)"/></svg>')
                goal = ' / ' + str(aim[j])
            meals.append(f'<div class="metric">{ring}<div><b>{value}</b>{goal}<small>{unit}</small></div></div>')
        caption = t['estimate'] + (' · ' + t['aim'] if aim else '')
        meals.append(f'<small class="wide">{caption}</small></div><div class="grid">')
        for j, m in enumerate(menu):
            name, slot, mins = esc(m['name']), t['slots'].split('|')[j], m['mins']
            what = f' · {day} · {slot} · {m["name"]}'
            meals.append(f'<article><div class="line"><b class="tag">{slot}</b><small>{mins} min</small></div>'
                         f'<h2>{name}</h2><small>{rounded(m["kcal"])} kcal · {rounded(m["protein"])} {t["protein"]}</small>'
                         f'<details class="steps" data-keep="{day}-steps{j}"><summary>{t["cook"]}</summary><p>{esc(m["cook"])}</p><small>{esc(m["left"])}</small></details>'
                         f'<div class="actions">{say("swap", what)}{say("like", what)}</div></article>')
            # One recipe for each planned meal: what to take from the shopping list, then the steps in order.
            def ingredient_line(label, q, unit, key):
                prod = basket.get(key, {}).get('product')
                what = esc(prod['name']) + (f' <small>{esc(prod["size"])}</small>' if prod.get('size') else '') if prod else ''
                own = f'<span class="from">{what}</span>' if what else ''
                return (f'<li><i class="p{pic(key)}" aria-hidden="true">{esc(label[:1].upper())}</i>'
                        f'<span><b>{amount(q, unit)}</b> {esc(label)}{own}</span></li>')
            ingredients = ''.join(ingredient_line(*x) for x in m['items'])
            steps = [x.strip(' -•\t') for x in re.split(r'\n+|(?<=[.!?])\s+(?=[A-ZÆØÅÄÖ])', m['cook']) if x.strip(' -•\t')]
            method = ''.join(f'<li>{esc(x)}</li>' for x in steps)
            left = f'<p class="note">{esc(m["left"])}</p>' if m['left'] else ''
            recipes.append(f'<article class="recipe"><details data-keep="{day}-recipe{j}"{" open" if not j else ""}>'
                           f'<summary>{slot} · {name} <small>{mins} min</small></summary>'
                           f'<small class="facts">{t["serves"].format(f["people"])} · {rounded(m["kcal"])} kcal · {rounded(m["protein"])} {t["protein"]}</small>'
                           f'<h3>{t["take"]}</h3><ul class="ing">{ingredients}</ul>'
                           f'<h3>{t["method"]}</h3><ol class="method">{method}</ol>{left}</details></article>')
        meals.append('</div></div>')
        recipes.append('</div>')

    groups, pantry, sources, shops, pictures = {}, [], {}, {}, []
    direct_shops = set()
    for key, row in basket.items():
        prod, packs, price = row['product'], row['packs'], row['price']
        name = esc(prod['name'] if prod else row['label'])
        quantity = amount(row['amount'], row['unit'])
        warning = '' if prod and prod['ingredients'].strip() else f'<small class="warn">{t["check"]}</small>'
        if prod:
            sources[key] = prod
        if row['have']:
            pantry.append(f'<li>{name} · {quantity} {warning}</li>')
            continue
        if prod:
            shop = words(prod['shop'], 'shop')
            if prod.get('kassal') or shop in ('SPAR', 'MENY', 'Joker'):
                direct_shops.add(shop)
            shops.setdefault(shop, set()).add(words(prod['at'], 'date')[:10])
        aisle = (prod and prod.get('aisle')) or t['misc']
        pack = f'{packs} × {esc(prod["size"])}' if packs else quantity
        if prod and prod.get('byWeight'):
            pack = f'{quantity} ({num(prod["price"])} {currency}/kg)'
        elif price and packs > 1:
            pack += f' ({num((price / packs).quantize(D(".01")))} {currency} {t["price"]})'
        left = f' · {amount(row["left"], row["unit"])} {t["left"]}' if packs and row['left'] else ''
        money = f'{num(price)} {currency}' if price else t['missing']
        attr = f' data-price="{price}"' if price else ''
        icon = f'<i class="p{pic(key)}">{esc((prod["name"] if prod else row["label"])[0].upper())}</i>'
        if prod and prod.get('picture'):
            pictures.append((pic(key), prod))
        details = ''
        if prod:
            if prod.get('promotion'):
                details += f'<small class="block">{esc(prod["promotion"])}</small>'
            if prod.get('kassal'):
                details += f'<small class="block">Kassalapp · {t["checked"]} {esc(prod["at"][:10])}</small>'
            ean = str(prod.get('ean', ''))
            if re.fullmatch(r'[0-9]{8,14}', ean):
                area = 'ean-' + str(len(sources))
                details += (f'<small class="block">{t["number"]} (EAN) <span id="{area}">{ean}</span> '
                            f'<button data-copy="{area}">{t["copyNumber"]}</button></small>')
            if (prod.get('url') or '').startswith('https://'):
                details += f'<small class="block"><a href="{esc(prod["url"])}">{t["open"].format(esc(shop))}</a></small>'
        groups.setdefault(aisle, []).append(
            f'<div class="entry"><label class="item"><input type="checkbox" data-keep="{start}-{esc(key)}-{packs or row["amount"]}"{attr}>'
            f'{icon}<span><b>{name}</b><small>{pack} · {money}</small></span></label>'
            f'<div class="line foot"><div><small>{t["need"]} {quantity}{left}</small>{warning}{details}</div>'
            f'{say("have", " · " + (prod["name"] if prod else row["label"]) + " (" + key + ")")}</div></div>')
    waste = sum((row.get('waste') or D(0)) for row in basket.values() if not row['have'])
    worst = sorted((r for r in basket.values() if r.get('waste') and not r['have']), key=lambda r: -r['waste'])[:3]
    if found:
        share = f' ({rounded(waste * 100 / total)} %)' if total else ''
        what = ', '.join(f'{esc(r["label"])} {amount(r["left"], r["unit"])}' for r in worst)
        waste_line = (f'<p class="waste"><small>{t["waste"]}: <b>{num(waste)} {currency}</b>{share}'
                      f'{" · " + what if what else ""}</small></p>' if waste > 0 else f'<p class="waste"><small>{t["nowaste"]}</small></p>')
    else:
        waste_line = ''
    shopping = [f'<div class="strip"><div><small>{t["cost"]}</small>']
    if found:
        shopping.append(f'<b><span data-total>{num(total)}</span> {currency}</b>')
        if found < n:
            shopping.append(f'<small>{t["partial"]}</small>')
    shopping.append(f'<small>{found} / {n} {t["prices"]}</small></div><div><b data-done>0 / {n}</b>'
                    f'<small>{t["shopping"]}</small></div></div>')
    shopping.append(waste_line)
    if not shops and n:
        shopping.append(f'<p class="note">{t["generic"]}</p>')
    for shop, stamps in shops.items():
        shopping.append(f'<p class="note">{t["from"]} · {esc(shop)} · {esc(", ".join(sorted(stamps)))}</p>')
        if shop not in direct_shops and f['shop'].casefold() not in ('', 'any shop', shop.casefold()):
            shopping.append(f'<p class="note">{t["different"].format(esc(shop), esc(f["shop"]))}</p>')
    if n:
        shopping.append(f'<div class="actions"><button data-copy="list">{t["copy"]}</button>{say("cheap")}</div>')
    shopping.append('<div id="list">')
    for aisle, entries in sorted(groups.items()):
        shopping.append(f'<h3 class="aisle">{esc(aisle)}</h3><div class="groceries">{"".join(entries)}</div>')
    shopping.append('</div>')
    if pantry:
        shopping.append(f'<aside><h2>{t["pantry"]}</h2><ul>{"".join(pantry)}</ul></aside>')
    for fact in facts:
        sources[fact['id']] = fact
    links = []
    for r in sources.values():
        label = esc(r['name'] + ' · ' + (r.get('source') or r.get('shop') or ''))
        url = r.get('url') or ''
        links.append(f'<a href="{esc(url)}">{label}</a>' if url.startswith('https://') else f'<span class="block">{label}</span>')
    # Price sources for the owner's country, as the planner checked them, and what their robots.txt allows.
    try:
        found = json.loads((ROOT / 'found-sources.json').read_text('utf-8'))
        rows = []
        for src in found.get('sources', [])[:30]:
            url, name = str(src.get('url', '')), esc(str(src.get('name', ''))[:80])
            state = t['inuse'] if src.get('ready') else t['allowed'] if src.get('allowed') else t['notallowed']
            why = esc(str(src.get('why', ''))[:60])
            link = f'<a href="{esc(url)}">{name}</a>' if url.startswith('https://') else name
            rows.append(f'<li>{link} <small>· {state} · {why}</small></li>')
        if rows:
            links.append(f'<p><b>{t["pricesources"]}</b></p><ul>{"".join(rows)}</ul>')
    except (OSError, ValueError, AttributeError):
        pass
    period = start.strftime('%d.%m') + (' – ' + days[-1][0].strftime('%d.%m') if week else '')
    notice = ''
    if f['body'] and not aim:
        notice = t['ordinary']
    elif f['goal'] == 'lose' and (not aim or f['body']['weight'] * 10000 < 25 * f['body']['height'] ** 2):
        notice = t['better']
    if f['allergies']:
        notice += ' ' + t['warning']
    alert = f'<p class="alert">{notice}</p>' if notice else ''
    if partial:
        alert += f'<p class="note">{t["progress"].format(len(days))}</p>'
    chooser = f'<div class="dates">{"".join(dates)}</div>' if week else ''
    html = (f'<style>{"".join(css)}</style><main class="food" lang="{esc(language)}">'
            f'<header><div><small class="tag">{period} · {t["people"]} {f["people"]}</small>'
            f'<h1>{t["week" if week else "day"]}</h1></div>{say("less" if week else "more")}</header>{alert}'
            f'{"".join(controls)}<nav>{"".join(tabs)}</nav>{chooser}'
            f'<section class="meals">{"".join(meals)}<footer class="actions">{say("cheap")}</footer></section>'
            f'<section class="shopping">{"".join(shopping)}</section><section class="cook">{"".join(recipes)}</section>'
            f'<details class="sources"><summary>{t["sources"]}</summary>{"".join(links)}</details></main>')
    # Add images only while the whole page stays within the frame budget.
    size = len(html.encode("utf-8-sig"))
    check(size < 900000, 'Shorten the recipes so the page fits.')
    # Each picture once, as a style the shopping list and the recipes share.
    rules = []
    for n, prod in pictures:
        image = photo(prod)
        if image and size + len(image) < 900000:
            rules.append(f'i.p{n}{{background:#fff url({image}) center/contain no-repeat content-box;color:transparent;padding:4px;box-sizing:border-box}}')
            size += len(image) + 40
    if rules:
        html = html.replace('</main>', f'<style>{"".join(rules)}</style></main>', 1)
    return html


def main(products=None, facts=None, plan_name='plan', out=None):
    f, plan = read('profile'), read(plan_name)
    if products is None:
        products, facts = read('products', True), read('facts', True)
    aim = target(f)
    days, basket, total, found = calculate(f, plan, products, facts, aim)
    used = {x['fact'] for day in plan['days'] for meal in day for x in meal['items'] if 'fact' in x}
    page = render(f, days, basket, total, found, aim, [facts[k] for k in sorted(used)], plan.get('partial'))
    out = out or ROOT.parent / 'page.html'
    tmp = ROOT / 'page.tmp'
    tmp.unlink(missing_ok=True)
    with tmp.open('x', encoding='utf-8-sig', newline='') as stream:
        stream.write(page)
    tmp.replace(out)
    n = sum(not row['have'] for row in basket.values())
    money = f' Known pack cost: {total:.2f} {"NOK" if f["country"] == "no" else "SEK"}.' if found else ''
    print(f'{len(days)} day(s), {n} shopping items, {found}/{n} prices.{money}')
    print('Per person (kcal, g protein): ' + ', '.join(f'{k}/{p}' for _, _, k, p in days))
    if aim:
        print(f'Daily estimate: {aim[0]} kcal, minimum {aim[1]} g protein.')


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        if isinstance(error, KeyError):
            message = f'Missing field {str(error)[:80]}.'
        elif isinstance(error, ValueError) and not isinstance(error, UnicodeError):
            message = str(error)
        elif isinstance(error, OSError):
            message = 'Cannot save the page. Check the working folder.'
        else:
            message = 'Check the plan, profile and saved records for missing or invalid values.'
        for i, line in enumerate(message.splitlines()[:7], 1):
            print(f'{i}. {line[:250]}'.encode('utf8', 'replace').decode())
        sys.exit(1)
