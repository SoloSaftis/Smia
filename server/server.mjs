#!/usr/bin/env node
// Local to-do page server. Serves each local list at http://127.0.0.1:<port>/<key> from a
// JSON file on this PC: no account, no sign-in, nothing leaves the machine.
// Loopback only. Exits quietly if another copy already holds the port.
import { McpHttp } from './mcp-http.mjs';
import { mcpTools } from './mcp-tools.mjs';
import { desktopLook } from './look.mjs';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Conflict, HERE, config, findList, load, version, write, writeAll } from './store.mjs';
import { RULES } from './rules.mjs';
import { Awake } from './awake.mjs';
import { changeContext, changeCoordinator, contextPage, contextSizes, coordinatorFor } from './context.mjs';
import { modelUrl, realSizes, tokensIn } from './tokens.mjs';
import { chooseFolder } from './choose.mjs';
import { apis, changeAis } from './ais.mjs';
import { changePods, pods } from './pods.mjs';
import { Voice, voiceRoute } from './voice.mjs';
import { Connections, modelSettings } from './connections.mjs';
import { refreshServers } from './ais.mjs';
import { AiService } from './aiservice.mjs';
import { changeProject, look } from './workbench.mjs';
import { games, changeGame } from './games.mjs';
import { modelBytes, models as models3d, openModel } from './models3d.mjs';
import { terminal } from './terminal.mjs';
import { build as build3d, exportModel, readScript, save as save3d, workbench as workbench3d } from './sculpt.mjs';
import { change as changeHandbook, looked, refresh, show as showHandbook } from './handbook.mjs';
import { changeInstall, state as installs, stopInstalls } from './install.mjs';
import { edit as editFiles } from './editor.mjs';
import { pageGit } from './git.mjs';
import { totalMemory } from './ghidra.mjs';
import { Helpers } from './helpers.mjs';
import { workslate, changeWorkslate } from './templates.mjs';
import { Chats, attach, attachedPath } from './chat.mjs';
import { engines } from './engines.mjs';
import { changeMemory, memoryFor } from './memory.mjs';
import { browse, changeProjects, projects } from './projects.mjs';
import { changeSettings, settings, smiaFolder } from './settings.mjs';
import { changeConnections, connections, programsUp } from './connect.mjs';
import { changeMcp, changePlugins, installed, mcpServers, needs, craft } from './plugins.mjs';
import { statsOf } from './attempts.mjs';
import { box, dropRefused, toolRequest } from './toolservice.mjs';
import { isNonStop, isPaused, liveClaim, workWaits, rowList } from './lists.mjs';
import { systemsOf } from './systems.mjs';

