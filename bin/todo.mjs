#!/usr/bin/env node
// Command-line access to the to-do lists on this PC, for a coordinating Claude session
// (and for you). It writes the same file the page reads, so an open page updates within
// two seconds. The MCP server (mcp/server.mjs) offers the same work as tools.
//
//   node bin/todo.mjs projects [--json] [--cwd <folder>]     lists for a folder (all when none matches)
//   node bin/todo.mjs register <key> --label "X To-Do" --match "<folder name pattern>" --file "<project's own todo.json>"
//   node bin/todo.mjs <key> list [--section Now] [--owner] [--all]   open rows, one line each (--all: finished too)
//   node bin/todo.mjs <key> search "words" [--section Now] [--all]
//   node bin/todo.mjs <key> inbox [--json]                   what the owner did on the page
//   node bin/todo.mjs <key> ack <row> [--only new,answer,note,action,moved]   mark that row's inbox items handled
//   node bin/todo.mjs <key> done <row>... [--version 1.4.0] [--note "..."]   finish rows in one write (at a release): status done, section Done, doneAt
//   node bin/todo.mjs <key> next --by <session> [--claim] [--effort low|medium|high]    the best ready row, in full
//   node bin/todo.mjs <key> get <row>                        a row as a card (--json: raw)
//   node bin/todo.mjs <key> claim <row> --by <session> [--note "..."] [--minutes 30]
//   node bin/todo.mjs <key> release <row> --by <session> --note "where it stands"
//   node bin/todo.mjs <key> log <row> --by <session> "what was done or found"
//   node bin/todo.mjs <key> finish <row> --by <session> --evidence "what was run and what it showed" [--pr-url <url>]
//   node bin/todo.mjs <key> ask <row> --by <session> --question "..." [--options "A|B"] [--recommended A] [--why "..."] [--blocking]
//   node bin/todo.mjs <key> coordinate [--max 4] [--since <iso>] [--no-cleanup]   the top chat's report and one brief per ready row
//   node bin/todo.mjs <key> add <row-id> '<json>'            new row; gets no, place, createdAt, updatedAt
//   node bin/todo.mjs <key> update <row | meta/summary> '<json>'   merge; sets updatedAt (status done: use finish, or --force)
//   node bin/todo.mjs <key> delete <row-id>
//   node bin/todo.mjs <key> rules                          the rules agents must follow (--force: the owner's own correction)
//   node bin/todo.mjs <key> systems [Linux,Windows | --clear]   the project's systems (sub-boards); no list: show them
//   node bin/todo.mjs <key> chart [<id>] [--system S]       flow charts with each step's progress
//   node bin/todo.mjs <key> chart set '<json>' [--by s]     add or replace a flow chart (see README, "Flow charts")
//   node bin/todo.mjs <key> chart remove <id>               remove a flow chart
//   node bin/todo.mjs <key> pause | resume                 the owner's Pause button: no agent starts a new task
//   node bin/todo.mjs <key> nonstop on|off                 the owner's Non-stop button: background workers go on until all is done
//   node bin/todo.mjs <key> context                        what every agent on this project is told
//   node bin/todo.mjs <key> stats                          tries: right, wrong, no answer, and minutes per right answer
//   node bin/todo.mjs <key> guide [outcomes|agents|tools|safety|nonstop|look WORDS]   how to get work done well
//   node bin/todo.mjs <key> tools find <need or words> | tools use <name> [--call X --args '<json>'] [--reason "..."] [--by s]
//   node bin/todo.mjs <key> tools                          the tools this board knows, and who allowed them
// --system <name> on list, next, claim, release, log, finish, ask, done and update works on that
// system's sub-board; without it, this computer's system (TODO_SYSTEM, else
// the operating system) is used. A row's "systems" (add/update JSON) lists the systems it is for.
// <row> is a number ("012") or an id. A json argument that starts with @ is read from that file.
import fs from 'node:fs';
import path from 'node:path';
import {
  ACK_KINDS, ackRow, addRow, askRow, cardOf, coordinate, inboxItems, markDone, claimRow, deleteRow, isPaused, keepGoing, rowList, PAUSED, finishRow, getDoc, inboxLines, listLines, searchLines, numberOf, pad,
  projectsFor, readyRows, releaseRow, rowsOf, updateRow, setChart, removeChart, chartText,
} from '../server/lists.mjs';
import { rulesText } from '../server/rules.mjs';
import { statsLine } from '../server/attempts.mjs';
import { contextText, withContext } from '../server/context.mjs';
import { readAloud } from '../server/handbook.mjs';
import { NEEDS, guideText } from '../server/knowledge.mjs';
import { askBoard } from '../server/toolservice.mjs';
import { REGISTRY, config, findList, load, now, save, withLock, write } from '../server/store.mjs';

