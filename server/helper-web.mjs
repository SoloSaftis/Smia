// Pages from the internet for an assistant. Its container has no network; this fetches one public page at a
// time and never anything of this computer or the home network, also not through a redirect or a name
// that points there.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { setTimeout as sleep } from 'node:timers/promises';

const closed = new net.BlockList(), open6 = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) closed.addSubnet(a, n, 'ipv4');
for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed.addSubnet(a, n, 'ipv6'); open6.addSubnet('2000::', 3, 'ipv6');
export const isPublic = (ip) => (net.isIPv4(ip) ? !closed.check(ip, 'ipv4') : net.isIPv6(ip) ? open6.check(ip, 'ipv6') && !closed.check(ip, 'ipv6') : false);
const NO = 'That address is on this computer or the home network, where assistants cannot go';
/// Looks a name up and gives only public addresses; the connection then goes to exactly these.
const guard = (find) => (name, options, done) => find(name, { all: true }, (e, list) => { if (e) return done(new Error('There is no such site')); if (!list.length || !list.every((x) => isPublic(x.address))) return done(new Error(NO)); return options?.all ? done(null, list) : done(null, list[0].address, list[0].family); });
/// Every page an assistant or the meal planner fetches, the first and each one a redirect leads to, is checked against its
/// site's robots.txt and waits its turn (one request a second to each site). `robots: false` is only for fetching a
/// robots.txt itself, so the check never asks itself; it still waits its turn. `paced: true` says the caller has already
/// checked and paced the first address (the shop fetcher does, for its stand-ins in tests too); redirects are still checked here.
export async function getPage(address, { find = dns.lookup, request, most = 8e6, limit = 30000, agent, robots = true, paced = false } = {}) {
  let url; const end = Date.now() + limit;
  for (let hop = 0; hop < 6; hop++) {
    try { url = new URL(address, url); } catch { throw new Error('Give a full address, https://…'); }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) throw new Error('Only ordinary http and https addresses'); const host = url.hostname.replace(/^\[|\]$/g, ''); if (net.isIP(host) && !isPublic(host)) throw new Error(NO);
    if (!(paced && hop === 0)) await gate(url, { robots, find, request, agent });
    const r = await one(url, { find, request, most, agent, limit: end - Date.now() });
    if (r.to === undefined) {
      // "Too many requests" from the page a redirect led to rests that site, not the one the first address named.
      if (r.status === 429) slowDown(url.host);
      return { ...r, url: url.href };
    }
    address = r.to;
  }
  throw new Error('That page sends on without end');
}

/// At most one request a second to each site, robots.txt and redirects included. Tests may set a clock.
export const pace = { gap: 1000, now: () => Date.now(), sleep: (ms) => sleep(ms) };
const nextAt = new Map(), slowed = new Map(), STOP = 36e5;
/// What each site's robots.txt said, for a day: the one cache for every fetch. A site that could not be asked is asked again next time.
const seen = new Map();
export async function turn(host) {
  for (;;) {
    const wait = (nextAt.get(host) ?? 0) - pace.now();
    if (wait <= 0) break;
    await pace.sleep(wait);
  }
  nextAt.set(host, pace.now() + pace.gap);
}
/// A site that answered "too many requests" is left alone for an hour, never asked again sooner.
export const resting = (host) => pace.now() - (slowed.get(host) ?? -Infinity) < STOP;
export const slowDown = (host) => { slowed.set(host, pace.now()); return new Error(`${host} asked Smia to slow down (too many requests), so Smia leaves it for now`); };
/// Forget what is known about sites (robots.txt, pauses): for tests, and a new start.
export function resetSites() { seen.clear(); nextAt.clear(); slowed.clear(); }
export const refusal = (at, ok) => new Error(ok === 'no' ? `${at.hostname} asks programs not to read this page, so Smia leaves it`
  : resting(at.host) ? `${at.host} asked Smia to slow down (too many requests), so Smia leaves it for now`
  : `${at.hostname} did not answer about which pages programs may read, so Smia leaves it for now`);
const fresh = (rules) => rules && pace.now() - rules.at <= 864e5;
/// What robots.txt says about one address: ok is 'yes', 'no' or 'busy' (not asked now), with the status robots.txt answered.
/// `get` fetches robots.txt itself (getPage, or a stand-in in tests); that fetch waits its turn like any other.
/// A stand-in transport (`cache: null`) keeps nothing, so a test's made-up site never stays in the real cache.
export async function robotsCheck(address, { get = getPage, agent, cache = seen } = {}) {
  const at = new URL(address);
  if (resting(at.host)) return { ok: 'busy', status: 429 };
  let rules = cache?.get(at.origin);
  if (!fresh(rules)) {
    let text = '', open = true, status = 0;
    try {
      await turn(at.host);
      if (resting(at.host)) return { ok: 'busy', status: 429 };
      const r = await get(at.origin + '/robots.txt', { agent, most: 2e6, limit: 15000, robots: false, paced: true });
      status = r.status;
      if (r.status === 429) slowDown(at.host);
      if (r.status === 200) text = r.body.toString('utf8');
      // No robots.txt (4xx) allows everything; a busy or broken site (429, 5xx) is left alone for now.
      else open = r.status >= 400 && r.status < 500 && r.status !== 429;
    } catch (e) { if (e.message === NO || e.message === 'There is no such site') throw e; open = false; }
    rules = { at: pace.now(), text, open, status };
    if (open) cache?.set(at.origin, rules);
  }
  return { ok: !rules.open ? 'busy' : robotsAllow(rules.text, at.pathname + at.search) ? 'yes' : 'no', status: rules.status };
}
export const robotsOk = async (address, options) => (await robotsCheck(address, options)).ok;
/// Whether one hop may be requested: not resting, robots.txt allows it, and its turn has come.
async function gate(url, { robots, find, request, agent }) {
  if (resting(url.host)) throw refusal(url, 'busy');
  if (robots) {
    const ok = await robotsOk(url.href, { get: (u, o) => getPage(u, { ...o, find, request }), agent, cache: request ? null : seen });
    if (ok !== 'yes') throw refusal(url, ok);
  }
  await turn(url.host);
  // Another request may have been told to slow down while this one waited.
  if (resting(url.host)) throw refusal(url, 'busy');
}

