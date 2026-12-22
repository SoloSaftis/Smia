// What the agent programs remember by themselves: their notes about a project and the instruction files
// they read in every session. The owner can read, change and remove them in Smia's settings.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findList } from './store.mjs';
import { smiaFolder } from './settings.mjs';

const MAX = 200000, stamp = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
const claudeHome = () => process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
/// Claude Code keeps notes per folder it was started in; the folders above the project count too.
const noteFolder = (folder) => path.join(claudeHome(), 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'), 'memory');
const rootOf = (key) => { const file = findList(key).file; return path.basename(path.dirname(file)) === '.todo' ? path.dirname(path.dirname(file)) : path.dirname(file); };
const LIST = 'MEMORY.md', isList = (f) => path.basename(f) === LIST;
/// The list Claude Code reads by itself at the start of every session in this project.
export const claudeMemoryList = (key) => path.join(noteFolder(rootOf(key)), LIST);
/// Where everything is: the project's own notes and rules, the rules for every project, and what Claude
/// noted while it worked in a folder above the project, outside any project.
function places(key) {
  const root = rootOf(key), home = os.homedir(), above = []; for (let f = path.dirname(root); (f === home || f.startsWith(home + path.sep)) && above.length < 8; f = path.dirname(f)) above.push(f);
  // Beside the two everyone knows, the ones the programs also look for; shown when they are there.
  const there = (l) => l.filter((r) => fs.lstatSync(r.file, { throwIfNoEntry: false })), folder = (d) => { try { return fs.readdirSync(d).filter((n) => /\.md$/i.test(n)).slice(0, 40).map((n) => ({ who: 'claude', more: n.replace(/\.md$/i, ''), file: path.join(d, n) })); } catch { return []; } };
  const rules = (claude, codex) => [{ who: 'claude', file: path.join(claude, 'CLAUDE.md') }, ...there([...(claude === root ? [{ who: 'claude', more: 'in the .claude folder', file: path.join(root, '.claude', 'CLAUDE.md') }, { who: 'claude', more: 'only on this computer', file: path.join(root, 'CLAUDE.local.md') }] : []), ...folder(claude === root ? path.join(root, '.claude', 'rules') : path.join(claude, 'rules'))]),
    { who: 'codex', file: path.join(codex, 'AGENTS.md') }, ...there([{ who: 'codex', more: 'instead of the one above', file: path.join(codex, 'AGENTS.override.md') }])];
  return { notes: noteFolder(root), rules: rules(root, root), everywhere: rules(claudeHome(), codexHome()), outside: above.map((folder) => ({ folder, notes: noteFolder(folder) })) };
}
function readFile(file) {
  try { const s = fs.statSync(file); if (!s.isFile() || s.size > MAX) return null; const text = fs.readFileSync(file, 'utf8'); return { file, text, stamp: stamp(text), at: s.mtime.toISOString() }; } catch { return null; }
}
/// A project's own file must lie in the project: a link in a downloaded one could point anywhere.
function own(key, file) { const root = fs.realpathSync(rootOf(key)); let at = file; for (;;) { let real; try { real = fs.realpathSync(at); } catch (e) { if (e.code !== 'ENOENT' || fs.lstatSync(at, { throwIfNoEntry: false })) return false; at = path.dirname(at); continue; } const r = path.relative(root, real); return !r.startsWith('..') && !path.isAbsolute(r); } }
const notes = (dir) => { try { return fs.readdirSync(dir).filter((n) => /^[^/\\]+\.md$/i.test(n)).sort((a, b) => (b === 'MEMORY.md') - (a === 'MEMORY.md') || a.localeCompare(b)).map((n) => path.join(dir, n)); } catch { return []; } };

const HEAD = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)*/, plain = (v) => v?.trim().replace(/^"(.*)"$/, '$1').replace(/\\"/g, '"'), short = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const lineFor = (file) => (l) => l.includes(`](${path.basename(file)})`), named = (dir, file) => readFile(path.join(dir, LIST))?.text.split('\n').find(lineFor(file))?.match(/\[([^\]]+)\]\([^)]*\)\s*(?:—|-|:)?\s*(.*)$/);
/// One note as a person reads it: its title from Claude's list, a line about it, and the words without the file's own head.
function noteOf(dir, file) {
  const e = readFile(file); if (!e) return null; const head = e.text.match(HEAD)?.[1] ?? '', field = (n) => plain(head.match(new RegExp(`^${n}:\\s*(.+)$`, 'm'))?.[1]), line = named(dir, file), slug = (field('name') ?? path.basename(file, '.md')).replace(/[-_]+/g, ' ');
  const body = e.text.replace(HEAD, '').trim(); return { file, title: short(line?.[1] ?? slug[0].toUpperCase() + slug.slice(1), 100), about: short(field('description') ?? line?.[2] ?? body, 200), body, stamp: e.stamp, at: e.at };
}
const allNotes = (dir) => notes(dir).filter((f) => !isList(f)).flatMap((f) => noteOf(dir, f) ?? []).sort((a, b) => (a.at < b.at ? 1 : -1));
const ruleOf = ({ who, more, file }, _, all) => ({ who, more, ...(who === 'codex' && !more && all?.some((r) => r.who === 'codex' && r.more && readFile(r.file)?.text.trim()) ? { unread: true } : {}), ...(readFile(file) ?? { file, text: '', stamp: '', locked: fs.existsSync(file) }) });
/// What Codex wrote down by itself, on versions that keep it as files. Its own to change; here only to read.
function codexNotes() { for (const n of ['memories_v2', 'memories']) { const d = path.join(codexHome(), n), all = notes(d).filter((f) => fs.lstatSync(f).isFile()).slice(0, 40).flatMap((f) => { const e = readFile(f); return e?.text.trim() ? [{ title: path.basename(f, '.md').replace(/[-_]+/g, ' '), text: e.text, at: e.at }] : []; }); if (all.length) return all; } return []; }

// ---- What is worth a look: found by plain comparing, nothing is changed by it
const READ_LINES = 200, READ_BYTES = 25000, CODEX_BYTES = 32768; // what the programs read at the start, by their makers' own pages
const bag = (t) => new Set(t.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
function check(dir, list, rules) {
  const out = [], index = readFile(path.join(dir, LIST)), skip = settled(), add = (kind, files, more = {}) => { const id = stamp(JSON.stringify([kind, files.map((f) => [f, list.find((n) => n.file === f)?.stamp])])); if (!skip.includes(id)) out.push({ id, kind, files, ...more }); };
  const all = notes(dir).filter((f) => !isList(f)); for (const f of all) if (!list.some((n) => n.file === f)) add('unreadable', [f], { name: path.basename(f) });
  if (index) {
    const lines = index.text.split('\n'), listed = lines.flatMap((l, i) => { const m = l.match(/\]\(([^)/\\]+\.md)\)/i); return m ? [{ file: path.join(dir, m[1]), i, l }] : []; }); let bytes = 0; const upTo = lines.findIndex((l) => (bytes += Buffer.byteLength(l) + 1) > READ_BYTES), end = Math.min(READ_LINES, upTo < 0 ? Infinity : upTo);
    const late = listed.filter((x) => x.i >= end && list.some((n) => n.file === x.file)); if (late.length) add('late', late.map((x) => x.file).slice(0, 20), { count: late.length });
    for (const x of listed) if (!fs.lstatSync(x.file, { throwIfNoEntry: false })) add('gone', [x.file], { name: x.l.match(/\[([^\]]+)\]/)?.[1] ?? path.basename(x.file) });
    for (const n of list) if (!listed.some((x) => x.file === n.file)) add('unlisted', [n.file]);
  } else for (const n of list) add('unlisted', [n.file]);
  const bags = list.map((n) => bag(`${n.title} ${n.body}`)); let pairs = 0;
  for (let i = 0; i < list.length && i < 300; i++) for (let j = i + 1; j < list.length && j < 300 && pairs < 10; j++) { const a = bags[i], b = bags[j]; if (Math.min(a.size, b.size) < 4) continue; let same = 0; for (const w of a) if (b.has(w)) same++; if (same / (a.size + b.size - same) > 0.7) { add('alike', [list[i].file, list[j].file]); pairs++; } }
  const codex = rules.filter((x) => x.who === 'codex' && !x.unread).reduce((n, x) => n + Buffer.byteLength(x.text), 0); if (codex > CODEX_BYTES) add('long', [rules.find((x) => x.who === 'codex' && !x.unread).file]);
  return out;
}
const settledFile = () => path.join(smiaFolder(), 'memory-checked.json');
function settled() { try { const l = JSON.parse(fs.readFileSync(settledFile(), 'utf8')); return Array.isArray(l) ? l : []; } catch { return []; } }