let registry; try { registry = config(); } catch (e) { console.error(e.message); process.exit(1); }
const { projects: lists, ...setup } = registry, port = Number(process.env.TODO_PORT) || setup.port;
const HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const ORIGINS = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
/// Which list a page was made for: a name can be given to another project while the page is open.
const listId = (list) => createHash('sha256').update(String(list.file)).digest('hex').slice(0, 16);
const PAGE = path.join(HERE, 'page.html');
// Registry text goes into HTML: escape it.
const html = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Stands in for the page's hosted database: same calls, backed by this server.
const adapter = (key, made) => `<script>
(function () {
  var base = "/api/${key}", made = "${made}", docs = {}, seen = null, listeners = [], loaded = false;
  function snap(p) { var body = docs[p]; return { id: p.split("/").pop(), exists: !!body, data: function () { return body ? JSON.parse(JSON.stringify(body)) : undefined; }, metadata: { fromCache: false, hasPendingWrites: false } }; }
  function fire() { listeners.forEach(function (f) { try { f(); } catch (e) {} }); }
  var sequence = 0, applied = 0, waiting = false;
  function pull() {
    var request = ++sequence;
    return fetch(base + "/state" + (seen ? "?since=" + encodeURIComponent(seen) : ""), { cache: "no-store", signal: window.AbortSignal && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined }).then(function (r) {
      if (!r.ok) throw new Error("Board unavailable");
      if (request >= applied) window.todoCodex = r.headers.get('X-ToDo-Codex');
      return r.status === 204 ? null : r.json();
    }).then(function (state) {
      if (request < applied) return;
      if (state && (!state.docs || typeof state.docs !== "object")) throw new Error("Invalid board");
      applied = request;
      window.todoSync = { last: Date.now(), online: true };
      if (state) { docs = state.docs; seen = state.version; loaded = true; fire(); }
    }).catch(function () {
      if (request >= applied) window.todoSync = { last: window.todoSync?.last, online: false };
    });
  }
  function send(op, p, data, changes) {
    return fetch(base + "/write", { method: "POST", headers: { "content-type": "application/json", "x-todo": "1" }, body: JSON.stringify({ op: op, path: p, data: data, changes: changes, list: made }) })
      .then(function (r) { if (!r.ok) throw { code: r.status === 409 ? "conflict" : "invalid_argument" }; seen = null; return pull(); });
  }
  function doc(p) { return { id: p.split("/").pop(), path: p,
    set: function (d) { return send("set", p, d); }, update: function (d) { return send("update", p, d); }, delete: function (d) { return send("delete", p, d); },
    onSnapshot: function (next) { var f = function () { next(snap(p)); }; listeners.push(f); if (loaded) f(); return function () {}; } }; }
  var db = { doc: doc, all: function (list) { return send("all", undefined, undefined, list); }, collection: function (c) { return { doc: function (id) { return doc(c + "/" + id); },
    onSnapshot: function (next) { var f = function () { var all = Object.keys(docs).filter(function (p) { return p.indexOf(c + "/") === 0; }).sort().map(snap); next({ docs: all, size: all.length, empty: !all.length, metadata: { fromCache: false, hasPendingWrites: false } }); }; listeners.push(f); if (loaded) f(); return function () {}; } }; } };
  window.claude = { use: function (n) { return Promise.resolve(n === "db" ? db : null); } };
  // Only while someone can see it: not while the window is hidden, nor while Smia shows another page over it.
  var inView = function () { try { return !document.hidden && (!window.frameElement || window.frameElement.offsetParent !== null); } catch (e) { return !document.hidden; } };
  // One question at a time: while an answer is slow, the next turns wait for it.
  var look = function () { if (inView() && !waiting) { waiting = true; pull().then(function () { waiting = false; }); } };
  pull(); setInterval(look, 2000); document.addEventListener("visibilitychange", look);
})();
</script>`;

const SHELL_HEAD = '<!doctype html><html><head><meta charset=utf8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><style>:root{color-scheme:light;box-sizing:border-box}body{margin:0;padding:0;font:14px -apple-system,BlinkMacSystemFont,sans-serif}img{max-width:100%}[hidden]:not([hidden=until-found i]){display:none!important}</style></head><body>';

function send(res, status, body, type = 'text/plain; charset=utf-8', policy = "frame-ancestors 'self'") {
  res.writeHead(status, {
    'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer', 'x-frame-options': 'SAMEORIGIN', 'content-security-policy': policy, // only our own workbench may show the board inside itself
  });
  res.end(body);
}

