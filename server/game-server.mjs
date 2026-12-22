// A game runs arbitrary JavaScript. Give each build its own loopback origin,
// never a route on Smia's origin (even a sandboxed URL might be opened directly).
// This server has no API, no CORS and no way to select a different directory.
// A random path also prevents other local pages guessing a game URL by port.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { pipeline } from 'node:stream';

const bridge = Buffer.from('<script>' + fs.readFileSync(new URL('./game-bridge.js', import.meta.url), 'utf8') + '</script>');
const types = new Map(Object.entries({
  html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript',
  json: 'application/json', map: 'application/json', wasm: 'application/wasm', webmanifest: 'application/manifest+json',
  txt: 'text/plain', xml: 'application/xml', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', opus: 'audio/ogg',
  mp4: 'video/mp4', webm: 'video/webm', gltf: 'model/gltf+json', glb: 'model/gltf-binary',
}));

export function serveGame(game, prefix, smiaPort) {
  return (req, res) => {
    const refuse = status => { res.writeHead(status); res.end(); };
    if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return refuse(403);
    if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405);
    // No persistent service worker on a port that might be reused after exit.
    if (req.headers['service-worker'] || req.headers['sec-fetch-dest'] === 'serviceworker') return refuse(403);
    if (!req.url.startsWith(prefix)) return refuse(404);
    let fd;
    try {
      const [raw, query] = req.url.slice(prefix.length).split('?');
      const name = decodeURIComponent(raw);
      const { real, stat } = game.asset(name);
      fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      const opened = fs.fstatSync(fd);
      if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.nlink !== 1) return refuse(404);
      const encoding = /\.(br|gz)$/i.exec(name)?.[1].toLowerCase();
      const ext = path.extname(encoding ? name.slice(0, -3) : name).slice(1).toLowerCase();
      const headers = {
        'content-type': types.get(ext) || 'application/octet-stream',
        'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp',
        'permissions-policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), display-capture=()',
        // Engine loaders often use inline scripts, WASM, generated JS and blob workers.
        'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' blob: data:; base-uri 'self'; form-action 'none'; frame-ancestors http://127.0.0.1:" + smiaPort + " http://localhost:" + smiaPort,
      };
      if (encoding) headers['content-encoding'] = encoding === 'gz' ? 'gzip' : 'br';
      // Stream even large single-file games. Insert controls after the doctype
      // in the iframe only. Leave the project and standalone build untouched.
      const embed = name === 'index.html' && new URLSearchParams(query).has('preview');
      let start = 0, before;
      if (embed) {
        const head = Buffer.alloc(1024);
        const text = head.toString('utf8', 0, fs.readSync(fd, head));
        start = Buffer.byteLength(/^\uFEFF?(?:\s*<!doctype[^>]*>)?/i.exec(text)[0]);
        before = head.subarray(0, start);
      }
      res.writeHead(200, { ...headers, 'content-length': opened.size + (embed ? bridge.length : 0) });
      if (req.method === 'HEAD') return res.end();
      if (embed) { res.write(before); res.write(bridge); }
      const stream = fs.createReadStream(real, { fd, start });
      fd = undefined;
      pipeline(stream, res, () => {});
    } catch { refuse(404); }
    finally { if (fd !== undefined) fs.closeSync(fd); }
  };
}

const running = new Map();
export async function preview(game, smiaPort) {
  const previous = running.get(game.folder);
  if (previous) return previous;
  if (running.size >= 32) throw new Error('Too many games are open. Try again in a few minutes.');
  const prefix = '/game/' + randomBytes(24).toString('hex') + '/';
  const server = http.createServer(serveGame(game, prefix, smiaPort));
  const ready = (async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    server.unref();
    let idle;
    function touch() {
      clearTimeout(idle);
      idle = setTimeout(() => { running.delete(game.folder); server.close(); }, 30 * 60 * 1000);
      idle.unref();
    }
    server.on('request', touch);
    touch();
    return { url: 'http://127.0.0.1:' + server.address().port + prefix + 'index.html' };
  })();
  running.set(game.folder, ready);
  try { return await ready; } catch (error) { running.delete(game.folder); throw error; }
}
