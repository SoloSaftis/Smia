import { effortFor, today, validDate } from './planning.mjs';
import { OUTCOME_TEXT, endAttempt, nextTry, outcomesOf, resting, statsLine, workedSince } from './attempts.mjs';
import { hintLine } from './handbook.mjs';
import { NEEDS } from './knowledge.mjs';
// What the command-line tool and the MCP server both do with a list. One place, so they
// cannot drift apart.
//
// The agent workflow these functions carry (see README, "How sessions work a list"):
//   next  -> the best row that is ready now (not blocked, not claimed, not waiting on the owner)
//   claim -> a lease, so two sessions never work the same row; renewed by every change
//   log   -> short notes on the row, so a later session can pick the work up
//   ask   -> a question with a recommended answer; the session goes on with other work
//   finish-> done only with evidence of how it was checked, never with open steps or questions
import { checkSessionRow, checkSessionSummary } from './fields.mjs';
import { HERE, config, findList, load, nextNumber, now, transact, write, writeInto } from './store.mjs';
import { chartLines } from './charts.mjs';
import { checkComplete, checkEvidence, checkHandoff, checkNewRow, checkProgress, checkQuestion, checkRowChange, rowGaps, rulesOn } from './rules.mjs';
import { SYSTEM_KEYS, hostSystem, lens, onSystem, projectRow, projectSystems, syncSystems, systemFor, systemsOf } from './systems.mjs';

export const pad = (n) => String(Number(n) || 0).padStart(3, '0');
/// A row's number as the owner sees it: its label ("003b") when it has one.
export const numberOf = (row) => (row.label ? String(row.label) : pad(row.no));
const ACTION = { dropped: 'DROPPED', 'brought-back': 'BACK', reopened: 'REOPENED', 'done-by-owner': 'OWNER DID', released: 'FREED' };
export const docPath = (id) => (String(id).includes('/') ? String(id) : `tasks/${id}`);
const PRIORITY_RANK = { urgent: 0, soon: 1, normal: 2, later: 3 };
export const LEASE_MINUTES = 30;
const LOG_KEEP = 40;
const MIN_EVIDENCE = 15;
/// Text a session sends is kept within these sizes, so no session can make a list too big to load.
const cap = (value, max, what) => { const t = String(value ?? ''); if (t.length > max) throw new Error(`${what} is too long (at most ${max} characters)`); return t; };

export const isClosed = (row) => row.status === 'done' || row.status === 'dropped';
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/// Steps and notes as stored, skipping anything malformed so one bad entry cannot break a list.
const subsOf = (row) => (Array.isArray(row.subtasks) ? row.subtasks : []).filter(isObject);
const notesOf = (row) => (Array.isArray(row.comments) ? row.comments : []).filter(isObject);
const ownersJob = (row) => row.owner === 'owner' || row.owner === 'you';
const openQuestion = (row) => Boolean(row.decision?.question && !row.decision.answer);
/// A row that waited only for the owner's answer to a blocking question, which has now come.
const answeredBlock = (row) => Boolean(row.status === 'waiting' && row.decision?.blocking && row.decision.answer);
/// The claim on a row while its lease runs, else null.
export function liveClaim(row, at = Date.now()) {
  const c = row.claim;
  return c?.by && Date.parse(c.until) > at ? c : null;
}
const clock = (iso) => String(iso ?? '').slice(11, 16);

/// Who is acting: a name (the command-line tool) or { name, session } (an MCP server process,
/// one per Claude session). The name is only a label; a claim made with a session id belongs
/// to that session, whatever it calls itself and whoever else uses the same name.
export const nameOf = (by) => (by && typeof by === 'object' ? by.name : by) ?? null;
const sessionOf = (by) => (by && typeof by === 'object' ? by.session ?? null : null);
/// The system a session names for itself (an object's `system`), else null.
export const systemOf = (by) => (by && typeof by === 'object' && by.system ? String(by.system) : null);
/// The sub-board a session works on: the system it names, else its computer's system when the
/// project lists it, else none (the whole board).
export function sessionSystem(data, by) {
  const allowed = projectSystems(data);
  if (!allowed.length) return null;
  const named = systemOf(by);
  if (named && named.toLowerCase() === 'all') return null; // the overview
  if (named) {
    const hit = allowed.find((s) => s.toLowerCase() === named.toLowerCase());
    if (!hit) throw new Error(`This project's systems are ${allowed.join(', ')}; not ${named}`);
    return hit;
  }
  return hostSystem(allowed);
}
export function holds(claim, by) {
  if (!claim || !by) return false;
  if (claim.session || sessionOf(by)) return Boolean(claim.session) && claim.session === sessionOf(by);
  return claim.by === nameOf(by); // two command-line callers: only the name can tell them apart
}
const ROW_ID = /^[A-Za-z0-9_.~:@+-]{1,200}$/;
// Ids that look like row numbers ("002", "12", "003b") would let one row pass for another.
const LOOKS_LIKE_NUMBER = /^\d+[a-z]?$/i;

/// The lists for a folder: those whose pattern matches it, or all when none does.
export function projectsFor(cwd = '') {
  const { port, projects } = config();
  const own = projects.filter((p) => p.match && new RegExp(p.match, 'i').test(cwd));
  return (own.length ? own : projects).map((p) => ({
    key: p.key, label: p.label, isLocal: Boolean(p.file),
    href: p.file ? `http://127.0.0.1:${port}/${p.key}` : p.url,
  }));
}

// Apply the release schedule to read copies only. Clearing a plan restores
// every original task deadline, including a deadline set by the owner.
export function rowList(data, system = null) {
  const stages = new Map();
  const steps = data.docs['meta/summary']?.release?.steps;
  if (Array.isArray(steps)) for (const step of steps) {
    if (!validDate(step?.date) || typeof step.name !== 'string' || !Array.isArray(step.tasks)) continue;
    for (const id of step.tasks) stages.set(id, step);
  }
  return Object.entries(data.docs).filter(([p]) => p.startsWith('tasks/'))
    .map(([p, doc]) => {
      const row = { ...doc, id: p.slice(6) };
      delete row.releaseStage;
      const stage = stages.get(row.id);
      if (stage && !isClosed(row)) {
        row.releaseStage = stage.name;
        if (!validDate(row.deadline) || stage.date < row.deadline) row.deadline = stage.date;
      }
      return projectRow(row, system);
    })
    .sort((a, b) => (a.sectionOrder ?? 0) - (b.sectionOrder ?? 0) || (a.order ?? 0) - (b.order ?? 0));
}

/// The rows of a list. With `system` (a name, or a session whose sub-board to use) each row is
/// seen as that system sees it.
export function rowsOf(key, system = null) {
  const { file } = findList(key);
  const data = load(file);
  const name = system && typeof system === 'object' ? sessionSystem(data, system) : (String(system).toLowerCase() === 'all' ? null : system);
  return { file, data, rows: rowList(data, name || null), system: name || null };
}

/// Find a row by id, number ("012", 12) or label ("003b").
/// Numbers and labels come first: they are what the owner and the page use.
function lookup(rows, ref) {
  const r = String(ref ?? '').trim();
  return rows.find((row) => numberOf(row) === r || (/^\d+$/.test(r) && !row.label && Number(row.no) === Number(r)))
    ?? rows.find((row) => row.id === r) ?? null;
}

/// A label may not copy the number or label of another row.
function checkLabel(rows, id, label) {
  if (label == null) return;
  if (typeof label !== 'string' || !/^\d{3,}[a-z]$/.test(label)) throw new Error('A label looks like a row number with a letter, for example "003b"');
  const sameId = rows.find((r) => r.id !== id && r.id === label);
  if (sameId) throw new Error(`The label "${label}" is already the id of row ${numberOf(sameId)}`);
  const clash = rows.find((r) => r.id !== id && (numberOf(r) === String(label) || pad(r.no) === String(label)));
  if (clash) throw new Error(`The label "${label}" is already row ${numberOf(clash)}'s number`);
}

/// Rows this row waits for that are not finished yet (unknown references count as waiting).
export function blockersOf(row, rows) {
  const refs = Array.isArray(row.blockedBy) ? row.blockedBy : row.blockedBy ? [row.blockedBy] : [];
  return refs.map((ref) => ({ ref: String(ref), row: lookup(rows, ref) }))
    .filter(({ row: other }) => !other || other.status !== 'done')
    .map(({ ref, row: other }) => (other ? numberOf(other) : `${ref}?`));
}