function readBody(req, max = 300000, raw = false) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (chunk) => { size += chunk.length; if (size > max) { reject(new Error('too large')); req.destroy(); } else chunks.push(chunk); });
    req.on('end', () => resolve(raw ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    // Only this machine's own pages may talk to it (blocks other sites and DNS tricks).
    if (!HOSTS.has(String(req.headers.host))) return send(res, 403, 'Forbidden');
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    const parts = url.pathname.split('/').filter(Boolean);

    // Another website may not even make us look something up.
    if (parts[0] === 'api' && ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return send(res, 403, 'Forbidden');

    if (req.method === 'GET' && parts.length === 0) {
      const links = config().projects.filter((l) => l.file).map((l) => `<p><a href="/${encodeURIComponent(l.key)}">${html(l.label)}</a></p>`).join('');
      return send(res, 200, `${SHELL_HEAD}<main style="padding:24px"><h1>To-do lists on this PC</h1>${links || '<p>No projects yet.</p>'}<p style="margin-top:28px"><a href="/app#new"><b>Start a new project</b></a> · <a href="/app">Open Smia</a></p></main></body></html>`, 'text/html; charset=utf-8');
    }
    // Smia, the window around the board. "app" in projects.json can name another web folder.
    const app = process.env.TODO_APP || config().app || path.join(HERE, '../smia/web');
    if (req.method === 'GET' && parts[0] === 'app' && parts.length <= 2 && app) {
      const name = parts.length === 2 && /^[a-z0-9-]+\.(js|css|svg|png|wasm)$|^languages\.json$|^(tool|helper)\.html$/.test(parts[1]) ? parts[1] : 'index.html';
      const type = { json: 'application/json', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', wasm: 'application/wasm', html: 'text/html' }[name.split('.').pop()];
      const file = path.join(app, name);
      if (!fs.existsSync(file)) return send(res, 404, 'Not found');
      return send(res, 200, fs.readFileSync(file), `${type}${/png|wasm/.test(type) ? '' : '; charset=utf-8'}`);
    }
    // The closed frame around a page an AI assistant made. It has no origin, so nothing in it can reach the boards,
    // and it can load nothing: the page itself is handed in by Smia, and only our one script runs.
    if (req.method === 'GET' && url.pathname === '/helper-frame' && app) {
      const script = fs.readFileSync(path.join(app, 'helper-frame.js'), 'utf8').replace(/\r\n?/g, '\n'), hash = createHash('sha256').update(script).digest('base64'), style = fs.readFileSync(path.join(app, 'helper-frame.css'), 'utf8');
      res.setHeader('x-dns-prefetch-control', 'off'); res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), clipboard-read=(), display-capture=()');
      return send(res, 200, `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>An assistant's page</title><style>${style}</style></head><body><div id="page"></div><script>${script}</script></body></html>`, 'text/html; charset=utf-8', `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts`);
    }
    // A tool call of a running AI helper: never from a web page, and only with that run's own token.
    if (req.method === 'POST' && url.pathname === '/api/helper-tool') {
      if (req.headers['x-todo'] !== '1' || req.headers.origin !== undefined) return send(res, 403, 'Forbidden');
      const { token, ...what } = JSON.parse(await readBody(req)) ?? {};
      try { return send(res, 200, JSON.stringify(await helpers.call(token, what)), 'application/json'); }
      catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
    }
    if (url.pathname === '/api/voice/hear' || url.pathname === '/api/voice/say') {
      return await voiceRoute(voice, req, url, ORIGINS, (...args) => send(res, ...args));
    }
    // The coordinator's AI and the plugins, for Smia. Reading is for this computer; changing for our page only.
    if (parts.length === 2 && parts[0] === 'api' && Object.hasOwn(SMIA, parts[1])) {
      const [read, alter] = SMIA[parts[1]];
      if (req.method === 'GET' && read) return send(res, 200, JSON.stringify(await read(url.searchParams)), 'application/json');
      if (!alter) return send(res, 405, 'Read only');
      if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
      const change = JSON.parse(await readBody(req, parts[1] === 'helpers' ? 12e6 : undefined)) ?? {};
      try { return send(res, 200, JSON.stringify(await alter(change)), 'application/json'); }
      catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
    }
    if (req.method === 'GET' && parts.length === 2 && parts[0] === 'api' && parts[1] === 'boards') {
      return send(res, 200, JSON.stringify(config().projects.filter((l) => l.file && fs.existsSync(l.file)).map((l) => {
        try {
          const data = load(l.file), rows = rowList(data), n = (f) => rows.filter(f).length;
          return { key: l.key, list: listId(l), label: l.label, open: n((r) => !['done', 'dropped'].includes(r.status)), done: n((r) => r.status === 'done'), working: n((r) => r.status === 'in_progress'), nonStop: isNonStop(data), paused: isPaused(data) };
        } catch { return { key: l.key, list: listId(l), label: l.label, broken: true }; }
      })), 'application/json');
    }
    if (req.method === 'GET' && parts.length === 1) {
      const list = findList(parts[0]);
      const page = fs.readFileSync(PAGE, 'utf8').replaceAll('__LIST_LABEL__', () => html(list.label))
        .replace('__AGENT_RULES__', () => RULES.map((rule) => `<li>${html(rule)}</li>`).join(''));
      return send(res, 200, `${SHELL_HEAD}${adapter(list.key, listId(list))}${page}</body></html>`, 'text/html; charset=utf-8');
    }
    if (parts[0] === 'api' && parts.length === 3) {
      const list = findList(parts[1]);
      if (req.method === 'POST' && req.headers['x-todo-list'] !== undefined && req.headers['x-todo-list'] !== listId(list)) return send(res, 409, JSON.stringify({ error: 'Another project has this name now. Load the page again.' }), 'application/json');
      if (req.method === 'GET' && parts[2] === 'state') {
        if (/^[a-z0-9-]{2,40}$/.test(list.key)) {
          const { pulse, stat } = heartbeat(list.key);
          if (stat) {
            const live = Date.now() - stat.mtimeMs < 15000;
            let auto = false;
            if (live && stat.isFile() && stat.size < 32) {
              try { auto = fs.readFileSync(pulse, 'utf8').startsWith('auto '); } catch { /* service restarted */ }
            }
            res.setHeader('X-ToDo-Codex', !live ? 'offline' : auto ? 'automatic' : 'online');
          }
        }
        const current = version(list.file);
        if (url.searchParams.get('since') === current) { res.writeHead(204, { 'cache-control': 'no-store' }); return res.end(); }
        return send(res, 200, JSON.stringify({ version: current, docs: load(list.file).docs }), 'application/json');
      }
      if (req.method === 'POST' && parts[2] === 'write') {
        if (req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        const { op, path: docPath, data, changes, list: made } = JSON.parse(await readBody(req));
        if (made !== undefined && made !== listId(list)) return send(res, 409, 'Another project has this address now');
        if (op === 'all') { if (!Array.isArray(changes) || changes.length > 2000 || changes.some((c) => c?.op !== 'update' || !String(c.path).startsWith('tasks/'))) return send(res, 400, 'Bad request'); writeAll(list.file, changes); return send(res, 200, JSON.stringify({ ok: true, version: version(list.file) }), 'application/json'); }
        write(list.file, op, docPath, data);
        if (docPath === 'meta/summary' && data?.tools) dropRefused(list.file);
        return send(res, 200, JSON.stringify({ ok: true, version: version(list.file) }), 'application/json');
      }
      if (parts[2] === 'chat') {
        if (req.method === 'GET') { const id = url.searchParams.get('id'); try { if (id && url.searchParams.has('older')) return send(res, 200, JSON.stringify(chats.older(list.key, id)), 'application/json'); if (id && chats.rev(list.key, id) === url.searchParams.get('rev')) { res.writeHead(204, { 'cache-control': 'no-store' }); return res.end(); } return send(res, 200, JSON.stringify(id ? chats.get(list.key, id) : chats.list(list.key)), 'application/json'); } catch { return send(res, 404, 'Not found'); } }
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        const change = JSON.parse(await readBody(req)) ?? {};
        try { return send(res, 200, JSON.stringify(await chats.change(list.key, change)), 'application/json'); }
        catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400), ...(typeof error.moved === 'string' ? { moved: error.moved } : {}) }), 'application/json'); }
      }
      if (parts[2] === 'attach') { // a file for a chat: its bytes as they are
        const picture = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
        if (req.method === 'GET') { const id = url.searchParams.get('id') ?? '', type = picture[id.split('.').pop().toLowerCase()]; let file; try { file = attachedPath(list.key, id); } catch { return send(res, 404, 'Not found'); } return type && fs.existsSync(file) ? send(res, 200, fs.readFileSync(file), type) : send(res, 404, 'Not found'); }
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        if (Number(req.headers['content-length']) > 12e6) return send(res, 422, JSON.stringify({ error: 'A file can be at most 12 MB' }), 'application/json');
        const bytes = await readBody(req, 12e6, true); try { return send(res, 200, JSON.stringify(attach(list.key, url.searchParams.get('name') ?? '', bytes)), 'application/json'); } catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (parts[2] === 'work') {
        if (req.method !== 'GET' && (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin)))) return send(res, 403, 'Forbidden');
        try { return send(res, 200, JSON.stringify(req.method === 'GET' ? await look(list.key, url.searchParams) : await changeProject(list.key, JSON.parse(await readBody(req)) ?? {})), 'application/json'); }
        catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (parts[2] === 'term') { // the bottom panel's terminal: the owner's shell, only for Smia's own page
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        try { return send(res, 200, JSON.stringify(await terminal(list.key, JSON.parse(await readBody(req, 200000)) ?? {})), 'application/json'); }
        catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (parts[2] === 'games') {
        if (req.method !== 'GET' && (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin)))) return send(res, 403, 'Forbidden');
        try {
          const result = req.method === 'GET' ? await games(list.key) : await changeGame(list.key, JSON.parse(await readBody(req)) ?? {}, { port });
          return send(res, 200, JSON.stringify(result), 'application/json');
        } catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (parts[2] === '3d') { // the 3D page: its models, a model's bytes for the preview, and opening one in a program
        if (req.method === 'GET') {
          const name = url.searchParams.get('name');
          if (url.searchParams.get('sculta') === '1') { try { return send(res, 200, JSON.stringify(await workbench3d(list.key)), 'application/json'); } catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); } }
          if (name === null) { try { return send(res, 200, JSON.stringify(await models3d(list.key)), 'application/json'); } catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); } }
          try { return send(res, 200, modelBytes(list.key, name), 'application/octet-stream'); } catch (error) { return send(res, 404, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
        }
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        // Sculta: build the page's script, save it, or export the model; otherwise open a model in a program
        try { const b = JSON.parse((await readBody(req, 2e6, true)).toString('utf8')) ?? {}; const act = { build: build3d, read: readScript, save: save3d, export: exportModel }[b.action]; return send(res, 200, JSON.stringify(act ? await act(list.key, b) : await openModel(list.key, b)), 'application/json'); }
        catch (error) { return send(res, error.conflict ? 409 : 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (['edit', 'git'].includes(parts[2])) { // the Slate Editor and Branchlane pages: only our own page, also for reading
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        const body = JSON.parse((await readBody(req, 30e6, true)).toString('utf8')) ?? {};
        try { return send(res, 200, JSON.stringify(await (parts[2] === 'git' ? pageGit : editFiles)(list.key, body)), 'application/json'); }
        catch (error) { return send(res, error.conflict ? 409 : error.missing ? 404 : 422, JSON.stringify({ error: String(error.message).slice(0, 400) }), 'application/json'); }
      }
      if (['context', 'memory'].includes(parts[2])) {
        const [show, alter] = parts[2] === 'memory' ? [memoryFor, changeMemory] : [contextPage, changeContext];
        if (req.method === 'GET') { const d = await show(list.key); if (parts[2] === 'context') await countReal(list.key, d); return send(res, 200, JSON.stringify(d), 'application/json'); }
        if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !ORIGINS.has(String(req.headers.origin))) return send(res, 403, 'Forbidden');
        const change = JSON.parse(await readBody(req));
        try { return send(res, 200, JSON.stringify(alter(list.key, change ?? {})), 'application/json'); }
        catch (error) { return send(res, error.conflict ? 409 : 422, JSON.stringify({ error: error.code ? 'The file could not be saved' : error.message }), 'application/json'); }
      }
      if (req.method === 'GET' && parts[2] === 'stats') return send(res, 200, JSON.stringify(statsOf(rowList(load(list.file)))), 'application/json');
      if (req.method === 'POST' && parts[2] === 'tools') {
        // Agents on this computer, never a web page: a page always sends its origin.
        if (req.headers['x-todo'] !== '1' || req.headers.origin !== undefined) return send(res, 403, 'Forbidden');
        const request = JSON.parse(await readBody(req));
        try { return send(res, 200, JSON.stringify(await toolRequest(list.key, request ?? {})), 'application/json'); }
        catch (error) { return send(res, 422, JSON.stringify({ error: String(error.message).slice(0, 600) }), 'application/json'); }
      }
    }
    return send(res, 404, 'Not found');
  } catch (error) {
    if (error instanceof Conflict) return send(res, 409, 'Changed since you saw it');
    return send(res, 400, 'Request refused');
  }
});

