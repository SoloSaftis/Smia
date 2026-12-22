// The AI proposes one meal or selects one numbered candidate. Only shop and
// table records reach the portion calculator and the page.
import { modelFetcher } from './tokens.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openShop, shopOf, fetched, daily, checkSources, DECLARATION } from './shops.mjs';
export { amountOf, productOf } from './shops.mjs';

const PARTS = fileURLToPath(new URL('../assistants/food', import.meta.url));
const TABLE = 'https://www.matvaretabellen.no/api/nb/foods.json';
const short = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const one = (...l) => (v) => l.includes(v), num = (a, b) => (v) => typeof v === 'number' && v >= a && v <= b, words = (n) => (v) => typeof v === 'string' && v.length <= n;
export const ALLERGIES = ['gluten', 'crustaceans', 'egg', 'fish', 'peanuts', 'soy', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs'];
const FIELDS = { country: one('no', 'se', 'other'), place: words(60), shop: words(60), goal: one('eat', 'lose', 'build', 'keep'), people: (v) => Number.isInteger(v) && v >= 1 && v <= 8, diet: one('all', 'vegetarian', 'vegan', 'fish'), allergies: (v) => Array.isArray(v) && v.every((x) => ALLERGIES.includes(x)), dislikes: words(300), time: one('quick', 'any'), money: one('less', 'balanced', 'varied'), span: one('day', 'week'), language: (v) => typeof v === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(v) };
const BODY = { age: num(18, 110), height: num(120, 230), weight: num(30, 350), sex: one('female', 'male'), active: one('low', 'some', 'very') };
/// The owner's answers, or an error in plain words.
const checked = (from, rules) => Object.fromEntries(Object.entries(rules).map(([k, ok]) => { if (!ok(from[k])) throw new Error(`Something is missing or odd in your food answers: ${k}`); return [k, from[k]]; }));
export function checkFood(f) {
  if (!f || typeof f !== 'object') return null;
  return { ...checked(f, FIELDS), body: f.body ? checked(f.body, BODY) : null };
}
const text = (d) => ({ type: 'string', description: d }), list = (d) => ({ type: 'array', items: { type: 'string' }, description: d }), tool = (name, description, properties, required) => ({ name, description, inputSchema: { type: 'object', properties, required } }); void text;
// A draft contains only answers already given. In particular, no allergies is an
// answer, never the default. Reuse the form's checks even while the rest is missing.
const questions = {
  allergies: ['Any food allergies? Name them all or say “none”. Always check the package for ingredients and traces.', 'Har du matallergier? Nevn alle eller si «ingen». Sjekk alltid pakken for ingredienser og spor.', 'Har du matallergier? Nämn alla eller säg ”inga”. Kontrollera alltid förpackningen för ingredienser och spår.'],
  diet: ['Do you eat everything, vegetarian, vegan, or fish but no meat?', 'Spiser du alt, vegetarisk, vegansk eller fisk uten kjøtt?', 'Äter du allt, vegetariskt, veganskt eller fisk men inget kött?'],
  people: ['How many people should I plan for, from 1 to 8?', 'Hvor mange skal jeg planlegge for, fra 1 til 8?', 'Hur många ska jag planera för, från 1 till 8?'],
  country: ['Which country do you shop in?', 'Hvilket land handler du i?', 'Vilket land handlar du i?'],
  shop: ['Which shop do you use? You can say “any shop”.', 'Hvilken butikk handler du i? Du kan si «hvilken som helst».', 'Vilken butik handlar du i? Du kan säga ”vilken som helst”.'],
  time: ['Should cooking take under 25 minutes, or is any length fine?', 'Skal maten ta under 25 minutter, eller er tiden ikke så viktig?', 'Ska maten ta under 25 minuter eller spelar tiden ingen roll?'],
  money: ['Spend less, balance price and variety, or have more variety?', 'Vil du spare penger, balansere pris og variasjon eller ha mer variasjon?', 'Vill du spara pengar, balansera pris och variation eller ha mer variation?'],
  goal: ['Would you like to eat better, lose weight, build muscle or maintain your weight?', 'Vil du spise bedre, gå ned i vekt, bygge muskler eller holde vekten?', 'Vill du äta bättre, gå ner i vikt, bygga muskler eller hålla vikten?'],
  dislikes: ['Anything else to leave out? You can say “none”.', 'Er det noe annet jeg skal utelate? Du kan si «ingenting».', 'Är det något annat jag ska utesluta? Du kan säga ”inget”.'],
  span: ['Shall I plan for tomorrow or the whole week?', 'Skal jeg planlegge for i morgen eller hele uken?', 'Ska jag planera för i morgon eller hela veckan?']
};
const choices = { diet: ['all', 'vegetarian', 'vegan', 'fish'], time: ['quick', 'any'], money: ['less', 'balanced', 'varied'], goal: ['eat', 'lose', 'build', 'keep'], span: ['day', 'week'], country: ['no', 'se', 'other'] };
const examples = { allergies: 'milk and eggs → ["milk","egg"]; laktoseintolerant → ["milk"]; none, ingen, inga → []. If even one allergy is unclear or missing from the choices, return null.', diet: 'all = eats meat; fish = no meat but fish; vegetarian = no meat or fish, may eat milk and eggs; vegan = nothing from animals. kjøtt går fint → "all"; no meat, but seafood is ok → "fish"; jag äter inget från djur → "vegan"; ikke kjøtt, ikke fisk → "vegetarian"', people: 'count everyone who eats: me and my son → 2; vi er to voksne og to barn → 4; bara jag → 1', country: 'no = Norway or a Norwegian shop or town; se = Sweden or a Swedish shop or town; other = any other country. Rema i Oslo → "no"; ICA i Malmö → "se"; Lidl in Berlin → "other"', shop: 'I shop at Kiwi → "Kiwi"; SPAR i Bergen → "SPAR"; hvor som helst → "Any shop"', time: 'quick = little time, under 25 minutes; any = time is no problem. har dårlig tid → "quick"; cooking is my hobby → "any"', money: 'less = as cheap as possible; balanced = ordinary prices; varied = price does not matter. spare penger → "less"; vanliga priser → "balanced"; price is no issue → "varied"', goal: 'eat = eat better or healthier; lose = lose weight; build = build muscle; keep = keep the weight. slanke meg → "lose"; bli sterkere → "build"; healthier food → "eat"; behålla vikten → "keep"', dislikes: 'no onions → "onions"; ikke sopp eller oliven → "sopp, oliven"; none → ""', span: 'day = one day; week = seven days. bare i morgen → "day"; for the whole week → "week"' };
export const foodField = (f) => Object.keys(questions).find((k) => !Object.hasOwn(f, k));
export function foodQuestion(f, retry = false) {
  const i = /^(nb|nn|no)\b/i.test(f.language) ? 1 : /^sv\b/i.test(f.language) ? 2 : 0;
  const again = ['I didn’t catch that. Could you put it another way?', 'Jeg forsto ikke helt. Kan du si det på en annen måte?', 'Jag förstod inte riktigt. Kan du säga det på ett annat sätt?'];
  const field = foodField(f);
  if (!retry) return questions[field][i];
  const hints = {
    allergies: ['Which foods are unsafe for you? Say “none” if there are no allergies.', 'Hva tåler du ikke? Si «ingen» hvis du ikke har allergier.', 'Vad tål du inte? Säg ”inga” om du inte har allergier.'],
    people: ['Give a number between 1 and 8.', 'Skriv et tall fra 1 til 8.', 'Skriv en siffra från 1 till 8.'],
    country: ['Name the country where you buy food.', 'Skriv landet der du kjøper mat.', 'Skriv landet där du köper mat.'],
    diet: ['Do you eat meat, only fish, vegetarian or vegan meals?', 'Spiser du kjøtt, bare fisk, vegetarisk eller vegansk?', 'Äter du kött, bara fisk, vegetariskt eller veganskt?'],
    shop: ['Give a shop name or say “any”.', 'Skriv et butikknavn eller «valgfri».', 'Skriv ett butiksnamn eller ”valfri”.'],
    time: ['Do you prefer quick meals?', 'Vil du ha raske retter?', 'Vill du ha snabba rätter?'],
    money: ['Is price, variety or a balance most important?', 'Er pris, variasjon eller balanse viktigst?', 'Är pris, variation eller balans viktigast?'],
    goal: ['Pick better meals, weight loss, more muscle or steady weight.', 'Velg bedre mat, vekttap, mer muskler eller stabil vekt.', 'Välj bättre mat, viktnedgång, mer muskler eller stabil vikt.'],
    dislikes: ['Name foods you dislike or say “none”.', 'Nevn mat du misliker eller si «ingen».', 'Nämn mat du ogillar eller säg ”inga”.'],
    span: ['One day or seven?', 'Én dag eller sju?', 'En dag eller sju?']
  };
  return again[i] + ' ' + hints[field][i];
}
export function foodDraft(f) {
  if (!f || !FIELDS.language(f.language)) throw new Error('Choose a language');
  const out = { body: null };
  for (const [k, v] of Object.entries(f)) {
    if (k === 'body') { if (v !== null) out.body = checked(v, BODY); continue; }
    if (!Object.hasOwn(FIELDS, k) || !FIELDS[k](v)) throw new Error('Please check your food answers');
    out[k] = v;
  }
  return out;
}
export function setupTool(f) {
  const k = foodField(f), value = k === 'allergies' ? { type: 'array', items: { type: 'string', enum: ALLERGIES } }
    : k === 'people' ? { type: 'integer', minimum: 1, maximum: 8 } : { type: 'string', ...(choices[k] ? { enum: choices[k] } : {}) };
  return tool('food_setup', 'Save only the answer to this question. ' + examples[k], { [k]: value }, [k]);
}
// The model sees one question and one answer, never the rest of the profile
// or the private conversation. Code chooses the next question.
export function foodPrompt(f) {
  const field = foodField(f), tool = setupTool(f);
  return `Question: ${foodQuestion(f)}
Extract only ${field} from the reply. ${examples[field]}
Allowed: ${JSON.stringify(tool.inputSchema.properties[field])}
Return only JSON {"${field}":value} or {"unsure":true} if unclear. Never guess.`;
}
/// Plain answers code understands by itself, in English, Norwegian and Swedish, before any AI is asked. Null when unsure.
/// Measured on 2B models: they miss "normal prices", count "two adults and two children" wrong and mix up shops and towns.
const SAYS = {
  money: [[/\b(cheap|cheapest|save|less|low|budget|billig|billigst|spare|sparsom|lite penger|billigt|spara|lite pengar)\b/i, 'less'], [/\b(normal|ordinary|usual|balance|balanced|fine|vanlig|vanlige|helt greit|vanliga|lagom|mellan)\b/i, 'balanced'], [/\b(variety|varied|doesn.t matter|no matter|any price|variasjon|uansett|spiller ingen rolle|variation|spelar ingen roll)\b/i, 'varied']],
  time: [[/\b(quick|fast|little time|short|busy|under 2\d|rask|raskt|kjapt|dårlig tid|lite tid|snabb|snabbt|ont om tid)\b/i, 'quick'], [/\b(any|no rush|plenty|i like cooking|whatever|lang tid|god tid|uansett|gott om tid|spelar ingen roll)\b/i, 'any']],
  span: [[/\b(week|seven|7|uke|uka|uken|vecka|veckan)\b/i, 'week'], [/\b(day|tomorrow|one day|dag|i morgen|imorgen|i morgon|imorgon)\b/i, 'day']],
  country: [[/\b(norway|norge|noreg|oslo|bergen|trondheim|stavanger|troms(ø|o)|kiwi|rema|meny|spar|joker|coop|bunnpris|oda)\b/i, 'no'], [/\b(sweden|sverige|stockholm|göteborg|goteborg|malmö|malmo|ica|willys|hemköp|mathem)\b/i, 'se']],
  diet: [[/\b(vegan|veganer|plant.based|plantebasert|växtbaserad)\b/i, 'vegan'], [/\b(vegetar\w*)\b/i, 'vegetarian'], [/\b(everything|all|anything|alt|allt)\b/i, 'all']],
  goal: [[/\b(lose|slim|ned i vekt|slanke|gå ner|gå ned|banta)\b/i, 'lose'], [/\b(muscle|build|stronger|muskl|sterkere|starkare)\b/i, 'build'], [/\b(keep|maintain|holde vekten|behålla)\b/i, 'keep'], [/\b(healthier|better|sunnere|bedre|nyttigare|bättre|eat well|spise sunt)\b/i, 'eat']],
};
/// Whether a pack's name is plainly the food: "Prior Økologiske egg" for egg, "Brokkolitopper" for brokkoli; never
/// "Riskrem" for ris, "Tomatsuppe" or "Tomat ketchup" for tomat.
export function plainPack(name, word) {
  const w0 = lower(word);
  // Any spelling of the food counts ("Avocado" for avokado); gulrot has the plural gulrøtter.
  const stems = [w0, ...(WORDS.find(r => r.includes(w0)) || [])].filter(x => !x.includes('-')).flatMap(x => /rot$/.test(x) ? [x, x.slice(0, -3) + 'røtter'] : [x]);
  // Any word of the name may be the food: shops put the brand first ("Prior Økologiske egg", "Axa Havregryn"). No word may
  // be another product ("Tomat ketchup") or the food joined to one ("Tomatsuppe", "Riskrem").
  const tokens = lower(name).split(/[\s,./()&+-]+/).filter(Boolean);
  const tailOf = (token) => { const stem = stems.find(x => token.startsWith(x)); return stem === undefined ? null : token.slice(stem.length); };
  // With or without a linking e or s: "Laksefilet" is laks, "Tomatsuppe" is soup.
  const own = stems.some((x) => MADE_INTO.test(x)), made = (t) => !own && MADE_INTO.test(t);
  const product = (t) => [t, t.replace(/^[es](?=\p{L}{2})/u, '')].some((x) => OTHER_PRODUCT.test(x) || made(x));
  const food = (token) => { const t = tailOf(token); return t !== null && (t === '' || !product(t)); };
  const other = (token) => { const t = tailOf(token); return t === null ? OTHER_PRODUCT.test(token) || made(token) : t !== '' && product(t); };
  // A food of several words ("gresk yoghurt", "rømme lett") is found as a whole phrase first, its words in any order;
  // its own words are then the food ("yoghurt" in it is no other product), and every other word must not be another product.
  const phrases = [w0, ...(WORDS.find(r => r.includes(w0)) || [])].filter(x => x.includes(' ')).map(x => x.split(/\s+/));
  const hit = phrases.find((p) => p.every((x) => tokens.includes(x)));
  if (hit) return !tokens.filter((t) => !hit.includes(t)).some((t) => OTHER_PRODUCT.test(t) || made(t) || hit.some((h) => t.startsWith(h) && product(t.slice(h.length))));
  return tokens.some(food) && !tokens.some(other);
}
/// Whether a word of the pack's name ends in the food, as Norwegian and Swedish compounds name their kind last:
/// "TINE Lettmelk" is milk, "Eggnudler" is noodles.
export function endsAsFood(name, word) {
  const w0 = lower(word), stems = [w0, ...(WORDS.find(r => r.includes(w0)) || [])].filter(x => x.length >= 3 && !x.includes(' '));
  // Never when a longer ending is another product with the food inside it, the whole word too: "Vegetarpålegg" and
  // "Pålegg" are spreads, not egg.
  const own = stems.some((x) => MADE_INTO.test(x));
  const inside = (t, x) => { for (let k = 0; k < t.length - x.length; k++) if (OTHER_PRODUCT.test(t.slice(k)) || !own && MADE_INTO.test(t.slice(k))) return true; return false; };
  return lower(name).split(/[\s,./()&+-]+/).some(t => stems.some(x => t.length > x.length && t.endsWith(x) && !inside(t, x)));
}
/// Name endings that make a food into another product: "ris" + "krem" is rice pudding, not rice.
const OTHER_PRODUCT = /^(potetgull|potetchips|krem|kräm|nudler|nudlar|pudding|grøt|gröt|salat|sallad|suppe|soppa|saus|sås|kake|kaker|kaka|juice|jus|drikk|dryck|nektar|chips|snacks|bar|barer|is|glass|pop|mel|mjöl|olje|olja|smør|smör|pålegg|postei|pastej|pølse|korv|burger|boller|bullar|brød|bröd|vafler|våfflor|lefse|flak|puffs|kjeks|kex|sjokolade|choklad|godt|godteri|godis|te|kaffe|sirup|syltetøy|sylt|gele|dessert|dressing|dip|pesto|paste|pure|puré|mos|mix|krydder|krydda|fond|buljong|terning|tærne|chili|ketchup|majones|smak|yoghurt|drikke|shot)$/u;
/// Dishes and doughs a food is made into: "Eggpasta" is pasta, "Egg Pasta" too. Ordinary when the food searched is one of
/// them ("Pasta Penne" for pasta, "Hvetetortilla" for tortilla).
const MADE_INTO = /^(pasta|spagetti|spaghetti|makaroni|lasagne|lasagneplater|penne|fusilli|tagliatelle|tortellini|ravioli|gnocchi|wraps?|tortilla|tortillas|pai|pie|paj|quiche|omelett|eggerøre|risotto|grateng|gratäng|wok)$/u;
/// Kitchen units as grams (water-like for liquids; close enough for a shopping list): "2 dl milk" is 200, "1 ss oil" 15.
const UNIT_GRAMS = { kg: 1000, l: 1000, liter: 1000, litre: 1000, dl: 100, cl: 10, ml: 1, g: 1, gram: 1, grams: 1, ss: 15, msk: 15, tbsp: 15, tablespoon: 15, tablespoons: 15, ts: 5, tsk: 5, tsp: 5, teaspoon: 5, teaspoons: 5, cup: 240, cups: 240, kopp: 240 };
const NEGATION = /\b(no|not|non|never|don.?t|doesn.?t|without|except|but|nothing|none of|ikke|ikkje|aldri|uten|unntatt|bortsett|men|inte|aldrig|utan|utom|förutom|inga|ingen)\b|n't\b/i;
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, en: 1, ett: 1, ei: 1, to: 2, två: 2, tre: 3, fire: 4, fyra: 4, fem: 5, seks: 6, sex: 6, sju: 7, syv: 7, åtte: 8, åtta: 8 };
export function plainAnswer(f, said) {
  const k = foodField(f), t = String(said ?? '').trim().toLowerCase(); if (!k || !t || t.length > 200) return null;
  if (k === 'people') {
    if (/^(just me|only me|me|myself|bare meg|meg selv|bara jag|jag själv)\.?$/.test(t)) return { people: 1 };
    // Only a plain count ("4", "four people", "vi er fire") is read here. Sums, articles ("en familie på fire") and
    // exceptions ("fem, men en spiser ute") go to the AI, which reads them as a whole.
    if (NEGATION.test(t)) return null;
    const count = (w) => (/^\d$/.test(w) ? Number(w) : NUMBERS[w]);
    let sum = 0;
    for (const part of t.replace(/^(vi er|we are|vi är|there are)\s+/, '').replace(/[.!]$/, '').split(/\s*(?:,|\+|\band\b|\bog\b|\boch\b)\s*/)) {
      if (/^(me|myself|meg|meg selv|jeg|jag|mig|i)$/.test(part)) { sum += 1; continue; }
      const m = /^(?:my |mine |mina |våre |våra )?(\S+)(?: (people|persons|adults?|grown.?ups|kids?|children|child|teens?|voksne?|personer|barn|ungdommer|vuxna|personer|stykker|of us|av oss))?$/.exec(part);
      const n = m && count(m[1]);
      if (!Number.isInteger(n) || (m[1] === 'en' || m[1] === 'ett' || m[1] === 'ei') && !m[2]) return null;
      sum += n;
    }
    return sum >= 1 && sum <= 8 ? { people: sum } : null;
  }
  // "No meat or fish" names fish only to leave it out: a "no", "not" or "without" before the fish word with no "but" between
  // them takes the fish away too, and the AI reads the whole answer.
  // "Fish is out, no meat either" leaves fish out after the word: then too the AI reads it, and its answer is checked.
  const fishDenied = fishOut(t);
  if (k === 'diet' && !fishDenied && /\b(fish|fisk|seafood|sjømat|skaldjur)\b/.test(t) && /\b(no meat|not meat|ikke kjøtt|inte kött|uten kjøtt|utan kött)\b/.test(t) && !/\b(anything but|everything but|except|unntatt|utom|no fish|not fish|ikke fisk|inte fisk)\b/.test(t)) return { diet: 'fish' };
  // A "no", "not", "except" or "but" changes the meaning ("no meat at all", "everything except meat"): the AI reads those.
  if (NEGATION.test(t)) return null;
  if (k === 'shop') { const m = /\b(kiwi|rema 1000|rema|meny|spar|joker|coop extra|coop|bunnpris|oda|ica|willys|hemköp|mathem|any shop|hvilken som helst|vilken som helst)\b/i.exec(said); return m ? { shop: /any|hvilken|vilken/i.test(m[1]) ? 'Any shop' : m[1].toUpperCase() === 'SPAR' ? 'SPAR' : m[1].replace(/\b\w/g, (c) => c.toUpperCase()) } : null; }
  // "Price and variety", "both", "a balance": the middle choice, even though price and variety are each named.
  // "Price" alone, or "price matters most", is spending less; "normal prices are fine" is not.
  if (k === 'money' && /^(the )?(price|prices|pris|prisen|priset|money|penger|pengar)( (matters( most)?|is most important|first|er viktigst|är viktigast|først|först))?[.!]?$/i.test(t)) return { money: 'less' };
  if (k === 'money' && /\b(balance|balanced|both|begge|både|balanse|balansere|balans|balansera|mix)\b|\b(price|pris)\s+(and|og|och|&)\s+vari/i.test(t)) return { money: 'balanced' };
  const hits = (SAYS[k] ?? []).filter(([re]) => re.test(t)).map(([, v]) => v);
  return new Set(hits).size === 1 ? { [k]: hits[0] } : null;
}
/// A bare "yes" to "Anything else to leave out?" means there is something: ask what, instead of saving "yes" as a food.
export function foodFollowUp(f, said) {
  if (foodField(f) !== 'dislikes' || !/^(yes|yeah|yep|yes please|ja|jo|ja takk|ja tack|japp|jepp)[.!]?$/i.test(String(said ?? '').trim())) return null;
  const i = /^(nb|nn|no)\b/i.test(f.language) ? 1 : /^sv\b/i.test(f.language) ? 2 : 0;
  return ['Which foods should I leave out?', 'Hvilken mat skal jeg utelate?', 'Vilken mat ska jag utesluta?'][i];
}
/// How owners name the allergens, in English, Norwegian and Swedish, with plural and definite endings, as a compound with
/// "allergi" or "fri" ("nøtteallergi", "glutenfri"), and by the foods they are in ("salmon" is fish, "reker" crustaceans).
const SEAFOOD = 'sjømat|sjømaten|sjömat|seafood|havets? ?frukter?';
const OWNER_ALLERGY = Object.entries({
  gluten: 'gluten|cøliaki|cöliaki|celiac|coeliac|cøliakier|hvete|kveite|vete|wheat|hvetemel|vetemjöl|rug|råg|rye|bygg|barley|havre|oats?|spelt|dinkel|durum|semule|semulegryn|couscous|bulgur',
  crustaceans: 'skalldyr|skaldjur|shellfish|crustaceans?|reke|reker|räk|räka|räkor|shrimps?|prawns?|scampi|krabbe|krabber|krabba|krabbor|crabs?|hummer|humrar|lobsters?|kreps|kräfta|kräftor|crayfish|langust|krill|' + SEAFOOD,
  egg: 'egg|eggs|ägg|eggehvite|eggeplomme|äggvita|äggula|eggehviter|egg whites?|egg yolks?',
  fish: 'fisk|fisker|fish|fishes|laks|lax|salmon|torsk|cod|tunfisk|tonfisk|tuna|makrell|makrill|mackerel|sild|sill|herring|ørret|öring|trout|sei|sej|gråsej|pollock|pollack|alaska ?pollock|saithe|coalfish|hyse|kolja|haddock|kveite|hälleflundra|halibut|sardin|sardiner|sardines?|ansjos|ansjovis|anchovy|anchovies|kaviar|caviar|røye|röding|steinbit|rødspette|rödspätta|plaice|skrei|klippfisk|lutefisk|lutfisk|fiskesaus|fish sauce|' + SEAFOOD,
  peanuts: 'peanøtt|peanøtter|peanøttsmør|peanuts?|peanut butter|jordnöt|jordnötter|jordnøtt|groundnuts?',
  soy: 'soya|soja|soy|soybeans?|soyabønner|sojabönor|tofu|edamame|tempeh',
  milk: 'melk|mjølk|mjölk|milk|laktose|laktos|lactose|laktoseintoleranse|laktoseintolerant|meieri|meieriprodukter|mejeri|mejeriprodukter|dairy|ost|cheese|casein|kasein|myse|vassle|whey|fløte|grädde|cream|smør|smör|butter|yoghurt|yogurt',
  nuts: 'nøtter|nøtt|nötter|nöt|nuts?|tree nuts|mandler|mandel|mandlar|almonds?|hasselnøtt|hasselnøtter|hasselnöt|hasselnötter|hazelnuts?|valnøtt|valnøtter|valnöt|valnötter|walnuts?|cashew|cashews|cashewnøtter|cashewnötter|pistasj|pistasjnøtter|pistage|pistachios?|pecans?|pekannøtter|pekannötter|paranøtter|paranötter|brazil nuts?|macadamia|macadamianøtter|makadamianötter',
  celery: 'selleri|celery|celeriac|sellerirot|stangselleri', mustard: 'sennep|senap|mustard', sesame: 'sesam|sesame|sesamfrø|sesamfrön|sesame seeds?|tahini?',
  sulphites: 'sulfitt|sulfitter|sulfit|sulfiter|sulphites?|sulfites?', lupin: 'lupin|lupiner|lupins?',
  molluscs: 'bløtdyr|blötdjur|molluscs?|mollusks?|skjell|musling|muslingar|mussels?|blåskjell|kamskjell|østers|ostron|oysters?|blekksprut|bläckfisk|squid|octopus|calamari|snegl|sniglar|snails?|clams?|scallops?|' + SEAFOOD
}).map(([k, v]) => [k, new RegExp('(?<![\\p{L}])(?:' + v + ')(?:ene|en|et|er|na|ar|or|e|s)?(?:-?(?:allergi|allergien|allergier|allergy|allergies|allergic|allergisk|allergiker|intoleranse|intoleranse|intolerans|intolerance|intolerant|fri|fritt|free))?(?![\\p{L}])', 'iu')]);
/// Foods of several words, read whole before their words: "peanut butter" is peanuts and no butter, "kokosmelk" and
/// "havremelk" are no milk. Each names only the allergens of its own food.
const OWNER_PHRASES = [
  ['peanut butter|peanøttsmør|peanøttsmøret|jordnøttsmør|jordnötssmör|jordnötsmör', ['peanuts']],
  ['coconut (?:milk|cream|butter)|kokosmelk|kokosmjølk|kokosmjölk|kokosfløte|kokosgrädde|kokossmør|kokossmör|kakaosmør|kakaosmör|cocoa butter|shea ?butter|sheasmør', []],
  ['rice milk|rismelk|rismjølk|rismjölk|risdrikk|risdryck', []],
  ['oat milk|havremelk|havremjølk|havremjölk|havredrikk|havredryck', ['gluten']],
  ['almond (?:milk|butter)|mandelmelk|mandelmjølk|mandelmjölk|mandeldrikk|mandeldryck|mandelsmør|mandelsmör', ['nuts']],
  ['(?:cashew|hazelnut|nut) (?:milk|butter)|nøttesmør|nötsmör|cashewmelk|hasselnøttmelk', ['nuts']],
  ['soy ?milk|soya ?milk|soyamelk|sojamelk|soyamjølk|sojamjölk|soyadrikk|sojadryck', ['soy']]
].map(([v, k]) => [new RegExp('(?<![\\p{L}])(?:' + v + ')(?:en|et|s)?(?:-?(?:allergi|allergy|allergies|allergic|allergisk|fri|free))?(?![\\p{L}])', 'giu'), k]);
/// The allergens the owner's own words name.
export function namedAllergies(said) {
  let t = String(said ?? '');
  const found = new Set();
  for (const [re, kinds] of OWNER_PHRASES) t = t.replace(re, () => { for (const k of kinds) found.add(k); return ' '; });
  for (const [k, re] of OWNER_ALLERGY) if (re.test(t)) found.add(k);
  return ALLERGIES.filter((k) => found.has(k));
}
const NO_ALLERGIES = /^(none|no|no allergies|nothing|ingen|nei|inga|nej|ingen allergier|inga allergier|ingenting|inget)[.!]?$/i;
/// Fish named only to leave it out, before or after the word: "no meat or fish", "fish is out, no meat either", "fisk går ikke".
/// A "but" between them ("no meat, but fish is fine") keeps the fish.
const FISH = '(?<![\\p{L}])(?:fish|fisk|fisken|seafood|sjømat|sjömat|skaldjur)(?![\\p{L}])', BUT = '(?<![\\p{L}])(?:but|men|fast|though|although|except|unntatt|utom)(?![\\p{L}])';
const FISH_BEFORE = new RegExp('(?<![\\p{L}])(?:no|not|ikke|ikkje|inte|inget|ingen|uten|utan|without|neither|nor|never|aldri|aldrig)(?![\\p{L}])(?:(?!' + BUT + ')[^.;])*' + FISH, 'u');
// After the word: "fish is out", "fisk går ikke" up to a "but"; a plain "no" only in the same part ("fish, no meat" keeps fish).
const STOP = '(?<![\\p{L}])(?:and|og|och|but|men|fast|though|although|except|unntatt|utom)(?![\\p{L}])';
const FISH_AFTER = [new RegExp(FISH + '(?:(?!' + BUT + ')[^.;])*?(?<![\\p{L}])(?:is out|are out|out|er ute|är ute|ute|bort|excluded|not allowed|forbidden|banned|går ikke|går inte|is a no)(?![\\p{L}])', 'u'),
  new RegExp(FISH + '(?:(?!' + STOP + ')[^.;,])*?(?<![\\p{L}])(?:no|not|nope|never|ikke|ikkje|inte|nei|nej|aldri|aldrig)(?![\\p{L}])', 'u')];
