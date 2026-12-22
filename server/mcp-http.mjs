// A separate loopback listener. Nothing here can change its settings or select a board.
import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { createSession, ownProject } from '../mcp/server.mjs';

const LIMIT = 300000;
const localOrigin = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/;
function allowed(req, port, password) {
  const { host, origin, authorization } = req.headers;
  if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return 403;
  // AI apps are programs, not web pages. A browser marks its requests: a page from another site or port is never let in.
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return 403;
  if (origin !== undefined) {
    const match = localOrigin.exec(origin);
    if (!match || Number(match[1]) > 65535) return 403;
  }
  if (password) {
    const want = Buffer.from('Bearer ' + password), got = Buffer.from(authorization || '');
    if (got.length !== want.length || !timingSafeEqual(want, got)) return 401;
  }
}

function respond(res, status, body) {
  res.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json',
    ...(status === 401 ? { 'www-authenticate': 'Bearer' } : {}) });
  res.end(body && JSON.stringify(body));
}

function transport(port, password, project) {
  const sessions = new Map(), streams = new Set();
  let stopped = false;
  function drop(id) {
    const client = sessions.get(id);
    if (!client) return;
    sessions.delete(id);
    client.rpc.close();
    for (const stream of client.streams) stream.end();
  }
  // When full, the longest-unused session without an open stream makes room: one-shot callers must not lock everyone out.
  function room() {
    if (sessions.size < 128) return true;
    let oldest = null;
    // One-off callers (a tools/call without initialize) go first, then the longest-unused started session.
    const rank = c => (c.oneOff ? 0 : 1);
    for (const c of sessions.values()) if (!c.streams.size && (!oldest || rank(c) < rank(oldest) || (rank(c) === rank(oldest) && c.used < oldest.used))) oldest = c;
    if (oldest) drop(oldest.id);
    return sessions.size < 128;
  }
  function open() {
    const id = randomUUID();
    const client = { rpc: createSession(project), id, used: Date.now(), streams: new Set() };
    sessions.set(id, client);
    return client;
  }
  const sweep = setInterval(() => {
    for (const client of sessions.values()) {
      if (!client.streams.size && Date.now() - client.used > 30 * 60000) drop(client.id);
    }
  }, 60000).unref();

  async function route(req, res) {
    const refused = allowed(req, port, password);
    if (refused) return respond(res, refused);
    const { pathname, searchParams } = new URL(req.url, 'http://127.0.0.1');
    const legacy = pathname === '/messages';
    if (!legacy && pathname !== '/mcp' && pathname !== '/sse') return respond(res, 404);
    const id = legacy ? searchParams.get('sessionId') : req.headers['mcp-session-id'];
    let client = sessions.get(id);
    if ((legacy && !client?.sse) || (!legacy && id !== undefined && (!client || client.sse))) return respond(res, 404);
    if (req.method === 'DELETE' && pathname === '/mcp' && client) {
      drop(id);
      return respond(res, 204);
    }
    if (req.method === 'GET' && !legacy) {
      if (streams.size >= 64) return respond(res, 429);
      if (pathname === '/sse') {
        if (client) return respond(res, 400);
        if (!room()) return respond(res, 429);
        client = open();
        client.sse = res;
      }
      streams.add(res);
      client?.streams.add(res);
      res.on('close', () => {
        streams.delete(res);
        client?.streams.delete(res);
        if (client?.sse) drop(client.id);
      });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(client?.sse ? `event: endpoint\ndata: /messages?sessionId=${client.id}\n\n` : ': connected\n\n');
      return;
    }
    if (req.method !== 'POST' || pathname === '/sse') return respond(res, 405);
    // A JSON body only: a page's "simple" text/plain post, which needs no browser permission check, is refused before it is read.
    if (!/^application\/json\s*(;|$)/i.test(req.headers['content-type'] || '')) { req.resume(); return respond(res, 415); }

    let bytes = 0;
    const chunks = [];
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      bytes += chunk.length;
      if (bytes > LIMIT) { req.resume(); return respond(res, 413); }
      chunks.push(chunk);
    }
    if (stopped || (client && !sessions.has(id))) return respond(res, 404);
    let message;
    try { message = JSON.parse(Buffer.concat(chunks).toString()); }
    catch { return respond(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
    if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string' ||
        (message.id !== undefined && !['number', 'string'].includes(typeof message.id))) {
      return respond(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } });
    }
    // Clients keep the returned id across POSTs. Never share an anonymous caller's claims.
    if (!client && message.id !== undefined && ['initialize', 'tools/call'].includes(message.method)) {
      if (!room()) return respond(res, 429);
      client = open();
      client.oneOff = message.method !== 'initialize';
      res.setHeader('Mcp-Session-Id', client.id);
    }
    if (client) client.used = Date.now();
    const rpc = client?.rpc ?? createSession(project), pending = rpc.handle(message);
    // A caller that goes away mid-call (a long todo_wait) cancels it, so nothing is claimed for nobody.
    if (!legacy && message.id !== undefined) res.on('close', () => { if (!res.writableFinished) rpc.handle({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: message.id } }); });
    if (legacy) respond(res, 202);
    const response = await pending;
    if (legacy) {
      if (response && !client.sse.writableEnded) client.sse.write('event: message\ndata: ' + JSON.stringify(response) + '\n\n');
    } else respond(res, response ? 200 : 202, response);
  }
  return {
    serve(req, res) {
      return route(req, res).catch(() => { if (!res.headersSent) respond(res, 400); else res.destroy(); });
    },
    close() {
      stopped = true;
      clearInterval(sweep);
      for (const id of sessions.keys()) drop(id);
      for (const stream of streams) if (!stream.writableEnded) stream.end();
    },
  };
}

export class McpHttp {
  status = { running: false };
  #pending = Promise.resolve();
  #server;
  #transport;

  configure(options) {
    // Serialize rapid edits, including a stop while the port is still binding.
    this.#pending = this.#pending.then(() => this.#apply(options));
    return this.#pending;
  }

  async #apply({ mcpHttp, mcpPort, mcpPassword, mcpProject }) {
    this.status = { running: false };
    this.#transport?.close();
    this.#transport = null;
    if (this.#server) {
      await new Promise(resolve => {
        this.#server.close(resolve);
        this.#server.closeAllConnections();
      });
      this.#server = null;
    }
    if (!mcpHttp) return;
    try {
      const project = process.env.TODO_PROJECT || mcpProject || ownProject();
      this.#transport = transport(mcpPort, mcpPassword, project);
      const server = this.#server = http.createServer(this.#transport.serve);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(mcpPort, '127.0.0.1', resolve);
      });
      this.status = { running: true, url: 'http://127.0.0.1:' + mcpPort + '/mcp', project };
    } catch (error) {
      this.#transport?.close();
      this.#transport = null;
      this.#server = null;
      this.status.error = error.code === 'EADDRINUSE' ? 'Port ' + mcpPort + ' is already in use.' : error.message;
    }
  }
}
