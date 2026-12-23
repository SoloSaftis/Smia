"""Read wishes and portion a live plan. The shop and nutrition records are read-only."""
import contextlib
import io
import json
import math
import os
import re
import sys
from datetime import date, timedelta
from pathlib import Path

sys.dont_write_bytecode = True
import make

DEFAULT = dict(country='other', language='en', place='', shop='', goal='eat', body=None,
               people=1, allergies=[], dislikes='', diet='all', money='balanced', time='quick', span='day')
EMPTY = dict(span=None, want=[], avoid=[], swap=None, cheaper=False, have=[], liked=[], fresh=False)


def load(name):
    path = Path(name + '.json')
    if not path.exists():
        return {}
    make.check(path.stat().st_size <= 8000000, 'Check the size of ' + path.name)
    data = json.loads(path.read_text(encoding='utf8'))
    make.check(isinstance(data, dict), 'Expected an object in ' + path.name)
    return data


def save(name, data):
    temp = Path(name + '.tmp')
    temp.unlink(missing_ok=True)
    with temp.open('x', encoding='utf8') as stream:
        json.dump(data, stream, ensure_ascii=False, allow_nan=False, indent=1)
    temp.replace(name + '.json')


def tomorrow():
    """The owner's tomorrow. Smia gives it, once for each request: the clock in here may be on another time zone."""
    given = os.environ.get('SMIA_TOMORROW')
    return date.fromisoformat(given).isoformat() if given else (date.today() + timedelta(days=1)).isoformat()


def portions(item, snack=False):
    """Rounded amounts for a single serving, or additional snack servings."""
    amount = item['amount']
    low, high = item['min'], item['max']
    if item['unit'] == 'pcs':
        step = 1
    else:
        step = 25 if amount >= 100 else 5 if amount >= 15 else 1
    lo, hi = math.ceil(max(low, .55 * amount) / step), math.floor(min(high, (3 if snack else 2) * amount) / step)
    if lo > hi:
        options = [amount]
    else:
        options = [n * step for n in range(lo, hi + 1)]
    return options


def wishes(data):
    make.check(isinstance(data, dict) and data.keys() <= EMPTY.keys(), 'Check the meal wishes.')
    w = {**EMPTY, **data}
    make.check(w['span'] in (None, 'day', 'week'), 'Choose a day or week.')
    for k in ('cheaper', 'fresh'):
        make.check(type(w[k]) is bool, 'Use true or false for ' + k)
    for k in ('want', 'avoid', 'have', 'liked'):
        make.check(isinstance(w[k], list) and all(isinstance(x, str) and x.strip() for x in w[k]),
                   'Give a list of words for ' + k)
    s = w['swap']
    if s is not None:
        make.check(isinstance(s, dict) and type(s.get('day')) is int and 1 <= s['day'] <= 7
                   and type(s.get('meal')) is int and 0 <= s['meal'] < 5, 'Choose a day and a meal to swap.')
    return w