/// The same path as a site may write it in robots.txt: percent-encoded or not ("/blåbær" and "/bl%C3%A5b%C3%A6r").
const decoded = (p) => { try { return decodeURI(p); } catch { return p; } };
const encoded = (p) => { try { return encodeURI(decoded(p)); } catch { return p; } };
/// Whether robots.txt lets this program read a path: the group for our name, else the group for all; the longest matching rule wins, Allow on a tie.
export function robotsAllow(text, pathname, name = 'smia') {
  const groups = []; let group = null, last = '';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim(), m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase(), value = m[2].trim();
    if (key === 'user-agent') { if (last !== 'user-agent') groups.push(group = { agents: [], rules: [] }); group.agents.push(value.toLowerCase()); }
    else if ((key === 'allow' || key === 'disallow') && group) group.rules.push([key === 'allow', value]);
    last = key;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && name.startsWith(a))), rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  // Rule and path are both compared in one form, percent-encoded, whichever form each was written in.
  const path = encoded(pathname);
  const fits = (rule) => { if (!rule) return false; const re = new RegExp('^' + encoded(rule).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')); return re.test(path); };
  let best = null;
  for (const [allow, rule] of rules) if (fits(rule) && (!best || rule.length > best[1].length || (rule.length === best[1].length && allow))) best = [allow, rule];
  return best ? best[0] : true;
}
function one(url, { find, request, most, limit, agent = 'Mozilla/5.0 (compatible; Smia assistant)' }) {
  return new Promise((done, fail) => {
    const req = (request ?? (url.protocol === 'https:' ? https.request : http.request))(url, { lookup: guard(find), agent: false, headers: { 'user-agent': agent, accept: 'text/html,application/xhtml+xml,application/json,text/*;q=0.9,*/*;q=0.5', 'accept-encoding': 'identity' } }), t = setTimeout(() => req.destroy(new Error('The page did not answer in time')), Math.max(1, limit)); const over = (fn, v) => { clearTimeout(t); fn(v); };
    req.on('error', (e) => over(fail, e)); req.on('response', (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) { res.destroy(); return over(done, { to: res.headers.location }); }
      const parts = []; let n = 0; res.on('data', (d) => { if ((n += d.length) > most) { over(fail, new Error(`The page is larger than ${most / 1e6} MB`)); res.destroy(); } else parts.push(d); }); res.on('error', (e) => over(fail, e)); res.on('aborted', () => over(fail, new Error('The page broke off'))); res.on('end', () => {
        // Some sites pack the page although they were asked not to.
        let body = Buffer.concat(parts); const how = { gzip: zlib.gunzipSync, 'x-gzip': zlib.gunzipSync, deflate: zlib.inflateSync, br: zlib.brotliDecompressSync }[String(res.headers['content-encoding'] ?? '').toLowerCase()]; if (how) try { body = how(body, { maxOutputLength: most }); } catch { return over(fail, new Error('The page could not be unpacked')); }
        over(done, { status: res.statusCode, type: String(res.headers['content-type'] ?? ''), body });
      });
    }); req.end();
  });
}
const SIGNS = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/// The words of a page, with its links; null when it is no text.
export function pageText({ body, type, url }) {
  if (!/^(text\/|application\/(json|xml|xhtml|javascript|[\w.+-]*\+(json|xml)))/i.test(type || 'text/plain') || body.subarray(0, 2000).includes(0)) return null;
  let t; try { t = new TextDecoder(type.match(/charset="?([\w-]+)/i)?.[1] ?? 'utf-8').decode(body); } catch { t = body.toString('utf8'); } if (!/html/i.test(type)) return t;
  const title = t.match(/<title[^>]*>([^<]*)/i)?.[1]?.trim() ?? ''; t = t.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|head|title|svg|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi, (_, a, b, w) => { let to = ''; try { const u = new URL(a ?? b, url); if (/^https?:$/.test(u.protocol)) to = ` (${u.href})`; } catch { /* no link */ } return w + to; }).replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d|section|article)>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&(#x[\da-f]{1,6}|#\d{1,7}|\w+);/gi, (m, s) => { if (s[0] !== '#') return SIGNS[s.toLowerCase()] ?? m; const n = /^#x/i.test(s) ? parseInt(s.slice(2), 16) : Number(s.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; });
  return `${title}\n\n${t.trim()}`.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[ \t\r]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
