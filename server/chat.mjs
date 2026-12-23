// The chat in Smia: the owner talks to Claude Code, Codex or the local AI about one project. Their own
// signed-in programs run in the project's folder; two modes, "look" (may read the project and use the
// board) and "work" (may change files, held by that program's own safety checks).
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, apiEnv, apiName, API_IDS, isApi } from './ais.mjs';
import { modelFolder } from './aiservice.mjs';
import { contextParts, coordinatorRulesText, forCoordinator, projectAdvice, settingsOf } from './context.mjs';
import { gave } from './handed.mjs';
import { listLines, rowsOf } from './lists.mjs';
import { findList, now, withLock } from './store.mjs';
import { wakeAi } from './pods.mjs';
import { projectSystems } from './systems.mjs';
import { projectFolder } from './toolservice.mjs';
import { appendPlain, readPlain } from './safe-file.mjs';
import { programEnv, programOf, startOf, settings, writeJson } from './settings.mjs';

const MCP = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
const LOCAL = fileURLToPath(new URL('../bin/local-coordinator.mjs', import.meta.url));
const ID = /^[a-f0-9]{16}$/, MAX_CHATS = 100, MAX_TEXT = 200000, MAX_BUSY = 4;
const cut = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const chatFolder = () => process.env.TODO_CHATS || path.join(path.dirname(modelFolder()), 'chats');

/// Keys and passwords in a command are not kept with the chat.
export const masked = (v) => String(v ?? '').replace(/((?:^|[\s"'])--?[\w-]*(?:key|token|secret|passw(?:or)?d|passphrase|credentials?)(?:=|\s+))("[^"]*"|'[^']*'|[^\s"']+)/gi, '$1•••').replace(/(\b\w*(?:KEY|TOKEN|SECRET|PASSW(?:OR)?D)\w*=)("[^"]*"|'[^']*'|[^\s"']+)/gi, '$1•••').replace(/(\b(?:Bearer|Basic)\s+)[\w.~+/=-]{8,}/gi, '$1•••').replace(/\b(sk-|gh[pousr]_|github_pat_|xox[abp]-|glpat-|AKIA)[\w-]{8,}/g, '$1•••').replace(/(:\/\/[^\s:/@]+:)[^\s@/]+@/g, '$1•••@');
const step = (v) => cut(masked(v), 160);
/// What one line of a program's output adds: { session, text, whole, step, error }.
export function readEvent(engine, line) {
  let e; try { e = JSON.parse(line); } catch { return null; }
  if (!e || typeof e !== 'object') return null;
  if (engine === 'local' || isApi(engine)) return e;
  if (engine === 'claude') {
    if (e.parent_tool_use_id) return null; // a helper of its own
    if (e.type === 'system' && e.subtype === 'init') return { session: e.session_id };
    if (e.type === 'stream_event' && e.event?.delta?.type === 'text_delta') return { text: e.event.delta.text };
    if (e.type === 'stream_event' && e.event?.type === 'content_block_start' && e.event.content_block?.type === 'text') return { gap: true };
    if (e.type === 'assistant') {
      const steps = (e.message?.content ?? []).filter((c) => c.type === 'tool_use').map((c) => step(`${c.name.replace(/^mcp__(.+?)__/, '$1: ')} ${c.input?.description ?? c.input?.file_path ?? c.input?.command ?? c.input?.pattern ?? c.input?.query ?? c.input?.title ?? c.input?.row ?? ''}`));
      return steps.length ? { steps } : null;
    }
    if (e.type === 'result' && (e.is_error || e.subtype !== 'success')) return { error: cut(e.result || e.errors?.join('; ') || e.subtype, 600) };
    return null;
  }
  if (e.type === 'thread.started') return { session: e.thread_id };
  if (e.type === 'error' && /^Reconnecting/i.test(e.message ?? '')) return { steps: ['The AI is busy, trying again'] }; // it goes on by itself
  if (e.type === 'turn.failed' || e.type === 'error') return { error: cut(e.error?.message ?? e.message, 600) };
  const item = e.item ?? {};
  if (e.type === 'item.completed' && item.type === 'agent_message') return { gap: true, text: item.text };
  if (e.type === 'item.started' && item.type === 'command_execution') return { steps: [step(item.command)] };
  if (e.type === 'item.started' && item.type === 'mcp_tool_call') return { steps: [cut(`${item.server}: ${item.tool}`, 160)] };
  if (e.type === 'item.completed' && item.type === 'file_change') return { steps: (item.changes ?? []).map((c) => cut(`Changed ${c.path}`, 160)) };
  return null;
}

/// Files the owner put in a message: kept with the chats, one folder each, named by an id of our own.
const ATTACHED = /^([a-f0-9]{16})\/([\w][\w. -]{0,99})$/, PICTURE = /\.(png|jpe?g|gif|webp)$/i, MAX_FILES = 10;
export const attachedPath = (key, id) => { const m = ATTACHED.exec(String(id)); if (!m || /[. ]$/.test(m[2])) throw new Error('No such file'); return path.join(chatFolder(), 'files', key.replace(/[^\w.-]/g, '_'), m[1], m[2]); };
export function attach(key, name, bytes) {
  let plain = path.basename(String(name).replaceAll('\\', '/')).normalize('NFKD').replace(/[^\w. -]/g, '').replace(/^[^A-Za-z0-9_]+|[. ]+$/g, '').slice(-90).replace(/^[^A-Za-z0-9_]+/, '') || 'file';
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(plain)) plain = `file-${plain}`; if (!bytes.length) throw new Error('That file is empty');
  const id = `${crypto.randomBytes(8).toString('hex')}/${plain}`, file = attachedPath(key, id); fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 }); fs.writeFileSync(file, bytes, { mode: 0o600 }); return { id, name: plain, bytes: bytes.length };
}
const dropFiles = (key, ids) => { for (const id of ids ?? []) try { fs.rmSync(path.dirname(attachedPath(key, id)), { recursive: true, force: true }); } catch { /* gone */ } };

