// An assistant that may change files works on a copy. What it changed is shown to the owner, who says yes
// or no to each file; a yes can be taken back. Links are never followed and never copied.
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_FILES = 20000, MAX_BYTES = 1e9, MAX_CHANGES = 2000;
const look = (f) => fs.lstatSync(f, { throwIfNoEntry: false });
function print(file) { const h = createHash('sha256'), fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)), b = Buffer.alloc(1 << 20); try { for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) h.update(b.subarray(0, n)); } finally { fs.closeSync(fd); } return h.digest('hex'); }
/// Every ordinary file below `root`, as names with "/". What cannot be read or is a link is counted, not followed.
function walk(root, most = MAX_FILES) {
  const files = [], dirs = ['']; let left = 0;
  for (let i = 0; i < dirs.length; i++) {
    let list; try { list = fs.readdirSync(path.join(root, dirs[i]), { withFileTypes: true }); } catch { left++; continue; }
    for (const e of list) { const rel = dirs[i] ? `${dirs[i]}/${e.name}` : e.name; if (e.isDirectory()) dirs.push(rel); else if (e.isFile()) files.push(rel); else left++; if (files.length + dirs.length > most) throw new Error(`The folder has more than ${most} files. Lend a smaller one, or let it change files at once`); }
  }
  return { files, dirs, left };
}
/// A copy for the assistant, and what each file was: { name: fingerprint }.
export function copyOut(folder, to) {
  const { files, dirs } = walk(folder), was = Object.create(null); let bytes = 0; fs.mkdirSync(to, { recursive: true, mode: 0o700 }); for (const d of dirs) if (d) fs.mkdirSync(path.join(to, d), { recursive: true });
  for (const f of files) { const from = path.join(folder, f), s = look(from); if (!s?.isFile()) continue; if ((bytes += s.size) > MAX_BYTES) throw new Error('The folder holds more than 1 GB. Lend a smaller one, or let it change files at once'); fs.copyFileSync(from, path.join(to, f), fs.constants.COPYFILE_FICLONE); fs.chmodSync(path.join(to, f), (s.mode & 0o777) | 0o600); was[f] = print(path.join(to, f)); }
  return was;
}
/// What is different in the copy now.
export function compare(copy, was) {
  const { files, left } = walk(copy, MAX_FILES * 2), here = new Set(files), out = [];
  for (const f of files) { let now, s; try { now = print(path.join(copy, f)); s = look(path.join(copy, f)); } catch { continue; } if (was[f] !== now) out.push({ path: f, what: was[f] ? 'changed' : 'new', bytes: s.size, print: now, state: 'waits' }); }
  // Something it made unreadable, or put a link in place of, is not taken for removed.
  for (const f of Object.keys(was)) if (!here.has(f) && !look(path.join(copy, f)) && readable(copy, f)) out.push({ path: f, what: 'removed', bytes: 0, print: null, state: 'waits' });
  out.sort((a, b) => (a.path < b.path ? -1 : 1)); return { changes: out.slice(0, MAX_CHANGES), more: Math.max(0, out.length - MAX_CHANGES), left };
}
function readable(copy, f) { let d = path.dirname(path.join(copy, f)); for (;;) { const s = look(d); if (s) { if (!s.isDirectory()) return false; try { fs.readdirSync(d); return true; } catch { return false; } } if (d === copy) return false; d = path.dirname(d); } }
/// Where a name lies in the owner's folder; throws when a link on the way leads elsewhere.
function placeOf(folder, name) {
  const parts = String(name).split('/'); if (parts.some((p) => !p || p === '.' || p === '..' || /[\0\\]/.test(p) || (process.platform === 'win32' && /[:*?"<>|]|[. ]$/.test(p)))) throw new Error('That name is not possible');
  let at = folder; for (const p of parts.slice(0, -1)) { at = path.join(at, p); const s = look(at); if (s && !s.isDirectory()) throw new Error('A link or file is in the way'); } return path.join(folder, ...parts);
}
const state = (f) => { const s = look(f); return !s ? null : s.isFile() ? print(f) : 'other'; };
const MEANWHILE = 'You changed this file in the meantime, so it was left as it is';
const still = (f, was) => { const now = state(f); if (now === 'other') throw new Error(NOT_PLAIN); if (now !== was) throw new Error(MEANWHILE); };
const NOT_PLAIN = 'A link, folder or device stands in place of this file now, so it was left as it is';
/// Copies an ordinary file without following a link at `from`, into a new file `to`; returns its fingerprint.
function copyPlain(from, to, mode = 0o600) {
  const fd = fs.openSync(from, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); let out = null;
  try {
    if (!fs.fstatSync(fd).isFile()) throw new Error(NOT_PLAIN); out = fs.openSync(to, 'wx', mode); const h = createHash('sha256'), b = Buffer.alloc(1 << 20);
    for (let n; (n = fs.readSync(fd, b, 0, b.length, null)) > 0;) { h.update(b.subarray(0, n)); for (let w = 0; w < n;) w += fs.writeSync(out, b, w, n - w); }
    return h.digest('hex');
  } finally { fs.closeSync(fd); if (out !== null) fs.closeSync(out); }
}
/// `was`: the fingerprint the file must still have right before it is replaced (null: there is none yet).
function put(from, to, mode, want, was) { fs.mkdirSync(path.dirname(to), { recursive: true }); const next = path.join(path.dirname(to), `.smia-${randomBytes(6).toString('hex')}`); try { if (copyPlain(from, next) !== want) throw new Error('The file changed while it was copied, so it was left as it is'); fs.chmodSync(next, mode); still(to, was); if (was === null) { try { fs.linkSync(next, to); fs.rmSync(next); return; } catch (e) { if (e.code === 'EEXIST') throw new Error(MEANWHILE); still(to, was); } } fs.renameSync(next, to); } catch (e) { fs.rmSync(next, { force: true }); throw e; } }
/// Does one approved change. A file the owner changed in the meantime is left alone, and so is anything that is not
/// an ordinary file (a link, a folder, a device): it is never followed, copied or removed.
export function apply({ folder, copy, before, was }, c) {
  const to = placeOf(folder, c.path), now = state(to); if (now === 'other') throw new Error(NOT_PLAIN); if (now !== (was[c.path] ?? null)) throw new Error('You changed this file in the meantime, so it was left as it is');
  if (now) { const keep = path.join(before, c.path); fs.mkdirSync(path.dirname(keep), { recursive: true, mode: 0o700 }); fs.rmSync(keep, { force: true }); if (copyPlain(to, keep) !== now) { fs.rmSync(keep, { force: true }); throw new Error('You changed this file in the meantime, so it was left as it is'); } }
  if (c.what === 'removed') { still(to, now); fs.rmSync(to); return; } const from = path.join(copy, c.path); if (state(from) !== c.print) throw new Error('The assistant\'s version is no longer there');
  put(from, to, now ? look(to).mode & 0o777 : 0o644, c.print, now);
}
/// For trying a change again: the file as it is now becomes what the change replaces, and is kept for taking it back.
/// Only an ordinary file, or no file at all, can be built on.
export function rebase({ folder, was }, c) { const now = state(placeOf(folder, c.path)); if (now === 'other') throw new Error(NOT_PLAIN); was[c.path] = now; }
/// Takes an approved change back, unless the file was changed again since.
export function undo({ folder, before, was }, c) {
  const to = placeOf(folder, c.path); if (state(to) !== c.print) throw new Error('This file was changed again since, so it was left as it is');
  if (!was[c.path]) { fs.rmSync(to); return; } const keep = path.join(before, c.path); put(keep, to, look(to)?.mode & 0o777 || look(keep).mode & 0o777, was[c.path], c.print);
}
// ---- The assistant's own folder, for the owner's page. The assistant can put links in it, so none is followed.
export function filesIn(work) { let all; try { all = walk(work, 5000).files; } catch { return []; } return all.slice(0, 200).flatMap((n) => { const s = look(path.join(work, n)); return s?.isFile() ? [{ name: n, bytes: s.size, at: s.mtime.toISOString() }] : []; }).sort((a, b) => (a.at < b.at ? 1 : -1)); }
export function readOne(work, name, most = 20e6) { const f = placeOf(work, name), s = look(f); if (!s?.isFile()) throw new Error('That file is gone'); if (s.size > most) throw new Error('That file is too big to open here'); const fd = fs.openSync(f, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0)); try { const now = fs.fstatSync(fd); if (!now.isFile() || now.size > most) throw new Error('That file is too big to open here'); const b = Buffer.alloc(now.size); let n = 0; for (let k; n < b.length && (k = fs.readSync(fd, b, n, b.length - n, null)) > 0;) n += k; return b.subarray(0, n); } finally { fs.closeSync(fd); } }
/// Puts a file there whole; what stood in its place, also a link, is replaced.
export function giveOne(work, name, bytes) { const f = placeOf(work, name), s = look(f); if (s && !s.isFile() && !s.isSymbolicLink()) throw new Error('There is a folder with that name'); fs.mkdirSync(path.dirname(f), { recursive: true, mode: 0o700 }); const next = path.join(path.dirname(f), `.smia-${randomBytes(6).toString('hex')}`); try { fs.writeFileSync(next, bytes, { flag: 'wx', mode: 0o600 }); fs.renameSync(next, f); } catch (e) { fs.rmSync(next, { force: true }); throw e; } }
const words = (f, most = 300000) => { const s = look(f); if (!s) return ''; if (!s.isFile() || s.size > most) return null; const b = fs.readFileSync(f); return b.includes(0) ? null : b.toString('utf8'); };
/// One change in the form Git shows it, or null when it is no text or too long.
export function preview({ folder, copy, before }, c) {
  const kept = path.join(before, c.path), old = c.what === 'new' ? '' : words(look(kept) ? kept : placeOf(folder, c.path)), next = c.what === 'removed' ? '' : words(path.join(copy, c.path)); if (old === null || next === null) return null;
  return `diff --git a/${c.path} b/${c.path}\n${lines(old, next)}`;
}
export function lines(old, next) {
  const a = old ? old.replace(/\n$/, '').split('\n') : [], b = next ? next.replace(/\n$/, '').split('\n') : []; let s = 0, e = 0; while (s < a.length && s < b.length && a[s] === b[s]) s++; while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  const x = a.slice(s, a.length - e), y = b.slice(s, b.length - e), all = a.slice(0, s).map((l) => [' ', l]);
  if (x.length * y.length > 4e6) all.push(...x.map((l) => ['-', l]), ...y.map((l) => ['+', l]));
  else {
    const w = y.length + 1, t = new Uint32Array((x.length + 1) * w); for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0; while (i < x.length || j < y.length) if (i < x.length && j < y.length && x[i] === y[j]) { all.push([' ', x[i++]]); j++; } else if (i < x.length && (j >= y.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) all.push(['-', x[i++]]); else all.push(['+', y[j++]]);
  }
  all.push(...a.slice(a.length - e).map((l) => [' ', l])); const near = new Set(); all.forEach(([k], i) => { if (k !== ' ') for (let n = i - 3; n <= i + 3; n++) near.add(n); });
  let out = '', o = 1, n = 1, open = false; all.forEach(([k, l], i) => { if (near.has(i)) { if (!open) out += `@@ -${o} +${n} @@\n`; open = true; out += `${k}${l}\n`; } else open = false; if (k !== '+') o++; if (k !== '-') n++; }); return out;
}
