// Tries: every time an agent takes a task and lets go of it again. Counting them tells work done
// right from work that gave nothing, and gives the number that matters: minutes per right answer.
import { settings } from './settings.mjs';
import { effortFor } from './planning.mjs';
import { SYSTEM_KEYS, projectRow, systemsOf } from './systems.mjs';

const KEEP = 20;
// Tries without a right answer before the owner is asked: a setting, and twice that when each try at
// least left a useful note.
export const OUTCOMES = ['right', 'wrong', 'unproven', 'partial', 'none', 'asked', 'fault'];
export const OUTCOME_TEXT = { right: 'right', wrong: 'wrong', unproven: 'not proven', partial: 'got part of the way', none: 'no answer', asked: 'asked you', fault: 'the agent program failed' };
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const time = (v) => Date.parse(v) || 0;

/// The holder of `doc` lets go of it now: write down how the try ended. Call it before the claim is cleared.
export function endAttempt(doc, at, outcome, why = '') {
  const claim = doc.claim;
  if (!claim?.by || !claim.at) return;
  doc.attempts = [...list(doc.attempts), { by: String(claim.by), from: claim.at, to: at, effort: claim.effort ?? effortFor(doc), outcome, why: String(why).slice(0, 900) }].slice(-KEEP);
}

/// Did the holder log anything of its own since it took the task? (A claim note is a plan, not work.)
export function workedSince(doc, by) {
  return list(doc.log).some((l) => !l.start && l.by === by && time(l.at) >= time(doc.claim?.at) && !/^(?:claimed|assigned|released|asked)/.test(String(l.text)) && String(l.text).trim().length >= 15);
}

/// The owner reopened this work, so its last try was not right after all. `doc`: the state it was reopened on.
export function reopenAttempt(doc) {
  const last = list(doc.attempts).findLast((a) => a.outcome === 'right');
  if (last) { last.outcome = 'wrong'; last.why = 'the owner reopened it'; }
}

/// A row's tries, corrected by what became known later: work the evidence check doubts is not proven. `row` as one system sees it.
export function outcomesOf(row) {
  const tries = list(row.attempts).map((a) => ({ ...a }));
  const last = tries.findLast((a) => a.outcome === 'right');
  const slot = row.system ?? 'all';
  const check = row.evidenceCheck?.[slot];
  if (last?.outcome === 'right' && last === tries.at(-1) && check?.ok === false && time(check.at) >= time(last.to)) {
    last.outcome = list(check.weak).some((w) => /failed/.test(w.why)) ? 'wrong' : 'unproven';
  }
  const back = row.handbackCheck?.[slot];
  const end = tries.at(-1);
  if (end?.outcome === 'partial' && back?.to === end.to && back.result === 'nothing') end.outcome = 'none';
  return tries;
}

// What the owner did or said last starts the count again: the task is not the same as before.
const ownerSince = (row) => Math.max(row.ownerAction?.what === 'reopened' ? 0 : time(row.ownerAction?.at), time(row.decision?.answeredAt),
  ...list(row.comments).filter((c) => c.by === 'owner' && !/^Reopened:/.test(c.text ?? '')).map((c) => time(c.at)));

const STEP = { low: 'medium', medium: 'high', high: 'high' };
const minutes = (a) => Math.max(0, (time(a.to) - time(a.from)) / 60000);

/// What the next try should do differently, or null when there was no failed try.
/// `stop` means: do not try again before the owner has said something.
export function nextTry(row) {
  const since = ownerSince(row), tries = outcomesOf(row).filter((a) => time(a.to) > since && !['asked', 'fault'].includes(a.outcome)); // a failing agent program says nothing about the task
  const failed = tries.filter((a) => ['wrong', 'unproven', 'none'].includes(a.outcome)), last = tries.at(-1);
  const stop = failed.length >= settings().tries || tries.length >= 2 * settings().tries;
  if (!last) return null;
  const why = last.why ? ` (${last.why})` : '';
  const advice = last.outcome === 'partial' ? `An earlier agent got part of the way${why}. Go on from there; do not start over.`
    : last.outcome === 'none' ? `The last try gave no usable answer after ${Math.max(1, Math.round(minutes(last)))} min${why}. Do not repeat it: take the smallest step that gives a result, or another way in, and hand it in as soon as the checks pass.`
    : `The last try was ${last.outcome === 'wrong' ? 'wrong' : 'not proven'}${why}. Fix exactly that, run the checks again and show their results.`;
  return { n: tries.length + 1, stop, effort: failed.length ? STEP[effortFor(row)] : effortFor(row), advice };
}

/// The agent program itself failed on this task several times in a row: leave it for half an hour, so
/// one bad task or a lost sign-in does not keep every worker busy with nothing.
export function resting(row, at = Date.now()) {
  const last = list(row.attempts).slice(-3);
  return last.length === 3 && last.every((a) => a.outcome === 'fault') && at - time(last[2].to) < 30 * 60000;
}

/// Every try on these stored rows, one state per system.
const allTries = (rows) => rows.flatMap((row) => (systemsOf(row).length ? systemsOf(row).map((s) => projectRow(row, s)) : [row]).flatMap(outcomesOf));

/// Totals: tries by outcome, minutes, minutes that led to nothing, and minutes per right answer.
export function statsOf(rows) {
  const tries = allTries(rows).filter((a) => a.outcome !== 'fault');
  const count = Object.fromEntries(OUTCOMES.map((o) => [o, tries.filter((a) => a.outcome === o).length]));
  const total = tries.reduce((s, a) => s + minutes(a), 0);
  const lost = tries.filter((a) => a.outcome === 'none' || a.outcome === 'wrong').reduce((s, a) => s + minutes(a), 0);
  return { tries: tries.length, ...count, minutes: total, lost, perRight: count.right ? total / count.right : null };
}
export function statsLine(rows) {
  const s = statsOf(rows);
  if (!s.tries) return '';
  return `TRIES: ${s.right} right, ${s.wrong} wrong, ${s.unproven} not proven, ${s.none} no answer${s.perRight === null ? '' : `; ${s.perRight.toFixed(1)} min per right answer`}${s.lost >= 1 ? `; ${Math.round(s.lost)} min led to nothing` : ''}`;
}
if (!SYSTEM_KEYS.includes('attempts')) throw new Error('attempts must be kept per system');