def parse(text, state):
    text = text.strip()
    parts = text.split(' · ')
    head = parts[0].casefold().rstrip('.!?')
    buttons = make.TEXT
    for n in range(3):
        if len(parts) == 1:
            for action, wish in [('cheap', dict(cheaper=True)), ('more', dict(span='week')), ('less', dict(span='day'))]:
                if head == buttons[action][n].casefold():
                    return wish
        elif len(parts) >= 2 and head == buttons['have'][n].casefold():
            match = re.fullmatch(r'(.+) \(([^()]+)\)', ' · '.join(parts[1:]))
            if match:
                name, code = match.groups()
                for k, ref in state.get('links', {}).items():
                    if code in ref.values():
                        return dict(have=[k])
                return dict(have=[name])
        elif len(parts) == 4 and parts[3].strip() and parts[2] in buttons['slots'][n].split('|'):
            try:
                stamp = date.fromisoformat(parts[1])
            except ValueError:
                return None
            if head == buttons['like'][n].casefold():
                return dict(liked=[parts[3]])
            if head == buttons['swap'][n].casefold():
                start = load('plan').get('start') or state.get('start') or tomorrow()
                day = 1 + (stamp - date.fromisoformat(start)).days
                if 1 <= day <= 7:
                    return dict(swap=dict(day=day, meal=buttons['slots'][n].split('|').index(parts[2])))
    if len(parts) != 1:
        return None
    s = ' '.join(head.split())
    if s in ('cheaper', 'billigere', 'billigare'):
        return dict(cheaper=True)
    if s in ('hele uken', 'hele uka', 'hela veckan', 'whole week', 'the whole week', 'all week'):
        return dict(span='week')
    if s in ('new plan', 'ny plan', 'start over'):
        return dict(fresh=True)
    slots = {slot.casefold(): j for line in buttons['slots'] for j, slot in enumerate(line.split('|'))}
    slots.update(frokosten=0, frukosten=0, lunsjen=2, lunchen=2, middagen=4, snack=1)
    match = re.fullmatch(r'(?:bytt|byt|swap|replace) (?:ut |the |my )?(.+?)(?: (?:dag|day) ([1-7]))?', s)
    if match and match[1] in slots:
        return dict(swap=dict(day=int(match[2] or 1), meal=slots[match[1]]))
    result = {}
    when = re.search(r'(?:^| )(?:i morgen|i morgen tidlig|i morgon|imorgon|tomorrow)$', s)
    if when:
        result['span'] = 'day'
        s = s[:when.start()]
        if not s:
            return result
    slot = re.search(r' (?:til|till|for) (.+)$', s)
    if slot and slot[1] in slots:
        j = slots[slot[1]]
        if state.get('days'):
            result['swap'] = dict(day=1, meal=j)
        s = s[:slot.start()]
    action = 'want'
    for key, pattern in [
        ('avoid', r'ikke mer|ikke|uten|inget mer|inte mer|inte|utan|no more|no|without|avoid'),
        ('have', r'jeg har(?: allerede)?|jag har(?: redan)?|i (?:already )?have|already have'),
        ('liked', r'jeg liker|jag gillar|i like'),
        ('want', r'(?:(?:jeg vil ha|jag vill ha|i want) )?(?:noe med|något med|something with)|jeg vil ha|jag vill ha|i want')
    ]:
        match = re.fullmatch('(?:' + pattern + ') (.+)', s)
        if match:
            action, s = key, match[1]
            break
    words = re.split(r'\s*(?:,|\bog\b|\boch\b|\band\b)\s*', s)
    if all(re.fullmatch(r"[^\W\d_][\w -]{0,59}", w) for w in words) and (
            match or slot or all(w in state.get('links', {}) for w in words)):
        result[action] = words
        return result
    return None


