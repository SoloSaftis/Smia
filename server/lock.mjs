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

// A lock file holds "<pid>:<token>" of the process that took it. On Linux the token begins with "s<start>-", when that
// process started, so another program that later got the same number is never taken for the holder.
const STALE_LOCK_MS = 4000; // a lock this old whose process is gone was left by a crash
const HUNG_LOCK_MS = 60000; // where it cannot be known who the live process is, a lock this old is broken all the same
const LOCK_WAIT_MS = 15000;

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
/// When a process started, in the system's own count; '' where that cannot be read.
function born(pid) {
  if (process.platform !== 'linux') return '';
  try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[19] ?? ''; } catch { return ''; }
}
const BORN = born(process.pid), tokenOf = () => `${process.pid}:${BORN ? `s${BORN}-` : ''}${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const holderOf = (lock) => { try { return fs.readFileSync(lock, 'utf8'); } catch { return null; } };

/// A lock left behind: its process is gone (and it is not brand new). A process that still runs keeps its lock however
/// long it takes (it may be paused in the middle of a save); only where that process cannot be known does age decide.
/// Returns the holder text of exactly the lock judged, or null when the lock is in use.
function abandoned(lock) {
  const holder = holderOf(lock);
  if (holder === null) return null;
  const age = Date.now() - fs.statSync(lock).mtimeMs;
  if (age <= STALE_LOCK_MS) return null;
  const lives = living(holder);
  return lives === false || (lives === null && age > HUNG_LOCK_MS) ? holder : null;
}
/// Whether the process that wrote this still runs; null when a process has its number but it cannot be told whether it is the same.
function living(holder) {
  const [id, token = ''] = holder.split(':'), pid = Number(id);
  if (!alive(pid)) return false;
  const then = /^s(\d+)-/.exec(token)?.[1], start = then && born(pid);
  return start ? start === then : null;
}

/// A place only one Smia on this computer uses at a time, for as long as its work takes (hours for a download): gives
/// what frees it, or null while another one that still runs has it. What a crash left behind is taken over.
const HELD = new Set();
export function hold(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return withLock(file, () => {
    const holder = holderOf(file); if (holder && (HELD.has(holder) || (living(holder) !== false && Number(holder.split(':')[0]) !== process.pid))) return null;
    const token = tokenOf(); fs.writeFileSync(file, token, { mode: 0o600 }); HELD.add(token);
    return () => { HELD.delete(token); if (holderOf(file) === token) fs.rmSync(file, { force: true }); };
  });
}

/// Break a lock left behind. Breakers take turns through "<list>.lock.break", and the one whose
/// turn it is judges the lock again before removing it. While the dead lock exists no writer
/// can take a new one, so what it removes is exactly the lock it judged.
function breakStale(lock, judged) {
  const turn = `${lock}.break`;
  const mine = tokenOf();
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
/// `stillMine()` throws when the lock was taken away, so a writer never saves a stale copy over newer
/// writes. Waiting blocks the calling process, the page server included, for at most `wait`.
export function withLock(file, fn, { wait = LOCK_WAIT_MS } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  const token = tokenOf();
  const deadline = Date.now() + wait;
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
