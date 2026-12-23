// The 3D page: the project's models, their bytes for the preview, and opening one in Blender or QymCAD.
// Only files of the project, and only the program Smia found for that engine, started without a shell.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { having, job, parts } from './adapters/index.mjs';
import { engine, engines, startIn } from './engines.mjs';
import { files, projectFile } from './workbench.mjs';

// Which program opens which kind, and with what arguments, is in adapters/ (the job "opener"). These kinds are listed
// even when no program that opens them can be used.
export const KINDS = new Set(['blend', 'stl', 'obj', 'ply', 'gltf', 'glb', 'fbx', 'qcad', 'qpart', 'step', 'stp', 'iges', 'igs', '3mf', 'amf']);
export const PREVIEW = new Set(['stl', 'obj']); // drawn in the page itself
const MAX_PREVIEW = 64e6;
const kind = (name) => path.extname(String(name)).slice(1).toLowerCase();

/// Which programs can open this kind of file.
export const openersOf = (name) => having('opener').filter((p) => p.opener.opens(kind(name))).map((p) => p.id);

/// The arguments for one program and one file, after the program's own start.
export function argsFor(engine, real) {
  const opener = job(engine, 'opener'); if (!opener.opens(kind(real))) throw new Error(`${parts.get(engine).name} does not open this kind of file`);
  return opener.args(real);
}

/// The project's models, with what can show or open each.
export async function models(key) {
  const all = (await files(key)).files.filter((f) => KINDS.has(kind(f)));
  const ready = Object.fromEntries((await engines()).filter((e) => ['blender', 'qymcad'].includes(e.id)).map((e) => [e.id, e.ready ? { version: e.version } : null]));
  return { models: all.map((name) => ({ name, kind: kind(name), preview: PREVIEW.has(kind(name)), open: openersOf(name) })), programs: { blender: ready.blender ?? null, qymcad: ready.qymcad ?? null } };
}

/// The bytes of one model, for the preview.
export function modelBytes(key, name) {
  if (!PREVIEW.has(kind(name))) throw new Error('Only STL and OBJ models show here');
  const { real, stat } = projectFile(key, name); if (stat.size > MAX_PREVIEW) throw new Error('That model is too big to show here; open it in Blender or QymCAD');
  return fs.readFileSync(real);
}

/// Open one model in a program on this computer. It runs on its own; Smia does not wait for it.
export async function openModel(key, { name, with: id } = {}, { start = spawn } = {}) {
  if (!['blender', 'qymcad'].includes(id)) throw new Error('blender or qymcad');
  const { real } = projectFile(key, name), args = argsFor(id, real);
  const found = await engine(id);
  if (!found?.ready || !found.program) throw new Error(`${parts.get(id).name} was not found on this computer. Get it under Settings › Engines.`);
  const [program, ...first] = startIn(found.program, path.dirname(real));
  await new Promise((done, fail) => { const c = start(program, [...first, ...args], { detached: true, stdio: 'ignore', cwd: path.dirname(real) }); c.on('error', () => fail(new Error('That program could not be started'))); c.on('spawn', () => { c.unref(); done(); }); });
  return { opened: name, with: id };
}