function heartbeat(key) {
  const pulse = path.join(os.homedir(), '.local/state/todoboard', key, 'heartbeat');
  return { pulse, stat: fs.statSync(pulse, {throwIfNoEntry:false}) };
}

/// Non-stop work is under way on a board: an agent is on a task, or a background worker is there to
/// take the next one.
function busyNonStop(list) {
  const data = load(list.file);
  if (!isNonStop(data)) return false;
  const views = [null, ...new Set(Object.values(data.docs).flatMap((d) => systemsOf(d)))].map((s) => rowList(data, s));
  if (views.some((rows) => rows.some((r) => liveClaim(r)))) return true;
  const { stat } = heartbeat(list.key);
  return !isPaused(data) && Boolean(stat) && Date.now() - stat.mtimeMs < 15000 && workWaits(list.key);
}
const voice = new Voice();
const awake = new Awake(), ai = new AiService(), chats = new Chats(ai), helpers = new Helpers(ai); helpers.port = port;
const models = new Connections(ai, helpers);
const mcpHttp = new McpHttp();
const about = () => {
  const { mcpPassword, ...prefs } = settings();
  return {
    settings: prefs, mcp: { ...mcpHttp.status, passwordSet: Boolean(mcpPassword), fixedProject: process.env.TODO_PROJECT },
    // The board's own version, only where the ToDoBoard plugin is part of this copy (not in Smia's).
    version: (() => { try { return JSON.parse(fs.readFileSync(path.join(HERE, '../addon/.claude-plugin/plugin.json'), 'utf8')).version; } catch { return null; } })(),
    smia: JSON.parse(fs.readFileSync(path.join(HERE, '../smia/version.json'), 'utf8')).version,
    node: process.version, memory: totalMemory(), port, folder: smiaFolder(), board: path.dirname(HERE),
    boards: config().projects.filter(p => p.file).map(p => ({ key: p.key, label: p.label, file: p.file })),
  };
};
async function saveSettings(change) {
  if (change.mcpProject) findList(change.mcpProject);
  const prefs = changeSettings(change);
  if (Object.keys(change).some(k => k.startsWith('mcp'))) await mcpHttp.configure(prefs);
  return about();
}
// What Smia's pages read, and how the owner's clicks there change it.
// Whether there is an AI on this computer to use.
const localUp = () => { const s = ai.settings(); return s.source === 'address' ? Boolean(s.url) : s.source !== 'off' && ai.models().some((m) => m.file === s.model); }, withLocal = (c) => ({ ...c, local: { ready: localUp() } });
const allAis = async (anew) => { const a = apis(); return { apis: a, up: [...(localUp() ? ['local'] : []), ...await programsUp(anew), ...a.filter((x) => x.ready).map((x) => x.id)] }; };
const withModels = async (p) => ({ ...await p, models: ai.models().map((m) => m.file) });
/// The coordinator's sizes in its model's own tokens, when that model answers now.
async function countReal(key, d) { const url = modelUrl(ai); if (url) try { await realSizes(d.sizes.coordinator, contextSizes(key).coordinator.texts, url); } catch { /* the guess stays */ } }
async function coordinatorPage() { const d = coordinatorFor(), url = modelUrl(ai), n = url ? await tokensIn(url, d.prompt.text) : null; if (n !== null) Object.assign(d.prompt, { tokens: n, how: 'real' }); return d; }
const SMIA = {
  workslate: [workslate, changeWorkslate],
  coordinator: [coordinatorPage, async (c) => { changeCoordinator(c); return coordinatorPage(); }],
  'mcp-tools': [() => ({ tools: mcpTools })],
  // Return a secret only on an explicit copy from Smia's own page.
  'mcp-header': [null, () => ({ header: 'Authorization: Bearer ' + settings().mcpPassword })],
  models: [() => models.list(), c => models.change(c)],
  voice: [() => voice.state(), (c) => voice.change(c)], look: [() => desktopLook(), async () => { throw new Error('The desktop look is only read'); }],
  choose: [async () => ({}), (c) => chooseFolder(c)], ais: [(q) => allAis(q.has('anew')), async (c) => ({ ...await changeAis(c), ...await allAis() })], pods: [() => withModels(pods()), (c) => withModels(changePods(c))], connect: [async () => ({ ...withLocal(await connections(port)), servers: await refreshServers(), modelSettings: modelSettings() }), (c) => changeConnections(c, port).then(withLocal)], ai: [() => ai.state(), (c) => ai.change(c)], needs: [async () => ({ needs: needs() })], plugins: [async () => ({ needs: needs(), ...await installed() }), changePlugins], mcp: [mcpServers, changeMcp], craft: [() => craft(), () => craft(true)], handbook: [showHandbook, changeHandbook], helpers: [() => helpers.list(), (c) => helpers.change(c)], projects: [(q) => (q.has('folder') ? browse(q.get('folder')) : projects()), changeProjects],
  install: [installs, changeInstall], engines: [() => engines(), async (c) => { if (c.id) changeSettings({ paths: { [c.id]: c.path } }); return engines(true); }], settings: [about, saveSettings] };