const fishOut = (t) => FISH_BEFORE.test(t) || FISH_AFTER.some((re) => re.test(t));
const NO_MEAT = /\b(no meat|not meat|without meat|meat is out|ikke kjøtt|inte kött|uten kjøtt|utan kött|ingen kjøtt|inget kött)\b/;
/// Diets from loosest to strictest, and the owner's own words for each beyond "all".
const STRICT = ['all', 'fish', 'vegetarian', 'vegan'];
const DIET_WORDS = [[/(?<![\p{L}])(?:vegan|veganer|veganere|vegansk|veganskt|veganska|plant.based|plantebasert|växtbaserad?)(?![\p{L}])/u, 'vegan'],
  [/(?<![\p{L}])(?:vegetar\p{L}*|veggie|lakto.?ovo\p{L}*)(?![\p{L}])/u, 'vegetarian'], [/(?<![\p{L}])(?:pescetar\p{L}*|pescatar\p{L}*|pesketar\p{L}*)(?![\p{L}])/u, 'fish']];
const LACTOSE_FREE = /(?<![\p{L}])(?:lactose|laktose|laktos|dairy|meieri|mejeri)[ -]?(?:free|fri|fritt|fria|frie)(?![\p{L}])|(?<![\p{L}])(?:laktoseintoleran\p{L}*|laktosintoleran\p{L}*|lactose.intoleran\p{L}*)/u;
export function foodSetup(f, args, said) {
  said = String(said ?? '');
  if (/^(unsure|not sure|i don.t know|usikker|vet ikke|osäker|vet inte)[.!?]?$/i.test(said.trim())) throw new Error('Please try again');
  const k = foodField(f);
  if (!k || !args || typeof args !== 'object' || Object.keys(args).length !== 1 || !Object.hasOwn(args, k)) throw new Error('Please try again');
  if (k === 'allergies') {
    // The owner's own words win over the model's: "none" is none, and every allergen they name stays, also when a small
    // model lists only part of it. An empty or broken answer for named allergies, or a "no" or "except" in the answer,
    // where code cannot tell which are meant, asks again rather than guess.
    const list = args && Array.isArray(args.allergies) && args.allergies.every((x) => ALLERGIES.includes(x)) ? args.allergies : null;
    const named = namedAllergies(said), negated = NEGATION.test(said.replace(/\b(and|og|och|or|eller)\b/gi, ' '));
    if (NO_ALLERGIES.test(said.trim())) args = { allergies: [] };
    else if (!list) throw new Error('Please try again');
    else if (!list.length) throw new Error('Please confirm no allergies');
    else {
      const missing = named.filter((a) => !list.includes(a));
      if (missing.length && negated) throw new Error('Please name every allergy');
      args = { allergies: [...new Set([...list, ...missing])] };
    }
  }
  if (!k || !args || Object.keys(args).length !== 1 || !Object.hasOwn(args, k) || args[k] === 'unsure' || !FIELDS[k](args[k])) throw new Error('Please try again');
  if (k === 'diet') {
    // Model answers are checked against the owner's words: fish left out is never "fish" or "all", meat left out never "all".
    const t = said.toLowerCase();
    if (fishOut(t) && (args.diet === 'fish' || args.diet === 'all')) throw new Error('Please try again');
    if (NO_MEAT.test(t) && args.diet === 'all') throw new Error('Please try again');
    // A diet the owner names ("vegan", "vegetar") is never widened by the model: the stricter of the two wins. With a "no"
    // or "not" in the answer code cannot tell which is meant, so a looser model answer asks again rather than guess.
    const owner = DIET_WORDS.filter(([re]) => re.test(t)).map(([, d]) => d).sort((a, b) => STRICT.indexOf(b) - STRICT.indexOf(a))[0];
    if (owner && STRICT.indexOf(args.diet) < STRICT.indexOf(owner)) {
      if (NEGATION.test(t)) throw new Error('Please try again');
      args = { diet: owner };
    }
    // Lactose-free or dairy-free is the milk allergy, whatever diet the model reads: it is kept with the allergies.
    if (LACTOSE_FREE.test(t) && Array.isArray(f.allergies) && !f.allergies.includes('milk')) args = { ...args, allergies: [...f.allergies, 'milk'] };
  }
  if (k === 'shop' && !args[k].trim()) throw new Error('Which shop?');
  const next = foodDraft({ ...f, ...args });
  if (k === 'country') next.place = { no: 'Norway', se: 'Sweden', other: said.trim() }[next.country];
  if (foodField(next)) return { foodSetup: foodDraft(next) };
  if (!next.body && next.goal === 'lose') next.goal = 'eat';
  return { food: checkFood(next) };
}
const WISH = { span: { type: 'string', enum: ['day', 'week'], description: 'Tomorrow or the whole week' }, want: list('Foods or dishes they want'), avoid: list('Foods or dishes they do not want'), cheaper: { type: 'boolean' }, have: list('Food they already have at home'), day: { type: 'integer', description: 'To change one meal: its day, 1 is the first' }, meal: { type: 'string', enum: ['breakfast', 'morning snack', 'lunch', 'afternoon snack', 'dinner'], description: 'To change one meal: which' }, fresh: { type: 'boolean', description: 'All meals new' } }, MEALS = WISH.meal.enum;
export const planTool = tool('food_plan', 'Makes or changes the food plan and its shopping list, with real products and right sums. Give only what the owner asked for; the rest stays as it is.', WISH, []);
/// The AI's or the button's words as wishes for the planner.
export const wishesOf = (a) => { const l = (v) => (Array.isArray(v) ? v.map((x) => short(x, 60)).filter(Boolean).slice(0, 20) : []); return { span: ['day', 'week'].includes(a.span) ? a.span : null, want: l(a.want), avoid: l(a.avoid), swap: MEALS.includes(a.meal) ? { day: Number.isInteger(a.day) && a.day >= 1 && a.day <= 7 ? a.day : 1, meal: MEALS.indexOf(a.meal) } : null, cheaper: a.cheaper === true, have: l(a.have), liked: [], fresh: a.fresh === true }; };
export const foodTools = () => [planTool];
/// What lies ready in the assistant's own folder at each run.
export function foodReady(h, work) {
  const to = path.join(work, 'food');
  if (fs.lstatSync(to, { throwIfNoEntry:false })?.isSymbolicLink()) fs.rmSync(to);
  fs.mkdirSync(path.join(to, 'pictures'), { recursive:true });
  const put = (name, data) => {
    const file = path.join(to, name);
    fs.rmSync(file, { recursive:true, force:true });
    fs.writeFileSync(file, data, { flag:'wx' });
  };
  fs.rmSync(path.join(to, 'meals.json'), { force:true });
  for (const name of ['make.py','rules.md','plan.py','allergens.json','sources.json']) put(name,fs.readFileSync(path.join(PARTS,name)));
  put('profile.json', JSON.stringify(h.food, null, 1));
  return fs.readFileSync(path.join(PARTS,'rules.md'),'utf8');
}
/// What the owner reads when a plan is ready: plain words in their language, from make.py's own summary.
export function planSaid(f, out) {
  const o = (() => { try { return JSON.parse(String(out).trim().split('\n').at(-1)); } catch { return null; } })(), t = String(o?.output ?? out);
  const n = (re) => Number(re.exec(t)?.[1] ?? NaN), days = n(/(\d+) day/), items = n(/(\d+) shopping item/), priced = n(/(\d+)\/\d+ prices/), cost = /cost: ([\d.]+) ([A-Z]{3})/.exec(t);
  const lang = /^(nb|nn|no)\b/i.test(f.language) ? 'nb' : /^sv\b/i.test(f.language) ? 'sv' : 'en', money = cost ? `${Math.round(Number(cost[1])).toLocaleString(lang === 'en' ? 'en' : lang === 'nb' ? 'nb-NO' : 'sv-SE')} ${cost[2] === 'NOK' && lang !== 'en' ? 'kr' : cost[2]}` : '';
  if (!Number.isFinite(days) || !Number.isFinite(items)) return lang === 'nb' ? 'Planen din er klar. Åpne Mat-fanen for å se den.' : lang === 'sv' ? 'Din plan är klar. Öppna fliken Mat för att se den.' : 'Your plan is ready. Open the Food tab to see it.';
  const missing = Number.isFinite(priced) ? items - priced : 0, shop = f.shop && f.shop !== 'Any shop' ? f.shop : '';
  const instead = shopOf(f)?.instead, other = shopOf(f)?.name; // a shop with no open price list: say whose prices these are
  const L = {
    nb: [`Planen for ${days === 1 ? 'i morgen' : `${days} dager`} er klar, med ${items} ting å handle${money ? ` for omtrent ${money}` : ''}.`, missing ? `${missing} varer mangler pris.` : '', instead ? `${instead} har ingen åpen prisliste, så prisene er fra ${other}.` : '', 'Bytt et måltid med ett trykk på siden.', f.allergies?.length ? 'Sjekk alltid pakningen for allergener og spor.' : ''],
    sv: [`Planen för ${days === 1 ? 'i morgon' : `${days} dagar`} är klar, med ${items} saker att handla${money ? ` för ungefär ${money}` : ''}.`, missing ? `${missing} varor saknar pris.` : '', instead ? `${instead} har ingen öppen prislista, så priserna är från ${other}.` : '', 'Byt en måltid med ett tryck på sidan.', f.allergies?.length ? 'Kontrollera alltid förpackningen för allergener och spår.' : ''],
    en: [`Your plan for ${days === 1 ? 'tomorrow' : `${days} days`} is ready: ${items} things to buy${money ? `, about ${money}` : ''}${shop && money ? ` (prices from ${shopOf(f)?.name || shop})` : ''}.`, missing ? `${missing} of them have no price yet.` : '', instead ? `${instead} has no open price list, so the prices are from ${other}.` : '', 'Swap any meal with one tap on the page.', f.allergies?.length ? 'Always check the package for allergens and traces.' : ''] }[lang];
  return L.filter(Boolean).join(' ');
}

