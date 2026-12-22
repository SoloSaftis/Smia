// Systems: one board, with a sub-board per operating system (or any other target a project names).
//
// A project lists its systems in meta/summary.systems, for example ["Linux", "Windows"]. A row
// that is for one or more of them carries `systems: { Linux: {...}, Windows: {...} }`: the
// description, notes, steps and question stay shared, while each system keeps its own state
// (status, claim, evidence and the other fields in SYSTEM_KEYS). The row's own `status` is then the
// overview state, worked out from the systems' states. A row without `systems` is for every
// system and has one shared state, as before.
//
// A sub-board is a projection: the row as that system sees it, with the system's state in the
// usual fields. Code that works on rows (ready, claim, finish, the page) runs unchanged on it.
// Writes for one system go through `lens` (in this process) or `$system` (in a write body).
import os from 'node:os';

export const SYSTEM_KEYS = ['status', 'claim', 'startedAt', 'doneAt', 'doneBy', 'evidence', 'prUrl', 'pr', 'stopped', 'statusBefore', 'startRequested', 'attempts'];
const STATES = new Set(['todo', 'in_progress', 'waiting', 'done', 'dropped']);
const NAME = /^[A-Za-z0-9][A-Za-z0-9 +_-]{0,29}$/; // no ".": names are used in dotted paths
export const MAX_SYSTEMS = 8;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);

export const validSystemName = (name) => typeof name === 'string' && NAME.test(name) && !FORBIDDEN.has(name) && name.toLowerCase() !== 'all';

/// The systems a row is for, in the order they were given; [] for a row that is for every system.
export const systemsOf = (row) => (isObject(row?.systems) ? Object.keys(row.systems).filter(validSystemName) : []);

/// The systems the project lists (meta/summary.systems).
export function projectSystems(data) {
  const list = data?.docs?.['meta/summary']?.systems;
  return Array.isArray(list) ? list.filter(validSystemName) : [];
}

/// Check a project's list of systems before it is stored.
export function checkProjectSystems(list) {
  if (!Array.isArray(list) || list.length > MAX_SYSTEMS || !list.every(validSystemName)
    || new Set(list.map((s) => s.toLowerCase())).size !== list.length) {
    throw new Error(`Systems are a list of up to ${MAX_SYSTEMS} different short names, for example ["Linux", "Windows"]`);
  }
}

/// The overview state of a row from its systems' states: done only when every system is finished.
export function overallStatus(systems) {
  const states = Object.values(systems).map((s) => (isObject(s) && STATES.has(s.status) ? s.status : 'todo'));
  if (!states.length) return 'todo';
  if (states.every((s) => s === 'done' || s === 'dropped')) return states.includes('done') ? 'done' : 'dropped';
  if (states.includes('in_progress')) return 'in_progress';
  if (states.includes('waiting')) return 'waiting';
  return 'todo';
}

/// After any change: the row's own status follows its systems, and per-system fields live only
/// inside them. Rows without systems are left as they are.
export function syncSystems(doc) {
  if (!isObject(doc?.systems)) return doc;
  for (const name of Object.keys(doc.systems)) {
    if (!validSystemName(name) || !isObject(doc.systems[name])) delete doc.systems[name];
    else if (!STATES.has(doc.systems[name].status)) doc.systems[name].status = 'todo';
  }
  if (!Object.keys(doc.systems).length) { delete doc.systems; return doc; }
  const before = doc.status;
  doc.status = overallStatus(doc.systems);
  doc.claim = null;
  if (doc.status === 'done' && before !== 'done') {
    const stamps = Object.values(doc.systems).map((s) => s.doneAt).filter(Boolean).sort();
    doc.doneAt = stamps.at(-1) ?? doc.doneAt;
  } else if (doc.status !== 'done') delete doc.doneAt;
  return doc;
}

/// `systems` as written by a session or the page: a list of names, or an object. A list keeps the
/// state of systems the row already had and starts new ones as "todo"; a system left out is removed.
export function normalizeSystems(value, current, allowed) {
  if (value === null) return null;
  const names = Array.isArray(value) ? value : isObject(value) ? Object.keys(value) : null;
  if (!names || names.length > MAX_SYSTEMS || !names.every(validSystemName)) {
    throw new Error('systems is a list of system names, for example ["Linux", "Windows"]');
  }
  if (allowed.length) {
    const unknown = names.filter((n) => !allowed.includes(n));
    if (unknown.length) throw new Error(`This project's systems are ${allowed.join(', ')}; not ${unknown.join(', ')}`);
  }
  const out = {};
  for (const name of names) {
    const given = isObject(value) && isObject(value[name]) ? value[name] : {};
    const kept = isObject(current?.[name]) ? current[name] : {};
    out[name] = { ...kept, ...given };
    if (!STATES.has(out[name].status)) out[name].status = 'todo';
  }
  return out;
}