const args = process.argv.slice(2);
const SWITCHES = new Set(['--codex', '--json', '--owner', '--all', '--claim', '--blocking', '--force', '--no-cleanup', '--clear']); // flags that take no value
// Words that are not flags or flag values, in order: key, command, target, then the JSON or log text.
// A lone "--" ends the flags: everything after it is text, even when it starts with "--".
// Read once, in order: what follows a flag is its value, also when it looks like a flag itself.
const positional = [], given = new Map();
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--') { positional.push(...args.slice(i + 1)); break; }
  if (!args[i].startsWith('--')) positional.push(args[i]);
  else if (SWITCHES.has(args[i])) given.set(args[i], true);
  else { if (!given.has(args[i])) given.set(args[i], args[i + 1]); i++; }
}
const [key, command, target, raw] = positional;
const flag = (name) => given.has(`--${name}`);
const value = (name) => { const v = given.get(`--${name}`); return v === true ? undefined : v; };
// --force is the owner's own correction: it skips the rules for agents (server/rules.mjs).
const rules = !flag('force');
const USAGE = 'Usage: todo.mjs projects | register <key> ... | <key> list|search|inbox|ack|done|next|coordinate|get|claim|release|log|finish|ask|add|update|delete|systems|chart|rules|guide|tools|stats|pause|resume|nonstop ...';

function body() {
  if (!raw) throw new Error('Missing JSON');
  return JSON.parse(raw.startsWith('@') ? fs.readFileSync(raw.slice(1), 'utf8') : raw);
}

function by() {
  const name = value('by');
  if (!name) throw new Error(`${command} needs --by <session name>`);
  return value('system') ? { name, system: value('system') } : name;
}


function systems() {
  if (flag('clear')) { updateRow(key, 'meta/summary', { systems: null }); return 'Systems cleared: one board, no sub-boards.'; }
  if (!target) {
    const list = load(findList(key).file).docs['meta/summary']?.systems;
    return Array.isArray(list) && list.length ? `Systems: ${list.join(', ')}` : 'No systems: one board, no sub-boards.';
  }
  const list = target.split(',').map((s) => s.trim()).filter(Boolean);
  updateRow(key, 'meta/summary', { systems: list });
  return `Systems: ${list.join(', ')}`;
}

async function tools() {
  if (!target) {
    const known = Object.entries(load(findList(key).file).docs['meta/summary']?.tools ?? {});
    return known.map(([name, t]) => `${t.status.padEnd(8)} ${name} (${t.decidedBy === 'owner' ? 'you decided' : t.why.join('; ')})`).join('\n') || 'No tools yet.';
  }
  const words = positional.slice(3).join(' ');
  const request = target === 'find' ? (Object.hasOwn(NEEDS, words) ? { need: words } : { query: words })
    : { name: raw, reason: value('reason'), call: value('call'), ...(value('args') ? { args: JSON.parse(value('args')) } : {}) };
  return (await askBoard(Number(process.env.TODO_PORT) || (config().port ?? 47615), key, { action: target, agent: value('by') ?? 'command line', ...request })).text;
}

