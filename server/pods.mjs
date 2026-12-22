// Settings, Podman: whether it is here, what Smia runs in it, how much room that takes, and a local AI
// server of the owner's own with one button. Only containers and images of Smia's are ever touched.
import { loopback, modelFetcher } from './tokens.mjs';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { FILE, RUNNABLE, modelFolder } from './aiservice.mjs';
import { apis, changeAis } from './ais.mjs';
import { programEnv, settings } from './settings.mjs';

const exec = promisify(execFile), run = (args, timeout = 20000) => exec('podman', args, { env: programEnv(), timeout, maxBuffer: 8e6 }), MODEL = RUNNABLE, OURS = /^smia-[a-z0-9-]{1,60}$/;
export const AI = { name: 'smia-local-ai', images: { rocm: 'ghcr.io/ggml-org/llama.cpp:server-rocm', cuda: 'ghcr.io/ggml-org/llama.cpp:server-cuda', gpu: 'ghcr.io/ggml-org/llama.cpp:server-vulkan', cpu: 'ghcr.io/ggml-org/llama.cpp:server' } };
// Docker Desktop's VM cannot see the host render nodes. Pin every invocation,
// including inspect, exec and cleanup, to the local engine.
export function containerArgs(program, args) {
  return program === 'docker' ? ['--context', 'default', ...args] : args;
}
export function containerEnv(program) {
  const env = programEnv();
  if (program === 'docker') {
    delete env.DOCKER_CONTEXT;
    delete env.DOCKER_HOST;
  }
  return env;
}

const read = file => { try { return fs.readFileSync(file, 'utf8').trim(); } catch { return ''; } };
// NVIDIA's driver has no mem_info_vram_total: ask nvidia-smi, by PCI slot ("00000000:01:00.0" → "01:00.0"), in MiB.
const nvidiaSmi = () => execFileSync('nvidia-smi', ['--query-gpu=pci.bus_id,memory.total', '--format=csv,noheader,nounits'],
  { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] });
export function graphics(drm = '/sys/class/drm', nvidia = fs.existsSync('/dev/nvidia0'), lookup = slot =>
  execFileSync('lspci', ['-s', slot], { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] }), smi = nvidiaSmi) {
  const cards = [], nvidiaVram = new Map();
  if (nvidia) try {
    for (const line of smi().split('\n')) {
      const [bus, mib] = line.split(',').map((x) => x.trim());
      if (/[\da-f]{2}:[\da-f]{2}\.\d$/i.test(bus ?? '') && Number(mib) > 0) nvidiaVram.set(bus.slice(-7).toLowerCase(), Number(mib) * 1048576);
    }
  } catch { /* nvidia-smi is optional */ }
  let nodes = [];
  try { nodes = fs.readdirSync(drm).sort(); } catch { /* no render nodes */ }
  for (const id of nodes.filter(n => /^renderD\d+$/.test(n))) {
    const device = path.join(drm, id, 'device');
    let slot;
    try { slot = path.basename(fs.realpathSync(device)); } catch { continue; }
    const vendor = read(path.join(device, 'vendor'));
    const card = nodes.find(n => /^card\d+$/.test(n) && fs.existsSync(path.join(device, 'drm', n)));
    const vram = Number(read(path.join(drm, card || id, 'device/mem_info_vram_total'))) || (vendor === '0x10de' && nvidiaVram.get(slot.slice(-7).toLowerCase())) || 0;
    let name;
    if (/^(?:[\da-f]{4}:)?[\da-f]{2}:[\da-f]{2}\.\d$/i.test(slot)) try {
      const line = lookup(slot).trim().replace(/^.*?: /, '').replace(/ \(rev .*$/, '');
      name = line.match(/\[((?:Radeon|GeForce|Quadro)[^\]]+)\]/i)?.[1] || line;
    } catch { /* lspci is optional */ }
    cards.push({ id, vendor, slot, vram, name: name || 'Graphics card ' + (cards.length + 1), nvidia: nvidia && vendor === '0x10de' });
  }
  if (nvidia && !cards.some(c => c.nvidia)) cards.push({ id: 'nvidia0', nvidia: true, name: 'NVIDIA', vram: [...nvidiaVram.values()][0] || 0 });
  return cards;
}
// The card with the most memory. An NVIDIA card whose memory could not be read is still a real graphics card: count it as 8 GB,
// so it wins over a small built-in one. Downloads are sized by the real number only.
const cardRoom = c => c.vram || (c.nvidia ? 8e9 : 0);
export const autoCard = cards => cards.reduce((best, c) => !best || cardRoom(c) > cardRoom(best) ? c : best, null);
function graphicsGroups() {
  const groups = {};
  for (const line of read('/etc/group').split('\n')) {
    const [name, , gid] = line.split(':');
    if (name === 'render' || name === 'video') groups[name] = gid;
  }
  return groups;
}
export function gpuArgs({ runs, gpu, backend, engine, layers, cards = [], groups = {} }) {
  if (gpu === 'off' || layers === 'none') return [];
  const card = gpu === 'auto' ? autoCard(cards) : cards.find(c => c.id === gpu);
  if (!card) return [];
  const nvidia = cards.filter(c => c.nvidia ?? (c.id === 'nvidia0' || c.vendor === '0x10de' || c.vendor === 'nvidia'));
  if (nvidia.includes(card)) {
    const index = nvidia.length > 1 ? nvidia.indexOf(card) : 'all';
    return runs === 'docker' ? ['--gpus', index === 'all' ? index : 'device=' + index] : ['--device', 'nvidia.com/gpu=' + index];
  }
  if (!/^renderD\d+$/.test(card.id)) return [];
  const gids = [...new Set([groups.render, groups.video].filter(g => /^\d+$/.test(g)))];
  return [...((backend || engine) === 'rocm' ? ['--device', '/dev/kfd'] : []), '--device', '/dev/dri/' + card.id, ...(runs === 'docker'
    ? gids.flatMap(g => ['--group-add', String(g)]) : ['--group-add', 'keep-groups'])];
}