let lastBusy = 0;
function watch() {
  let lists = []; try { lists = config().projects; } catch { /* projects.json is being changed or is damaged: look again soon */ }
  for (const list of lists) {
    if (!list.file || !fs.existsSync(list.file)) continue;
    try { if (busyNonStop(list)) lastBusy = Date.now(); } catch { /* busy or damaged list: look again soon */ }
  }
  awake.set(Date.now() - lastBusy < 120000); // short gaps between two tasks do not count
}

let leaving = false;
const leave = () => { if (leaving) return; leaving = true; stopInstalls(); box.stopAll(); ai.stopAll(); awake.set(false); Promise.race([Promise.all([mcpHttp.configure({ mcpHttp: false }), chats.stopAll(), helpers.stopAll(), voice.stop()]), new Promise((r) => { setTimeout(r, 4000); })]).finally(() => setTimeout(() => process.exit(0), 300)); };
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, leave);
// Started by the Smia window: goes when the window does, however that ends.
if (process.argv.includes('--with-parent')) process.stdin.on('end', leave).on('error', leave).resume();

let waits = 0;
server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    // Another session already runs it: nothing to do. Any other program can hold the port for a
    // moment with a connection of its own: then try again for a while.
    if (await fetch(`http://127.0.0.1:${port}/api/boards`, { signal: AbortSignal.timeout(2000) }).then((r) => r.ok || r.status === 400, () => false)) { console.log(`already running on ${port}`); process.exit(0); }
    if (++waits <= 20) { setTimeout(() => server.listen(port, '127.0.0.1'), 500); return; }
    console.error(`Another program uses port ${port}. Change "port" in projects.json, or stop that program.`); process.exit(1);
  }
  console.error(error.message); process.exit(1);
});
server.once('listening', () => { if (!leaving) mcpHttp.configure(settings()); console.log(`to-do lists on http://127.0.0.1:${port}/`); setInterval(watch, 10000).unref(); watch(); const tend = () => { ai.sync().catch(() => {}); if (ai.working() && !(Date.now() - Date.parse(looked()) < 864e5)) refresh({ apps: false }).catch((e) => console.error('handbook:', e.message)); }; setInterval(tend, 15000).unref(); tend(); setInterval(() => { try { helpers.tick(); } catch (e) { console.error('assistants:', e.message); } }, 20000).unref(); });
server.listen(port, '127.0.0.1');