function register() {
  const name = command;
  const label = value('label');
  const match = value('match');
  const file = value('file');
  if (!/^[a-z0-9-]{2,40}$/.test(name ?? '') || !label || !match || !file || !path.isAbsolute(file)) {
    throw new Error('Usage: todo.mjs register <key> --label "..." --match "..." --file "<absolute path to the project\'s own todo.json>"');
  }
  new RegExp(match); // throws on a bad pattern
  const entry = { key: name, label, match, file: file.split(path.sep).join('/') };
  const registry = withLock(REGISTRY, (stillMine) => {
    const now = config(), at = now.projects.findIndex((p) => p.key === name);
    if (at >= 0) now.projects[at] = entry; else now.projects.push(entry);
    save(REGISTRY, now, stillMine); return now;
  });
  if (!load(entry.file).docs['meta/summary']) {
    write(entry.file, 'set', 'meta/summary', { updatedAt: now(), now: 'New list.', run: { active: false } });
  }
  console.log(`${name} registered: http://127.0.0.1:${registry.port}/${name}`);
}

function next() {
  const me = by();
  const effort = flag('effort') ? value('effort') ?? '' : undefined;
  const ready = readyRows(rowsOf(key, typeof me === 'object' ? me : {}).rows, me, Date.now(), effort);
  if (!ready.length) return 'Nothing is ready.';
  if (flag('claim')) claimRow(key, ready[0].id, me, { effort, rules });
  else if (isPaused(rowsOf(key).data)) return PAUSED;
  const { rows } = rowsOf(key, typeof me === 'object' ? me : {});
  return withContext(key, cardOf(rows.find((r) => r.id === ready[0].id), rows), flag('claim') ? { to: typeof me === 'object' ? me.name : me, task: `${ready[0].no ?? ''} ${ready[0].title}`.trim() } : {});
}

