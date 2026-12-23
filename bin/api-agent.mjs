#!/usr/bin/env node
// An AI that is reached over its maker's address (Grok, Gemini, or a server of the owner's own) as an
// agent: it answers, and uses the tools it is given, until it is done. One question in as JSON on stdin,
// lines of { text, gap, steps, error } out. It speaks the common "chat completions" form.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { modelFetcher } from '../server/tokens.mjs';
import readline from 'node:readline';
const { SMIA_AI_URL: base, SMIA_AI_KEY: key = '', SMIA_AI_MODEL: model, SMIA_AI_NAME: name = 'The AI', SMIA_AI_WAIT: wait = '2000' } = process.env;
for (const k of Object.keys(process.env)) if (/^SMIA_AI_/.test(k)) delete process.env[k]; // no tool gets the key
const say = (m) => process.stdout.write(`${JSON.stringify(m)}\n`), cut = (v, n) => String(v ?? '').slice(0, n), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
let text = ''; for await (const d of process.stdin.setEncoding('utf8')) text += d; const ask = JSON.parse(text), kids = [], tools = new Map(), MAX_TURNS = 80;

/// Only the parts of a tool's description that every maker understands.
function plain(s) { if (!s || typeof s !== 'object') return { type: 'object', properties: {} }; const o = { type: Array.isArray(s.type) ? s.type.find((t) => t !== 'null') ?? 'string' : s.type ?? (s.properties ? 'object' : 'string') }; if (s.description) o.description = s.description; if (Array.isArray(s.enum) && s.enum.every((x) => typeof x === 'string')) o.enum = s.enum; if (o.type === 'object') { o.properties = Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, plain(v)])); if (s.required?.length) o.required = s.required; } if (o.type === 'array') o.items = plain(s.items ?? { type: 'string' }); return o; }
const add = (id, description, schema, run) => tools.set(id, { spec: { type: 'function', function: { name: id, description: cut(description, 1500), parameters: plain(schema) } }, run });

