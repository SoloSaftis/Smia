// What Smia gave an AI, with a notice when the end did not fit in the log.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { smiaFolder } from './settings.mjs';
import { giveOne } from './helper-files.mjs';

const KEEP = 15, MOST = 60000;
/// One project's own name in Smia's folder: the same for the same list file.
export const listHash = (list) => crypto.createHash('sha256').update(path.resolve(list)).digest('hex').slice(0, 24);
const fileOf = (list) => path.join(smiaFolder(), 'given', `${listHash(list)}.json`);
export function given(list) { try { const l = JSON.parse(fs.readFileSync(fileOf(list), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }
function logged(text) {
  if (text.length <= MOST) return text;
  const end = /[\uD800-\uDBFF]/.test(text[MOST - 1]) ? MOST - 1 : MOST;
  return `${text.slice(0, end)}\n\n[Handover cut: ${text.length - end} characters left out]`;
}
/// Never a reason to stop: when it cannot be written, the work goes on without.
export function gave(list, { to, about, text, notes = [], left = [] }) {
  if (process.env.NODE_TEST_CONTEXT && !process.env.TODO_SMIA) return; // tests leave the owner's folder alone
  try {
    putGiven(list, [{ at: new Date().toISOString(), to: String(to).slice(0, 80), about: String(about).slice(0, 160), notes, left, text: logged(String(text)) }, ...given(list)]);
  } catch { /* the page then shows one less */ }
}
export function forgetGiven(list) { fs.rmSync(fileOf(list), { force: true }); }
/// Back as it was, from a restore point.
export function putGiven(list, entries) {
  if (!Array.isArray(entries) || !entries.length) return forgetGiven(list);
  giveOne(smiaFolder(), `given/${listHash(list)}.json`, JSON.stringify(entries.slice(0, KEEP)));
}
