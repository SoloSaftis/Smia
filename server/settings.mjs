// The owner's settings, one small file next to their context: ~/.config/smia/settings.json. Every
// option has a default here, so a missing or damaged file changes nothing.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withLock } from './lock.mjs';

export const smiaFolder = () => process.env.TODO_SMIA || path.join(process.env.XDG_CONFIG_HOME || (process.platform === 'win32' && process.env.APPDATA) || path.join(os.homedir(), '.config'), 'smia');
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,80}$/;
const flag = (v) => typeof v === 'boolean', whole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max, one = (...list) => (v) => list.includes(v);
const model = (v) => v === '' || (typeof v === 'string' && MODEL.test(v));
/// name: [default, is this value fine?]
const place = (v) => v === '' || (typeof v === 'string' && path.isAbsolute(v));
const OPTIONS = {
  mcpHttp: [false, flag],
  mcpModels: [false, flag],   // AI apps may download, remove and connect models (never without the owner's switch)
  mcpPort: [47790, whole(1024, 65535)],
  mcpProject: ['', v => typeof v === 'string' && /^[a-zA-Z0-9_-]{0,100}$/.test(v)],
  mcpPassword: ['', v => typeof v === 'string' && /^[!-~]{0,256}$/.test(v)],
  tries: [3, whole(1, 10)], // failed tries before the owner is asked
  minutes: [25, whole(5, 120)], // for one background task
  review: [true, flag], // a second agent checks background work
  workerModel: ['', model], // empty: what Codex itself is set to
  autoTools: [true, flag], // checked, safe tools without asking
  getLine: ['newest', one('newest', 'lts')], // which version "Get" takes when there are two
  agentsPush: [false, flag], // agents may send branches and pull requests to GitHub
  engineHints: [true, flag], // tell agents which programs are here
  chatEngine: ['claude', one('claude', 'codex', 'local', 'grok', 'gemini', 'server')],
  chatMode: ['look', one('look', 'work')],
  chatEffort: ['', one('', 'low', 'medium', 'high')],
  boxMemory: [2, one(1, 2, 4, 8, 16)], // GB, for the container of one helper
  boxCpus: [2, one(1, 2, 4, 8)],
  ghidraMemory: [0, (v) => Number.isInteger(v) && v >= 0 && v <= 1024], // GB; 0 is half of the computer's
  ghidraFolder: ['', place], // empty: found by itself
  ghidraJava: ['', place],
  projectsFolder: ['', place], // where new projects go
  claudeModel: ['', model],
  codexModel: ['', model],
};
const ENGINE = /^[a-z][a-z0-9-]{0,30}$/;
const isFolder = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
let seen = '', at = -1, held = null;
export function settings() {
  const file = path.join(smiaFolder(), 'settings.json');
  let time = 0; try { time = fs.statSync(file).mtimeMs; } catch { /* all defaults */ }
  if (held && file === seen && time === at) return held;
  let raw = {}; if (time) try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}; } catch { /* damaged: defaults */ }
  const paths = Object.fromEntries(Object.entries(raw.paths ?? {}).filter(([k, v]) => ENGINE.test(k) && typeof v === 'string' && path.isAbsolute(v)));
  // Invalid connection settings must never silently start a passwordless listener.
  if (['mcpPassword', 'mcpProject', 'mcpPort'].some(k => Object.hasOwn(raw, k) && !OPTIONS[k][1](raw[k]))) raw.mcpHttp = false;
  seen = file; at = time;
  return held = { ...Object.fromEntries(Object.entries(OPTIONS).map(([k, [value, fine]]) => [k, fine(raw[k]) ? raw[k] : value])), paths };
}
export function changeSettings(change) {
  // Two servers can run: read again and save while nobody else does.
  fs.mkdirSync(smiaFolder(), { recursive: true, mode: 0o700 }); return withLock(path.join(smiaFolder(), 'settings.json'), () => { held = null; return changed(change); });
}
function changed(change) {
  const next = structuredClone(settings()), file = path.join(smiaFolder(), 'settings.json');
  // A damaged file is kept beside the new one instead of being lost.
  try { JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (!e.code) fs.renameSync(file, `${file}.damaged`); }
  for (const [k, v] of Object.entries(change ?? {})) {
    if (k === 'paths') {
      for (const [id, p] of Object.entries(v ?? {})) {
        if (!ENGINE.test(id)) throw new Error('Unknown program');
        if (!p) { delete next.paths[id]; continue; }
        if (typeof p !== 'string' || !path.isAbsolute(p) || !fs.statSync(p, { throwIfNoEntry: false })?.isFile()) throw new Error('There is no program at that place. Give its full path');
        next.paths[id] = p;
      }
    } else if (!Object.hasOwn(OPTIONS, k) || !OPTIONS[k][1](v)) throw new Error(`That is not a possible value for ${k}`);
    else { if (k === 'projectsFolder' && v && !isFolder(v)) throw new Error('There is no such folder. Give its full path');
      if (k === 'ghidraFolder' && v && !(fs.existsSync(path.join(v, 'ghidraRun')) && fs.existsSync(path.join(v, 'support')))) throw new Error('That folder does not hold Ghidra. Choose the one with "ghidraRun" in it');
      if (k === 'ghidraJava' && v && !['', 'bin'].some((d) => ['java', 'java.exe'].some((n) => fs.statSync(path.join(v, d, n), { throwIfNoEntry: false })?.isFile())) && !(/^java(\.exe)?$/.test(path.basename(v)) && fs.existsSync(v))) throw new Error('There is no Java at that place. Give its folder');
      next[k] = v; }
  }
  writeJson(path.join(smiaFolder(), 'settings.json'), next); held = null;
  return settings();
}
export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 }); fs.renameSync(temp, file);
}
/// The environment for an agent program started from here: with ~/.local/bin, and not looking like it
/// runs inside another agent's session.
export function programEnv() {
  const env = { ...process.env, PATH: [process.env.PATH, path.join(os.homedir(), '.local/bin'), path.join(os.homedir(), '.cargo/bin'), ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])].join(path.delimiter) };
  // What marks a running session goes; how the owner signs in (CLAUDE_CODE_OAUTH_TOKEN and such) stays.
  for (const k of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_CODE_(SESSION|ENTRYPOINT|SSE_PORT|CHILD|AGENT|TASK|PARENT|REMOTE|MESSAGING)|CLAUDE_AGENT|CLAUDE_EFFORT|CODEX_SANDBOX|CODEX_THREAD|TODO_AI_|TODO_CODEX_)/.test(k)) delete env[k];
  return env;
}
export const programOf = (id, name = id) => settings().paths[id] ?? name;
/// Windows only: a program installed with npm is a small .cmd file, which cannot be started without a
/// shell. This gives what it starts, as [program, ...first arguments].
export function startOf(program, { platform = process.platform, env = programEnv() } = {}) {
  if (platform !== 'win32') return [program];
  const names = /\.(exe|cmd|bat|com)$/i.test(program) ? [program] : [`${program}.exe`, `${program}.cmd`];
  const places = path.isAbsolute(program) || /[\\/]/.test(program) ? [''] : String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const place of places) for (const name of names) {
    const file = place ? path.join(place, name) : name; if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if (!/\.(cmd|bat)$/i.test(file)) return [file];
    const target = [...fs.readFileSync(file, 'utf8').matchAll(/"%(?:~?dp0)%?[\\/]?([^"%]+\.(js|mjs|cjs|exe))"/gi)].find((m) => !/^node\.exe$/i.test(m[1])); if (!target) continue;
    const inner = path.join(path.dirname(file), ...target[1].split(/[\\/]/)); return /exe$/i.test(target[2]) ? [inner] : [process.execPath, inner];
  }
  return [program];
}
