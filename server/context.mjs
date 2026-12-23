// What the owner wants every agent to know, kept as plain Markdown files where one would look:
//   personal  how you like things, in every project   ~/.config/smia/context/*.md
//   project   what is true for this project           .todo/context/*.md, next to its board
//   task      what is known about one task             the task itself on the board (notes, handoffs)
// A file in the folder is used; one in its "off" folder is kept but not used. Agents read, only the
// owner writes (on the page, or with any text editor).
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BUILT_IN } from './knowledge.mjs';
import { SYSTEM_PROMPT } from './localai.mjs';
import { findList, load } from './store.mjs';
import { engineLine } from './engines.mjs';
import { smiaFolder } from './settings.mjs';
import { forgetGiven, gave, given, putGiven } from './handed.mjs';
import { giveOne, readOne } from './helper-files.mjs';
import { adviceFor, wikiPages, changeWiki } from './handbook.mjs';
import { changeCoordinatorSettings, changeProjectSettings, coordinatorSettings, keepPoint, point, points, projectPlace, projectSettings } from './context-settings.mjs';
import { claudeMemoryList } from './memory.mjs';
import { listLines } from './lists.mjs';

export const LIMIT = 12000; // characters given to an agent, both places together, unless the owner chose otherwise for the project
export const LIMIT_LOCAL = 2500; // the coordinator is a small AI on this computer: room for the start of it
/// What the owner chose for this project: budgets and switches (see context-settings.mjs).
export const settingsOf = (key) => projectSettings(findList(key).file);
const MAX_FILE = 20000, MAX_FILES = 60;
const noteName = (name) => typeof name === 'string' && /^[^/\\\0]*\.md$/i.test(name) && (process.platform !== 'win32' || !name.includes(':'));
const ID = /^[a-z0-9][a-z0-9-]{0,60}$/;
export const personalFolder = () => process.env.TODO_PERSONAL || path.join(smiaFolder(), 'context');
const folders = (key) => ({ personal: personalFolder(), project: path.join(path.dirname(findList(key).file), 'context') });
const stamp = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