def prepare(profile, request):
    """Start a write, returning only the slots the run still needs to fill."""
    w = wishes(request)
    if w['fresh']:
        # All meals new: there is no single meal left to swap.
        w['swap'] = None
    previous = load('state')
    preferences = {k: profile[k] for k in ('country', 'shop', 'people', 'diet', 'time', 'allergies', 'dislikes', 'language')}
    old = previous.get('days', []) if previous.get('preferences') == preferences else []
    swap = w['swap']
    if w['cheaper'] or swap or w['have'] or w['liked']:
        make.check(not previous.get('days') or old, 'Your preferences changed. Make a new plan first.')
    keep = old and not w['fresh'] and (swap or not (w['want'] or w['avoid']))
    start, past = previous.get('start') or tomorrow(), 0
    if keep and w['span']:
        # Planning tomorrow or the week from an older plan starts tomorrow: the days already gone are dropped. So does
        # "chicken for dinner tomorrow": its day 1 is tomorrow, never a day already gone.
        try:
            past = max(0, (date.fromisoformat(tomorrow()) - date.fromisoformat(start)).days)
        except ValueError:
            past = len(old)
        old = old[past:]
        start = tomorrow()
        keep = bool(old)
        if swap and not old:
            # Nothing of the old plan is left: a new plan for tomorrow, with what was asked for.
            swap = None
    if swap:
        make.check(swap['day'] <= len(old), 'Make a plan for that day before swapping a meal.')
    # The span the plan was meant to have: an interrupted week stays a part of seven days through every edit.
    planned = previous.get('planned') or (7 if previous.get('partial') else len(previous.get('days', [])))
    # A swap keeps the plan as it is, unless its first days were gone: then, like Plan tomorrow, the plan is tomorrow.
    if keep and (swap and not past or not w['span']):
        count = len(old)
        planned = max(planned - past, count)
    else:
        count = 7 if (w['span'] or profile['span']) == 'week' else 1
        planned = count
    days = old[:count] if keep else []
    kept = len(days)
    days += [[None] * 5 for _ in range(count - kept)]
    change = None
    if swap:
        i, j = swap['day'] - 1, swap['meal']
        change = [i, j]
        # A lunch made from the dinner before is made again from the new dinner (or as a lunch of its own).
        if j == 4 and i + 1 < len(days) and days[i + 1][2] and days[i][4] and days[i][4].get('leftovers'):
            days[i + 1] = list(days[i + 1])
            days[i + 1][2] = None
        days[i] = list(days[i])
        days[i][j] = None
    if kept:
        used = {item['search'] for day in days for m in day if m for item in m['items']}
    state = dict(preferences=preferences, start=start if kept else tomorrow(), days=days, planned=planned,
                 keep=kept if not (w['cheaper'] or past) else 0, change=change,
                 links={k: v for k, v in previous['links'].items() if k in used} if kept else {},
                 liked=list(dict.fromkeys(previous.get('liked', []) + w['liked']))[-50:],
                 # What is at home belongs to this plan: a new plan starts with an empty pantry.
                 have=list(dict.fromkeys((previous.get('have', []) if kept else []) + w['have']))[-140:],
                 avoid=w['avoid'] + (previous.get('avoid', []) if kept else []),
                 history=[x for x in previous.get('history', []) if isinstance(x, dict)][-100:])
    return dict(ok=True, state=state, aim=make.target(profile))


def resolve(profile, state, products, facts):
    records = {}
    for day in state['days']:
        for meal in day:
            for item in meal['items']:
                key = item['search']
                unit = 'pcs' if 'pieces' in item else 'g'
                if (key, unit) in records:
                    continue
                ref = state['links'][key]
                ids = {k: ref[k] for k in ('product', 'fact') if ref.get(k)}
                product = make.record(ids, 'product', products) or {}
                pack = product.get('unit') or unit
                factor = 1
                if unit == 'pcs' and pack == 'g':
                    factor = int(round(ref['piece']))
                make.check(unit == pack or (unit, pack) in [('pcs', 'g'), ('g', 'ml')],
                           'Check the unit for ' + key)
                row = dict(ids, label=key, unit=pack, amount=factor)
                _, kcal, protein = make.ingredient(row, profile, products, facts, {})
                records[key, unit] = row, float(kcal), float(protein)
    return records