/// Why a session cannot start this row now, or null when it is ready. `by` is the asking session.
export function notReady(row, rows, by, at = Date.now()) {
  if (isClosed(row)) return row.status;
  if (row.status === 'waiting' && !answeredBlock(row)) return 'waiting';
  if (ownersJob(row)) return 'the owner does it';
  if (row.source === 'owner' && !row.triaged) return 'not triaged yet (see inbox)';
  if (openQuestion(row)) return 'waits for an answer';
  const blockers = blockersOf(row, rows);
  if (blockers.length) return `blocked by ${blockers.join(', ')}`;
  const claim = liveClaim(row, at);
  if (claim && !holds(claim, by)) return `claimed by ${claim.by} until ${clock(claim.until)}`;
  return null;
}

// Scheduling never makes a blocked row eligible or preempts a live claim.
export function readyRows(rows, by, at = Date.now(), effort) {
  if (effort !== undefined && !['low','medium','high'].includes(effort)) throw new Error('Select low, medium or high effort.');
  const day = today(at);
  const mine = (row) => (holds(liveClaim(row, at), by) ? 0 : 1);
  return rows.filter(row => !row.otherSystems && !notReady(row, rows, by, at) && (!effort || effortFor(row) === effort))
    .map((row, index) => {
      const date = validDate(row.deadline) ? row.deadline : '';
      const due = !date || date > day ? 2 : date === day ? 1 : 0;
      const pace = row.pace === 'fast' ? -1 : row.pace === 'relaxed' ? 1 : 0;
      return { row, index, due, date: date || '9999-12-31', pace };
    })
    .sort((a, b) => mine(a.row) - mine(b.row)
      || Number(Boolean(b.row.startRequested)) - Number(Boolean(a.row.startRequested))
      || (a.row.doNext ? 0 : 1) - (b.row.doNext ? 0 : 1)
      || a.due - b.due
      || (PRIORITY_RANK[a.row.priority] ?? 2) - (PRIORITY_RANK[b.row.priority] ?? 2)
      || a.pace - b.pace || a.date.localeCompare(b.date) || a.index - b.index)
    .map(({ row }) => row);
}

export function formatRow(row, rows = [], at = Date.now()) {
  const steps = subsOf(row);
  const subs = steps.length ? ` [${steps.filter((s) => s.status === 'done').length}/${steps.length}]` : '';
  const marks = [];
  if (row.priority && row.priority !== 'normal') marks.push(row.priority);
  if (row.doNext && !isClosed(row)) marks.push('next');
  if (!isClosed(row)) {
    if (validDate(row.deadline)) marks.push((row.deadline < today(at) ? 'overdue ' : 'due ') + row.deadline);
    if (['fast','relaxed'].includes(row.pace)) marks.push(row.pace + ' pace');
    const claim = liveClaim(row, at);
    if (claim) marks.push(`claimed: ${claim.by}`);
    const blockers = blockersOf(row, rows);
    if (blockers.length) marks.push(`blocked by ${blockers.join(', ')}`);
    if (openQuestion(row)) marks.push('question open');
    if (ownersJob(row)) marks.push('owner does it');
  }
  return `${numberOf(row).padEnd(3)} ${String(row.status).padEnd(11)} ${String(row.section).padEnd(22)} ${row.id}  ${row.title}${subs}${systemMarks(row)}${marks.length ? `  (${marks.join('; ')})` : ''}`;
}

/// " [Linux done, Windows todo]" for a row with systems; on a sub-board, the system it is seen on.
export function systemMarks(row) {
  const names = systemsOf(row);
  if (!names.length) return '';
  return ` [${names.map((n) => `${n} ${row.systems[n]?.status ?? 'todo'}${liveClaim(row.systems[n] ?? {}) ? ' (claimed)' : ''}`).join(', ')}]`;
}

// Search readable task fields only. Never index private claim/session tokens.
export function searchLines(key, query, { section, all = false } = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new Error('Enter a search query.');
  const fold = (text) => text.normalize('NFC').toLowerCase();
  const words = fold(cap(query, 256, 'Query')).trim().split(/\s+/);
  const { rows } = rowsOf(key);
  const at = Date.now();
  const hits = rows.filter((r) => {
    if ((!all && isClosed(r)) || (section && section !== r.section)) return false;
    const log = Array.isArray(r.log) ? r.log : [];
    const fields = [numberOf(r), pad(r.no), r.id, r.title, r.section, r.status, r.deadline, r.pace, effortFor(r), r.note, r.ledger,
      r.pr, r.owner, r.claim?.by, r.createdBy, r.stopped?.by, r.decision?.from, r.doneBy, r.decision?.question, r.decision?.answer,
      r.acceptance, r.verify, r.evidence, ...subsOf(r).map(s => s.title),
      ...notesOf(r).map(c => c.text), ...log.flatMap(l => [l?.by, l?.text])];
    const text = fold(fields.flat().filter(v => typeof v === 'string' || typeof v === 'number').join(' '));
    return words.every(word => text.includes(word));
  });
  return hits.length ? hits.map(r => formatRow(r, rows, at)) : ['No matching tasks.'];
}

/// One line per row. Finished rows are left out unless `all`: they cost tokens and rarely matter.
export function listLines(key, { section, ownerOnly, all, by, system } = {}) {
  const { rows, system: seen } = rowsOf(key, system ?? null);
  const at = Date.now();
  const picked = rows.filter((row) => !row.otherSystems && (!section || row.section === section) && (!ownerOnly || row.source === 'owner'));
  const shown = all ? picked : picked.filter((row) => !isClosed(row));
  const lines = shown.map((row) => formatRow(row, rows, at));
  const hidden = picked.length - shown.length;
  if (hidden) lines.push(`(${hidden} finished row${hidden === 1 ? "" : "s"} not shown; ask with all to see them)`);
  if (!section && !ownerOnly) lines.unshift(boardLine(rows, by, at, seen));
  return lines;
}

/// The owner's two buttons: Pause (nobody starts new work) and Non-stop (background workers take
/// every task until all are done).
export const isPaused = (data) => data.docs['meta/summary']?.dispatchPaused === true;
export const isNonStop = (data) => data.docs['meta/summary']?.nonStop === true;
export const PAUSED = 'The owner paused the board: start no new task. Finish the one you are working on, then stop.';

/// Why a session that is about to stop should go on, or null when it may stop. `mark` is the same
/// as long as nothing on the board moved, so the caller can tell going on from going in circles.
export function keepGoing(key, by = {}) {
  const { data, rows } = rowsOf(key, by);
  if (isPaused(data)) return null;
  const nobody = { name: 'coordinator', session: 'coordinator' };
  const ready = readyRows(rows, nobody).filter((r) => !liveClaim(r) && !nextTry(r)?.stop && !(r.stopped && !r.stopped.resumed && !r.startRequested));
  if (!ready.length) return null;
  const next = ready[0];
  return { mark: JSON.stringify([ready.map((r) => r.id), rows.filter(isClosed).length]),
    reason: `The board has ${ready.length} task${ready.length === 1 ? '' : 's'} ready, and the owner has not paused it${isNonStop(data) ? ' (non-stop work is on)' : ''}. Go on: take ${numberOf(next)} "${String(next.title).slice(0, 120)}" with todo_next claim:true, or todo_coordinate for several. Stop instead when the owner asked for only the work you just did, told you to stop, or every ready task needs their word; then say which.` };
}

/// One-line state of the whole board, so a session sees at a glance where it stands.
export function boardLine(rows, by, at = Date.now(), system = rows.find((r) => r.system)?.system ?? null) {
  const mine = rows.filter((row) => !row.otherSystems);
  const open = mine.filter((row) => !isClosed(row));
  const count = (test) => open.filter(test).length;
  const ready = readyRows(rows, by, at).length;
  return `${system ? `Board (${system}):` : 'Board:'} ${open.length} open | ${ready} ready | ${count((r) => liveClaim(r, at))} claimed | ${count((r) => blockersOf(r, rows).length)} blocked | ${count((r) => openQuestion(r) || r.status === 'waiting' || ownersJob(r))} waiting on the owner | ${mine.length - open.length} finished`;
}