/// Program and arguments for one message. The message itself always goes in over stdin.
export function commandFor(chat, key, { context = '', systems = [], files = [] } = {}) {
  const s = settings(), look = chat.mode !== 'work', about = `The owner of this project talks to you in the chat of Smia, the window around the project's ToDoBoard. Use plain words and short answers. The board's tools (todo_...) show and change its tasks; use them when the talk is about work to do.${systems.length ? ` The project has a list for each system (${systems.join(', ')}), and todo_list shows only one unless you pass system:"all". The owner means all of them unless they name one.` : ''} ${look ? 'You may read, not change files; offer to do so when the owner switches this chat to "Work".' : 'You may change this project\'s files. Ask before anything public or irreversible.'} ${chat.asks === false ? 'Decide small and medium questions yourself and say in your answer what you chose; ask only about what is public, irreversible or costs money.' : 'When something important is unclear, ask before you go on.'}${context ? `\n\n${context}` : ''}`;
  const board = { command: process.execPath, args: [MCP], env: { TODO_PROJECT: key, ...(look ? { TODO_LOOK_ONLY: '1' } : {}), ...(chat.aside ? { TODO_ASK_ONLY: '1' } : {}), ...Object.fromEntries(['TODO_REGISTRY', 'TODO_PORT'].filter((k) => process.env[k]).map((k) => [k, process.env[k]])) } };
  if (chat.engine === 'claude') return { program: programOf('claude'), prefix: '', args: ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--mcp-config', JSON.stringify({ mcpServers: { smia_board: board } }), '--append-system-prompt', about, ...files.map((f) => `--add-dir=${path.dirname(f)}`),
    // Reading only, inside the project: no other tool is offered, and neither the owner's nor the
    // project's own settings and hooks count.
    ...(look ? ['--restricted', '--strict-mcp-config', '--tools', 'Read,Glob,Grep', '--allowedTools', 'Read,Glob,Grep,mcp__smia_board', '--permission-mode', 'dontAsk'] : ['--allowedTools', 'mcp__smia_board', '--permission-mode', 'auto']),
    ...(chat.model ? ['--model', chat.model] : []), ...(chat.effort ? ['--effort', chat.effort] : []), ...(chat.session ? ['--resume', chat.session] : [])] };
  if (chat.engine === 'codex') return { program: programOf('codex'), prefix: chat.session ? (chat.asks === false ? '(Decide questions yourself, except about what is public, irreversible or costs money.)\n\n' : '') : `${about}\n\nThe owner says:\n`, args: ['exec', ...(chat.session ? ['resume', chat.session] : []), '--json', '--skip-git-repo-check', ...(look ? ['--ignore-user-config'] : []),
    '-c', `sandbox_mode="${look ? 'read-only' : 'workspace-write'}"`, '-c', 'approval_policy="never"',
    '-c', `mcp_servers.smia_board={command=${JSON.stringify(board.command)},args=[${JSON.stringify(MCP)}],env={${Object.entries(board.env).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(',')}},tool_timeout_sec=130,default_tools_approval_mode="approve"}`,
    ...(chat.model ? ['-m', chat.model] : []), ...(chat.effort ? ['-c', `model_reasoning_effort="${chat.effort}"`] : []), ...files.filter((f) => PICTURE.test(f)).map((f) => `--image=${f}`), '-'] };
  if (isApi(chat.engine)) return { program: process.execPath, args: [API], prefix: '', about: `${about}\nYou have no terminal and cannot run or test programs; say so when that is needed.`, mcp: [board], write: !look };
  return { program: process.execPath, args: [LOCAL, '--chat'], prefix: '' };
}

