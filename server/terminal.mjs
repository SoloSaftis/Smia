// The terminal in Smia's bottom panel (the page reads it while it is shown, and gives a sign of life now and then while it is hidden, so what runs there goes on; one nobody asked for in IDLE is closed): the owner's own shell, started in the project's folder.
// Only Smia's own page reaches it (the route checks the origin and the x-todo header, like every other change), and
// no assistant job is ever given one. Linux's `script` (util-linux) gives the shell a real terminal without any add-on.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { folderOf } from './workbench.mjs';

const KEEP = 400e3, PER_PROJECT = 4, ALL = 12, IDLE = 240e3, WAIT = 20e3;
const sessions = new Map();

/// The shell to start: the owner's own when it is a plain path, otherwise bash or sh.
export function shellOf(env = process.env) {
  const own = String(env.SHELL || '');
  if (/^\/[\w./+-]+$/.test(own) && fs.existsSync(own)) return own;
  return fs.existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
}
const clamp = (v, lo, hi, d) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
const of = (id) => { const s = sessions.get(String(id)); if (!s) throw new Error('That terminal is closed'); return s; };
const view = (s) => ({ id: s.id, key: s.key, title: s.title, alive: s.alive, code: s.code, started: s.started });

function stop(s, why = 'SIGHUP') { if (s.alive) { try { s.child.kill(why); } catch { /* gone */ } } }
setInterval(() => { for (const s of sessions.values()) if (Date.now() - s.seen > IDLE) { stop(s); sessions.delete(s.id); } }, 30e3).unref();
process.on('exit', () => { for (const s of sessions.values()) stop(s); });

/// Open a terminal for one project, the size of the page's panel.
export function open(key, { cols, rows } = {}, { start = spawn, env = process.env } = {}) {
  const cwd = folderOf(key);
  if ([...sessions.values()].filter((s) => s.key === key).length >= PER_PROJECT) throw new Error(`At most ${PER_PROJECT} terminals for one project; close one first`);
  if (sessions.size >= ALL) throw new Error(`At most ${ALL} terminals at once; close one first. They are open in: ${[...new Set([...sessions.values()].map((s) => s.key))].join(', ')}`);
  const c = clamp(cols, 20, 400, 120), r = clamp(rows, 5, 200, 30), shell = shellOf(env);
  // stty gives the shell the panel's size; then the shell takes the place of sh. The shell's path was checked above.
  const child = start('script', ['-q', '-f', '-e', '-c', `stty cols ${c} rows ${r} 2>/dev/null; exec ${shell} -i`, '/dev/null'],
    { cwd, env: { ...env, TERM: 'xterm-256color', COLORTERM: 'truecolor', SMIA_TERMINAL: '1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { id: crypto.randomBytes(8).toString('hex'), key, child, title: shell.split('/').pop(), out: '', base: 0, alive: true, code: null, started: new Date().toISOString(), seen: Date.now(), waiting: new Set() };
  const add = (b) => { s.out += b.toString('utf8'); if (s.out.length > KEEP) { const cut = s.out.length - KEEP; s.out = s.out.slice(cut); s.base += cut; } for (const w of s.waiting) w(); s.waiting.clear(); };
  child.stdout.on('data', add); child.stderr.on('data', add);
  child.on('error', (e) => { add(Buffer.from(`\r\nThe terminal could not start: ${e.code === 'ENOENT' ? 'Linux\'s "script" program (util-linux) is missing' : e.message}\r\n`)); s.alive = false; });
  child.on('close', (code) => { s.alive = false; s.code = code; add(Buffer.from(`\r\n[The shell ended${code ? ' with code ' + code : ''}.]\r\n`)); });
  child.stdin.on('error', () => { /* the shell is gone */ });
  sessions.set(s.id, s);
  return view(s);
}

/// What the shell wrote since a place, waiting a little when there is nothing new yet.
export async function read(id, since = 0, { wait = WAIT } = {}) {
  const s = of(id); s.seen = Date.now(); let at = Number(since) || 0;
  if (at >= s.base + s.out.length && s.alive && wait > 0) await new Promise((done) => { const t = setTimeout(() => { s.waiting.delete(go); done(); }, wait); const go = () => { clearTimeout(t); done(); }; s.waiting.add(go); });
  if (at < s.base) at = s.base; // the oldest part was let go
  return { ...view(s), out: s.out.slice(at - s.base), next: s.base + s.out.length };
}

/// Keys and pasted text from the page, as the shell should get them.
export function input(id, data) {
  const s = of(id); s.seen = Date.now(); const text = String(data ?? ''); if (text.length > 64e3) throw new Error('That is too much to type at once');
  if (!s.alive) throw new Error('The shell has ended; open a new terminal'); s.child.stdin.write(text); return { ok: true };
}

/// The page is still there, with this terminal out of sight: it stays, and nothing is sent.
export function keep(id) { const s = of(id); s.seen = Date.now(); return view(s); }

export function close(id) { const s = of(id); stop(s); sessions.delete(s.id); return { closed: s.id }; }
export function list(key) { return { terminals: [...sessions.values()].filter((s) => s.key === key).map(view) }; }

/// The route: everything is a POST from Smia's own page.
export function terminal(key, body = {}) {
  const { action } = body;
  if (action === 'open') return open(key, body);
  if (action === 'list') return list(key);
  const s = of(body.id); if (s.key !== key) throw new Error('That terminal belongs to another project');
  if (action === 'read') return read(s.id, body.since);
  if (action === 'input') return input(s.id, body.data);
  if (action === 'keep') return keep(s.id);
  if (action === 'close') return close(s.id);
  throw new Error('open, list, read, input, keep or close');
}
