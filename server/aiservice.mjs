// The coordinator's AI as the owner sets it up in Smia: which model, on which graphics card, for which
// boards. This server starts and stops it; the settings are one small file next to the owner's context.
import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parts } from './adapters/index.mjs';
import { hold } from './lock.mjs';
import { patience } from './patience.mjs';
import { config, withLock } from './store.mjs';
import { programEnv, programOf, smiaFolder, writeJson } from './settings.mjs';

const run = promisify(execFile);
const PROGRAM = fileURLToPath(new URL('../bin/local-coordinator.mjs', import.meta.url));
export const modelFolder = () => process.env.TODO_MODELS || path.join(process.env.XDG_DATA_HOME || (process.platform === 'win32' && process.env.LOCALAPPDATA) || path.join(os.homedir(), '.local/share'), 'todoboard', 'models');
// A single filename safe in a bind mount (no separators, options or commas).
export const FILE = /^[\p{L}\p{N}][\p{L}\p{N}._+ ()@-]{0,220}\.gguf$/iu;
/// The names a pod can be started with (the same rule as pods.mjs): letters, digits, dot, dash, underscore.
export const RUNNABLE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.gguf$/;
const LOCAL = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/, NAME = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,120}$/;

const SUGGESTED = JSON.parse(fs.readFileSync(new URL('./models.json', import.meta.url), 'utf8')).models;
const DEFAULTS = { source: 'model', model: '', device: '', url: '', name: '', boards: [] };

