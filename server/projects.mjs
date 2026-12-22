// Starting a project from Smia: a new folder, or one that is there already. Only the board's own file
// is ever added to an existing folder, and taking a project off the list deletes nothing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addRow } from './lists.mjs';
import { settings } from './settings.mjs';
import { REGISTRY, config, load, now, save, withLock, write } from './store.mjs';

const RESERVED = new Set(['api', 'app', 'ai', 'boards', 'plugins', 'mcp', 'engines', 'settings', 'projects', 'register', 'chat', 'help', 'helpers', 'craft', 'handbook', 'install']);
const home = os.homedir(), exists = (p) => { try { return fs.statSync(p); } catch { return undefined; } }, text = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const HERE_SYSTEM = { win32: 'Windows', darwin: 'macOS' }[process.platform] ?? 'Linux';
/// Where new projects go: the owner's choice, else the first of the usual places, else ~/Projects.
export const projectsPlace = () => settings().projectsFolder || ['Dev', 'Projects', 'Code', 'src'].map((n) => path.join(home, n)).find((p) => exists(p)?.isDirectory()) || path.join(home, 'Projects');
const rootOf = (file) => (path.basename(path.dirname(file)) === '.todo' ? path.dirname(path.dirname(file)) : path.dirname(file));
const inside = (a, b) => { const r = path.relative(b, a); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
/// The folder and everything in it, on any system's way of writing paths.
export const patternFor = (folder) => `^${folder.split(/[\\/]/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\\\/]')}([\\\\/]|$)`;

export function projects() {
  const place = projectsPlace(), list = config().projects;
  let folders = [];
  try { folders = fs.readdirSync(place, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => path.join(place, d.name)).filter((f) => !list.some((p) => p.match && new RegExp(p.match, 'i').test(f))); } catch { /* not there yet */ }
  return { place, system: HERE_SYSTEM, folders, projects: list.map((p) => ({ key: p.key, label: p.label, folder: p.file ? rootOf(p.file) : p.url, missing: Boolean(p.file) && !exists(p.file) })) };
}
/// The folders in one folder, for choosing one with clicks. Empty: where projects usually are.
export function browse(folder) {
  let at = folder || projectsPlace(); if (!path.isAbsolute(at) || !exists(at)?.isDirectory()) at = home;
  let folders = []; try { folders = fs.readdirSync(at, { withFileTypes: true }).filter((d) => !d.name.startsWith('.') && (d.isDirectory() || (d.isSymbolicLink() && exists(path.join(at, d.name))?.isDirectory()))).map((d) => path.join(at, d.name)).sort((a, b) => a.localeCompare(b)).slice(0, 500); } catch { /* not readable */ }
  return { folder: at, up: path.dirname(at) === at ? null : path.dirname(at), folders };
}
export function keepOut(folder) {
  const info = path.join(folder, '.git', 'info'); if (exists(path.join(folder, '.git'))?.isDirectory()) try { fs.mkdirSync(info, { recursive: true }); const f = path.join(info, 'exclude'), had = exists(f) ? fs.readFileSync(f, 'utf8') : ''; if (!/^\/?\.todo\/?$/m.test(had)) fs.writeFileSync(f, `${had}${had && !had.endsWith('\n') ? '\n' : ''}.todo/\n`); } catch { /* read-only: only a convenience */ }
}
export async function changeProjects(c) {
  if (c.action === 'forget') {
    withLock(REGISTRY, () => { const r = config(), at = r.projects.findIndex((p) => p.key === c.key); if (at < 0) throw new Error('No such project'); r.projects.splice(at, 1); save(REGISTRY, r); });
    return projects();
  }
  if (c.action !== 'new') throw new Error('new or forget');
  if (typeof c.name !== 'string') throw new Error('Give the project a name');
  const name = text(c.name, 60), goal = String(c.goal ?? '').trim().slice(0, 4000), systems = [...new Set((Array.isArray(c.systems) ? c.systems : []).map((s) => text(s, 30)))];
  if (!name) throw new Error('Give the project a name');
  if (systems.some((s) => !['Linux', 'Windows', 'macOS', 'Android', 'iOS', 'Web'].includes(s))) throw new Error('Unknown system');
  let folder;
  if (c.folder) {
    folder = String(c.folder).trim().replace(/^~(?=[\\/]|$)/, home);
    if (!path.isAbsolute(folder) || !exists(folder)?.isDirectory()) throw new Error('There is no such folder. Give its full path');
    folder = fs.realpathSync(folder);
    if (inside(home, folder) || path.dirname(folder) === folder) throw new Error('Choose the project\'s own folder, not one that holds everything');
  } else {
    const plain = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').replace(/\s+/g, '-').replace(/^[.-]+|[. -]+$/g, '');
    if (!plain || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(plain)) throw new Error('That name cannot be a folder; choose another');
    if (settings().projectsFolder && !exists(projectsPlace())) throw new Error(`The folder for new projects is not there now: ${projectsPlace()}. Connect its drive or change it in Settings, General`);
    fs.mkdirSync(projectsPlace(), { recursive: true }); folder = path.join(fs.realpathSync(projectsPlace()), plain);
    if (exists(folder) && (!exists(folder).isDirectory() || fs.readdirSync(folder).length)) throw new Error(`There is a folder ${plain} already. Choose another name, or "A folder I have"`);
  }
  const file = path.join(folder, '.todo', 'todo.json');
  for (const f of [path.dirname(file), file]) if (fs.lstatSync(f, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('The board of that folder is a link to another place. Choose the folder it really belongs to');
  let key;
  withLock(REGISTRY, () => {
    const r = config();
    const taken = r.projects.find((p) => (p.match && new RegExp(p.match, 'i').test(folder)) || (p.file && inside(rootOf(p.file), folder)));
    if (taken) throw new Error(`That folder belongs to ${taken.label} already`);
    const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 34).replace(/-$/, ''), slug = base.length > 1 && !RESERVED.has(base) ? base : `project-${base || '1'}`.replace(/-$/, '');
    key = slug; for (let n = 2; r.projects.some((p) => p.key === key); n++) key = `${slug}-${n}`;
    if (exists(file)) load(file); // a list from before is taken over as it is; a damaged one stops here
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!c.folder && c.git !== false) try { execFileSync('git', ['init', '-q'], { cwd: folder, timeout: 10000, windowsHide: true, stdio: 'ignore' }); } catch { /* no Git here: the project works without */ }
    if (!c.folder) fs.writeFileSync(path.join(folder, 'README.md'), `# ${name}\n${goal ? `\n${goal}\n` : ''}`, { flag: 'wx' });
    // The board stays out of the project's Git without touching a file of the project.
    keepOut(folder);
    r.projects.push({ key, label: `${name} To-Do`, match: patternFor(folder), file: file.split(path.sep).join('/') }); save(REGISTRY, r);
  });
  if (!load(file).docs['meta/summary']) {
    write(file, 'set', 'meta/summary', { updatedAt: now(), now: goal ? text(goal, 300) : 'New project.', run: { active: false }, ...(systems.length > 1 ? { systems } : {}) });
    if (goal) addRow(key, 'plan-first-version', { title: `Plan the first version of ${name}`, section: 'Start', kind: 'task', priority: 'soon', source: 'owner', note: systems.length === 1 ? `${goal}\n\nMade for ${systems[0]}.` : goal,
      acceptance: ['The plan says what the first version does and what it leaves out', 'Every step is its own task on this board, small enough for one session, with "Done when" and a check', 'Questions only the owner can answer are asked on the board'], verify: 'Read the new tasks: each one has "Done when" and a check that can be run' }, { by: 'owner' });
  }
  return { ...projects(), key };
}