/// Everything the owner did on the page that a session has not marked as handled yet.
/// Everything the owner did on the page that a session has not marked as handled yet, one item
/// each: { kind, ack, no, id, title, text, line }. `ack` names what `ackRow` marks for it (null: it
/// stays until the row closes or the owner changes it, as with DO NEXT and PRIORITY).
export function inboxItems(key) {
  const out = [];
  const item = (kind, ack, label, row, text) => out.push({ kind, ack, no: numberOf(row), id: row.id, title: row.title ?? '', text,
    line: `${label.padEnd(9)}${numberOf(row)} ${row.id}: ${text}` });
  for (const row of rowsOf(key).rows) {
    const closed = isClosed(row);
    if (row.source === 'owner' && !row.triaged) {
      const what = [row.kind && row.kind !== 'task' ? row.kind : '', ownersJob(row) ? 'owner does it' : ''].filter(Boolean).join(', ');
      item('new', 'new', 'NEW', row, `${row.title}${row.note ? ` | ${row.note}` : ''} (${row.priority ?? 'normal'}${what ? `; ${what}` : ''})`);
    }
    if (row.decision?.answer && !row.decision.handled) item('answer', 'answer', 'ANSWER', row, `"${row.decision.answer}" to "${row.decision.question}"${row.decision.from ? ` (asked by ${row.decision.from})` : ''}`);
    for (const c of notesOf(row)) if (c.by === 'owner' && !c.read) item('note', 'note', 'NOTE', row, String(c.text));
    if (isObject(row.ownerAction) && !row.ownerAction.seen) {
      const label = ACTION[row.ownerAction.what] ?? String(row.ownerAction.what).toUpperCase();
      item(label.toLowerCase().replace(/ /g, '-'), 'action', label, row, `${row.title} (now ${row.status})`);
    }
    if (row.doNext && !closed) item('do-next', null, 'DO NEXT', row, String(row.title));
    if (row.priorityBy === 'owner' && row.priority && row.priority !== 'normal' && !closed) item('priority', null, 'PRIORITY', row, String(row.priority));
    if (row.movedAt && !row.moveSeen) item('moved', 'moved', 'MOVED', row, `now ${row.section} position ${row.order}`);
  }
  return out;
}

export function inboxLines(key) {
  return inboxItems(key).map((entry) => entry.line);
}

export const ACK_KINDS = ['new', 'answer', 'note', 'action', 'moved'];

/// The patch that marks a row's inbox items of these kinds handled (triaged, decision.handled,
/// read on the owner's unread notes, ownerAction.seen, moveSeen), and the kinds it covers.
export function ackPatch(row, only = ACK_KINDS) {
  const unknown = only.filter((kind) => !ACK_KINDS.includes(kind));
  if (unknown.length) throw new Error(`Unknown inbox kind ${unknown.join(', ')}; use ${ACK_KINDS.join(', ')}`);
  const pending = new Set();
  if (only.includes('new') && row.source === 'owner' && !row.triaged) pending.add('new');
  if (only.includes('answer') && row.decision?.answer && !row.decision.handled) pending.add('answer');
  if (only.includes('note') && notesOf(row).some((c) => c.by === 'owner' && !c.read)) pending.add('note');
  if (only.includes('action') && isObject(row.ownerAction) && !row.ownerAction.seen) pending.add('action');
  if (only.includes('moved') && row.movedAt && !row.moveSeen) pending.add('moved');
  return { pending: ACK_KINDS.filter((kind) => pending.has(kind)) };
}

/// The owner's command-line ack: mark a row's inbox items handled in one write. Returns the kinds marked.
/// (Sessions go through the MCP tool, which marks only what the session was shown.)
export function ackRow(key, id, only = ACK_KINDS) {
  const { file } = findList(key);
  return transact(file, (data) => {
    const row = lookup(rowList(data), id);
    if (!row) throw new Error(`No row ${id}`);
    const doc = data.docs[docPath(row.id)];
    const { pending } = ackPatch(doc, only);
    if (!pending.length) return [];
    doc.updatedAt = now();
    if (pending.includes('new')) doc.triaged = true;
    if (pending.includes('answer')) doc.decision.handled = true;
    if (pending.includes('note')) for (const c of notesOf(doc)) if (c.by === 'owner') c.read = true;
    if (pending.includes('action')) doc.ownerAction.seen = true;
    if (pending.includes('moved')) doc.moveSeen = true;
    return pending;
  });
}

/// Where the Done section is: its own order when it exists, else after the last section.
function doneSectionOrder(rows) {
  const inDone = rows.filter((row) => row.section === 'Done');
  return inDone.length ? Number(inDone[0].sectionOrder) || 0 : rows.reduce((max, row) => Math.max(max, Number(row.sectionOrder) || 0), 0) + 1;
}

/// Finish rows in one write (at a release): status done, section Done (at the end of it), doneAt,
/// and when given the version and a note. A row already done keeps its place and doneAt. Unknown
/// rows refuse the whole call, so a typo never leaves half a release marked.
export function markDone(key, ids, { version, note, evidence, at = now(), by, strict = false, rules = false, system: wanted } = {}) {
  if (!ids.length) throw new Error('Name at least one row');
  const { file } = findList(key);
  return transact(file, (data) => {
    // Rows with systems are finished for the session's system (or the row's only one).
    const host = sessionSystem(data, { ...(isObject(by) ? by : {}), system: undefined });
    const named = wanted ?? systemOf(by);
    const systemOfRow = (row) => (found0.has(row.id) ? systemFor(data.docs[docPath(row.id)], named, host) : null);
    const found0 = new Set(ids.map((id) => lookup(rowList(data), id)?.id).filter(Boolean));
    const rows = rowList(data).map((r) => { const s = systemOfRow(r); return s ? projectRow(r, s) : r; });
    const found = ids.map((id) => ({ id, row: lookup(rows, id) }));
    const missing = found.filter((x) => !x.row).map((x) => x.id);
    if (missing.length) throw new Error(`No row ${missing.join(', ')}; nothing was changed`);
    if (by) for (const { row } of found) guard(row, row, by, at, 'finish'); // rows are seen per system here
    // A session (strict) may only finish open rows it could finish one by one, and never rewrites
    // a finished row or the owner's words.
    if (strict) {
      for (const { row } of found) {
        const no = numberOf(row);
        if (isClosed(row)) throw new Error(`${no} is already ${row.status}; nothing was changed`);
        if (ownersJob(row)) throw new Error(`${no} is the owner's to do; nothing was changed`);
        if (row.source === 'owner' && !row.triaged) throw new Error(`${no} is not triaged yet; nothing was changed`);
        if (row.status === 'waiting' && !answeredBlock(row)) throw new Error(`${no} is waiting; nothing was changed`);
        const shipping = rows.map((r) => (found.some((x) => x.row.id === r.id) ? { ...r, status: 'done' } : r)); // rows in this batch count as done
        const waits = blockersOf(row, shipping);
        if (waits.length) throw new Error(`${no} still waits for ${waits.join(', ')}; nothing was changed`);
        if (subsOf(row).some((st) => st.status !== 'done' && st.status !== 'dropped')) throw new Error(`${no} has open steps; nothing was changed`);
        if (openQuestion(row)) throw new Error(`${no} has an open question for the owner; nothing was changed`);
        if (note !== undefined && row.source === 'owner') throw new Error(`${no} was added by the owner: its note is the owner's words; nothing was changed`);
      }
    }
    if (rules && rulesOn()) try {
      if (version === undefined && evidence !== undefined) checkEvidence(evidence);
      for (const { row } of found) if (!isClosed(row) && !ownersJob(row)) { checkComplete(row, numberOf(row)); checkProgress(row, numberOf(row), row.system); }
    } catch (error) { error.rules = true; throw error; }
    const sectionOrder = doneSectionOrder(rows);
    let order = rows.filter((row) => row.section === 'Done').reduce((max, row) => Math.max(max, Number(row.order) || 0), 0);
    const changes = [...new Set(found.map((x) => x.row.id))].map((id) => {
      const raw = data.docs[docPath(id)];
      const system = systemsOf(raw).length ? systemFor(raw, named, host) : null;
      const doc = lens(raw, system);
      const body = { updatedAt: at };
      if (system) {
        body.$system = system;
        if (doc.status !== 'done') Object.assign(body, { status: 'done', doneAt: at, claim: null });
        if (by && nameOf(by)) body.doneBy = String(nameOf(by));
        // The row moves to Done once every other system is finished too.
        const othersClosed = systemsOf(raw).filter((s) => s !== system).every((s) => ['done', 'dropped'].includes(raw.systems[s].status));
        if (othersClosed && raw.section !== 'Done') { order += 1; Object.assign(body, { section: 'Done', sectionOrder, order }); }
      } else if (doc.status !== 'done' || doc.section !== 'Done') {
        order += 1;
        Object.assign(body, { status: 'done', section: 'Done', sectionOrder, order, doneAt: doc.status === 'done' && doc.doneAt ? doc.doneAt : at, claim: null });
      }
      if (version !== undefined) body.version = version;
      if (note !== undefined) body.note = note;
      if (evidence !== undefined) body.evidence = evidence;
      return { op: 'update', path: docPath(id), body };
    });
    return changes.map((change) => writeInto(data, change.op, change.path, change.body));
  });
}

/// A row by number, label or id, as stored now (or null).
export function findRow(key, ref) {
  return lookup(rowsOf(key).rows, ref);
}

/// The newest note the owner left on a row (its time), or null.
export function lastOwnerNote(row) {
  return notesOf(row).filter((c) => c.by === 'owner').map((c) => String(c.at ?? '')).sort().at(-1) ?? null;
}

