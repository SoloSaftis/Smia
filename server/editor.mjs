// Reading and saving a project's files for the Slate Editor page. Only files inside the project, never Git's
// own; a file is saved whole or not at all, and never over a change somebody else made meanwhile.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { smiaFolder } from './settings.mjs';
import { withLock } from './store.mjs';
import { files, folderOf } from './workbench.mjs';

const MAX = 20e6, stamp = (b) => createHash('sha256').update(b).digest('hex'), gone = () => Object.assign(new Error('That file is not there'), { missing: true });
/// Where a name really is. With `fresh` the file itself may be new, its folder is then made on saving.
function place(key, name, fresh) {
  const root = fs.realpathSync(folderOf(key)), text = String(name ?? ''); if (text.includes('\0') || path.isAbsolute(text) || /^[A-Za-z]:/.test(text)) throw new Error('That is not a file of this project');
  const want = path.join(root, text); let at = want, rest = []; for (;;) { const s = fs.lstatSync(at, { throwIfNoEntry: false }); if (s) break; if (!fresh) throw gone(); rest.unshift(path.basename(at)); const up = path.dirname(at); if (up === at) throw gone(); at = up; }
  let real; try { real = path.join(fs.realpathSync(at), ...rest); } catch { throw gone(); } const inside = path.relative(root, real); if (inside.startsWith('..') || path.isAbsolute(inside) || inside.split(path.sep).includes('.git')) throw new Error('That is not a file of this project'); return { root, real, inside };
}
function read(key, name, seen) { const { real } = place(key, name), s = fs.statSync(real); if (!s.isFile()) throw new Error('That is not a file'); if (s.size > MAX) throw new Error('This file is too big to edit here (over 20 MB)'); const b = fs.readFileSync(real); if (seen && stamp(b) === seen) return { same: true }; return { data: b.toString('base64'), stamp: stamp(b) }; }
function list(key, dir) { const { root, real } = place(key, dir ?? ''); return { items: fs.readdirSync(real, { withFileTypes: true }).filter((d) => !['.git', '.todo'].includes(d.name) && (d.isFile() || d.isDirectory() || d.isSymbolicLink())).slice(0, 5000).map((d) => { let folder = d.isDirectory(); const link = d.isSymbolicLink(); if (link) try { const to = fs.realpathSync(path.join(real, d.name)); if (path.relative(root, to).startsWith('..')) return null; folder = fs.statSync(to).isDirectory(); } catch { return null; } return { name: d.name, folder, link }; }).filter(Boolean) }; }
/// One save at a time on this computer, also with two servers.
function save(key, what) { fs.mkdirSync(smiaFolder(), { recursive: true, mode: 0o700 }); return withLock(path.join(smiaFolder(), 'editor'), () => saveNow(key, what)); }
function saveNow(key, { name, data, stamp: seen }) {
  if (typeof data !== 'string' || !String(name ?? '').trim()) throw new Error('Give the file a name'); const bytes = Buffer.from(data, 'base64'); if (bytes.length > MAX) throw new Error('This file is too big to save here (over 20 MB)');
  const { real, inside } = place(key, name, true); if (!inside || /[\\/]$/.test(String(name))) throw new Error('Give the file a name'); if (inside.split(path.sep)[0] === '.todo') throw new Error('The board keeps this file itself. Change it on the board'); const now = fs.statSync(real, { throwIfNoEntry: false });
  if (now && !now.isFile()) throw new Error('There is a folder with that name'); if (now && !seen) throw Object.assign(new Error('There is a file with that name already'), { conflict: true }); if (!now && seen) throw Object.assign(new Error('The file was removed meanwhile'), { conflict: true });
  if (now) { if (!(now.mode & 0o200)) throw new Error('This file is read-only. Save it under another name'); if (now.nlink > 1) throw new Error('This file has several names on the disk. Save it under another name'); if (stamp(fs.readFileSync(real)) !== seen) throw Object.assign(new Error('The file was changed somewhere else meanwhile'), { conflict: true }); }
  fs.mkdirSync(path.dirname(real), { recursive: true }); const temp = path.join(path.dirname(real), `.${path.basename(real).slice(0, 100)}.${process.pid}-${Date.now()}.tmp`);
  try { const fd = fs.openSync(temp, 'wx', now ? now.mode & 0o777 : 0o666); try { fs.writeFileSync(fd, bytes); if (now) fs.fchmodSync(fd, now.mode & 0o777); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    // Writing took a moment; an agent can have changed the file in it.
    if (now && stamp(fs.readFileSync(real)) !== seen) throw Object.assign(new Error('The file was changed somewhere else meanwhile'), { conflict: true }); if (now) fs.renameSync(temp, real); else { fs.linkSync(temp, real); fs.unlinkSync(temp); } } catch (e) { fs.rmSync(temp, { force: true }); throw e.code === 'EEXIST' ? Object.assign(new Error('There is a file with that name already'), { conflict: true }) : e; }
  return { stamp: stamp(bytes) };
}
/// The next files for a search, about 2 MB at a time.
const held = new Map();
async function batch(key, from) {
  let l = held.get(key); if (!l || !from || Date.now() - l.at > 60000) { l = { at: Date.now(), files: (await files(key)).files }; held.set(key, l); } const out = []; let i = Math.max(0, Math.trunc(Number(from) || 0)), size = 0, skipped = 0;
  for (; i < l.files.length && size < 2e6; i++) { try { const { real } = place(key, l.files[i]), s = fs.statSync(real); if (!s.isFile()) continue; if (s.size > 5e6) { skipped++; continue; } const b = fs.readFileSync(real); if (b.subarray(0, 8000).includes(0) && !(b[0] === 0xff && b[1] === 0xfe) && !(b[0] === 0xfe && b[1] === 0xff)) { skipped++; continue; } size += b.length; out.push({ name: l.files[i], data: b.toString('base64') }); } catch { skipped++; } }
  return { files: out, skipped, next: i < l.files.length ? i : null };
}
export async function edit(key, { op, name, from, seen, ...rest }) {
  try { return op === 'read' ? read(key, name, seen) : op === 'list' ? list(key, name) : op === 'files' ? await files(key) : op === 'batch' ? await batch(key, from) : op === 'save' ? save(key, { name, ...rest }) : (() => { throw new Error('read, list, files, batch or save'); })(); }
  catch (e) { if (e.code) throw new Error({ EACCES: 'You may not change this file', EPERM: 'You may not change this file', EROFS: 'This disk cannot be written to', ENOSPC: 'The disk is full', ENOTDIR: 'There is a file where that folder should be' }[e.code] ?? 'The file could not be reached'); throw e; }
}
