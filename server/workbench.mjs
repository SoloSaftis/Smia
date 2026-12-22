// The project itself, for Smia's right panel and its Files page: what it is, its files, what was
// changed and earlier versions. Only looks; the two things it changes are the project's name on the
// list, and opening its folder in the computer's own file window.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { statsOf } from './attempts.mjs';
import { liveClaim, rowList } from './lists.mjs';
import { REGISTRY, config, findList, load, save, withLock } from './store.mjs';
import { projectFolder } from './toolservice.mjs';

const MAX_FILES = 5000, MAX_TEXT = 400000, SKIP = new Set(['.git', '.todo', 'node_modules', 'target', 'build', 'dist', '.venv', '__pycache__']);
const run = promisify(execFile);
/// The project's folder: the one above ".todo", or the Git folder the list lies in.
export function folderOf(key) { const { file } = findList(key); return path.basename(path.dirname(file)) === '.todo' ? path.dirname(path.dirname(file)) : projectFolder(file) ?? path.dirname(file); }
/// Git, only for reading: none of the programs a project can name in its own Git settings is started.
async function git(root, ...args) {
  try { return (await run('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotepath=off', '-c', 'log.showSignature=false', '-C', root, ...args], { maxBuffer: 32e6, timeout: 15000, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' } })).stdout; }
  catch (e) { return e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? e.stdout : null; }
}
/// Git of the project's own, not of a folder around it.
async function hasGit(root) { const top = (await git(root, 'rev-parse', '--show-toplevel'))?.trim(); try { return Boolean(top) && fs.realpathSync(top) === fs.realpathSync(root); } catch { return false; } }
const DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=all'];

export async function files(key) {
  const root = folderOf(key); let all = [];
  if (await hasGit(root)) all = [...new Set((await git(root, 'ls-files', '-z', '-co', '--exclude-standard') ?? '').split('\0'))].filter((f) => f && !f.startsWith('.todo/'));
  else { const walk = (dir, deep) => { let list = []; try { list = fs.readdirSync(path.join(root, dir), { withFileTypes: true }); } catch { return; } for (const d of list) { if (all.length > MAX_FILES) return; if (SKIP.has(d.name)) continue; const f = dir ? `${dir}/${d.name}` : d.name; if (d.isDirectory()) { if (deep < 12) walk(f, deep + 1); } else if (d.isFile()) all.push(f); } }; walk('', 0); }
  return { files: all.sort((a, b) => a.localeCompare(b)).slice(0, MAX_FILES), more: all.length > MAX_FILES };
}
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
/// One file of the project, never one outside it, also not through a link.
export function projectFile(key, name) {
  const root = fs.realpathSync(folderOf(key)); let real; try { real = fs.realpathSync(path.join(root, String(name))); } catch { throw new Error('That file is gone'); }
  const inside = path.relative(root, real); if (!inside || inside.startsWith('..') || path.isAbsolute(inside) || /^\.git([\\/]|$)/.test(inside)) throw new Error('That is not a file of this project');
  const stat = fs.statSync(real); if (!stat.isFile()) throw new Error('That is not a file');
  return { real, stat };
}
export function file(key, name) {
  const { real, stat } = projectFile(key, name);
  const base = { name, bytes: stat.size, at: stat.mtime.toISOString() }, type = IMAGE[path.extname(real).slice(1).toLowerCase()];
  if (type) return stat.size > 8e6 ? { ...base, binary: true } : { ...base, image: `data:${type};base64,${fs.readFileSync(real).toString('base64')}` };
  const fd = fs.openSync(real, 'r'), buffer = Buffer.alloc(Math.min(stat.size, MAX_TEXT)); let n; try { n = fs.readSync(fd, buffer, 0, buffer.length, 0); } finally { fs.closeSync(fd); }
  return buffer.subarray(0, Math.min(n, 8000)).includes(0) ? { ...base, binary: true } : { ...base, text: buffer.subarray(0, n).toString('utf8'), cut: stat.size > n };
}
const shorten = (t) => ({ text: (t ?? '').slice(0, MAX_TEXT), cut: (t ?? '').length > MAX_TEXT });
/// What is different from the last saved version.
export async function changes(key) {
  const root = folderOf(key); if (!await hasGit(root)) return { git: false };
  const parts = (await git(root, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all') ?? '').split('\0'), list = [];
  for (let i = 0; i < parts.length; i++) { const p = parts[i]; if (!p) continue; const s = p.slice(0, 2), name = p.slice(3); if (/[RC]/.test(s)) i++; if (!name.startsWith('.todo/')) list.push({ name, kind: s === '??' || s.includes('A') ? 'new' : s.includes('D') ? 'removed' : s.includes('R') ? 'renamed' : 'changed' }); }
  const first = await git(root, 'rev-parse', '--verify', '-q', 'HEAD');
  return { git: true, files: list.slice(0, 1000), ...shorten(first ? await git(root, 'diff', ...DIFF, 'HEAD', '--', '.', ':(exclude).todo') : '') };
}
export async function history(key, id) {
  const root = folderOf(key); if (!await hasGit(root)) return { git: false };
  if (id !== undefined) { if (!/^[0-9a-f]{40,64}$/.test(String(id))) throw new Error('No such version'); return { git: true, ...shorten(await git(root, 'show', ...DIFF, '--stat', '--patch', '--format=%B', String(id), '--')) }; }
  return { git: true, versions: (await git(root, 'log', '-100', '--format=%H%x1f%aI%x1f%an%x1f%s%x1e') ?? '').split('\x1e').map((l) => l.trim().split('\x1f')).filter((l) => l.length === 4).map(([hash, at, by, title]) => ({ id: hash, at, by, title })) };
}

const MADE = [['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'], ['CMakeLists.txt', 'C or C++'], ['meson.build', 'C or C++'], ['configure.ac', 'C or C++'], ['Makefile', 'Make'], ['pom.xml', 'Java'], ['build.gradle', 'Java or Kotlin'], ['build.gradle.kts', 'Java or Kotlin'], ['project.godot', 'Godot'], ['Package.swift', 'Swift'], ['pubspec.yaml', 'Flutter'], ['composer.json', 'PHP'], ['Gemfile', 'Ruby'], ['Dockerfile', 'Docker'], ['tsconfig.json', 'TypeScript'], ['package.json', 'JavaScript'], ['index.html', 'Web page']];
/// The project in a few facts, and how far along it is.
export async function about(key) {
  const root = folderOf(key), list = findList(key), rows = rowList(load(list.file)), n = (f) => rows.filter(f).length, own = await hasGit(root);
  let names = []; try { names = fs.readdirSync(root); } catch { throw new Error('The project\'s folder is not there now'); }
  return { folder: root, made: [...new Set(MADE.filter(([f]) => names.includes(f)).map(([, m]) => m))].slice(0, 3), branch: own ? (await git(root, 'branch', '--show-current'))?.trim() ?? '' : '', git: own,
    tasks: n((r) => r.status !== 'dropped'), done: n((r) => r.status === 'done'), working: n((r) => liveClaim(r)), unproven: n((r) => r.status === 'done' && !r.evidence), minutes: Math.round(statsOf(rows).minutes) };
}
export async function look(key, q) {
  const part = q.get('part') ?? 'about';
  if (part === 'about') return about(key); if (part === 'files') return files(key); if (part === 'file') return file(key, q.get('name')); if (part === 'changes') return changes(key); if (part === 'history') return history(key, q.get('id') ?? undefined);
  throw new Error('about, files, file, changes or history');
}
export async function changeProject(key, { action, name }) {
  if (action === 'folder') {
    const root = folderOf(key); if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error('The project\'s folder is not there now');
    await new Promise((done, fail) => { const c = spawn({ win32: 'explorer.exe', darwin: 'open' }[process.platform] ?? 'xdg-open', [root], { detached: true, stdio: 'ignore' }); c.on('error', () => fail(new Error('No file window could be opened on this computer'))); c.on('spawn', () => { c.unref(); done(); }); }); return {};
  }
  if (action !== 'rename') throw new Error('folder or rename');
  const label = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60); if (!label) throw new Error('Give the project a name');
  // Only the name people see: its key, address and folder stay, or agents would lose it.
  withLock(REGISTRY, () => { const r = config(), p = r.projects.find((x) => x.key === key); if (!p) throw new Error('No such project'); p.label = `${label} To-Do`; save(REGISTRY, r); }); return { label };
}