export function getDoc(key, id) {
  const { data, rows } = rowsOf(key);
  if (String(id).includes('/')) return data.docs[docPath(id)] ?? null;
  const row = lookup(rows, id);
  return row ? data.docs[docPath(row.id)] : null;
}

/// A row as a short card with everything a session needs to start on it.
export function cardOf(row, rows, at = Date.now()) {
  const out = [formatRow(row, rows, at)];
  if (row.releaseStage) out.push(`Release step: ${row.releaseStage}`);
  if (systemsOf(row).length) out.push(`Systems: ${systemsOf(row).map((n) => `${n} ${row.systems[n]?.status ?? 'todo'}`).join(', ')}${row.system ? ` (this is the ${row.system} sub-board)` : ''}`);
  else if (row.allSystems) out.push('Systems: all (one shared state)');
  if (!isClosed(row)) out.push(`Agent effort: ${effortFor(row)}${['low','medium','high'].includes(row.effort) ? '' : ' (auto)'}`);
  if (row.note) out.push(`Note: ${row.note}`);
  const list = (v) => (Array.isArray(v) ? v : v ? [v] : []).map(String);
  const acceptance = list(row.acceptance);
  if (acceptance.length) out.push('Done when:', ...acceptance.map((a) => `  - ${a}`));
  else if (!isClosed(row)) out.push('Done when: not written yet. Write the acceptance checks into the row (todo_update acceptance) before you start.');
  if (!isClosed(row) && !ownersJob(row) && rulesOn() && rowGaps(row).length) out.push(`Not filled in yet (needed before it can be finished): ${rowGaps(row).map((g) => g.split(':')[0]).join(', ')}`);
  if (row.verify) out.push(`Verify: ${list(row.verify).join(' && ')}`);
  if (list(row.files).length) out.push(`Files: ${list(row.files).join(', ')}`);
  if (row.outOfScope) out.push(`Not part of this: ${row.outOfScope}`);
  if (!isClosed(row)) {
    const again = nextTry(row);
    if (again?.advice) out.push(`Try ${again.n}: ${again.advice}`);
    const need = NEEDS[row.toolHint?.need];
    if (need) out.push(`A tool may save time here (${need.what}): todo_tools find need "${row.toolHint.need}". Skip it when a program on this computer already does it.`);
    const page = hintLine(row.handbookHint); if (page) out.push(page);
  } else if (outcomesOf(row).length) out.push(`Tries: ${outcomesOf(row).map((a) => OUTCOME_TEXT[a.outcome] ?? a.outcome).join(', ')}`);
  for (const [i, s] of subsOf(row).entries()) out.push(`  ${s.status === 'done' ? '[x]' : s.status === 'dropped' ? '[-]' : '[ ]'} ${i + 1}. ${s.title}`);
  if (row.decision?.question) out.push(`Question: ${row.decision.question} -> ${row.decision.answer ? `answered "${row.decision.answer}"` : `open${row.decision.recommended ? ` (recommended: ${row.decision.recommended})` : ''}`}`);
  const notes = notesOf(row).filter((c) => c.by === 'owner');
  for (const c of notes.filter((n, i) => !n.read || i >= notes.length - 2)) out.push(`Owner note${c.read ? '' : ' (unread)'}: ${c.text}`);
  if (row.ownerAction?.what) out.push(`Owner did: ${row.ownerAction.what} (${String(row.ownerAction.at ?? '').slice(0, 16)})${row.ownerAction.seen ? '' : ' (not seen yet)'}`);
  if (row.movedAt) out.push(`Owner moved it to ${row.section}, position ${row.order} (${String(row.movedAt).slice(0, 16)})${row.moveSeen ? '' : ' (not seen yet)'}`);
  const claim = liveClaim(row, at);
  if (claim) out.push(`Claim: ${claim.by} until ${claim.until}`);
  if (row.evidence) out.push(`Evidence: ${row.evidence}`);
  const log = (Array.isArray(row.log) ? row.log : []).filter(isObject);
  if (log.length) out.push(`Log (last ${Math.min(3, log.length)} of ${log.length}):`, ...log.slice(-3).map((l) => `  ${String(l.at).slice(0, 16)} ${l.by}: ${l.text}`));
  return out.join('\n');
}


function appendLog(doc, by, text, stamp) {
  if (!text) return;
  doc.log = [...(Array.isArray(doc.log) ? doc.log : []), { at: stamp, by: String(nameOf(by) ?? 'session'), text: String(text).slice(0, 1000) }].slice(-LOG_KEEP);
}

/// Log lines are shared by a row's systems, so each new one says which system it was written on.
function tagLog(raw, before, system) {
  if (system) for (const line of Array.isArray(raw.log) ? raw.log : []) if (!before.has(line) && !line.system) line.system = system;
}

/// A claimed row's lease runs on while its holder keeps changing it; the claim shows the holder's current name.
function renew(doc, by, stamp) {
  const claim = liveClaim(doc, Date.parse(stamp));
  if (!holds(claim, by)) return;
  claim.until = new Date(Date.parse(stamp) + LEASE_MINUTES * 60000).toISOString();
}

/// Refused when another session holds the row.
function guard(doc, row, by, stamp, what) {
  const stopped = doc.stopped;
  if (by && isObject(stopped) && (stopped.session ? stopped.session === sessionOf(by) : !sessionOf(by) && stopped.by === nameOf(by))) {
    throw new Error(`${numberOf(row)}: the owner stopped you on this row; leave it to another session`);
  }
  const held = liveClaim(doc, Date.parse(stamp));
  if (held && !holds(held, by)) throw new Error(`${numberOf(row)} is claimed by ${held.by} until ${clock(held.until)}; only that session may ${what} it (or the owner frees it)`);
  return held;
}

/// Fill what a new row leaves out: last place in its section, the section's own order, "todo".
function defaults(data, body) {
  const rows = rowList(data);
  const section = body.section ?? 'Next';
  const same = rows.filter((r) => r.section === section);
  const sectionOrder = body.sectionOrder ?? (same.length ? same[0].sectionOrder ?? 0 : Math.max(0, ...rows.map((r) => Number(r.sectionOrder) || 0)) + 1);
  const order = body.order ?? Math.max(0, ...same.map((r) => Number(r.order) || 0)) + 1;
  return { section, sectionOrder, order, status: body.status ?? 'todo' };
}

/// A new row: gets the next number, its place and both timestamps unless the body sets them.
export function addRow(key, id, body, { by, strict, rules = false } = {}) {
  if (!id) throw new Error('Missing row id');
  if (!ROW_ID.test(String(id)) || LOOKS_LIKE_NUMBER.test(String(id)) || String(id) in Object.prototype || String(id) === '__proto__') throw new Error('A row id is a short name with letters, digits and - _ . that does not look like a row number (for example "login-redirect")');
  if (strict) checkSessionRow(null, body);
  const strictAdd = strict;
  if (!body?.title) throw new Error('A row needs a title');
  const { file } = findList(key);
  return transact(file, (data) => {
    if (rules && rulesOn()) checkNewRow(body, projectSystems(data));
    if (data.docs[docPath(id)]) throw new Error(`${id} already exists`);
    const stamp = now();
    const doc = { no: nextNumber(data), createdAt: stamp, updatedAt: stamp, ...defaults(data, body), ...body };
    if (Array.isArray(doc.systems) && !doc.systems.length) delete doc.systems; // [] is a task all systems share
    if (by) doc.createdBy = String(nameOf(by));
    checkLabel(rowList(data), id, body.label);
    if (strictAdd && Array.isArray(body.blockedBy)) { const all = rowList(data); const missing = body.blockedBy.filter((ref) => !lookup(all, ref)); if (missing.length) throw new Error(`blockedBy names rows that do not exist: ${missing.join(', ')}`); }
    if (body.blockedBy) checkBlockers(rowList(data).concat([{ ...doc, id }]), id);
    writeInto(data, 'set', docPath(id), doc);
    return doc;
  });
}

