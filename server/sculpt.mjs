// The 3D workbench: the project's Sculta scripts, built into a model, a drawing and its numbers.
// Sculta runs on this computer with --no-fs, so a script can never read or write a file; only Smia writes, and only
// inside the project, when the owner saves or exports. Nothing is sent anywhere.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { job, parts } from './adapters/index.mjs';
import { engine } from './engines.mjs';
import { putWhole } from './safe-file.mjs';
import { files, folderOf, projectFile } from './workbench.mjs';

const SCRIPT = 'model.sculta', MAX_SCRIPT = 512e3, MAX_MODEL = 64e6, TIME = 30000;
/// How Sculta is asked and how its answers read is in adapters/sculta.mjs; which files, limits and folders is here.
const sculta = () => job('sculta', 'geometry');
export const EXPORTS = parts.get('sculta')?.geometry.formats ?? [], STARTER = parts.get('sculta')?.geometry.starter ?? '';
export const sizesOf = (text) => sculta().sizes(text);
const NAME = /^[^/\\.][^/\\]{0,79}$/; // one simple name part

/// Sculta as Smia found it under Engines, or null.
export async function program() {
  if (!parts.has('sculta')) return null; const s = await engine('sculta');
  return s?.ready && s.program && fs.existsSync(s.program) ? { program: s.program, version: s.version || '' } : null;
}

