// What Smia's Plugins page shows and changes: tools of a board, and the plugins and MCP servers of the
// agent programs on this computer. Everything here is the owner's own click.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { programEnv, programOf, startOf } from './settings.mjs';
import { promisify } from 'node:util';
import { findList, now, transact } from './store.mjs';
import { craftApps, craftFolder, craftId, craftLine } from './craft.mjs';
import { NEEDS } from './knowledge.mjs';
import { alsoGet, installing } from './install.mjs';
import { checkTool, findTools, recordOf } from './tools.mjs';
import { imageOf } from './toolbox.mjs';

const start = promisify(execFile), run = (program, args, options) => { const [first, ...more] = startOf(program); return start(first, [...more, ...args], options); };
/// Several pages or clicks at once share one look.
const shared = (fn) => { let now = null; return () => (now ??= fn().finally(() => { now = null; })); };
const env = programEnv, SELF = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url));
const ask = async (program, args) => JSON.parse((await run(program, args, { env: env(), timeout: 20000, maxBuffer: 8e6, cwd: os.homedir() })).stdout);
const text = (v, n = 200) => String(v ?? '').slice(0, n);
export const needs = () => Object.entries(NEEDS).map(([need, n]) => ({ need, name: n.name, what: n.what }));

/// Plugins of Claude Code and MCP servers of Codex. A program that is not here gives null.
export const installed = shared(async () => {
  const [claude, codex] = await Promise.all([ask(programOf('claude'), ['plugin', 'list', '--json']).catch(() => null), ask(programOf('codex'), ['mcp', 'list', '--json']).catch(() => null)]);
  // Only names and states: an MCP server's settings can hold keys.
  return { claude: claude?.map((p) => ({ id: text(p.id), version: text(p.version, 40), enabled: p.enabled === true, from: text(p.scope, 20), change: p.scope === 'user' && !/@(builtin|skills-dir)$/.test(p.id) })) ?? null,
    codex: codex?.map((p) => ({ id: text(p.name), enabled: p.enabled === true })) ?? null };
});

