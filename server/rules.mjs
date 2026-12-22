// The board's rules for AI sessions: one text every agent is given, and the checks that hold them
// to it. The owner's page is not limited by them. The owner can switch the checks off for every
// board with "rules": "off" in projects.json; a session has no tool that does so.
import { config } from './store.mjs';

export const RULES = [
  'Fill in every new task completely: title, note, acceptance, verify, files, outOfScope, priority, kind and effort, plus systems when the project has them.',
  'The note says what is wrong or wanted, why it matters and what is known so far, so an agent that never saw the chat can do the work (at least 80 characters).',
  'acceptance lists at least two checks someone else can observe. verify is the exact command or check to run. files names every path the task touches, or "none: <why>".',
  'outOfScope says what not to do. No placeholders such as "TBD", "n/a" or "see above". Never invent details: look them up, or ask the owner.',
  'A task the owner added may be short: before you finish it, write the missing acceptance, verify and files into it. The owner\'s own words stay as they are.',
  'Log each milestone while you work: what you did and what you found. A task with no progress in its log cannot be finished.',
  'Finish with evidence: what you ran or checked and the result it gave (at least 60 characters). Never claim a check you did not run.',
  'Hand a task back with a note that says where it stands and what comes next (at least 30 characters).',
  'Ask the owner with at least two options, the one you recommend, and why.',
];
export const rulesText = () => ['Rules for agents (the board refuses work that breaks them):', ...RULES.map((r, i) => `${i + 1}. ${r}`)].join('\n');
export const rulesOn = () => config().rules !== 'off';

const EMPTY = /^(?:tbd|tba|todo|to do|n\/?a|none|unknown|later|fixme|x+|see (?:above|below|chat|title|note)|same as (?:above|title)|[\s.\-?…]*)[\s.!]*$/i;
const long = (v, min) => typeof v === 'string' && !EMPTY.test(v.trim()) && v.trim().length >= min;
const list = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const unique = (v) => new Set(v.map((x) => String(x).trim().toLowerCase())).size === v.length;

// What each field must hold to count as filled in.
const FIELD = {
  title: [(v) => long(v, 10), 'title: what is to be done, at least 10 characters'],
  note: [(v) => long(v, 80), 'note: what, why and what is known so far, at least 80 characters'],
  acceptance: [(v) => Array.isArray(v) && v.length >= 2 && v.every((x) => long(x, 15)) && unique(v), 'acceptance: at least two different checks that prove it is done, each at least 15 characters'],
  verify: [(v) => list(v).length > 0 && list(v).every((x) => long(x, 8)), 'verify: the exact command or check to run'],
  files: [(v) => Array.isArray(v) && v.length > 0 && v.every((x) => long(x, 2)), 'files: every path the task touches ("none: <why>" when it touches none)'],
  outOfScope: [(v) => long(v, 15), 'outOfScope: what not to do here, at least 15 characters'],
  priority: [(v) => Boolean(v), 'priority: urgent, soon, normal or later'],
  kind: [(v) => Boolean(v), 'kind: task, bug or question'],
  effort: [(v) => Boolean(v), 'effort: auto, low, medium or high'],
};
const missing = (doc, names) => names.filter((k) => !FIELD[k][0](doc?.[k])).map((k) => FIELD[k][1]);
function refuse(what, gaps) {
  if (gaps.length) throw new Error(`${what} Fill in:\n- ${gaps.join('\n- ')}`);
}

/// A new row from a session: complete, or refused with everything that is missing at once.
export function checkNewRow(body, systems = []) {
  const names = body?.owner === 'owner' ? ['title', 'note', 'priority', 'kind'] : Object.keys(FIELD);
  const gaps = missing(body, names);
  if (systems.length && !Array.isArray(body?.systems)) gaps.push(`systems: which of ${systems.join(', ')} it is for ([] when all of them share one state)`);
  refuse('The board does not take a half-filled task.', gaps);
}

/// A change may not empty or thin out a field that has to be filled in.
export function checkRowChange(patch) {
  refuse('This change would leave the task half filled in.', missing(patch, Object.keys(FIELD).filter((k) => Object.hasOwn(patch ?? {}, k))));
}

/// What a row still lacks before it can be finished (rows from before the rules, and the owner's own).
export const rowGaps = (row) => missing(row, [...(row.source === 'owner' ? [] : ['note']), 'acceptance', 'verify', 'files']);
export function checkComplete(row, no) {
  refuse(`${no} cannot be finished: the task is not filled in.`, rowGaps(row));
}

// Lines the board writes itself are not work, nor is the note given with a claim.
const ROUTINE = /^(?:claimed|assigned by coordinator|released(?: on [^:]+)?(?:: .*)?|asked: .*|done: .*)$/s;
export function checkProgress(doc, no, system) {
  const reopened = doc.ownerAction?.what === 'reopened' ? Date.parse(doc.ownerAction.at) || 0 : 0;
  const since = Math.max(Date.parse(doc.startedAt) || 0, reopened);
  const worked = list(doc.log).some((l) => l && !ROUTINE.test(String(l.text)) && long(l.text, 15) && !(Date.parse(l.at) < since)
    && !l.start && !(system && l.system && l.system !== system));
  if (!worked) throw new Error(`${no} cannot be finished: its log shows no work. Log what you did and found first (at least 15 characters).`);
}
export function checkEvidence(text) {
  if (!long(text, 60)) throw new Error('Evidence is too thin: say what you ran or checked and the result it gave, for each acceptance check (at least 60 characters).');
}
export function checkHandoff(note) {
  if (!long(note, 30)) throw new Error('Hand the task back with a note: where it stands and what comes next (at least 30 characters).');
}
export function checkQuestion({ options, recommended, why }) {
  const gaps = [];
  if (list(options).length < 2 || !unique(list(options))) gaps.push('options: at least two different answers to choose from');
  if (!list(options).includes(recommended)) gaps.push('recommended: the option you would pick, written exactly as in options');
  if (!long(why, 20)) gaps.push('why: what the owner needs to know to decide, at least 20 characters');
  refuse('The question is not ready for the owner.', gaps);
}
