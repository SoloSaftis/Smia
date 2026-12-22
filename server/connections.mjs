// Connections and the MCP tools share this service. No chat, key or job data
// belongs in the model inventory.
import { modelFetcher } from './tokens.mjs';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { connectRuntime, disconnectRuntime, refreshServers } from './ais.mjs';
import { quantization } from './aiservice.mjs';
import { autoCard, runtimeInfo, startAgent, stopAgent } from './pods.mjs';
import { smiaFolder, writeJson } from './settings.mjs';
import { modelInfo } from './templates.mjs';

const file = () => path.join(smiaFolder(), 'model-runtimes.json');
export function modelSettings() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
}
const previewId = model => createHash('sha256').update(model).digest('hex').slice(0, 12);
const defaults = { runs: 'podman', gpu: 'auto', backend: 'vulkan', layers: 'all' };
export function validateRuntime({ runs, gpu, backend, layers }, cards) {
  if (!['podman', 'docker'].includes(runs)) throw new Error('Choose Podman or Docker');
  if (!['auto', 'off'].includes(gpu) && !cards.some(c => c.id === gpu)) throw new Error('Choose a graphics card');
  if (!['vulkan', 'rocm'].includes(backend)) throw new Error('Choose Vulkan or ROCm');
  if (!['all', 'half', 'none'].includes(layers)) throw new Error('Choose All, Half or None');
}

export class Connections {
  #busy = new Set();
  constructor(ai, helpers, { info = runtimeInfo, start = startAgent, stop = stopAgent, fetcher = ai.fetcher } = {}) {
    Object.assign(this, { ai, helpers, info, start, stop, fetcher: modelFetcher(fetcher) });
    ai.users = model => helpers.modelUsers(model).map(a => a.name);
  }
  async list() {
    const { ai, helpers } = this;
    const [podman, docker, servers] = await Promise.all([this.info('podman'), this.info('docker'), refreshServers(this.fetcher)]);
    const runtimes = [podman, docker], settings = modelSettings();
    const models = ai.models().map(({ file, bytes }) => {
      const users = helpers.modelUsers(file);
      const pods = runtimes.flatMap(r => r.pods.filter(p => p.model === file).map(p => ({ name: p.name, runs: r.runs })));
      const config = settings[file] || { ...defaults, runs: users[0]?.runs || (docker.found && !podman.found ? 'docker' : 'podman') };
      const known = modelInfo(file);
      return { file, bytes, configured: true, name: known?.name || file.replace(/\.gguf$/, '').replace(/[-_]+/g, ' '),
        quantization: quantization(file), ...config, assistants: users.map(a => a.name), pods,
        running: !!pods.length, preview: pods.some(p => p.name === 'smia-model-' + previewId(file)) };
    });
    return { models, runtimes, servers, cards: helpers.cards, download: ai.progress() };
  }
  async change(o) {
    const { ai, helpers, fetcher } = this;
    const { action, model } = o;
    switch (action) {
      case 'model_list': return this.list();
      case 'model_search': return ai.search(o.query);
      case 'model_files': return ai.files(o.repo, autoCard(helpers.cards)?.vram);
      case 'model_download': return ai.download(o.link);
      case 'model_progress': return o.stop ? ai.cancel(o.id) : ai.progress(o.id);
      case 'runtime_connect': return connectRuntime(o, fetcher);
      case 'runtime_disconnect': return disconnectRuntime(o.id);
    }
    if (!ai.models().some(m => m.file === model)) throw new Error('Model not available. Check Connections.');
    if (this.#busy.has(model)) throw new Error('This model is busy');
    const settings = modelSettings(), previous = settings[model] || defaults;
    const { runtime = previous.runs, card = previous.gpu, engine = previous.backend, layers = previous.layers } = o;
    const config = { runs: runtime, gpu: card, backend: engine, layers };
    if (action !== 'model_remove' && action !== 'model_stop') validateRuntime(config, helpers.cards);
    if (!['podman','docker'].includes(runtime)) throw new Error('Choose Podman or Docker');
    const preview = { id: previewId(model), preview: true, name: model, model };
    const a = { ...preview, ...config };
    const stopPrevious = async () => {
      if (!settings[model]) return;
      const running = await this.info(previous.runs);
      if (running.pods.some(p => p.name === 'smia-model-' + preview.id)) await this.stop({ ...preview, ...previous });
    };
    this.#busy.add(model);
    try {
      if (action === 'model_remove') {
        if (o.confirm !== true) throw new Error('Confirm removing this file');
        if (!ai.users(model).length && ai.settings().model !== model) await stopPrevious();
        const result = ai.remove(model);
        if (settings[model]) {
          const saved = modelSettings();
          delete saved[model];
          writeJson(file(), saved);
        }
        return result;
      }
      if (action === 'model_stop') {
        await this.stop(a);
        return { stopped: model };
      }
      if (action === 'model_start' || action === 'model_configure') {
        await stopPrevious();
        writeJson(file(), { ...modelSettings(), [model]: config });
        if (action === 'model_configure') return config;
        const env = await this.start(a, undefined, { cards: helpers.cards });
        return { pod: 'smia-model-' + a.id, fallback: env.fallback, ...config };
      }
      if (action !== 'model_test') throw new Error('Unknown model action');
      if (typeof o.question !== 'string' || !o.question.trim() || o.question.length > 5000) throw new Error('Ask a short question');
      const existing = (await this.info(runtime)).pods.some(p => p.name === 'smia-model-' + a.id);
      const env = await this.start(a, undefined, { cards: helpers.cards });
      try {
        const before = performance.now();
        const r = await fetcher(env.SMIA_AI_URL + '/chat/completions', { method: 'POST', redirect: 'error',
          headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(120000),
          body: JSON.stringify({ model: env.SMIA_AI_MODEL, messages: [{ role: 'user', content: o.question }], max_tokens: 512 }) });
        if (!r.ok) throw new Error('The model answered ' + r.status);
        const data = await r.json(), answer = data.choices?.[0]?.message?.content || data.choices?.[0]?.message?.reasoning_content;
        if (!answer) throw new Error('The model gave no answer');
        const speed = data.timings?.predicted_per_second ?? data.usage?.completion_tokens * 1000 / (performance.now() - before);
        return { answer, tokensPerSecond: Number.isFinite(speed) ? Math.round(speed * 10) / 10 : null, fallback: env.fallback };
      } finally { if (!existing) await this.stop(a); }
    } finally { this.#busy.delete(model); }
  }
}