async function connect({ command, args, env }) {
  const p = spawn(command, args, { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }), open = new Map(); let n = 0; kids.push(p); p.stdin.on('error', () => {}); const gone = () => { for (const f of open.values()) f({ error: { message: 'The tool stopped' } }); open.clear(); }; p.on('error', gone).on('close', gone);
  readline.createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } const f = open.get(m?.id); if (f) { open.delete(m.id); f(m); } });
  const call = (method, params) => new Promise((yes, no) => { const id = ++n, t = setTimeout(() => { open.delete(id); no(new Error('The tool did not answer in time')); }, 130000); open.set(id, (m) => { clearTimeout(t); if (m.error) no(new Error(m.error.message)); else yes(m.result); }); p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
  await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'smia', version: '1' } }); p.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  for (const t of (await call('tools/list', {})).tools) add(t.name, t.description, t.inputSchema, async (a) => { const r = await call('tools/call', { name: t.name, arguments: a }), out = (r.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n'); if (r.isError) throw new Error(out || 'It did not work'); return out; });
}

/// The project's files: read, and in "work" also written. Never outside the folder, never keys, Git's own files or the board.
function files(root, write) {
  root = fs.realpathSync(root); const KEYS = /^(\.git|\.todo|\.ssh|\.gnupg|\.aws|\.env.*|\.netrc|\.npmrc|\.pypirc|id_(rsa|dsa|ecdsa|ed25519).*|.*\.(pem|key|p12|pfx|jks|keystore|kdbx)|credentials.*|secrets?\..*)$/i, SKIP = new Set(['node_modules', 'target', 'dist', 'build', '.venv', '__pycache__']);
  const at = (p) => { const full = path.resolve(root, String(p || '.')), rel = path.relative(root, full); if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Only files of this project'); let near = full; while (!fs.existsSync(near)) near = path.dirname(near); const real = path.relative(root, fs.realpathSync(near)); if (real.startsWith('..') || path.isAbsolute(real)) throw new Error('That leads out of the project'); if ([...rel.split(path.sep), ...real.split(path.sep)].some((x) => KEYS.test(x))) throw new Error('That can hold keys or belongs to Git or the board; it is not opened here'); return full; };
  const all = (from) => { const out = [], dirs = [from]; while (dirs.length && out.length < 5000) { const d = dirs.shift(); let l; try { l = fs.readdirSync(d, { withFileTypes: true }); } catch { continue; } for (const e of l) { if (KEYS.test(e.name) || SKIP.has(e.name)) continue; if (e.isDirectory()) dirs.push(path.join(d, e.name)); else if (e.isFile()) out.push(path.join(d, e.name)); } } return out; };
  const rel = (f) => path.relative(root, f), str = (d) => ({ type: 'string', description: d }), words = (f) => { if (fs.statSync(f).size > 2e6) throw new Error('That file is too big'); const b = fs.readFileSync(f); if (b.includes(0)) throw new Error('That is not text'); return b.toString('utf8'); };
  // Changing one word writes the whole file back, so every other byte must come through unharmed.
  const exact = (f) => { words(f); try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(f)); } catch { throw new Error('That file is not in UTF-8, so changing it here would harm its other letters. Tell the owner'); } };
  add('list_files', 'Names of the files in the project, or in one folder of it.', { type: 'object', properties: { folder: str('Empty: the whole project') } }, async ({ folder }) => { const l = all(at(folder)); return l.slice(0, 800).map(rel).join('\n') + (l.length > 800 ? '\n(more; ask for one folder)' : '') || '(none)'; });
  add('read_file', 'A text file of the project, with line numbers.', { type: 'object', properties: { path: str('Name from list_files'), from: { type: 'integer', description: 'First line, default 1' } }, required: ['path'] }, async (a) => { const l = words(at(a.path)).split('\n'), n = Math.max(1, a.from | 0); return cut(l.slice(n - 1, n + 599).map((x, i) => `${n + i}\t${x}`).join('\n'), 60000) + (l.length > n + 599 ? `\n(${l.length} lines in all)` : ''); });
  add('search_files', 'Lines in the project that hold these words.', { type: 'object', properties: { words: str('Exactly these letters'), folder: str('Empty: the whole project') }, required: ['words'] }, async (a) => { const q = String(a.words).toLowerCase(), out = []; if (!q) throw new Error('words: what to look for'); for (const f of all(at(a.folder))) { let t; try { t = words(f); } catch { continue; } t.split('\n').forEach((l, i) => { if (out.length < 200 && l.toLowerCase().includes(q)) out.push(`${rel(f)}:${i + 1}: ${l.trim().slice(0, 200)}`); }); if (out.length >= 200) break; } return out.join('\n') || 'Nothing found'; });
  if (!write) return; const put = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const next = `${f}.smia-${process.pid}`, mode = fs.existsSync(f) ? fs.statSync(f).mode & 0o777 : 0o644; try { fs.writeFileSync(next, t, { flag: 'wx', mode }); fs.renameSync(next, f); } catch (e) { if (e.code !== 'EEXIST') fs.rmSync(next, { force: true }); throw e; } };
  add('replace_text', 'Changes one place in a file. "old" must be there exactly once.', { type: 'object', properties: { path: str('The file'), old: str('What stands there now'), new: str('What shall stand there') }, required: ['path', 'old', 'new'] }, async (a) => { const f = at(a.path), t = exact(f), n = a.old ? t.split(a.old).length - 1 : 0; if (n !== 1) throw new Error(`"old" is there ${n} times, not once`); put(f, t.replace(a.old, () => a.new)); return 'Changed'; });
  add('write_file', 'Writes a new file, or a whole file anew. Prefer replace_text for a file that exists.', { type: 'object', properties: { path: str('The file'), text: str('All of it') }, required: ['path', 'text'] }, async (a) => { put(at(a.path), String(a.text)); return 'Written'; });
}

