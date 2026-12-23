// The settings window: every option in one place, by subject.
(function () {
  const { $, el, button, toggle, named, twice, rowOf, get, post, clock, remember, recall, theme, scale } = window.smia;
  const ICON = { apps: 'M3 5h18v14H3zM7 9l3 3-3 3m6 0h4', voice: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6', general: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 12a7 7 0 0 0-.1-1.200l2-1.5-2-3.5-2.4 1a7 7 0 0 0-2-1.200L14 3h-4l-.5 2.600a7 7 0 0 0-2 1.200l-2.4-1-2 3.5 2 1.500a7 7 0 0 0 0 2.400l-2 1.5 2 3.5 2.4-1a7 7 0 0 0 2 1.200L10 21h4l.5-2.600a7 7 0 0 0 2-1.200l2.4 1 2-3.5-2-1.500c.1-.4.1-.8.1-1.2',
    connect: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1', podman: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8', engines: 'M7 7h10v10H7zM10 3v4m4-4v4m-4 10v4m4-4v4M3 10h4m-4 4h4m10-4h4m-4 4h4', chat: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5', ai: 'M12 3v3M6 8h12v11H6zM9.5 13v1m5-1v1M3 12v3m18-3v3', agents: 'M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M2 20c0-4 2.5-6 6-6s6 2 6 6M16 5.500a3 3 0 0 1 0 5M18 14.500c2.5.5 4 2.5 4 5.5', context: 'M12 7v14M3 18V4h5a4 4 0 0 1 4 3 4 4 0 0 1 4-3h5v14h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z', memory: 'M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 6 1V6a3 3 0 0 0-3-2M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-6 1', tools: 'M9 3v5M15 3v5M6 8h12v4a6 6 0 0 1-12 0zM12 18v3', safety: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z', about: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 11v5M12 8v0' };
  const SECTIONS = [['general', 'General'], ['connect', 'Connections'], ['engines', 'Engines'], ['podman', 'Podman'], ['chat', 'Chat'], ['voice', 'Voice'], ['ai', 'Coordinator AI'], ['context', 'Context'], ['memory', 'AI memory'], ['agents', 'Agents'], ['tools', 'Plugins and MCP'], ['apps', 'AI apps (MCP)'], ['safety', 'Safety'], ['about', 'About']];
  const LENT = ['ai', 'context', 'memory'];
  const dialog = $('settings'), pane = $('settings-pane'), nav = $('settings-nav'); const wish = {}; let now = 'general', info = null, engines = null, links = null, note = '';
  for (const [id, name] of SECTIONS) { const b = button('', () => show(id)); b.dataset.id = id; const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', '0 0 24 24'); p.setAttribute('d', ICON[id]); s.append(p); b.append(s, name); if (id === 'about') nav.append(el('span', 'grow')); nav.append(b); }
  $('open-settings').addEventListener('click', () => open()); $('close-settings').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  // The Coordinator AI, Context and AI memory pages are shown here too: the same page, lent to this window.
  function giveBack() { for (const id of LENT) { const v = $('view-' + id); if (v.parentNode === pane) { document.querySelector('main').append(v); v.hidden = window.smia.view() !== id; } } }
  dialog.addEventListener('close', () => { if (now === 'voice') window.smiaVoice.cancel(); giveBack(); window.smia.lent = ''; if (LENT.includes(window.smia.view())) window.smia.refresh(window.smia.view()); });
  function open(id) { if (!dialog.open) dialog.showModal(); show(id || now); }

  const option = (title, line, ...controls) => { const d = el('div', 'option'), l = el('div'); l.append(el('b', null, title)); if (line) l.append(el('p', 'muted', line)); const c = el('div', 'control'); c.append(...named(title, ...controls)); d.append(l, c); return d; };
  const choose = (label, value, options, fn) => { const s = el('select'); s.setAttribute('aria-label', label); for (const [v, n] of options) s.append(new Option(n, v)); s.value = value; s.addEventListener('change', () => fn(s.value)); return s; };
  const seg = (label, value, options, fn) => { const g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); for (const [v, n] of options) { const b = button(n, () => fn(v)); b.setAttribute('aria-pressed', String(v === value)); g.append(b); } return g; };
  const number = (label, value, min, max, fn) => { const i = el('input'); i.type = 'number'; i.min = min; i.max = max; i.defaultValue = i.value = value; i.setAttribute('aria-label', label); i.addEventListener('change', () => { const v = Number(i.value); if (Number.isInteger(v) && v >= min && v <= max) fn(v); else { note = 'A whole number from ' + min + ' to ' + max; paint(); } }); return i; };
  const typed = (label, value, hint, fn) => { const i = el('input'); i.type = 'text'; i.defaultValue = i.value = value; i.placeholder = hint; i.setAttribute('aria-label', label); i.addEventListener('change', () => fn(i.value.trim())); return i; };
  const link = (text, href) => { const a = el('a', null, text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  async function save(change) { note = ''; try { info = await post('/api/settings', change); window.smia.chat?.defaults(info.settings); } catch (e) { note = e.message; } paint(); }
  const sw = (name, on, fn) => toggle(on ? 'On' : 'Off', on, fn);

  async function show(id) {
    if (now === 'voice') window.smiaVoice.cancel();
    now = id; note = ''; if (id === 'podman') window.smia.ais.look(() => {}); giveBack(); for (const b of nav.querySelectorAll('button')) { if (b.dataset.id === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
    window.smia.lent = LENT.includes(id) ? id : ''; pane.scrollTop = 0;
    if (window.smia.lent) { const v = $('view-' + id); pane.replaceChildren(v); v.hidden = false; window.smia.refresh(id); return; }
    paint();
    try { if (!info || id === 'apps') info = await get('/api/settings'); if (id === 'apps') await window.smia.mcpApps.load(); if (id === 'voice') return loadVoice(); if (id === 'connect') { links = await get('/api/connect'); await Promise.all([window.smia.ais.load(true), window.smia.ais.refresh(() => { if (now === 'connect' && dialog.open) paint(); })]); } if (id === 'engines') { await window.smia.installs.load(); if (!engines) engines = await get('/api/engines'); } } catch (e) { note = e.message; }
    if (now === id) paint();
  }
  async function look() { note = ''; try { links = await get('/api/connect'); } catch (e) { note = e.message; } paint(); }
  let voice, voiceTimer, voiceLang, voiceModel;
  const languages = [['no', 'Norwegian'], ['sv', 'Swedish'], ['en', 'English']];
  const preferred = () => /^(nb|nn|no)\b/i.test(navigator.language) ? 'no' : /^sv\b/i.test(navigator.language) ? 'sv' : 'en';
  async function loadVoice(change) {
    clearTimeout(voiceTimer);
    if (change) window.smiaVoice.cancel();
    if (now === 'voice') note = '';
    try {
      voice = change ? await post('/api/voice', change) : await get('/api/voice');
      if (!voice.job) {
        voiceLang = voice.lang || preferred();
        voiceModel = voice.model;
        document.dispatchEvent(new Event('smia-voice'));
      }
    } catch (e) { if (now === 'voice') note = e.message; }
    if (voice?.job) voiceTimer = setTimeout(() => loadVoice(), 800);
    if (now === 'voice' && dialog.open) paint();
  }
  function voiceOptions() {
    if (!voice) return [el('p', 'muted', 'Looking…')];
    const { enabled, installed, job, error } = voice;
    const out = [el('p', 'muted', 'Your recording stays on this computer and is discarded as soon as Smia writes down your words. The text you send goes to your chosen AI.')];
    if (job) {
      const progress = el('progress');
      progress.setAttribute('aria-label', job.step);
      if (job.total) { progress.max = job.total; progress.value = job.bytes; }
      const amount = job.total > 1e6 ? ' · ' + Math.floor(job.bytes / 1e6) + ' of ' + Math.ceil(job.total / 1e6) + ' MB' : '';
      return [...out, option('Working', job.step + amount, progress)];
    }
    const set = (values) => loadVoice({ action: 'set', ...values });
    const power = sw('Voice', enabled, (v) => set({ enabled: v }));
    power.disabled = !installed;
    power.setAttribute('aria-label', 'Voice');
    out.push(option(installed ? 'Ready' : 'Not set up', enabled ? 'Press the microphone in chat to dictate a message.' : installed ? 'Turn voice on to use the microphone.' : 'Get voice to turn it on. The first download may take a few minutes.', power));
    if (error) out.push(el('p', 'err', error));
    const chooseVoice = (lang) => { window.smiaVoice.cancel(); voiceLang = lang; paint(); };
    const chooseModel = (model) => { window.smiaVoice.cancel(); voiceModel = model; paint(); };
    out.push(option('Language', 'Each new voice takes about 63 MB.', choose('Language', voiceLang, languages.map(([id, name]) => [id, name + (voice.languages.includes(id) ? ' · Here' : '')]), chooseVoice)),
      option('Listening', 'The better choice works best with a graphics card.', choose('Listening', voiceModel, [['small', 'Standard · 190 MB'], ['better', 'Better · 574 MB']], chooseModel)));
    const changed = voiceLang !== voice.lang || voiceModel !== voice.model;
    if (!installed || changed || error) {
      const get = button('Get voice', () => { get.disabled = true; loadVoice({ action: 'get', lang: voiceLang, model: voiceModel }); }, 'main');
      out.push(option('Set up voice', 'Smia gets only the parts you need and turns voice on.', get));
    }
    if (installed) {
      const read = sw('Read answers aloud', voice.readAloud, (v) => set({ readAloud: v }));
      read.setAttribute('aria-label', 'Read answers aloud');
      read.disabled = !enabled;
      out.push(option('Read answers aloud', 'Hear new replies in chat. Press Escape for quiet.', read));
      if (enabled && !changed) {
        const heard = el('p');
        heard.setAttribute('role', 'status');
        const test = window.smiaVoice.mic({ label: 'Try it', seconds: 5, lang: voice.lang, onText: async (text) => {
          heard.textContent = text;
          test.textContent = 'Speaking…';
          test.setAttribute('aria-label', 'Speaking…');
          await window.smiaVoice.speak({ no: 'Hei! Jeg er klar til å hjelpe deg.', sv: 'Hej! Jag är redo att hjälpa dig.', en: 'Hello! I am ready to help.' }[voice.lang], voice.lang);
        } });
        out.push(option('Try your microphone', 'Speak for five seconds. You’ll see your words and hear a greeting.', test), heard);
      }
    }
    if (voice.present) out.push(option('Delete voice', 'Remove downloaded voices, listening models and voice settings.', twice('Delete', () => loadVoice({ action: 'delete' }))));
    return out;
  }
  // The left menu: each page in the owner's order, and whether it shows.
  function railOptions() {
    const r = window.smia.rail; if (!r) return [];
    const list = r.list(), box = el('ol', 'rail-order'); box.setAttribute('aria-label', 'The pages in the left menu, in order');
    list.forEach((it, i) => {
      const row = el('li'), up = button('↑', () => { r.move(it.id, -1); paint(); focusOn(it.id, 'up'); }), down = button('↓', () => { r.move(it.id, 1); paint(); focusOn(it.id, 'down'); });
      up.setAttribute('aria-label', 'Move ' + it.label + ' up'); down.setAttribute('aria-label', 'Move ' + it.label + ' down'); up.disabled = i === 0; down.disabled = i === list.length - 1; up.dataset.rail = it.id + ':up'; down.dataset.rail = it.id + ':down';
      const shown = sw('Show ' + it.label, it.shown, (on) => { r.show(it.id, on); paint(); document.querySelector(`[data-rail="${it.id}:show"]`)?.focus(); }); shown.setAttribute('aria-label', 'Show ' + it.label); shown.dataset.rail = it.id + ':show';
      row.append(el('span', it.shown ? 'name' : 'name muted', it.label), up, down, shown);
      box.append(row);
    });
    const out = [option('Left menu', 'Put the pages in the order you like and hide the ones you do not use. Hidden pages stay one search away: Ctrl+K.', box)];
    if (r.changed()) { const b = el('div', 'btns'); b.append(button('Back to the usual menu', () => { r.reset(); paint(); })); out.push(b); }
    return out;
  }
  const focusOn = (id, dir) => { const b = document.querySelector(`[data-rail="${id}:${dir}"]`); (b && !b.disabled ? b : document.querySelector(`[data-rail="${id}:${dir === 'up' ? 'down' : 'up'}"]`))?.focus(); };
  const PAINT = {
    apps: () => window.smia.mcpApps.page(info, { option, choose, seg, save, paint }),
    voice: voiceOptions,
    general() {
      return [option('Theme', window.smia.desktopLook?.()?.desktop ? `System follows your ${window.smia.desktopLook().desktop} theme${window.smia.desktopLook().name ? ': ' + window.smia.desktopLook().name : ''}.` : '', seg('Theme', recall('todoboard-theme') || 'system', [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']], (v) => { remember('todoboard-theme', v); theme(v); paint(); })),
        option('Size of everything', 'Also with Ctrl and + or -. Ctrl and 0 sets it back.', choose('Size', String(scale()), [80, 90, 100, 110, 125, 150, 175].map((n) => [String(n), n + '%']), (v) => { scale(Number(v)); paint(); })),
        ...(info ? [option('New projects go in', 'Empty: Smia chooses the usual place.', typed('New projects go in', info.settings.projectsFolder, 'Found by itself', (v) => save({ projectsFolder: v })))] : []),
        option('Left panel', 'Projects or the chat; both open in the same place.', choose('Left panel', window.smia.side(), [['projects', 'Projects'], ['chat', 'Chat'], ['', 'Hidden']], (v) => { window.smia.showSide(v); paint(); })),
        option('Right panel', 'What waits for you.', sw('For you', !document.body.classList.contains('no-right'), (on) => { document.body.classList.toggle('no-right', !on); remember('smia-right', on ? '1' : '0'); paint(); })),
        ...railOptions(),
        option('Walk-through at the start', 'A short tour of Smia\'s parts every time it starts.', sw('Walk-through at the start', window.smia.tour.wanted(), (on) => { window.smia.tour.want(on); paint(); }))];
    },
    connect() {
      if (!links) return [el('p', 'muted', 'Looking…')];
      const redraw = () => { if (now === 'connect' && dialog.open) paint(); };
      const out = [...window.smia.ais.sources(redraw, choose), ...window.smia.ais.rows(redraw),
        el('h2', null, 'Your AIs'), el('p', 'muted', 'Smia uses the programs you are signed in to, with your own plan there. It never sees your password.')];
      for (const a of links.ais) {
        const lines = [], ends = [];
        if (!a.ready) { lines.push('Not on this computer yet.'); ends.push(button('Get it', () => show('engines'), 'main')); }
        else if (a.signedIn === false) {
          const code = el('code', null, a.signIn), b = el('div', 'btns'); b.append(button('Copy the line', async (t) => { try { await navigator.clipboard.writeText(a.signIn); t.textContent = 'Copied'; } catch { getSelection().selectAllChildren(code); } }), button('I have signed in', () => look())); const how = el('p', 'muted', 'Not signed in yet. Open a terminal, paste this line and follow your browser: '); how.append(code); lines.push(how, b); ends.push(el('span', 'tag ask', 'Sign in'));
        } else { lines.push('Ready for the chat and for tasks.' + (a.signedIn === null ? ' Smia could not see if you are signed in; the chat tells you if not.' : '')); ends.push(el('span', 'tag good', a.signedIn ? 'Connected' : 'Here')); }
        const r = rowOf(a.name, lines, ...ends); r.dataset.tour = 'ai'; out.push(r);
      }
      const own = rowOf('Local AI', ['Free, and nothing leaves this computer. You pick a small model and Smia fetches it.'], button('Choose a model', () => show('ai'))); own.dataset.tour = 'ai'; out.push(own);
      out.push(el('h2', null, 'Your boards as their tool'), el('p', 'muted', 'ToDoBoard is an MCP server too. Switch it on, and Claude Code or Codex can use your boards while they develop, also in their own window: take the next task, write down what they did, show proof, ask you questions, draw plans and find checked tools. It counts from their next session.'));
      for (const a of links.ais.filter((x) => x.ready)) { const b = button('Let it use the boards', async () => { b.disabled = true; note = ''; try { await post('/api/mcp', { action: 'add', where: a.id, name: 'todoboard', line: 'board' }); await look(); } catch (e) { note = e.message; paint(); } }, 'main'), r = rowOf(a.name, [a.board ? 'Uses your boards in every project that has one.' : 'Does not know your boards outside Smia yet.'], a.board ? el('span', 'tag good', 'On') : b); r.dataset.tour = 'board'; out.push(r); }
      const more = button('See or remove them', () => { dialog.close(); window.smia.go('mcp'); document.querySelector('#tab-mcp-computer')?.click(); }), w = links.web, starts = w.starts === null ? el('p', 'muted', 'On this system, start the server yourself or open the Smia app, which starts it.') : null; const m = el('div', 'btns'); m.append(more); out.push(m);
      out.push(el('h2', null, 'Smia in your browser'), el('p', 'muted', 'The app and the browser show the same thing, from a small web server on this computer. Other computers cannot reach it.'));
      const at = rowOf('Address', [w.address], link('Open', w.address)); at.dataset.tour = 'web'; out.push(at);
      const s = w.starts === null ? rowOf('Start with the computer', [starts]) : rowOf('Start with the computer', ['On: the address works as soon as you sign in to the computer, also without the app. Off: it runs while the app is open.'], sw('start', w.starts, async (on) => { note = ''; try { links = await post('/api/connect', { action: 'start', on }); } catch (e) { note = e.message; } paint(); })); s.dataset.tour = 'web'; out.push(s); return out;
    },
    podman: () => window.smia.ais.podman({ info, save, option, choose, open: show }, () => { if (now === 'podman' && dialog.open) paint(); }),
    engines() {
      const again = async (change) => { await save(change); engines = await post('/api/engines', {}).catch(() => engines); paint(); }, all = info.memory, half = Math.max(1, Math.min(31, Math.floor(all / 2))), now2 = info.settings.ghidraMemory;
      // Ghidra asks for more than the others: memory, where it is and which Java.
      const ghidra = (g) => {
        const d = el('details'); d.id = 'ghidra-settings'; d.open = Boolean(wish.ghidra); d.addEventListener('toggle', () => { wish.ghidra = d.open; }); d.append(el('summary', null, 'Memory, folder and Java'));
        const sizes = [...new Set([2, 4, 8, 16, 24, 31, 48, 64, now2].filter((n) => n && n <= all))].sort((a, b) => a - b); d.append(option('Memory for Ghidra', 'More makes its first look at a big program faster; leave some for the rest of the computer. Counts from the next time Ghidra starts. Rough guide: 4 GB for programs up to 50 MB, 8 GB up to 200 MB, 16 GB up to 1 GB, 24 GB for bigger ones.', choose('Memory for Ghidra', String(now2), [['0', 'Half of this computer\'s: ' + half + ' GB'], ...sizes.map((n) => [String(n), n + ' GB'])], (v) => again({ ghidraMemory: Number(v) }))));
        d.append(el('b', null, 'Ghidra folder'), typed('Ghidra folder', info.settings.ghidraFolder, 'Empty = found by itself', (v) => again({ ghidraFolder: v }))); if (g.folder) d.append(el('p', 'muted', 'In use: ' + g.folder)); if (g.old) d.append(el('p', 'err', 'This older Ghidra decides its memory itself. Get a newer one to use your choice.')); d.append(el('b', null, 'Java for Ghidra'), typed('Java for Ghidra', info.settings.ghidraJava, 'Empty = found by itself', (v) => again({ ghidraJava: v })), el('p', g.java || !g.folder ? 'muted' : 'err', !g.folder ? 'Ghidra was not found. Press Get, or give its folder above.' : g.java ? 'In use: Java ' + g.java.version + ', ' + g.java.folder : 'Ghidra needs the full Java kit, version ' + g.min + ' or newer. Get Java under Building.')); return [d];
      };
      const out = [el('p', 'muted', 'What agents can use on this computer. Smia finds these by itself and tells the agents about them. "Get" does everything: it fetches the program from its maker, compares the checksum, looks for viruses and installs it for you alone.'),
        option('Which version', 'Newest has the latest features. Long-term (LTS) changes less and is repaired for years. You can choose differently for each program.', seg('Which version', info.settings.getLine, [['newest', 'Newest'], ['lts', 'Long-term']], (v) => { for (const k in wish) delete wish[k]; save({ getLine: v }); }))];
      if (!engines) return [...out, el('p', 'muted', 'Looking…')];
      for (const [group, name] of [['agents', 'Agents'], ['models', 'AI models'], ['containers', 'Containers'], ['games', 'Game engines and 3D'], ['building', 'Building'], ['inside', 'Looking inside programs']]) {
        out.push(el('h2', null, name)); if (group === 'inside') out.push(el('p', 'muted', 'For finding out how a program, an app, a file or a device works, and for finding faults in your own. Use them on what is yours or what you may examine. Java, which some of them need, is under Building; "Get" fetches it too when it is missing.'));
        for (const e of engines.filter((x) => x.group === group)) {
          const own = el('details'); own.append(el('summary', null, 'Use my own copy')); own.append(typed('Full path to ' + e.name, e.path, 'Full path, empty = found by itself', async (path) => { note = ''; try { engines = await post('/api/engines', { id: e.id, path }); } catch (x) { note = x.message; } paint(); })); own.open = Boolean(e.path);
          const lines = window.smia.installs.lines(e.id), mine = window.smia.installs.here(e.id), ends = [], more = [];
          if (lines) {
            const pick = choose('Version of ' + e.name, wish[e.id] || (lines.find((l) => l[0] === info.settings.getLine) || lines[0])[0], lines, (v) => { wish[e.id] = v; }), b = button(e.ready ? 'Get this version' : 'Get', () => window.smia.installs.go({ action: 'get', id: e.id, line: pick.value }), e.ready ? '' : 'main'); b.setAttribute('aria-label', (e.ready ? 'Get this version of ' : 'Get ') + e.name); b.disabled = window.smia.installs.busy(e.id);
            if (!e.ready) { if (lines.length > 1) ends.push(pick); ends.push(b); }
            else if (lines.length > 1 || mine) { const d = el('details'), w = el('div', 'btns'); d.append(el('summary', null, mine ? 'Installed by Smia' : 'Another version')); if (lines.length > 1) w.append(pick); w.append(b); if (mine) { b.textContent = 'Update'; w.append(twice('Remove', () => window.smia.installs.go({ action: 'remove', id: e.id }))); d.append(el('p', 'muted', 'Version ' + mine.version + (mine.from ? ' from ' + mine.from : '') + ' · checksum right · virus check: ' + mine.virus)); } d.append(w); if (lines.length > 1 || mine) more.push(d); }
          } else if (!e.ready) ends.push(link('Open the maker\'s page', e.link));
          if (e.ghidra) more.push(...ghidra(e.ghidra));
          const r = rowOf(e.name, [e.use, !lines && !e.ready && e.id === 'unreal' ? 'Needs your own sign-in at Epic Games, so Smia cannot fetch it for you.' : lines && !e.ready && e.id === 'unity' ? 'Gets Unity Hub, where you sign in and choose the editor.' : null, window.smia.installs.show(e.id), ...more, ...(e.id === 'ghidra' ? [] : [own])], el('span', e.ready ? 'tag good' : 'tag', e.ready ? 'Ready' + (e.version ? ' · ' + e.version : '') : 'Not here'), ...ends); out.push(r);
        }
      }
      out.push(el('div', 'btns')); out.at(-1).append(button('Look again', async () => { engines = null; paint(); engines = await post('/api/engines', {}).catch(() => []); paint(); }));
      out.push(option('Tell agents what is here', 'One line in their context, so they build with what you have.', sw('hints', info.settings.engineHints, (v) => save({ engineHints: v }))));
      return out;
    },
    chat() {
      const s = info.settings, levels = [['', 'As the program is set'], ['low', 'Quick'], ['medium', 'Medium'], ['high', 'Careful']];
      return [el('p', 'muted', 'For new chats. Claude and Codex are the programs you are signed in to, so chats count towards your plan there. Grok, Gemini and your own server are connected under Connections, where you also choose their model. The local AI is free and stays on this computer.'),
        option('Who answers', '', (() => { const w = window.smia.ais.fill(el('select'), s.chatEngine); w.setAttribute('aria-label', 'Who answers'); w.addEventListener('change', () => { if (!window.smia.ais.more(w)) save({ chatEngine: w.value }); }); return w; })()),
        option('What it may do', '"Look and plan" reads the project and uses the board. "Work" may also change the project\'s files.', choose('What it may do', s.chatMode, [['look', 'Look and plan'], ['work', 'Work: change files']], (v) => save({ chatMode: v }))),
        option('How carefully it thinks', '', choose('How carefully', s.chatEffort, levels, (v) => save({ chatEffort: v }))),
        option('Claude model', 'For example opus, sonnet or haiku.', typed('Claude model', s.claudeModel, 'As Claude Code is set', (v) => save({ claudeModel: v }))),
        option('Codex model', '', typed('Codex model', s.codexModel, 'As Codex is set', (v) => save({ codexModel: v })))];
    },
    agents() {
      const s = info.settings, meta = window.smia.meta(), at = { key: window.smia.key(), list: window.smia.listOf(window.smia.key()) }, set = async (c) => { await window.smia.change(c, at); note = window.smia.problem(); paint(); };
      return [el('h2', null, 'This project: ' + window.smia.project()),
        option('Work non-stop', 'Background workers do every task until all are done. The screen may lock.', sw('non-stop', meta.nonStop === true, (on) => set({ nonStop: on, nonStopAt: new Date().toISOString(), ...(on ? { dispatchPaused: false } : {}) }))),
        option('Pause', 'Agents finish the task they are on and start no new one.', sw('pause', meta.dispatchPaused === true, (on) => set({ dispatchPaused: on }))),
        option('Agents at the same time', '', number('Agents at the same time', Number.isInteger(meta.dispatchLimit) ? meta.dispatchLimit : 4, 1, 8, (v) => set({ dispatchLimit: v }))),
        el('h2', null, 'Every project'),
        option('Tries before you are asked', 'After this many tries without a right answer, agents stop and ask you.', number('Tries', s.tries, 1, 10, (v) => save({ tries: v }))),
        option('Minutes for one task', 'More time rarely helps; a smaller task does.', number('Minutes', s.minutes, 5, 120, (v) => save({ minutes: v }))),
        option('Check background work', 'A second, fresh agent checks each result before it counts.', sw('review', s.review, (v) => save({ review: v }))),
        option('Model of background workers', 'A Codex model.', typed('Worker model', s.workerModel, 'As Codex is set', (v) => save({ workerModel: v })))];
    },
    tools() {
      const s = info.settings, go = el('div', 'btns'), open = (v) => { dialog.close(); window.smia.go(v); }; go.append(button('Open Plugins', () => open('plugins'), 'main'), button('Open MCP servers', () => open('mcp'), 'main'));
      return [el('p', 'muted', 'Find, add and turn them off on their own pages in the left bar. Here is only what counts for all of them.'), go,
        option('Use checked servers without asking', 'Reviewed and built by Docker, fixed to one version, without passwords, shut in a container. Off: you are asked about each.', sw('auto', s.autoTools, (v) => save({ autoTools: v }))),
        option('Servers you add yourself go to', 'Chosen beforehand under MCP servers, Add yourself.', seg('Servers you add yourself go to', recall('smia-mcp-where') === 'codex' ? 'codex' : 'claude', [['claude', 'Claude Code'], ['codex', 'Codex']], (v) => { remember('smia-mcp-where', v); paint(); })),
        option('Show links to other lists', 'mcpservers.org, mcp.so and Toolradar, beside the search. They open in your browser with your words.', sw('sites', recall('smia-sites') !== '0', (on) => { remember('smia-sites', on ? '1' : '0'); paint(); }))];
    },
    safety() {
      const s = info.settings, fixed = (t, l) => option(t, l, el('span', 'tag good', 'Always on'));
      return [option('Agents may send to GitHub', 'Off: agents save versions on this computer, and you press Push yourself. On: they may also push branches and open pull requests.', sw('agentsPush', s.agentsPush, (v) => save({ agentsPush: v }))),
        fixed('Ask about every other tool', 'Anything the checks cannot settle waits for your yes.'), fixed('Background agents and the internet', 'They use a tool that reaches the internet only after your yes.'),
        fixed('Your files or the internet', 'A checked tool never gets both without asking.'), fixed('Nothing is published by itself', 'Background work stays on this computer, on its own branch.'), fixed('Only this computer', 'Smia\'s server answers this computer alone.')];
    },
    about() {
      const out = [rowOf('Smia' + (info.smia ? ' ' + info.smia : ''), ['The window around your agents\' work.']), rowOf((info.version ? 'ToDoBoard ' + info.version : 'Boards'), ['Node ' + info.node + ' · port ' + info.port]), rowOf('Your settings and context', [info.folder]), rowOf('ToDoBoard\'s own folder', [info.board]), el('h2', null, 'Where your boards are')];
      for (const b of info.boards) out.push(rowOf(b.label, [b.file], twice('Take off the list', async () => { note = ''; try { await post('/api/projects', { action: 'forget', key: b.key }); info = await get('/api/settings'); await window.smia.reload(); note = b.label + ' is off the list. Its files are untouched.'; } catch (e) { note = e.message; } paint(); }))); return out;
    },
  };
  function paint() {
    if (window.smia.lent) return; const at = pane.scrollTop, body = el('div', 'settings-body'), was = document.activeElement, label = pane.contains(was) ? was.getAttribute('aria-label') || was.textContent : '', caret = was?.selectionStart;
    // Words typed but not saved yet, and lists chosen for "Add one", outlive a new drawing.
    const kept = new Map([...pane.querySelectorAll('input, select[data-keep]')].filter((x) => !x.dataset.own && (x.dataset.keep || x.value !== x.defaultValue)).map((x) => [x.getAttribute('aria-label'), x.value])), opened = new Set([...pane.querySelectorAll('details[open]')].map((d) => d.dataset.tool || d.querySelector('input')?.getAttribute('aria-label')));
    body.append(el('h1', null, SECTIONS.find((s) => s[0] === now)[1])); if (note) { const n = el('p', note === 'Saving…' ? 'muted' : 'err', note); n.setAttribute('role', 'status'); body.append(n); }
    if (info || now === 'general') body.append(...PAINT[now]()); else body.append(el('p', 'muted', 'Loading…'));
    const same = pane.firstChild?.dataset?.section === now; body.dataset.section = now; pane.replaceChildren(body); if (!same) return;
    for (const x of pane.querySelectorAll('input, select[data-keep]')) { const v = kept.get(x.getAttribute('aria-label')); if (v !== undefined) x.value = v; }
    for (const d of pane.querySelectorAll('details')) if (opened.has(d.dataset.tool || d.querySelector('input')?.getAttribute('aria-label'))) d.open = true;
    pane.scrollTop = at; if (label) { const x = [...pane.querySelectorAll('[aria-label], button')].find((y) => (y.getAttribute('aria-label') || y.textContent) === label); x?.focus(); if (x?.type === 'text' && Number.isInteger(caret)) x.setSelectionRange(caret, caret); }
  }
  // An installation moves on: only its own line is drawn again; when one is over, look what is here now.
  window.smia.installs.watch(async (over) => { if (now !== 'engines' || !dialog.open) { if (over) engines = null; return; } if (over) { engines = await post('/api/engines', {}).catch(() => engines); } paint(); });
  /// Another project is open now, or its state has come: what this window shows about the project is drawn again.
  const moved = () => { if (!dialog.open) return; if (window.smia.lent) window.smia.refresh(window.smia.lent); else if (now === 'agents') paint(); };
  window.smia.settings = { open, moved };
})();