/// The last messages that fit the small model: newest first in, starting with one of the owner's.
/// `whole`: the newest (the owner's request now) is never cut and not counted: `room` and `each` are for the earlier ones.
export function fitting(messages, room = 9000, each = 4000, whole = false) {
  const out = [];
  for (const m of [...messages].reverse()) { const newest = whole && !out.length, content = newest ? m.text : m.text.slice(0, each); if (!content) continue; if (!newest) { room -= content.length; if (room < 0 && out.length) break; } out.unshift({ role: m.by === 'you' ? 'user' : 'assistant', content }); }
  while (out[0]?.role === 'assistant') out.shift();
  return out;
}
/// The newest message with the pictures in it, in the common form.
export function withPictures(messages, files) {
  if (!files.length) return messages; const last = messages.at(-1), kind = (f) => `image/${path.extname(f).slice(1).toLowerCase().replace('jpg', 'jpeg')}`;
  return [...messages.slice(0, -1), { ...last, content: [{ type: 'text', text: last.content }, ...files.map((f) => ({ type: 'image_url', image_url: { url: `data:${kind(f)};base64,${fs.readFileSync(f).toString('base64')}` } }))] }];
}
const ASIDE = /^\/btw\b\s*/i;
/// What goes next of the waiting messages: those that may do the same, as many as fit in one.
export function nextOf(queue) {
  const sort = (q) => (ASIDE.test(q.text) ? 'aside' : `${q.mode ?? ''} ${q.asks ?? ''}`), out = []; let size = 0;
  for (const q of queue) { size += q.text.length + 2; if (out.length && (sort(q) === 'aside' || sort(q) !== sort(out[0]) || size > 50000)) break; out.push(q); if (sort(q) === 'aside') break; }
  return out;
}
/// Where the model's view of a chat begins: after a fresh start, and after what was compacted.
const fromOf = (chat) => Math.max(chat.start ?? 0, chat.compact?.upto ?? 0);
const summaryOf = (chat) => (chat.compact && chat.compact.upto > (chat.start ?? 0) ? `Earlier in this chat, in short (the owner keeps it word for word on this computer, in ${chat.compact.file}):\n${chat.compact.summary}` : '');
const firstLine = (t) => cut(String(t ?? '').split('\n').find((l) => l.trim()) ?? '', 140);
/// Without a model: one line for each older message.
export const plainSummary = (messages) => messages.map((m) => `- ${m.by === 'you' ? 'Owner' : 'AI'}: ${firstLine(m.text) || '(files only)'}`).join('\n');
/// The archive beside a chat: an ordinary file of its own, below real folders, never a link, a pipe or a file with a
/// second name elsewhere. Each addition ends with a mark of how far it goes, so a retry never adds the same twice.
const MARK = /<!-- smia:archived upto=(\d+) last=(\S*) -->\n/g, markOf = (upto, at) => `<!-- smia:archived upto=${upto} last=${encodeURIComponent(at ?? '')} -->\n`;
const archiveError = (e) => (e.code === 'ESMIALINK' ? new Error(`The archive of this chat is not a plain file of its own (${e.message}), so it is left alone`) : e);
const LOST = /no conversation found|session (id )?.*not found|thread.*not found|no (rollout|session|thread)/i;

const UNSAVED = 'The chat could not be saved. Is the disk full? Smia tries again by itself';

const MOVED_ON = 'This chat has gone on since then, so nothing was tried again. Look at its newest answer first';
/// The question whose answer failed, for Try again. Only the newest answer, only a failed one, and the one the page showed
/// (`at`): another window may have gone on in this chat meanwhile, and a good answer is never thrown away.
function failedTurn(chat, at) {
  const [asked, answer] = chat.messages.slice(-2);
  if (!answer?.error || asked.by !== 'you' || (at !== undefined && answer.at !== at)) throw new Error(MOVED_ON);
  return asked;
}

