// The 3D page: the project's models, their bytes for the preview, and opening one in Blender or QymCAD.
// Only files of the project, and only the program Smia found for that engine, started without a shell.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { engines } from './engines.mjs';
import { startOf } from './settings.mjs';
import { files, projectFile } from './workbench.mjs';

// Which program opens which kind. Blender opens its own files directly and imports the others with one line of
// its Python; STEP and IGES are CAD files that only QymCAD reads.
const IMPORT = { stl: 'bpy.ops.wm.stl_import', obj: 'bpy.ops.wm.obj_import', ply: 'bpy.ops.wm.ply_import', gltf: 'bpy.ops.import_scene.gltf', glb: 'bpy.ops.import_scene.gltf', fbx: 'bpy.ops.import_scene.fbx' };
const QYMCAD = new Set(['qcad', 'qpart', 'step', 'stp', 'iges', 'igs', 'stl', 'obj', 'ply', 'gltf', 'glb', '3mf', 'amf']);
export const KINDS = new Set(['blend', ...Object.keys(IMPORT), ...QYMCAD]);
export const PREVIEW = new Set(['stl', 'obj']); // drawn in the page itself
const MAX_PREVIEW = 64e6;
const kind = (name) => path.extname(String(name)).slice(1).toLowerCase();

/// Which programs can open this kind of file.
export function openersOf(name) { const k = kind(name); return [...(k === 'blend' || IMPORT[k] ? ['blender'] : []), ...(QYMCAD.has(k) ? ['qymcad'] : [])]; }

/// The arguments for one program and one file, after the program's own start.
export function argsFor(engine, real) {
  const k = kind(real);
  if (engine === 'qymcad') { if (!QYMCAD.has(k)) throw new Error('QymCAD does not open this kind of file'); return [real]; }
  if (engine !== 'blender') throw new Error('blender or qymcad');
  if (k === 'blend') return [real];
  if (!IMPORT[k]) throw new Error('Blender does not open this kind of file');
  // An empty scene, then the model. JSON is a valid Python string literal, so no file name can end the string.
  return ['--python-expr', `import bpy\nbpy.ops.wm.read_homefile(use_empty=True)\n${IMPORT[k]}(filepath=${JSON.stringify(real)})`];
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
export async function openModel(key, { name, with: engine } = {}, { start = spawn } = {}) {
  if (!['blender', 'qymcad'].includes(engine)) throw new Error('blender or qymcad');
  const { real } = projectFile(key, name), args = argsFor(engine, real);
  const found = (await engines()).find((e) => e.id === engine);
  if (!found?.ready || !found.program) throw new Error(`${engine === 'blender' ? 'Blender' : 'QymCAD'} was not found on this computer. Get it under Settings › Engines.`);
  // A Flatpak sees only its own files: it gets the model's folder for this start, and nothing more.
  const flat = /^flatpak run (\S+)$/.exec(found.program), [program, ...first] = flat ? ['flatpak', 'run', `--filesystem=${path.dirname(real)}`, flat[1]] : startOf(found.program);
  await new Promise((done, fail) => { const c = start(program, [...first, ...args], { detached: true, stdio: 'ignore', cwd: path.dirname(real) }); c.on('error', () => fail(new Error('That program could not be started'))); c.on('spawn', () => { c.unref(); done(); }); });
  return { opened: name, with: engine };
}
