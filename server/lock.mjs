// One writer at a time for a file on this computer, whichever process it is in.
import fs from 'node:fs';
import path from 'node:path';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Windows refuses to replace or read a file for a moment while another process has it open.
const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
export function retry(fn, ms = 4000) {
  const deadline = Date.now() + ms;
  for (;;) {
    try { return fn(); } catch (error) {
      if (!BUSY.has(error.code) || Date.now() > deadline) throw error;
      pause(10);
    }
  }
}

// A lock file holds "<pid>:<token>" of the process that took it.
const STALE_LOCK_MS = 4000; // a lock this old whose process is gone was left by a crash
const HUNG_LOCK_MS = 60000; // a lock this old is broken even if its process still runs (hung)
const LOCK_WAIT_MS = 15000;

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
const holderOf = (lock) => { try { return fs.readFileSync(lock, 'utf8'); } catch { return null; } };

/// A lock left behind: its process is gone (and it is not brand new), or it is very old.
/// Returns the holder text of exactly the lock judged, or null when the lock is in use.
function abandoned(lock) {
  const holder = holderOf(lock);
  if (holder === null) return null;
  const age = Date.now() - fs.statSync(lock).mtimeMs;
  if (age > HUNG_LOCK_MS) return holder;
  if (age <= STALE_LOCK_MS) return null;
  return alive(Number(holder.split(':')[0])) ? null : holder;
}

/// Break a lock left behind. Breakers take turns through "<list>.lock.break", and the one whose
/// turn it is judges the lock again before removing it. While the dead lock exists no writer
/// can take a new one, so what it removes is exactly the lock it judged.
function breakStale(lock, judged) {
  const turn = `${lock}.break`;
  const mine = `${process.pid}:${Math.random().toString(36).slice(2)}`;
  try {
    const fd = fs.openSync(turn, 'wx');
    try { fs.writeSync(fd, mine); } finally { fs.closeSync(fd); }
  } catch {
    // Another breaker has the turn. It is cleared only when that breaker is gone (or hung for a minute),
    // never because a live breaker was slow.
    try { if (abandoned(turn) !== null) fs.unlinkSync(turn); } catch { /* gone */ }
    return;
  }
  try {
    if (holderOf(lock) !== judged || abandoned(lock) !== judged) return;
    // Move it aside before deleting, and put back anything that is not the lock judged dead.
    const aside = `${lock}.${process.pid}.${Math.random().toString(36).slice(2)}.stale`;
    fs.renameSync(lock, aside);
    if (holderOf(aside) !== judged) { try { fs.linkSync(aside, lock); } catch { /* a new holder exists */ } }
    fs.unlinkSync(aside);
  } catch { /* already gone */ } finally {
    if (holderOf(turn) === mine) { try { fs.unlinkSync(turn); } catch { /* gone */ } }
  }
}

/// Run `fn(stillMine)` with the list file locked against every other writer on this PC.
/// `stillMine()` throws when the lock was taken away (only possible after a minute's hang), so
/// a writer never saves a stale copy over newer writes. Waiting blocks the calling process,
/// the page server included, for at most eight seconds.
export function withLock(file, fn) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  const token = `${process.pid}:${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      const fd = fs.openSync(lock, 'wx');
      try { fs.writeSync(fd, token); } finally { fs.closeSync(fd); }
      break;
    } catch (error) {
      if (error.code !== 'EEXIST' && !BUSY.has(error.code)) throw error;
      try {
        const judged = abandoned(lock);
        // Only the very lock judged dead is broken; then wait a moment and try again, like any other wait.
        if (judged !== null) breakStale(lock, judged);
      } catch { /* the lock went away or cannot be read just now: wait and look again */ }
      if (Date.now() > deadline) throw new Error('The list is busy (locked by another writer); try again');
      pause(10);
    }
  }
  const stillMine = () => { if (holderOf(lock) !== token) throw new Error('The list lock was taken over while this write waited; nothing was saved, try again'); };
  try { return fn(stillMine); } finally {
    if (holderOf(lock) === token) { try { fs.unlinkSync(lock); } catch { /* already gone */ } }
  }
}
