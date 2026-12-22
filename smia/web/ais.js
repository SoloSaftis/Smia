// The AIs that answer over an address: Grok, Gemini and a server of the owner's own. One list for every
// menu, the parts of Settings where they are connected, and the Podman page.
(function () {
  const { el, button, twice, toggle, rowOf, get, post } = window.smia;
  const NAMES = { claude: 'Claude', codex: 'Codex', grok: 'Grok', gemini: 'Gemini', server: 'My own server', local: 'Local AI' }, KEYED = ['grok', 'gemini', 'server'], GOES = { claude: 'Anthropic, the maker of Claude', codex: 'OpenAI, the maker of Codex', grok: 'xAI, the maker of Grok', gemini: 'Google, the maker of Gemini' };
  let up = null, apis = [], pods = null, wait = 0; const typed = {}, busy = new Set(); let said = {}, wish = { model: '', gpu: true };
  const of = (id) => apis.find((a) => a.id === id), ready = (id) => up === null || up.includes(id);
  function took(r) { apis = r.apis; up = r.up ?? up; for (const s of document.querySelectorAll('select[data-ais]')) fill(s, s.value); document.dispatchEvent(new Event('smia-ais')); }
  const load = async (anew) => { try { took(await get('/api/ais' + (anew === true ? '?anew' : ''))); } catch { /* the menus keep what they had */ } };
  /// The AIs to choose from: only those that are set up. A chat or assistant that has another one keeps showing it.
  function fill(s, value) { s.dataset.ais = s.dataset.ais || 'yes'; const mark = s.id === 'ai-pick' ? 'AI · ' : ''; s.replaceChildren(...Object.entries(NAMES).filter(([id]) => ready(id) || id === value).map(([id, n]) => new Option(mark + n + (ready(id) ? '' : ' (not set up)'), id)), ...(up && !up.length ? [new Option('Set up an AI…', 'more')] : [])); s.value = value; s.dataset.was = value; return s; }
  /// True when "Set up an AI" was chosen: the menu goes back and the right page opens.
  function more(s) { if (s.value !== 'more') { s.dataset.was = s.value; return false; } s.value = s.dataset.was; window.smia.settings.open('connect'); return true; }
  const link = (text, href) => { const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  async function send(id, body, paint) { if (busy.has(id)) return; busy.add(id); said[id] = ''; paint(); try { const r = await connectRequest('/api/ais', { id, ...body }); delete typed[id]; if (r.note) said[id] = r.note; took(r); } catch (e) { said[id] = e.message; } busy.delete(id); paint(); }

  /// The rows under "AIs with a key" in Settings, Connections.
  function rows(paint) {
    const out = [el('h2', null, 'AIs with a key'), el('p', 'muted', 'Grok, Gemini and AI servers need no program. A key is a long password that the maker gives you: copy it there, paste it here, and you can use that AI in the chat and for your assistant. It is kept on this computer in a file only you can read.')];
    for (const a of apis) {
      const lines = [a.about], ends = [], form = el('form', 'stack'); let extra = null;
      if (a.ready && !typed[a.id]?.open) {
        const s = el('select'); s.setAttribute('aria-label', 'Model of ' + a.name); for (const m of new Set([a.model, ...a.models])) s.append(new Option(m, m)); s.value = a.model; s.disabled = busy.has(a.id); s.addEventListener('change', () => send(a.id, { action: 'model', model: s.value }, paint));
        const b = el('div', 'btns'); b.append(s, button(a.id === 'server' ? 'Change address' : 'New key', () => { typed[a.id] = { open: true, url: a.url }; paint(); }), twice('Disconnect', () => send(a.id, { action: 'forget' }, paint))); lines.length = 0; lines.push(a.id === 'server' ? 'Answers at ' + a.url : 'Ready for the chat and for your assistant. What it reads goes to ' + a.maker + '.', b); ends.push(el('span', 'tag good', 'Connected'));
      } else {
        const t = typed[a.id] ??= {}, input = (key, label, hint, type) => { const l = el('label', 'f', label), i = el('input'); i.type = type; i.value = t[key] || ''; i.placeholder = hint; i.autocomplete = 'off'; i.spellcheck = false; i.setAttribute('aria-label', label + ' ' + a.name); i.dataset.own = 'typed'; i.addEventListener('input', () => { if (key === 'url' && t.url !== i.value) drop(); t[key] = i.value; }); l.append(i); fields[key] = i; return l; };
        // The words typed here live in `t` only, so a new drawing shows exactly what Connect sends. A key belongs to one address.
        const fields = {}, drop = () => { delete t.key; if (fields.key) fields.key.value = ''; };
        if (a.id === 'server') { const chips = el('div', 'chips'); for (const [n, u] of [['Ollama', 'http://127.0.0.1:11434'], ['LM Studio', 'http://127.0.0.1:1234'], ['llama.cpp', 'http://127.0.0.1:8080']]) chips.append(button(n, () => { if (t.url !== u) drop(); t.url = u; paint(); })); form.append(chips, input('url', 'Address', 'http://127.0.0.1:11434', 'text'), input('key', 'Key, if it wants one', 'Usually empty', 'password')); }
        else { const how = el('p', 'muted'); how.append('1. ', link('Make a key at ' + a.maker, a.keys), ' (opens in your browser). 2. Copy it. 3. Paste it here.'); form.append(how, input('key', 'Key', 'Paste the key', 'password')); }
        const b = el('button', 'main', busy.has(a.id) ? 'Trying it…' : 'Connect'); b.type = 'submit'; b.disabled = busy.has(a.id); const end = el('div', 'btns'); end.append(b); if (a.ready) end.append(button('Cancel', () => { delete typed[a.id]; paint(); })); form.append(end);
        form.addEventListener('submit', (e) => { e.preventDefault(); send(a.id, { action: 'connect', key: t.key || '', url: t.url || '' }, paint); }); extra = form;
      }
      if (said[a.id]) { const n = el('p', 'err', said[a.id]); n.setAttribute('role', 'status'); lines.push(n); } if (extra) lines.push(extra); const r = rowOf(a.name, lines, ...ends); r.dataset.tour = 'keys'; r.dataset.ai = a.id; out.push(r);
    }
    out.push(el('p', 'muted', 'In the chat these AIs can read the project, use the board and, in "Change it", write files. They have no terminal, so they cannot run or test programs; Claude and Codex can. Background work on tasks stays with Codex.')); return out;
  }

  async function connectRequest(path, body) {
    try { return await post(path, body); }
    catch (e) {
      if (!e.message.startsWith('Public address.')) throw e;
      const address = body.address || body.url;
      if (!window.confirm('Connect to the public server at ' + address + '?') ||
          !window.confirm('Allow private conversations, notes and job reports to be sent to ' + address + '?'))
        throw new Error('Connection cancelled. No messages were sent.');
      return post(path, { ...body, confirmPublic: true, confirmChats: true });
    }
  }
  const runtimeNames = { podman: 'Podman', docker: 'Docker', ollama: 'Ollama', lmstudio: 'LM Studio' };
  const drafts = new Map(), questions = new Map(), answers = new Map();
  let inventory, progress, timer, query = '', repos, selected, files, message = '', pending = '', live = null, misses = 0;
  const request = body => connectRequest('/api/models', body);
  async function refresh(paint) {
    try {
      inventory = await get('/api/models');
      progress = inventory.download;
      for (const m of inventory.models) if (!drafts.get(m.file)?.dirty) drafts.delete(m.file);
      watch(paint);
    } catch (e) { message = e.message; }
    paint();
  }
  const progressText = d => d.error || (d.bytes ? size(d.done || 0) + ' of ' + size(d.bytes) : '');
  function watch(paint) {
    clearTimeout(timer);
    if (!progress || progress.error || progress.complete) return;
    timer = setTimeout(async () => {
      try {
        const before = progress;
        progress = { ...before, ...await request({ action: 'model_progress', id: before.id }) };
        misses = 0;
        if (progress.complete) { await refresh(paint); await load(); return; }
        watch(paint);
        // Only the bar and its numbers change while it downloads: the pane is not drawn again, so typing and focus stay.
        if (!progress.error && live?.bar.isConnected) { live.bar.max = progress.bytes || 1; live.bar.value = progress.done || 0; live.text.textContent = progressText(progress); return; }
      } catch (e) {
        // A missed answer is tried again a few times; then the bar says why it stopped and offers to resume.
        if (++misses < 4) { watch(paint); return; }
        progress = { ...progress, error: e instanceof TypeError ? 'Smia stopped answering. What is downloaded is kept: press Resume.' : e.message }; misses = 0;
      }
      paint();
    }, 900);
  }
  function sources(paint, choose) {
    const out = [el('h2', null, 'Local models')];
    const line = (...items) => { const b = el('div', 'btns'); b.append(...items); return b; };
    const input = (label, value, change) => {
      const i = el('input'); i.type = 'text'; i.value = i.defaultValue = value;
      i.placeholder = label; i.setAttribute('aria-label', label);
      i.addEventListener('input', () => change(i.value));
      return i;
    };
    const task = async (label, fn) => {
      if (pending) return;
      pending = label; message = ''; paint();
      try { await fn(); } catch (e) { message = e.message; }
      pending = ''; paint();
    };
    const change = (label, body) => task(label, async () => {
      const result = await request(body);
      if (body.model) drafts.delete(body.model);
      await refresh(paint);
      if (result.fallback) message = 'The model started without the graphics card.';
    });
    const submit = (i, label, go) => {
      const f = el('form', 'btns'), b = el('button', 'main', label); b.type = 'submit';
      f.append(i, b); f.addEventListener('submit', e => { e.preventDefault(); go(i.value.trim()); }); return f;
    };
    if (message || pending) {
      const status = el('p', message ? 'err' : 'muted', message || pending);
      status.setAttribute('role', 'status'); out.push(status);
    }
    out.push(line(button('Refresh models', () => task('Checking models…', () => refresh(paint)))));
    if (!inventory) return out;
    const { models, runtimes, cards, servers } = inventory;
    if (!models.length) out.push(el('p', 'muted', 'No GGUF files here yet. Search below or paste a file link.'));
    for (const m of models) {
      const model = m.file;
      const lines = [model, [size(m.bytes), m.quantization, runtimeNames[m.runs]].filter(Boolean).join(' · '),
        m.assistants.length ? 'Used by ' + m.assistants.join(', ') : 'No assistants yet',
        m.running ? 'Running in ' + m.pods.map(p => runtimeNames[p.runs] + ' · ' + p.name).join(', ') : 'Stopped'];
      if (m.assistants.length) lines.push('Choose another model for these assistants before removing the file.');
      lines.push(line(button('Test it', () => { questions.set(model, questions.get(model) || ''); paint(); }),
        button('Use for a new assistant', () => {
          document.getElementById('settings').close(); window.smia.go('helpers'); window.smia.helpers.addModel(model);
        }), twice('Remove file', () => change('Removing…', { action: 'model_remove', model, confirm: true }))));
      if (questions.has(model)) {
        const i = input('Question for ' + m.name, questions.get(model), v => questions.set(model, v));
        i.required = true;
        lines.push(submit(i, 'Ask', question => task('Waiting for ' + m.name + '…', async () => {
          const r = await request({ action: 'model_test', model, runtime: m.runs, question });
          answers.set(model, r.answer + (r.tokensPerSecond == null ? '' : ' · ' + r.tokensPerSecond + ' tokens/s') +
            (r.fallback ? ' · without the graphics card' : ''));
        })), answers.get(model));
      }
      out.push(rowOf(m.name, lines, el('span', 'tag good', 'Configured')));
    }
    out.push(el('h2', null, 'Add a model from Hugging Face'));
    const download = link => task('Checking the file…', async () => {
      progress = { ...await request({ action: 'model_download', link }), link };
      watch(paint);
    });
    out.push(submit(input('Search or paste a .gguf link', query, v => { query = v; }), 'Search or download', value => {
      if (/^https?:/i.test(value)) return download(value);
      task('Searching…', async () => { selected = files = null; repos = await request({ action: 'model_search', query: value }); });
    }));
    live = null;
    if (progress) {
      const d = progress, bar = el('progress'), text = el('p', 'muted', progressText(d)); bar.max = d.bytes || 1; bar.value = d.done || 0;
      if (!d.error) live = { bar, text };
      out.push(rowOf(d.file || 'Downloading', [text, bar],
        d.error ? button('Resume', () => download(d.link)) : button('Stop', () => task('Stopping…', async () => {
          clearTimeout(timer); progress = await request({ action: 'model_progress', id: d.id, stop: true });
        }))));
    }
    if (selected) {
      out.push(rowOf(selected, [], button('Back to results', () => { selected = files = null; paint(); })));
      if (!files?.length) out.push(el('p', 'muted', 'No GGUF files found.'));
      for (const f of files || []) out.push(rowOf(f.path, [[size(f.bytes), f.quantization, f.hint].filter(Boolean).join(' · '),
        f.recommended && el('span', 'tag good', 'Smallest that fits well')],
        models.some(m => m.file === f.file) ? el('span', 'tag', 'Installed') : button('Download', () => download(f.link))));
    } else if (repos) {
      if (!repos.length) out.push(el('p', 'muted', 'No matching models.'));
      for (const r of repos) out.push(rowOf(r.repo, [r.downloads + ' downloads · ' + r.likes + ' likes · updated ' + (r.updated?.slice(0,10) || 'unknown')],
        button('Choose files', () => task('Looking for files…', async () => {
          files = await request({ action: 'model_files', repo: r.repo }); selected = r.repo;
        }))));
    }
    out.push(el('h2', null, 'Runtimes'));
    for (const r of runtimes) out.push(rowOf(runtimeNames[r.runs], [r.found ? r.version || 'Found' : 'Not found',
      r.error || (r.pods.length ? 'Running · ' + r.pods.map(p => p.name).join(', ') : 'No Smia pods running')]));
    if (models.length) out.push(el('p', 'muted', 'Defaults for tests and new assistants. Existing assistants keep their own settings.'));
    for (const m of models) {
      const model = m.file;
      if (!drafts.has(model)) drafts.set(model, { runtime: m.runs, card: m.gpu, engine: m.backend, layers: m.layers });
      const d = drafts.get(model), pick = (label, key, options) => {
        const l = el('label', 'f', label);
        l.append(choose(label + ' for ' + model, d[key], options, v => { d[key] = v; d.dirty = true; })); return l;
      };
      const apply = action => change('Applying settings…', { action, model, ...d });
      out.push(rowOf(m.name, [line(pick('Runs in', 'runtime', [['podman','Podman'],['docker','Docker']]),
        pick('Graphics card', 'card', [['auto','Automatic'], ...cards.map(c => [c.id,c.name]), ['off','None']]),
        pick('Engine', 'engine', [['vulkan','Vulkan'],['rocm','ROCm']]),
        pick('On the card', 'layers', [['all','All'],['half','Half'],['none','None']])),
        line(button('Save defaults', () => apply('model_configure')), button(m.preview ? 'Restart model' : 'Start model', () => apply('model_start')),
          ...(m.preview ? [button('Stop model', () => change('Stopping…', { action: 'model_stop', model }))] : []))]));
    }
    for (const [runtime, port] of [['ollama',11434], ['lmstudio',1234]]) {
      const name = runtimeNames[runtime], lines = [];
      const connected = servers.filter(s => s.runtime === runtime);
      if (!connected.length) lines.push('Disconnected');
      for (const s of connected) lines.push(s.url, s.ready ? 'Connected · ' + (s.models.join(', ') || 'No models') : 'Disconnected',
        twice('Disconnect', () => change('Disconnecting…', { action: 'runtime_disconnect', id: s.id })));
      const i = input(name + ' address', typed[runtime] ?? connected[0]?.url ?? 'http://127.0.0.1:' + port, v => { typed[runtime] = v; });
      lines.push(submit(i, 'Connect', address => change('Connecting…', { action: 'runtime_connect', runtime, address })));
      out.push(rowOf(name, lines));
    }
    return out;
  }

  const size = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB');
  async function loadPods(paint) { clearTimeout(wait); try { [pods] = await Promise.all([get('/api/pods').then((p) => ({ ...p, models: p.models }))]); } catch (e) { pods = { error: e.message, containers: [], images: [], models: [] }; } paint(); if (pods.job && !pods.job.done) wait = setTimeout(() => { loadPods(paint).then(load); }, 1500); }
  async function tell(body, paint) { try { pods = await post('/api/pods', body); said.pods = ''; } catch (e) { said.pods = e.message; } paint(); if (pods?.job && !pods.job.done) loadPods(paint).then(load); }
  /// Settings, Podman.
  function podman({ info, save, option, choose, open }, paint) {
    const again = () => paint(); if (!pods) { loadPods(again); return [el('p', 'muted', 'Looking…')]; } const s = info.settings, out = [el('p', 'muted', 'Podman is a free program that runs other programs in closed rooms, called containers. Smia uses it for your assistant, for tools and for the virus check. Normally you need to change nothing here.')];
    if (said.pods || pods.error) { const n = el('p', 'err', said.pods || pods.error); n.setAttribute('role', 'status'); out.push(n); }
    out.push(rowOf('Podman', [pods.ready ? 'Version ' + pods.version + '. It works.' : pods.here ? 'It is here, but does not answer. On Windows and Mac, start Podman Desktop first.' : 'Not on this computer yet.'], pods.ready ? el('span', 'tag good', 'Ready') : button(pods.here ? 'Look again' : 'Get it', () => (pods.here ? loadPods(again) : open('engines')), 'main'))); if (!pods.ready) return out;
    out.push(el('h2', null, 'A local AI in Podman'), el('p', 'muted', 'Free, and what you write stays on this computer. Smia fetches the official llama.cpp image once, starts your model in it and connects it as "My own server". It then starts by itself when you use it.'));
    const run = pods.containers.find((c) => c.name === 'smia-local-ai'), job = pods.job, models = pods.models || [];
    if (!models.length) out.push(rowOf('Choose a model first', ['A model is the AI itself, one big file. Smia fetches it for you.'], button('Choose a model', () => open('ai'), 'main')));
    else {
      if (!models.includes(wish.model)) wish.model = models[0]; const go = button(run ? 'Start again with this' : 'Start it', () => tell({ action: 'ai', model: wish.model, gpu: wish.gpu }, again), 'main'); go.disabled = Boolean(job && !job.done);
      out.push(option('Model', '', choose('Model in Podman', wish.model, models.map((m) => [m, m.replace(/\.gguf$/, '')]), (v) => { wish.model = v; again(); })), option('Use the graphics card', 'Much faster. Turn it off if it does not start.', toggle(wish.gpu ? 'On' : 'Off', wish.gpu, (v) => { wish.gpu = v; again(); })), option(run?.running ? 'It is running' : 'Start', job ? job.error || job.step + (job.done ? '' : '…') : '', go));
    }
    out.push(el('h2', null, 'Room for each job'), option('Memory', 'The most one job may use.', choose('Memory for a job', String(s.boxMemory), [1, 2, 4, 8, 16].map((n) => [String(n), n + ' GB']), (v) => save({ boxMemory: Number(v) }))), option('Processor cores', '', choose('Cores for a job', String(s.boxCpus), [1, 2, 4, 8].map((n) => [String(n), String(n)]), (v) => save({ boxCpus: Number(v) }))));
    out.push(el('h2', null, 'Running now')); if (!pods.containers.length) out.push(el('p', 'muted', 'Nothing of Smia\'s.'));
    for (const c of pods.containers) out.push(rowOf(c.what, [c.running ? 'Running' : 'Stopped; starts when it is used'], c.running ? button('Stop', () => tell({ action: 'stop', name: c.name }, again)) : twice('Remove', () => tell({ action: 'remove', name: c.name }, again))));
    out.push(el('h2', null, 'Room on the disk')); for (const i of pods.images) out.push(rowOf(i.what, [size(i.bytes)])); if (pods.images.length) { const b = el('div', 'btns'); b.append(twice('Free this room', () => tell({ action: 'clean' }, again))); out.push(b, el('p', 'muted', 'Smia fetches them again when it needs them. Your models, jobs and their files stay, and so does everything in Podman that is not Smia\'s.')); } return out;
  }
  window.smia.ais = { sources, refresh, names: NAMES, goes: (id) => GOES[id] ?? (id === 'server' && of('server')?.home ? 'your own server, on this computer' : 'the server you chose'), tells: (id) => (id === 'local' ? 'Free and private: it thinks on this computer, and nothing goes to an AI company.' : 'What it reads goes to ' + window.smia.ais.goes(id) + window.smia.ais.costs(id) + '.'), costs: (id) => (['claude', 'codex'].includes(id) ? ', and its work counts towards your plan there' : ['grok', 'gemini'].includes(id) ? ', and its work counts on your key there' : ''), ready, fill, more, load, took, rows, podman, look: (paint) => { pods = null; paint(); }, searches: (id) => ['claude', 'codex'].includes(id) }; load();
})();
