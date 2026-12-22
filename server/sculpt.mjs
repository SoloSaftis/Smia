// The 3D workbench: the project's Sculta scripts, built into a model, a drawing and its numbers.
// Sculta runs on this computer with --no-fs, so a script can never read or write a file; only Smia writes, and only
// inside the project, when the owner saves or exports. Nothing is sent anywhere.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { engines } from './engines.mjs';
import { files, folderOf, projectFile } from './workbench.mjs';

const MAX_SCRIPT = 512e3, MAX_MODEL = 64e6, TIME = 30000;
export const EXPORTS = ['stl', 'obj', 'glb', '3mf', 'step'];
const NAME = /^[^/\\.][^/\\]{0,79}$/; // one simple name part

/// A small part to begin with: the sizes on top become sliders under Customize.
export const STARTER = `# A wall bracket. The sizes below show as sliders under Customize.
units("mm")
width = 60   # 20..200
depth = 40   # 10..120
thick = 5    # 2..20
hole = 3     # 1..10
_base = box(width, depth, thick)
_wall = box(width, thick, depth, at=(0, depth/2 - thick/2, depth/2))
bracket = _base | add(_wall) | cut(cyl(hole, thick*3), at=(-width/4, -depth/6, 0)) | cut(cyl(hole, thick*3), at=(width/4, -depth/6, 0))
`;

/// Sculta as Smia found it under Engines, or null.
export async function program() {
  const s = (await engines()).find((e) => e.id === 'sculta');
  return s?.ready && s.program && fs.existsSync(s.program) ? { program: s.program, version: s.version || '' } : null;
}

/// Sculta's own short guide to its language, for the AI's first 3D message. Asked once for each program.
const guides = new Map();
async function guideOf(p) {
  if (!guides.has(p.program)) { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-3d-')); try { const r = await run(p.program, ['spec'], tmp); guides.set(p.program, r.code === 0 ? r.stdout.slice(0, 8000) : ''); } finally { fs.rmSync(tmp, { recursive: true, force: true }); } }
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

/// The sizes on top of a script: `name = number`, with an optional "# low..high" after it.
export function sizesOf(text) {
  const out = [];
  for (const [i, line] of String(text).split('\n').entries()) {
    const m = /^([A-Za-z][\w]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?))?\s*(?:#.*)?$/.exec(line);
    if (!m) continue;
    const value = Number(m[2]), low = m[3] !== undefined ? Number(m[3]) : value > 0 ? Math.min(value, value / 4) : value * 4, high = m[4] !== undefined ? Number(m[4]) : value > 0 ? value * 4 : Math.max(1, -value / 4);
    out.push({ name: m[1], value, low: Math.min(low, value), high: Math.max(high, value), line: i });
  }
  return out;
}
const unitOf = (text) => /^\s*units\(\s*"(m|cm|mm|um|in|ft)"\s*\)/m.exec(String(text))?.[1] || 'm';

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
    fs.writeFileSync(path.join(tmp, 'model.sculta'), text);
    const args = ['eval', '--no-fs', '--json', ...(body.scene ? ['--scene'] : []), '--out', 'model.stl,model.glb', '--draw', 'drawing.svg', '--render', 'views.png', '--view', 'quad', '--size', '900', 'model.sculta'];
    const started = Date.now(), r = await run(p.program, args, tmp), ms = Date.now() - started;
    if (r.code === 'time') return { ok: false, error: 'Sculta took longer than ' + TIME / 1000 + ' seconds and was stopped.', ms };
    let j = null; try { j = JSON.parse(r.stdout); } catch { /* not JSON */ }
    if (!j?.ok) return { ok: false, error: String(j?.error || r.stderr || 'Sculta could not build this script').trim().slice(0, 2000), strict: r.code === 3, ms };
    const parts = j.parts || {}, named = Object.keys(parts).filter((n) => !n.startsWith('_')), last = /only the last part \('([^']+)'\)/.exec(r.stderr)?.[1] ?? named.at(-1), shown = body.scene ? Object.values(parts) : [parts[last] ?? Object.values(parts).at(-1)].filter(Boolean);
    const lo = [0, 1, 2].map((k) => Math.min(...shown.map((s) => s.bbox_min?.[k] ?? 0))), hi = [0, 1, 2].map((k) => Math.max(...shown.map((s) => s.bbox_max?.[k] ?? 0)));
    const read = (f) => { const at = path.join(tmp, f); return fs.existsSync(at) && fs.statSync(at).size <= MAX_MODEL ? fs.readFileSync(at) : null; };
    const stl = read('model.stl'), glb = read('model.glb'), svg = read('drawing.svg'), png = read('views.png');
    return {
      ok: true, ms, units: unitOf(text), part: body.scene ? '' : last || '', parts: Object.keys(parts).filter((n) => !n.startsWith('_')).length || Object.keys(parts).length,
      size: hi.map((h, k) => Math.round((h - lo[k]) * 1000) / 1000), tris: shown.reduce((s, x) => s + (x.tris || 0), 0), watertight: shown.every((x) => x.watertight),
      volume: shown.reduce((s, x) => s + (x.volume || 0), 0), warnings: (j.warnings || []).map(String).slice(0, 20), sizes: sizesOf(text),
      stl: stl?.toString('base64') ?? null, glb: glb?.toString('base64') ?? null, drawing: svg?.toString('utf8') ?? null, views: png?.toString('base64') ?? null,
    };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

/// One saved script, as text.
export function readScript(key, { name } = {}) { return { name, text: scriptOf(key, { name }) }; }

/// Save the script the owner wrote, in the project. A new one is made where they named it.
export function save(key, { name, text, fresh } = {}) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > MAX_SCRIPT) throw new Error('Nothing to save');
  const at = placeFor(key, name, ['sculta']); if (fresh && fs.existsSync(at.real)) throw new Error(at.name + ' is already there; choose another name');
  fs.mkdirSync(path.dirname(at.real), { recursive: true }); fs.writeFileSync(at.real, text); return { saved: at.name };
}

/// Export the model next to its script, as STL, OBJ, GLB, 3MF or STEP.
export async function exportModel(key, { name, text, format, scene } = {}, { find = program } = {}) {
  if (!EXPORTS.includes(format)) throw new Error('Export as ' + EXPORTS.join(', '));
  const p = await find(); if (!p) throw new Error('Sculta was not found on this computer. Get it under Settings › Engines.');
  const source = scriptOf(key, { name, text }), out = placeFor(key, String(name).replace(/\.sculta$/i, '.' + format), [format]), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-3d-'));
  try {
    fs.writeFileSync(path.join(tmp, 'model.sculta'), source);
    const r = await run(p.program, ['eval', '--no-fs', ...(scene ? ['--scene'] : []), '--out', 'model.' + format, 'model.sculta'], tmp);
    const made = path.join(tmp, 'model.' + format); if (r.code !== 0 || !fs.existsSync(made)) throw new Error(String(r.stderr || 'Sculta could not export this model').trim().slice(0, 600));
    fs.mkdirSync(path.dirname(out.real), { recursive: true }); fs.copyFileSync(made, out.real); return { exported: out.name };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