const USED = [['docker.io/library/python:3-slim', 'The closed room of AI assistants'], ['docker.io/clamav/clamav', 'The virus check'], ['ghcr.io/ggml-org/llama.cpp', 'The local AI']];
const isAi = (name) => typeof name === 'string' && /^smia-(?:model-[a-f0-9]{12}|local-ai(?:-[a-f0-9]{12})?|agent-(?:[a-f0-9]{12}|assistant))$/.test(name);
const ownName = (model) => AI.name + '-' + createHash('sha256').update(model).digest('hex').slice(0, 12), boxName = (model, coordinator) => model === coordinator ? AI.name : ownName(model);
const what = (n) => (isAi(n) ? 'Local AI' : /^smia-helper-/.test(n) ? 'An AI assistant at work' : /^smia-mail-/.test(n) ? 'Reading mail' : 'Part of Smia');
let job = null;
export async function pods() {
  let version; try { version = JSON.parse((await run(['version', '--format', 'json'])).stdout).Client?.Version ?? ''; } catch (e) { return { here: e.code !== 'ENOENT', ready: false, containers: [], images: [], job }; }
  const list = async (args) => { try { return JSON.parse((await run(args)).stdout) ?? []; } catch { return []; } }, [c, i] = await Promise.all([list(['ps', '-a', '--format', 'json']), list(['images', '--format', 'json'])]);
  return { here: true, ready: true, version, job, containers: c.flatMap((x) => { const name = [x.Names].flat()[0] ?? ''; return OURS.test(name) ? [{ name, what: what(name), running: x.State === 'running' }] : []; }),
    images: i.flatMap((x) => { const n = (x.Names ?? []).find((y) => USED.some(([u]) => y.startsWith(u))); return n ? [{ name: n, what: USED.find(([u]) => n.startsWith(u))[1], bytes: x.Size }] : []; }) };
}
const free = () => new Promise((yes, no) => { const s = net.createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => yes(port)); }); });
function modelImage(gpu, devices, backend) {
  if (!gpu) return AI.images.cpu;
  if (backend === 'rocm') return AI.images.rocm;
  return devices?.some(x => x === '--gpus' || x.startsWith('nvidia.com/gpu=')) ? AI.images.cuda : AI.images.gpu;
}
/// The container of the local AI: its own address on this computer only, the models read-only, no rights.
// GGUF metadata stores <architecture>.block_count as a uint32. Only scan
// the bounded header, never allocate based on lengths in a downloaded file.
function halfLayers(model) {
  const fd = fs.openSync(path.join(modelFolder(), model), 'r');
  try {
    const b = Buffer.alloc(1024 * 1024);
    const end = fs.readSync(fd, b);
    const key = '.block_count', at = b.indexOf(key) + key.length;
    if (at >= key.length && at + 8 <= end && b.readUInt32LE(at) === 4) {
      const layers = b.readUInt32LE(at + 4);
      if (layers > 0 && layers < 4096) return Math.ceil(layers / 2);
    }
    throw new Error('Could not read the layer count. Choose All or None.');
  } finally { fs.closeSync(fd); }
}
export const aiArgs = ({ model, port, gpu, devices, engine, backend = engine, layers = 'all', name = AI.name }) => ['run', '-d', '--name', name, '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', '--read-only', '--tmpfs', '/tmp', '--env', 'HOME=/tmp', '--pids-limit', '512', '-p', `127.0.0.1:${port}:8080`, ...(devices ?? (gpu ? gpuArgs({ runs: 'podman', gpu: 'auto', cards: graphics() }) : [])), '--mount', `type=bind,source=${path.join(modelFolder(), model)},target=/model.gguf,readonly`, modelImage(gpu, devices, backend), '-m', '/model.gguf', '--host', '0.0.0.0', '--port', '8080', '--alias', model.replace(/\.gguf$/, ''), '--jinja', '--reasoning', 'off', '-c', '32768', '-ngl', !gpu || layers === 'none' ? '0' : layers === 'half' ? String(halfLayers(model)) : '99'];
async function inspect(name) {
  try { return JSON.parse((await run(['inspect', name])).stdout)[0]; }
  catch (e) { if (e.code === 'ENOENT') throw new Error('The local AI needs Podman. Get it under Settings, Engines'); }
}
const mounted = (box, model) => box?.Mounts?.some((m) => m.Source === path.join(modelFolder(), model));
const loadError = 'The model could not load. There may not be enough memory. Choose a smaller model or stop the other model under Settings, Podman.';
// The coordinator can change while the previous model is still answering an assistant.
// Never let "run --replace" evict an unknown container, even if inspect failed.
async function clearBox(old, name, model) {
  if (!old) return;
  const same = mounted(old, model);
  if (!same && old.State?.Running !== false) throw new Error('Another model is running. Stop it under Settings, Podman before switching models.');
  await run(['rm', ...(same ? ['-f'] : []), '--', old.Id || name]);
}
const healthy = async (url) => {
  try { const r = await loopback(url, '/health', { signal: AbortSignal.timeout(3000) }); r.body.resume(); return r.ok; } catch { return false; }
};
async function waitReady(name, url, execute = run, check = healthy) {
  for (let n = 0; n < 180; n++) {
    if (await check(url)) return;
    const running = await execute(['inspect', '--format', '{{.State.Running}}', name]);
    if (running.stdout.trim() !== 'true') break;
    await new Promise((r) => { setTimeout(r, 1000); });
  }
  throw new Error(loadError);
}
/// Starts the container with this model and waits until it answers. Gives its address.
async function startBox({ model, gpu, devices, backend, layers, name = AI.name }, step, execute = run, allocate = free, check = healthy) {
  const image = modelImage(gpu, devices, backend);
  try { await execute(['image', 'inspect', image]); } catch { step('Fetching the program that runs models (once)'); await execute(['pull', '-q', image], 1800000); }
  step('Starting the model'); const port = await allocate(), url = `http://127.0.0.1:${port}`;
  try { await execute(aiArgs({ model, port, gpu, devices, backend, layers, name }), 60000); }
  catch (e) {
    if (/out of memory|cannot allocate memory|failed to (allocate|load)|\boom\b/i.test(e.stderr || e.message)) throw new Error(loadError);
    throw e;
  }
  try { await waitReady(name, url, execute, check); }
  catch { await execute(['rm', '-f', name]).catch(() => {}); throw new Error(loadError); }
  return url;
}
const agentName = a => {
  if (!/^(?:assistant|[a-f0-9]{12})$/.test(a.id) || !['podman', 'docker'].includes(a.runs)) throw new Error('Choose an assistant');
  return a.preview ? 'smia-model-' + a.id : 'smia-agent-' + a.id;
};
const runner = (a, signal) => (args, timeout = 20000) => exec(a.runs, containerArgs(a.runs, args), {
  env: containerEnv(a.runs), signal, timeout, maxBuffer: 8e6
});
async function agentBox(a, run) {
  const name = agentName(a);
  let box;
  try { box = JSON.parse((await run(['inspect', name])).stdout)[0]; }
  catch (e) {
    if (/no such (object|container)|no .*found|does not exist/i.test(e.stderr || e.message)) return;
    throw e;
  }
  if (box && !mounted(box, a.model)) throw new Error('Another container is using this assistant’s name.');
  return box;
}
export async function stopAgent(a, run = runner(a)) {
  const box = await agentBox(a, run);
  if (box) await run(['rm', '-f', '--', box.Id || agentName(a)]);
}
export async function startAgent(a, step = () => {}, { signal, run = runner(a, signal), cards = graphics(), groups = graphicsGroups(), port = free, check = healthy } = {}) {
  const name = agentName(a);
  if (typeof a.model !== 'string' || !FILE.test(a.model) || !fs.lstatSync(path.join(modelFolder(), a.model), { throwIfNoEntry: false })?.isFile())
    throw new Error('Choose a model on this computer');
  const env = (url, fallback) => ({ SMIA_AI_URL: url + '/v1', SMIA_AI_KEY: '', SMIA_AI_MODEL: a.model.replace(/\.gguf$/, ''), SMIA_AI_NAME: a.name, fallback });
  const box = await agentBox(a, run);
  const bind = box?.HostConfig?.PortBindings?.['8080/tcp']?.[0];
  const backend = a.backend ?? (a.engine === 'rocm' ? 'rocm' : 'vulkan');
  const devices = gpuArgs({ ...a, backend, cards, groups });
  if (box?.State?.Running && bind?.HostIp === '127.0.0.1' && /^\d+$/.test(bind.HostPort)) {
    const url = 'http://127.0.0.1:' + bind.HostPort;
    if (await check(url)) {
      const fallback = (devices.length > 0 && box.Config?.Image === AI.images.cpu) || (a.layers !== 'none' && !devices.length && !['auto','off'].includes(a.gpu));
      if (fallback) step('Running without the graphics card');
      return env(url, fallback);
    }
  }
  if (devices.length && backend === 'rocm' && !devices.includes('/dev/kfd')) throw new Error('Choose an AMD render device for ROCm');
  if (devices.length && a.layers === 'half') halfLayers(a.model);
  if (box) await stopAgent(a, run);
  const launch = devices => startBox({ name, model: a.model, backend, layers: a.layers, gpu: Boolean(devices.length), devices }, step, run, port, check);
  if (devices.length) {
    try { return env(await launch(devices), false); }
    catch { signal?.throwIfAborted(); await stopAgent(a, run); }
  }
  signal?.throwIfAborted();
  const fallback = a.layers !== 'none' && Boolean(devices.length || (a.gpu !== 'off' && a.gpu !== 'auto'));
  if (fallback) step('Starting it without the graphics card');
  return env(await launch([]), fallback);
}
async function startAi(o) {
  await clearBox(await inspect(AI.name), AI.name, o.model);
  const step = (s) => { job.step = s; }, url = await startBox(o, step), own = apis().find((a) => a.id === 'server');
  if (!own.ready || own.home) { step('Connecting it'); await changeAis({ action: 'connect', id: 'server', url }, { fetcher: modelFetcher() }); } // a server of the owner's elsewhere stays
}
let turn = Promise.resolve();
function inTurn(start) { turn = turn.catch(() => {}).then(start); return turn; }
/// The AI on this computer for assistants: the owner's own program at its address, or the chosen model in Podman.
export function localAi(s, step = () => {}, model = '') { return inTurn(() => localNow(s, step, model)); }
async function localNow(s, step, model) {
  if (s.source === 'off') throw new Error('The local AI is turned off. Turn it on under Settings, Coordinator AI'); const env = (url, model) => ({ SMIA_AI_URL: `${url}/v1`, SMIA_AI_KEY: '', SMIA_AI_MODEL: model, SMIA_AI_NAME: 'The local AI' });
  if (model === '' && s.source === 'address') { if (!s.url) throw new Error('Give the address of the local AI first, under Settings, Coordinator AI'); return env(s.url, s.name || 'local'); }
  if (model === '') model = s.model;
  if (!model) throw new Error('Choose a model for the local AI first, under Settings, Coordinator AI');
  if (typeof model !== 'string' || !MODEL.test(model)) throw new Error('Choose a .gguf model from the models folder');
  if (!fs.statSync(path.join(modelFolder(), model), { throwIfNoEntry: false })?.isFile()) throw new Error('That model is not here. Get it under Coordinator AI');
  let name = boxName(model, s.model), box = await inspect(name); const alias = model.replace(/\.gguf$/, '');
  // Another copy of Smia, or the owner before a switch, may have the shared container busy with another model: never stop it, run this one beside it.
  if (name === AI.name && box && !mounted(box, model) && box.State?.Running !== false) { name = ownName(model); box = await inspect(name); }
  const port = box?.HostConfig?.PortBindings?.['8080/tcp']?.[0]?.HostPort;
  if (port && mounted(box, model)) try {
    const url = `http://127.0.0.1:${port}`;
    await wakeBox(box, name, port);
    return env(url, alias);
  } catch { /* made anew below */ }
  await clearBox(box, name, model);
  step('Starting the AI on this computer');
  try { return env(await startBox({ name, model, gpu: true }, step), alias); }
  catch {
    // A failed GPU launch can leave a stopped container behind.
    await clearBox(await inspect(name), name, model);
    step('Starting it without the graphics card');
    return env(await startBox({ name, model, gpu: false }, step), alias);
  }
}
export async function changePods({ action, name, model, gpu }) {
  if (action === 'stop') { if (!OURS.test(name ?? '')) throw new Error('Smia only stops its own'); await run([...(isAi(name) ? ['stop', '-t', '3'] : ['rm', '-f']), '--', name], 30000); return pods(); }
  if (action === 'remove') { if (!isAi(name)) throw new Error('Smia only removes its own'); await run(['rm', '-f', '--', name], 30000); return pods(); }
  if (action === 'clean') { const p = await pods(); if (p.containers.some((c) => c.running)) throw new Error('Something of Smia is running. Stop it first'); for (const i of p.images) await run(['rmi', '--', i.name], 60000).catch(() => {}); return pods(); }
  if (action !== 'ai') throw new Error('ai, stop or clean'); if (typeof model !== 'string' || !MODEL.test(model)) throw new Error('Choose a model first'); if (job && !job.done) throw new Error('It is being started already');
  job = { step: 'Getting ready', done: false }; inTurn(() => startAi({ model, gpu: gpu === true })).then(() => { job = { done: true, step: 'The local AI is ready. Choose "My own server" in the chat or for an assistant.' }; }, (e) => { job = { done: true, error: String(e.stderr || e.message).trim().split('\n').at(-1).slice(0, 300) }; }); return pods();
}
/// Smia's own AI server starts again when it is used, for example after the computer was off.
export async function wakeAi(url) {
  const port = /^http:\/\/127\.0\.0\.1:(\d+)\//.exec(url)?.[1]; if (!port) return;
  const box = await inspect(AI.name).catch(() => null);
  if (box?.HostConfig?.PortBindings?.['8080/tcp']?.[0]?.HostPort === port) await wakeBox(box, AI.name, port);
}
async function wakeBox(box, name, port) {
  const url = `http://127.0.0.1:${port}`;
  if (!box.State?.Running) await run(['start', name], 60000).catch(() => { throw new Error('The local AI in Podman did not start. Start it again under Settings, Podman'); });
  await waitReady(name, url);
}
/// Room and speed one assistant may take, as Podman and Docker want it.
export const roomOf = () => { const s = settings(); return ['--memory', `${s.boxMemory}g`, '--cpus', String(s.boxCpus)]; };

export async function runtimeInfo(runs, run = runner({ runs })) {
  const result = { runs, found: false, version: '', pods: [] };
  try {
    const version = await run(['--version']);
    result.found = true;
    result.version = version.stdout.trim();
    const ps = await run(['ps', '--format', '{{.Names}}']);
    const names = ps.stdout.split(/\s+/).filter(n => OURS.test(n));
    result.pods = names.map(name => ({ name }));
    const models = names.filter(isAi);
    if (models.length) {
      const boxes = JSON.parse((await run(['inspect', ...models])).stdout);
      for (const box of boxes) {
        const pod = result.pods.find(p => p.name === box.Name?.replace(/^\//, ''));
        const mount = box.Mounts?.find(m => m.Destination === '/model.gguf');
        if (pod && mount && path.dirname(mount.Source) === modelFolder()) pod.model = path.basename(mount.Source);
      }
    }
  } catch (e) { if (e.code !== 'ENOENT') result.error = 'The local engine did not answer'; }
  return result;
}