/// What went wrong, in words the owner understands.
function wrong(status, body) {
  const e = [body].flat()[0]?.error ?? [body].flat()[0], said = cut(typeof e === 'string' ? e : e?.message ?? '', 300);
  if (status === 401 || /api key|api-key|unauthenticated/i.test(said)) return `${name} did not accept the key. Make a new one and paste it under Settings, Connections`;
  if (status === 402 || /credit|billing|spending limit|quota|licen[cs]e/i.test(said)) return `${name} says there is no money or free share left. ${said}`;
  if (/image|vision|mmproj|multimodal/i.test(said)) return `The model "${model}" cannot look at pictures. Choose another model under Settings, Connections`;
  if (status === 404 || /model.*(not found|does not exist)|not found.*model/i.test(said)) return `${name} does not have the model "${model}". Choose another under Settings, Connections`; return `${name} answered ${status}${said ? `: ${said}` : ''}`;
}
const request = modelFetcher();
const NEVER = /quota|credit|billing|image input|mmproj/i; // waiting does not help
async function answer(messages) {
  const specs = [...tools.values()].map((t) => t.spec), body = JSON.stringify({ model, messages, ...(specs.length ? { tools: specs, tool_choice: 'auto' } : {}) });
  for (let n = 0; ; n++) {
    let r, out; try { r = await request(`${base}/chat/completions`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body, signal: AbortSignal.timeout(600000) }); out = await r.json().catch(() => null); } catch (e) { if (n < 2 && e.name !== 'TimeoutError') { await sleep(Number(wait)); continue; } throw new Error(`${name} does not answer. Is it running, and are you online?`); }
    if (r.ok) { const m = out?.choices?.[0]?.message; if (!m) throw new Error(`${name} gave an empty answer`); return m; }
    if ((r.status === 429 || r.status >= 500) && n < 4 && !NEVER.test(JSON.stringify(out))) { say({ steps: ['The AI is busy, trying again'] }); await sleep(Math.min(60000, (Number(r.headers.get('retry-after')) * 1000 || Number(wait) * 2 ** n))); continue; } throw new Error(r.status === 429 && !NEVER.test(JSON.stringify(out)) ? 'The AI is overloaded' : wrong(r.status, out));
  }
}
const quit = (code) => { for (const p of kids) p.kill(); process.exitCode = code; process.stdout.write('', () => process.exit(code)); };
process.on('SIGTERM', () => quit(143));
try {
  for (const s of ask.mcp ?? []) await connect(s); if (ask.root) files(ask.root, ask.write === true);
  const messages = [...(ask.system ? [{ role: 'system', content: ask.system }] : []), ...ask.messages];
  for (let turn = 0; ; turn++) {
    const m = await answer(messages), calls = Array.isArray(m.tool_calls) ? m.tool_calls : [], words = typeof m.content === 'string' ? m.content.replace(/^\s*<think>[\s\S]*?<\/think>\s*/, '') : '';
    if (words.trim()) say({ gap: true, text: words }); if (!calls.length) { if (!words.trim()) say({ error: `${name} ended without an answer` }); break; } if (turn >= MAX_TURNS) { say({ error: 'It used more steps than one job may take, so it was stopped' }); break; }
    messages.push({ ...m, role: 'assistant', content: m.content ?? '' }); // as it came: some makers want their own marks back
    for (const c of calls) {
      const t = tools.get(c.function?.name); let out; let a = {}; try { a = JSON.parse(c.function?.arguments || '{}') ?? {}; } catch { /* said below */ } say({ steps: [cut(`${c.function?.name} ${a.path ?? a.command ?? a.url ?? a.words ?? a.title ?? a.row ?? ''}`.replace(/\s+/g, ' ').trim(), 160)] });
      try { if (!t) throw new Error('There is no such tool'); out = await t.run(a); } catch (e) { out = `It did not work: ${e.message}`; } messages.push({ role: 'tool', tool_call_id: c.id, content: cut(out, 60000) || '(nothing)' });
    }
  }
  quit(0);
} catch (e) { say({ error: cut(e.message, 500) }); quit(0); }