// ---- Earlier versions: what was changed or removed here can be brought back for 30 days
const DAYS = 30, kept = () => path.join(smiaFolder(), 'removed-memory');
function keep(entry) {
  const dir = kept(); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const n of fs.readdirSync(dir)) if (/^\d+-[a-f0-9]{8}\.json$/.test(n) && Date.now() - parseInt(n, 10) > DAYS * 864e5) fs.rmSync(path.join(dir, n), { force: true });
  fs.writeFileSync(path.join(dir, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`), JSON.stringify(entry), { mode: 0o600 });
}
function earlier(files) {
  let names; try { names = fs.readdirSync(kept()).filter((n) => /^\d+-[a-f0-9]{8}\.json$/.test(n)); } catch { return []; }
  return names.sort().reverse().flatMap((id) => { try { const e = JSON.parse(fs.readFileSync(path.join(kept(), id), 'utf8')); return typeof e.file === 'string' && files(e.file) ? [{ id, ...e, at: new Date(parseInt(id, 10)).toISOString() }] : []; } catch { return []; } }).slice(0, 30);
}
export function memoryFor(key) {
  const p = places(key), list = allNotes(p.notes), rules = p.rules.map((r) => (own(key, r.file) ? r : { ...r, blocked: true })).map((r, i, all) => (r.blocked ? { who: r.who, more: r.more, file: r.file, text: '', stamp: '', locked: true } : ruleOf(r, i, all)));
  return { notes: list, folder: p.notes, rules, everywhere: p.everywhere.map(ruleOf), outside: p.outside.map((o) => { const l = allNotes(o.notes); return { folder: o.folder, notes: l, look: check(o.notes, l, []) }; }).filter((o) => o.notes.length), takesNotes: takesNotes(key), look: check(p.notes, list, rules), codex: codexNotes(),
    earlier: earlier((f) => known(p, f)).map(({ line, ...e }) => e) };
}
/// One of the places above: a note's folder, or a rule file.
const known = (p, f) => [p.notes, ...p.outside.map((o) => o.notes)].some((d) => path.dirname(f) === d && /^[^/\\]+\.md$/i.test(path.basename(f)) && !isList(f)) || [...p.rules, ...p.everywhere].some((r) => r.file === f);
/// Whether Claude writes notes by itself in this project: its own setting, in the project's private settings file.
const localSettings = (key) => path.join(rootOf(key), '.claude', 'settings.local.json');
export function takesNotes(key) { try { return JSON.parse(fs.readFileSync(localSettings(key), 'utf8'))?.autoMemoryEnabled !== false; } catch { return true; } }
function setNotes(key, on) {
  const file = localSettings(key); if (!own(key, file)) throw new Error('This project\'s settings are a link to another place, so they were left alone'); let all = {}; if (fs.existsSync(file)) try { all = JSON.parse(fs.readFileSync(file, 'utf8')); if (!all || typeof all !== 'object' || Array.isArray(all)) throw 0; } catch { throw new Error(`${file} cannot be read, so it was left alone`); }
  if (on) delete all.autoMemoryEnabled; else all.autoMemoryEnabled = false; put(file, `${JSON.stringify(all, null, 2)}\n`);
}
/// The list of notes; one that is there but cannot be read is never written over.
function listText(list) { const had = readFile(list); if (!had && fs.lstatSync(list, { throwIfNoEntry: false })) throw new Error('Claude\'s list of notes (MEMORY.md) is too long or cannot be read, so nothing was changed'); return had?.text ?? ''; }
/// A new note of the owner's for one project, with its line in the list Claude reads.
function addNote(key, { title, about, text }) {
  const one = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), name = one(title, 100); if (!name) throw new Error('Give the note a title'); if (typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > MAX) throw new Error('Write what should be remembered');
  const dir = noteFolder(rootOf(key)), base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'note'; let file, n = 1; do file = path.join(dir, `${base}${n > 1 ? `-${n}` : ''}.md`); while (n++ < 1000 && (fs.existsSync(file) || /^memory\.md$/i.test(path.basename(file))));
  const list = path.join(dir, LIST), had = listText(list), line = one(about, 200) || one(text, 120); put(file, /^---\n/.test(text) ? text : `---\nname: ${path.basename(file, '.md')}\ndescription: ${JSON.stringify(line)}\nmetadata:\n  type: project\n---\n\n${text.trim()}\n`);
  put(list, `${had}${had && !had.endsWith('\n') ? '\n' : ''}- [${name.replace(/[[\]]/g, '')}](${path.basename(file)}) — ${line}\n`); return file;
}
/// Change one of the notes or rules above, and no other file.
export function changeMemory(key, { action, file, title, about: said, text, seen, to, on, id }) {
  if (action === 'new') { const made = addNote(key, { title, text }); return { ...memoryFor(key), made }; }
  if (action === 'notes') { if (typeof on !== 'boolean') throw new Error('on or off'); setNotes(key, on); return memoryFor(key); }
  if (action === 'fine') { const all = [...settled().filter((x) => x !== id), String(id).slice(0, 40)].slice(-500); put(settledFile(), JSON.stringify(all)); return memoryFor(key); }
  if (action === 'back' || action === 'forget') {
    const q = places(key), e = earlier((f) => known(q, f)).find((x) => x.id === id); if (!e) throw new Error('That is no longer kept'); if (action === 'forget') { fs.rmSync(path.join(kept(), id)); return memoryFor(key); }
    if (q.rules.some((r) => r.file === e.file) && !own(key, e.file)) throw new Error('This file is a link to a place outside the project. Change it there'); const now = readFile(e.file), note = notesPlace(q, e.file); if (!now && fs.lstatSync(e.file, { throwIfNoEntry: false })) throw new Error('This file cannot be changed here');
    const list = note && path.join(note, LIST), had = list ? listText(list) : ''; if (now) keep({ file: e.file, title: note ? noteOf(note, e.file).title : '', text: now.text, line: had.split('\n').find(lineFor(e.file)), what: 'changed' }); put(e.file, e.text);
    if (list) { const line = e.line ?? `- [${(e.title || path.basename(e.file, '.md')).replace(/[[\]]/g, '')}](${path.basename(e.file)}) — ${noteOf(note, e.file).about}`, rows = had.split('\n'); put(list, rows.some(lineFor(e.file)) ? rows.map((l) => (lineFor(e.file)(l) ? line : l)).join('\n') : `${had}${had && !had.endsWith('\n') ? '\n' : ''}${line}\n`); }
    return memoryFor(key);
  }
  if (action === 'list') { // the owner's yes to one line in the list: put a note in, or take one out that is gone
    const dir = notesPlace(places(key), String(file)); if (!dir || !/^[^/\\]+\.md$/i.test(path.basename(file)) || isList(file)) throw new Error('That is not one of the memory files'); const list = path.join(dir, LIST), had = listText(list);
    if (fs.lstatSync(file, { throwIfNoEntry: false })) { const n = noteOf(dir, file); if (n && !had.split('\n').some(lineFor(file))) put(list, `${had}${had && !had.endsWith('\n') ? '\n' : ''}- [${n.title.replace(/[[\]]/g, '')}](${path.basename(file)}) — ${n.about}\n`); } else put(list, had.split('\n').filter((l) => !lineFor(file)(l)).join('\n'));
    return memoryFor(key);
  }
  const p = places(key), dir = [p.notes, ...p.outside.map((o) => o.notes)].find((d) => notes(d).some((f) => f === file && !isList(f))), rule = [...p.rules, ...p.everywhere].some((r) => r.file === file);
  if (!dir && !(rule && action === 'save')) throw new Error('That is not one of the memory files');
  if (p.rules.some((r) => r.file === file) && !own(key, file)) throw new Error('This file is a link to a place outside the project. Change it there');
  const old = readFile(file); if (!old && fs.existsSync(file)) throw new Error('This file cannot be changed here');
  if ((old?.stamp ?? '') !== (seen ?? '')) throw Object.assign(new Error('It was changed somewhere else meanwhile. Your text is still here: copy it, go back, open it again and put it in.'), { conflict: true });
  const list = dir && path.join(dir, LIST), lines = (fn) => { const had = readFile(list); if (had) put(list, fn(had.text.split('\n')).join('\n')); };
  if (action === 'save') {
    if (typeof text !== 'string' || Buffer.byteLength(text) > MAX) throw new Error('That is too long'); if (rule) { if (old && old.text !== text) keep({ file, title: '', text: old.text, what: 'changed' }); put(file, text); return memoryFor(key); }
    const was = noteOf(dir, file), name = short(title, 100).replace(/[[\]]/g, ''); if (!name) throw new Error('Give the note a title'); if (!text.trim()) throw new Error('Write what should be remembered');
    // The line about it follows the words when it was made from them; one an agent wrote stays.
    const line = typeof said === 'string' ? short(said, 200) : '', own = was.about === short(was.body, 120) || Boolean(line && line !== was.about), about = line && line !== was.about ? line : own ? short(text, 120) : was.about; let head = old.text.match(HEAD)?.[0] ?? ''; if (own) head = head.replace(/^description:.*$/m, () => `description: ${JSON.stringify(about)}`);
    const had = listText(list); if (was.body !== text.trim() || was.title !== name || was.about !== about) keep({ file, title: was.title, text: old.text, line: had.split('\n').find(lineFor(file)), what: 'changed' }); put(file, `${head}${text.trim()}\n`); if (named(dir, file)) lines((all) => all.map((l) => (lineFor(file)(l) ? `- [${name}](${path.basename(file)}) — ${own ? about : named(dir, file)[2]}` : l)));
    else { put(list, `${had}${had && !had.endsWith('\n') ? '\n' : ''}- [${name}](${path.basename(file)}) — ${about}\n`); }
    return memoryFor(key);
  }
  if (action === 'move' || action === 'copy') {
    if (path.resolve(noteFolder(rootOf(to))) === path.resolve(dir)) throw new Error('It is there already'); const n = noteOf(dir, file); addNote(to, { title: n.title, about: named(dir, file)?.[2] || n.about, text: old.text }); if (action === 'copy') return memoryFor(key);
  } else if (action !== 'remove') throw new Error('new, save, copy, move, remove or notes');
  keep({ file, title: noteOf(dir, file).title, text: old.text, line: (readFile(list)?.text ?? '').split('\n').find(lineFor(file)), what: action === 'move' ? 'moved away' : 'removed' }); fs.rmSync(file);
  lines((all) => all.filter((l) => !lineFor(file)(l))); // or the agent looks for a file that is gone
  return memoryFor(key);
}
const notesPlace = (p, f) => [p.notes, ...p.outside.map((o) => o.notes)].find((d) => path.dirname(f) === d);
function put(file, text) { // a link stays a link; what it points to is changed
  fs.mkdirSync(path.dirname(file), { recursive: true }); let real = file; try { real = fs.realpathSync(file); } catch { /* new */ }
  const mode = fs.statSync(real, { throwIfNoEntry: false })?.mode, temp = `${real}.${process.pid}.tmp`; fs.writeFileSync(temp, text, mode ? { mode: mode & 0o777 } : {}); fs.renameSync(temp, real);
}
