// Choices shared by the main window and bookmarked assistant pages.
window.smiaHelperGuide = function ({ el, button, toggle, get, post, act, edit, enter, paint, say, data, AI, field, when, addDesign }) {
  const P = text => el('p', 'muted', text);
  const programs = { podman: 'Podman', docker: 'Docker' };
  let choices, looking, draft, preferred, repeats = {}, inputs = {};
  async function look(anew = false) {
    if (looking) return looking;
    looking = Promise.all([get('/api/connect'), anew ? post('/api/engines', {}) : get('/api/engines'), get('/api/ai')])
      .then(([connections, engines, ai]) => {
        const local = installed(ai).map(m => ({ engine: 'local', model: m.file, label: m.name, config: connections.modelSettings?.[m.file] }));
        const online = [...connections.ais, ...connections.apis].filter(x => x.ready && x.signedIn !== false && AI[x.id])
          .flatMap(x => [...new Set([x.model || '', ...(x.models || [])])].map(model =>
            ({ engine: x.id, model, label: [AI[x.id], model].filter(Boolean).join(' · ') })));
        choices = { servers: connections.servers, models: [...local, ...online], rooms: engines.filter(x => x.ready && programs[x.id]).map(x => x.id) };
      }).catch(e => say(e.message, true)).finally(() => { looking = null; paint(true); });
    return looking;
  }
  function installed(ai, job = 'food') {
    const rank = m => m.best?.includes(job) ? 0 : m.for?.includes(job) ? 1 : 2;
    const list = (ai.suggested || []).filter(m => m.here && m.file && m.name);
    for (const m of ai.models || []) if (!list.some(x => x.file === m.file))
      list.push({ ...m, name: m.file.replace(/\.gguf$/, '').replace(/[_-]+/g, ' ') });
    return list.sort((a, b) => rank(a) - rank(b) || a.bytes - b.bytes);
  }
  function setup(page, a, done, cancel) {
    if (!choices) {
      page.append(P('Looking for models and programs…'), button('Look again', () => look(true)));
      return;
    }
    const { models: available, rooms } = choices, { cards, automatic } = data();
    const remote = (choices.servers ?? data().servers ?? []).filter(s => s.ready).flatMap(s => s.models.map(model =>
      ({ engine: s.id, model, runtime: s.name, label: [s.name, model, s.url].join(' · ') })));
    const models = [...available.filter(m => m.engine === 'local'), ...remote, ...available.filter(m => m.engine !== 'local')];
    const key = m => m.engine + '/' + (['claude', 'codex'].includes(m.engine) ? '' : m.model);
    const defaults = { runs: rooms.includes('podman') ? 'podman' : rooms[0] || 'podman', gpu: 'auto', backend: 'vulkan', layers: 'all' };
    const initial = preferred ? 'local/' + preferred : models.length ? key(models[0]) : '';
    draft ??= { ...defaults, ...models.find(m => key(m) === initial)?.config, ...(a && { runs: a.runs, gpu: a.gpu,
      backend: a.backend || 'vulkan', layers: a.layers || 'all' }), name: a?.name || 'My assistant', model: a ? key(a) : initial };
    const form = el('form', 'assistant-form'), name = el('input');
    name.id = 'assistant-name'; name.maxLength = 40; name.required = true; name.value = draft.name;
    name.addEventListener('input', () => { draft.name = name.value; });
    function select(id, label, items) {
      const s = el('select'); s.id = 'assistant-' + id; s.setAttribute('aria-label', label);
      for (const [value, title, disabled] of items) {
        const option = new Option(title, value); option.disabled = Boolean(disabled); s.append(option);
      }
      s.value = draft[id];
      s.addEventListener('change', () => { draft[id] = s.value;
        if (id === 'model') Object.assign(draft, defaults, models.find(m => key(m) === s.value)?.config);
        paint(true); });
      return field(label, '', s);
    }
    const picked = models.find(m => key(m) === draft.model);
    const graphics = cards.find(c => c.id === automatic)?.name || 'no graphics card';
    form.append(field('Name', '', name), select('model', 'Model', models.map(m => [key(m), m.label])));
    if (picked?.runtime) form.append(field('Runs in', '', el('span', null, picked.runtime)));
    else form.append(select('runs', 'Runs in', Object.entries(programs).map(([v, n]) => rooms.includes(v) ? [v, n] : [v, n + ' · not installed', true])));
    if (picked?.engine === 'local') form.append(
      select('gpu', 'Graphics card', [['auto', 'Automatic – ' + graphics], ...cards.map(c => [c.id, c.name]), ['off', 'None']]),
      select('backend', 'Engine', [['vulkan','Vulkan'], ['rocm','ROCm']]),
      select('layers', 'On the card', [['all','All'], ['half','Half'], ['none','None']]));
    if (a && !picked) form.append(P((a.model || a.engine) + ' · not available'));
    if (!models.some(m => m.engine === 'local')) form.append(button('Get a local model', () => window.smia.settings.open('connect')));
    if (!picked) form.append(P('Choose an installed model or connect an AI in Settings.'), button('Connect an AI', () => window.smia.settings.open('connect')));
    else if (picked.engine !== 'local') form.append(P('This AI receives your conversation, memory and job reports. The graphics card is for local models.'));
    if (!picked?.runtime && !rooms.includes(draft.runs)) form.append(button('Set up Podman or Docker', () => window.smia.settings.open('engines')));
    const actions = el('div', 'btns'), save = el('button', 'main', a ? 'Save' : 'Add an assistant');
    save.type = 'submit'; save.disabled = !picked || (!picked.runtime && !rooms.includes(draft.runs));
    actions.append(save);
    if (cancel) actions.append(button('Cancel', cancel));
    actions.append(button('Look again', () => { draft = null; look(true); }, 'quiet'));
    form.append(actions);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      if (save.disabled) return;
      if (await act({ action: a ? 'assistant_change' : 'assistant_add', id: a?.id,
        name: draft.name, engine: picked.engine, model: picked.model, runs: draft.runs, gpu: draft.gpu, backend: draft.backend, layers: draft.layers })) done(data().id);
    });
    page.append(form);
  }
  // The editor and every assistant render exactly the same card.
  function cardFor(t, preview = false) {
    const card = el('section', 'card template-card');
    const add = button('Add a job', async () => {
      try { await addDesign(t, data().assistant.id); }
      catch (e) { say(e.message, true); paint(true); }
    });
    add.id = preview ? 'preview-add' : 'add-' + t.id;
    add.setAttribute('aria-label', 'Add a job · ' + t.name);
    card.append(el('span', 'tag good', 'Yours'), el('b', null, t.name), P(t.promise),
      el('small', null, 'Access · ' + t.accessLabel), el('small', null, when({ ...t, on: true })),
      el('small', null, 'Suggested model · ' + t.suggested),
      el('small', null, t.output === 'page' ? 'Page in Jobs' : 'Answer in Talk'));
    const details = el('details');
    details.append(el('summary', null, 'See instructions'), el('p', 'assistant-text', t.job));
    for (const [name, list] of [['Steps', t.steps], ['Questions', t.questions]]) {
      if (!list.length) continue;
      const ol = el('ol');
      for (const line of list) ol.append(el('li', null, line));
      details.append(el('b', null, name), ol);
    }
    card.append(details, add);
    if (preview) card.inert = true;
    return card;
  }
  function jobs(page, welcome = false) {
    const grid = el('div', 'cards routine-cards'), { helpers, templates, assistant } = data();
    page.append(el('h2', null, welcome ? 'What should ' + assistant.name + ' do?' : 'Choose a job'), grid);
    for (const t of templates) {
      if (t.yours) { grid.append(cardFor(t)); continue; }
      const food = t.id === 'food', existing = food ? helpers.find(h => h.food || h.foodSetup || h.needsFood)
        : t.id === 'mail' && helpers.find(h => h.mail || h.needsMail);
      const card = el('section', 'card template-card' + (food ? ' food-start' : ''));
      card.append(el('span', 'tag', 'Built in'));
      if (food) card.append(el('span', 'tag good', 'Try this first'));
      card.append(el('b', null, t.name), P(t.promise), el('small', null, 'Access · ' + t.reach));
      if (existing) card.append(button('Open this job', () => enter(existing.id)));
      else {
        if (t.id === 'web' || t.id === 'folder') {
          const i = el('input'); i.id = 'template-' + t.id; i.value = inputs[t.id] || '';
          i.addEventListener('input', () => { inputs[t.id] = i.value; });
          card.append(field(t.id === 'web' ? 'Topic' : 'Folder path', '', i));
          if (t.id === 'folder') card.append(button('Choose a folder', async () => {
            try {
              const { folder } = await post('/api/choose', { title: 'Choose a folder to watch' });
              if (folder) { inputs.folder = folder; paint(true); }
            } catch (e) { say(e.message, true); paint(true); }
          }));
        }
        if (t.tasks.length) {
          const on = Boolean(repeats[t.id]), sw = toggle(on ? 'On' : 'Off', on, v => { repeats[t.id] = v; paint(true); });
          sw.id = 'repeat-' + t.id; sw.setAttribute('aria-label', t.tasks[0].label);
          card.append(P(t.tasks[0].label), sw);
        }
        const add = button('Add a job', async () => {
          if (t.id === 'own') return edit({});
          const fields = t.id === 'web' ? { topic: inputs.web } : t.id === 'folder' ? { folder: inputs.folder } : {};
          if (await act({ action: 'template', template: t.id, language: navigator.language || 'en',
            ...fields, repeat: Boolean(repeats[t.id]) })) {
            enter(food ? 'talk' : data().id);
            if (food) document.getElementById('helper-say')?.focus();
          }
        }, food ? 'main' : '');
        add.id = 'add-' + t.id; add.setAttribute('aria-label', 'Add a job · ' + t.name);
        card.append(add);
      }
      grid.append(card);
    }
  }
  return { cardFor, jobs, setup, look, prefer(file) { preferred = file; draft = null; }, stop() { preferred = null; draft = null; repeats = {}; inputs = {}; } };
};
