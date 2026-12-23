// The Games page. The workbench's files() deliberately misses ignored files and
// build/dist directories. Web exports often live there, so walk those too, and
// use the same projectFile boundary for discovery, launch and every asset.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { job } from './adapters/index.mjs';
import { engine, engines, startIn } from './engines.mjs';
import { programEnv } from './settings.mjs';
import { folderOf, projectFile } from './workbench.mjs';
import { preview } from './game-server.mjs';

const starter = fs.readFileSync(new URL('./game-starter.html', import.meta.url));
const ignored = new Set(['node_modules', 'target', '__pycache__', 'vendor']);
const at = (dir, file) => dir ? dir + '/' + file : file;
const rootOf = key => fs.realpathSync(folderOf(key));

// Also exclude hidden folders, Windows drive names, streams and aliases.
function publicPart(s) {
  return s && !s.startsWith('.') && !/[\\:\x00-\x1f]|[. ]$/.test(s) && !/^(con|nul|aux|prn|com\d|lpt\d)(\.|$)/i.test(s);
}
function directory(root, name) {
  let current = root;
  for (const part of name ? name.split('/') : []) {
    if (!publicPart(part)) throw new Error('Choose a folder in this project.');
    current = path.join(current, part);
    if (!fs.lstatSync(current).isDirectory() || fs.realpathSync(current) !== current) throw new Error('Choose a folder without links.');
  }
  return current;
}

function checkedFile(key, root, name) {
  const parts = name.split('/'), leaf = parts.pop();
  if (!publicPart(leaf)) throw new Error('Choose a file in this project.');
  const file = path.join(directory(root, parts.join('/')), leaf);
  if (!fs.lstatSync(file).isFile()) throw new Error('Choose a regular file.');
  const { real, stat } = projectFile(key, name);
  if (real !== file || stat.nlink !== 1) throw new Error('Choose a file without links.');
  return { real, stat };
}

function head(key, root, name) {
  const { real, stat } = checkedFile(key, root, name);
  const bytes = Buffer.alloc(Math.min(stat.size, 256 * 1024)), fd = fs.openSync(real, 'r');
  try { return bytes.toString('utf8', 0, fs.readSync(fd, bytes)); } finally { fs.closeSync(fd); }
}

function webPreset(key, root, dir) {
  try {
    const text = head(key, root, at(dir, 'export_presets.cfg'));
    return text.split(/^\s*\[/m).some(section => /^preset\.\d+\]/.test(section) && /^\s*name\s*=\s*"Web"\s*$/m.test(section));
  } catch { return false; }
}