/// Merge into a row (or meta/summary); stamps updatedAt unless the patch sets it.
/// With `by`, refused while another session holds the row, renews this session's claim, and
/// with `log` adds a line to the row's log.
/// `expect` ({ "decision.answer": "A" }) refuses the change when the stored row no longer has
/// these values; `notesRead` marks the owner's notes read, only up to `notesUpTo` when given.
export function updateRow(key, id, patch, { by, log, notesRead, notesUpTo, expect, strict, rules = false, system: wanted } = {}) {
  const { file } = findList(key);
  return transact(file, (data) => {
    const target = String(id).includes('/') ? docPath(id) : docPath(lookup(rowList(data), id)?.id ?? id);
    const body = { ...patch };
    const stamp = now();
    const current = data.docs[target];
    if (rules && rulesOn() && target.startsWith('tasks/')) checkRowChange(body);
    if (strict) {
      if (target === 'meta/summary') checkSessionSummary(body);
      else if (!target.startsWith('tasks/')) throw new Error('A session writes rows and meta/summary only');
      if (Array.isArray(body.blockedBy)) { const all = rowList(data); const missing = body.blockedBy.filter((ref) => !lookup(all, ref)); if (missing.length) throw new Error(`blockedBy names rows that do not exist: ${missing.join(', ')}`); }
    }
    if (target === 'meta/summary' && Object.hasOwn(body, 'tools')) throw new Error('Only the owner allows or refuses a tool, on the page');
    if (target === 'meta/summary' && !current) data.docs[target] = {}; // the header exists from the first write
    // A row with systems: per-system fields (status, claim, ...) go to the session's system. Shared
    // fields need no system, so a session without one can still write notes and steps.
    let system = null;
    if (current && target.startsWith('tasks/') && systemsOf(current).length && body.systems === undefined) {
      const perSystem = Object.keys(body).some((k) => SYSTEM_KEYS.includes(k));
      try { system = systemFor(current, wanted ?? systemOf(by), sessionSystem(data, { ...(isObject(by) ? by : {}), system: undefined })); }
      catch (error) { if (perSystem) throw error; }
      if (system && perSystem) body.$system = system;
    }
    const seen = lens(current, system);
    if (strict && current && target.startsWith('tasks/')) {
      checkSessionRow(seen, patch); // what the session sent, before $system is added above
      if (body.status === 'waiting' && !holds(liveClaim(seen, Date.parse(stamp)), by)) throw new Error('Only the session working on a row sets it waiting; ask the owner with todo_ask');
      if (body.status === 'in_progress' && isPaused(data) && !holds(liveClaim(seen, Date.parse(stamp)), by)) throw new Error(PAUSED);
      // Taking a system off would erase its state and evidence, or close the row without a finish.
      if (body.systems !== undefined && systemsOf(current).some((name) => !body.systems.includes(name))
        && systemsOf(current).some((name) => current.systems[name].status !== 'todo')) throw new Error('Work on this row has begun: only the owner takes a system off it');
      // A task handed from the owner to an agent has to be as complete as a new one.
      if (rules && rulesOn() && body.owner === 'claude' && ownersJob(current)) checkNewRow({ systems: systemsOf(current), ...current, ...body });
    }
    if (by && current && target.startsWith('tasks/')) guard(seen, current, by, stamp, 'change');
    // Changing a row's systems can drop a system's state: never while another session holds it there.
    if (by && current && target.startsWith('tasks/') && body.systems !== undefined) {
      for (const name of systemsOf(current)) guard(lens(current, name), current, by, stamp, 'change the systems of');
    }
    for (const [path, want] of Object.entries(expect ?? {})) {
      const have = path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), seen);
      if ((have ?? null) !== (want ?? null)) throw new Error('The owner changed this since you read it; read todo_inbox (or todo_get) again and act on what is there now');
    }
    if (body.updatedAt === undefined) body.updatedAt = stamp;
    const doc = writeInto(data, 'update', target, body);
    if (body.label !== undefined && target.startsWith('tasks/')) checkLabel(rowList(data), target.slice(6), body.label);
    if (body.blockedBy !== undefined && target.startsWith('tasks/')) checkBlockers(rowList(data), target.slice(6));
    if (by && target.startsWith('tasks/')) { const logged = new Set(doc.log ?? []); renew(lens(doc, system), by, stamp); appendLog(doc, by, log, stamp); tagLog(doc, logged, system); }
    // Marked on the stored row, so a note the owner added a moment ago is never lost.
    if (notesRead) for (const c of notesOf(doc)) if (c.by === 'owner' && (notesUpTo === undefined || (notesUpTo !== null && String(c.at ?? '') <= notesUpTo))) c.read = true;
    return doc;
  });
}

/// Refuse a row that waits for itself, directly or through other rows.
function checkBlockers(rows, id) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const refs = (row) => (Array.isArray(row?.blockedBy) ? row.blockedBy : row?.blockedBy ? [row.blockedBy] : [])
    .map((ref) => lookup(rows, ref)?.id).filter(Boolean);
  const seen = new Set();
  const walk = (at) => {
    for (const next of refs(byId.get(at))) {
      if (next === id) throw new Error(`${numberOf(byId.get(id))} cannot wait for itself (blockedBy makes a loop)`);
      if (!seen.has(next)) { seen.add(next); walk(next); }
    }
  };
  walk(id);
}

export function deleteRow(key, id) {
  write(findList(key).file, 'delete', docPath(id));
}

/// Change one row under the lock, by id or number. `change(doc, row, rows, stamp)` returns the reply.
/// A row with systems is changed for one of them (the session's, or the row's only one): `doc`
/// and `row` then show that system's state, and the row's overview state follows afterwards.
function onRow(key, ref, change, by) {
  const { file } = findList(key);
  return transact(file, (data) => {
    const found = lookup(rowList(data), ref);
    if (!found) throw new Error(`No row ${ref}`);
    const raw = data.docs[docPath(found.id)];
    const system = systemFor(raw, systemOf(by), sessionSystem(data, { ...(isObject(by) ? by : {}), system: undefined }));
    const rows = rowList(data, system ?? sessionSystem(data, by));
    const row = rows.find((r) => r.id === found.id);
    const doc = lens(raw, system);
    const stamp = now();
    const logged = new Set(Array.isArray(raw.log) ? raw.log : []);
    const reply = change(doc, row, rows, stamp, data);
    tagLog(raw, logged, system);
    raw.updatedAt = stamp;
    syncSystems(raw);
    return reply;
  });
}

/// Claim a row for `by` (or renew the claim). Refused when another session holds it or the row is not ready.
export function claimRow(key, ref, by, { minutes = LEASE_MINUTES, note, effort, dispatch, rules = false } = {}) {
  if (!nameOf(by)) throw new Error('A claim needs a session name (by)');
  cap(note, 1000, 'The note');
  const lease = Math.min(Math.max(Number(minutes) || LEASE_MINUTES, 5), 240);
  return onRow(key, ref, (doc, row, rows, stamp, data) => {
    // Recheck the selected task under the same file lock as the claim.
    if (dispatch && dispatch(data, rows)?.id !== row.id) throw new AssignmentChanged();
    if (effort && effortFor(row) !== effort) throw new Error('Agent effort changed. Pick again.');
    if (rules && isPaused(data) && !holds(liveClaim(doc, Date.parse(stamp)), by)) throw new Error(PAUSED);
    // Non-stop work takes the owner's new tasks as they are; nobody is there to look at them first.
    if (dispatch && isNonStop(data) && doc.source === 'owner' && !doc.triaged) doc.triaged = row.triaged = true;
    const why = notReady(row, rows, by, Date.parse(stamp));
    if (why) throw new Error(`${numberOf(row)} cannot be claimed: ${why}`);
    const stopped = doc.stopped;
    if (isObject(stopped) && (stopped.session ? stopped.session === sessionOf(by) : !sessionOf(by) && stopped.by === nameOf(by))) {
      throw new Error(`${numberOf(row)}: the owner stopped you on this row; leave it to another session`);
    }
    const held = liveClaim(doc, Date.parse(stamp));
    // A session's new claim is checked under the same lock as it is written: two agents never change one
    // file at once, and the owner's limit of agents at a time holds, also when two look at the same moment.
    if (rules && !holds(held, by)) {
      const other = clashOf(row, rows, by);
      if (other) throw new Error(`${numberOf(row)} cannot be claimed: it changes a file that ${other.claim.by} is changing for ${numberOf(other)}. Take another row, or look again when that is done.`);
      const limit = data.docs['meta/summary']?.dispatchLimit, working = rows.filter((r) => !isClosed(r) && liveClaim(r) && r.id !== row.id).length;
      if (Number.isInteger(limit) && working >= limit) throw new Error(`${numberOf(row)} cannot be claimed: ${working} agents are working, the owner's limit. Look again when one is done.`);
    }
    // A claim that ran out unnoticed was a try that gave nothing.
    if (!held && doc.claim?.by) endAttempt(doc, doc.claim.until ?? stamp, 'none', 'its time ran out');
    doc.claim = { by: String(nameOf(by)), at: held ? held.at : stamp, until: new Date(Date.parse(stamp) + lease * 60000).toISOString() };
    doc.claim.effort = held?.effort ?? nextTry(row)?.effort ?? effortFor(row); // what this try really gets, for the numbers
    if (sessionOf(by)) doc.claim.session = String(sessionOf(by));
    if (doc.status === 'todo' || answeredBlock(doc)) doc.status = 'in_progress';
    if (!doc.startedAt) doc.startedAt = stamp;
    if (isObject(stopped)) stopped.resumed = true;
    if (doc.startRequested) delete doc.startRequested;
    if (!held) { appendLog(doc, by, note || 'claimed', stamp); doc.log.at(-1).start = true; } // a plan, not yet work
    else if (note) appendLog(doc, by, note, stamp);
    return { row: { ...row, ...doc, claim: doc.claim }, rows, renewed: Boolean(held) };
  }, by);
}