/// Sculta's own short guide to its language, for the AI's first 3D message. Asked once for each program.
const guides = new Map();
async function guideOf(p) {
  if (!guides.has(p.program)) { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-3d-')); try { const r = await run(p.program, sculta().guide(), tmp); guides.set(p.program, r.code === 0 ? r.stdout.slice(0, 8000) : ''); } finally { fs.rmSync(tmp, { recursive: true, force: true }); } }
  return guides.get(p.program);
}

/// The project's scripts and whether Sculta is here.
export async function workbench(key, { find = program } = {}) {
  const p = await find();
  return { scripts: (await files(key)).files.filter((f) => /\.sculta$/i.test(f)), sculta: p ? { version: p.version } : null, exports: EXPORTS, starter: STARTER, guide: p ? await guideOf(p) : '' };
}

/// A file of the project that may not be there yet: a plain relative name, no hidden parts, no links, and the
/// nearest folder that is there must be inside the project.
export function placeFor(key, name, kinds) {
  const n = String(name ?? '').replace(/\\/g, '/').trim(), parts = n.split('/');
  if (!n || n.length > 240 || parts.length > 8 || parts.some((p) => !NAME.test(p))) throw new Error('Choose a plain name inside the project, such as models/bracket.sculta');
  const kind = path.extname(n).slice(1).toLowerCase(); if (!kinds.includes(kind)) throw new Error('The name must end in .' + kinds.join(', .'));
  const root = fs.realpathSync(folderOf(key)), want = path.join(root, ...parts);
  let dir = path.dirname(want); while (!fs.existsSync(dir)) dir = path.dirname(dir);
  const inside = path.relative(root, fs.realpathSync(dir)); if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Error('That is not a place in this project');
  for (let d = path.dirname(want); d.length > root.length; d = path.dirname(d)) if (fs.existsSync(d) && fs.lstatSync(d).isSymbolicLink()) throw new Error('That is not a place in this project');
  if (fs.existsSync(want) && !fs.lstatSync(want).isFile()) throw new Error('That is not a plain file');
  return { real: want, name: n };
}


function run(prog, args, cwd) {
  return new Promise((done) => {
    execFile(prog, args, { cwd, timeout: TIME, maxBuffer: 32e6, windowsHide: true, env: { PATH: process.env.PATH || '/usr/bin:/bin', HOME: cwd, LANG: 'C.UTF-8' } }, (error, stdout, stderr) => done({ code: error ? (error.killed ? 'time' : error.code ?? 1) : 0, stdout: String(stdout), stderr: String(stderr) }));
  });
}
function scriptOf(key, { name, text }) {
  if (typeof text === 'string') { if (Buffer.byteLength(text) > MAX_SCRIPT) throw new Error('That script is too long'); return text; }
  const { real, stat } = projectFile(key, name); if (!/\.sculta$/i.test(real)) throw new Error('Only Sculta scripts build here');
  if (stat.size > MAX_SCRIPT) throw new Error('That script is too long'); return fs.readFileSync(real, 'utf8');
}

/// Build a script, the saved one or the text in the page, into a model, a drawing and the four views.
export async function build(key, body = {}, { find = program } = {}) {
  const p = await find(); if (!p) throw new Error('Sculta was not found on this computer. Get it under Settings › Engines.');
  const text = scriptOf(key, body), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-3d-'));
  try {
    fs.writeFileSync(path.join(tmp, SCRIPT), text);
    const scene = Boolean(body.scene), { args, files: made } = sculta().build({ script: SCRIPT, scene });
    const started = Date.now(), r = await run(p.program, args, tmp), ms = Date.now() - started;
    if (r.code === 'time') return { ok: false, error: 'Sculta took longer than ' + TIME / 1000 + ' seconds and was stopped.', ms };
    const said = sculta().read(r, { scene }); if (!said.ok) return { ...said, ms };
    const read = (f, as) => { const at = path.join(tmp, f); return fs.existsSync(at) && fs.statSync(at).size <= MAX_MODEL ? fs.readFileSync(at).toString(as) : null; };
    return { ...said, ms, units: sculta().units(text), sizes: sculta().sizes(text), stl: read(made.stl, 'base64'), glb: read(made.glb, 'base64'), drawing: read(made.drawing, 'utf8'), views: read(made.views, 'base64') };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/// One saved script, as text.
const stampOf = (text) => createHash('sha256').update(text).digest('hex');
export function readScript(key, { name } = {}) { const text = scriptOf(key, { name }); return { name, text, stamp: stampOf(text) }; }

/// Save the script the owner wrote, in the project. A new one is made where they named it. `was` is the stamp of the
/// file the page opened: when an agent, an editor or another window changed it since, nothing is written over it.
export function save(key, { name, text, fresh, was } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_SCRIPT) throw new Error('Nothing to save');
  const at = placeFor(key, name, ['sculta']); fs.mkdirSync(path.dirname(at.real), { recursive: true });
  if (typeof was === 'string' && fs.existsSync(at.real) && stampOf(fs.readFileSync(at.real, 'utf8')) !== was) throw Object.assign(new Error(at.name + ' was changed somewhere else since you opened it, so it was not saved. Your text is still here.'), { conflict: true });
  try { putWhole(at.real, text, { fresh: Boolean(fresh) }); } catch (e) { throw e.code === 'EEXIST' ? new Error(at.name + ' is already there; choose another name') : e; }
  return { saved: at.name, stamp: stampOf(text) };
}

/// Export the model next to its script, as STL, OBJ, GLB, 3MF or STEP.
export async function exportModel(key, { name, text, format, scene } = {}, { find = program } = {}) {
  if (!EXPORTS.includes(format)) throw new Error('Export as ' + EXPORTS.join(', '));
  const p = await find(); if (!p) throw new Error('Sculta was not found on this computer. Get it under Settings › Engines.');
  const source = scriptOf(key, { name, text }), out = placeFor(key, String(name).replace(/\.sculta$/i, '.' + format), [format]), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-3d-'));
  try {
    fs.writeFileSync(path.join(tmp, SCRIPT), source);
    const { args, file } = sculta().export({ script: SCRIPT, format, scene }), r = await run(p.program, args, tmp), made = path.join(tmp, file); if (r.code !== 0 || !fs.existsSync(made)) throw new Error(String(r.stderr || 'Sculta could not export this model').trim().slice(0, 600));
    fs.mkdirSync(path.dirname(out.real), { recursive: true }); putWhole(out.real, fs.readFileSync(made)); return { exported: out.name };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
