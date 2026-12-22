// AIs reached with a key: Grok, Gemini, and a server of the owner's own (Ollama, LM Studio, llama.cpp, or
// the local AI Smia runs in Podman). Keys stay in one file only the owner can read; a key goes to the
// address it was given for and nowhere else, and never back to the page.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// By default a model on this computer is asked directly, never through a proxy (remote APIs use fetch as usual).
import { modelFetcher } from './tokens.mjs';
import { smiaFolder, writeJson } from './settings.mjs';

export const API = fileURLToPath(new URL('../bin/api-agent.mjs', import.meta.url));
const MAKERS = {
  grok: { name: 'Grok', maker: 'xAI', url: 'https://api.x.ai/v1', keys: 'https://console.x.ai/team/default/api-keys', first: ['grok-4.7', 'latest'], like: /^grok/, about: 'Grok needs credits on your xAI account; a chat subscription does not count here.' },
  gemini: { name: 'Gemini', maker: 'Google', url: 'https://generativelanguage.googleapis.com/v1beta/openai', keys: 'https://aistudio.google.com/apikey', first: ['gemini-helium', 'gemini-flash-latest'], like: /^gemini/, about: 'There is a free plan. On it, Google may use what you send to improve its products; on the paid plan not.' },
  server: { name: 'My own server', maker: 'the server you chose', url: '', keys: '', first: [], like: /./, about: 'Any program that speaks the common form: Ollama, LM Studio, llama.cpp, vLLM.' } };
