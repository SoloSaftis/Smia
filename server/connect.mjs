// Settings, Connections: which AIs are here and signed in, which of them can use the boards as a tool,
// and the web server that shows Smia in a browser.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { apis } from './ais.mjs';
import { engines } from './engines.mjs';
import { mcpServers } from './plugins.mjs';
import { programEnv, programOf, startOf } from './settings.mjs';

const exec = promisify(execFile), UNIT = 'todoboard.service', SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
const run = (program, args) => { const env = programEnv(), [first, ...more] = startOf(program, { env }); return exec(first, [...more, ...args], { env, timeout: 15000, cwd: os.homedir(), windowsHide: true }); };
const unitFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd/user', UNIT);
/// true, false, or null when the program does not say. Its answer can hold a name and an address: only yes or no leaves here.
export async function signedIn(id, ask = run) {
  try {
    if (id === 'claude') return JSON.parse((await ask(programOf('claude'), ['auth', 'status'])).stdout).loggedIn === true;
    const r = await ask(programOf('codex'), ['login', 'status']); return !/not logged in/i.test(`${r.stdout}${r.stderr}`);
  } catch (e) { const said = `${e.stdout ?? ''}${e.stderr ?? ''}`; return /not logged in|"loggedIn":\s*false/i.test(said) ? false : null; }
}
/// Whether the server starts when the owner signs in to the computer; null where Smia cannot arrange that.
export async function startsItself(ask = run) {
  if (process.platform !== 'linux') return null;
  try { return (await ask('systemctl', ['--user', 'is-enabled', UNIT])).stdout.trim() === 'enabled'; } catch (e) { return e.code === 'ENOENT' ? null : /disabled|not-found|masked|linked|static|No such file/i.test(`${e.stdout ?? ''}${e.stderr ?? ''}`) ? false : null; }
}
const quoted = (s) => `"${s.replace(/[\\"]/g, '\\$&').replaceAll('%', '%%').replaceAll('$', '$$$$')}"`;
export const unitText = (node, server) => `[Unit]\nDescription=ToDoBoard local project lists\n\n[Service]\nExecStart=${quoted(node)} ${quoted(server)}\nUMask=0077\nRestart=on-failure\nRestartSec=5\n\n[Install]\nWantedBy=default.target\n`;
let last = null;
/// Which programs the owner can use now: here and signed in. Asked again after five minutes, or at once with `anew`.
export function programsUp(anew = false, ask = run) {
  if (anew || !last || Date.now() - last.at > 300000) last = { at: Date.now(), up: engines().then(async (all) => { const l = await Promise.all(['claude', 'codex'].map(async (id) => (all.find((x) => x.id === id)?.ready && await signedIn(id, ask) !== false ? id : null))); return l.filter(Boolean); }).catch(() => { last = null; return []; }) };
  return last.up;
}
export async function connections(port, ask = run) {
  const [all, servers, starts] = await Promise.all([engines(), mcpServers(), startsItself(ask)]);
  const ais = await Promise.all(['claude', 'codex'].map(async (id) => {
    const e = all.find((x) => x.id === id), program = programOf(id), line = /\s/.test(program) ? `"${program}"` : program;
    return { id, name: e.name, ready: e.ready, version: e.version, signedIn: e.ready ? await signedIn(id, ask) : false, signIn: `${line} ${id === 'claude' ? 'auth login' : 'login'}`, board: servers[id]?.some((s) => s.board && s.on) ?? false };
  }));
  return { ais, apis: apis(), web: { address: `http://127.0.0.1:${port}/app`, starts } };
}
export async function changeConnections({ action, on }, port, ask = run) {
  if (action !== 'start' || typeof on !== 'boolean') throw new Error('start: on or off');
  if (await startsItself(ask) === null) throw new Error('Smia can arrange this on Linux only for now');
  const file = unitFile();
  if (on && !fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, unitText(process.execPath, SERVER), { flag: 'wx' }); await ask('systemctl', ['--user', 'daemon-reload']); }
  // Only from the next sign-in on: the server that runs now is left as it is.
  try { await ask('systemctl', ['--user', on ? 'enable' : 'disable', UNIT]); } catch (e) { throw new Error(String(e.stderr || e.message).trim().split('\n').at(-1).slice(0, 300)); }
  return connections(port, ask);
}
