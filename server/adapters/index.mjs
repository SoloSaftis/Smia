// The outside engines Smia knows, one file each (see contract.md). A file that cannot be used switches off only itself.
import fs from 'node:fs';

/// The jobs a part can have, and the fields each job has.
export const JOBS = {
  opener: { opens: 'function', args: 'function' },
  geometry: { formats: 'object', starter: 'string', guide: 'function', sizes: 'function', units: 'function', build: 'function', read: 'function', export: 'function' },
  game: { edit: 'function', export: 'function' },
  runner: { folder: 'object', newest: 'function', probe: 'function', devices: 'function' },
  host: { list: 'function', read: 'function', owns: 'function', launch: 'function' },
};

/// What is wrong with a part, or ''.
export function wrong(id, part) {
  if (!part || typeof part !== 'object') return 'it has no part';
  if (part.id !== id) return 'its id is not its file name';
  if (typeof part.name !== 'string' || !part.name.trim()) return 'it has no name';
  const jobs = Object.keys(part).filter((k) => k !== 'id' && k !== 'name'); if (!jobs.length) return 'it has no job';
  for (const job of jobs) {
    if (!Object.hasOwn(JOBS, job)) return `"${job}" is not a job`;
    const has = part[job] ?? {}, want = JOBS[job];
    for (const f of Object.keys(want)) if (typeof has[f] !== want[f] || has[f] === null) return `${job}.${f} is missing`;
    for (const f of Object.keys(has)) if (!Object.hasOwn(want, f)) return `${job}.${f} is not known`;
  }
  return '';
}

export async function load(dir = new URL('./', import.meta.url)) {
  const parts = new Map(), broken = new Map();
  for (const file of fs.readdirSync(dir).filter((f) => /^[a-z][a-z0-9-]*\.mjs$/.test(f) && f !== 'index.mjs').sort()) {
    const id = file.slice(0, -4);
    try { const { part } = await import(new URL(file, dir)), why = wrong(id, part); if (why) throw new Error(why); parts.set(id, Object.freeze(part)); }
    catch (e) { broken.set(id, String(e.message).split('\n')[0].slice(0, 200)); }
  }
  /// One job of one engine, or an error that says why it is off.
  const job = (id, name) => { const p = parts.get(id); if (!p?.[name]) throw new Error(`Smia cannot work with ${p?.name ?? id} now${broken.has(id) ? `: ${broken.get(id)}` : ''}`); return p[name]; };
  return { parts, broken, job, having: (name) => [...parts.values()].filter((p) => p[name]) };
}
export const { parts, broken, job, having } = await load();
for (const [id, why] of broken) console.error(`engine ${id} is off: ${why}`);