function build(key, root, dir, entries) {
  const name = at(dir, 'index.html'), html = head(key, root, name);
  const has = pattern => entries.some(f => f.isFile() && pattern.test(f.name));
  let kind = 'HTML5';
  if (has(/\.pck(\.(br|gz))?$/i) && has(/\.wasm(\.(br|gz))?$/i)) kind = 'Godot';
  else if (entries.some(f => f.isDirectory() && f.name === 'Build') &&
    fs.readdirSync(directory(root, dir + '/Build'), { withFileTypes: true }).some(f => f.isFile() && /\.loader\.js(\.(gz|br))?$/i.test(f.name))) kind = 'Unity WebGL';
  else if (has(/^c3runtime\.js$/i) || /c3runtime|Construct 3/i.test(html)) kind = 'Construct';
  else if (/phaser[.\-]/i.test(html)) kind = 'Phaser';
  else if (/playcanvas/i.test(html)) kind = 'PlayCanvas';
  else if (/webgpu|navigator\.gpu/i.test(html)) kind = 'WebGPU';
  else if (/webgl/i.test(html)) kind = 'WebGL';
  else if (!/(^|\/)games?(\/|$)/i.test(dir) && !/<canvas\b|requestAnimationFrame|<script[^>]+(?:game|play|main)\.\w*js\b/i.test(html)) return null;
  const threads = kind === 'Godot' && (/["']?threads?["']?\s*:\s*true/i.test(html) || has(/\.worker\.js$/i));
  return { name, kind, threads };
}

export function discover(key) {
  const root = rootOf(key), builds = [], godot = [];
  let left = 20000;
  function visit(dir, depth) {
    if (depth > 12 || left <= 0) return;
    let entries;
    try { entries = fs.readdirSync(directory(root, dir), { withFileTypes: true }); } catch { return; }
    left -= entries.length + 1;
    for (const f of entries) {
      if (!f.isFile()) continue;
      try {
        if (f.name === 'project.godot') {
          const name = at(dir, f.name);
          checkedFile(key, root, name);
          godot.push({ name, web: webPreset(key, root, dir) });
        }
        // Never mount the whole project just because it has a home page.
        if (dir && f.name === 'index.html') {
          const game = build(key, root, dir, entries);
          if (game) builds.push(game);
        }
      } catch { /* unavailable or linked file */ }
    }
    for (const f of entries) if (f.isDirectory() && publicPart(f.name) && !ignored.has(f.name)) visit(at(dir, f.name), depth + 1);
  }
  visit('', 0);
  builds.sort((a, b) => a.name.localeCompare(b.name));
  return { builds, godot, more: left <= 0 };
}

export async function games(key, find = engines) {
  const programs = (await find()).filter(e => e.group === 'games' && e.ready).map(({ id, name, version }) => ({ id, name, version }));
  return { ...discover(key), programs };
}

// Bind to one real game directory, even if the project key is reassigned.
export function gameFolder(key, name) {
  // Recheck this entry, without walking the entire project on every restart.
  const root = rootOf(key);
  if (typeof name !== 'string' || !name.endsWith('/index.html') || !name.split('/').every(publicPart))
    throw new Error('Choose a game in this project.');
  const dir = path.posix.dirname(name);
  let folder;
  try {
    folder = directory(root, dir);
    if (!build(key, root, dir, fs.readdirSync(folder, { withFileTypes: true }))) throw new Error();
  } catch { throw new Error('Choose a game in this project.'); }
  return {
    folder,
    asset(relative) {
      if (!relative.split('/').every(publicPart)) throw new Error('Invalid game path.');
      return checkedFile(key, root, at(dir, relative));
    },
  };
}

export function createGame(key, name) {
  if (typeof name !== 'string' || !/^[\p{L}\p{N}][\p{L}\p{N}_ -]{0,59}$/u.test(name) || !publicPart(name))
    throw new Error('Use up to 60 letters, numbers, spaces, hyphens or underscores. Start with a letter or number.');
  const root = rootOf(key);
  try { fs.mkdirSync(path.join(root, 'games')); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const parent = directory(root, 'games');
  try { fs.mkdirSync(path.join(parent, name)); } catch (e) {
    if (e.code === 'EEXIST') throw new Error('That folder already exists. Choose another name.');
    throw e;
  }
  const dir = 'games/' + name;
  fs.writeFileSync(path.join(directory(root, dir), 'index.html'), starter, { flag: 'wx' });
  return { name: dir + '/index.html' };
}

export async function changeGame(key, { action, name }, { find = engine, start = spawn, port, limit = 600000 } = {}) {
  if (action === 'create') return createGame(key, name);
  if (action === 'play') return preview(gameFolder(key, name), port);
  if (!['open', 'export'].includes(action)) throw new Error('Choose a game action.');
  const godot = job('godot', 'game'), found = await find('godot');
  if (!found?.ready || !found.program) throw new Error('Godot was not found. Look under Settings › Engines.');
  const project = discover(key).godot.find(p => p.name === name);
  if (!project) throw new Error('Choose a project.godot file in this project.');
  const exporting = action === 'export', cwd = path.dirname(checkedFile(key, rootOf(key), name).real);
  if (exporting && !project.web) throw new Error('Add an export preset called Web in Godot first.');
  // Each export gets an empty directory. No overwrites, symlink targets or paths taken from the preset.
  const output = exporting && path.join(fs.mkdtempSync(path.join(cwd, 'web-')), 'index.html');
  const args = exporting ? godot.export(output) : godot.edit(cwd);
  const [program, ...first] = startIn(found.program, cwd);
  try { await new Promise((resolve, reject) => {
    const child = start(program, [...first, ...args], { cwd, env: programEnv(), shell: false, detached: !exporting, stdio: 'ignore' });
    child.once('error', () => reject(new Error('Godot could not start.')));
    // An export that hangs is ended; Godot's own window is the owner's and stays.
    const late = exporting && setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Godot did not finish the export, so it was stopped.')); }, limit);
    child.once('error', () => clearTimeout(late)).once('close', () => clearTimeout(late));
    if (exporting) child.once('close', code => code === 0 ? resolve() : reject(new Error('Godot could not export the game. Check the Web preset and export templates.')));
    else child.once('spawn', () => { child.unref(); resolve(); });
  });
  if (!exporting) return { opened: name };
  const exported = path.relative(rootOf(key), output).split(path.sep).join('/');
  checkedFile(key, rootOf(key), exported);
  return { name: exported };
  } catch (e) { if (output) fs.rmSync(path.dirname(output), { recursive: true, force: true }); throw e; } // only the folder made for this try
}