try {
  if (key === 'projects') {
    const out = projectsFor(value('cwd') ?? '');
    if (flag('json')) console.log(JSON.stringify(out));
    else for (const p of out) console.log(`${p.key.padEnd(12)} ${p.isLocal ? 'local ' : 'online'} ${p.href}  ${p.label}`);
  } else if (key === 'register') {
    register();
    if (flag('codex')) {
      const { install } = await import('./codex-service.mjs');
      install('--codex',command,value('repo'));
    }
  }
  else if (!key || !command) throw new Error(USAGE);
  else if (command === 'list') console.log(listLines(key, { section: value('section'), ownerOnly: flag('owner'), all: flag('all'), by: value('by'), system: { name: value('by') ?? null, system: value('system') ?? undefined } }).join('\n'));
  else if (command === 'search') console.log(searchLines(key, positional.slice(2).join(' '), {
    section: value('section'), all: flag('all'),
  }).join('\n'));
  else if (command === 'inbox') {
    if (flag('json')) console.log(JSON.stringify(inboxItems(key), null, 1));
    else console.log(inboxLines(key).join('\n') || 'Nothing new from the owner.');
  } else if (command === 'ack') {
    if (!target) throw new Error('Usage: todo.mjs <key> ack <row> [--only new,answer,note,action,moved]');
    const only = value('only') ? value('only').split(',').map((kind) => kind.trim()).filter(Boolean) : ACK_KINDS;
    const marked = ackRow(key, target, only);
    console.log(marked.length ? `${target}: marked ${marked.join(', ')} handled` : `${target}: nothing to mark`);
  } else if (command === 'done') {
    const rows = markDone(key, positional.slice(2), { version: value('version'), note: value('note'), system: value('system'), rules });
    console.log(`${rows.length} row${rows.length === 1 ? '' : 's'} done: ${rows.map((row) => pad(row.no)).join(', ')}`);
  }
  else if (command === 'next') console.log(next());
  else if (command === 'coordinate') console.log(coordinate(key, { max: value('max') === undefined ? 4 : Number(value('max')), cleanup: !flag('no-cleanup'), since: value('since'), by: value('system') ? { name: null, system: value('system') } : undefined }));
  else if (command === 'get') {
    const doc = getDoc(key, target);
    if (!doc || flag('json') || String(target).includes('/')) console.log(JSON.stringify(doc, null, 1));
    else { const { rows } = rowsOf(key, value('system') ?? null); console.log(cardOf(rows.find((r) => r.no === doc.no && r.title === doc.title) ?? doc, rows)); }
  } else if (command === 'claim') { const { row } = claimRow(key, target, by(), { note: value('note'), minutes: value('minutes'), rules }); console.log(`${numberOf(row)} claimed until ${row.claim.until}`); }
  else if (command === 'release') console.log(releaseRow(key, target, by(), { note: value('note'), rules }));
  else if (command === 'rules') console.log(rulesText());
  else if (command === 'guide') console.log(target === 'look' ? readAloud(process.argv.slice(5).join(' ')) : guideText(target));
  else if (command === 'context') console.log(contextText(key) || 'No context yet. Write it on the page, or as .md files in .todo/context.');
  else if (command === 'stats') console.log(statsLine(rowList(load(findList(key).file))) || 'No tries yet.');
  else if (command === 'tools') console.log(await tools());
  else if (command === 'keep-going') console.log(JSON.stringify(keepGoing(key)));
  else if (command === 'pause' || command === 'resume') { updateRow(key, 'meta/summary', { dispatchPaused: command === 'pause' }); console.log(command === 'pause' ? 'Paused: no agent starts a new task.' : 'Going on.'); }
  else if (command === 'nonstop') {
    if (!['on', 'off'].includes(target)) throw new Error('nonstop on | off');
    updateRow(key, 'meta/summary', { nonStop: target === 'on', nonStopAt: now(), ...(target === 'on' ? { dispatchPaused: false } : {}) }); console.log(`Non-stop is ${target}.`);
  }
  else if (command === 'log') { if (!raw) throw new Error('Missing log text'); updateRow(key, target, {}, { by: by(), log: raw }); console.log(`${target} logged`); }
  else if (command === 'systems') console.log(systems());
  else if (command === 'chart') {
    if (target === 'set') { const c = setChart(key, body(), { by: value('by') ?? undefined }); console.log(chartText(key, c.id, value('system') ? { name: null, system: value('system') } : null).join('\n')); }
    else if (target === 'remove') { if (!raw) throw new Error('chart remove <id>'); removeChart(key, raw); console.log(`Chart ${raw} removed`); }
    else console.log(chartText(key, target ?? null, value('system') ? { name: null, system: value('system') } : null).join('\n'));
  }
  else if (command === 'finish') console.log(finishRow(key, target, by(), { evidence: value('evidence'), prUrl: value('pr-url'), rules }));
  else if (command === 'ask') {
    console.log(askRow(key, target, by(), { question: value('question'), options: (value('options') ?? '').split('|').filter(Boolean),
      recommended: value('recommended'), why: value('why'), blocking: flag('blocking'), rules }));
  } else if (command === 'add') console.log(`${pad(addRow(key, target, body(), { rules }).no)} ${target} added`);
  else if (command === 'update') {
    const patch = body();
    if (patch.status === 'done' && !flag('force')) throw new Error('Use finish to mark a row done: it needs --evidence of how the work was checked (or --force for an owner correction).');
    // Named, it is a session's change: a task another session holds is refused.
    updateRow(key, target, patch, { system: value('system'), rules, ...(value('by') && !flag('force') ? { by: by() } : {}) }); console.log(`${target} updated`);
  }
  else if (command === 'delete') { deleteRow(key, target); console.log(`${target} deleted`); }
  else throw new Error(USAGE);
} catch (error) {
  console.error(error.message + (error.rules ? ' The owner can add --force to finish it as it is.' : ''));
  process.exit(1);
}