/// Give a row back. The handoff note says where the work stands, for the next session.
export function releaseRow(key, ref, by, { note, status, requireClaim = false, rules = false, outcome, again = false } = {}) {
  if (rules && rulesOn()) checkHandoff(note);
  cap(note, 1000, 'The handoff note');
  return onRow(key, ref, (doc, row, rows, stamp) => {
    if (isClosed(doc)) throw new Error(`${numberOf(row)} is ${doc.status}; there is nothing to release`);
    if (!guard(doc, row, by, stamp, 'release') && requireClaim) throw new Error('Claim expired.');
    endAttempt(doc, stamp, outcome ?? (workedSince(doc, nameOf(by)) ? 'partial' : 'none'), note);
    doc.claim = null;
    if (again) doc.startRequested = true;
    if (status === 'waiting' && doc.decision?.answer) doc.decision.blocking = false;
    if (status) doc.status = status;
    else if (doc.status === 'in_progress') doc.status = 'todo';
    appendLog(doc, by, `released${note ? `: ${note}` : ''}`, stamp);
    return `${numberOf(row)} released (now ${doc.status}${row.system ? ` on ${row.system}` : ''})`;
  }, by);
}

/// Give back every row this session still holds (for a session that ends without releasing).
export function releaseAll(key, by, note = 'session ended without releasing it') {
  const { file } = findList(key);
  return transact(file, (data) => {
    const stamp = now();
    const freed = [];
    for (const row of rowList(data)) {
      const raw = data.docs[docPath(row.id)];
      for (const system of systemsOf(raw).length ? systemsOf(raw) : [null]) {
        const doc = lens(raw, system);
        const held = liveClaim(doc, Date.parse(stamp));
        // `family`: the session and the sub-agents it ran inside the same server process.
        const ours = holds(held, by) || (by?.family && String(held?.session ?? '').startsWith(`${by.session}#`));
        if (!ours) continue;
        endAttempt(doc, stamp, workedSince(doc, held.by) ? 'partial' : 'none', note);
        doc.claim = null;
        if (doc.status === 'in_progress') doc.status = 'todo';
        raw.updatedAt = stamp;
        const logged = new Set(raw.log ?? []);
        appendLog(raw, by, `released${system ? ` on ${system}` : ''}: ${note}`, stamp);
        tagLog(raw, logged, system);
        freed.push(numberOf(row));
      }
      syncSystems(raw);
    }
    return freed;
  });
}

/// Mark a row done. Needs evidence (what was run or checked and what it showed); refused with
/// open steps or an open question. Says which rows this unblocks.
export function finishRow(key, ref, by, { evidence, prUrl, pr, requireClaim = false, steps = false, rules = false } = {}) {
  if (typeof evidence !== 'string') throw new Error('Done needs evidence as text: what you ran or checked and what it showed.');
  const text = cap(evidence.trim(), 4000, 'The evidence');
  if (prUrl !== undefined && !(typeof prUrl === 'string' && prUrl.length <= 500 && /^https:\/\//.test(prUrl))) throw new Error('prUrl must be an https:// address');
  if (pr !== undefined && !Number.isInteger(pr)) throw new Error('pr must be a number');
  if (text.length < MIN_EVIDENCE) throw new Error('Done needs evidence: say what you ran or checked and what it showed (for example "node --test: 41 pass, 0 fail; opened the page and the row shows the claim").');
  return onRow(key, ref, (doc, row, rows, stamp) => {
    if (isClosed(doc)) throw new Error(`${numberOf(row)} is already ${doc.status}`);
    if (!guard(doc, row, by, stamp, 'finish') && requireClaim) throw new Error('Claim expired.');
    if (ownersJob(doc)) throw new Error(`${numberOf(row)} is the owner's to do; the owner marks it on the page`);
    if (doc.source === 'owner' && !doc.triaged) throw new Error(`${numberOf(row)} is not triaged yet; read it in todo_inbox first`);
    if (doc.status === 'waiting' && !answeredBlock(doc)) throw new Error(`${numberOf(row)} is waiting; it cannot be finished while it waits`);
    // A worker that cannot reach the board reports its steps as done together with the task.
    if (steps && holds(liveClaim(doc, Date.parse(stamp)), by)) for (const s of subsOf(doc)) if (s.status !== 'dropped') s.status = 'done';
    const open = subsOf(doc).map((s, i) => ({ s, i })).filter(({ s }) => s.status !== 'done' && s.status !== 'dropped');
    const waits = blockersOf(row, rows);
    if (waits.length) throw new Error(`${numberOf(row)} still waits for ${waits.join(', ')}; finish those first`);
    if (open.length) throw new Error(`${numberOf(row)} has open steps: ${open.map(({ s, i }) => `${i + 1}. ${s.title}`).join('; ')}. Finish or drop them first.`);
    if (openQuestion(doc)) throw new Error(`${numberOf(row)} has an open question for the owner: ${doc.decision.question}`);
    if (rules && rulesOn()) { checkComplete(row, numberOf(row)); checkProgress(doc, numberOf(row), row.system); checkEvidence(text); }
    endAttempt(doc, stamp, 'right');
    Object.assign(doc, { status: 'done', doneAt: stamp, evidence: text, doNext: false, claim: null });
    if (nameOf(by)) doc.doneBy = String(nameOf(by));
    if (prUrl) doc.prUrl = String(prUrl);
    if (pr) doc.pr = pr;
    appendLog(doc, by, `done: ${text}`, stamp);
    const after = rows.map((r) => (r.id === row.id ? { ...r, status: 'done' } : r));
    const freed = rows.filter((r) => !isClosed(r) && blockersOf(r, rows).length && !blockersOf(r, after).length);
    return `${numberOf(row)} done${row.system ? ` on ${row.system}` : ''}.${freed.length ? ` Now unblocked: ${freed.map((r) => `${numberOf(r)} ${r.title}`).join('; ')}.` : ''}`;
  }, by);
}

/// Ask the owner. With a recommended answer the session keeps going on other work; with
/// `blocking` the row waits (and its claim is given back) until the owner answers. Refused on
/// a row another session holds, and while the row already has an open question.
export function askRow(key, ref, by, { question, options = [], recommended, why, blocking = false, rules = false } = {}) {
  if (!question) throw new Error('Missing question');
  if (rules && rulesOn()) checkQuestion({ options, recommended, why });
  cap(question, 1000, 'The question'); cap(recommended, 200, 'The recommended answer'); cap(why, 2000, 'The reason');
  if (!Array.isArray(options) || options.length > 6) throw new Error('Give at most 6 options');
  options.forEach((o) => cap(o, 200, 'An option'));
  return onRow(key, ref, (doc, row, rows, stamp) => {
    if (isClosed(doc)) throw new Error(`${numberOf(row)} is ${doc.status}; there is nothing to ask on it`);
    guard(doc, row, by, stamp, 'ask on');
    if (openQuestion(doc)) throw new Error(`${numberOf(row)} already has an open question: ${doc.decision.question}`);
    if (doc.decision?.answer && !doc.decision.handled) throw new Error(`${numberOf(row)} has an answer from the owner that is not handled yet ("${doc.decision.answer}"); act on it and set decision.handled first`);
    if (isObject(doc.decision) && doc.decision.question) doc.pastDecisions = [...(Array.isArray(doc.pastDecisions) ? doc.pastDecisions : []), doc.decision].slice(-20);
    doc.decision = { question: String(question), options: (Array.isArray(options) ? options : []).map(String), recommended: recommended ? String(recommended) : null,
      why: why ? String(why) : null, from: nameOf(by) ? String(nameOf(by)) : null, askedAt: stamp, answer: null, answeredAt: null, handled: false, blocking: Boolean(blocking) };
    if (blocking && doc.source === 'owner' && !doc.triaged) throw new Error(`${numberOf(row)} is not triaged yet; ask without blocking, or triage it first`);
    if (blocking) { endAttempt(doc, stamp, 'asked', question); doc.status = 'waiting'; doc.claim = null; }
    appendLog(doc, by, `asked: ${question}`, stamp);
    return `${numberOf(row)}: question is on the owner's page${blocking ? '; the row waits for the answer' : ''}. Go on with other ready work; the answer arrives in the inbox.`;
  }, by);
}

// ---- The coordinator: what the top chat needs to run many sub-agents from one board. ----

const KIND_ORDER = { QUESTION: 0, YOURS: 1, WAITING: 2 };

/// What only the owner can move forward: open questions (with Claude's recommendation), rows the
/// owner does, rows waiting on the owner. Questions first, then by priority and the owner's order.
export function ownerQueue(rows) {
  const items = [];
  rows.forEach((row, index) => {
    if (isClosed(row)) return;
    const no = numberOf(row);
    if (openQuestion(row)) {
      const d = row.decision;
      const options = Array.isArray(d.options) && d.options.length ? ` [${d.options.join(' | ')}]` : '';
      items.push({ kind: 'QUESTION', row, index, text: `${no} ${row.title}: ${d.question}${options}${d.recommended ? ` (recommended: ${d.recommended})` : ''}${d.from ? ` - asked by ${d.from}` : ''}` });
    } else if (ownersJob(row)) items.push({ kind: 'YOURS', row, index, text: `${no} ${row.title}` });
    else if (row.status === 'waiting' && !answeredBlock(row)) {
      const last = (Array.isArray(row.log) ? row.log : []).filter(isObject).at(-1);
      items.push({ kind: 'WAITING', row, index, text: `${no} ${row.title}${last ? ` (last: ${last.by}: ${String(last.text).slice(0, 120)})` : ''}` });
    }
  });
  return items.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]
    || (PRIORITY_RANK[a.row.priority] ?? 2) - (PRIORITY_RANK[b.row.priority] ?? 2) || a.index - b.index)
    .map((item) => `${item.kind.padEnd(8)} ${item.text}`);
}

