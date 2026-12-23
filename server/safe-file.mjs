// Files of Smia's own, opened only as what they look like: every folder below a trusted base a real folder, the file
// itself an ordinary one, never a link, a pipe or a device, and for private files never one with a second name (a
// hard link) somewhere else. Where the system has no O_NOFOLLOW (Windows), the check before opening and the
// identity check after it are the protection.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0, NONBLOCK = fs.constants.O_NONBLOCK ?? 0;
const refuse = (why) => Object.assign(new Error(why), { code: 'ESMIALINK' });

/// The folders from below `base` down to `dir`, each checked with lstat. false when one is missing (with `make`,
/// a missing one is made, only after the one around it was checked). Throws when one is a link or no folder.
export function realDirs(base, dir, { make = false, mode = 0o700 } = {}) {
  const rel = path.relative(path.resolve(base), path.resolve(dir));
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw refuse('That place is outside its own folder');
  let at = path.resolve(base);
  if (make) fs.mkdirSync(at, { recursive: true, mode });
  for (const part of rel ? rel.split(path.sep) : []) {
    at = path.join(at, part); let s = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!s && make) { try { fs.mkdirSync(at, { mode }); } catch (e) { if (e.code !== 'EEXIST') throw e; } s = fs.lstatSync(at, { throwIfNoEntry: false }); }
    if (!s) return false;
    if (!s.isDirectory()) throw refuse('A folder on the way is a link to another place, so it is left alone');
  }
  return true;
}

const plainOrRefuse = (s, single) => {
  if (!s.isFile()) throw refuse('It is not a plain file (a link, pipe or device), so it is left alone');
  if (single && s.nlink > 1) throw refuse('It is a plain file with another name somewhere else, so it is left alone');
};
/// An open descriptor for `file` below `base`. `single`: refuse a file with more than one hard link. `create`: a
/// missing file is made new (never one that turns up meanwhile). Returns null when it is not there and not made.
export function openPlain(base, file, flags = fs.constants.O_RDONLY, { single = false, create = false, mode = 0o600 } = {}) {
  if (!realDirs(base, path.dirname(file), { make: create })) return null;
  for (let n = 0; n < 2; n++) {
    const before = fs.lstatSync(file, { throwIfNoEntry: false });
    if (before) plainOrRefuse(before, single); else if (!create) return null;
    let fd;
    try { fd = fs.openSync(file, (flags & ~fs.constants.O_CREAT) | NOFOLLOW | NONBLOCK | (before ? 0 : fs.constants.O_CREAT | fs.constants.O_EXCL), mode); }
    catch (e) { if (e.code === 'EEXIST' || (e.code === 'ENOENT' && before)) continue; if (e.code === 'ELOOP') throw refuse('It is a link to another place, so it is left alone'); throw e; }
    try {
      const st = fs.fstatSync(fd); plainOrRefuse(st, single);
      if (before && (st.dev !== before.dev || st.ino !== before.ino)) throw refuse('The file changed while it was opened, so it is left alone');
      return fd;
    } catch (e) { fs.closeSync(fd); throw e; }
  }
  throw refuse('The file keeps changing, so it is left alone');
}
/// The words of an ordinary file, at most its last `max` bytes; null when it is not there.
export function readPlain(base, file, { single = false, max = 50e6 } = {}) {
  const fd = openPlain(base, file, fs.constants.O_RDONLY, { single }); if (fd === null) return null;
  try { const size = fs.fstatSync(fd).size, n = Math.min(size, max), b = Buffer.alloc(n); let got = 0; for (let k; got < n && (k = fs.readSync(fd, b, got, n - got, size - n + got)) > 0;) got += k; return b.subarray(0, got).toString('utf8'); } finally { fs.closeSync(fd); }
}
/// Adds to an ordinary file of its own (made when missing).
export function appendPlain(base, file, text, { single = true } = {}) {
  const fd = openPlain(base, file, fs.constants.O_WRONLY | fs.constants.O_APPEND, { single, create: true });
  try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
}
/// A whole file, or the one before it: written beside it, flushed, then put in its place in one step, so a full disk or
/// a crash in the middle never leaves half of it. `fresh`: only where there is none yet (EEXIST otherwise).
export function putWhole(file, bytes, { mode = 0o644, fresh = false } = {}) {
  const old = fs.lstatSync(file, { throwIfNoEntry: false }); if (old && !old.isFile()) throw refuse('It is not a plain file, so it is left alone');
  if (old && fresh) throw Object.assign(new Error('It is already there'), { code: 'EEXIST' });
  const next = path.join(path.dirname(file), `.smia-${randomBytes(6).toString('hex')}`);
  try {
    const fd = fs.openSync(next, 'wx', mode); try { fs.writeFileSync(fd, bytes); if (old) fs.fchmodSync(fd, old.mode & 0o777); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    if (!fresh) { fs.renameSync(next, file); return; }
    // A link is only made where nothing stands; a disk without links gets a plain exclusive copy.
    try { fs.linkSync(next, file); } catch (e) { if (e.code === 'EEXIST') throw e; fs.copyFileSync(next, file, fs.constants.COPYFILE_EXCL); }
    fs.unlinkSync(next);
  } catch (e) { fs.rmSync(next, { force: true }); throw e; }
}
/// lstat of an ordinary file below `base`, or null (missing, a link, a pipe or a folder on the way is a link).
export function plainStat(base, file) { try { if (!realDirs(base, path.dirname(file))) return null; const s = fs.lstatSync(file, { throwIfNoEntry: false }); return s?.isFile() ? s : null; } catch { return null; } }
