// How long a text is in the local model's own units, asked of the llama-server that runs it (on this computer
// only), or a careful guess when nothing answers.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import path from 'node:path';
import { LOCAL_CHARS } from './context.mjs';
import { smiaFolder } from './settings.mjs';

const LOCAL = /^http:\/\/127\.0\.0\.1:\d+$/;
const LOOPBACK = new Set(['127.0.0.1', '[::1]', 'localhost']);
export class ModelTransportError extends Error {
  constructor(cause) { super(cause.message, { cause }); this.name = 'ModelTransportError'; }
}
/// A request to the local model only: straight to this computer, never through a proxy, whatever the environment
/// says (fetch and http's global agent may follow NODE_USE_ENV_PROXY and HTTP(S)_PROXY). Resolves to
/// { status, ok, json(), text(), body } where body is the response stream.
export function loopback(url, p, { method = 'GET', body, timeout = 20000, signal, headers, jsonText, tls = false } = {}) {
  let u; try { u = new URL(`${url}${p}`); } catch { return Promise.reject(new Error('Not an address')); }
  if (u.protocol !== (tls ? 'https:' : 'http:') || !LOOPBACK.has(u.hostname) || u.username || u.password) return Promise.reject(new Error('Only a server on this computer'));
  const client = tls ? https : http, host = u.hostname === '[::1]' ? '::1' : '127.0.0.1';
  const text = jsonText ?? JSON.stringify(body), data = text === undefined ? null : Buffer.from(text);
  const transport = e => signal?.aborted ? signal.reason : new ModelTransportError(e);
  return new Promise((done, fail) => {
    const req = client.request({ host, port: u.port || (tls ? 443 : 80), path: `${u.pathname}${u.search}`, method,
      agent: new client.Agent({ keepAlive: false }), signal, timeout,
      headers: { ...headers, host: u.host, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, (res) => {
      const read = async () => {
        const parts = [];
        try { for await (const c of res) parts.push(c); } catch (e) { throw transport(e); }
        return Buffer.concat(parts).toString('utf8');
      };
      done({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, body: res, text: read, json: async () => JSON.parse(await read()) });
    });
    req.on('timeout', () => req.destroy(new Error('The model did not answer in time')));
    req.on('error', e => fail(transport(e))); req.end(data);
  });
}
// API adapters also support remote servers. Keep their fetch options and the
// streaming size limit on model lists, but never delegate a local URL to fetch.
export const modelFetcher = (fetcher = fetch) => async (url, options = {}) => {
  const u = URL.canParse(url) && new URL(url);
  if (!u || !LOOPBACK.has(u.hostname)) return fetcher(url, options);
  const { method, headers, body, signal } = options;
  const r = await loopback(url, '', { method, headers, jsonText: body, signal, timeout: 0, tls: u.protocol === 'https:' });
  if ([301, 302, 303, 307, 308].includes(r.status)) { r.body.destroy(); throw new Error('Unexpected model redirect'); }
  const empty = r.status === 204 || r.status === 205 || r.status === 304;
  if (empty) r.body.resume();
  return new Response(empty ? null : Readable.toWeb(r.body), { status: r.status, headers: r.body.headers });
};
const post = async (url, p, body) => { const r = await loopback(url, p, { method: 'POST', body }); if (!r.ok) { r.body.resume(); throw new Error(String(r.status)); } return r.json(); };
/// Tokens in one text, or null when the server cannot say.
export async function tokensIn(url, content) {
  if (!url || !LOCAL.test(url)) return null;
  try { const { tokens } = await post(url, '/tokenize', { content }); return Array.isArray(tokens) ? tokens.length : null; } catch { return null; }
}
/// A whole request as the model gets it, with its chat template; a guess when the server cannot say.
export async function sizeOf(url, messages) {
  if (url && LOCAL.test(url)) try { const { prompt } = await post(url, '/apply-template', { messages, chat_template_kwargs: { enable_thinking: false } }), { tokens } = await post(url, '/tokenize', { content: prompt }); if (Array.isArray(tokens)) return tokens.length; } catch { /* another kind of server */ }
  return Math.ceil(messages.reduce((n, m) => n + m.content.length + 20, 0) / LOCAL_CHARS);
}
/// The coordinator's pieces counted for real when its model answers; marked so the page says which it is.
export async function realSizes(sizes, texts, url) {
  if (!url) return sizes; let all = 0;
  for (const p of sizes.pieces) { const n = p.chars ? await tokensIn(url, texts[p.id] ?? '') : 0; if (n === null) return sizes; p.tokens = n; p.how = 'real'; all += n; }
  sizes.tokens = all; sizes.how = 'real'; return sizes;
}
/// A local model that answers now: the owner's own address, or one the coordinator started and still runs.
export function modelUrl(ai) {
  try { const s = ai?.settings(); if (s?.source === 'address' && LOCAL.test(s.url)) return s.url; if (s?.source === 'off') return null; } catch { /* no settings */ }
  const dir = path.join(smiaFolder(), 'model-up'); let names = []; try { names = fs.readdirSync(dir).filter((n) => /^\d+\.json$/.test(n)); } catch { return null; }
  for (const n of names) { try { const { url, pid } = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); process.kill(pid, 0); if (LOCAL.test(url)) return url; } catch (e) { if (e.code === 'ESRCH') fs.rmSync(path.join(dir, n), { force: true }); } }
  return null;
}