const patterns = JSON.parse(fs.readFileSync(path.join(PARTS, 'allergens.json'), 'utf8'));
const allergens = Object.fromEntries(Object.entries(patterns).map(([key, value]) => [key, new RegExp(value, 'iu')]));
const meat = /meat|kjøtt|kött|kylling|kyckling|chicken|svin|pork|fl[eä]sk|beef|storf[eé]|nötk|biff|steak|skinke|skinka|\bham\b|bacon|pølse|korv|sausage|salami|kalkun|turkey|kalkon|lamm|lamb|\blam\b|duck|andebryst|gelatin|spekeskinke|pepperoni|kjøttdeig|färs|karbonade|entrec|indrefilet|ytrefilet|kebab|burger|reinsdyr|\brein\b|\belg\b|elgkjøtt|hjort|\bkalv|veal|chorizo|prosciutto|postei|\blever\b|fårikål|\bvilt\b|mince|lammeskank/i;
const diets = { all: [], fish: ['meat'], vegetarian: ['meat','fish','crustaceans','molluscs'], vegan: ['meat','fish','crustaceans','molluscs','milk','egg','honey'] };
const exclusions = { ...allergens, meat, honey: /honning|honung|honey/i };
const aliases = ['kylling kyckling chicken','laks lax salmon','fisk fish','løk lök onion onions','tomat tomato tomatoes','sopp svamp mushroom mushrooms',
  'melk mjölk milk','ost cheese','egg ägg eggs','paprika pepper','torsk cod','banan banana','eple äpple apple','ris rice','potet potatis potato potatoes',
  'havregryn oats','brød bröd bread','bønner bönor beans','linser lentils','gulrot morot carrot','kikerter kikärtor chickpeas','brokkoli broccoli'].map(s => s.split(' '));