export const API_IDS = Object.keys(MAKERS), isApi = (id) => Object.hasOwn(MAKERS, id) || namedServer(id), apiName = (id) => MAKERS[id]?.name;
const file = () => path.join(smiaFolder(), 'ai-keys.json'), MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,120}$/, NOT = /embed|image|imagine|video|veo|tts|audio|live|imagen|lyria|transcri|whisper|rerank|robotics|aqa|speech|nano-banana/i;
function all() { try { const o = JSON.parse(fs.readFileSync(file(), 'utf8')); return o && typeof o === 'object' ? o : {}; } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error('The file with your AI keys cannot be read. Repair or move it first: ' + file()); } }
/// The address of an own server: on this computer or the home network also without encryption, elsewhere only with.
export function serverUrl(text) {
  let u; try { u = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`); } catch { throw new Error('That is not an address. Example: http://127.0.0.1:11434'); }
  const near = privateHost(u);
  if (u.hostname === 'localhost') u.hostname = '127.0.0.1';
  if (u.search || u.hash) throw new Error('Use just the server address');
  if (u.username || u.password) throw new Error('Write the key in its own field, not in the address');
  if (!['http:', 'https:'].includes(u.protocol) || (u.protocol === 'http:' && !near)) throw new Error('Outside your home network the address must begin with https://'); const p = u.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, ''); return `${u.origin}${p || '/v1'}`;
}
export function apis() { const have = all(); return API_IDS.map((id) => { const m = MAKERS[id], h = have[id]; return { id, name: m.name, maker: m.maker, about: m.about, keys: m.keys, ready: id === 'server' ? Boolean(allowed(h)) : Boolean(h), hasKey: Boolean(h?.key), model: h?.model ?? '', models: h?.models ?? [], url: id === 'server' ? h?.url ?? '' : '', home: id === 'server' && Boolean(h) && /^http:\/\/(127\.|localhost|\[::1\])/.test(h.url) }; }); }
/// What the agent program needs to reach this AI.
export function apiEnv(id, model) {
  if (namedServer(id)) {
    const s = servers().find(s => s.id === id);
    if (!s?.ready || !s.models.includes(model)) throw new Error('Model not available. Check Connections.');
    return { SMIA_AI_URL: s.url, SMIA_AI_KEY: '', SMIA_AI_MODEL: model, SMIA_AI_NAME: s.name };
  }
  if (!Object.hasOwn(MAKERS, id)) throw new Error('Unknown AI');
  const h = all()[id];
  if (!h || (id === 'server' && !allowed(h))) throw new Error(`Connect ${MAKERS[id].name} first, under Settings, Connections`);
  return { SMIA_AI_URL: id === 'server' ? h.url : MAKERS[id].url, SMIA_AI_KEY: h.key ?? '', SMIA_AI_MODEL: model || h.model, SMIA_AI_NAME: MAKERS[id].name };
}
async function modelsAt(id, url, key, fetcher) {
  const name = MAKERS[id].name; let r, out; try { r = await fetcher(`${url}/models`, { redirect: 'error', headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20000) }); out = await smallJson(r).catch(() => null); } catch { throw new Error(id === 'server' ? 'Nothing answers at that address. Is the program running?' : `${name} does not answer. Are you online?`); }
  const said = JSON.stringify(out ?? ''); if (r.status === 401 || r.status === 403 || /api key/i.test(said)) throw new Error(`${name} did not accept the key. Copy it again, all of it`); if (!r.ok || !Array.isArray(out?.data)) throw new Error(id === 'server' ? 'Something answers there, but not an AI server in the common form' : `${name} answered ${r.status}. Try again later`);
  const l = [...new Set(out.data.flatMap((m) => [m?.id, ...(Array.isArray(m?.aliases) ? m.aliases : [])]).filter((x) => typeof x === 'string').map((x) => x.replace(/^models\//, '')))].filter((x) => MODEL.test(x) && !NOT.test(x)).slice(0, 200); return l.slice(0, 200);
}
export async function changeAis({ action, id, key, url, model, ...options }, { fetcher = modelFetcher() } = {}) {
  if (!Object.hasOwn(MAKERS, id)) throw new Error('grok, gemini or server'); const have = all(), old = have[id], m = MAKERS[id];
  if (action === 'forget') { delete have[id]; writeJson(file(), have); return { apis: apis() }; }
  if (action === 'model') { if (!old) throw new Error(`Connect ${m.name} first`); if (typeof model !== 'string' || !MODEL.test(model)) throw new Error('That is not a model name'); writeJson(file(), { ...have, [id]: { ...old, model } }); return { apis: apis() }; }
  if (action !== 'connect') throw new Error('connect, model or forget');
  const at = id === 'server' ? serverUrl(String(url ?? '').trim()) : m.url; let k = typeof key === 'string' ? key.trim() : ''; if (k.length > 500 || /[^\x21-\x7e]/.test(k)) throw new Error('That does not look like a key. Copy it again'); if (!k && old?.key && (id !== 'server' || old.url === at)) k = old.key; if (!k && id !== 'server') throw new Error('Paste the key first');
  const permission = id === 'server' ? approved(at, options) : {};
  const models = await modelsAt(id, at, k, fetcher); if (!models.length) throw new Error('It answers, but has no model for talking. Fetch one in that program first');
  const pick = old && models.includes(old.model) ? old.model : m.first.find((x) => models.includes(x)) ?? models.find((x) => m.like.test(x) && /latest$/.test(x)) ?? models.find((x) => m.like.test(x)) ?? models[0];
  writeJson(file(), { ...all(), [id]: { ...(k ? { key: k } : {}), ...(id === 'server' ? { url: at, ...permission } : {}), model: pick, models } });
  // One tiny question: it shows whether there is money on the account.
  let note = ''; try { const r = await fetcher(`${at}/chat/completions`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}) }, body: JSON.stringify({ model: pick, messages: [{ role: 'user', content: 'Answer with the word OK.' }] }), signal: AbortSignal.timeout(90000) }); if (!r.ok) { const b = [await r.json().catch(() => ({}))].flat()[0], e = b?.error?.message ?? b?.error; note = `Connected, but it did not answer a first question${typeof e === 'string' ? `: ${e.slice(0, 200)}` : ''}`; } } catch { note = 'Connected, but it did not answer a first question in time'; }
  return { apis: apis(), ...(note ? { note } : {}) };
}

// A saved runtime has a stable identity per address. Replacing an address must
// never silently redirect an existing assistant's private conversations.
const runtimes = { ollama: ['Ollama', 11434], lmstudio: ['LM Studio', 1234] };
export const namedServer = id => typeof id === 'string' && /^server:[a-f0-9]{16}$/.test(id);
function privateHost(u) {
  const h = u.hostname.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' ||
    (net.isIPv4(h) && /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) ||
    (net.isIPv6(h) && /^f[cd][0-9a-f]{2}:/i.test(h));
}
function approved(url, options) {
  if (privateHost(new URL(url))) return {};
  if (options.confirmPublic !== true || options.confirmChats !== true)
    throw new Error('Public address. Confirm the address and sending private conversations in Connections first.');
  return { approvedUrl: url };
}
const allowed = h => h && (privateHost(new URL(h.url)) || (h.url.startsWith('https://') && h.approvedUrl === h.url));
export function servers() {
  return Object.values(all().servers || {}).filter(allowed);
}
/// A model list is small; a broken or hostile server must not make Smia read gigabytes or save thousands of names.
async function smallJson(r, max = 2e6) {
  if (Number(r.headers?.get?.('content-length')) > max) throw new Error('The answer is too large');
  if (!r.body?.getReader) return r.json();
  const reader = r.body.getReader(), parts = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); throw new Error('The answer is too large'); }
    parts.push(value);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
async function probe(server, fetcher) {
  const ollama = server.runtime === 'ollama';
  try {
    const r = await fetcher(ollama ? server.url.replace(/\/v1$/, '') + '/api/tags' : server.url + '/models',
      { redirect: 'error', signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw Error();
    const data = await smallJson(r);
    const names = ollama ? data.models.map(m => m.name || m.model) : data.data.map(m => m.id);
    return { ...server, ready: true, models: [...new Set(names.filter(n => typeof n === 'string' && /^[^\x00-\x1f\x7f]{1,256}$/.test(n) && n.trim()))].slice(0, 200) };
  } catch { return { ...server, ready: false, models: [] }; }
}
export async function connectRuntime(options, fetcher = modelFetcher()) {
  const { runtime, address } = options;
  if (typeof runtime !== 'string' || !Object.hasOwn(runtimes, runtime)) throw new Error('Choose Ollama or LM Studio');
  if (address !== undefined && typeof address !== 'string') throw new Error('Enter a server address');
  const [name, port] = runtimes[runtime];
  const url = serverUrl(address?.trim() || 'http://127.0.0.1:' + port);
  if (!url.endsWith('/v1')) throw new Error('Use the server address or its /v1 address');
  const id = 'server:' + createHash('sha256').update(runtime + url).digest('hex').slice(0, 16);
  const server = await probe({ id, runtime, name, url, ...approved(url, options) }, fetcher);
  // Only a server that answers is saved: an address that does not would sit beside the real one under its name.
  if (!server.ready) throw new Error(`${name} does not answer at ${url}. Start it there first, then connect again.`);
  const have = all();
  writeJson(file(), { ...have, servers: { ...have.servers, [id]: server } });
  return server;
}
export function disconnectRuntime(id) {
  const have = all();
  if (!namedServer(id) || !have.servers?.[id]) throw new Error('Choose a connected runtime');
  delete have.servers[id];
  writeJson(file(), have);
  return { disconnected: id };
}
export async function refreshServers(fetcher = modelFetcher(), id) {
  await Promise.all(servers().filter(s => !id || s.id === id).map(async s => {
    const next = await probe(s, fetcher);
    const have = all();
    if (have.servers?.[s.id] && JSON.stringify(next) !== JSON.stringify(have.servers[s.id])) {
      have.servers[s.id] = next;
      writeJson(file(), have);
    }
  }));
  return servers();
}