/// The row as one system sees it (its sub-board). Rows for other systems keep their overview
/// state; rows for every system are unchanged.
export function projectRow(row, system) {
  if (!system) return row;
  const systems = systemsOf(row);
  if (!systems.length) return { ...row, allSystems: true };
  if (!systems.includes(system)) return { ...row, otherSystems: true };
  const own = row.systems[system];
  const out = { ...row, system, overallStatus: row.status };
  for (const key of SYSTEM_KEYS) {
    if (Object.hasOwn(own, key)) out[key] = own[key];
    else delete out[key];
  }
  out.status = STATES.has(own.status) ? own.status : 'todo';
  out.claim = own.claim ?? null;
  return out;
}

/// Is this row on a system's sub-board? Rows for every system are on all of them.
export const onSystem = (row, system) => !system || !systemsOf(row).length || systemsOf(row).includes(system);

/// The stored row seen through one system: reading and writing a per-system field uses that
/// system's state, everything else the shared row.
export function lens(doc, system) {
  if (!system || !isObject(doc?.systems) || !isObject(doc.systems[system])) return doc;
  const own = doc.systems[system];
  const mine = (key) => typeof key === 'string' && SYSTEM_KEYS.includes(key);
  return new Proxy(doc, {
    get: (target, key) => (mine(key) ? (key === 'claim' ? own.claim ?? null : own[key]) : target[key]),
    set: (target, key, value) => { if (mine(key)) own[key] = value; else target[key] = value; return true; },
    deleteProperty: (target, key) => { if (mine(key)) delete own[key]; else delete target[key]; return true; },
    has: (target, key) => (mine(key) ? key in own || key === 'claim' : key in target),
    ownKeys: (target) => [...new Set([...Reflect.ownKeys(target).filter((k) => !mine(k)), ...Reflect.ownKeys(own).filter(mine), 'claim'])],
    getOwnPropertyDescriptor: (target, key) => {
      if (mine(key)) return (key in own || key === 'claim') ? { value: key === 'claim' ? own.claim ?? null : own[key], writable: true, enumerable: true, configurable: true } : undefined;
      return Reflect.getOwnPropertyDescriptor(target, key);
    },
  });
}

/// A write body for one system (`$system`): per-system fields go into that system's state, and
/// the expected values ($expect) are checked against it too.
export function forSystem(body, doc, system) {
  if (!system) return body;
  if (!validSystemName(system)) throw new Error('Bad system name');
  if (!isObject(doc?.systems) || !isObject(doc.systems[system])) throw new Error(`This row is not for ${system}`);
  const out = {};
  const own = {};
  for (const [key, value] of Object.entries(body)) {
    if (SYSTEM_KEYS.includes(key)) own[key] = value;
    else out[key] = value;
  }
  if (Object.keys(own).length) out.systems = { ...(isObject(out.systems) ? out.systems : {}), [system]: own };
  return out;
}

/// Expected values for one system: "status" and "claim.*" read that system's state.
export function expectFor(expect, system) {
  if (!system || !isObject(expect)) return expect;
  const out = {};
  for (const [key, want] of Object.entries(expect)) {
    const head = key.split('.')[0];
    out[SYSTEM_KEYS.includes(head) ? `systems.${system}.${key}` : key] = want;
  }
  return out;
}

const PLATFORM = { linux: 'Linux', win32: 'Windows', darwin: 'macOS', freebsd: 'FreeBSD' };

/// The system a session on this computer works on: TODO_SYSTEM, else the operating system's name,
/// when the project lists it (case is ignored). Null when the project has no systems or no match.
export function hostSystem(allowed, env = process.env, platform = os.platform()) {
  if (!allowed.length) return null;
  const pick = (name) => allowed.find((s) => s.toLowerCase() === String(name ?? '').toLowerCase()) ?? null;
  return pick(env.TODO_SYSTEM) ?? pick(PLATFORM[platform]);
}

/// The system a session acts on for one row: the one it names, the row's only system, or its
/// computer's system when the row is for it. Null for a row that is for every system.
export function systemFor(row, wanted, host = null) {
  const systems = systemsOf(row);
  if (!systems.length) return null;
  const find = (name) => systems.find((s) => s.toLowerCase() === String(name ?? '').toLowerCase());
  if (wanted) {
    const hit = find(wanted);
    if (!hit) throw new Error(`This row is for ${systems.join(', ')}, not ${wanted}`);
    return hit;
  }
  if (find(host)) return find(host);
  // A session on another system's computer names the system on purpose (--system or system).
  if (systems.length === 1 && !host) return systems[0];
  throw new Error(`This row is for ${systems.join(', ')}${host ? `, and this computer is ${host}` : ''}: name the system (--system or system)`);
}