const lower = s => s.trim().toLowerCase().normalize('NFC');
/// Norwegian, Swedish, then other words for one food: the shop is searched in its own language, so "tuna" finds plain tunfisk, not a flavoured "Pulled Tuna".
const WORDS = ['tunfisk tonfisk tuna','kylling kyckling chicken','kyllingfilet kycklingfilé chicken-breast','laks lax salmon','torsk torsk cod','reker räkor shrimp prawns',
  'løk lök onion onions løg','rødløk rödlök red-onion','hvitløk vitlök garlic','tomat tomat tomato tomatoes','agurk gurka cucumber','paprika paprika bell-pepper',
  'sopp svamp mushroom mushrooms','spinat spenat spinach','gulrot morot carrot carrots','brokkoli broccoli broccoli','rødkål rödkål red-cabbage','aubergine aubergine eggplant','blomkål blomkål cauliflower','asparges sparris asparagus','selleri selleri celery','squash zucchini zucchini courgette',
  'potet potatis potato potatoes','søtpotet sötpotatis sweet-potato','ris ris rice','pasta pasta pasta','havregryn havregryn oats oatmeal','brød bröd bread toast',
  'melk mjölk milk','yoghurt yoghurt yogurt','gresk-yoghurt grekisk-yoghurt greek-yogurt','ost ost cheese','fetaost fetaost feta','smør smör butter','egg ägg eggs egg',
  'bønner bönor beans','linser linser lentils lentil','kikerter kikärtor chickpeas','eple äpple apple apples','banan banan banana bananas','bær bär berries',
  'jordbær jordgubbar strawberries strawberry','blåbær blåbär blueberries blueberry','appelsin apelsin orange oranges','avokado avokado avocado',
  'valnøtter valnötter walnuts','mandler mandlar almonds','honning honung honey','rapsolje rapsolja oil rapeseed-oil salatolje matolje cooking-oil vegetable-oil','spagetti spagetti spaghetti','nudler nudlar noodles','peanøtter jordnötter peanuts','quinoa quinoa quinoa kvinoa','olivenolje olivolja olive-oil','kjøttdeig köttfärs minced-beef ground-beef','skinke skinka ham',
  'tortilla tortilla tortilla wraps wrap','hvetemel vetemjöl flour wheat-flour mel mjöl','salt salt salt','pepper peppar black-pepper','sukker socker sugar','ananas ananas pineapple','nøtter nötter nuts','scampi scampi scampi','pastinakk palsternacka parsnip parsnips','purreløk purjolök leek leeks','sitron citron lemon','salat sallad lettuce salad','grønnkål grönkål kale','mais majs corn'].map(s => s.split(' ').map(w => w.replace(/-/g, ' ')));
/// More plain groceries, in Norwegian, Swedish and English, as small models write them. With WORDS, the aliases and
/// Matvaretabellen's names, these are the only words a shop is ever searched for: nothing else from a model leaves the computer.
const MORE_FOODS = `kål hodekål spisskål savoykål grønnkål kål frikadell frikadeller kjøttkaker kjøttboller köttbullar meatballs pea tofu hummus kesam kvarg skyr cottage kefir rømme fløte crème creme fraiche parmesan mozzarella halloumi cheddar brunost gulost geitost norvegia
jarlsberg ricotta mascarpone kremost smøreost margarin bacon pølse pølser kjøttboller kjøttkaker karbonader svinekjøtt svinefilet koteletter lammekjøtt biff entrecote
indrefilet kalkun kalkunfilet kyllinglår kyllingvinger andebryst makrell sild sei hyse ørret røye kveite sardiner ansjos krabbe blåskjell kaviar fiskekaker fiskeboller
fiskepinner bulgur couscous perlebygg byggryn hirse polenta gryn müsli musli granola cornflakes knekkebrød flatbrød lomper lompe rundstykker baguette ciabatta pitabrød
pita naan loff fullkornsbrød rugbrød mel gjær bakepulver makaroni lasagne lasagneplater penne fusilli tagliatelle risnudler basmatiris jasminris fullkornsris grøtris
persille dill basilikum koriander gressløk timian rosmarin oregano mynte ingefær chili paprikapulver kanel karri curry spisskummen muskat kardemomme vanilje laurbærblad
hvitkål spisskål kinakål rosenkål ruccola rucola isbergsalat hjertesalat romanosalat reddik reddiker rødbeter rødbete kålrot nepe jordskokk sellerirot stangselleri
fennikel artisjokk oliven kapers erter sukkererter aspargesbønner brekkbønner edamame sjalott sjalottløk vårløk purre champignon sjampinjong kantarell shiitake
gresskar butternut tomater cherrytomater pære pærer plomme plommer fersken nektarin aprikos druer drue kiwi mango papaya melon vannmelon granateple grapefrukt lime
klementin klementiner mandarin bringebær tyttebær multer solbær rips kirsebær rabarbra dadler rosiner svisker fiken kokos kokosmelk cashew cashewnøtter hasselnøtter
pistasj pekannøtter solsikkefrø gresskarkjerner chiafrø linfrø sesamfrø sesam tahini peanøttsmør mandelmelk havremelk soyamelk sennep majones soyasaus fiskesaus eddik
balsamico sirup buljong kraft tomatsaus tomatpuré pesto salsa kakao kikerter lettmelk helmelk skummetmelk kulturmelk syrnet
keso gräddfil grädde filmjölk fil smetana fläsk fläskfilé korv köttbullar kycklingfilé kycklinglår lax makrill räkor tonfisk fiskpinnar potatis sötpotatis morötter
rödlök vitlök purjolök gurka svamp champinjoner kantareller spenat grönkål vitkål rödkål blomkål ärtor bönor kikärtor nudlar bröd knäckebröd mjöl vetemjöl socker
peppar olja rapsolja olivolja äpple äpplen päron bananer apelsin citron jordgubbar blåbär hallon lingon vindruvor nötter mandlar valnötter jordnötter cashewnötter
honung sylt ägg mjölk persilja basilika gräslök ingefära senap majonnäs sojasås krossade bovete råg rågbröd fullkornsbröd fullkornspasta palsternacka rädisor rödbetor
cheese cream butter yogurt yoghurt eggs sausage sausages beef pork lamb turkey cod tuna mackerel herring shrimp prawns crab mussels rice noodles bread toast oats oatmeal
flour sugar vinegar potato potatoes carrot carrots onion onions garlic tomato tomatoes cucumber lettuce spinach kale cabbage broccoli cauliflower peas corn beans lentils
chickpeas mushrooms zucchini courgette eggplant aubergine peppers avocado apple apples banana bananas orange oranges lemon pear pears grapes berries strawberries
blueberries raspberries pineapple nuts almonds walnuts peanuts cashews seeds honey jam mustard mayonnaise ketchup stock broth tortilla wraps quinoa barley muesli cereal
parsley basil coriander cilantro ginger cinnamon paprika cumin thyme celery leek leeks parsnip beetroot radish olives feta raisins dates coconut tahini sesame chicken
salmon milk egg oil salt pepper pasta spaghetti ham fish breast fillet thighs mince
cottage-cheese cream-cheese sour-cream soy-sauce coconut-milk peanut-butter spring-onion rye-bread crispbread bagel pita-bread`.split(/\s+/).map((w) => w.replace(/-/g, ' '));
/// Words that only say which kind of a food: never searched alone, only with a food ("frozen peas", "gresk yoghurt").
const KINDS = new Set(`fersk ferske frossen frosne fryst frysta hel hele revet kokt kokte rå tørr tørre tørket hermetisk hermetiske hakket hakkede knuste mager magert lett
grov grovt fin røkt stekt brun brune hvit hvite rød røde grønn grønne gul gule søt naturell naturlig økologisk økologiske gresk greske fullkorn små store
färsk färska frusen hela riven kokta torkad torkade krossad mager lätt grova rökt brun bruna vit vita röd röda grön gröna gul gula söt ekologisk grekisk
fresh frozen whole grated cooked raw dried dry canned tinned chopped crushed lean light smoked brown white red green yellow sweet greek plain natural low fat
sliced ground minced boneless skinless organic baby cherry wholegrain wholemeal skimmed semi`.split(/\s+/));
/// Parts and forms of a food at the end of a compound: "kyllinglår", "sellerirot", "hvitløksfedd".
const PART = /^(filet|fileter|filé|lår|bryst|vinger|topper|buketter|biter|terninger|strimler|kjøtt|kött|rot|røtter|frø|frön|blader|skiver|mel|mjöl|gryn|flak|saft|melk|mjölk|ost|fedd|klyftor|klyfta|pulver|kjerner|bönor|bønner|ris|pasta|brød|bröd|filéer|bitar|kuber)$/u;
/// The parts of a food that are still that food, for what is at home: no milk, flour, juice, pasta or bread made of it.
const OWN_PART = /^(filet|fileter|filé|filéer|lår|bryst|vinger|topper|buketter|biter|bitar|terninger|kuber|strimler|kjøtt|kött|rot|røtter|blader|skiver|fedd|klyftor|klyfta|kjerner)$/u;
let vocabulary;
const foods = () => vocabulary ??= new Set([...WORDS.flat(), ...aliases.flat(), ...Object.keys(TABLE_NAMES), ...Object.values(TABLE_NAMES).flatMap((v) => v.split(/[\s,/]+/)), ...MORE_FOODS].map(lower).filter((w) => w.length >= 2 && !/\d/.test(w)));
/// The first part of a compound, with or without its linking s or e ("fullkorns", "kyllinge"): a food or a kind word.
/// Only an exact word: a near spelling would make "Tomasmelk" (a name) into tomato milk.
const headPart = (head, all) => head.length >= 2 && [head, head.replace(/[es]$/u, '')].some((h) => h.length >= 2 && (all.has(h) || KINDS.has(h)));
const knownPart = (token) => {
  const all = foods();
  if (all.has(token)) return true;
  for (const v of all) {
    if (v.length < 4 || v.includes(' ')) continue;
    // "fullkornswrap", "grovbrød": the first part must itself be a food or a kind word, so "OlaNordmannmelk" is no food.
    if (token.length > v.length + 1 && token.endsWith(v) && headPart(token.slice(0, -v.length), all)) return true;
    if (token.startsWith(v) && token.length > v.length) {                          // "kyllinglår", "hvitløksfedd"
      const rest = token.slice(v.length), plain = rest.replace(/^[es](?=\p{L}{3})/u, '');
      if (PART.test(rest) || PART.test(plain) || all.has(rest) || all.has(plain)) return true;
    }
  }
  return false;
};
/// Whether a search word is plainly a grocery: a word of the food vocabulary (any spelling a small model gets near), a compound
/// of one, or up to three such words with words for its kind. Never a name, a place or anything else from a model's answer.
export function foodWord(search) {
  const w = lower(String(search ?? ''));
  if (!/^[\p{L}][\p{L} -]{1,49}$/u.test(w)) return false;
  if (foods().has(w) || nearRow(w)) return true;
  const tokens = w.split(/[\s-]+/).filter(Boolean), food = (x) => knownPart(x) || Boolean(nearRow(x));
  return tokens.length >= 1 && tokens.length <= 3 && tokens.some(food) && tokens.every((x) => food(x) || KINDS.has(x));
}
/// The food word in the language of the shop the owner uses.
const shopWord = (word, f) => { const row = WORDS.find((r) => r.includes(word)) || nearRow(word); return row ? row[f?.country === 'se' ? 1 : f?.country === 'no' ? 0 : 2] : word; };
const distance = (a, b) => {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j-1] + 1, row[j-1] + (a[i-1] === b[j-1] ? 0 : 1)); row = next; }
  return row[b.length];
};
/// Small models misspell groceries: "hvitloek", "brokcol", "hvitlök", half in another alphabet. Find the one table word they meant, or none.
function nearRow(word) {
  const plainly = word.replace(/[^\p{Script=Latin}\s-]/gu, '').trim();
  // "hvitloek" is hvitløk, but "pastaer" is pasta: the word as written first, then with oe, ae, aa as ø, æ, å.
  const spelled = plainly.replace(/oe/g, 'ø').replace(/ae/g, 'æ').replace(/aa/g, 'å');
  const fold = (x) => x.normalize('NFD').replace(/\p{M}/gu, '').replace(/ø/g, 'o').replace(/æ/g, 'ae');
  for (const w of [...new Set([plainly, spelled])]) {
    const direct = WORDS.find((r) => r.includes(w));
    if (direct) return direct;
    // Written without ø, æ, å, ö or ä ("smor", "rodkal"), or with a linking ending ("egge", "torske", "eplene").
    const folded = WORDS.find((r) => r.some((x) => x.length >= 3 && fold(x) === fold(w)));
    if (folded) return folded;
    for (const end of ['ene', 'ne', 'er', 'e', 's']) {
      const stem = w.endsWith(end) ? w.slice(0, -end.length) : '';
      const row = stem.length >= 3 && WORDS.find((r) => r.includes(stem));
      if (row) return row;
    }
  }
  const w = spelled;
  // A guess only for longer words, from the same first letter, one wrong letter (two from 8 letters), and never across
  // allergens or meat: "salt" must not become "salat", "mjöl" (flour) not "melk", "ananas" not "banan".
  if (w.length < 4) return null;
  const limit = w.length >= 7 ? 2 : w.length >= 5 ? 1 : 0;
  const kinds = (x) => [...Object.entries(allergens).filter(([, re]) => re.test(x)).map(([k]) => k), ...(meat.test(x) ? ['meat'] : [])];
  const score = (r) => Math.min(...r.filter((x) => x[0] === w[0]).map((x) => x.length > w.length && x.startsWith(w) ? 0.5 : distance(w, x)));
  const ranked = WORDS.map((r) => [score(r), r]).filter(([n]) => n <= Math.max(limit, 0.5)).sort((a, b) => a[0] - b[0]);
  const best = ranked[0];
  // The guess may add a mark (the meal is checked again with it), never drop one the word had.
  return best && !(ranked[1] && ranked[1][0] === best[0]) && kinds(w).every((k) => kinds(best[1].join(' ')).includes(k)) ? best[1] : null;
}
// A pack or a dislike matches the food in any of its spellings ("Avocado" for avokado); a short word only as a whole word,
// so "ham" never matches "Champignon".
const matches = (text, word) => { const w0 = lower(word), t = lower(text);
  if ((aliases.find(group => group.includes(w0)) || [w0]).some(w => w && t.includes(w))) return true;
  const row = WORDS.find(r => r.includes(w0)); if (!row) return false;
  return row.map(w => w.replaceAll('-', ' ')).some(w => w.length >= 4 ? t.includes(w) : new RegExp('(^|[^\\p{L}])' + w + '($|[^\\p{L}])', 'u').test(t)); };