/// Where Claude Code's plugins lie, for reading the names of their skills.
export async function pluginFolders() { return (await ask(programOf('claude'), ['plugin', 'list', '--json'])).filter((p) => !/@builtin$/.test(p.id)).map((p) => ({ name: text(p.id).split('@')[0], folder: typeof p.installPath === 'string' && path.isAbsolute(p.installPath) ? p.installPath : null, on: p.enabled === true })); }

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/;
/// The MCP servers the owner added to Claude Code and Codex. Keys and passwords in them are never sent on.
export const mcpServers = shared(async () => {
  let claude = null; try { claude = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).mcpServers ?? {}; } catch { /* no Claude Code */ }
  const codex = await ask(programOf('codex'), ['mcp', 'list', '--json']).catch(() => null);
  // Only the program and, for the usual starters, what they start: any other argument can be a password.
  const line = (t) => {
    if (t?.url) try { return new URL(t.url).origin; } catch { return ''; }
    const command = text(t?.command, 160), rest = (t?.args ?? []).filter((a) => !/^(-y|--yes|--)$/.test(a)), first = String(rest[0] ?? '');
    return /^(npx|bunx|uvx|pipx|node|bun|deno|python3?|docker|podman)(\.exe|\.cmd)?$/i.test(path.basename(command)) && !/[=:]\/\/|=|^-/.test(first) ? text(`${command} ${first}`.trim(), 200) : command;
  };
  return { self: SELF, claude: claude && Object.entries(claude).map(([name, t]) => ({ name, what: line(t), app: craftId(t.args), on: true, board: (t.args ?? []).some((a) => /mcp[\\/]server\.mjs$/.test(a)) })),
    codex: codex?.map((c) => ({ name: text(c.name, 80), what: line(c.transport), app: craftId(c.transport?.args), on: c.enabled === true, board: (c.transport?.args ?? []).some((a) => /mcp[\\/]server\.mjs$/.test(a)) })) ?? null };
});
/// "a 'b c' d" as a list. No shell is ever involved.
export const words = (line) => [...String(line).matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
/// The Craft apps with what they offer, for the page; `again` asks them anew.
export const craft = async (again) => ({ folder: craftFolder(), apps: (await craftApps(again)).map(({ id, name, tools, off, held, error, shared }) => ({ id, name, tools, off, held, error, shared })) });
export async function changeMcp({ action, where, name, line, app }) {
  let ready = null; if (action === 'add' && app !== undefined) ({ name, parts: ready } = await craftLine(app));
  if (!['claude', 'codex'].includes(where)) throw new Error('claude or codex');
  if (!NAME.test(name ?? '')) throw new Error('A name of letters, numbers and dashes');
  const program = programOf(where), go = (args) => run(program, args, { env: env(), timeout: 30000, cwd: os.homedir() }).catch((e) => { throw new Error(text(String(e.stderr || e.message).trim().split('\n').at(-1), 300)); });
  if (action === 'remove') await go(where === 'claude' ? ['mcp', 'remove', '-s', 'user', name] : ['mcp', 'remove', name]);
  else if (action === 'add') {
    const parts = ready ?? (line === 'board' ? [process.execPath, SELF] : words(line));
    if (!parts.length) throw new Error('Give an address (https://...) or the command that starts it');
    const now = (await mcpServers())[where]; if (now?.some((s) => s.name === name)) throw new Error('There is one with that name already');
    if (parts.length === 1 && /^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(parts[0])) await go(where === 'claude' ? ['mcp', 'add', '-s', 'user', '-t', 'http', name, parts[0]] : ['mcp', 'add', name, '--url', parts[0]]);
    else if (/^\w+:\/\//.test(parts[0]) || parts[0].startsWith('-')) throw new Error('Give an https:// address or a command');
    else await go(where === 'claude' ? ['mcp', 'add', '-s', 'user', name, '--', ...parts] : ['mcp', 'add', name, '--', ...parts]);
  } else throw new Error('add or remove');
  return mcpServers();
}

// ---- Claude Code plugins the owner can get. The list is Claude Code's own, from its marketplaces.
let shelf = null, shelfAt = 0;
const available = async () => { if (!shelf || Date.now() - shelfAt > 6e5) { shelf = (await ask(programOf('claude'), ['plugin', 'list', '--available', '--json'])).available ?? []; shelfAt = Date.now(); } return shelf; };
const PLUGIN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}@[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/, repoOf = (p) => { const u = String(p.source?.url ?? (p.source?.repo ? `https://github.com/${p.source.repo}` : '')).replace(/\.git$/, ''); return /^https:\/\/(github|gitlab)\.com\//.test(u) ? u : ''; };
async function browsePlugins(query) {
  const words = String(query ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [], have = new Set((await installed()).claude?.map((p) => p.id)); 
  const score = (p) => { const n = p.name.toLowerCase(), d = String(p.description ?? '').toLowerCase(); let s = 0; for (const w of words) { if (n === w) s += 30; else if (n.includes(w)) s += 12; else if (new RegExp(`(^|[^\\p{L}\\p{N}])${w}`, 'u').test(d)) s += 3; else return 0; } return s + Math.log10(1 + (Number(p.installCount) || 0)); };
  return { more: (await available()).filter((p) => PLUGIN.test(p.pluginId)).map((p) => ({ p, s: score(p) })).filter((x) => !words.length || x.s > 0).sort((a, b) => b.s - a.s).slice(0, 24).map(({ p }) => ({ id: p.pluginId, name: text(p.name, 80), description: text(p.description, 260), from: text(p.marketplaceName, 80), users: Number(p.installCount) || 0, repo: repoOf(p), fixed: /^[a-f0-9]{40}$/.test(p.source?.sha ?? '') || typeof p.source === 'string', have: have.has(p.pluginId) })) };
}
/// A plugin that lies in its marketplace's own Git repository: each file's fingerprint there, or null.
export async function shelfPrints(shelfDir, source) {
  if (typeof source !== 'string' || !/^\.\/[\w.-]+(\/[\w.-]+)*$/.test(source) || source.split('/').includes('..')) return null; const at = source.slice(2), git = async (...a) => (await run('git', ['-C', shelfDir, ...a], { timeout: 20000, maxBuffer: 3e7 })).stdout;
  try {
    if (fs.realpathSync(String(await git('rev-parse', '--show-toplevel')).trim()) !== fs.realpathSync(shelfDir)) return null; const prints = new Map();
    for (const l of String(await git('ls-tree', '-r', '-z', 'HEAD', '--', at)).split('\0')) { const m = l.match(/^(100\d{3}|120000) blob ([a-f0-9]{40}|[a-f0-9]{64})\t(.+)$/s); if (m && m[3].startsWith(`${at}/`)) prints.set(m[3].slice(at.length + 1), { print: m[2], link: m[1] === '120000' }); } return prints.size ? prints : null;
  } catch { return null; }
}
/// Every file in the folder is one of these, unchanged, and none is missing.
export function samePrints(dir, prints) {
  const seen = new Set(), walk = (d, at) => fs.readdirSync(d, { withFileTypes: true }).every((e) => {
    const name = at + e.name, file = path.join(d, e.name); if (e.isDirectory()) return name === '.git' || walk(file, `${name}/`); const want = prints.get(name); if (!want) return /^\.(in_use|orphaned_at)$/.test(name); if (e.isSymbolicLink() !== want.link) return false;
    const b = want.link ? Buffer.from(fs.readlinkSync(file)) : fs.readFileSync(file); seen.add(name); return createHash(want.print.length === 64 ? 'sha256' : 'sha1').update(`blob ${b.length}\0`).update(b).digest('hex') === want.print;
  }); return walk(dir, '') && seen.size === prints.size;
}
/// Fetch, compare, look for viruses, and only then turn it on.
async function getPlugin(id) {
  const p = PLUGIN.test(id ?? '') && (await available()).find((x) => x.pluginId === id); if (!p) throw new Error('That plugin is no longer listed'); if (installing(`plugin:${id}`)) return; if ((await installed()).claude?.some((x) => x.id === id)) throw new Error('You have this plugin already');
  alsoGet(`plugin:${id}`, text(p.name, 80), async (j, { checked, question, signal }) => {
    const claude = (args) => run(programOf('claude'), args, { env: env(), timeout: 300000, cwd: os.homedir(), signal, maxBuffer: 3e7 }), want = p.source?.sha, sure = /^[a-f0-9]{40}$/.test(want ?? ''), root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins'); let kept = false, shop = null; try { shop = JSON.parse(fs.readFileSync(path.join(root, 'known_marketplaces.json'), 'utf8'))[p.marketplaceName]; } catch { /* asked below */ }
    const prints = !sure && shop?.source?.source === 'github' && shop.installLocation ? await shelfPrints(shop.installLocation, p.source) : null;
    if (!sure && !prints) await question('Its maker does not name one exact version, so it cannot be compared. Install it anyway?');
    // The install itself is inside: a broken or stopped install is taken away again too.
    try {
      j.step = 'Claude Code fetches it'; await claude(['plugin', 'install', id]);
      await claude(['plugin', 'disable', id]).catch((e) => { if (!/already|not enabled/i.test(String(e.stderr || e.message))) throw new Error('Claude Code could not hold it back while it is checked, so it was removed'); }); j.step = 'Comparing the version';
      let got = null; try { got = JSON.parse(fs.readFileSync(path.join(root, 'installed_plugins.json'), 'utf8')).plugins?.[id]?.at(-1); } catch { /* asked below */ }
      if (sure && got?.gitCommitSha && got.gitCommitSha !== want) throw new Error('This is not the version its marketplace names. It was removed'); if (sure && !got?.gitCommitSha) await question('Claude Code does not say which version it fetched, so it cannot be compared. Use it anyway?'); const dir = got?.installPath; if (!dir || !fs.existsSync(dir)) throw new Error('Claude Code did not say where it put the plugin. It was removed');
      if (prints && !samePrints(dir, prints)) throw new Error('Its files are not the ones in its marketplace. It was removed'); const virus = await checked(dir); j.step = 'Turning it on'; await claude(['plugin', 'enable', id]); kept = true; return `Ready from your next Claude session. ${prints || (sure && got.gitCommitSha) ? 'Exact version right, v' : 'V'}irus check: ${virus}.`;
    } finally { if (!kept) await run(programOf('claude'), ['plugin', 'uninstall', id], { env: env(), timeout: 60000, cwd: os.homedir() }).catch(() => {}); }
  });
}
/// A tool's container is fetched right away: by its fingerprint, so nothing else can come instead.
function fetchTool(tool) {
  const image = tool.kind === 'image' && tool.pin && imageOf(tool); if (!image) return;
  alsoGet(`tool:${tool.name}`, text(tool.title || tool.name, 80), async (j, { signal }) => { j.step = 'Fetching its container'; for (const p of ['podman', 'docker']) { try { await run(p, ['info'], { env: env(), timeout: 15000 }); } catch { continue; } await run(p, ['pull', '-q', image], { env: env(), timeout: 900000, signal, maxBuffer: 1e7 }); return 'Ready. Its fingerprint is the one Docker published.'; } throw new Error('It needs Podman or Docker. Get one under Settings, Engines'); });
}

/// "https://github.com/owner/name" and pages of mcpservers.org, mcp.so and toolradar.com: the server's name.
export function addressOf(text) {
  let u; try { u = new URL(String(text ?? '').trim()); } catch { return null; } if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, ''), p = u.pathname.split('/').filter(Boolean).map((x) => x.replace(/\.git$/, '')), name = host === 'github.com' || host === 'gitlab.com' ? p[1] : host === 'mcp.so' && /^servers?$/.test(p[0]) ? p[1] : host === 'mcpservers.org' && p[0] === 'servers' ? p.at(-1) : host === 'toolradar.com' && p[0] === 'tools' ? p[1] : null, plain = String(name ?? '').replace(/[^A-Za-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  if (plain.length < 2) throw new Error('Paste the address of one server: from GitHub, mcpservers.org, mcp.so or Toolradar');
  return { name: plain, repo: /^git(hub|lab)\.com$/.test(host) ? `https://${host}/${p[0]}/${p[1]}`.toLowerCase() : null };
}
export async function changePlugins({ action, board, need, query, name, id, on }, options = {}) {
  if (action === 'browse') return browsePlugins(query);
  if (action === 'get') { await getPlugin(id); return { started: id }; }
  if (action === 'find') {
    // An address from GitHub or one of the lists people browse: look for that server on the checked lists.
    const from = need ? null : addressOf(query), all = await findTools({ need, query: from ? from.name : query }, options), exact = from?.repo ? all.filter((t) => String(t.repo).toLowerCase().replace(/\/$/, '') === from.repo) : [];
    return { ...(from && !exact.length ? { unlisted: true } : {}), tools: (exact.length ? exact : all).slice(0, 12).map((t) => ({ name: t.name, title: t.title, description: t.description, repo: t.repo, verdict: t.verdict, why: t.why })) };
  }
  if (action === 'add') {
    const { file } = findList(board), tool = await checkTool(String(name ?? ''), options);
    if (!tool) throw new Error('That tool is no longer listed');
    if (tool.verdict === 'no') throw new Error(`This tool cannot be used: ${tool.why.join('; ')}`);
    transact(file, (data) => {
      const tools = (data.docs['meta/summary'] ??= {}).tools ??= {};
      tools[tool.name] = { ...recordOf(tool, null, { by: 'you', reason: '', at: now() }), checkedAt: now(), status: 'allowed', decidedBy: 'owner', decidedAt: now() };
    });
    if (!options.fetcher) fetchTool(tool); return { added: tool.name };
  }
  if (action === 'switch') {
    const known = (await installed()).claude?.find((p) => p.id === id);
    if (!known?.change) throw new Error('This plugin is managed by Claude itself');
    await run(programOf('claude'), ['plugin', on ? 'enable' : 'disable', known.id], { env: env(), timeout: 30000, cwd: os.homedir() });
    return installed();
  }
  throw new Error('Unknown action');
}
