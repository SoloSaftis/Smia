// How much each AI is given, chosen by the owner: one small file for each project and one for the coordinator,
// in Smia's own folder (never in a project). A missing or damaged file is the defaults. Restore points keep what
// a reset changed, for 30 days.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { listHash } from './handed.mjs';
import { smiaFolder, writeJson } from './settings.mjs';
import { readPlain, realDirs } from './safe-file.mjs';

/// name: [default, least, most], in characters.
export const SIZES = { agent: [12000, 2000, 100000], chatLocal: [9000, 2000, 30000], chatApi: [200000, 10000, 400000] };
export const SWITCHES = { personal: true, engine: true, wiki: true };
/// The coordinator's own: how much of the owner's notes it gets (the default for every project) and of its wiki.
export const COORDINATOR = { notes: [2500, 500, 12000], wiki: [1100, 0, 4000] };
export const DAYS = 30;
const MAX_HIDDEN = 2000;
const whole = ([, least, most]) => (v) => Number.isInteger(v) && v >= least && v <= most;
const readJson = (file) => { try { const v = JSON.parse(fs.readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; } };

const projectFile = (list) => path.join(smiaFolder(), 'context-settings', `${listHash(list)}.json`);
const coordinatorFile = () => path.join(smiaFolder(), 'coordinator.json');

export function coordinatorSettings() {
  const raw = readJson(coordinatorFile()), out = {};
  for (const [k, spec] of Object.entries(COORDINATOR)) out[k] = whole(spec)(raw[k]) ? raw[k] : spec[0];
  out.hidden = Array.isArray(raw.hidden) ? raw.hidden.filter((x) => typeof x === 'string' && x.length < 200).slice(0, MAX_HIDDEN) : [];
  return out;
}
export function changeCoordinatorSettings(change) {
  const next = coordinatorSettings();
  for (const [k, v] of Object.entries(change ?? {})) {
    if (k === 'hidden') { if (!Array.isArray(v) || v.length > MAX_HIDDEN || v.some((x) => typeof x !== 'string' || x.length >= 200)) throw new Error('That is not a list of pages'); next.hidden = [...new Set(v)]; continue; }
    if (!Object.hasOwn(COORDINATOR, k)) throw new Error(`There is no setting ${k}`);
    const [, least, most] = COORDINATOR[k]; if (!whole(COORDINATOR[k])(v)) throw new Error(`A whole number from ${least.toLocaleString('en')} to ${most.toLocaleString('en')}`);
    next[k] = v;
  }
  writeJson(coordinatorFile(), next); return next;
}
export const coordinatorRaw = () => readJson(coordinatorFile());
export function putCoordinatorRaw(raw) { if (raw && Object.keys(raw).length) writeJson(coordinatorFile(), raw); else fs.rmSync(coordinatorFile(), { force: true }); }

/// The project's settings, each with its default filled in. `coordinator` follows the coordinator's own unless set here.
export function projectSettings(list) {
  const raw = readJson(projectFile(list)), out = {};
  for (const [k, spec] of Object.entries(SIZES)) out[k] = whole(spec)(raw[k]) ? raw[k] : spec[0];
  out.coordinator = whole(COORDINATOR.notes)(raw.coordinator) ? raw.coordinator : coordinatorSettings().notes;
  for (const [k, d] of Object.entries(SWITCHES)) out[k] = typeof raw[k] === 'boolean' ? raw[k] : d;
  return out;
}
export const projectRaw = (list) => readJson(projectFile(list));
export function putProjectRaw(list, raw) { if (raw && Object.keys(raw).length) writeJson(projectFile(list), raw); else fs.rmSync(projectFile(list), { force: true }); }
/// One change by the owner. null puts a setting back to its default.
export function changeProjectSettings(list, change) {
  const raw = projectRaw(list);
  for (const [k, v] of Object.entries(change ?? {})) {
    const spec = k === 'coordinator' ? COORDINATOR.notes : SIZES[k];
    if (!Object.hasOwn(SIZES, k) && !Object.hasOwn(SWITCHES, k) && k !== 'coordinator') throw new Error(`There is no setting ${k}`);
    if (v === null) { delete raw[k]; continue; }
    if (spec) { if (!whole(spec)(v)) throw new Error(`A whole number from ${spec[1].toLocaleString('en')} to ${spec[2].toLocaleString('en')}`); }
    else if (typeof v !== 'boolean') throw new Error(`${k} is on or off`);
    raw[k] = v;
  }
  putProjectRaw(list, raw); return projectSettings(list);
}

// ---- Restore points: one JSON file each, the newest first, kept 30 days. Neither their folders nor the files
// may be links, pipes or files with a second name: they could hand in anything as what a reset changed.
const pointsOf = (place) => path.join(smiaFolder(), 'restore', place);
export const projectPlace = (list) => listHash(list);
const NAME = /^(\d{13})-[a-f0-9]{8}\.json$/, PLACE = /^(coordinator|[a-f0-9]{24})$/;
/// The folder of one place's restore points when every folder below Smia's own is a real one; else null.
/// `make`: missing folders are made, each only after the one around it was checked.
const pointsHere = (place, make = false) => { if (!PLACE.test(String(place))) return null; try { return realDirs(smiaFolder(), pointsOf(place), { make }) ? pointsOf(place) : null; } catch { return null; } };
function readPoint(dir, id) {
  let t; try { t = readPlain(smiaFolder(), path.join(dir, id), { single: true, max: 50e6 + 1 }); } catch { t = null; }
  if (t === null || Buffer.byteLength(t) > 50e6) throw new Error('That restore point is gone'); return JSON.parse(t);
}
export function keepPoint(place, what) {
  if (!PLACE.test(String(place))) throw new Error('No such place');
  const dir = pointsHere(place, true); if (!dir) throw new Error('The folder for restore points is a link to another place, so nothing was changed');
  for (const n of fs.readdirSync(dir)) { const m = NAME.exec(n); if (m && Date.now() - Number(m[1]) > DAYS * 864e5) fs.rmSync(path.join(dir, n), { force: true }); }
  const id = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`, file = path.join(dir, id), temp = path.join(dir, `.${crypto.randomBytes(6).toString('hex')}.tmp`);
  try { fs.writeFileSync(temp, JSON.stringify({ ...what, at: new Date().toISOString() }), { mode: 0o600, flag: 'wx' }); fs.renameSync(temp, file); } catch (e) { fs.rmSync(temp, { force: true }); throw e; } return id;
}
export function points(place) {
  const dir = pointsHere(place); let names = []; try { names = dir ? fs.readdirSync(dir) : []; } catch { return []; }
  return names.filter((n) => { const m = NAME.exec(n); return m && Date.now() - Number(m[1]) <= DAYS * 864e5; }).sort().reverse().slice(0, 30)
    .flatMap((id) => { try { const p = readPoint(dir, id); return [{ id, at: p.at, what: p.what ?? '' }]; } catch { return []; } });
}
export function point(place, id) {
  if (!NAME.test(String(id ?? '')) || !points(place).some((p) => p.id === id)) throw new Error('That restore point is gone');
  const dir = pointsHere(place); if (!dir) throw new Error('That restore point is gone'); return readPoint(dir, id);
}
