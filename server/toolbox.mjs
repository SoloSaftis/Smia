// Runs an allowed tool (an MCP server) in a locked container and passes calls to it, so that any
// agent can use it at once, without changing the agent program's own settings.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const run = promisify(execFile);
const IDLE_MS = 10 * 60000, MAX_RUNNING = 4;
const RUNTIME = { npm: ['docker.io/library/node:lts-alpine', (p) => ['npx', '-y', `${p.package}@${p.pin}`]], pypi: ['ghcr.io/astral-sh/uv:python3.13-alpine', (p) => ['uvx', `${p.package}==${p.pin}`]] };
let engine;

/// podman (no administrator rights) before docker; null when neither works.
export async function findEngine() {
  if (engine) return engine;
  for (const name of ['podman', 'docker']) try { await run(name, ['version'], { timeout: 15000 }); return engine = name; } catch { /* the next one */ }
  return null;
}

/// The container a tool runs in: nothing of this PC inside but, when the tool is for files, the
/// project read-only. No rights, no privileges, limited memory and processes, gone when it stops.
export function containerArgs(tool, { name, folder }) {
  const [image, command] = tool.kind === 'image' ? [`docker.io/${tool.image}@${tool.pin}`, []] : [RUNTIME[tool.kind][0], RUNTIME[tool.kind][1](tool)];
  if (tool.project && !folder) throw new Error('This tool reads the project, and the project folder is not known');
  if (tool.project && /[,"\n]/.test(folder)) throw new Error('The project folder\'s name cannot be passed to a container');
  return ['run', '--rm', '-i', '--name', name, '--pull', 'missing', '--read-only', '--tmpfs', '/tmp', '--env', 'HOME=/tmp', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--pids-limit', '512', '--memory', '2g', '--cpus', '2', ...(tool.network ? [] : ['--network', 'none']),
    ...(tool.project ? ['--security-opt', 'label=disable', '--mount', `type=bind,source=${folder},target=/project,readonly`] : []), image, ...command];
}
export const imageOf = (tool) => (tool.kind === 'image' ? `docker.io/${tool.image}@${tool.pin}` : RUNTIME[tool.kind]?.[0]);
export const runnable = (tool) => Boolean(tool.pin && !tool.secrets && (tool.kind === 'image' ? /^mcp\/[a-z0-9._-]+$/i.test(tool.image) && /^sha256:[a-f0-9]{64}$/.test(tool.pin) : RUNTIME[tool.kind] && tool.package));

export class Toolbox {
  #running = new Map(); #fetching = new Map(); #opening = new Map(); #round = 0;
  constructor({ program } = {}) { this.program = program; } // tests give a program of their own
  async #engine() {
    const e = this.program ?? await findEngine();
    if (!e) throw new Error('No container program works on this computer. The owner can install Podman or Docker; until then, work without this tool.');
    return e;
  }

  /// Fetch the image first, in the background: it can take minutes, longer than a call may wait.
  async #ready(tool) {
    if (this.program) return true;
    const e = await this.#engine(), image = imageOf(tool);
    try { await run(e, ['image', 'inspect', image], { timeout: 15000, maxBuffer: 4e6 }); return true; } catch { /* not here yet */ }
    if (!this.#fetching.has(image)) {
      const job = run(e, ['pull', '--quiet', image], { timeout: 15 * 60000, maxBuffer: 4e6 }).then(() => ({ ok: true }), (error) => ({ ok: false, message: String(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200) }));
      this.#fetching.set(image, job);
      job.then(() => setTimeout(() => this.#fetching.delete(image), 1000).unref());
    }
    const done = await Promise.race([this.#fetching.get(image), new Promise((r) => { setTimeout(r, 40000).unref(); })]);
    if (done && !done.ok) throw new Error(`The tool could not be fetched: ${done.message}`);
    return Boolean(done);
  }

  /// The tool, started once however many ask for it at the same moment: they wait for the same start.
  async #open(id, tool, folder) {
    for (let going; (going = this.#opening.get(id));) { const box = await going; if (box.pin === tool.pin && !box.gone) return box; }
    const old = this.#running.get(id);
    if (old && old.pin === tool.pin && !old.gone) return old;
    if (old) this.#stop(id);
    // A tool that is still starting has its place too.
    if (new Set([...this.#running.keys(), ...this.#opening.keys()]).size >= MAX_RUNNING) {
      const idle = [...this.#running].filter(([, b]) => !b.waiting.size).sort((a, b) => a[1].used - b[1].used)[0];
      if (!idle) throw new Error(`${MAX_RUNNING} tools are busy now; try again in a moment`);
      this.#stop(idle[0]);
    }
    const start = this.#begin(id, tool, folder); this.#opening.set(id, start);
    try { return await start; } finally { this.#opening.delete(id); }
  }
  async #begin(id, tool, folder) {
    const round = this.#round, e = await this.#engine(), name = `todoboard-tool-${crypto.randomBytes(6).toString('hex')}`;
    if (round !== this.#round) throw new Error('The tool was stopped');
    const box = { name, pin: tool.pin, waiting: new Map(), next: 1, used: Date.now(), gone: false, buffer: '', errors: '' };
    box.child = spawn(e, containerArgs(tool, { name, folder }), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const end = (why) => { box.gone = true; clearInterval(box.timer); for (const w of box.waiting.values()) w.fail(new Error(why)); box.waiting.clear(); if (this.#running.get(id) === box) this.#running.delete(id); };
    box.child.on('error', () => end('The container program could not start'));
    box.child.on('close', () => end(`The tool stopped${box.errors ? `: ${box.errors.trim().split('\n').at(-1).slice(0, 200)}` : ''}`));
    box.child.stdin.on('error', () => {});
    box.child.stderr.setEncoding('utf8').on('data', (d) => { box.errors = (box.errors + d).slice(-2000); });
    box.child.stdout.setEncoding('utf8').on('data', (d) => {
      box.buffer += d;
      if (box.buffer.length > 20e6) { this.#stop(id); return; }
      const lines = box.buffer.split('\n'); box.buffer = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m?.method && m.id !== undefined) { box.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: m.id, ...(m.method === 'ping' ? { result: {} } : { error: { code: -32601, message: 'Not offered' } }) })}\n`); continue; }
        const w = box.waiting.get(m?.id); if (!w) continue;
        box.waiting.delete(m.id); if (m.error) w.fail(new Error(String(m.error.message ?? 'The tool refused').slice(0, 1000))); else w.done(m.result);
      }
    });
    box.timer = setInterval(() => { if (!box.waiting.size && Date.now() - box.used > IDLE_MS) this.#stop(id); }, 30000); box.timer.unref();
    this.#running.set(id, box);
    try {
      await this.#send(box, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'todoboard', version: '1' } }, 60000);
      box.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    } catch (error) { this.#stop(id); throw error; }
    return box;
  }

  #send(box, method, params, limit = 110000) {
    box.used = Date.now();
    return new Promise((resolve, reject) => {
      const id = box.next++;
      const timer = setTimeout(() => { box.waiting.delete(id); reject(new Error('The tool gave no answer in time')); }, limit);
      const over = (fn) => (v) => { clearTimeout(timer); box.used = Date.now(); fn(v); };
      box.waiting.set(id, { done: over(resolve), fail: over(reject) });
      box.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  /// What a tool offers, or the answer to one call of it. `who` keeps agents' sessions (a browser
  /// with its open page, say) apart.
  async use(who, name, tool, { folder, project, call, args, still = () => true } = {}) {
    if (!runnable(tool)) throw new Error('The board cannot run this tool in a container');
    if (!await this.#ready(tool)) return { fetching: true };
    if (!still()) throw new Error('The owner does not allow this tool any more. Work without it.');
    const box = await this.#open(JSON.stringify([who, project ?? '', name]), tool, folder); if (!still()) { this.stopTool(name); throw new Error('The owner does not allow this tool any more. Work without it.'); }
    return call ? this.#send(box, 'tools/call', { name: call, arguments: args ?? {} }) : this.#send(box, 'tools/list', {});
  }

  #stop(id) {
    const box = this.#running.get(id); if (!box) return;
    this.#running.delete(id); clearInterval(box.timer); box.child.stdin.end();
    // By its own name: only ever the container started here.
    if (!this.program && engine) execFile(engine, ['rm', '-f', box.name], () => {});
    const kill = setTimeout(() => box.child.kill(), 3000); kill.unref();
  }
  stopTool(name) { for (const id of [...this.#running.keys()]) if (JSON.parse(id).at(-1) === name) this.#stop(id); }
  stopAll() { this.#round++; for (const id of [...this.#running.keys()]) this.#stop(id); }
}
