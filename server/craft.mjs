// The ArtCraft apps on this computer and their own MCP servers. Smia only finds them and asks each one
// what it offers; whether an agent program gets one is the owner's click. Linux, Flatpak.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PLACES = () => [path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'flatpak/app'), '/var/lib/flatpak/app'];
const LAUNCHER = 'ai.storyteller.artcraft-launcher', NICE = { 'craft-anything': 'Craft Anything', cadcraft: 'CADCraft' };
export const craftId = (args) => (args ?? []).find((a) => /^[a-z][\w-]*(\.[\w-]+)+$/i.test(a) && /craft[^.]*$/i.test(a) && !/^\d/.test(a));
function documents() { try { const m = fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'user-dirs.dirs'), 'utf8').match(/^XDG_DOCUMENTS_DIR="(.+)"$/m); if (m) return m[1].replace(/^\$HOME/, os.homedir()); } catch { /* the usual place */ } return path.join(os.homedir(), 'Documents'); }
/// Where apps that must be held to a folder may read and write.
export const craftFolder = () => path.join(documents(), 'ArtCraft');

export function findCraft(places = PLACES()) {
  if (process.platform !== 'linux') return []; const out = new Map();
  for (const place of places) {
    let ids = []; try { ids = fs.readdirSync(place); } catch { continue; }
    for (const id of ids) {
      const short = id.split('.').at(-1); if (!/craft/i.test(short) || out.has(id)) continue; const bin = path.join(place, id, 'current/active/files/bin');
      if (id === LAUNCHER) { if (fs.existsSync(path.join(bin, 'craft-ai-mcp'))) out.set(id, { id, name: 'All Craft apps, through ArtCraft Launcher', short: 'artcraft', shared: true, program: 'craft-ai-mcp' }); continue; }
      if (!fs.existsSync(bin)) continue; out.set(id, { id, name: NICE[short] ?? short[0].toUpperCase() + short.slice(1).replace(/craft$/, 'Craft'), short, program: fs.existsSync(path.join(bin, `${short}-cli`)) ? `${short}-cli` : null });
    }
  }
  return [...out.values()].sort((a, b) => Boolean(b.shared) - Boolean(a.shared) || a.name.localeCompare(b.name));
}
// Some of the apps start only when told which folder agents may use, each generation in its own words.
const WAYS = (folder) => [[], ['--automation-read-root', folder, '--automation-write-root', folder], ['--read-root', folder, '--write-root', folder]];
const lineOf = (app, extra) => ['flatpak', 'run', `--command=${app.program}`, app.id, ...(app.shared ? ['--stdio'] : ['mcp', ...extra])];

/// Start it, ask what it offers, stop it. Nothing is opened or changed.
export function ask([program, ...args], call, limit = 15000) {
  return new Promise((done) => {
    const p = spawn(program, args, { stdio: ['pipe', 'pipe', 'pipe'] }); let buffer = '', err = '', tools, about, over = false;
    const end = (r) => { if (over) return; over = true; clearTimeout(t); p.stdin.destroy(); p.kill(); done(r); }, t = setTimeout(() => end({ error: 'It gave no answer' }), limit), say = (m) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    p.on('error', () => end({ error: 'It could not be started' })); p.stdin.on('error', () => {}); p.stderr.on('data', (d) => { err = (err + d).slice(-2000); }); p.on('close', () => end({ error: err.trim().split('\n').filter((l) => l && !/--help/.test(l))[0]?.slice(0, 200) || 'It ended at once' }));
    p.stdout.setEncoding('utf8').on('data', (d) => {
      buffer += d; const lines = buffer.split('\n'); buffer = lines.pop();
      for (const l of lines) { let m; try { m = JSON.parse(l); } catch { continue; } if (!m || typeof m !== 'object') continue;
        if (m.id === 1) { if (m.error) return end({ error: String(m.error.message).slice(0, 200) }); say({ method: 'notifications/initialized' }); say({ id: 2, method: 'tools/list' }); }
        else if (m.id === 2) { if (m.result?.tools !== undefined && !Array.isArray(m.result.tools)) return end({ error: 'It answered in a form Smia does not know' }); tools = m.result?.tools?.length ?? 0; about = (m.result?.tools ?? []).filter((t) => t?.name).slice(0, 40).map((t) => ({ name: String(t.name).slice(0, 60), about: String(t.description ?? '').replace(/\s+/g, ' ').slice(0, 140) })); if (call) say({ id: 3, method: 'tools/call', params: { name: call, arguments: {} } }); else end({ tools, about }); }
        else if (m.id === 3) end({ tools, about, off: m.result?.isError ? String(m.result.content?.[0]?.text ?? '').slice(0, 300) : undefined }); }
    });
    say({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smia', version: '1' } } });
  });
}
async function check(app, folder) {
  if (!app.program) return { error: 'This app has no MCP server' }; if (app.shared) return { ...await ask(lineOf(app, []), 'craft_list_apps'), extra: [] };
  let r; for (const extra of WAYS(folder)) { r = await ask(lineOf(app, extra)); if (r.tools) return { ...r, extra, held: extra.length > 0 }; } return r;
}
let known = null;
/// All of them, asked at the same time. The answers are kept until "Look again".
export async function craftApps(again) {
  if (known && !again) return known; const folder = documents();
  return known = (async () => { const apps = findCraft(), out = []; let next = 0; await Promise.all(Array.from({ length: 6 }, async () => { while (next < apps.length) { const i = next++; out[i] = { ...apps[i], ...await check(apps[i], folder) }; } })); return out; })().catch((e) => { known = null; throw e; });
}
/// What an agent program has to start for this app.
export async function craftLine(id) {
  const app = (await craftApps()).find((a) => a.id === id); if (!app || !app.tools) throw new Error('This app\'s MCP server does not answer'); const folder = craftFolder(); if (app.held) fs.mkdirSync(folder, { recursive: true });
  return { name: app.short, parts: lineOf(app, app.extra.map((a) => (a.startsWith('--') ? a : folder))) };
}
