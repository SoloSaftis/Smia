// Shop records come from public lookups only. Never use another chain's price.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { getPage, pace, turn, resting, slowDown, refusal, robotsCheck, robotsOk, robotsAllow, resetSites } from './helper-web.mjs';
// One robots.txt cache and one pace for every page Smia fetches: they live in helper-web.mjs.
export { pace, robotsOk, robotsAllow, resetSites };
import { smiaFolder, writeJson } from './settings.mjs';

const VERSION = JSON.parse(fs.readFileSync(new URL('../smia/version.json', import.meta.url), 'utf8')).version;
const AGENT = `Smia/${VERSION} (food assistant, product lookup on request)`;
const SHOPS = { no: { name: 'Oda', at: 'https://oda.com' }, se: { name: 'Mathem', at: 'https://www.mathem.se' } };
const chains = { SPAR: 1210, MENY: 1300, JOKER: 1220 };
export function shopOf({ country, shop }) {
  if (country !== 'se' && country !== 'no') return null;
  if (country === 'se') return SHOPS.se;
  const key = (shop || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (/^(ODA|ANY(SHOP)?|VALGFRI|VALFRI|HVILKENSOMHELST|VILKENSOMHELST)?$/.test(key)) return SHOPS.no;
  if (Object.hasOwn(chains, key)) return { name: key === 'JOKER' ? 'Joker' : key, chain: chains[key], at: 'https://' + key.toLowerCase() + '.no' };
  // Only shops Kassalapp knows. Plain "Coop" means Coop's largest chain; any other name uses Oda's prices and says so,
  // never a made-up shop code that would find nothing.
  const store = new Map([['REMA','REMA_1000'],['REMA1000','REMA_1000'],['EXTRA','COOP_EXTRA'],['COOPEXTRA','COOP_EXTRA'],['COOP','COOP_EXTRA'],
    ['COOPMEGA','COOP_MEGA'],['COOPPRIX','COOP_PRIX'],['COOPMARKED','COOP_MARKED'],['COOPOBS','COOP_OBS'],['KIWI','KIWI'],['BUNNPRIS','BUNNPRIS']]).get(key);
  if (!store) return { ...SHOPS.no, instead: shop.trim().slice(0, 40) };
  const names = { REMA_1000: 'REMA 1000', COOP_EXTRA: 'Coop Extra', COOP_MEGA: 'Coop Mega', COOP_PRIX: 'Coop Prix', COOP_MARKED: 'Coop Marked', COOP_OBS: 'Coop Obs', KIWI: 'KIWI', BUNNPRIS: 'Bunnpris' };
  return { name: names[store], store };
}

const pending = new Map();
export async function daily(name, days, make) {
  const file = path.join(smiaFolder(), 'food', name);
  try {
    if (Date.now() - fs.statSync(file).mtimeMs < days * 86400000) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* new or incomplete */ }
  if (!pending.has(file)) pending.set(file, Promise.resolve().then(make).then(data => {
    writeJson(file, data);
    return data;
  }).finally(() => pending.delete(file)));
  return pending.get(file);
}
/// How pages are fetched. Tests put an offline stand-in here, so nothing reaches the internet.
export const net = { get: getPage };
/// Every shop page: robots.txt allows it, one request a second, nothing more after "too many requests", and a few
/// tries when the shop is briefly down. Redirects are checked by getPage itself, each against its own site.
export async function fetched(url, get = net.get) {
  for (let n = 0; ;) {
    const at = new URL(url), ok = await robotsOk(url, { get, agent: AGENT });
    if (ok !== 'yes') throw refusal(at, ok);
    await turn(at.host);
    if (resting(at.host)) throw refusal(at, 'busy');
    const r = await get(url, { agent: AGENT, most: 40e6, limit: 30000, paced: true });
    if (r.status === 200) return r;
    // The site that said so is the one left alone: after a redirect, that is where it led.
    if (r.status === 429) { let host = at.host; try { host = new URL(r.url ?? url).host; } catch { /* the first site */ } throw slowDown(host); }
    if (![500, 502, 503].includes(r.status) || n++ >= 2) throw new Error(`The shop answered ${r.status}`);
    await pace.sleep(1500 * 2 ** (n - 1));
  }
}
const number = (v) => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/)?.[0]); return Number.isFinite(n) ? n : null; };
/// "Saktevoksende kylling, 950 g", "6 x 0,33 l", "12 stk" as an amount in g, ml or pieces.
export function amountOf(size) {
  // "10 stk à 60 g", "12 stk 63-73 g", "3 pk 1 l": a count, then what one of them weighs, is the whole pack.
  const each = /(\d+)\s*(?:stk|st|pk|pcs)\.?\s*(?:à|á|a|x|×|of|ca\.?)?\s*(?:ca\.?\s*)?(\d+(?:[.,]\d+)?)(?:\s*-\s*(\d+(?:[.,]\d+)?))?\s*(kg|hg|g|l|dl|cl|ml)(?![\p{L}])/u.exec(String(size ?? '').toLowerCase());
  if (each) {
    const one = (Number(each[2].replace(',', '.')) + Number((each[3] ?? each[2]).replace(',', '.'))) / 2;
    const [k, unit] = { kg: [1000, 'g'], hg: [100, 'g'], g: [1, 'g'], l: [1000, 'ml'], dl: [100, 'ml'], cl: [10, 'ml'], ml: [1, 'ml'] }[each[4]];
    const amount = Math.round(Number(each[1]) * one * k);
    if (amount > 0) return { amount, unit };
  }
  const all = [...String(size ?? '').toLowerCase().matchAll(/(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|g|gram|hg|l|liter|dl|cl|ml|stk|st|pk|pcs)(?![\p{L}])/gu)]; const m = all.find((x) => !/^(stk|st|pk|pcs)$/.test(x[3])) ?? all[0]; if (!m) return { amount: null, unit: null };
  const [k, unit] = { kg: [1000, 'g'], hg: [100, 'g'], g: [1, 'g'], gram: [1, 'g'], l: [1000, 'ml'], liter: [1000, 'ml'], dl: [100, 'ml'], cl: [10, 'ml'], ml: [1, 'ml'] }[m[3]] ?? [1, 'pcs']; return { amount: Math.round(Number(m[1] ?? 1) * Number(m[2].replace(',', '.')) * k * 100) / 100, unit };
}
const short = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export function productOf(p, country) {
  // Eggs and fillets sold by the piece: the price per kilo tells what they weigh.
  const size = amountOf(p.name_extra), kilo = p.unit_price_quantity_abbreviation === 'kg' ? number(p.gross_unit_price) : null, named = amountOf(p.full_name), grams = size.unit === 'g' ? size.amount : named.unit === 'g' ? named.amount : size.unit !== 'ml' && kilo ? Math.round((number(p.gross_price) / kilo) * 1000) : null;
  const shop = SHOPS[country], local = p.detailed_info?.local?.[0] ?? {}, rows = (t) => (t?.rows ?? []).map((r) => [short(r.key, 80).toLowerCase(), short(r.value, 20000)]), find = (l, re) => l.find(([k]) => re.test(k))?.[1] ?? '', n = rows(local.nutrition_info_table), c = rows(local.contents_table), kcal = number(find(n, /^energi/).match(/([\d.,]+)\s*kcal/i)?.[1]), g = (re) => number(find(n, re));
  return { ean: eanOf(p.ean ?? p.gtin ?? p.barcode ?? find(c, /^(ean|gtin|strekkode|streckkod)/)), picture: null,
    image: p.images?.[0]?.thumbnail?.url, promotion: short(p.promotion?.name ?? p.promotions?.[0]?.name, 120),
    id: `${country}-${p.id}`, shop: shop.name, name: short(p.full_name, 160), size: short(p.name_extra, 80), ...size, grams, price: number(p.gross_price), currency: short(p.currency, 3), unit_price: p.gross_unit_price ? `${p.gross_unit_price}/${short(p.unit_price_quantity_abbreviation, 10)}` : '', url: `${shop.at}/${country === 'no' ? 'no' : 'se'}/products/${Number(p.id)}-${short(p.slug, 120).replace(/[^\w-]/g, '')}/`, at: new Date().toISOString(), available: p.availability?.is_available !== false,
    ...declared(c.filter(([k]) => /^ingrediens/.test(k)).map(([, v]) => v).filter(Boolean).join('; '), c.filter(([k]) => /allergen|inneholder|innehåller|spor|spår/.test(k)).map(([k, v]) => `${k}: ${v}`).join('; ')), per100: kcal === null ? null : { kcal, protein: g(/^protein/), carbs: g(/^karbo|^kolhydrat/), fat: g(/^fett/), fibre: g(/fiber/) }, aisle: short(p.categories?.[0]?.parents?.[0]?.name ?? p.categories?.[0]?.name, 60) };
}
/// The whole ingredient and allergen text, never cut short: when it is longer than the publisher keeps (6000 characters),
/// it is left out and the product is marked incomplete, so it is never taken for someone with allergies.
export const DECLARATION = 6000;
function declared(ingredients, allergens) {
  if (ingredients.length <= DECLARATION && allergens.length <= DECLARATION) return { ingredients, allergens };
  return { ingredients: '', allergens: '', incomplete: true };
}
const eanOf = v => /^\d{8,14}$/.test(String(v)) ? String(v) : '';
const link = v => typeof v === 'string' && /^https:\/\//.test(v) ? v : '';
const array = v => Array.isArray(v) ? v : [];
function label(data) {
  const rows = array(data.nutrition ?? data.nutritionalContent);
  const value = pattern => number(rows.find(r => pattern.test(r.displayName || r.name))?.amount);
  const kcal = value(/^(kalorier|energi_kcal|kcal)$/i);
  const allergens = data.allergens;
  return {
    ...declared(typeof data.ingredients === 'string' ? data.ingredients : '', typeof allergens === 'string' ? allergens : array(allergens).filter(a => a.code !== 'FRI')
      .map(a => a.displayName || a.name || String(a)).join(', ')),
    declaration: array(allergens).length > 0 || Boolean(data.ingredients || typeof allergens === 'string' && allergens),
    per100: kcal === null ? null : { kcal, protein: value(/^protein$/i), carbs: value(/^karbohydrater$/i), fat: value(/^fett(_totalt)?$/i), fibre: value(/^kostfiber$/i) }
  };
}
function combine(a, b) {
  return { ...a, ingredients: [...new Set([a.ingredients, b.ingredients].filter(Boolean))].join('; '),
    allergens: [...new Set([a.allergens, b.allergens].filter(Boolean))].join('; '),
    declaration: a.declaration || b.declaration, ...(a.incomplete || b.incomplete ? { incomplete: true } : {}), per100: b.per100?.protein != null ? b.per100 : a.per100 };
}
export function ngProduct(hit, shop, word) {
  const d = hit.contentData || hit, ean = eanOf(d.ean || hit.contentId);
  if (!ean || d.isForSale === false || d.isOutOfStock || d.containsAlcohol) return null;
  const byWeight = d.productSoldByWeight === true || d.unit === 'kg';
  const desc = short(hit.description || d.subtitle || d.packageSize, 80);
  // "L Frokostegg 63-73g" is the weight of one egg, not of the pack: then the shop's own pack weight counts.
  const ranged = /\d+\s*[-–]\s*\d+\s*g\b/i.test(desc);
  const size = byWeight ? '1 kg' : amountOf(desc).amount && !ranged ? desc : d.weight > 0 ? Math.round(d.weight * 1000) + ' g' : ranged ? '' : desc;
  const slug = hit.path || d.slugifiedUrl || '';
  const url = /^\/[\w/-]+$/.test(slug) ? shop.at + (slug.startsWith('/nettbutikk/varer/') ? slug : '/nettbutikk/varer' + slug)
    : shop.at + '/nettbutikk/sok?q=' + encodeURIComponent(word);
  const image = hit.imageId || d.imagePath;
  return { id: 'no-' + shop.chain + '-' + ean, ean, shop: shop.name, name: short(hit.title, 160), size, ...amountOf(size),
    grams: byWeight ? 1000 : d.weight > 0 ? Math.round(d.weight * 1000) : null, byWeight, price: number(d.pricePerUnit),
    promotion: short(d.promotionDisplayName || (d.usesPromotionPrice ? 'Tilbud' : ''), 120), currency: 'NOK', available: true,
    aisle: short(d.shoppingListGroupName || d.categoryName, 60), category: short(d.categoryName, 60), at: new Date().toISOString(), url, picture: null,
    image: image ? 'https://bilder.ngdata.no/' + image + '/medium.jpg' : '', ...label(d) };
}