/// What sessions did since a moment, from the rows' logs: started, finished (with evidence),
/// asked, released (with the handoff note). Oldest first, at most `limit` lines.
export function eventsSince(rows, since, limit = 30) {
  const events = [];
  for (const row of rows) {
    for (const entry of (Array.isArray(row.log) ? row.log : []).filter(isObject)) {
      if (!entry.at || String(entry.at) <= String(since ?? '')) continue;
      const text = String(entry.text ?? '');
      const kind = text === 'claimed' ? 'STARTED' : text.startsWith('done: ') ? 'FINISHED' : text.startsWith('asked: ') ? 'ASKED'
        : text.startsWith('released') ? 'RELEASED' : null;
      if (!kind) continue;
      const detail = kind === 'STARTED' ? '' : `: ${text.replace(/^(done|asked|released): ?/, '').slice(0, 160)}`;
      const title = String(row.title ?? '').length > 60 ? `${String(row.title).slice(0, 57)}...` : String(row.title ?? '');
      events.push({ at: String(entry.at), line: `${String(entry.at).slice(11, 16)} ${kind.padEnd(8)} ${numberOf(row)} ${title} (${entry.by})${detail}` });
    }
  }
  events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const shownEvents = events.slice(-limit).map((e) => e.line);
  if (events.length > limit) shownEvents.unshift(`(${events.length - limit} earlier events not shown)`);
  return shownEvents;
}

const DONE_SECTION = 'Done';

/// Tidy the board: finished and dropped rows go to section "Done" (newest first), and claims whose
/// lease ran out are cleared so the rows are free again. Returns the row numbers it touched.
export function cleanupBoard(key) {
  const { file } = findList(key);
  return transact(file, (data) => {
    const stamp = now();
    const rows = rowList(data);
    const moved = [];
    const freed = [];
    const doneOrder = doneSectionOrder(rows);
    const closed = rows.filter((r) => isClosed(r) && !r.movedAt && !r.placedAt).sort((a, b) => String(b.doneAt ?? b.updatedAt ?? '').localeCompare(String(a.doneAt ?? a.updatedAt ?? '')));
    closed.forEach((row, i) => {
      const doc = data.docs[docPath(row.id)];
      if (doc.section !== DONE_SECTION) moved.push(numberOf(row));
      if (doc.section !== DONE_SECTION || doc.order !== i + 1 || doc.sectionOrder !== doneOrder) {
        Object.assign(doc, { section: DONE_SECTION, sectionOrder: doneOrder, order: i + 1 });
      }
    });
    for (const row of rows) {
      const raw = data.docs[docPath(row.id)];
      for (const system of systemsOf(raw).length ? systemsOf(raw) : [null]) {
        const doc = lens(raw, system);
        if (isClosed(doc) || !isObject(doc.claim) || liveClaim(doc, Date.parse(stamp))) continue;
        const by = doc.claim.by;
        endAttempt(doc, doc.claim.until, workedSince(doc, by) ? 'partial' : 'none', 'its time ran out');
        doc.claim = null;
        if (doc.status === 'in_progress') doc.status = 'todo';
        raw.updatedAt = stamp;
        const logged = new Set(raw.log ?? []);
        appendLog(raw, 'coordinator', `released${system ? ` on ${system}` : ''}: ${by}'s lease ran out; back on the list`, stamp);
        tagLog(raw, logged, system);
        freed.push(numberOf(row));
      }
      syncSystems(raw);
    }
    return { moved, freed };
  });
}

/// Ready rows nobody holds, best first, each with a brief the top chat gives one sub-agent.
/// The sub-agent's name is its task number ("t012"); it passes it as `agent` on every call.
class AssignmentChanged extends Error {}

/// The owner's answer that keeps background workers off a task they could not finish.
export const SPLIT = 'Leave it for a chat to split up';
/// May a background worker take this ready task at all?
const takeable = (r) => !(systemsOf(r).length && !r.system) // for other systems than this computer's
  && !nextTry(r)?.stop && !resting(r) && r.decision?.answer !== SPLIT
  && (!r.stopped || r.stopped.resumed || r.startRequested);
/// Is there a task left that non-stop work on this computer would take?
export const workWaits = (key) => candidates(rowsOf(key, { name: 'coordinator' }).rows.map((r) => ({ ...r, triaged: true })), 1, undefined, takeable, true).length > 0;

/// Automatic workers can take one row at a time. Manual claims count against
/// the limit. A stopped task stays out of the queue until Start or an explicit new claim.
export function assignReady(key, by, { effort, limit = 8, startOnly = false } = {}) {
  if (!sessionOf(by)) throw new Error('Automatic assignments require a session.');
  if (!Number.isInteger(limit) || limit < 1 || limit > 8) throw new Error('Invalid agent limit.');
  const select = (data, all) => {
    const nonStop = isNonStop(data);
    // While the owner is away, new tasks of theirs count as looked at.
    const rows = nonStop ? all.map((r) => (r.source === 'owner' && !r.triaged ? { ...r, triaged: true } : r)) : all;
    const meta = data.docs['meta/summary'];
    if (meta?.dispatchPaused === true) return;
    const cap = Number.isInteger(meta?.dispatchLimit) ? Math.max(1, Math.min(8, meta.dispatchLimit)) : 4;
    const busy = rows.filter(r => !isClosed(r) && liveClaim(r));
    if (busy.length >= Math.min(limit, cap) || busy.some(r => holds(r.claim, by))) return;
    const eligible = r => (!startOnly || nonStop || r.startRequested === true) && takeable(r) && r.stopped?.session !== sessionOf(by);
    return candidates(rows, 1, effort, eligible, true)[0];
  };
  // Avoid rewriting an idle board on every poll.
  const { data, rows } = rowsOf(key, by);
  const next = select(data, rows);
  if (!next) return null;
  try {
    return claimRow(key, next.id, by, { effort, dispatch: select, note: 'assigned by coordinator' });
  } catch (err) {
    if (err instanceof AssignmentChanged) return null;
    throw err;
  }
}

