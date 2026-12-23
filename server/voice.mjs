// Downloads happen only during setup. During use the only way in and out is a pipe.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { patience } from './patience.mjs';
import { programEnv, smiaFolder, writeJson } from './settings.mjs';

const models = { small: 'ggml-small-q5_1.bin', better: 'ggml-large-v3-turbo-q5_0.bin' };
const voices = {
  no: 'no/no_NO/talesyntese/medium/no_NO-talesyntese-medium',
  sv: 'sv/sv_SE/lisa/medium/sv_SE-lisa-medium',
  en: 'en/en_US/lessac/medium/en_US-lessac-medium',
};
const whisper = 'ghcr.io/ggml-org/whisper.cpp:main', piper = 'localhost/smia-voice-piper';
const files = (lang) => ['.onnx', '.onnx.json'].map((ext) => voices[lang] + ext);
const language = (lang) => {
  const code = typeof lang === 'string' && lang.toLowerCase().split(/[-_]/)[0];
  if (code === 'nb' || code === 'nn') return 'no';
  if (!Object.hasOwn(voices, code)) throw new Error('Choose Norwegian, Swedish or English.');
  return code;
};
const name = () => 'smia-voice-' + randomUUID();
const run = ['run', '--rm', '--pull=never', '--network', 'none', '--cap-drop', 'ALL',
  '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', '--read-only',
  '--tmpfs', '/tmp', '--env', 'HOME=/tmp', '--pids-limit', '512', '--log-driver', 'none'];
const mount = (file, at) => ['--mount', 'type=bind,source=' + file + ',target=' + at + ',readonly'];

// No text on a command line or in a container log. Piper writes a seekable WAV in memory.
const synth = `import io, sys, wave
from piper import PiperVoice
voice = PiperVoice.load("/voice.onnx")
audio = io.BytesIO()
with wave.open(audio, "wb") as out:
    voice.synthesize_wav(sys.stdin.read(), out)
sys.stdout.buffer.write(audio.getvalue())`;

// The main images have shipped the CLI both on PATH and in the CMake build tree.
// A short-lived CLI per utterance lets us keep networking completely off, even on loopback.
const transcribe = `for cli in whisper-cli ./build/bin/whisper-cli /app/build/bin/whisper-cli ./whisper-cli /app/whisper-cli; do
  if command -v "$cli" >/dev/null; then exec "$cli" -m /model.bin -l "$1" -nt -np -f -; fi
done
exit 127`;

function podman(args, input, timeout = 180000) {
  return new Promise((resolve, reject) => {
    const child = execFile('podman', args, { env: programEnv(), timeout, encoding: 'buffer', maxBuffer: 24e6 },
      (error, result) => error ? reject(error) : resolve(result));
    child.stdin.on('error', () => {}).end(input);
  });
}

// Only the simple PCM format our recorder writes. Check the actual sample count as well as
// the declared sizes; no compressed audio, trailing chunks or claimed shorter durations.
export function checkRecording(wav) {
  const size = wav.length - 44;
  if (size > 60 * 16000 * 2) throw new Error('Speak for up to 60 seconds at a time.');
  if (size <= 0 || size % 2 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.readUInt32LE(4) !== size + 36 ||
      wav.toString('latin1', 8, 16) !== 'WAVEfmt ' || wav.readUInt32LE(16) !== 16 ||
      wav.readUInt16LE(20) !== 1 || wav.readUInt16LE(22) !== 1 || wav.readUInt32LE(24) !== 16000 ||
      wav.readUInt32LE(28) !== 32000 || wav.readUInt16LE(32) !== 2 || wav.readUInt16LE(34) !== 16 ||
      wav.toString('latin1', 36, 40) !== 'data' || wav.readUInt32LE(40) !== size) throw new Error('That recording could not be read.');
}

async function download(fetcher, folder, repo, file, job) {
  const dest = path.join(folder, path.basename(file));
  if (fs.existsSync(dest)) return;
  const parent = path.posix.dirname(file);
  const info = await fetcher('https://huggingface.co/api/models/' + repo + '/tree/main' + (parent === '.' ? '' : '/' + parent), { signal: AbortSignal.timeout(30000) });
  if (!info.ok || (info.url && new URL(info.url).origin !== 'https://huggingface.co')) throw new Error();
  const entry = (await info.json()).find((item) => item.path === file);
  // Small Piper configuration files can be ordinary Git blobs. Only those may use
  // the Git object ID (which hashes the blob header too) when there is no LFS entry.
  const blob = file.endsWith('.onnx.json') && entry && !entry.lfs;
  const sum = blob ? entry.oid : entry?.lfs?.oid;
  if (!(blob ? /^[a-f0-9]{40}$/ : /^[a-f0-9]{64}$/).test(sum) ||
      !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > (blob ? 1e6 : 700e6)) throw new Error();
  const hash = createHash(blob ? 'sha1' : 'sha256');
  if (blob) hash.update('blob ' + entry.size + '\0');
  job.total = entry.size;
  job.bytes = 0;
  const part = dest + '.' + randomUUID() + '.part';
  const out = await fs.promises.open(part, 'wx', 0o600);
  try {
    const p = patience(AbortSignal.timeout(1800000)), reply = await p.race(fetcher('https://huggingface.co/' + repo + '/resolve/main/' + file, { signal: p.signal }));
    if (!reply.ok) throw new Error();
    for await (const chunk of p.body(reply.body)) {
      job.bytes += chunk.length;
      if (job.bytes > entry.size) throw new Error();
      hash.update(chunk);
      await out.writeFile(chunk);
    }
    if (job.bytes !== entry.size || hash.digest('hex') !== sum) throw new Error('checksum');
    await out.close();
    fs.renameSync(part, dest);
  } finally {
    await out.close();
    fs.rmSync(part, { force: true });
  }
}