export class Chats {
  #busy = new Map(); #compacting = new Set(); #index = new Map(); #ai; #rev = 0; #closing = false;
  constructor(ai, { command = commandFor, grace = 2000, summarise, beat = 20000, again = 5000 } = {}) { this.#ai = ai; this.command = command; this.grace = grace; this.beat = beat; this.again = again; this.summarise = summarise ?? ((text) => this.#localSummary(text)); }
  /// The local coordinator model sums up, when it runs now. Nothing of it leaves this computer; null without it.
  async #localSummary(text) {
    if (!this.#ai?.working?.()) return null; let env; try { env = await this.#ai.environment(); } catch { return null; }
    return new Promise((done) => {
      const child = spawn(process.execPath, [LOCAL, '--chat'], { env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); let out = '', said = ''; const end = () => { clearTimeout(late); done(said.trim().slice(0, 3000) || null); }, late = setTimeout(() => child.kill(), 120000);
      child.stdout.setEncoding('utf8').on('data', (d) => { out += d; const lines = out.split('\n'); out = lines.pop(); for (const l of lines) try { said += JSON.parse(l).text ?? ''; } catch { /* another line */ } });
      child.on('error', end); child.on('close', end); child.stdin.on('error', () => {});
      child.stdin.end(JSON.stringify({ about: text.slice(-6000), messages: [{ role: 'user', content: 'In at most ten short lines: what was asked, decided and done in this earlier part of the chat? Keep names, numbers and open questions.' }] }));
    });
  }
  #older(key, id) { return this.#file(key, id).replace(/\.json$/, '.older.md'); }
  /// What was compacted, word for word, for the owner. A link in its place is never followed.
  older(key, id) { this.#read(key, id); let t = null; try { t = readPlain(chatFolder(), this.#older(key, id), { single: true, max: 20e6 }); } catch { /* not a plain file of its own */ } return { text: (t ?? '').replace(MARK, '').slice(-5e6) }; }
  /// How far the archive goes already: { upto, last } of its newest mark.
  #archived(file) { const tail = readPlain(chatFolder(), file, { single: true, max: 4096 }) ?? ''; let m = null; for (const x of tail.matchAll(MARK)) m = x; return m ? { upto: Number(m[1]), last: decodeURIComponent(m[2]) } : null; }
  /// The older messages go word for word to a file beside the chat; the model then gets a short summary and the newest that fit in `keep`.
  async #compact(key, chat, keep, end = chat.messages.length) {
    const from = fromOf(chat); let split = end, room = keep;
    while (split > from && (room -= chat.messages[split - 1].text.length) >= 0) split--;
    while (split < end && chat.messages[split].by !== 'you') split++;
    if (split <= from) return false;
    const older = chat.messages.slice(from, split), file = this.#older(key, chat.id), name = path.basename(file);
    // What an earlier try already put there (its chat then not saved) is not added again.
    try { const had = this.#archived(file), start = had && had.upto > from && had.upto <= split && (chat.messages[had.upto - 1]?.at ?? '') === had.last ? had.upto : from;
      if (start < split) appendPlain(chatFolder(), file, chat.messages.slice(start, split).map((m) => `## ${m.by === 'you' ? 'Owner' : m.by} · ${m.at ?? ''}\n\n${m.text}${m.files?.length ? `\n\n(files: ${m.files.join(', ')})` : ''}\n\n`).join('') + markOf(split, chat.messages[split - 1].at));
    } catch (e) { throw archiveError(e); }
    const before = summaryOf(chat) ? `${chat.compact.summary}\n` : '', words = older.map((m) => `${m.by === 'you' ? 'Owner' : 'AI'}: ${m.text}`).join('\n\n');
    let made = null; try { made = await this.summarise(`${before}${words}`); } catch { /* the plain list then */ }
    chat.compact = { upto: split, summary: (made ? `${before}${made}` : `${before}${plainSummary(older)}`).slice(-4000), file: name, at: now(), by: made ? 'local' : 'list' };
    chat.session = ''; chat.reseed = true; delete chat.known; return true;
  }
  /// The window for what the model is given again each time: the project's choice for local and API chats.
  #window(key, engine) { const s = settingsOf(key); return engine === 'local' ? s.chatLocal : s.chatApi; }
  #file(key, id) { if (typeof id !== 'string' || !ID.test(id)) throw new Error('No such chat'); return path.join(chatFolder(), key.replace(/[^\w.-]/g, '_'), `${id}.json`); }
  #read(key, id) { const file = this.#file(key, id), live = this.#busy.get(id); if (live?.key === key && live.chat) return live.chat; let c; try { c = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { throw new Error('No such chat'); }
    // An earlier project can have had the same name.
    if (c.list && c.list !== findList(key).file) throw new Error('No such chat'); return c; }
  list(key) {
    const dir = path.dirname(this.#file(key, '0'.repeat(16))); let names = []; try { names = fs.readdirSync(dir); } catch { /* none yet */ }
    return names.filter((n) => ID.test(n.replace(/\.json$/, ''))).flatMap((n) => { try {
      const id = n.slice(0, 16), file = path.join(dir, n), time = fs.statSync(file).mtimeMs; let known = this.#index.get(file);
      if (known?.time !== time || known.list !== findList(key).file) { const c = this.#read(key, id); known = { list: findList(key).file, time, title: c.title, engine: c.engine, at: c.at }; this.#index.set(file, known); }
      return [{ id, title: known.title, engine: known.engine, at: known.at, busy: this.#busy.has(id) || this.#compacting.has(id) }];
    } catch { return []; } }).sort((a, b) => (a.at < b.at ? 1 : -1));
  }
  /// Changes whenever the chat does, so a page only fetches what is new.
  rev(key, id) { const live = this.#busy.get(id); if (live) return `b${live.rev}`; const c = this.#compacting.has(id) ? 'c' : 's'; try { return `${c}${fs.statSync(this.#file(key, id)).mtimeMs}`; } catch { return ''; } }
  get(key, id) { const c = this.#read(key, id); return { ...c, busy: this.#busy.has(id) || this.#compacting.has(id), rev: this.rev(key, id) }; }

  /// Two board servers can share these chats: only one of them answers in a chat.
  #lease(key, id) {
    const file = `${this.#file(key, id)}.busy`, mine = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`; fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    for (let n = 0; n < 2; n++) {
      try { fs.writeFileSync(file, mine, { flag: 'wx' }); const owned = () => { try { return fs.readFileSync(file, 'utf8') === mine; } catch { return false; } }; return Object.assign(() => { try { if (owned()) fs.rmSync(file, { force: true }); } catch { /* gone */ } }, { owned, beat: () => { try { if (owned()) fs.utimesSync(file, new Date(), new Date()); } catch { /* removed */ } } }); } catch (e) { if (e.code !== 'EEXIST') throw new Error('The chat cannot be saved on this computer. Is the disk full?'); }
      let pid = 0, age = 0; try { pid = Number(fs.readFileSync(file, 'utf8').split(':')[0]); age = Date.now() - fs.statSync(file).mtimeMs; } catch { continue; }
      let alive = pid > 0 && pid !== process.pid; if (alive) try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
      if (alive && age < 180000) throw new Error('Another Smia on this computer is answering in this chat'); withLock(file, () => fs.rmSync(file, { force: true }), { wait: 2000 }); // never in the middle of its save
    }
    throw new Error('Another Smia on this computer is answering in this chat');
  }
  #others(key, id) { this.#lease(key, id)(); }
  async change(key, { action, id, text, engine, model, effort, mode, asks, files, at, drop, moved }) {
    // Compacting holds the chat until it is saved: nothing else may change or remove it meanwhile.
    if (id !== undefined && this.#compacting.has(id) && action !== 'drop') throw new Error('It is putting the older messages aside; try again in a moment');
    if (action === 'stop' || action === 'remove') {
      const file = this.#file(key, id), live = this.#busy.get(id); if (!live && action === 'remove') this.#others(key, id); live?.stop(action === 'remove');
      if (action === 'remove') { try { const c = this.#read(key, id); dropFiles(key, [...c.messages, ...(c.queue ?? [])].flatMap((m) => m.files ?? [])); } catch { /* gone or damaged */ } fs.rmSync(file, { force: true }); fs.rmSync(this.#older(key, id), { force: true }); this.#index.delete(file); }
      return {};
    }
    if (action === 'fresh') { // every chat of this project: the next message starts a new session, the history stays
      let fresh = 0, busy = 0; for (const c of this.list(key)) { if (this.#busy.has(c.id) || this.#compacting.has(c.id)) { busy++; continue; } let free; try { free = this.#lease(key, c.id); const chat = this.#read(key, c.id); chat.start = chat.messages.length; chat.session = ''; delete chat.known; delete chat.reseed; writeJson(this.#file(key, c.id), chat); fresh++; } catch { busy++; } finally { free?.(); } }
      return { fresh, busy };
    }
    if (action === 'compact') {
      if (this.#busy.has(id)) throw new Error('It is still answering'); const free = this.#lease(key, id); this.#compacting.add(id);
      // Its lease is kept fresh like an answer's, and it saves only while the chat is still its own.
      const beat = setInterval(free.beat, this.beat); beat.unref();
      try { const chat = structuredClone(this.#read(key, id)); if (!(await this.#compact(key, chat, Math.min(this.#window(key, chat.engine) / 2, 6000)))) throw new Error('There is nothing older to put aside yet');
        if (!free.owned()) throw new Error('Another Smia on this computer took this chat over meanwhile, so nothing was put aside');
        writeJson(this.#file(key, id), chat); return { id, upto: chat.compact.upto, summary: chat.compact.summary }; } finally { clearInterval(beat); this.#compacting.delete(id); free(); }
    }
    if (action === 'drop') { dropFiles(key, [files?.[0]]); return {}; } // a file taken out before it was sent
    if (!['send', 'now', 'unqueue', 'again'].includes(action)) throw new Error('send, now, again, unqueue, drop, compact, fresh, stop or remove');
    if (this.#closing) throw new Error('The server is stopping');
    const busy = id === undefined ? null : this.#busy.get(id), held = busy?.key === key ? busy : null; let waiting = [];
    if (action === 'unqueue') { const c = held?.chat ?? this.#read(key, id), i = (c.queue ?? []).findIndex((q) => q.at === at); if (i < 0) throw new Error('It was sent already'); if (!held) this.#others(key, id); const [out] = c.queue.splice(i, 1); if (held) { if (!this.#save(held)) { c.queue.splice(i, 0, out); throw new Error(UNSAVED); } held.rev = ++this.#rev; } else writeJson(this.#file(key, id), c); if (drop === true) dropFiles(key, out.files); return out; }
    if (action === 'now' && held) { held.now = true; held.stop(); return { id }; }
    if (action === 'now') { waiting = nextOf(this.#read(key, id).queue ?? []); if (!waiting.length) throw new Error('It was sent already'); text = waiting.map((q) => q.text).filter(Boolean).join('\n\n'); files = waiting.flatMap((q) => q.files ?? []); mode ??= waiting[0].mode; asks ??= waiting[0].asks; }
    if (action === 'again') { if (held) throw new Error('It is still answering'); const last = failedTurn(this.#read(key, id), at); text = last.text; files = last.files; }
    files = [...new Set(files ?? [])]; if (files.length > MAX_FILES && action === 'send') throw new Error(`At most ${MAX_FILES} files in one message`); files.forEach((f) => { if (!fs.existsSync(attachedPath(key, f))) throw new Error('An attached file is gone. Add it again'); });
    text = typeof text === 'string' ? text.trim() : '';
    if ((!text && !files.length) || text.length > 50000) throw new Error('Write a message of at most 50,000 characters');
    if (held && action === 'send') { // it waits its turn; the owner can take it back or send it at once
      const queue = held.chat.queue ??= []; if (queue.length >= 10) throw new Error('Ten messages wait already'); queue.push({ text, ...(files.length ? { files } : {}), ...(['look', 'work'].includes(mode) ? { mode } : {}), ...(typeof asks === 'boolean' ? { asks } : {}), at: now() });
      // It counts as waiting only once it is kept.
      if (!this.#save(held)) { queue.pop(); throw new Error(`Not sent: ${UNSAVED}`); } held.rev = ++this.#rev; return { id, waits: true };
    }
    const s = settings(); let chat, free = null;
    try {
    if (id !== undefined) { if (this.#busy.has(id)) throw new Error('It is still answering'); free = this.#lease(key, id); chat = structuredClone(this.#read(key, id)); if (action === 'now') chat.queue = (chat.queue ?? []).slice(waiting.length); if (action === 'again') { if (failedTurn(chat, at).text !== text) throw new Error(MOVED_ON); chat.messages.splice(-2); } if (chat.messages.length >= 400) throw new Error('This chat is long. Start a new one'); }
    else {
      engine ??= s.chatEngine; if (!['claude', 'codex', 'local', ...API_IDS].includes(engine)) throw new Error('That AI is not known'); if (isApi(engine)) apiEnv(engine);
      const old = this.list(key); if (old.length >= MAX_CHATS) throw new Error(`There are ${MAX_CHATS} chats already; remove some`);
      chat = { id: crypto.randomBytes(8).toString('hex'), title: cut(text, 60) || cut(path.basename(files[0]), 60), engine, ...(engine === 'server' ? { url: apiEnv(engine).SMIA_AI_URL } : {}), mode: s.chatMode, model: engine === 'claude' ? s.claudeModel : engine === 'codex' ? s.codexModel : '', effort: s.chatEffort, session: '', list: findList(key).file, messages: [] };
    }
    // A chat with the owner's own server goes only to the address it was started with. When that server now has
    // another address, nothing is sent until the owner says yes to the new one.
    if (chat.engine === 'server') {
      const at = apiEnv('server').SMIA_AI_URL;
      if (chat.url !== at) {
        if (moved !== at) throw Object.assign(new Error(`Not sent: My own server now has another address (${at}) than when this chat began${chat.url ? ` (${chat.url})` : ''}. Send this chat there?`), { moved: at });
        chat.url = at;
      }
    }
    if (mode !== undefined) { if (!['look', 'work'].includes(mode)) throw new Error('look or work'); chat.mode = mode; }
    if (asks !== undefined) { if (typeof asks !== 'boolean') throw new Error('asks is true or false'); chat.asks = asks; }
    if (effort !== undefined) { if (!['', 'low', 'medium', 'high'].includes(effort)) throw new Error('low, medium or high'); chat.effort = effort; }
    if (model !== undefined) { if (typeof model !== 'string' || (model && !/^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,80}$/.test(model))) throw new Error('That is not a model name'); chat.model = model; }
    if (this.#busy.has(chat.id)) throw new Error('It is still answering');
    if (this.#busy.size >= MAX_BUSY) throw new Error(`${MAX_BUSY} chats are answering now; wait for one`);
    free ??= this.#lease(key, chat.id);
    } catch (e) { free?.(); throw e; }
    // From here the place is taken, so a second message at the same moment is refused.
    const answer = { by: chat.engine, text: '', steps: [], at: now() }, live = { key, chat, answer, rev: ++this.#rev, free, beat: setInterval(free.beat, this.beat), stopped: false, gone: false, stop: (forget) => { live.stopped = true; live.gone ||= forget === true; live.kill?.(); } };
    live.beat.unref(); live.done = new Promise((r) => { live.finish = r; });
    // "/btw" only asks: this one answer may change nothing, whatever the chat may do.
    const aside = ASIDE.exec(text); if (aside && text.length > aside[0].length) live.look = true;
    chat.messages.push({ by: 'you', text, ...(files.length ? { files } : {}), at: now() }, answer); chat.at = answer.at; this.#busy.set(chat.id, live);
    // Nothing starts that could not be kept.
    try { writeJson(this.#file(key, chat.id), chat); } catch (e) { this.#busy.delete(chat.id); clearInterval(live.beat); free(); live.finish(); throw new Error(`Not sent: the chat could not be saved (${e.code ?? e.message}). Is the disk full?`); }
    try {
      await this.#run(live, live.look ? text.slice(aside[0].length) : text);
    } catch (e) { answer.error ??= String(e.message).slice(0, 400); this.#end(live); }
    return { id: chat.id };
  }
  /// Whether it is kept now. Only the Smia that still holds the chat writes it: after a long sleep another one can
  /// have taken it over, and then this answer stops and is kept as a chat of its own.
  #save(live) {
    if (live.gone) return true; const file = this.#file(live.key, live.chat.id);
    try {
      if (!live.lost) withLock(`${file}.busy`, () => { if (live.free.owned()) writeJson(file, live.chat); else live.lost = true; }, { wait: 2000 });
      if (live.lost && !live.apart) { live.apart = crypto.randomBytes(8).toString('hex'); if (!live.over) setImmediate(() => live.kill?.()); }
      if (live.lost) writeJson(this.#file(live.key, live.apart), { ...live.chat, id: live.apart, session: '', reseed: true, title: cut(`${live.chat.title} (kept apart)`, 80) });
      return true;
    } catch (e) { console.error('chat not saved:', e.code ?? e.message); return false; }
  }
  #end(live) {
    if (this.#busy.get(live.chat.id) !== live) return;
    clearTimeout(live.hard); clearTimeout(live.late); clearInterval(live.saver); clearInterval(live.beat);
    live.answer.text = live.answer.text.trim(); if (live.stopped) { live.answer.stopped = true; delete live.answer.error; }
    live.answer.until = now(); if (live.err?.trim() && live.answer.error) live.answer.log = live.err.trim();
    // An answer that cannot be kept (a full disk) stays here, in sight, and is tried again; nothing waiting goes out before.
    if (live.answer.error === UNSAVED) delete live.answer.error; live.over = true; const kept = this.#save(live); live.rev = ++this.#rev;
    if (!kept && !this.#closing) { live.answer.error ??= UNSAVED; live.beat = setInterval(live.free.beat, this.beat); live.beat.unref(); live.late = setTimeout(() => this.#end(live), this.again); live.late.unref(); return; }
    this.#busy.delete(live.chat.id); live.free(); live.finish();
    // What the owner wrote meanwhile goes next, unless it went wrong or was stopped: then the owner decides.
    if (live.chat.queue?.length && !live.gone && !live.lost && !this.#closing && (live.now || (!live.stopped && !live.answer.error))) setImmediate(() => { this.change(live.key, { action: 'now', id: live.chat.id }).catch(() => { /* it still waits, with its button */ }); });
  }

  /// The small local AI cannot open files, so it gets the words in them.
  #words(paths, max = 3500) { return paths.map((f) => { const b = fs.readFileSync(f); if (PICTURE.test(f) || b.subarray(0, 8000).includes(0)) throw new Error('This AI can only read text files here. Choose Claude or Codex for this one'); return `\n\n${path.basename(f)}:\n${b.toString('utf8').slice(0, max)}`; }).join(''); }
  async #run(live, text, again = false) {
    const { chat, answer, key } = live, { file } = findList(key), root = path.basename(path.dirname(file)) === '.todo' ? path.dirname(path.dirname(file)) : path.dirname(file), own = path.basename(path.dirname(file)) === '.todo', cwd = own ? root : projectFolder(file) ?? root; // never a bigger repository around the project
    if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`The project's folder is not there: ${cwd}`);
    const { data } = rowsOf(key), systems = projectSystems(data); let told = { text: '', notes: [], left: [] }; try { told = chat.engine === 'local' ? forCoordinator(key, text) : contextParts(key); } catch { /* none */ } const context = told.text, mark = crypto.createHash('sha256').update(context).digest('hex').slice(0, 16);
    const paths = (chat.messages.at(-2)?.files ?? []).map((f) => attachedPath(key, f)), local = chat.engine === 'local', api = isApi(chat.engine), { program, args, prefix, about, mcp, write } = this.command(live.look ? { ...chat, mode: 'look', aside: true } : chat, key, { context, systems, files: paths });
    if (paths.length) text += local || api ? this.#words(api ? paths.filter((f) => !PICTURE.test(f)) : paths, api ? 60000 : 3500) : `${text ? '\n\n' : ''}The owner attached ${paths.length === 1 ? 'this file' : 'these files'}; look at ${paths.length === 1 ? 'it' : 'them'}:\n${paths.join('\n')}`;
    const env = local ? await this.#ai.environment() : { ...programEnv(), ...(api ? apiEnv(chat.engine, chat.model) : {}) }; if (api) { live.answer.steps.push('Asking the AI'); await wakeAi(env.SMIA_AI_URL); }
    if (live.stopped) return this.#end(live);
    // A chat longer than its window: the older part goes aside first, word for word, and a summary stands in for it.
    // The newest request is budgeted on its own and never cut: an API chat's window is for the earlier messages;
    // the local model's window holds both, so a request bigger than all of it is refused, plainly.
    const window = this.#window(key, chat.engine), seen = () => chat.messages.slice(0, -2).slice(fromOf(chat)), room = local ? window - text.length : window;
    if (local && room < 0) throw new Error(`Not sent to the local AI: this message is ${text.length.toLocaleString('en')} characters (with its files), more than the ${window.toLocaleString('en')} its window holds. Make it shorter, give local chats a bigger window under Context, or choose another AI.`);
    if ((local || api) && seen().reduce((n, m) => n + m.text.length, 0) > room) { answer.steps.push('Putting the older messages aside, with a summary'); try { if (await this.#compact(key, chat, Math.min(window / 2, room), chat.messages.length - 2)) this.#save(live); } catch { /* it goes on with what fits */ } }
    if (live.stopped) return this.#end(live);
    const before = seen(), earlier = summaryOf(chat), input = local ? JSON.stringify({ about: `${listLines(key).join('\n').slice(0, 5000)}\n${local ? `${coordinatorRulesText(key)}\n${context}\n${projectAdvice(key, text)}` : ''}${earlier ? `\n${earlier}` : ''}`, messages: fitting([...before, { by: 'you', text }], room, 4000, true) })
      : api ? JSON.stringify({ system: `${about}${earlier ? `\n\n${earlier}` : ''}`, root: cwd, write, mcp, messages: withPictures(fitting([...before, { by: 'you', text: text || 'Look at this.' }], window, Math.min(100000, window / 2), true), paths.filter((f) => PICTURE.test(f))) })
      : prefix + (chat.engine === 'codex' && chat.session && chat.known !== undefined && chat.known !== mark ? `(What the owner wants you to know has changed. This counts now:\n${context || 'nothing'}\n)\n\n` : '') + ((again || (chat.reseed && !chat.session)) && (before.length || earlier) ? `(${again ? 'Your earlier session is gone.' : 'This chat goes on in a new session.'}${earlier ? ` ${earlier}` : ''}${before.length ? `\nWhat was said ${earlier ? 'since' : 'before'}:\n${fitting(before, 20000).map((m) => `${m.role === 'user' ? 'Owner' : 'You'}: ${m.content}`).join('\n')}` : ''})\n\n` : '') + text;
    // Word for word what goes out; Claude gets the first part with its own instructions.
    gave(file, { to: `${{ claude: 'Claude', codex: 'Codex' }[chat.engine] ?? apiName(chat.engine) ?? 'Local AI'} (chat)`, about: chat.title || text.slice(0, 80), notes: chat.engine === 'codex' && chat.session && chat.known === mark ? [] : told.notes, left: told.left, text: (chat.engine === 'claude' ? `${args[args.indexOf('--append-system-prompt') + 1]}\n\n---\n` : '') + input });
    const [first, ...more] = startOf(program, { env }), child = spawn(first, [...more, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });
    let buffer = '', err = '', over = false; const started = Boolean(chat.session);
    const signal = (name) => { try { if (process.platform !== 'win32') process.kill(-child.pid, name); else if (child.pid) spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill()); } catch { /* it ended */ } };
    live.kill = () => { signal('SIGTERM'); clearTimeout(live.hard); live.hard = setTimeout(() => { signal('SIGKILL'); finish(null); }, 3000); };
    live.saver = setInterval(() => { if (live.saved !== live.rev) { live.saved = live.rev; this.#save(live); } }, 3000);
    const add = (line) => {
      let e = null; try { e = readEvent(chat.engine, line); } catch { /* a line of another shape */ } if (!e) return; live.rev = ++this.#rev;
      if (e.session && e.session !== chat.session) { chat.session = e.session; delete chat.reseed; this.#save(live); }
      if (e.gap && answer.text && !answer.text.endsWith('\n\n')) answer.text += '\n\n';
      if (e.text) answer.text = (answer.text + e.text).slice(0, MAX_TEXT);
      if (e.steps) answer.steps = [...answer.steps, ...e.steps].slice(-60);
      if (e.error) answer.error = e.error;
    };
    const finish = (code, sign) => {
      if (over) return; over = true; if (live.stopped && process.platform !== 'win32') signal('SIGKILL'); clearInterval(live.saver); // no helper works on after Stop
      clearTimeout(live.late); child.stdout.destroy(); child.stderr.destroy();
      if (buffer) add(buffer);
      const why = cut(err.trim().split('\n').at(-1), 400);
      if (!live.stopped && started && !again && !answer.text && !answer.steps.length && LOST.test(`${answer.error ?? ''} ${err}`)) { chat.session = ''; delete answer.error; this.#run(live, text, true).catch((e) => { answer.error = String(e.message).slice(0, 400); this.#end(live); }); return; }
      if (!live.stopped && !answer.error) {
        if (code === 'ENOENT') answer.error = `${chat.engine === 'codex' ? 'Codex' : chat.engine === 'claude' ? 'Claude Code' : 'Node'} was not found on this computer. See Settings, Engines.`;
        else if (code !== 0) answer.error = why || `It ended too early (${sign || code}). The answer may not be complete.`;
        else if (!answer.text) answer.error = why || 'It ended without an answer';
      }
      if (!live.stopped && !answer.error) chat.known = mark;
      this.#end(live);
    };
    child.stdout.setEncoding('utf8').on('data', (d) => { buffer += d; const lines = buffer.split('\n'); buffer = lines.pop().slice(-5e6); lines.forEach(add); });
    child.stderr.setEncoding('utf8').on('data', (d) => { live.err = err = (err + d).slice(-4000); });
    child.stdin.on('error', () => {});
    child.on('error', (e) => finish(e.code)); child.on('close', finish);
    // A helper it left behind can keep the output open long after it ended.
    child.on('exit', (code, sign) => { live.late = setTimeout(() => finish(code, sign), this.grace); });
    child.stdin.end(input);
  }
  /// Everything said so far is saved before the server goes.
  async stopAll() { this.#closing = true; const all = [...this.#busy.values()]; for (const l of all) { l.stop(); l.answer.stopped = true; if (l.over) this.#end(l); else this.#save(l); } await Promise.all(all.map((l) => l.done)); }
}