export function kassalProduct(data, shop) {
  const ean = eanOf(data.ean);
  const offers = array(data.offers).filter(o => o.store_code === shop.store && number(o.price) > 0 && /^\d{4}-\d\d-\d\d/.test(o.checked_at));
  const offer = offers.sort((a,b) => b.checked_at.localeCompare(a.checked_at))[0];
  if (!ean || !offer) return null;
  const weight = short([data.weight, data.weight_unit].join(' '), 50);
  const size = amountOf(weight).amount ? weight : short(data.name, 100);
  return { id: 'no-' + shop.store.replace(/[^A-Z0-9_]/g, '').slice(0,30) + '-' + ean, shop: shop.name, ean,
    name: short([data.name, data.brand].join(' '), 160), size, ...amountOf(size), available: true,
    price: number(offer.price), currency: 'NOK', promotion: short(offer.promotion,120), at: offer.checked_at, kassal: true,
    url: link(offer.merchant_url), image: link(data.image), picture: null, ...label(data) };
}

// One rolling limit across all jobs, including the session handshake.
const requests = [];
async function throttle() {
  for (;;) {
    while (requests.length && requests[0] <= Date.now() - 60000) requests.shift();
    if (requests.length < 60) { requests.push(Date.now()); return; }
    await sleep(Math.max(1, requests[0] + 60000 - Date.now()));
  }
}
const KASSAL = 'https://kassal.app/mcp';
export function kassalClient(post = (...a) => fetch(...a), get = net.get) {
  let session, sequence = 0, ready;
  async function send(method, params) {
    // Kassalapp is a site like any other: its robots.txt, one request a second, and nothing more after "too many requests".
    const at = new URL(KASSAL), ok = await robotsOk(KASSAL, { get, agent: AGENT });
    if (ok !== 'yes') throw refusal(at, ok);
    await throttle();
    await turn(at.host);
    // A call that waited its turn while another was told "too many requests" is never sent.
    if (resting(at.host)) throw refusal(at, 'busy');
    const id = method === 'notifications/initialized' ? undefined : ++sequence;
    const response = await post(KASSAL, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'user-agent': AGENT, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    if (response.status === 429) throw slowDown(at.host);
    if (!response.ok) throw new Error('Kassalapp answered ' + response.status);
    if (method === 'initialize') session = response.headers.get('mcp-session-id');
    if (id === undefined) { await response.body?.cancel(); return; }
    let reply;
    if (response.headers.get('content-type')?.includes('text/event-stream')) {
      let buffer = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk;
        const events = buffer.split(/\r?\n\r?\n/); buffer = events.pop();
        for (const event of events) {
          const line = event.split(/\r?\n/).filter(s => s.startsWith('data:')).map(s => s.slice(5)).join('\n');
          if (!line) continue;
          const message = JSON.parse(line);
          if (message.id === id) { reply = message; break; }
        }
        if (reply) break;
      }
    } else reply = await response.json();
    if (!reply?.result || reply.result.isError) throw new Error('Kassalapp could not find that product');
    return reply.result;
  }
  return async (name, args) => {
    ready ??= send('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'Smia', version: VERSION } })
      .then(() => send('notifications/initialized'));
    await ready;
    const result = await send('tools/call', { name, arguments: args });
    const data = result.structuredContent ?? JSON.parse(result.content.find(c => c.type === 'text').text);
    return data.result ?? data.data ?? data;
  };
}

export function openShop(profile, { get = net.get, cache = daily, kassal = kassalClient(undefined, get) } = {}) {
  const shop = shopOf(profile), country = profile.country;
  if (!shop) return null;
  const json = async url => JSON.parse((await fetched(url, get)).body.toString('utf8'));
  const product = (ean, days) => cache(`kassal-${days}-${ean}.json`, days, async () => {
    const r = await kassal('get_product', { ean });
    const p = r.product ? { ...r, ...r.product } : r;
    if (p.ean && eanOf(p.ean) !== ean) throw new Error('Wrong product number');
    return { ...p, ean };
  });
  async function search(word) {
    const q = encodeURIComponent(word);
    if (shop.chain) {
      const data = await json(`https://platform-rest-prod.ngdata.no/api/episearch/${shop.chain}/products?search=${q}&page_size=10`);
      return data.hits.map(h => ngProduct(h, shop, word)).filter(Boolean);
    }
    if (shop.store) {
      const result = await cache('search-' + encodeURIComponent(shop.store).slice(0,60) + '-' + q.slice(0,150) + '.json', 1,
        () => kassal('search_products', { query: word, store: shop.store }));
      const hits = array(result.products ?? result.results ?? result.items ?? result).filter(p => eanOf(p.ean)).slice(0,8);
      // Some searches contain only summaries. Resolve missing offers in small groups.
      const list = [];
      for (let i = 0; i < hits.length; i += 3) {
        const batch = await Promise.all(hits.slice(i,i+3).map(async p => kassalProduct(p, shop) ||
          kassalProduct(await product(eanOf(p.ean), 1), shop)).map(p => p.catch(() => null)));
        list.push(...batch.filter(Boolean));
      }
      return list;
    }
    const data = await json(shop.at + '/api/v1/search/?q=' + q);
    return data.products.filter(p => /^\d{1,9}$/.test(p.id)).map(p => productOf(p, country));
  }
  async function detail(p) {
    if (shop.store) return kassalProduct(await product(p.ean, 1), shop);
    if (!shop.chain) {
      const raw = await json(shop.at + '/api/v1/products/' + p.id.slice(3) + '/');
      return String(raw.id) === p.id.slice(3) ? productOf(raw, country) : null;
    }
    try { p = combine(p, label(await product(p.ean, 7))); } catch { /* use the shop's label */ }
    if ((!p.declaration || p.per100?.protein == null) && p.url.includes('/nettbutikk/varer/')) {
      try {
        // NG embeds the product's own JSON in its shop page.
        const html = (await fetched(p.url, get)).body.toString('utf8').replaceAll('\\"','"');
        const start = html.indexOf('{"gtin":"' + p.ean + '"');
        if (start >= 0) {
          // Limit parsing to this GTIN. Related products can follow it.
          const text = html.slice(start);
          let depth = 0;
          for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}]/g)) {
            if (token[0] === '{') depth++;
            if (token[0] === '}' && --depth === 0) {
              p = combine(p, label(JSON.parse(text.slice(0, token.index+1))));
              break;
            }
          }
        }
      } catch { /* Matvaretabellen can still provide nutrition */ }
    }
    return p;
  }
  async function photograph(p, save) {
    if (!link(p.image) || !/^[\w-]+$/.test(p.id)) return;
    // The page fits every picture into the same small square, so a smaller size is enough: try it when the first is too large.
    for (const url of pictureSizes(p.image)) {
      try {
        const r = await fetched(url, get);
        const ext = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp' }[r.type.split(';')[0]];
        if (ext && r.body.length <= 60000) {
          await save('pictures/' + p.id + '.' + ext, r.body);
          p.picture = p.id + '.' + ext;
          return;
        }
      } catch { /* try the next size; keep the name and price if no picture comes */ }
    }
  }
  return { ...shop, search, detail, photograph };
}

