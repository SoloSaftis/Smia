import { validDate } from './planning.mjs';
// What a session may write, field by field, checked against the row as it is stored.
// An allowlist: a field that is not here cannot be written by a session at all. The owner's
// page and the command-line tool (the owner's own tool) are not limited by it.
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (max) => (v) => typeof v === 'string' && v.length <= max;
const texts = (count, max) => (v) => Array.isArray(v) && v.length <= count && v.every(text(max));
const oneOf = (...values) => (v) => values.includes(v);
const exactly = (key, value) => (v) => isObject(v) && Object.keys(v).length === 1 && v[key] === value;
const SUBTASK_KEYS = ['title', 'status', 'note', 'at'];

const ROW = {
  title: [text(300), 'text'],
  note: [text(4000), 'text'],
  section: [(v) => text(80)(v) && v.trim() !== '' && !(v in Object.prototype) && v !== '__proto__', 'a section name'],
  sectionOrder: [Number.isFinite, 'a number'],
  order: [Number.isFinite, 'a number'],
  deadline: [v => v === '' || validDate(v), 'a valid YYYY-MM-DD date or empty text'],
  pace: [oneOf('relaxed', 'normal', 'fast'), 'relaxed, normal or fast'],
  effort: [oneOf('auto', 'low', 'medium', 'high'), 'auto, low, medium or high'],
  priority: [oneOf('urgent', 'soon', 'normal', 'later'), 'urgent, soon, normal or later'],
  kind: [oneOf('task', 'bug', 'question'), 'task, bug or question'],
  owner: [oneOf('claude', 'owner'), 'claude or owner'],
  status: [oneOf('todo', 'in_progress', 'waiting'), 'todo, in_progress or waiting (done goes through todo_finish; dropping a row is the owner\'s call)'],
  acceptance: [texts(30, 500), 'a list of checks (text)'],
  files: [texts(100, 300), 'a list of paths'],
  verify: [(v) => text(1000)(v) || texts(10, 1000)(v), 'a command or check (text, or a list of them)'],
  outOfScope: [text(2000), 'text'],
  blockedBy: [(v) => Array.isArray(v) && v.length <= 30 && v.every((x) => text(200)(x) || Number.isInteger(x)), 'a list of row numbers'],
  subtasks: [(v) => Array.isArray(v) && v.length <= 50 && v.every((s) => isObject(s) && text(300)(s.title)
    && Object.keys(s).every((k) => SUBTASK_KEYS.includes(k)) && (s.status === undefined || oneOf('todo', 'in_progress', 'waiting', 'done', 'dropped')(s.status))
    && (s.note === undefined || text(1000)(s.note)) && (s.at === undefined || text(40)(s.at))), 'a list of {title, status, note, at}'],
  wave: [(v) => text(40)(v) || Number.isInteger(v), 'text or a number'],
  pr: [Number.isInteger, 'a number'],
  prUrl: [(v) => text(500)(v) && /^https:\/\//.test(v), 'an https:// address'],
  ledger: [text(200), 'text'],
  // Fields older project lists already carry, which their sessions keep writing.
  commit: [text(200), 'text'],
  branch: [text(200), 'text'],
  version: [text(100), 'text'],
  // Which of the project's systems the row is for; each keeps its own state.
  systems: [(v) => Array.isArray(v) && v.length <= 8 && v.every(text(30)), 'a list of the project\'s system names, for example ["Linux", "Windows"]'],
  movedFrom: [text(200), 'text'],
  createdApprox: [text(100), 'text'],
  // The owner's input: a session only marks it handled or seen.
  decision: [exactly('handled', true), 'only {"handled": true}; ask with todo_ask'],
  ownerAction: [exactly('seen', true), 'only {"seen": true}'],
  triaged: [(v) => v === true, 'only true'],
  moveSeen: [(v) => v === true, 'only true'],
};
const ONLY_ON_UPDATE = ['decision', 'ownerAction', 'triaged', 'moveSeen'];
const SUMMARY = {
  now: [text(500), 'text'],
  run: [(v) => isObject(v) && Object.keys(v).every((k) => ['active', 'task', 'since'].includes(k)) && (v.active === undefined || typeof v.active === 'boolean')
    && (v.task === undefined || text(300)(v.task)) && (v.since === undefined || text(40)(v.since)), '{active, task, since}'],
};

function shape(rules, patch, what) {
  if (!isObject(patch)) throw new Error('data must be an object of fields, for example {"note": "..."}');
  for (const [key, value] of Object.entries(patch)) {
    const rule = Object.hasOwn(rules, key) ? rules[key] : null;
    if (!rule) throw new Error(`"${key}" is not a field a session writes on ${what}. Fields: ${Object.keys(rules).join(', ')}.`);
    if (!rule[0](value)) throw new Error(`"${key}" must be ${rule[1]}`);
  }
}

/// Throws unless a session may write `patch` on the stored row `doc` (or on a new row when `doc` is null).
export function checkSessionRow(doc, patch) {
  shape(ROW, patch, 'a row');
  if (!doc) {
    const early = ONLY_ON_UPDATE.find((k) => k in patch);
    if (early) throw new Error(`"${early}" is for rows that exist`);
    return;
  }
  // A finished or dropped row is closed: reopening and bringing back are the owner's buttons.
  if ((doc.status === 'done' || doc.status === 'dropped') && Object.keys(patch).some((k) => !ONLY_ON_UPDATE.includes(k))) throw new Error(`This row is ${doc.status}; it stays as it is (only the owner reopens it or brings it back, on the page)`);
  // What the owner set stays the owner's.
  if ((doc.planningBy === 'owner' || doc.source === 'owner') && ['deadline', 'pace', 'effort'].some(k => k in patch)) throw new Error('The owner controls this schedule');
  if ('priority' in patch && doc.priorityBy === 'owner') throw new Error('The owner set this priority; leave it, or ask with todo_ask');
  if (['section', 'sectionOrder', 'order'].some((k) => k in patch) && (doc.movedAt || doc.placedAt)) throw new Error('The owner placed this row; leave its place');
  if (doc.source === 'owner' && ['title', 'note', 'owner', 'kind', 'priority'].some((k) => k in patch)) throw new Error('These are the owner\'s words on a row the owner added; add a log line instead');
}

export function checkSessionSummary(patch) {
  shape(SUMMARY, patch, 'meta/summary');
}