/// Whether two grocery words are the same food, as a whole: any spelling of it ("ägg", "eggs" for egg), or the food with a
/// part ("kyllingfilet" for kylling). Never by a part of the word: "løk" at home is not "hvitløk".
export function sameFood(a, b) {
  const x = lower(a), y = lower(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const group = (w) => [WORDS.find((r) => r.includes(w)) || nearRow(w), aliases.find((g) => g.includes(w))].filter(Boolean);
  const gx = group(x), gy = group(y);
  if (gx.some((g) => gy.includes(g)) || gx.some((g) => g.includes(y)) || gy.some((g) => g.includes(x))) return true;
  const stems = (w, g) => [w, ...g.flat()].filter((s) => s.length >= 3 && !s.includes(' '));
  // Only a real part of the food ("filet", "lår", "fedd"), never another product made of it: "kokos" is no "kokosmelk".
  const part = (word, food) => food.some((s) => word.startsWith(s) && OWN_PART.test(word.slice(s.length).replace(/^[es](?=\p{L}{3})/u, '')));
  return part(x, stems(y, gy)) || part(y, stems(x, gx));
}
function blocked(f, avoid, text) {
  const tag = [...f.allergies, ...diets[f.diet]].find(a => exclusions[a].test(text));
  if (tag) return tag;
  return [...avoid, ...f.dislikes.split(/[,;/\n]|\s+(?:og|och|and)\s+/i)].find(w => matches(text, w));
}
const liquid = /melk|mjölk|milk|juice|saft|fløte|grädde|cream|olje|olja|oil|eddik|vinäger|vinegar|saus|sås|sauce|kefir|yogh?urt/i;
const ranges = [
  [/olje|olja|oil|smør|smör|butter/i,5,30], [/^salt$|pepper$|krydder|krydda|spice|kanel|cinnamon/i,0.5,2],
  [/hvitløk|vitlök|garlic|ingefær|ingefära|ginger|chili/i,2,25],
  [/ost$|cheese|mandel|mandler|nøtt|nöt|nut|frø|frön|seeds/i,10,80],
  [/wrap|tortilla|brød|bröd|bread|pasta|^ris$|rice|havregryn|oats/i,25,180],
  [/melk|mjölk|milk|yogh?urt|kefir/i,50,400],
  [meat,80,250], [allergens.fish,80,250], [allergens.crustaceans,80,250]
];
const pieceWeights = [[/^(egg|ägg|eggs)$/,60],[/banan/,120],[/wrap|tortilla/,60],[/eple|äpple|apple/,150],
  [/potet|potatis|potato/,100],[/tomat/,90],[/gulrot|morot|carrot/,80],[/avokado|avocado/,150],[/løk|lök|onion/,100],
  // Bread counted in pieces means slices; crispbread a single crisp.
  [/agurk|gurka|cucumber/,325],[/brokkoli|broccoli/,400],[/blomkål|cauliflower/,600],[/squash|zucchini/,300],[/isberg|hjertesalat|salathode|lettuce/,350],
  [/rødkål|rödkål|hvitkål|vitkål|cabbage|kålhode/,1000],[/sitron|citron|lemon|lime/,110],[/appelsin|apelsin|orange/,195],
  [/knekkebrød|knäckebröd|crispbread/,13],[/^(brød|bröd|bread|loff|grovbrød|grovbröd)$/,40],[/rundstykke|frallor?|roll/,60],[/paprika|bell.pepper/,150]];
const pieceWeight = search => pieceWeights.find(([pattern]) => pattern.test(search))?.[1];
/// What the plan needs of one food, kept apart as grams and pieces, so 1 banana and 300 g of bananas are never "301".
const needOf = (items, people) => items.reduce((n, x) => x.pieces ? { ...n, pcs: n.pcs + x.pieces * people } : { ...n, g: n.g + (x.grams || 0) * people }, { g: 0, pcs: 0 });
/// That need in a pack's own unit, with the weight of one piece: Infinity when pieces must be weighed but no weight is known.
export function packNeed(need, unit, piece) {
  const { g = 0, pcs = 0 } = typeof need === 'number' ? { g: need } : need ?? {};
  if (unit === 'pcs') return pcs + (g ? (piece > 0 ? g / piece : Infinity) : 0);
  return g + (pcs ? (piece > 0 ? pcs * piece : Infinity) : 0);
}
const clean = s => String(s ?? '').replace(/^\s*<think>[\s\S]*?<\/think>/,'').trim().replace(/^```(?:json)?\s*|\s*```$/gi,'').trim();
const valid = (v, max) => typeof v === 'string' && v.trim() && v.length <= max && !/[\0]|undefined|\bNaN\b| · /i.test(v);
const normalized = s => lower(s).replace(/[^\p{L}\d]/gu,'');

export function checkMeal(answer, f, { avoid = [], exclude = [] } = {}) {
  let m;
  try { m = typeof answer === 'string' ? JSON.parse(clean(answer)) : answer; } catch { throw new Error('Reply with just one valid JSON object.'); }
  if (!valid(m?.name,100) || !Array.isArray(m.items) || m.items.length < 2 || m.items.length > 8 ||
      !Array.isArray(m.steps) || !m.steps.length || m.steps.some(s => !valid(s,900)) || m.steps.join('\n').length > 900)
    throw new Error('Give a name, 2 to 8 groceries and short steps as a list.');
  const maxTime = f.time === 'quick' ? 24 : 480; m.minutes = Math.round(Number(m.minutes));
  // A small model's minutes are a guess: a little over the limit is set to it, far over means a slow dish.
  if (Number.isFinite(m.minutes) && m.minutes > maxTime && m.minutes <= maxTime * 1.5) m.minutes = maxTime;
  if (!Number.isInteger(m.minutes) || m.minutes < 1 || m.minutes > maxTime) throw new Error('Use 1 to ' + maxTime + ' minutes.');
  if (exclude.some(name => normalized(name) === normalized(m.name))) throw new Error(m.name + ' was already planned. Choose a different dish.');
  const seen = new Set();
  const items = m.items.map(x => {
    if (!x || typeof x !== 'object') throw new Error('Give a search word and grams or pieces for each grocery.');
    // Small models write {"amount":2,"unit":"stk"} or "200 g": read what is meant instead of starting over.
    const amount = Number.parseFloat(x.grams ?? x.amount ?? x.quantity), unit = lower(String(x.unit ?? (typeof x.grams === 'string' ? x.grams.replace(/[\d.,\s]/g, '') : '') ?? ''));
    x = { search: x.search ?? x.name ?? x.food, ...(Number.isFinite(Number(x.pieces)) || /^(stk|pcs|pieces?|st|styck)$/.test(unit) ? { pieces: Math.round(Number(x.pieces ?? amount)) } : Number.isFinite(amount) ? { grams: amount * (UNIT_GRAMS[unit.replace(/\.$/, '')] ?? 1) } : {}) };
    if (!valid(x?.search,50) || !/^[\p{L}][\p{L} -]{1,49}$/u.test(x.search.trim()) || /rest(er|ar)?\b|leftover|undefined|^null$/i.test(x.search))
      throw new Error('Use one grocery word per item. List the actual foods even for leftovers.');
    const search = shopWord(lower(x.search), f);
    // A shop is searched with this word: only food words may leave the computer, so anything else is asked again.
    if ((f.country === 'no' || f.country === 'se') && !foodWord(search))
      throw new Error('Use a common grocery word for each item, such as ' + shopWord('ris', f) + ' or ' + shopWord('egg', f) + '. "' + short(x.search, 30) + '" is not a food.');
    if (seen.has(search)) throw new Error('List ' + search + ' only once.');
    seen.add(search);
    const [,min,max] = ranges.find(([pattern]) => pattern.test(search)) || [null,10,400];
    // Spices and salt come in tins and bags, never in pieces: "1 pepper" becomes an ordinary pinch in grams. A big vegetable
    // (a cucumber, a cauliflower) counted in pieces means slices or florets: weighed as a usual portion, never whole ones.
    if ('pieces' in x && Number.isInteger(x.pieces) && !(liquid.test(search) || meat.test(search) || allergens.fish.test(search) || (pieceWeight(search) ?? 0) >= 250 || /^(salt|pepper|peppar|krydder|krydda|kanel|spisskummen|oregano|basilikum|timian|karri|curry|chilipulver|paprikapulver)$/.test(search)))
      return { search, pieces:Math.min(6, Math.max(1, x.pieces)), min:1, max:6 };
    // Missing or odd grams ("to taste", 0, 2000) become an ordinary amount within the food's range; code scales portions later.
    const grams = Number.isFinite(x.grams) && x.grams > 0 ? Math.min(max, Math.max(min, x.grams)) : Math.round(min + (max - min) / 3);
    return { search, grams, min, max };
  });
  const note = m.steps.find(s=>/makes lunch tomorrow|lunsj i morgen|lunch i morgon/i.test(s));
  const leftovers = m.leftovers === true || m.makesLunchTomorrow === true ? 'Makes lunch tomorrow' : m.leftovers || note || '';
  if (leftovers && !valid(leftovers,300)) throw new Error('Keep the note about lunch short.');
  const conflict = blocked(f, avoid, [m.name, ...seen, ...m.steps, leftovers].join(' '));
  if (conflict) throw new Error('Leave out ' + conflict + ' completely, including in the steps.');
  return { name:m.name.trim(), minutes:m.minutes, items, steps:m.steps, ...(leftovers ? { leftovers } : {}) };
}

function mealPrompt(f, slot, state, wishes, exclude, basket, previous, aim) {
  // Search words in the shop's language; with no shop (another country), plain English, which every list reader can follow.
  const sw = f.country === 'se', no = f.country === 'no', lang = sw ? 'Swedish' : no ? 'Norwegian' : 'English';
  const [rice, beans, apple, carrot] = sw ? ['ris','bönor','äpple','morot'] : no ? ['ris','bønner','eple','gulrot'] : ['rice','beans','apple','carrot'];
  const share = [.22,.1,.25,.1,.33][slot];
  return [
    `One ${MEALS[slot]} for one adult. Name and steps in ${f.language}. JSON only. Examples:`,
    `{"name":"Rice bowl","minutes":20,"items":[{"search":"${rice}","grams":80},{"search":"${beans}","grams":150}],"steps":["Cook rice.","Add cooked beans."]}`,
    `{"name":"Slaw","minutes":5,"items":[{"search":"${apple}","pieces":1},{"search":"${carrot}","grams":80}],"steps":["Wash, grate and mix."]}`,
    `2-8 plain groceries, one ${lang} search word each. ${f.diet === 'fish' ? 'Fish allowed, no meat' : f.diet}. ${f.time === 'quick' ? 'Under 25 minutes.' : ''} ${f.money === 'less' || wishes.cheaper ? 'Cheap.' : 'Varied.'}`,
    aim ? `About ${Math.round(aim[0]*share)} kcal, ${Math.ceil(aim[1]*share)} g protein.` : f.goal === 'build' ? 'High protein.' : 'Balanced meal.',
    (f.allergies.length || f.dislikes || state.avoid.length) && 'Never use: ' + [...f.allergies,f.dislikes,...state.avoid].filter(Boolean).join(', '),
    exclude.length && 'Different from: ' + exclude.join(', '),
    wishes.open?.length && 'Use up these opened packs first, so no food is thrown away: ' + wishes.open.join(', '),
    basket.length && 'Vegetables and basics you may reuse: ' + basket.filter(w=>!MAIN.test(w) && !wishes.usedUp?.includes(w)).slice(-20).join(', '),
    basket.some(w=>MAIN.test(w)) && 'Main foods already used this week, choose others: ' + [...new Set(basket.filter(w=>MAIN.test(w)))].join(', '),
    wishes.usedUp?.length && 'Already eaten enough this week, leave out: ' + wishes.usedUp.join(', '),
    state.have.length && 'At home: ' + state.have.slice(-10).join(', '),
    state.liked.length && 'Likes: ' + state.liked.slice(-5).join(', '),
    wishes.want?.length && 'Requested: ' + wishes.want.join(', '),
    previous && `Use yesterday's ${previous.name}. List real ingredients again: ${previous.items.map(x=>x.search).join(', ')}. It must have ${leftoverFoods(previous).join(', ')}.`,
    slot === 4 && 'Optional "leftovers":"Makes lunch tomorrow".'
  ].filter(Boolean).join('\n');
}

const nutrition = p => p && Number.isFinite(p.kcal) && p.kcal >= 0 && p.kcal <= 1000 && Number.isFinite(p.protein) && p.protein >= 0 && p.protein <= 100;
async function tableRecords(get) {
  return daily('table.json',30,async () => {
    const data = JSON.parse((await fetched(TABLE,get)).body.toString('utf8'));
    return { foods: data.foods.map(x => {
      const c = id => x.constituents?.find(y => y.nutrientId === id)?.quantity ?? null;
      return { id: 'mvt-' + x.foodId, name:x.foodName, url:x.uri, source:'Matvaretabellen, Mattilsynet',
        per100:{ kcal:x.calories?.quantity ?? null, protein:c('Protein'), carbs:c('Karbo'), fat:c('Fett'), fibre:c('Fiber') },
        portions:(x.portions || []).filter(p=>p.unit==='g').map(p=>({name:p.portionName, grams:p.quantity})) };
    }) };
  });
}
/// Matvaretabellen's own names for foods whose word is not in them.
const TABLE_NAMES = { kyllingfilet: 'kylling, filet', 'gresk yoghurt': 'yoghurt, naturell, 2 % fett, gresk/tyrkisk', salat: 'isbergsalat', bær: 'bærmiks', kjøttdeig: 'kjøttdeig, storfe',
  sopp: 'sjampinjong', ost: 'gulost', fetaost: 'feta', pepper: 'pepper, sort', sukker: 'sukker, hvitt', rødløk: 'løk', reker: 'reker, rå',
  tunfisk: 'tunfisk, i vann', mais: 'mais, norsk', scampi: 'reker, rå',
  selleri: 'stangselleri', spagetti: 'pasta, naturell, tørr', nudler: 'nudler, hvete, uten egg, tørr', quinoa: 'quinoa, hvit, tørr', ris: 'ris, polert, langkornet, tørr', pasta: 'pasta, naturell, tørr', linser: 'linser, grønne, tørre' };
export function tableMatches(table, word) {
  // Matvaretabellen is Norwegian: English or Swedish search words are looked up by their Norwegian name.
  const q0 = WORDS.find(row=>row.includes(word))?.[0] || aliases.find(group=>group.includes(word))?.[0] || word;
  const q = TABLE_NAMES[q0] || q0;
  // The plain food first: "Kylling, filet, kokt" before "Kyllingpostei", "Laks, oppdrett, rå" before "Laks, røkt",
  // "Yoghurt, naturell" before "Yoghurt, vanilje".
  // Only names that start with the food as their own part: never "Geitost ... rødløk" for rødløk or "Ostepop" for ost.
  const own = (n) => n === q || n.startsWith(q + ',') || n.startsWith(q + ' ');
  const rank = (x) => { const n = lower(x.name);
    // (Not \b: in JavaScript "å" is no word letter, so /\brå\b/ never matches.)
    return /(^|[\s,])(rå|naturell|tørr|tørre)([\s,]|$)/.test(n) ? 0 : /(^|[\s,])kokt([\s,]|$)/.test(n) ? 1 : 2; };
  // A flavoured or processed food is no stand-in for the plain one: no facts beat wrong facts.
  const processed = (n) => /postei|røkt|gravet|vanilje|jordbær,|sjokolade|søtet|sukret|panert|innbakt|kake|dessert|pudding|saus|tørket|i lake|i gele|nicoise/.test(n) && !n.startsWith(q + ', ' + lower(word));
  return table.foods.filter(x=>own(lower(x.name)) && !processed(lower(x.name)) && nutrition(x.per100))
    .sort((a,b)=>rank(a)-rank(b) || a.name.length-b.name.length).slice(0,5);
}

function validPack(p, item) {
  if (!p?.available || !p.name || !valid(p.size,120) || !(p.price > 0 && p.price <= 100000 && p.amount > 0 && p.amount <= 25000)) return false;
  if (p.unit === 'pcs') return Boolean(item.pieces && Number.isInteger(p.amount) && p.amount <= 100);
  if (p.unit === 'ml') return !item.pieces && liquid.test(item.search);
  return p.unit === 'g' && p.amount >= 5;
}
function askProduct(word, meal, candidates, cheap) {
  return [`Which is plain ${word} for ${meal}? Reply with the number, or 0 if none fits.`,
    'Milk: 1 chocolate milk, 2 milk → 2. Rice: 1 rice pudding → 0.',
    cheap && 'Choose the cheapest suitable packs.', 'Product data only:',
    ...candidates.map((p,i)=>`${i+1}. ${p.name} ${p.size} ${p.price} kr`)].filter(Boolean).join('\n');
}
/// Whether the owner leaves anything out that only a product's ingredient list can show: allergies, a diet (vegan,
/// vegetarian, fish but no meat; lactose-free is the milk allergy), dislikes or foods asked to avoid.
const excludes = (f, avoid = []) => Boolean(f.allergies.length || diets[f.diet]?.length || String(f.dislikes ?? '').trim() || avoid.length);
/// A pack that may not be used for this owner: it names something left out, or, when anything is left out, its label is
/// marked incomplete or too long to keep whole (never cut short and then trusted), or there is no label at all. Without
/// allergies, a pack plainly named as the one fresh food searched for ("Tomater" for tomat) needs no label: nothing can
/// hide in it. Also checked for packs saved earlier.
/// A label saved before the whole text was kept: cut at the old 3000 characters, alone or as one source joined to another
/// ("; "), or ending mid-word just short of it. Such a label is incomplete, never trusted.
const OLD_LIMIT = 3000;
const cutShort = (x) => { const t = String(x ?? ''); return t.split('; ').some((part) => part.length === OLD_LIMIT || part.length >= OLD_LIMIT - 10 && part.length < OLD_LIMIT && /[\p{L}\d]$/u.test(part)); };
export function unsafePack(f, avoid, p, word = '') {
  if (blocked(f,avoid,[p.name,p.size,p.ingredients,p.allergens].join(' '))) return true;
  if (!excludes(f, avoid)) return false;
  if (p.incomplete || [p.ingredients, p.allergens].some(x => String(x ?? '').length > DECLARATION || cutShort(x))) return true;
  const labelled = p.declaration || String(p.ingredients ?? '').trim() || String(p.allergens ?? '').trim();
  return !labelled && (f.allergies.length > 0 || !(word && plainPack(p.name, word)));
}
function shopping(f, state, wishes, io, products, facts) {
  const { ask, step, save } = io, shop = io.shop === undefined ? openShop(f,io) : io.shop;
  const searches = new Map(), details = new Map();
  const cheaper = wishes.cheaper || f.money === 'less';
  let table;
  const unsafe = (p, word) => unsafePack(f,state.avoid,p,word);
  async function factFor(word) {
    table ??= (io.table || tableRecords)(io.get);
    const fact = tableMatches(await table,word).find(x=>!blocked(f,state.avoid,x.name));
    if (fact) facts[fact.id] = { ...fact, source:'Matvaretabellen, Mattilsynet' };
    return fact;
  }
  return async (item, meal, need) => {
    const word = item.search;
    const resolve = async p => {
      // One whole thing sold by the piece with a known weight (a loaf, a cabbage) is shared by weight across meals:
      // "4 pieces of bread" are slices, never four loaves.
      const whole = p?.unit === 'pcs' && p.amount === 1 ? p.grams || pieceWeight(word) : 0; // "Agurk, 1 stk" has no weight of its own
      if (whole >= 100) p = { ...p, unit: 'g', amount: whole, grams: whole };
      if (p && (!validPack(p,item) || unsafe(p,word))) return null;
      // The page maker checks the same: a pack with no label is only taken as the plain food it is named for.
      if (p && excludes(f,state.avoid) && !f.allergies.length && plainPack(p.name,word)) p = { ...p, plain: true };
      let piece = pieceWeight(word);
      if (p?.unit === 'pcs' && p.grams) piece = p.grams / p.amount;
      let fact = !nutrition(p?.per100) || item.pieces && (!piece || p?.unit === 'pcs' && !p.grams) ? await factFor(word) : null;
      if (!fact && p && !nutrition(p.per100)) fact = await factFor(lower(p.name).split(/\s+/)[0]); // "olivenolie" finds "Olivenolje Extra Virgin"
      if (p && !nutrition(p.per100) && !fact && /^(salt|pepper|peppar|krydder|krydda|spice|kanel|kanel|paprikapulver|chilipulver|oregano|basilikum|timian|karri|curry)/i.test(word)) p.per100 = { kcal:0, protein:0, carbs:0, fat:0, fibre:0 };
      if (!nutrition(p?.per100) && !fact) return null;
      const measured = fact?.portions?.find(x=>/^(stk\.?|stykke|stykk|piece|pcs|1 stk\.?)(\s|$)/i.test(x.name))?.grams;
      if (item.pieces && !(p?.unit === 'pcs' && p.grams)) piece = measured || piece;
      if (item.pieces && (!(piece >= 1 && piece <= 1000) || (!p || p.unit === 'pcs' && !p.grams) && !measured)) return null;
      if (p) {
        if (!nutrition(p.per100) && fact) {
          p.per100 = fact.per100;
          p.nutritionSource = fact.id;
        }
        await shop.photograph?.(p,save);
        products[p.id] = p;
        step(`Chose ${p.name} ${p.size}, ${p.price} kr${p.kassal ? ' (price checked ' + p.at.slice(0,10) + ')' : ''}`);
      }
      return { product:p?.id || null, fact:fact?.id || null, piece };
    };
    if (!shop) return resolve(null);
    if (!foodWord(word)) return null; // only food words are ever sent to a shop
    step(`Looking for ${word} at ${shop.name}…`);
    if (!searches.has(word)) searches.set(word,await shop.search(word));
    // Sweets, tea, coffee and soft drinks share words with food ("Tyrkisk Peber", "Sitron Te"): never an ingredient unless asked for.
    // Oda shows the aisle only in a product's details, so this is checked again there.
    // Aisles that are not people's food at all (animals, cleaning, hygiene) are never an ingredient.
    const notFood = p => /^(dyr|djur)\b|dyremat|djurmat|kjæledyr|husdyr|husdjur|rengjøring|rengöring|husholdning|hushåll|hygiene|hygien|vask|tvätt|apotek|helse og|hälsa/i.test(p.aisle || p.category || '');
    const treat = p => notFood(p) || /godteri|sjokolade|smågodt|pastill|tyggegummi|^te$|kaffe|brus|energidrikk|godis|choklad|läsk|^dryck|snacks|chips|iskrem|glass|dessert|kjeks|kex|kaker|bakverk/i.test(p.aisle || p.category || '') &&
      !/te\b|tea|kaffe|kaffi|coffee|sjokolade|choklad|chocolate|godteri|godis|brus|läsk|saft|juice|chips|is\b|iskrem|glass|dessert|kjeks|kake|cake|pudding|panna/i.test(word);
    const all = searches.get(word).filter(p=>p.available && p.price > 0 && !treat(p)), named = all.filter(p=>matches(p.name,word));
    const FLAVOUR = /smak|tacosmak|chili|hvitløk|krydret|kryddad|marinert|marinerad|topping|chips|dressing|saus|sås|sauce|snack|bar\b|pulled|panert|panerad|ferdig|färdig|gratinert|i olje|i tomat|grillet|grillad|røkt|rökt|sukker|socker|sjokolade|choklad|mini\b|jordbær|bringebær|vanilje|vanilj|skivet|strimlet|halv|hel\b/i;
    const plain = p => (lower(p.name).split(/\s+/)[0] === lower(word) ? 0 : lower(p.name).startsWith(lower(word).slice(0,4)) ? 1 : 2) + (FLAVOUR.test(p.name + ' ' + (p.size||'')) && !FLAVOUR.test(word) ? 3 : 0) + Math.max(0, lower(p.name).split(/\s+/).length - 2) * 0.3;
    // Price per gram for every pack, pieces by their usual weight, so noodles never look cheaper than eggs by mixing units.
    const kilo = p => !(p.amount > 0) ? p.price : p.unit === 'pcs' ? p.price / p.amount / (p.grams && p.amount ? p.grams / p.amount : pieceWeight(word) || 100) : p.price / p.amount;
    // The shop's own first answer shows the aisle the word belongs to: eggs are in dairy and eggs, bananas in fruit, not in snacks or noodles.
    const aisle = all.find(p => named.includes(p))?.category ?? all[0]?.category;
    const score = p => plain(p) + (named.includes(p) ? 0 : 2) + (aisle && p.category && p.category !== aisle ? 3 : 0) + (item.pieces ? (p.unit === 'pcs' ? 0 : 0.5) : 0);
    const candidates = all.slice(0,16).sort((a,b)=>score(a)-score(b) || kilo(a)-kilo(b)).slice(0,5);
    if (!candidates.length) return null;
    const cost = p => {
      const amount = packNeed(need, p.unit, p.unit === 'pcs' && p.grams && p.amount ? p.grams / p.amount : pieceWeight(word));
      return p.price * (p.byWeight ? amount / 1000 : Math.ceil(amount / p.amount));
    };
    if (cheaper) candidates.sort((a,b)=>cost(a)-cost(b));
    const answer = clean(await ask(askProduct(word,meal,candidates,cheaper), { temperature:0, max_tokens:8 }));
    // Small models often answer "none" to a plain pack such as "Torskefilet" for "torsk". The ranking already put the plainest
    // pack first; when it is plainly the food (its word in the name, not flavoured, the right aisle), take it rather than give up.
    // Plainly the food means plainPack (never "Riskrem" for ris or "Eggnudler" for egg); the shop's own first hit decides the aisle.
    // The aisle comes from the shop's first plainly named hit (its very first hit can be a soup or a ready meal).
    const plainAisle = all.find(p => plainPack(p.name, word))?.category;
    const sure = candidates.find(top => plainPack(top.name, word) && !(FLAVOUR.test(top.name + ' ' + (top.size||'')) && !FLAVOUR.test(word)) &&
      (!plainAisle || !top.category || top.category === plainAisle)) ?? null;
    // Every pack taken, the model's own pick too, is plainly the same food: its name is the food ("Eggpasta" and
    // "Vegetarpålegg" are not egg), not flavoured, from the food's aisle. Otherwise the meal is asked again.
    const same = p => (plainPack(p.name, word) || endsAsFood(p.name, word)) && !(FLAVOUR.test(p.name + ' ' + (p.size||'')) && !FLAVOUR.test(word)) &&
      (!plainAisle || !p.category || p.category === plainAisle);
    const chosen = /^[1-8]$/.test(answer) && +answer <= candidates.length ? candidates[+answer-1] : null;
    // A pick that is another product gives way to the first pack that is the food; a "0" only to a pack named plainly for it.
    const picked = chosen && same(chosen) ? chosen : chosen ? candidates.find(same) ?? null : sure;
    if (!picked) return null;
    const first = picked;
    const ordered = [first,...candidates.filter(p=>p!==first && same(p))];
    // Reorder equivalent packs only. The model may have rejected a
    // cheaper flavoured, mixed or prepared product.
    if (cheaper) {
      const rank = p => lower(p.name) === lower(first.name) ? cost(p) : Infinity;
      ordered.sort((a,b)=>rank(a)-rank(b));
    }
    for (const c of ordered) {
      if (!details.has(c.id)) {
        try { details.set(c.id,await shop.detail(c)); }
        catch { details.set(c.id,null); }
      }
      const p = details.get(c.id);
      if (!p || p.id !== c.id || p.shop !== shop.name || p.currency !== (f.country === 'no' ? 'NOK' : 'SEK') || treat(p)) continue;
      if (!same(p)) continue; // the details name another food
      const ref = await resolve(p);
      if (ref) return ref;
    }
    return null;
  };
}

// A last resort can only combine foods we actually resolved. Never invent a
// product, or tell someone to eat a raw ingredient that needs cooking.
function simpleMeal(pool, f, constraints) {
  const ready = /^(banan|eple|äpple|pære|päron|appelsin|kiwi|gulrot|morot|agurk|gurka|tomat|blåbær|blåbär|jordbær|jordgubbar|yogh?urt|skyr|kvarg|ost|grovbrød|brød|bröd|knekkebrød|knäckebröd|havregryn|mandler|mandlar|valnøtter|valnötter|melk|mjölk)$/;
  const foods = [...pool.values()].filter(x=>ready.test(x.search));
  const instruction = /^sv/i.test(f.language) ? 'Skölj frukt och grönt. Servera tillsammans.' :
    /^(nb|no|nn)/i.test(f.language) ? 'Skyll frukt og grønt. Server sammen.' : 'Wash fruit and vegetables. Serve together.';
  for (let i=0; i<foods.length; i++) for (const b of foods.slice(i+1)) {
    const a = foods[i], name = a.search + ' + ' + b.search;
    if (constraints.exclude.some(n=>normalized(n)===normalized(name))) continue;
    return { ...checkMeal({ name, minutes:5, items:[a,b], steps:[instruction] }, f, constraints), fallback:true };
  }
  throw new Error('I could not make a different meal from the checked groceries.');
}

/// Food that keeps for weeks: what is left of it is not waste.
const KEEP = /potet|potatis|potato|\bløk|\blök|onion|rødløk|rödlök|gulrot|morot|carrot|eple|äpple|apple|sitron|citron|lemon|kål\b|salt|pepper|peppar|krydder|krydda|spice|kanel|olje|olja|oil|eddik|soya|soja|sukker|socker|honning|honung|\bmel\b|mjöl|\bris\b|rice|pasta|nudler|havregryn|müsli|bulgur|couscous|quinoa|linser|bønner|bönor|hermetisk|knuste|frys|fryst|nøtter|nötter|mandler|frø|frön|buljong|sennep|senap|majones|ketchup|saus|sås|tortilla|knekkebrød/i;
const MAIN = new RegExp([meat.source, allergens.fish.source, 'tun|tunfisk|tonfisk|tuna|laks|lax|salmon|torsk|egg|ägg|tofu|bønner|bönor|beans|linser|linsor|lentils|kikerter|kikärtor|chickpeas|kjøttdeig|kycklingfärs'].join('|'), 'i');
const DISH = /\b(hash|scramble|skillet|frittata|wrap|wraps|toast|parfait|bowl|salad|salat|sallad|smoothie|stir.?fry|wok|omelett?e?|grøt|gröt|oatmeal|porridge|pasta|taco|suppe|soppa|soup|sandwich|smørbrød|smörgås|pizza|gryte|gryta|stew)\b/i;
/// The last resort when no new meal works: an earlier meal of the same slot this week (never a breakfast as dinner), never the
/// one the owner asked to swap, and only one that keeps every wish (allergy, diet, dislike, avoid) as it stands now.
export function mealAgain(days, i, j, f, avoid = [], swapped = '') {
  // Snacks (slots 1 and 3) stand in for each other, and so do lunch and dinner (2 and 4), also earlier the same day.
  // Breakfast only for breakfast.
  const pair = { 1: [1, 3], 3: [1, 3], 2: [2, 4], 4: [2, 4] }[j] ?? [j];
  const earlier = days.slice(0, i).flatMap((d) => [...pair].reverse().map((k) => d?.[k]));
  if (pair.length > 1 && j === pair[1]) earlier.push(days[i]?.[pair[0]]);
  for (const m of earlier.filter(Boolean).reverse()) {
    if (swapped && m.name === swapped) continue;
    const text = [m.name, ...m.items.map((x) => x.search || x.label || ''), ...(m.steps || []), m.cook || ''].join(' ');
    if (blocked(f, avoid, text)) continue;
    return { ...m, fallback: true };
  }
  return null;
}
/// Plain words when a meal repeats what the week already has too often, so the AI thinks of something else.
function often(days, meal, slot) {
  const planned = days.flat().filter(Boolean), main = (m) => m.items.map((x) => x.search).filter((w) => MAIN.test(w)), dish = (m) => (DISH.exec(m.name)?.[1] ?? '').toLowerCase().replace(/s$/, '').replace(/[^a-zæøåäö]/g, '');
  // One fresh grocery about once a day at most, in any meal: a week of spinach is neither varied nor cheap. Keeping basics may come back.
  for (const w of new Set(meal.items.map((x) => x.search).filter((w) => !KEEP.test(w)))) {
    const n = planned.filter((m) => m.items.some((x) => x.search === w)).length;
    if (n >= 7) return `Use something other than ${w}: it is already in ${n} meals this week.`;
  }
  // Breakfasts and snacks may repeat, as they do in most homes. Lunches and dinners should not feel the same all week.
  if (slot !== 2 && slot !== 4) return '';
  const meals = days.flatMap((d) => [d[2], d[4]]).filter(Boolean);
  for (const w of main(meal)) { const n = meals.filter((m) => main(m).includes(w)).length; if (n >= 3) return `Choose another main food than ${w}: it is already in ${n} lunches and dinners this week.`; }
  const d = dish(meal); if (d) { const n = meals.filter((m) => dish(m) === d).length; if (n >= 3) return `Make something other than a ${d}: the week already has ${n}.`; }
  return '';
}
/// What a meal is made of, whatever its name: "Laks med ris" and "Laks og ris 2" with the same groceries are the same dish.
const contentOf = (m) => [...new Set(m.items.map((x) => x.search))].sort().join('|');
/// An earlier lunch (or dinner) of this plan, or a dinner of the last two weeks, with the same groceries under another name.
export function sameDish(days, meal, slot, history = [], date = null) {
  if (slot !== 2 && slot !== 4) return null;
  const key = contentOf(meal);
  const twin = days.map((d) => d?.[slot]).find((m) => m && m !== meal && !m.fallback && contentOf(m) === key);
  if (twin) return twin.name;
  if (slot === 4) return history.find((h) => h.items === key && (!date || Math.abs(date - Date.parse(h.date)) < 14 * 86400000))?.name ?? null;
  return null;
}
/// The food a leftover lunch must have from the dinner before: its main foods (fish, meat, eggs, beans), else its fresh groceries.
export const leftoverFoods = (dinner) => { const all = [...new Set(dinner.items.map((x) => x.search))], main = all.filter((w) => MAIN.test(w)); return main.length ? main : all.filter((w) => !KEEP.test(w)); };
/// Whether the plan backs a dinner's "makes lunch tomorrow": the next lunch is planned and has the dinner's main food.
export function leftoversBacked(dinner, lunch) {
  const need = leftoverFoods(dinner);
  return Boolean(lunch) && need.length > 0 && lunch.items.some((x) => need.includes(x.search));
}
/// The days as the page shows them: a leftover promise only where the next lunch really is made from that dinner.
/// The leftover promise is taken out of the cooking steps too ("Save half for tomorrow's lunch.").
export function promisesKept(days) {
  return days.map((d, i) => d.map((m, j) => j === 4 && m?.leftovers && !leftoversBacked(m, days[i + 1]?.[2]) ? withoutPromise(m) : m));
}
const LEFTOVER_WORDS = /lunch|lunsj|matpakke|matlåda|matlåde|leftover|rester\b|restene|til i morgen|till i morgon|for tomorrow|i morgen|i morgon|tomorrow|neste dag|nästa dag|next day|dobbel porsjon|dubbel portion|double portion|ekstra porsjon|extra portion/i;
const sentencesOf = (step) => String(step).match(/[^.!?]+[.!?]*\s*/g) ?? [String(step)];
/// A clause that only keeps food for later: "save half for lunch", "sett av halvparten", "lag dobbel porsjon".
const RESERVE = /^(?:then |så |og så |sedan |deretter )?(?:save|keep|set aside|put aside|reserve|pack|store|refrigerate|chill|spar|ta vare på|legg (?:til side|bort|av|igjen)|sett (?:til side|av|igjen)|pakk|oppbevar|gjem|spara|lägg (?:undan|åt sidan|av)|ställ undan|packa|förvara)\b|^(?:make|cook|lag|laga|gjør|gör) (?:a |en |ei |et )?(?:double|dobbel|dubbel|extra|ekstra) (?:portion|porsjon|portioner|porsjoner|batch|mengde)(?: (?:for|til|till) [^,;]*)?[.!]?$/i;
// Clause boundaries inside one sentence: a comma or semicolon, or "and", "og", "och", "then" between two parts.
const CLAUSE = /(,\s*(?:and|og|och|then|så|sedan|deretter)?\s+|;\s*|\s+(?:and|og|och|then|så|sedan|deretter)\s+)/i;
/// One sentence without its leftover part. Only clauses that wholly keep food for later go; a sentence that cannot be split
/// that way (the leftover words are inside the cooking) is kept whole.
function withoutLeftover(sentence) {
  if (!LEFTOVER_WORDS.test(sentence)) return sentence;
  const end = /([.!?]*)(\s*)$/.exec(sentence), body = sentence.slice(0, sentence.length - end[0].length);
  const parts = body.split(CLAUSE), clauses = parts.filter((_, n) => n % 2 === 0);
  const reserve = clauses.map((c) => LEFTOVER_WORDS.test(c) && RESERVE.test(c.trim()) || /^(?:for|til|till) (?:lunch|lunsj|matpakke|matlåda|tomorrow|i morgen|i morgon)/i.test(c.trim()));
  const kept = clauses.filter((_, n) => !reserve[n]);
  if (kept.some((c) => LEFTOVER_WORDS.test(c))) return sentence;
  if (!kept.length) return '';
  // The kept clauses with the separators that stood between them: "Cook chicken thoroughly and save half." is "Cook chicken thoroughly."
  let out = '';
  for (let n = 0; n < clauses.length; n++) {
    if (reserve[n]) continue;
    if (out) out += parts[2 * n - 1] ?? ' ';
    out += clauses[n];
  }
  out = out.trim().replace(/[,;]$/, '');
  return out.charAt(0).toUpperCase() + out.slice(1) + (end[1] || '.') + end[2];
}
function withoutPromise({ leftovers, ...meal }) {
  void leftovers;
  if (!Array.isArray(meal.steps)) return meal;
  const steps = meal.steps.map((s) => sentencesOf(s).map(withoutLeftover).join('').trim()).filter(Boolean);
  return { ...meal, steps: steps.length ? steps : meal.steps };
}
const dateAt = (start,i) => new Date(Date.parse(start) + i * 86400000);
const names = days => days.flat().filter(Boolean).map(m=>m.name);
export async function foodPlan(f, wishes, io) {
  const { py, ask, load, save, step = () => {} } = io;
  const write = async data => {
    const r = await py('write',JSON.stringify(data));
    let result;
    try { result = JSON.parse(r.out.trim().split('\n').at(-1)); } catch { /* plain publisher summary */ }
    if (r.code || result?.ok === false || (!result && !/\bready\b/i.test(r.out))) throw new Error(short(result?.why || r.out || 'The page could not be written.',400));
    return result || { output:r.out };
  };
  const initial = await write({ wishes });
  if (!initial.state) return { meals:[], text:planSaid(f,initial.output) };
  const { state, aim } = initial, { days, history, links } = state;
  const products = await load('products.json'), facts = await load('facts.json'), old = await load('plan.json');
  const select = shopping(f,state,wishes,{...io,step},products,facts);
  // Which price sources the owner's country has and whether their robots.txt lets Smia read them; shown on the page.
  // It runs beside the planning and never holds it up; the last page of the run shows it when it is done.
  const sourcesChecked = io.shop === undefined && !io.noSources ? load('sources.json').catch(() => null).then((own) => checkSources(f.country, { ...io, all: own?.countries ? own : undefined })).then((found) => save('found-sources.json', JSON.stringify(found))).catch(() => {}) : null;
  // The run waits for it before it ends, so no request outlives the run.
  try { return await planWeek(); } finally { await sourcesChecked; }
  async function planWeek() {
    const pool = new Map(), basket = new Set(), fallbacks = [];
    const need = new Map();
    for (const m of days.flat().filter(Boolean)) for (const item of m.items) {
      const key = item.search;
      basket.add(key);
      const a = need.get(key) ?? { g: 0, pcs: 0 }, b = needOf([item], f.people);
      need.set(key, { g: a.g + b.g, pcs: a.pcs + b.pcs });
      if (!wishes.cheaper) pool.set(key,item);
    }
    const wanted = [...(wishes.want || [])];
    const have = new Set(state.have.map(lower));
    const repick = new Set(wishes.cheaper ? basket : []);
    async function link(item, meal) {
      const key = item.search;
      if (!/^[\p{L}][\p{L} -]{1,49}$/u.test(key)) throw new Error('Use one grocery word.');
      // A pack chosen in an earlier run is checked again as the owner's wishes stand now, and chosen anew when it fails.
      if (Object.hasOwn(links,key) && products[links[key].product] && unsafePack(f,state.avoid,products[links[key].product],key)) repick.add(key);
      if (!Object.hasOwn(links,key) || repick.has(key)) {
        const ref = await select(item,meal,need.get(key) || needOf([item],f.people));
        if (!ref) throw new Error(`No suitable pack with checked ingredients and nutrition for ${key}. Choose another food.`);
        links[key] = ref;
        repick.delete(key);
      }
      const ref = links[key], p = products[ref.product];
      // The pack chosen earlier counts pieces and this meal weighs (or the other way round): with a known piece weight, convert.
      if (p && !validPack(p,item) && ref.piece >= 1) {
        if (p.unit === 'pcs' && item.grams) Object.assign(item, { pieces: Math.min(6, Math.max(1, Math.round(item.grams / ref.piece))), min: 1, max: 6, grams: undefined });
        else if (p.unit === 'g' && item.pieces) Object.assign(item, { grams: Math.round(item.pieces * ref.piece), min: Math.round(ref.piece), max: Math.round(6 * ref.piece), pieces: undefined });
        for (const k of ['grams','pieces']) if (item[k] === undefined) delete item[k];
      }
      if ((p && !validPack(p,item)) || (item.pieces && !ref.piece)) throw new Error('Use a different unit for ' + key + '.');
      if ([...have].some(w=>sameFood(key,w))) have.add(key);
      pool.set(key,item);
    }
    /// Fresh food left in packs the plan has already opened, biggest share first, so new meals use it up and little is thrown away.
    function openPacks() {
      const used = new Map();
      for (const m of days.flat().filter(Boolean)) for (const x of m.items) used.set(x.search, [...(used.get(x.search) || []), x]);
      const out = [];
      for (const [word, items] of used) {
        const p = products[links[word]?.product];
        if (!p || !(p.amount > 0) || p.byWeight || KEEP.test(word + ' ' + p.name)) continue;
        // Pieces and grams of the same food are counted in the pack's own unit.
        const n = packNeed(needOf(items, f.people), p.unit, p.unit === 'pcs' && p.grams ? p.grams / p.amount : links[word]?.piece || pieceWeight(word));
        if (!Number.isFinite(n)) continue;
        const left = Math.ceil(n / p.amount) * p.amount - n;
        if (left > 0 && left / p.amount >= 0.15) out.push([left / p.amount, `${word} ${Math.round(left)}${p.unit === 'pcs' ? ' pcs' : p.unit === 'ml' ? ' ml' : ' g'}`]);
      }
      return out.sort((a, b) => b[0] - a[0]).slice(0, 6).map((x) => x[1]);
    }
    let output;
    async function publish(count, weekday) {
      step(`Working out portions, packs and prices for ${weekday}…`);
      const active = days.slice(0,count);
      const refs = Object.fromEntries(active.flat().flatMap(m=>m.items.map(x=>[x.search,links[x.search]])));
      const records = (key,all) => Object.fromEntries(Object.values(refs).filter(r=>r[key]).map(r=>[r[key],all[r[key]]]));
      await save('next-products.json', JSON.stringify(records('product',products)));
      await save('next-facts.json', JSON.stringify(records('fact',facts)));
      // An interrupted week stays a part of the week it was meant to be, also after an edit.
      const result = await write({state:{...state, days:promisesKept(active), links:refs, have:[...have], partial:count<(state.planned || days.length)}});
      state.keep = count;
      output = result.output;
    }
    for (const [i,day] of days.entries()) {
      const date = dateAt(state.start,i), weekday = date.toLocaleDateString('en',{weekday:'long',timeZone:'UTC'});

      for (let j=0; j<day.length; j++) {
        if (day[j]) {
          for (const item of day[j].items) await link(item,day[j].name);
          continue;
        }

        const exclude = names([day]);
        if (j === 4) exclude.push(...history.filter(h=>Math.abs(date-Date.parse(h.date))<14*86400000).map(h=>h.name));
        else for (const d of days.slice(Math.max(i-2,0),i+3)) {
          if (d[j]) exclude.push(d[j].name);
          if ((j===1 || j===3) && d[4-j]) exclude.push(d[4-j].name);
        }
        if (state.change && old.days?.[i]?.[j]) exclude.push(old.days[i][j].name);
        const previous = j===2 && days[i-1]?.[4]?.leftovers ? days[i-1][4] : null;
        // A fresh grocery already in a meal a day is used up for the rest of the week, so even a small model is told so before it answers.
        const count = new Map(); for (const m of days.flat().filter(Boolean)) for (const w of new Set(m.items.map(x=>x.search))) if (!KEEP.test(w)) count.set(w,(count.get(w)||0)+1);
        const usedUp = [...count].filter(([,n])=>n>=7).map(([w])=>w);
        const constraints = { avoid:state.avoid, exclude:[...new Set(exclude)] };
        const prompt = mealPrompt(f,j,state,{...wishes,want:wanted,open:openPacks().filter(w=>!usedUp.includes(w)),usedUp},constraints.exclude,[...basket],previous,aim);
        // Include the writer in the retry loop for the final slot. A bad swap
        // must fit around the other four meals, whose portions stay frozen.
        const accept = async meal => {
          day[j] = meal;
          if (j===4) history.push({date:date.toISOString().slice(0,10),name:meal.name,items:contentOf(meal)});
          try {
            // A change publishes the whole plan once every open meal is made (a swapped dinner can open the next lunch too).
            if (state.change) { if (days.every((d) => d.every(Boolean))) await publish(days.length,weekday); }
            else if (j===4) await publish(i+1,weekday);
          } catch (error) {
            if (j===4) history.pop();
            day[j] = null;
            throw error;
          }
        };
        let fault = '', nearly = null; // a good meal that only repeats the week: better than a bare fallback
        // Early in the week nothing is bought yet, so there is no simple meal to fall back on: give a small model more tries.
        // With no simple meal and no earlier meal to fall back on, a failed slot would end the whole plan: try harder.
        const rescue = (() => { try { simpleMeal(pool,f,constraints); return true; } catch { return Boolean(mealAgain(days,i,j,f,state.avoid)); } })();
        const tries = rescue ? 3 : 8;
        for (let attempt=0; attempt<tries; attempt++) {
          if (attempt === 3) fault += '\nKeep it very simple: 2 or 3 everyday groceries, one word each, such as the ones a small shop always has.';
          step(`Thinking of ${weekday}'s ${MEALS[j]}…`);
          try {
            const answer = await ask(prompt + fault,{temperature:attempt===2 || attempt===tries-1 ? 0 : .7, max_tokens:700, json:true});
            const meal = checkMeal(answer,f,constraints);
            // A renamed copy of a meal this week (or a dinner of the last two weeks) is no new meal, not even as a near miss.
            const twin = sameDish(days, meal, j, j === 4 ? history : [], date);
            if (twin) throw new Error(`${meal.name} is the same dish as ${twin} with another name. Make something different.`);
            const tooOften = often(days, meal, j);
            if (tooOften) { nearly ??= meal; throw new Error(tooOften); }
            if (previous && !leftoversBacked(previous, meal)) throw new Error('This lunch is made from yesterday’s dinner: include ' + leftoverFoods(previous).join(', ') + '.');
            for (const item of meal.items) await link(item,meal.name);
            await accept(meal);
            break;
          } catch (e) {
            if (e.name === 'AbortError' || e.message === 'Stopped') throw e;
            const reason = e.cmd ? 'The AI program could not answer.' : short(e.message,200);
            fault = '\nTry again. ' + reason;
            step('Trying another idea. ' + reason);
          }
        }
        if (!day[j] && nearly) {
          try { for (const item of nearly.items) await link(item,nearly.name); await accept(nearly); } catch { day[j] = null; }
        }
        if (!day[j]) {
          let simple;
          try { simple = simpleMeal(pool,f,constraints); }
          catch (e) {
            // Eating a meal of this week again beats having no plan at all: the same slot first, as checked as it was.
            simple = mealAgain(days, i, j, f, state.avoid, state.change && old.days?.[i]?.[j]?.name);
            if (!simple) throw e;
          }
          await accept(simple);
          fallbacks.push(day[j].name);
          step('Made a simple meal from checked foods: ' + day[j].name);
        }
        for (const x of day[j].items) basket.add(x.search);
        for (let n=wanted.length-1; n>=0; n--) if (matches(day[j].name+' '+day[j].items.map(x=>x.search).join(' '),wanted[n])) wanted.splice(n,1);
      }
      // Pantry, likes, shorter spans and cheaper packs do not generate meals.
      if (i===days.length-1 && !output) await publish(days.length,weekday);
    }
    const note = /^sv/i.test(f.language) ? 'Enkel måltid med kontrollerade varor' : /^(no|nb|nn)/i.test(f.language) ? 'Enkelt måltid med sjekkede varer' : 'I made a simple meal from checked groceries';
    return { meals:names(days), text:planSaid(f,output) + (fallbacks.length ? ' ' + note + ': ' + fallbacks.join(', ') + '.' : '') };
  }
}

// Long plans outlive the MCP bridge's 125 second request timeout. A subsequent
// call joins the same run, without regenerating an already published day.
export async function foodCall(live, start) {
  live.food ??= Promise.resolve().then(start);
  let timer;
  try {
    const result = await Promise.race([live.food, new Promise(resolve => { timer=setTimeout(resolve,90000); })]);
    return { text: result ? 'Done. Report this briefly to the owner.\n'+result.text :
      'Still working. Call food_plan again with no arguments to continue this same plan.' };
  } finally { clearTimeout(timer); }
}

export async function foodAnswer(env, prompt, options, local, signal) {
  const { SMIA_AI_KEY:key, SMIA_AI_MODEL:model, SMIA_AI_URL:url } = env;
  const { json, ...rest } = options || {};
  const response = await modelFetcher()(url + '/chat/completions', {
    method:'POST', redirect:'error', signal,
    headers:{'content-type':'application/json', ...(key ? {authorization:'Bearer '+key} : {})},
    // A local llama.cpp model is held to valid JSON by a grammar when a meal is asked for; small models drift otherwise.
    body:JSON.stringify({model, messages:[{role:'user',content:prompt}], ...rest,
      ...(local ? {chat_template_kwargs:{enable_thinking:false}, ...(json ? {response_format:{type:'json_object'}} : {})} : {})})
  });
  if (!response.ok) throw new Error('The meal assistant answered ' + response.status);
  return (await response.json()).choices?.[0]?.message?.content || '';
}