def scale(lines, aim, kept):
    """Fit rounded portions per person, keeping a swapped day's other slots frozen."""
    base = [item['amount'] for item, _, _, _ in lines]
    if not aim:
        return base
    target, minimum = aim
    # Try proportional portions first. Tilt towards protein only if necessary.
    # A snack can include another serving, still within make's five slots.
    grids = []
    for item, snack, kcal, protein in lines:
        options = portions(item, snack)
        density = min(2, protein / max(.001, kcal) * target / minimum)
        grids.append((options, density))

    best, result = math.inf, None
    for bias in (0, .2, .4, .7, 1, 1.5, 2):
        lower, upper = 0, 4 + bias
        for _ in range(14):
            factor = (lower + upper) / 2
            amounts = []
            for a, (options, density) in zip(base, grids):
                desired = a * (factor + bias * (density - 1))
                amounts.append(min(options, key=lambda n: abs(n - desired)))
            kcal = kept[0] + sum(n * line[2] for n, line in zip(amounts, lines))
            protein = kept[1] + sum(n * line[3] for n, line in zip(amounts, lines))
            if kcal < max(target, 1510):
                lower = factor
            else:
                upper = factor
            loss = abs(kcal - target) + 10 * max(0, minimum - protein) + 15 * bias
            if kcal < 1500 or abs(kcal - target) > target * .05 or protein < minimum * .85:
                loss += 10000
            if loss < best:
                best, result = loss, amounts
        if best < 10:
            break
    return result if best < 10000 else None


def current(entry, meal, records):
    """Whether a saved meal's rows still use the packs and facts the plan links now. A pack replaced since (unsafe or
    unavailable now) makes the meal's rows again from the current links, so no row names a product that is gone."""
    rows = entry.get('items', [])
    if len(rows) != len(meal['items']):
        return False
    for row, item in zip(rows, meal['items']):
        template = records[item['search'], 'pcs' if 'pieces' in item else 'g'][0]
        if any(row.get(k) != template.get(k) for k in ('product', 'fact')):
            return False
    return True


def build(profile, state, records, products, facts):
    people = profile['people']
    aim = make.target(profile)
    saved = load('plan').get('days', []) if state['keep'] else []
    days, pantry = [], set()
    for i, menu in enumerate(state['days']):
        day, lines, pending = [], [], []
        kept = [0., 0.]
        for j, meal in enumerate(menu):
            keep = (i < state['keep'] and i < len(saved) and [i, j] != state['change']
                    and saved[i][j]['name'] == meal['name'] and current(saved[i][j], meal, records))
            if keep:
                entry = dict(saved[i][j])
            else:
                entry = dict(name=meal['name'], minutes=meal['minutes'],
                             cook='\n'.join(meal['steps']), items=[])
            # A leftover promise only as the plan backs it now: a swapped lunch or dinner takes it away, also from the steps.
            if meal.get('steps'):
                entry['cook'] = '\n'.join(meal['steps'])
            entry.pop('leftovers', None)
            if meal.get('leftovers'):
                entry['leftovers'] = meal['leftovers']
            day.append(entry)
            for n, item in enumerate(meal['items']):
                key = item['search']
                unit = 'pcs' if 'pieces' in item else 'g'
                if keep:
                    row = entry['items'][n]
                    sample = dict(row, amount=make.D(str(row['amount'])))
                    _, k, p = make.ingredient(sample, profile, products, facts, {})
                    kept[0] += float(k / people)
                    kept[1] += float(p / people)
                else:
                    template, k, p = records[key, unit]
                    row = template.copy()
                    entry['items'].append(row)
                    lines.append((dict(item, unit=unit, amount=item.get('grams', item.get('pieces'))), j in (1, 3), k, p))
                    pending.append(row)
                if key in state['have']:
                    pantry.add(row.get('product') or row['fact'])
        if pending:
            amounts = scale(lines, aim, kept)
            make.check(amounts, 'These portions cannot meet the daily targets. Pick different meals.')
            for row, amount in zip(pending, amounts):
                row['amount'] *= amount * people
        days.append(day)
    return dict(start=state['start'], days=days, pantry=sorted(pantry), partial=state.get('partial', False))


JOURNAL = Path('switch.json')