const filesOf = (row) => (Array.isArray(row.files) ? row.files : [])
  .map((f) => String(f).trim().replace(/\\/g, '/').toLowerCase().replace(/\/{2,}/g, '/').replace(/\/\.\//g, '/').replace(/^(\.\/)+/, '').replace(/\/+$/, '')).filter(Boolean);
const overlaps = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
/// The task somebody else is on that changes one of the same files, or undefined.
export const clashOf = (row, rows, by) => rows.find((r) => r.id !== row.id && !isClosed(r) && liveClaim(r) && !holds(r.claim, by) && filesOf(r).some((f) => filesOf(row).some((g) => overlaps(f, g))));

function candidates(rows, max, effort, eligible = () => true, exclusive = false) {
  const nobody = { name: 'coordinator', session: 'coordinator' };
  // Sub-agents run side by side only on rows that touch different files (rows without files are
  // taken one at a time), so they never edit the same file at once.
  const uncertain = f => f === '.' || f.split('/').includes('..') || /[*?]/.test(f);
  const busy = new Set(rows.filter((r) => !isClosed(r) && liveClaim(r)).flatMap(filesOf));
  let unknownTaken = rows.some((r) => !isClosed(r) && liveClaim(r) && !filesOf(r).length);
  const picked = [];
  const ready = readyRows(rows, nobody, Date.now(), effort).filter(r => !liveClaim(r) && eligible(r));
  for (const row of ready) {
    if (picked.length >= max) break;
    const files = filesOf(row);
    if (exclusive && (unknownTaken || [...busy].some(uncertain) || ((!files.length || files.some(uncertain)) && busy.size))) continue;
    if (!files.length) { if (unknownTaken) continue; unknownTaken = true; } else if (files.some((f) => [...busy].some((b) => overlaps(f, b)))) continue;
    files.forEach((f) => busy.add(f));
    picked.push(row);
  }
  return picked;
}

export function briefsFor(rows, { max = 4, label = 'the to-do list', key = 'list' } = {}) {
  const picked = candidates(rows, max, undefined, takeable);
  const cli = `node "${HERE.split('\\').join('/').replace(/\/server$/, '')}/bin/todo.mjs" ${key}`;
  return picked.map((row) => {
    const no = numberOf(row);
    const agent = `t${no}`;
    const again = nextTry(row), effort = again?.effort ?? effortFor(row), need = NEEDS[row.toolHint?.need];
    // The sub-agent works the sub-board this brief was made for, whatever computer it runs on.
    const on = row.system ? `, system: "${row.system}"` : '';
    const cliOn = row.system ? ` --system "${row.system}"` : '';
    const prompt = [
      `Agent effort: ${effort}. Pace: ${row.pace || 'normal'}.${validDate(row.deadline) ? ' Deadline: ' + row.deadline + '.' : ''}`,
      ...(row.releaseStage ? [`Release step: ${row.releaseStage}`] : []),
      `You work row ${no} "${row.title}" of ${label}, and only that row. Use the todoboard MCP tools and pass agent: "${agent}"${on} on every call.`,
      `1. todo_claim row "${no}"${on}. If it is refused, reply "${no} not started: <reason>" and stop.`,
      `2. todo_get row "${no}": read Done when, Verify, Files, Not part of this, the owner's notes and the log.`,
      ...(again?.advice ? [`This is try ${again.n}. ${again.advice}`] : []),
      `Before you start: would a ready-made tool give the right answer sooner? First a program on this computer or a tool you already have, else todo_tools find${need ? ` need "${row.toolHint.need}" (${need.what})` : ''}. Never install one yourself.${row.handbookHint?.page ? ` ${hintLine(row.handbookHint)}` : ''}`,
      '3. Do the work. Touch only what the row needs; another sub-agent may be working on another row beside you. After each step that matters, todo_update with a short log line.',
      '4. Run the row\'s Verify (or the closest real check) and fix until it passes. Once it passes, do not check it again: hand the result in. Only a right answer that is handed in counts.',
      `5. todo_finish row "${no}" with evidence: what you ran and what it showed.`,
      'If you need the owner: todo_ask with options and the one you recommend, go on with what you can, and if nothing can go on, todo_claim release:true with a handoff note.',
      `If the todoboard tools are missing or older (no "agent" argument), use the command line instead: ${cli} claim ${no} --by ${agent}${cliOn}, then get ${no}${cliOn}, log ${no} --by ${agent}${cliOn} "...", finish ${no} --by ${agent}${cliOn} --evidence "...".`,
      'Never merge, publish, push, send or buy anything: those need the owner in chat.',
      `Last, reply to the top chat in at most three lines: "${no} done | asked | stopped", the evidence or the question, and anything the owner should know.`,
    ].join('\n');
    return { no, id: row.id, title: row.title, agent, effort, prompt };
  });
}

/// The coordinator's whole report, as the MCP tool and the command-line tool both print it.
export function coordinate(key, { max = 4, cleanup = true, since, by } = {}) {
  const tidied = cleanup ? cleanupBoard(key) : { moved: [], freed: [] };
  const { data, rows } = rowsOf(key, by ?? {});
  const label = config().projects.find((p) => p.key === key)?.label ?? key;
  const from = since ?? new Date(Date.now() - 6 * 3600000).toISOString();
  const forYou = ownerQueue(rows);
  const events = eventsSince(rows, from);
  const paused = isPaused(data);
  const working = rows.filter((r) => !isClosed(r) && liveClaim(r)).length, limit = data.docs['meta/summary']?.dispatchLimit;
  const free = Number.isInteger(limit) ? Math.max(0, limit - working) : max; // the owner's limit counts for every way of starting work
  const briefs = paused ? [] : briefsFor(rows, { max: Math.min(max, free), label: `the "${label}" board`, key });
  const out = [boardLine(rows, by)];
  const tries = statsLine(rowList(data));
  if (tries) out.push(tries);
  if (isNonStop(data)) out.push('NON-STOP is on: go on until every task is done; questions wait on the page while other tasks go on.');
  out.push(forYou.length ? `FOR YOU (${forYou.length}): put these in front of the owner` : 'FOR YOU: nothing waits on the owner.', ...forYou.map((l) => `  ${l}`));
  out.push(events.length ? `SINCE LAST LOOK (${from.slice(0, 16)}):` : `SINCE LAST LOOK (${from.slice(0, 16)}): no news.`, ...events.map((l) => `  ${l}`));
  const cleaned = [tidied.moved.length ? `moved ${tidied.moved.join(', ')} to Done` : '', tidied.freed.length ? `freed lapsed claims on ${tidied.freed.join(', ')}` : ''].filter(Boolean);
  if (cleaned.length) out.push(`CLEANED: ${cleaned.join('; ')}`);
  if (briefs.length) {
    out.push(`START NOW (${briefs.length}): one background sub-agent per row (subagent_type "todo-worker"; rows that share files wait for a later round), named by its task number, with the brief as its prompt. Before a changed row is committed, have todo-reviewer check it:`);
    for (const b of briefs) out.push(`--- ${b.no} ${b.title} (agent ${b.agent})`, b.prompt);
  } else out.push(paused ? `START NOW: nothing. ${PAUSED}` : free ? 'START NOW: nothing is ready for a new sub-agent.' : `START NOW: nothing. ${working} ${working === 1 ? 'task is' : 'tasks are'} being worked on, which is the owner\'s limit.`);
  const stuck = rows.filter((r) => !isClosed(r) && !liveClaim(r) && !openQuestion(r) && nextTry(r)?.stop);
  if (stuck.length) out.push(`STUCK (${stuck.length}): tried several times without a right answer. Do not start them again as they are: have todo-architect split them, or ask the owner (todo_ask):`, ...stuck.map((r) => `  ${numberOf(r)} ${r.title}: ${nextTry(r).advice}`));
  return out.join('\n');
}

/// Flow charts. `chart.steps[].rows` may name rows by number or id; they are stored as ids.
export function setChart(key, chart, { by } = {}) {
  const { file } = findList(key);
  return transact(file, (data) => {
    const rows = rowList(data);
    const steps = Array.isArray(chart?.steps) ? chart.steps.map((step) => {
      if (!isObject(step) || !Array.isArray(step.rows)) return step;
      const ids = step.rows.map((ref) => {
        const row = lookup(rows, ref);
        if (!row) throw new Error(`Step ${step.id}: no row ${ref}`);
        return row.id;
      });
      return { ...step, rows: ids };
    }) : chart?.steps;
    const stored = { ...chart, steps, updatedAt: now(), ...(by ? { by: nameOf(by) } : {}) };
    writeInto(data, data.docs['meta/summary'] ? 'update' : 'set', 'meta/summary', { charts: { [chart?.id]: stored } });
    return stored;
  });
}

export function removeChart(key, id) {
  const { file } = findList(key);
  return transact(file, (data) => {
    if (!data.docs['meta/summary']?.charts?.[id]) throw new Error(`No chart ${id}`);
    writeInto(data, 'update', 'meta/summary', { charts: { [id]: null } });
    return true;
  });
}

/// The charts as text: each step's share done, from the rows as `system` sees them.
export function chartText(key, id, by) {
  const { data, rows } = rowsOf(key, by ?? null);
  const all = rowsOf(key, null).rows;
  const charts = Object.values(data.docs['meta/summary']?.charts ?? {}).filter((c) => !id || c.id === id);
  if (id && !charts.length) throw new Error(`No chart ${id}`);
  if (!charts.length) return ['No flow charts. Make one with chart set (CLI) or todo_chart (MCP).'];
  return charts.flatMap((chart) => {
    const view = chart.system ? rowList(data, chart.system) : rows.length ? rows : all;
    return [...chartLines(chart, (rid) => view.find((r) => r.id === rid)), ''];
  }).slice(0, -1);
}