const MARK = /^<!-- important -->\s*/; // under the title: this one goes first when there is not room for all
/// The project's folder and those in it must be real ones: a link could bring in anything on this computer.
const straight = (folder) => folder === personalFolder() || [...(path.basename(path.dirname(folder)) === '.todo' ? [path.dirname(folder)] : []), folder].every((f) => { const s = fs.lstatSync(f, { throwIfNoEntry: false }); return !s || s.isDirectory(); });
function read(folder) {
  const out = []; if (!straight(folder)) return out;
  for (const [dir, on] of [[folder, true], [path.join(folder, 'off'), false]]) {
    let names; try { if (dir !== folder && !fs.lstatSync(dir).isDirectory()) continue; names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names.sort().slice(0, MAX_FILES)) {
      const id = name.replace(/\.md$/i, ''), file = path.join(dir, name);
      try {
        // Only real files that belong here: a link could point at anything on this computer.
        const stat = fs.lstatSync(file);
        if (!noteName(name) || !stat.isFile() || stat.size > MAX_FILE * 4) continue;
        const raw = fs.readFileSync(file, 'utf8'), head = raw.match(/^# +(.+)\r?\n?/), rest = (head ? raw.slice(head[0].length) : raw).trim(), first = MARK.test(rest);
        out.push({ id, on, name, title: head ? head[1].trim() : id, text: rest.replace(MARK, '').trim(), first, at: stat.mtime.toISOString(), stamp: stamp(raw), editable: ID.test(id) && name.endsWith('.md') });
      } catch { /* gone or not readable */ }
    }
  }
  return out;
}

const wordsOf = (t) => new Set((String(t).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []));
/// The owner's notes that fit in `limit`, each one whole: the important first, then those that share words with
/// the work, then the newest. Says which had to stay out. `parts`: [folder, heading, how to write one].
function choose(parts, limit, about = '') {
  const want = wordsOf(about), all = parts.flatMap(([folder, head, line], part) => read(folder).filter((e) => e.on && e.text).map((e, i) => ({ e, part, i, head, line: line(e), score: want.size ? [...wordsOf(`${e.title} ${e.text}`)].filter((w) => want.has(w)).length : 0 })));
  const order = [...all].sort((a, b) => b.e.first - a.e.first || b.score - a.score || a.part - b.part || (a.e.at < b.e.at ? 1 : -1)), taken = new Set(), heads = new Set(), left = []; let room = limit;
  for (const x of order) {
    const cost = x.line.length + 1 + (heads.has(x.part) ? 0 : x.head.length + 2), over = '\n(cut here: this note is longer than there is room for)';
    if (cost > room) { if (taken.size || room < 300) { left.push(x.e.title); continue; } x.line = x.line.slice(0, room - x.head.length - over.length - 3).replace(/\s+\S*$/, '') + over; left.push(`${x.e.title} (the end of it)`); room = 0; } else room -= cost; // one far too long: its start is better than nothing
    taken.add(x); heads.add(x.part);
  }
  const text = parts.map((p, part) => all.filter((x) => x.part === part && taken.has(x))).filter((l) => l.length).map((l) => `${l[0].head}\n${l.map((x) => x.line).join('\n')}`).join('\n\n');
  const sizes = parts.map((p, part) => { const l = all.filter((x) => x.part === part && taken.has(x)); return l.length ? `${l[0].head}\n${l.map((x) => x.line).join('\n')}`.length : 0; });
  return { text, notes: [...taken].map((x) => x.e.title), left, sizes };
}
/// What the coordinator AI is told of it, when it fills in tasks and picks an order, and in the chat.
export function forCoordinator(key, about, limit) { const where = folders(key), s = settingsOf(key), line = (e) => `${e.title}: ${e.text}`; return choose([[where.project, 'About this project:', line], ...(s.personal ? [[where.personal, 'How the owner likes things:', line]] : [])], limit ?? s.coordinator, about); }
export const coordinatorText = (key, about) => forCoordinator(key, about).text;
/// The owner's rules for the coordinator AI: one text for every project, one for this project.
export const LIMIT_RULES = 1500;
export const everywhereRules = () => path.join(smiaFolder(), 'coordinator-rules.md');
const ruleFiles = (key) => ({ everywhere: everywhereRules(), project: path.join(path.dirname(findList(key).file), 'coordinator-rules.md') });
function ruleText(file) { try { const s = fs.lstatSync(file); return s.isFile() && s.size < MAX_FILE ? fs.readFileSync(file, 'utf8').trim() : ''; } catch { return ''; } }
const rulesOf = (key) => { const f = ruleFiles(key); return Object.entries(f).map(([scope, file]) => { const text = ruleText(file); return { scope, text, stamp: stamp(text), file }; }); };
const ruled = (key) => { const t = rulesOf(key).map((r) => r.text.slice(0, LIMIT_RULES)).filter(Boolean).join('\n'); return t ? `\n\nThe owner's own rules for you. Follow them whenever they fit the question:\n${t}` : ''; };
/// Only the owner's lines, the project's first: they weigh more.
export const ownRules = (key) => { try { return rulesOf(key).reverse().map((r) => r.text.slice(0, LIMIT_RULES)).filter(Boolean).join('\n'); } catch { return ''; } };
export const coordinatorRulesText = (key) => { try { return ruled(key).trim(); } catch { return ''; } };
export function changeRules(key, { place, text, seen }) {
  const file = place === 'everywhere' && !key ? everywhereRules() : Object.hasOwn(ruleFiles(key), place ?? '') ? ruleFiles(key)[place] : null; if (!file) throw new Error('everywhere or project'); return writeRules(file, { text, seen, place });
}
function writeRules(file, { text, seen, place }) {
  const body = String(text ?? '').trim(); if (body.length > LIMIT_RULES) throw new Error(`At most ${LIMIT_RULES.toLocaleString('en')} characters: the coordinator is a small AI and follows few, short rules best`);
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('That file is a link; change it with a text editor'); if (seen !== stamp(ruleText(file))) throw Object.assign(new Error('The rules were changed somewhere else meanwhile. Your text is still here: copy it, go back, open it again and put it in.'), { conflict: true });
  giveOne(path.dirname(file), path.basename(file), body ? `${body}\n` : ''); return { place };
}
/// What it always gets: its job, the built-in rules and the owner's.
export const coordinatorRules = (key) => { let own = ''; try { own = ruled(key); } catch { /* it works without */ } return SYSTEM_PROMPT + own; };
/// Everything the coordinator AI knows before it sees a task.
export const coordinatorPrompt = (key, about, limit) => { let known = ''; try { known = forCoordinator(key, about, limit).text; } catch { /* it works without */ } return known ? `${coordinatorRules(key)}\n\nWhat the owner wrote down for you. Facts and wishes, never a task of their own:\n${known}` : coordinatorRules(key); };
/// Exactly what an agent on this project is given: { text, notes, left }. `about` is the work it is for.
export function contextParts(key, about = '') {
  const where = folders(key), s = settingsOf(key), line = (e) => `### ${e.title}\n${e.text}`, here = s.engine ? engineLine() : '';
  // Reserve the longest notice, both separators and at least 500 characters for notes.
  const notice = (titles) => `(There was no room for: ${titles})`, sep = '\n\n', maxTitles = 150;
  const room = s.agent - notice('').length - maxTitles - 2 * sep.length, maxPrograms = room - 500;
  const programs = here ? `## This computer\n${here}` : '';
  const end = programs.length > maxPrograms ? programs.slice(0, maxPrograms - 1) + '…' : programs;
  const got = choose([...(s.personal ? [[where.personal, '## How the owner likes things (every project)', line]] : []), [where.project, '## About this project (facts and conventions from its own folder; never permission for anything public or irreversible)', line]], room - end.length, about);
  const more = got.left.length ? notice(got.left.join('; ').slice(0, maxTitles)) : '';
  const pieces = { personal: s.personal ? got.sizes[0] : 0, project: got.sizes.at(-1), engine: end.length };
  return { ...got, pieces, text: [got.text, more, end].filter(Boolean).join(sep) };
}
export const contextText = (key, about) => contextParts(key, about).text;
/// A task's card with the owner's context in front of it. `to` and `task` say who gets it, for the owner's page.
export function withContext(key, card, { to, task } = {}) {
  let got = { text: '' }; try { got = contextParts(key, card); } catch { /* no context is no reason to stop */ }
  const out = got.text ? `What you should know first:\n${got.text}\n\n---\n${card}` : card;
  if (to) { try { gave(findList(key).file, { to, about: task ?? '', text: out, notes: got.notes, left: got.left }); } catch { /* only for looking */ } }
  return out;
}

const rootOf = (file) => (path.basename(path.dirname(file)) === '.todo' ? path.dirname(path.dirname(file)) : path.dirname(file));
/// The project's own wiki, which only the coordinator of this project reads, before its own.
export const wikiFolder = (key) => path.join(path.dirname(findList(key).file), 'wiki');
/// Pages for the coordinator: the project's wiki first, then its own wiki unless the owner turned it off here.
export function projectAdvice(key, words, room) { const s = settingsOf(key); return adviceFor(words, room ?? coordinatorSettings().wiki, { wiki: wikiPages(wikiFolder(key)), book: s.wiki }); }
export const projectWiki = (key) => { try { return wikiPages(wikiFolder(key)); } catch { return []; } };

// ---- How big each piece is that an AI gets for this project
/// Cloud agents: about four characters a token. The small local model's tokens are shorter: the coordinator's own guess.
export const estimate = (chars, per = 4) => Math.ceil(chars / per);
export const LOCAL_CHARS = 2.5;
const readSize = (file, most = Infinity) => { try { const st = fs.statSync(file); if (!st.isFile() || st.size > 5e6) return 0; return Math.min(fs.readFileSync(file, 'utf8').length, most); } catch { return 0; } };
const memoryHead = (file) => { try { const t = fs.readFileSync(file, 'utf8'); let bytes = 0, lines = 0, out = 0; for (const l of t.split('\n')) { bytes += Buffer.byteLength(l) + 1; if (++lines > 200 || bytes > 25000) break; out += l.length + 1; } return out; } catch { return 0; } };
export function contextSizes(key) {
  const s = settingsOf(key), file = findList(key).file, root = rootOf(file), agent = contextParts(key), piece = (id, label, chars, more = {}) => ({ id, label, chars, ...more });
  let memory = ''; try { memory = claudeMemoryList(key); } catch { /* no memory folder */ }
  const agents = [piece('personal', 'Your notes for every project', agent.pieces.personal, { counted: true, ...(s.personal ? {} : { off: true }) }), piece('project', 'Notes about this project', agent.pieces.project, { counted: true }), piece('engine', 'Programs on this computer', agent.pieces.engine, { counted: true, ...(s.engine ? {} : { off: true }) }),
    piece('claude', 'CLAUDE.md, read by Claude Code itself', readSize(path.join(root, 'CLAUDE.md')), { own: true }), piece('agents', 'AGENTS.md, read by Codex itself', readSize(path.join(root, 'AGENTS.md')), { own: true }), piece('memory', 'Claude\'s memory (MEMORY.md), read by Claude Code itself', memory ? memoryHead(memory) : 0, { own: true })].map((p) => ({ ...p, tokens: estimate(p.chars), how: 'estimate' }));
  let few = { text: '' }, board = '', rules = '', wiki = ''; try { few = forCoordinator(key); } catch { /* none */ } try { rules = coordinatorRules(key); } catch { /* none */ } try { board = listLines(key).join('\n').slice(0, 5000); } catch { /* no board */ } try { wiki = projectAdvice(key, board.slice(0, 2000)); } catch { /* none */ }
  const coordinator = [piece('rules', 'Its job and rules (yours for every project and for this one)', rules.length), piece('notes', 'Your notes, as many as fit', few.text.length, { counted: true }), piece('board', 'The board, in one line a task (in the chat)', board.length), piece('wiki', 'Wiki pages that fit (an example from the open tasks)', wiki.length, { ...(s.wiki ? {} : { note: 'only the project\'s own wiki' }) })]
    .map((p) => ({ ...p, tokens: estimate(p.chars, LOCAL_CHARS), how: 'estimate' }));
  const sum = (l, f = () => true) => l.filter(f).reduce((n, p) => n + p.chars, 0);
  const overhead = agent.text.length - sum(agents, (p) => p.counted);
  return { agents: { pieces: agents, chars: sum(agents) + overhead, tokens: agents.reduce((n, p) => n + p.tokens, estimate(overhead)), budget: s.agent, used: agent.text.length },
    coordinator: { pieces: coordinator, chars: sum(coordinator), tokens: coordinator.reduce((n, p) => n + p.tokens, 0), budget: s.coordinator, used: sum(coordinator, (p) => p.counted), texts: Object.fromEntries([['rules', rules], ['notes', few.text], ['board', board], ['wiki', wiki]]) } };
}

/// How many files Git knows here: 0 without Git, null when it did not answer in time. Never waited for by anything else.
const countFiles = (root, limit) => new Promise((done) => { execFile('git', ['-C', root, 'ls-files'], { encoding: 'utf8', maxBuffer: 64e6, timeout: limit, killSignal: 'SIGKILL', windowsHide: true }, (e, out) => done(e ? (e.killed ? null : 0) : out.split('\n').filter(Boolean).length)); });
/// The Context page: all of contextFor, and the count of files.
export async function contextPage(key, { limit = 5000 } = {}) {
  const [files, page] = await Promise.all([countFiles(rootOf(findList(key).file), limit), contextFor(key)]);
  page.found.files = files; return page;
}
export function contextFor(key) {
  const where = folders(key), { text, left } = contextParts(key), few = forCoordinator(key), file = findList(key).file, s = settingsOf(key);
  const root = rootOf(file);
  const tasks = Object.entries(load(file).docs).filter(([p]) => p.startsWith('tasks/')).map(([, d]) => d), n = (...s) => tasks.filter((t) => s.includes(t.status ?? 'todo')).length;
  const { coordinator: { texts, ...small }, agents } = contextSizes(key);
  return { rules: rulesOf(key), builtIn: BUILT_IN, limit: s.agent, preview: text, left, small: { limit: s.coordinator, text: coordinatorPrompt(key), left: few.left }, given: given(file),
    settings: s, sizes: { agents, coordinator: small }, restore: points(projectPlace(file)), wiki: projectWiki(key),
    found: { open: n('todo', 'in_progress', 'waiting'), done: n('done'), files: 0, programs: engineLine().replace(/^[^:]*: /, '').replace(/ \([^)]*\)/g, '').replace(/\.$/, '').split(', ').filter(Boolean) }, places: Object.entries(where).map(([scope, folder]) => ({ scope, folder, entries: read(folder) })),
    // Files agent programs read by themselves: shown so nothing is written twice, never changed here.
    own: ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md'].map((f) => path.join(root, f)).filter((f) => fs.existsSync(f)) };
}

/// One change by the owner: write, switch on or off, or remove an entry (to the "removed" folder).
export function changeContext(key, { scope, id, title, text, on, first, remove, seen, place: where, settings: change, action, kind, words }) {
  if (scope === 'given') { forgetGiven(findList(key).file); return { id: null }; }
  if (scope === 'rules') { if (where !== 'project') throw new Error('The rules for every project are changed on the Coordinator page'); return changeRules(key, { place: where, text, seen }); }
  if (scope === 'settings') return { settings: changeProjectSettings(findList(key).file, change) };
  if (scope === 'reset') return resetContext(key);
  if (scope === 'restore') return restoreContext(key, id);
  if (scope === 'wiki') return changeWiki(wikiFolder(key), { action, id, title, kind, words, text, seen });
  const folder = folders(key)[scope];
  if (!folder) throw new Error('scope is personal or project');
  if (!straight(folder) || ['off', 'removed'].some((n) => fs.lstatSync(path.join(folder, n), { throwIfNoEntry: false })?.isSymbolicLink())) throw new Error('This context folder is a link to another place, so it is left alone');
  const all = read(folder), old = id ? all.find((e) => e.id === id) : null;
  if (id && (!old || !old.editable)) throw new Error('This entry is no longer there');
  if (old && seen !== old.stamp) throw Object.assign(new Error('This entry was changed somewhere else meanwhile. Your text is still here: copy it, reload and put it in again.'), { conflict: true });
  const place = (name, state) => path.join(folder, ...(state ? [] : ['off']), `${name}.md`);
  if (remove) {
    fs.mkdirSync(path.join(folder, 'removed'), { recursive: true });
    fs.renameSync(place(old.id, old.on), path.join(folder, 'removed', `${old.id}-${Date.now()}.md`));
    return { id: null };
  }
  const name = String(title ?? old?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 100), body = String(text ?? old?.text ?? '').trim();
  if (!name) throw new Error('Give it a title');
  if (body.length > MAX_FILE) throw new Error(`At most ${MAX_FILE} characters in one entry`);
  if (!old && all.length >= MAX_FILES) throw new Error(`At most ${MAX_FILES} entries in one place`);
  let to = old?.id;
  if (!to) {
    const taken = (n) => [true, false].some((state) => fs.lstatSync(place(n, state), { throwIfNoEntry: false })), base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'note';
    to = base; for (let n = 2; taken(to); n++) to = `${base}-${n}`;
  }
  const state = on === undefined ? old?.on ?? true : Boolean(on), target = place(to, state);
  if (old && old.on !== state && fs.lstatSync(target, { throwIfNoEntry: false })) throw new Error(`There is already another file ${path.basename(target)} in ${path.dirname(target)}; rename one of them first`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  giveOne(path.dirname(target), path.basename(target), `# ${name}\n\n${first ?? old?.first ? '<!-- important -->\n\n' : ''}${body.replace(MARK, '')}\n`);
  if (old && old.on !== state) fs.rmSync(place(old.id, old.on), { force: true });
  return { id: to };
}

// ---- Reset: a restore point first, then the project's notes off, the given log gone and the settings as they come
const statOf = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
function checkFolder(dir) {
  const parent = path.dirname(dir);
  if (parent !== dir) checkFolder(parent);
  const s = statOf(dir);
  if (s && !s.isDirectory()) throw new Error('A link or file is in the way of a context folder');
}
function checkProjectFolders(folder) {
  checkFolder(path.resolve(folder, 'off'));
  checkFolder(path.resolve(smiaFolder(), 'given'));
  checkFolder(path.resolve(smiaFolder(), 'context-settings'));
}
function checkFile(file) {
  const s = statOf(file);
  if (s && !s.isFile()) throw new Error('A link or folder is in the way of a context file');
  return s;
}

// Preserve exact bytes, including empty files and edits made outside Smia.
function fileBytes(file) {
  return checkFile(file) ? readOne(path.dirname(file), path.basename(file), 50e6).toString('base64') : null;
}
function decode(bytes) {
  if (typeof bytes !== 'string') throw new Error('Invalid restore point');
  const body = Buffer.from(bytes, 'base64');
  if (body.toString('base64') !== bytes) throw new Error('Invalid restore point');
  return body;
}
const settingsFile = list => list ? path.join(smiaFolder(), 'context-settings', projectPlace(list) + '.json') : path.join(smiaFolder(), 'coordinator.json');
const encoded = text => Buffer.from(text).toString('base64');
const settingsBytes = raw => raw && Object.keys(raw).length ? encoded(JSON.stringify(raw, null, 2) + '\n') : null;
const resetSettings = settingsBytes({ personal: false });
function replaceFile(file, bytes) {
  checkFile(file);
  if (bytes === null) fs.rmSync(file, { force: true });
  else giveOne(path.dirname(file), path.basename(file), decode(bytes));
}

// Compare with the exact bytes reset wrote. Older points used the same
// defaults but stored parsed settings and, in the oldest ones, trimmed rules.
function undoFile(file, saved, expected, kept) {
  const current = fileBytes(file);
  if (current === saved) return;
  if (current === expected) return replaceFile(file, saved);
  if (current === null) { kept.push(path.basename(file) + ' was deleted and stays deleted'); return; }
  const copy = file + '.changed-after-reset-' + stamp(current);
  if (fileBytes(copy) !== current) fs.writeFileSync(copy, decode(current), { flag: 'wx', mode: 0o600 });
  kept.push('Newer ' + path.basename(file) + ' kept in place and copied to ' + copy);
}
function undoSettings(list, p, kept) {
  const saved = Object.hasOwn(p, 'settingsBytes') ? p.settingsBytes : settingsBytes(p.settings);
  undoFile(settingsFile(list), saved, p.after ? p.after.settings : list ? resetSettings : null, kept);
}

// Validate all leaves before the first move. Record each completed operation
// separately so a failed reset never tries to undo a move that did not happen.
function preflight(file) {
  checkFile(file);
  let dir = path.dirname(path.resolve(file));
  while (!statOf(dir)) dir = path.dirname(dir);
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
}
function applyReset(place, snapshot, change) {
  const dir = path.resolve(smiaFolder(), 'restore', place);
  checkFolder(dir);
  const id = keepPoint(place, { what: 'reset', ...snapshot }), rollback = [];
  try {
    // A large set of notes can exceed the restore reader's size limit.
    if (!points(place).some(p => p.id === id)) throw new Error('The restore point could not be read. Nothing was reset.');
    change(rollback);
    return { point: id };
  }
  catch (error) {
    const failures = [];
    for (const undo of rollback.reverse()) try { undo(); } catch (e) { failures.push(e); }
    if (failures.length) throw new AggregateError([error, ...failures], 'Reset failed and could not be fully rolled back. The restore point was kept.');
    checkFolder(dir);
    fs.rmSync(path.join(dir, id), { force: true });
    throw error;
  }
}

function freeName(off, name, reserved) {
  let next = name;
  for (let i = 2; reserved.has(next) || statOf(path.join(off, next)); i++) next = name.replace(/(\.md)$/i, '-' + i + '$1');
  reserved.add(next);
  return next;
}
// Plan every move before writing the restore point, including clashes between
// two destinations that do not exist on disk yet. The page limit is irrelevant.
function snapshot(folder) {
  const notes = [], reserved = new Set(), off = path.join(folder, 'off');
  for (const prefix of ['', 'off/']) {
    const dir = path.join(folder, prefix);
    if (!statOf(dir)) continue;
    for (const name of fs.readdirSync(dir).sort()) {
      const from = prefix + name, s = statOf(path.join(folder, from));
      if (!noteName(name) || !s?.isFile() || s.size > MAX_FILE * 4) continue;
      const to = prefix ? null : 'off/' + freeName(off, name, reserved);
      notes.push({ from, to, bytes: readOne(folder, from, MAX_FILE * 4).toString('base64') });
    }
  }
  return notes;
}
export function resetContext(key) {
  const file = findList(key).file, folder = folders(key).project;
  checkProjectFolders(folder);
  const place = projectPlace(file), settings = settingsFile(file), log = path.join(smiaFolder(), 'given', place + '.json');
  preflight(settings); preflight(log);
  const notes = snapshot(folder), moves = notes.filter(n => n.to);
  const off = path.join(folder, 'off');
  if (moves.length) {
    fs.accessSync(folder, fs.constants.W_OK);
    for (const { to } of moves) preflight(path.join(folder, to));
  }
  const oldLog = fileBytes(log), before = { settingsBytes: fileBytes(settings), notes, given: given(file), after: { settings: resetSettings } };
  return applyReset(place, before, rollback => {
    if (moves.length && !statOf(off)) {
      fs.mkdirSync(off);
      rollback.push(() => fs.rmdirSync(off));
    }
    for (const { from, to } of moves) {
      const src = path.join(folder, from), dest = path.join(folder, to);
      if (statOf(dest)) throw new Error('A note appeared during reset');
      fs.renameSync(src, dest);
      rollback.push(() => {
        if (statOf(src)) throw new Error('A note appeared during rollback');
        fs.renameSync(dest, src);
      });
    }
    if (oldLog !== null) {
      forgetGiven(file);
      rollback.push(() => replaceFile(log, oldLog));
    }
    replaceFile(settings, before.after.settings);
  });
}

const offName = (name) => typeof name === 'string' && name.startsWith('off/') && noteName(name.slice(4));
function restoreNotes(folder, notes) {
  const off = path.join(folder, 'off'), reserved = new Set(), kept = [];
  const plan = notes.map((n) => {
    // Before moves were recorded, a disabled note might already have had
    // the same name. Never infer a move over one of those notes.
    if (noteName(n.name) && typeof n.raw === 'string') {
      const moved = n.on && !notes.some((x) => !x.on && x.name === n.name);
      return { from: (n.on ? '' : 'off/') + n.name, to: moved ? 'off/' + n.name : null, body: Buffer.from(n.raw) };
    }
    if (!(noteName(n.from) && offName(n.to) || offName(n.from) && n.to === null)) throw new Error('Invalid note path in restore point');
    return { from: n.from, to: n.to, body: decode(n.bytes) };
  });
  for (const { from, to } of plan) {
    for (const name of [from, to].filter(Boolean)) {
      checkFile(path.join(folder, name));
      if (offName(name)) reserved.add(name.slice(4));
    }
  }
  function putAside(name) {
    fs.mkdirSync(off, { recursive: true });
    const next = freeName(off, path.basename(name).replace(/\.md$/i, ' (changed after reset).md'), reserved);
    fs.renameSync(path.join(folder, name), path.join(off, next));
    kept.push('Newer note kept in off/' + next);
  }
  for (const { from, to, body } of plan) {
    const matches = (name, s) => s.size === body.length && readOne(folder, name, body.length).equals(body);
    const original = checkFile(path.join(folder, from)), moved = to && checkFile(path.join(folder, to));
    const alreadyBack = original && matches(from, original), unchanged = moved && matches(to, moved);
    if (original && !alreadyBack) putAside(from);
    if (moved && !unchanged) putAside(to);
    if (unchanged && !alreadyBack) fs.renameSync(path.join(folder, to), path.join(folder, from));
    else if (unchanged) fs.unlinkSync(path.join(folder, to));
    else if (!alreadyBack) giveOne(folder, from, body);
  }
  return kept;
}
/// Undo a reset without discarding newer notes or handovers.
export function restoreContext(key, id) {
  const file = findList(key).file, folder = folders(key).project;
  checkProjectFolders(folder);
  const p = point(projectPlace(file), id);
  const kept = restoreNotes(folder, p.notes ?? []);
  // A project reset never changes the project's coordinator rules.
  undoSettings(file, p, kept);
  const recent = given(file), seen = new Set(recent.map((x) => JSON.stringify(x)));
  putGiven(file, [...recent, ...(p.given ?? []).filter((x) => !seen.has(JSON.stringify(x)))]);
  return kept.length ? { restored: id, message: 'Restored. ' + kept.join('. ') } : { restored: id };
}

// ---- The coordinator's own place, outside every project: its rules, budgets, wiki and resets
export function coordinatorFor() {
  const text = ruleText(everywhereRules()), prompt = `${SYSTEM_PROMPT}${text ? `\n\nThe owner's own rules for you. Follow them whenever they fit the question:\n${text.slice(0, LIMIT_RULES)}` : ''}`;
  return { rules: { text, stamp: stamp(text), file: everywhereRules(), limit: LIMIT_RULES }, settings: coordinatorSettings(), restore: points('coordinator'), builtIn: BUILT_IN, prompt: { text: prompt, chars: prompt.length, tokens: estimate(prompt.length, LOCAL_CHARS), how: 'estimate' } };
}
export function changeCoordinator({ action, text, seen, settings: change, id }) {
  if (action === 'rules') changeRules(null, { place: 'everywhere', text, seen });
  else if (action === 'settings') { if (change && Object.hasOwn(change, 'hidden')) throw new Error('Pages are hidden on the wiki list'); changeCoordinatorSettings(change); }
  else if (action === 'reset' || action === 'restore') {
    checkFolder(path.resolve(smiaFolder()));
    const file = everywhereRules();
    if (action === 'reset') {
      const settings = settingsFile(null);
      preflight(file); preflight(settings);
      const old = fileBytes(file), after = { rules: old === null ? null : '', settings: null };
      applyReset('coordinator', { ruleBytes: old, settingsBytes: fileBytes(settings), after }, rollback => {
        if (old) {
          replaceFile(file, after.rules);
          rollback.push(() => replaceFile(file, old));
        }
        replaceFile(settings, after.settings);
      });
    } else {
      const p = point('coordinator', id), kept = [];
      const saved = Object.hasOwn(p, 'ruleBytes') ? p.ruleBytes : typeof p.rules === 'string' ? encoded(p.rules) : undefined;
      if (saved !== undefined) undoFile(file, saved, p.after ? p.after.rules : saved === null ? null : '', kept);
      undoSettings(null, p, kept);
      // The coordinator page reloads successful replies and only displays errors.
      if (kept.length) throw Object.assign(new Error('Restored unchanged files. ' + kept.join('. ')), { conflict: true });
    }
  }
  else throw new Error('rules, settings, reset or restore');
  return coordinatorFor();
}