export class Voice {
  #box;
  #timer;
  #speaker;
  #job;
  #error = '';
  #busy = false;
  constructor({ folder = path.join(smiaFolder(), 'voice'), call = podman, fetcher = fetch, graphics = fs.existsSync('/dev/dri'), idle = 300000 } = {}) {
    this.folder = folder;
    this.config = path.join(folder, 'settings.json');
    this.call = call;
    this.fetcher = fetcher;
    this.graphics = graphics;
    this.idle = idle;
  }

  state() {
    let s;
    try { s = JSON.parse(fs.readFileSync(this.config, 'utf8')); } catch { /* off until setup */ }
    const here = (file) => fs.existsSync(path.join(this.folder, path.basename(file)));
    const languages = Object.keys(voices).filter((lang) => files(lang).every(here));
    const model = s?.model === 'better' ? 'better' : 'small';
    const lang = languages.includes(s?.lang) ? s.lang : '';
    const installed = Boolean(lang && here(models[model]));
    return { lang, model, languages, installed, enabled: installed && s.enabled === true, readAloud: s?.readAloud === true,
      job: this.#job, error: this.#error, present: fs.existsSync(this.folder) };
  }

  async change({ action, lang, model, enabled, readAloud }) {
    if (this.#busy || this.#job) throw new Error('Voice is busy. Try again in a moment.');
    const s = this.state();
    if (action === 'get') {
      lang = language(lang);
      model ??= s.model;
      if (typeof model !== 'string' || !Object.hasOwn(models, model)) throw new Error('Choose how to listen.');
      this.#error = '';
      this.#job = { step: 'Getting ready' };
      this.#setup(lang, model, s.readAloud).catch((e) => {
        this.#error = e.message === 'checksum' ? 'The download did not match the original. Smia discarded it.' :
          e.code === 'ENOENT' ? 'Smia needs help to run voice. Open Settings and check Engines.' :
          'Voice setup stopped. Check your connection and free space, then try again.';
      }).finally(() => { this.#job = null; });
    } else if (action === 'set') {
      if (!s.installed || (enabled !== undefined && typeof enabled !== 'boolean') ||
          (readAloud !== undefined && typeof readAloud !== 'boolean')) throw new Error('Get voice first.');
      writeJson(this.config, { lang: s.lang, model: s.model, enabled: enabled ?? s.enabled, readAloud: readAloud ?? s.readAloud });
      if (enabled === false) await this.stop();
    } else if (action === 'delete') {
      this.#busy = true;
      try {
        await this.stop();
        fs.rmSync(this.folder, { force: true, recursive: true });
        await this.call(['rmi', '--', piper]).catch(() => {});
        this.#error = '';
      } finally { this.#busy = false; }
    } else throw new Error('Unknown voice setting.');
    return this.state();
  }

  async #setup(lang, model, readAloud) {
    await this.stop();
    fs.mkdirSync(this.folder, { mode: 0o700, recursive: true });
    const image = async (tag, get) => {
      try { await this.call(['image', 'exists', tag]); } catch { await get(); }
    };
    const pull = (tag) => image(tag, () => this.call(['pull', '-q', tag], null, 1800000));
    this.#job = { step: 'Getting ready to listen' };
    await pull(whisper);
    if (this.graphics) {
      this.#job = { step: 'Checking the graphics card' };
      await pull(whisper + '-vulkan').catch(() => {}); // CPU is always available offline
    }
    this.#job = { step: 'Getting ready to speak' };
    await image(piper, async () => {
      // Never give the build the owner's folder as its context.
      const empty = fs.mkdtempSync(path.join(this.folder, 'build-'));
      try {
        await this.call(['build', '-q', '-t', piper, '-f', '-', empty],
          'FROM docker.io/library/python:3-slim\nRUN pip install --no-cache-dir piper-tts\n', 1800000);
      } finally { fs.rmdirSync(empty); }
    });
    this.#job = { step: 'Learning to listen' };
    await download(this.fetcher, this.folder, 'ggerganov/whisper.cpp', models[model], this.#job);
    for (const file of files(lang)) {
      this.#job = { step: 'Getting your voice' };
      await download(this.fetcher, this.folder, 'rhasspy/piper-voices', file, this.#job);
    }
    writeJson(this.config, { enabled: true, readAloud, lang, model });
  }

  async stop() {
    await Promise.all([this.#stopListener(), this.#stopSpeaker()]);
  }

  async #stopSpeaker() {
    const speaker = this.#speaker;
    this.#speaker = null;
    if (speaker) await this.call(['rm', '-f', '--', speaker], null, 10000).catch(() => {});
  }

  async #stopListener() {
    clearTimeout(this.#timer);
    const box = this.#box;
    this.#box = null;
    if (box) await this.call(['rm', '-f', '--', box.name], null, 10000).catch(() => {});
  }

  #available() {
    const s = this.state();
    if (!s.enabled) throw new Error('Turn on Voice in Settings first.');
    if (this.#job || this.#busy) throw new Error('Voice is busy. Try again in a moment.');
    return s;
  }

  async #listen(model, lang, wav, gpu) {
    if (!this.#box) {
      const box = this.#box = { name: name(), gpu };
      await this.call([...run, '-d', '--name', box.name, '--entrypoint', '/bin/sh',
        ...(gpu ? ['--device', '/dev/dri', '--group-add', 'keep-groups'] : []),
        ...mount(path.join(this.folder, models[model]), '/model.bin'), whisper + (gpu ? '-vulkan' : ''),
        '-c', 'exec sleep 3600']);
    }
    const out = await this.call(['exec', '-i', this.#box.name, '/bin/sh', '-c', transcribe, 'listen', lang], wav);
    return { text: out.toString('utf8').trim() };
  }

  async hear(wav, lang) {
    checkRecording(wav);
    lang = lang ? language(lang) : 'auto';
    const { model } = this.#available();
    this.#busy = true;
    clearTimeout(this.#timer);
    const gpu = this.#box?.gpu ?? this.graphics;
    try {
      try { return await this.#listen(model, lang, wav, gpu); }
      catch {
        if (!this.#box) throw new Error();
        await this.#stopListener();
        return await this.#listen(model, lang, wav, false);
      }
    } catch {
      await this.#stopListener();
      throw new Error('Smia could not listen. Try getting voice again in Settings.');
    } finally {
      this.#busy = false;
      if (this.#box) this.#timer = setTimeout(() => this.#stopListener(), this.idle).unref();
    }
  }

  async say({ text, lang }) {
    if (typeof text !== 'string' || !text.trim() || [...text].length > 600) throw new Error('Give Smia 1 to 600 characters to read.');
    const s = this.#available();
    lang = language(lang || s.lang);
    if (!s.languages.includes(lang)) throw new Error('Get this language in Settings under Voice first.');
    const previous = this.#stopSpeaker();
    const speaker = this.#speaker = name();
    try {
      await previous;
      if (this.#speaker !== speaker) throw new Error('Stopped.');

      const [model, config] = files(lang).map((f) => path.join(this.folder, path.basename(f)));
      const audio = await this.call([...run, '-i', '--name', speaker, '--timeout', '180', ...mount(model, '/voice.onnx'),
        ...mount(config, '/voice.onnx.json'), piper, 'python', '-c', synth], text).catch(() => null);
      if (audio?.toString('latin1', 0, 4) !== 'RIFF' || audio.toString('latin1', 8, 12) !== 'WAVE') throw new Error('Smia could not read that aloud. Try getting voice again in Settings.');
      return audio;
    } finally { if (this.#speaker === speaker) this.#speaker = null; }
  }
}

// Binary endpoints share the page server's origin allowlist. Stop collecting oversized
// bodies without destroying the connection before the refusal reaches the page.
export async function voiceRoute(voice, req, url, origins, reply) {
  const fail = (status, error) => reply(status, JSON.stringify({ error }), 'application/json');
  if (req.method !== 'POST' || req.headers['x-todo'] !== '1' || !origins.has(req.headers.origin)) return fail(403, 'Forbidden');
  const hear = url.pathname === '/api/voice/hear', limit = hear ? 4e6 : 16000;
  const large = () => { req.resume(); return fail(413, hear ? 'Record up to 60 seconds at a time.' : 'Give Smia up to 600 characters.'); };
  if (Number(req.headers['content-length']) > limit) return large();
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) return large();
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  try {
    if (hear) return reply(200, JSON.stringify(await voice.hear(bytes, url.searchParams.get('lang'))), 'application/json');
    const input = JSON.parse(bytes.toString('utf8'));
    return reply(200, await voice.say(input ?? {}), 'audio/wav');
  } catch (e) { return fail(422, e instanceof SyntaxError ? 'Give Smia something to read.' : e.message); }
}