/// A Hugging Face address of one model file, or null. Nothing else is ever downloaded.
export function modelLink(text) {
  if (typeof text !== 'string') return null;
  const m = text.trim().match(/^https:\/\/huggingface\.co\/([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w.-]*)\/(?:blob|resolve)\/([\w.-]+)\/((?:[\w.-]+\/)*)([^/?#]+)(?:\?download=true)?$/);
  if (!m || [m[3], ...m[4].split('/')].some(x => x === '.' || x === '..')) return null;
  let file;
  try { file = decodeURIComponent(m[5]); } catch { return null; }
  return FILE.test(file) ? { repo: m[1] + '/' + m[2], revision: m[3], folder: m[4].replace(/\/$/, ''), file } : null;
}

export const quantization = file => file.match(/(?:^|[-_.])((?:I?Q\d+(?:_[A-Z0-9]+)*|BF16|F16|F32))(?=[.-]|$)/i)?.[1].toUpperCase() || '';
const repoName = /^[a-z0-9][\w.-]*\/[a-z0-9][\w.-]*$/i;
async function huggingFace(fetcher, path, options = {}) {
  const r = await fetcher('https://huggingface.co/' + path, { signal: AbortSignal.timeout(20000), ...options, redirect: 'error' });
  if (r.url && new URL(r.url).origin !== 'https://huggingface.co') throw new Error('Hugging Face sent this elsewhere');
  if (!r.ok) throw new Error('Hugging Face answered ' + r.status);
  return r;
}

/// A model file: huggingface.co answers with one redirect to its own download servers (hf.co); follow that one, and nothing else.
export const hfHost = (url) => { try { const u = new URL(url); return u.protocol === 'https:' && /(^|\.)(hf\.co|huggingface\.co)$/.test(u.hostname); } catch { return false; } };
async function huggingFaceFile(fetcher, path, options = {}) {
  let r = await fetcher('https://huggingface.co/' + path, { ...options, redirect: 'manual' });
  if ([301, 302, 303, 307, 308].includes(r.status)) {
    const next = new URL(r.headers.get('location') || '', 'https://huggingface.co/' + path).href;
    if (!hfHost(next)) throw new Error('Hugging Face sent this elsewhere');
    r = await fetcher(next, { ...options, redirect: 'error' });
  }
  if (r.url && !hfHost(r.url)) throw new Error('Hugging Face sent this elsewhere');
  if (!r.ok) throw new Error('Hugging Face answered ' + r.status);
  return r;
}

export class AiService {
  #last;
  async search(query) {
    if (typeof query !== 'string' || !query.trim() || query.length > 200) throw new Error('Enter a model name');
    const r = await huggingFace(this.fetcher, 'api/models?search=' + encodeURIComponent(query.trim()) + '&filter=gguf&sort=downloads&limit=20');
    return (await r.json()).filter(m => repoName.test(m.id)).slice(0, 20).map(m =>
      ({ repo: m.id, downloads: m.downloads, likes: m.likes, updated: m.lastModified || m.updatedAt || '' }));
  }
  async files(repo, vram = 0, ram = os.totalmem()) {
    if (typeof repo !== 'string' || !repoName.test(repo)) throw new Error('Choose a Hugging Face repository');
    const r = await huggingFace(this.fetcher, 'api/models/' + repo + '/tree/main?recursive=true');
    const room = vram || ram, source = vram ? 'graphics memory' : 'RAM';
    const files = (await r.json()).flatMap(({ path, size }) => {
      const link = 'https://huggingface.co/' + repo + '/resolve/main/' + path;
      const m = modelLink(link);
      // Vision add-ons (mmproj) and parts of a split model are not models that run on their own.
      if (!m || !RUNNABLE.test(m.file) || !Number.isSafeInteger(size) || size <= 0 || /(^|[-_.])(mmproj|imatrix)([-_.]|$)|-\d{5}-of-\d{5}\.gguf$/i.test(m.file)) return [];
      const fits = size <= room * 0.75;
      return [{ file: m.file, path, link, bytes: size, quantization: quantization(m.file), fits,
        hint: (fits ? 'Fits well' : size < room ? 'Tight fit' : 'Too large') + ' · ' + source + ' ' + (room / 1e9).toFixed(1) + ' GB' }];
    }).sort((a,b) => a.bytes - b.bytes);
    // The best quality that fits easily: at least 4-bit, at most half the memory and 8 GB to download; else the smallest that fits.
    const good = (f) => !/(^|[-_.])(I?Q[123]_|IQ[123])|[-_.](B?F16|F32)\.gguf$/i.test(f.file) && f.bytes <= Math.min(room * 0.5, 8e9);
    const best = files.filter(good).at(-1) ?? files.find(f => f.fits);
    if (best) best.recommended = true;
    return files;
  }
  remove(model) {
    if (!this.models().some(m => m.file === model)) throw new Error('That model is not here');
    const users = this.users?.(model) || [];
    if (users.length) throw new Error('Used by ' + users.join(', ') + '. Choose another model for them first.');
    if (model === this.settings().model) throw new Error('This model is in use by the coordinator. Choose another one first');
    fs.unlinkSync(path.join(modelFolder(), model));
    return { removed: model };
  }
  progress(id) {
    const job = [this.#load, this.#last].find(j => j && (!id || j.id === id));
    if (!id && job?.complete) return null;
    if (!job && id) throw new Error('No such download');
    if (!job) return null;
    const { stop, task, ...state } = job;
    return state;
  }
  async cancel(id) {
    const job = this.#load;
    if (job && (!id || job.id === id)) {
      job.stop.abort();
      await job.task;
      if (this.#load === job) this.#load = null;
      if (!job.complete && !job.error) { job.error = 'Cancelled'; this.#last = job; }
    }
    return this.progress(id);
  }

  #wanted; #running = new Map(); #devices = null; #server; #load = null; #check = null;
  constructor({ program = PROGRAM, fetcher = fetch, still } = {}) { this.program = program; this.fetcher = fetcher; this.still = still; }

  settings() {
    let s = {}; try { s = JSON.parse(fs.readFileSync(path.join(smiaFolder(), 'ai.json'), 'utf8')); } catch { /* not set up yet */ }
    return { ...DEFAULTS, ...s, boards: Array.isArray(s.boards) ? s.boards.filter((b) => typeof b === 'string') : [] };
  }
  /// Only these fields, over what is stored now: another window may have changed the others meanwhile.
  #save(change) {
    const file = path.join(smiaFolder(), 'ai.json');
    return withLock(file, () => { const now = this.settings(), next = { ...now, ...(typeof change === 'function' ? change(now) : change) }; writeJson(file, next); return next; });
  }
  models() {
    let names; try { names = fs.readdirSync(modelFolder()); } catch { return []; }
    return names.filter((n) => FILE.test(n)).sort().flatMap((file) => { try { const s = fs.lstatSync(path.join(modelFolder(), file)); return s.isFile() ? [{ file, bytes: s.size }] : []; } catch { return []; } });
  }
  /// llama-server: the one set by hand, the newest one in ~/.local/opt, or the one on PATH.
  async #program() {
    const wanted = programOf('llama', process.env.TODO_AI_SERVER); if (this.#server && this.#wanted === wanted) return this.#server;
    this.#wanted = wanted;
    const llama = parts.get('llama')?.runner; if (!llama) return null;
    const opt = path.join(os.homedir(), ...llama.folder);
    let own = []; try { own = llama.newest(fs.readdirSync(opt)).map((at) => path.join(opt, ...at)); } catch { /* none */ }
    for (const p of [wanted, ...own, 'llama-server']) if (p) try {
      const { stdout, stderr } = await run(p, llama.probe(), { timeout: 15000 });
      this.#devices = llama.devices(`${stdout}\n${stderr}`);
      return this.#server = p;
    } catch { /* the next one */ }
    return null;
  }

  /// For a chat with the model as it is set up now.
  environment() { const s = this.settings(); if (s.source === 'off') throw new Error('The local AI is turned off. Turn it on under Settings, AI'); return this.#environment(s); }
  async #environment(s) {
    const env = programEnv(); for (const k of ['TODO_AI_MODEL', 'TODO_AI_URL', 'TODO_AI_NAME', 'TODO_AI_DEVICE']) delete env[k];
    if (s.source === 'address') { if (!LOCAL.test(s.url)) throw new Error('Give the address of the program on this computer first'); return { ...env, TODO_AI_URL: s.url, ...(s.name ? { TODO_AI_NAME: s.name } : {}) }; }
    if (!this.models().some((m) => m.file === s.model)) throw new Error('Choose a model first');
    const server = await this.#program(); if (!server) throw new Error('The program that runs models (llama-server from llama.cpp) was not found on this computer');
    return { ...env, TODO_AI_SERVER: server, TODO_AI_MODEL: path.join(modelFolder(), s.model), ...(s.device ? { TODO_AI_DEVICE: s.device } : {}) };
  }

  /// Make what runs match the settings. Called at the start, after each change, and now and then.
  async sync() {
    const s = this.settings(), mark = JSON.stringify([s.source, s.model, s.device, s.url, s.name]);
    const wanted = new Set(s.source === 'off' ? [] : s.boards.filter((k) => config().projects.some((p) => p.key === k && p.file)));
    for (const [key, r] of this.#running) if (!wanted.has(key) || r.mark !== mark) { this.#end(r); this.#running.delete(key); }
    let env = null;
    for (const key of wanted) {
      const old = this.#running.get(key); if (old && (old.child || Date.now() < old.again)) continue;
      try { env ??= await this.#environment(s); } catch (error) { this.#running.set(key, { mark, child: null, again: Date.now() + 15000, tries: 0, error: error.message }); continue; }
      if (this.#running.get(key)?.child) continue; // another sync was quicker
      const r = { mark, tries: (old?.tries ?? 0) + 1, error: '', last: old?.last ?? null, again: 0, since: Date.now() };
      // It ends when its input closes, so it never outlives this server.
      const child = r.child = spawn(process.execPath, [this.program, key, '--with-parent'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      child.stdin.on('error', () => {});
      child.stdout.setEncoding('utf8').on('data', (d) => { r.last = { at: new Date().toISOString(), what: d.trim().split('\n').at(-1).slice(0, 200) }; r.error = ''; });
      child.stderr.setEncoding('utf8').on('data', (d) => { r.error = d.trim().split('\n').at(-1).slice(0, 300); });
      child.on('error', (e) => { r.error = e.message; });
      child.on('close', () => { r.child = null; if (Date.now() - r.since > 60000) r.tries = 0; r.again = Date.now() + Math.min(300, 5 * 2 ** r.tries) * 1000; r.error ||= 'It stopped'; });
      this.#running.set(key, r);
    }
  }
  #end(r) { const c = r.child; if (!c) return; c.stdin.end(); setTimeout(() => { if (c.exitCode === null && c.signalCode === null) c.kill(); }, 6000).unref(); }
  /// Whether the coordinator is on for any board.
  working() { return this.#running.size > 0; }
  stopAll() { for (const r of this.#running.values()) this.#end(r); this.#check?.kill(); this.#load?.stop.abort(); }

  async state() {
    const program = await this.#program(), s = this.settings();
    if (this.#load?.bytes && this.#load.done === this.#load.bytes) await this.#load.task;
    const models = this.models();
    const suggested = SUGGESTED.map((m) => ({ ...m, here: models.some((local) => local.file === m.file) }));
    return { settings: s, models, suggested, folder: modelFolder(), file: path.join(smiaFolder(), 'ai.json'), program, devices: this.#devices ?? [],
      boards: config().projects.filter((p) => p.file).map((p) => { const r = this.#running.get(p.key); return { key: p.key, label: p.label, on: s.boards.includes(p.key), running: Boolean(r?.child), error: r?.error ?? '', last: r?.last ?? null }; }),
      results: s.results ?? {}, checking: Boolean(this.#check), download: this.#load ? { file: this.#load.file, done: this.#load.done, bytes: this.#load.bytes, error: this.#load.error } : null };
  }

  /// One change by the owner.
  async change({ action, ...given }) {
    const s = this.settings();
    if (action === 'set') {
      const next = {}, boards = (l) => [...l.filter((b) => b !== given.board), ...(given.on ? [given.board] : [])];
      if (given.source !== undefined) { if (!['model', 'address', 'off'].includes(given.source)) throw new Error('model, address or off'); next.source = given.source; }
      if (given.model !== undefined) { if (!this.models().some((m) => m.file === given.model)) throw new Error('That model is not here'); next.model = given.model; }
      if (given.device !== undefined) { await this.#program(); if (given.device && !this.#devices?.some((d) => d.id === given.device)) throw new Error('That graphics card is not here'); next.device = given.device; }
      if (given.url !== undefined) { const url = String(given.url).trim().replace(/\/+$/, '').replace('//localhost:', '//127.0.0.1:'); if (!LOCAL.test(url) || Number(url.match(LOCAL)[1]) > 65535) throw new Error('Only a program on this computer: http://127.0.0.1: and its port number'); next.url = url; }
      if (given.name !== undefined) { if (given.name && !NAME.test(given.name)) throw new Error('That is not a model name'); next.name = given.name; }
      if (given.board !== undefined) { if (!config().projects.some((p) => p.key === given.board)) throw new Error('No such board'); next.boards = boards(s.boards); }
      const whole = { ...s, ...next }; if (whole.source === 'model' && whole.boards.length) await this.#environment(whole);
      this.#save((now) => ({ ...next, ...(next.boards ? { boards: boards(now.boards) } : {}) }));
    } else if (action === 'check') await this.#try(s);
    else if (action === 'download') await this.download(given.link, 8e9);
    else if (action === 'cancel') await this.cancel();
    else if (action === 'remove') this.remove(given.model); else throw new Error('Unknown action');
    await this.sync();
    return this.state();
  }

  /// A few questions with known answers, asked to the model as it is set up now.
  async #try(s) {
    if (this.#check) throw new Error('It is being tried already');
    const env = await this.#environment(s), name = s.source === 'address' ? `${s.url} ${s.name}`.trim() : s.model;
    const out = await new Promise((done, fail) => {
      const child = this.#check = spawn(process.execPath, [this.program, '--check'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); let text = '', err = '';
      const timer = setTimeout(() => child.kill(), 150000);
      child.stdout.on('data', (d) => { text += d; }); child.stderr.on('data', (d) => { err += d; }); child.on('error', fail);
      child.on('close', () => { clearTimeout(timer); this.#check = null; try { done(JSON.parse(text.trim().split('\n').at(-1))); } catch { fail(new Error(err.trim().split('\n').at(-1).slice(0, 300) || 'The model gave no answer')); } });
    });
    this.#save((now) => ({ results: { ...now.results, [name]: { ...out, at: new Date().toISOString() } } }));
  }

  async download(link, limit = Infinity) {
    const m = modelLink(link);
    if (!m) throw new Error('Paste the address of one .gguf file on huggingface.co');
    if (this.#load && !this.#load.error) throw new Error('A download is going on already');
    if (this.models().some(x => x.file === m.file)) throw new Error('That model is already here');
    if (!RUNNABLE.test(m.file)) throw new Error('Smia can only run model files named with letters, digits, dots, dashes and underscores. Choose another file.');
    const job = this.#load = { id: crypto.randomUUID(), link, file: m.file, done: 0, bytes: 0, error: '', stop: new AbortController() };
    const where = [m.folder, m.file].filter(Boolean).join('/'); let free;
    try {
      const tree = await huggingFace(this.fetcher, 'api/models/' + m.repo + '/tree/' + m.revision + (m.folder ? '/' + m.folder : ''));
      const entry = (await tree.json()).find(e => e.path === where);
      const sum = entry?.lfs?.oid;
      if (!/^[a-f0-9]{64}$/.test(sum ?? '')) throw new Error('Hugging Face has no checksum for this file, so it is not used');
      if (!Number.isSafeInteger(entry.size) || entry.size < 4) throw new Error('Invalid file size');
      if (entry.size > limit) throw new Error('A coordinator should be small (at most 8 GB)');
      job.stop.signal.throwIfAborted();
      job.bytes = entry.size;
      fs.mkdirSync(modelFolder(), { recursive: true });
      const part = path.join(modelFolder(), '.' + sum + '.part');
      // From looking at the part until it is a model or put away, no other Smia writes to it.
      free = hold(path.join(modelFolder(), '.' + sum + '.busy')); if (!free) throw new Error('Another Smia on this computer is downloading this model already');
      if (this.models().some(x => x.file === m.file)) throw new Error('That model is already here');
      const old = fs.lstatSync(part, { throwIfNoEntry: false });
      if (old && (!old.isFile() || old.nlink !== 1)) throw new Error('Unsafe partial file');
      // A part larger than the file is damaged: start again. One of exactly the right size only needs its check.
      if (old && old.size > entry.size) fs.rmSync(part, { force: true });
      job.done = old && old.size <= entry.size ? old.size : 0;
      const disk = fs.statfsSync(modelFolder());
      if (disk.bavail * disk.bsize < (entry.size - job.done) * 1.1) throw new Error('There is not enough room on the disk');
      job.task = this.#transfer(job, part, sum, m.repo + '/resolve/' + m.revision + '/' + where).finally(free);
      return { id: job.id };
    } catch (e) {
      free?.(); if (this.#load === job) this.#load = null;
      throw e;
    }
  }
  async #transfer(job, part, sum, url) {
    const p = patience(job.stop.signal, this.still), signal = p.signal;
    let fd, discard = false;
    try {
      // Everything already here (Smia stopped between the last byte and the check): asking for more would only get "416".
      const whole = job.done === job.bytes;
      const file = whole ? null : await p.race(huggingFaceFile(this.fetcher, url, { signal, headers: job.done ? { Range: 'bytes=' + job.done + '-' } : {} }));
      signal.throwIfAborted();
      if (whole) { /* nothing to fetch */ }
      else if (file.status !== 206) job.done = 0;
      else if (!file.headers.get('content-range')?.startsWith('bytes ' + job.done + '-')) throw new Error('Wrong resume position');
      const hash = crypto.createHash('sha256');
      if (job.done) for await (const chunk of fs.createReadStream(part, { signal })) hash.update(chunk);
      fd = fs.openSync(part, fs.constants.O_CREAT | fs.constants.O_RDWR | (fs.constants.O_NOFOLLOW || 0) |
        (job.done ? 0 : fs.constants.O_TRUNC), 0o600);
      let checked = false;
      for await (const chunk of file ? p.body(file.body ?? []) : []) {
        signal.throwIfAborted();
        if (job.done + chunk.length > job.bytes) { discard = true; throw new Error('The file is larger than announced'); }
        hash.update(chunk);
        let offset = 0;
        while (offset < chunk.length) {
          const n = fs.writeSync(fd, chunk, offset, chunk.length - offset, job.done);
          if (!n) throw new Error('Could not write the model file');
          offset += n;
          job.done += n;
        }
        if (!checked && job.done >= 4) {
          const magic = Buffer.alloc(4);
          fs.readSync(fd, magic, 0, 4, 0);
          if (magic.toString() !== 'GGUF') { discard = true; throw new Error('This is not a model file'); }
          checked = true;
        }
      }
      signal.throwIfAborted();
      if (job.done !== job.bytes) throw new Error('The file is smaller than announced. Resume the download.');
      if (!checked && job.done >= 4) {
        const magic = Buffer.alloc(4);
        fs.readSync(fd, magic, 0, 4, 0);
        checked = magic.toString() === 'GGUF';
      }
      if (!checked) { discard = true; throw new Error('This is not a model file'); }
      if (hash.digest('hex') !== sum) { discard = true; throw new Error('The checksum does not match, so the file was thrown away'); }
      fs.closeSync(fd); fd = undefined;
      const target = path.join(modelFolder(), job.file);
      try { fs.linkSync(part, target); discard = true; }
      catch (e) {
        // Some disks (exFAT, some network shares) have no hard links: move the checked file instead, never over another one.
        if (e.code === 'EEXIST' || fs.existsSync(target)) throw new Error('A model with this name is already here');
        fs.renameSync(part, target);
      }
      job.complete = true;
      this.#load = null;
    } catch (e) { job.error = job.stop.signal.aborted ? 'Cancelled' : e.message; }
    finally {
      if (fd !== undefined) fs.closeSync(fd);
      if (discard) try { fs.rmSync(part, { force: true }); } catch { job.error ||= 'Could not remove the partial file'; }
      this.#last = job;
    }
  }
}