/// The same product picture from large to small, for shops whose picture addresses name their size.
export function pictureSizes(url) {
  const m = /^(https:\/\/bilder\.ngdata\.no\/.+\/)(large|medium|small)(\.(?:jpg|png|webp))$/.exec(url);
  if (!m) return [url];
  const order = ['large', 'medium', 'small'];
  return order.slice(order.indexOf(m[2])).map((size) => m[1] + size + m[3]);
}

const SOURCES = new URL('../assistants/food/sources.json', import.meta.url);
/// The price sources to try for a country, each with what its robots.txt says, checked at most once a month.
/// `all` is the assistant's own copy of the template's sources.json, which it may have added to; else the template's.
export async function checkSources(country, { get = net.get, cache = daily, all = JSON.parse(fs.readFileSync(SOURCES, 'utf8')) } = {}) {
  const list = [...(all.countries[country] ?? []), ...(all.countries['*'] ?? [])].filter((x) => x && /^https:\/\//.test(String(x.url)) && String(x.name || '').length <= 80).slice(0, 40);
  return cache(`sources-${/^[a-z]{2,5}$/.test(country) ? country : 'other'}.json`, 30, async () => {
    const out = [];
    for (const s of list) {
      const row = { name: s.name, url: s.url, kind: s.kind, note: s.note || '', ready: s.status === 'ready', checked: new Date().toISOString().slice(0, 10) };
      try {
        // The same robots.txt check and cache as every page fetch.
        const { ok, status } = await robotsCheck(s.url, { get, agent: AGENT });
        row.allowed = ok === 'yes';
        row.why = ok === 'no' ? 'robots.txt forbids it' : ok === 'busy' ? (resting(new URL(s.url).host) ? 'too many requests' : 'did not answer') : status === 200 ? 'robots.txt allows it' : 'no robots.txt';
      } catch { row.allowed = false; row.why = resting(new URL(s.url).host) ? 'too many requests' : 'did not answer'; }
      out.push(row);
      await sleep(get === getPage ? 400 : 0);
    }
    return { country, rules: all.rules, sources: out };
  });
}