def recover():
    """Undo a switch that was cut off, so the files of the last whole plan are live again. False when it cannot finish:
    then nothing else may run, and the backups stay for the next try."""
    if not JOURNAL.exists():
        return True
    try:
        data = json.loads(JOURNAL.read_text(encoding='utf8'))
        targets, new = list(data['targets']), list(data['new'])
    except (OSError, ValueError, KeyError, TypeError):
        return False
    left = False
    for name in targets:
        target, old = Path(name), Path(name + '.old')
        try:
            if old.exists():
                try:
                    old.replace(target)
                except OSError:
                    target.write_bytes(old.read_bytes())
                    old.unlink()
            elif name in new:
                target.unlink(missing_ok=True)
        except OSError:
            left = True
    if left:
        return False
    JOURNAL.unlink()
    return True


STUCK = 'An earlier change to the plan could not be undone. Check the food folder and its files.'


def switch(staged):
    """Make every staged file live, or none: the old ones are kept until all new ones are in place."""
    # The backups of a switch that was cut off are the last whole plan: never overwritten before it is undone.
    make.check(recover(), STUCK)
    targets = [str(target) for _, target in staged]
    for name in targets:
        Path(name + '.old').unlink(missing_ok=True)
        if Path(name).exists():
            Path(name + '.old').write_bytes(Path(name).read_bytes())
    temp = Path('switch.tmp')
    temp.write_text(json.dumps(dict(targets=targets, new=[n for n in targets if not Path(n + '.old').exists()])), encoding='utf8')
    temp.replace(JOURNAL)
    try:
        for source, target in staged:
            source.replace(target)
    except Exception:
        recover()
        raise
    JOURNAL.unlink()
    for name in targets:
        Path(name + '.old').unlink(missing_ok=True)


def write(profile, state):
    # New records are staged separately so an unsuccessful edit cannot break
    # the next swap or require the owner to look up the old products again.
    products, facts = make.read('next-products'), make.read('next-facts')
    records = resolve(profile, state, products, facts)
    plan = build(profile, state, records, products, facts)
    # The plan, page, products, facts and state are written beside the live ones first, then switched together:
    # a failed check or a disk error leaves the last plan whole.
    page = Path('page.next')
    output = io.StringIO()
    try:
        save('plan.next', plan)
        with contextlib.redirect_stdout(output):
            make.main(products, facts, 'plan.next', page)
        state['links'] = {key: state['links'][key] for key, _ in records}
        save('state.next', state)
    except Exception:
        for leftover in (Path('plan.next.json'), Path('state.next.json'), page):
            leftover.unlink(missing_ok=True)
        raise
    switch([(Path('plan.next.json'), Path('plan.json')), (Path('next-products.json'), Path('products.json')),
            (Path('next-facts.json'), Path('facts.json')), (Path('state.next.json'), Path('state.json')),
            (page, make.ROOT.parent / 'page.html')])
    return dict(ok=True, output=output.getvalue().strip())


def main():
    make.check(len(sys.argv) == 3 and sys.argv[1] in ('read', 'write'), 'Use read or write.')
    make.check(recover(), STUCK)
    action, arg = sys.argv[1:]
    if action == 'read':
        parsed = parse(arg, load('state'))
        return dict(sure=parsed is not None, wishes=wishes(parsed or {}))
    make.ROOT = Path.cwd()
    profile = {**DEFAULT, **make.read('profile')}
    data = json.loads(sys.stdin.read() if arg == '-' else arg)
    make.check(isinstance(data, dict), 'Expected a plan or wishes.')
    if 'wishes' in data:
        return prepare(profile, data['wishes'])
    return write(profile, data['state'])


if __name__ == '__main__':
    try:
        reply = main()
    except json.JSONDecodeError:
        reply = dict(ok=False, why='Check the JSON input and saved files.')
    except ValueError as error:
        reply = dict(ok=False, why=str(error)[:1000])
    except OSError:
        reply = dict(ok=False, why='Check the food folder and its files.')
    except Exception:
        reply = dict(ok=False, why='Check the profile, meal choices and saved records.')
    print(json.dumps(reply, separators=(',', ':')))
    sys.exit(0 if reply.get('ok', True) else 1)
