// Smia: one window around ToDoBoard. The same page runs in the browser and in the desktop app; the
// board in the middle is ToDoBoard's own page, so both always show the same thing.
(function () {
  const $ = (id) => document.getElementById(id), VIEWS = ['board', 'agents', 'context', 'memory', 'workslate', 'helpers', 'plugins', 'mcp', 'ai', 'coordinator', 'work', 'code', 'git', 'models', 'games'];
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  let problem = '', key = null, view = 'board', boards = [], docs = null, seen = null, saving = false;
  const remember = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
  const recall = (k) => { try { return localStorage.getItem(k); } catch { return null; } };

  // ---- Work that repeats runs only while it is wanted: never while Smia is hidden (minimised, in the tray, another tab)
  // and never while its page is closed. Its timer stops; showing Smia again or opening the page wakes it at once.
  const jobs = new Set();
  function every(ms, fn, when = () => true) {
    // A turn that still waits for its answer is not asked again: slow answers never pile up.
    const job = { t: 0, busy: false, run() {
      job.t = 0; if (document.hidden || !when()) return;
      if (!job.busy) try { const p = fn(); if (p?.then) { const over = () => { job.busy = false; }; job.busy = true; p.then(over, over); } } catch { /* the next turn tries again */ }
      job.t = setTimeout(job.run, ms);
    } };
    jobs.add(job); job.t = setTimeout(job.run, ms); return job;
  }
  function wake() { if (!document.hidden) for (const j of jobs) if (!j.t) j.run(); }
  document.addEventListener('visibilitychange', wake);

  // ---- Talking to the board server
  // Nothing waits for ever: a request that gets no answer in time ends, and says so.
  async function ask(path, options, ms) {
    try { return await fetch(path, ms && typeof AbortSignal === 'function' && AbortSignal.timeout ? { ...options, signal: AbortSignal.timeout(ms) } : options); }
    catch (e) { throw e.name === 'TimeoutError' ? new Error('The board server did not answer in time. Look whether it was done before you try again.') : e; }
  }
  async function get(path, ms = 60000) { const r = await ask(path, { cache: 'no-store' }, ms); if (r.status === 204) return null; if (!r.ok) throw new Error('The board server answered ' + r.status); return r.json(); }
  const lists = new Map();
  // A name can be given to another project while this page is open. `held` is the project's identity from when the
  // owner began the text that is being saved: the server refuses it when the name now belongs to another project.
  async function post(path, body, held, ms) {
    const list = held || lists.get(path.split('/')[2]);
    const r = await ask(path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-todo': '1', ...(list ? { 'x-todo-list': list } : {}) }, body: JSON.stringify(body) }, ms), out = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(out.error || (r.status === 409 ? 'It was changed meanwhile; look again.' : 'Could not save.')), { answered: true, status: r.status, ...(typeof out.moved === 'string' ? { moved: out.moved } : {}) }); // answered: the server said no; without it nobody knows whether it was done
    return out;
  }

  // ---- Desktop window (the Rust app gives the page `ipc`; a browser has its own frame)
  if (window.ipc) {
    $('win').hidden = false;
    const send = (m) => window.ipc.postMessage(m);
    document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => send(b.dataset.win)));
    $('title').addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('button')) send(e.detail === 2 ? 'maximize' : 'drag'); });
    for (const side of ['n', 's', 'e', 'w', 'se']) { const d = el('div', 'edge ' + side); d.addEventListener('mousedown', (e) => { if (e.button === 0) send('resize-' + side); }); document.body.appendChild(d); }
  }

  // ---- Appearance: the same setting the board uses, so both change together
  // "System" follows the desktop's own theme (KDE Plasma colours and font) when Smia can read it, else the light or dark setting.
  let desktopLook = null;
  const root = document.documentElement, painted = new Set();
  function theme(mode) {
    for (const k of painted) root.style.removeProperty(k); painted.clear(); root.style.removeProperty('font-family');
    const own = (mode === 'system' || !mode) && desktopLook?.desktop && desktopLook.colours;
    if (own) {
      for (const [k, v] of Object.entries(desktopLook.colours)) if (/^--[a-z-]+$/.test(k) && /^#[0-9a-f]{6}$/i.test(v)) { root.style.setProperty(k, v); painted.add(k); }
      root.style.colorScheme = desktopLook.dark ? 'dark' : 'light'; root.dataset.theme = desktopLook.dark ? 'dark' : 'light';
      if (desktopLook.font) root.style.fontFamily = `"${desktopLook.font}", system-ui, sans-serif`;
    } else root.style.removeProperty('color-scheme');
    if (own) { /* set above */ } else if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode; else delete document.documentElement.dataset.theme;
    document.querySelectorAll('button[data-theme]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === (mode || 'system'))));
    // Open drop-down lists are drawn by the desktop window, not the page: tell it which colours the page has.
    if (window.ipc) window.ipc.postMessage(getComputedStyle(document.documentElement).colorScheme.includes('dark') ? 'theme-dark' : 'theme-light');
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => theme(recall('todoboard-theme') || 'system'));
  theme(recall('todoboard-theme') || 'system');
  let lookSign = '';
  async function readLook() {
    try { const r = await fetch('/api/look'); if (!r.ok) return; const next = await r.json(), sign = JSON.stringify(next); if (sign === lookSign) return; lookSign = sign; desktopLook = next.desktop ? next : null; theme(recall('todoboard-theme') || 'system'); } catch { /* the server is restarting */ }
  }
  readLook(); addEventListener('focus', readLook); every(15000, readLook); // wake() looks again when Smia is shown
  document.querySelectorAll('button[data-theme]').forEach((b) => b.addEventListener('click', () => { remember('todoboard-theme', b.dataset.theme); theme(b.dataset.theme); }));
  addEventListener('storage', (e) => { if (e.key === 'todoboard-theme') theme(e.newValue || 'system'); });

  const button = (label, fn, cls) => { const b = el('button', cls, label); b.type = 'button'; b.addEventListener('click', () => fn(b)); return b; };
  // A switch says On or Off; its name is the heading beside it, for a screen reader and to find it again after a new drawing.
  const named = (title, ...controls) => { for (const c of controls) if (c?.getAttribute?.('role') === 'switch' && !c.getAttribute('aria-label')) c.setAttribute('aria-label', title); return controls; };
  const toggle = (label, on, fn) => { const b = button(label, () => fn(!on), 'switch'); b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on)); b.append(el('i')); return b; };
  // Asks for a second press. What the button says and what it does change together, whatever the computer's clock does.
  const armed = new Set(); document.addEventListener('visibilitychange', () => { if (document.hidden) for (const off of [...armed]) off(); });
  const twice = (label, fn) => {
    let timer = 0;
    const off = () => { clearTimeout(timer); timer = 0; armed.delete(off); b.textContent = label; };
    const b = button(label, () => { if (timer) { off(); fn(); return; } timer = setTimeout(off, 4000); armed.add(off); b.textContent = 'Press again to ' + label.toLowerCase(); });
    return b;
  };
  const clock = (t) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  // The separate assistant window shares the same controls and requests.
  if (document.body.classList.contains('helpertab')) {
    window.smia = { every, wake, $, el, button, toggle, named, twice, get, post, clock, remember, recall };
    return;
  }

  // ---- Which project and which part
  function go(k, v) {
    setTimeout(wake, 0); // the page that opens may have work to wake
    if (k !== key) { key = k; docs = null; seen = null; remember('smia-project', k); $('board').src = '/' + encodeURIComponent(k); paint(); pull(); window.smia.settings?.moved(); }
    if (view === 'games') window.smia.games?.close();
    view = VIEWS.includes(v) ? v : 'board'; remember('smia-view', view);
    if (!(view === 'helpers' && location.hash.startsWith('#' + key + '/helpers/')) && location.hash !== '#' + key + '/' + view) history.replaceState(null, '', '#' + key + '/' + view);
    VIEWS.forEach((x) => { $('view-' + x).hidden = x !== view; });
    document.querySelectorAll('[data-view]').forEach((b) => { if (b.dataset.view === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
    if (view === 'ai') loadAi();
    if (['plugins', 'mcp', 'context', 'memory', 'coordinator', 'workslate', 'helpers', 'work', 'code', 'git', 'models', 'games'].includes(view)) window.smia[view]?.load(); // files may have been changed in an editor
    paintProjects(); window.smia.shell?.project(); if (!$('chat').hidden) window.smia.chat?.show(key);
  }
  document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => page(b.dataset.view)));
  function page(v) { if (v === 'helpers') history.replaceState(null, '', '#' + key + '/helpers'); if (document.body.classList.contains('chat-wide')) document.querySelector('.chat .icon[aria-pressed]')?.click(); go(key, v); } // a wide chat makes room for the page that was chosen
  addEventListener('hashchange', () => { const [k, v] = location.hash.slice(1).split('/'); if (boards.some((b) => b.key === k)) go(k, v); });
  $('toggle-right').addEventListener('click', () => { const c = document.body.classList; c.toggle(innerWidth <= 1080 ? 'show-right' : 'no-right'); remember('smia-right', c.contains('no-right') ? '0' : '1'); });
  // The left panel holds one thing at a time: the projects or the chat.
  let side = '', lastSide = 'projects';
  const small = () => innerWidth <= 820; // there it lies over the page, so it closes after a choice
  function showSide(what, focus) {
    setTimeout(wake, 0);
    side = what; if (what) lastSide = what; $('left').hidden = what !== 'projects'; $('chat').hidden = what !== 'chat';
    for (const x of ['projects', 'chat']) $('toggle-' + x).setAttribute('aria-pressed', String(what === x)); $('toggle-left').setAttribute('aria-expanded', String(Boolean(what)));
    remember('smia-side', what || 'none'); remember('smia-last-side', lastSide);
    if (what === 'chat' && key) window.smia.chat.show(key);
    if (focus && what) (what === 'chat' ? $('chat').querySelector('textarea') : $('project-filter')).focus();
  }
  for (const x of ['projects', 'chat']) $('toggle-' + x).addEventListener('click', () => showSide(side === x ? '' : x, true));
  $('toggle-left').addEventListener('click', () => showSide(side ? '' : lastSide, true));
  $('project-name').addEventListener('click', () => showSide('projects', true));
  $('project-filter').addEventListener('input', paintProjects);

  function paintProjects() {
    const q = $('project-filter').value.trim().toLowerCase(), box = $('projects'), focus = document.activeElement?.dataset?.key; box.replaceChildren();
    $('project-count').textContent = boards.length;
    for (const b of boards.filter((x) => (x.label + x.key).toLowerCase().includes(q))) {
      const n = el('button', 'item'), all = b.open + b.done; n.type = 'button'; n.dataset.key = b.key; n.setAttribute('aria-current', String(b.key === key));
      n.append(el('b', null, b.label.replace(/ To-Do$/, '')), el('small', null, b.broken ? 'The list cannot be read' : b.open + ' open · ' + b.done + ' done' + (b.working ? ' · ' + b.working + ' under way' : '') + (b.paused ? ' · paused' : b.nonStop ? ' · non-stop' : '')));
      const t = el('span', 'track'), i = el('i'); i.style.width = (all ? 100 * b.done / all : 0) + '%'; t.append(i); n.append(t);
      n.addEventListener('click', () => { if (small()) showSide(''); go(b.key, view); }); box.append(n); if (focus === b.key) n.focus();
    }
    if (!boards.length) { const n = el('div', 'empty'); n.append(el('p', 'muted', 'No projects yet.'), button('Start your first project', () => window.smia.start(), 'main')); box.append(n); }
    const now = boards.find((b) => b.key === key); $('project-name').textContent = now ? now.label.replace(/ To-Do$/, '') : 'No project'; document.title = (now ? now.label.replace(/ To-Do$/, '') + ' · ' : '') + 'Smia';
  }

  // ---- The project's live state
  const rows = () => Object.entries(docs || {}).filter(([p]) => p.startsWith('tasks/')).flatMap(([p, d]) => {
    const base = { ...d, id: p.slice(6) }, systems = d.systems && typeof d.systems === 'object' ? Object.entries(d.systems) : [];
    return systems.length ? systems.map(([system, own]) => ({ ...base, claim: null, ...own, system })) : [base];
  });
  const closed = (r) => r.status === 'done' || r.status === 'dropped', no = (r) => r.label || String(r.no ?? '').padStart(3, '0');
  const live = (r) => r.claim?.by && Date.parse(r.claim.until) > Date.now();
  function paint() {
    if (view === 'mcp') window.smia.mcp?.tick();
    const meta = docs?.['meta/summary'] || {}, all = rows();
    $('nonstop').disabled = $('pause').disabled = !docs || saving;
    $('nonstop').setAttribute('aria-checked', String(meta.nonStop === true)); $('pause').setAttribute('aria-pressed', String(meta.dispatchPaused === true)); $('pause').textContent = meta.dispatchPaused ? 'Paused · resume' : 'Pause';
    // For you: questions first, then tools to decide on, then what else waits.
    const cards = new Map();
    for (const r of all) if (!closed(r)) {
      if (r.decision?.question && !r.decision.answer) cards.set(r.id, [0, no(r) + ' ' + r.title, r.decision.question]);
      else if (!cards.has(r.id) && (r.owner === 'owner' || r.owner === 'you')) cards.set(r.id, [2, no(r) + ' ' + r.title, 'Yours to do']);
      else if (!cards.has(r.id) && r.status === 'waiting') cards.set(r.id, [2, no(r) + ' ' + r.title, String((r.log || []).at(-1)?.text || 'Waiting').slice(0, 200)]);
    }
    for (const [name, t] of Object.entries(meta.tools || {})) if (t && (t.status === 'asked' || (t.status === 'allowed' && t.unattended === 'asked'))) cards.set('tool ' + name, [1, 'Tool: ' + (t.title || name), 'May the agents use it?']);
    const news = window.smia.helpers?.news() || []; $('helper-news').hidden = !news.length; for (const [name, text, id] of news) cards.set('assistant ' + id, [1, 'Assistant · ' + name, text, id]);
    const list = [...cards].map(([id, c]) => [...c, id]).sort((a, b) => a[0] - b[0]), box = $('you'); $('you-count').textContent = list.length; box.replaceChildren();
    if (problem) box.append(el('p', 'err', problem));
    if (!list.length) box.append(el('p', 'muted', docs ? 'Nothing waits for you.' : 'Loading…'));
    for (const [, head, text, id] of list) { const c = el('button', 'card'); c.type = 'button'; c.append(el('b', null, head), el('p', null, text)); c.addEventListener('click', () => head.startsWith('Tool: ') ? (go(key, 'mcp'), window.smia.mcp.open('project')) : head.startsWith('Assistant · ') ? (go(key, 'helpers'), window.smia.helpers.show(id)) : task(id)); box.append(c); }
    window.smia.shell?.tick();
    // Agents
    window.smia.office?.update(all); // the agent office above the cards
    const busy = all.filter(live), agents = $('agents'); agents.className = 'cards'; agents.replaceChildren();
    $('agents-line').textContent = busy.length ? busy.length + (busy.length === 1 ? ' agent has a task.' : ' agents have a task.') : 'No agent is working right now.';
    for (const r of busy) { const c = el('div', 'card'), b = el('b'); b.append(el('span', 'live'), document.createTextNode(r.claim.by)); c.append(b, el('p', null, no(r) + ' ' + r.title + (r.system ? ' (' + r.system + ')' : '')), el('p', 'muted', 'Since ' + clock(r.claim.at)));
      // The board only knows what an agent tells it, so it says when that was.
      const said = (r.log || []).filter((l) => l.by === r.claim.by && l.at >= r.claim.at).at(-1), quiet = Math.round((Date.now() - Date.parse(said?.at || r.claim.at)) / 60000), b2 = el('div', 'btns'), open = el('button', null, 'Open the task'); if (said && !said.start) c.append(el('p', 'muted', String(said.text).slice(0, 180))); c.append(el('small', quiet > 20 ? 'err' : null, quiet > 20 ? 'No word from it for ' + quiet + ' minutes. It may be stuck, or gone.' : quiet < 1 ? 'Heard from it just now' : 'Heard from it ' + quiet + ' min ago')); open.type = 'button'; open.addEventListener('click', () => task(r.id)); b2.append(open); c.append(b2); agents.append(c); }
    const work = $('work'); work.replaceChildren(); const lines = new Map();
    for (const r of all) for (const l of Array.isArray(r.log) ? r.log : []) if (l?.at) lines.set(r.id + l.at + l.text, [l.at, no(r), l]);
    for (const [at, n, l] of [...lines.values()].sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 40)) { const d = el('div', 'line'), t = el('span'); t.append(el('b', null, n + ' ' + l.by + ' '), document.createTextNode(l.text)); d.append(el('small', null, clock(at)), t); work.append(d); }
    if (!lines.size) work.append(el('p', 'muted', 'No work logged yet.'));
  }
  function task(id) { page('board'); try { $('board').contentWindow.location.hash = 'task-' + encodeURIComponent(id); } catch { /* the board shows anyway */ } }
  let asking = 0, applied = 0; // answers can come in another order than they were asked for: an older one never wins
  async function pull() {
    const k = key, mine = ++asking; if (!k) return;
    if (docs) paint(); // claims run out by the clock, not by a change
    try { const s = await get('/api/' + encodeURIComponent(k) + '/state' + (seen ? '?since=' + encodeURIComponent(seen) : ''), 15000); if (k !== key || mine < applied) return; applied = mine; if (s) { const first = !docs; docs = s.docs; seen = s.version; paint(); if (first) window.smia.settings?.moved(); } $('offline').hidden = true; } catch { if (k === key && mine >= applied) $('offline').hidden = false; }
  }
  // `at` is the project the pressed control was drawn for: a control left open never changes another one.
  async function change(data, at = { key, list: lists.get(key) }) {
    if (!docs || saving) return; problem = '';
    if (at.key !== key || at.list !== lists.get(key)) { problem = 'Another project is open now, so nothing was changed. Look again.'; paint(); return; }
    saving = true; paint();
    try { await post('/api/' + encodeURIComponent(at.key) + '/write', { op: docs['meta/summary'] ? 'update' : 'set', path: 'meta/summary', data }, at.list, 20000); } catch (e) { problem = e.message; }
    saving = false; seen = null; await pull(); paint(); overview();
  }
  $('nonstop').addEventListener('click', () => { const on = !docs['meta/summary']?.nonStop; change({ nonStop: on, nonStopAt: new Date().toISOString(), ...(on ? { dispatchPaused: false } : {}) }); });
  $('pause').addEventListener('click', () => change({ dispatchPaused: !docs['meta/summary']?.dispatchPaused }));

  // ---- Small building blocks for the two pages below
  const rowOf = (title, lines, ...ends) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, title)); for (const l of lines) if (l) d.append(typeof l === 'string' ? el('p', 'muted', l) : l); r.append(d, ...named(title, ...ends.filter(Boolean))); return r; };
  const source = (url) => { if (!/^https:\/\/(github|gitlab)\.com\//.test(url || '')) return null; const a = el('a', null, 'Look at its source'); a.href = url; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };

  // ---- Installing with one click: what is under way, for the Engines, Plugins and MCP pages
  const installs = (() => {
    let data = { jobs: {}, here: {}, lines: {} }, timer = 0; const on = [], live = (id) => ['waiting', 'working', 'ask'].includes(data.jobs[id]?.state);
    const lineOf = (id) => { const j = data.jobs[id]; if (!j) return null; const d = el('div', 'getting'); d.dataset.job = id; d.setAttribute('role', 'status'); fill(d, id, j); return d; };
    function fill(d, id, j) {
      const sign = JSON.stringify([j.state, j.step, j.note]), bar = d.querySelector('progress'); if (d.dataset.sign === sign && bar) { if (j.part !== null) bar.value = j.part; return; } d.dataset.sign = sign; d.replaceChildren();
      if (j.state === 'working' || j.state === 'waiting') { const p = el('progress'); if (j.part !== null) p.value = j.part; p.setAttribute('aria-label', j.step); d.append(el('p', 'muted', j.step), p, button('Stop', () => go({ action: 'stop', id }))); }
      else if (j.state === 'ask') { const b = el('div', 'btns'); b.append(button('Install anyway', () => go({ action: 'yes', id })), button('No, stop', () => go({ action: 'stop', id }), 'main')); d.append(el('p', null, j.step), b); }
      else d.append(el('p', j.state === 'done' ? 'good' : 'err', j.note || j.step), button('OK', () => go({ action: 'clear', id })));
    }
    function take(next) {
      const was = data, over = Object.keys(was.jobs).some((id) => live(id) && !['waiting', 'working', 'ask'].includes(next.jobs[id]?.state)) || JSON.stringify(Object.keys(was.here)) !== JSON.stringify(Object.keys(next.here)), shape = JSON.stringify(Object.keys(was.jobs)) !== JSON.stringify(Object.keys(next.jobs)); data = next;
      if (over || shape) for (const fn of on) fn(over); else for (const d of document.querySelectorAll('.getting')) if (data.jobs[d.dataset.job]) fill(d, d.dataset.job, data.jobs[d.dataset.job]);
      clearTimeout(timer); if (Object.keys(data.jobs).some(live)) timer = setTimeout(load, 700);
    }
    async function load() { try { take(await get('/api/install')); } catch { clearTimeout(timer); if (Object.keys(data.jobs).some(live)) timer = setTimeout(load, 3000); } }
    async function go(body) { try { take(await post('/api/install', body)); } catch (e) { data.jobs[body.id] = { name: '', state: 'failed', step: '', part: null, note: e.message }; for (const fn of on) fn(false); } }
    return { load, go, show: lineOf, busy: live, job: (id) => data.jobs[id], lines: (id) => data.lines[id], here: (id) => data.here[id], watch: (fn) => on.push(fn) };
  })();
  // ---- The coordinator's AI
  let ai = null, aiNote = '', aiBusy = '';
  const size = (b) => (b / 1e9).toFixed(1) + ' GB', nice = (f) => ai.suggested.find((m) => m.file === f)?.name || f.replace(/\.gguf$/, '').replace(/[_-]+/g, ' ');
  async function loadAi() { try { ai = await get('/api/ai'); } catch (e) { aiNote = e.message; } if (showing('ai')) paintAi(); }
  async function setAi(body, busy) { aiBusy = busy || 'Saving…'; aiNote = ''; paintAi(); try { ai = await post('/api/ai', body); } catch (e) { aiNote = e.message; try { ai = await get('/api/ai'); } catch { /* the note says it */ } } aiBusy = ''; paintAi(); }
  function paintAi() {
    const box = $('view-ai'), held = {}; for (const i of box.querySelectorAll('input[type="text"]')) held[i.id] = i.value; const focus = document.activeElement?.id;
    const page = el('div', 'narrow'); box.replaceChildren(page);
    page.append(el('h1', null, 'Coordinator AI'), el('p', 'muted', 'A small AI on this computer that helps the board: it fills in thin tasks, picks an agent and an order, and checks whether work is really proven. It only suggests. Nothing it reads leaves this computer.'));
    if (!ai) { page.append(el('p', aiNote ? 'err' : 'muted', aiNote || 'Loading…')); return; }
    const s = ai.settings, on = ai.boards.filter((b) => b.on), up = on.filter((b) => b.running), bad = on.find((b) => b.error), who = s.source === 'address' ? s.name || s.url : nice(s.model || '');
    page.append(el('p', 'big', s.source === 'off' ? 'Turned off' : !on.length ? 'Not used yet: switch it on for a project below' : up.length ? (bad ? 'Running, with a problem' : 'Ready') + ': ' + who : 'Not running'));
    if (bad && s.source !== 'off') page.append(el('p', 'err', bad.error));
    if (aiBusy || aiNote) { const n = el('p', aiNote ? 'err' : 'muted', aiNote || aiBusy); n.setAttribute('role', 'status'); page.append(n); }
    const pick = (value, title, line) => { const r = el('label', 'row' + (s.source === value ? ' on' : '')), i = el('input'), d = el('div'); i.type = 'radio'; i.name = 'source'; i.id = 'source-' + value; i.checked = s.source === value; i.disabled = Boolean(aiBusy); i.addEventListener('change', () => setAi({ action: 'set', source: value })); d.append(el('b', null, title), el('p', 'muted', line)); r.append(i, d); return r; };
    page.append(el('h2', null, 'Which AI'), pick('model', 'A model on this computer', 'Smia starts it when there is something to think about, and frees the memory afterwards.'), pick('address', 'Another AI program on this computer', 'For example Ollama or LM Studio, which you start yourself.'), pick('off', 'None', 'The board works without it.'));
    if (s.source === 'model') {
      page.append(el('h2', null, 'Models'));
      if (!ai.program) page.append(el('p', 'err', 'The program that runs models, llama-server from llama.cpp, was not found on this computer.'));
      const download = (link) => setAi({ action: 'download', link }, 'Asking Hugging Face…');
      const getting = Boolean(ai.download && !ai.download.error);
      function installed(m) {
        const t = ai.results[m.file], used = m.file === s.model;
        const info = size(m.bytes) + (m.size ? ' · ' + m.size : '') + ' · On this computer' + (t ? ' · ' + t.right + ' of ' + t.of + ' right in ' + t.seconds + ' s' : ' · not tried yet');
        const r = rowOf(nice(m.file), [info, m.line], used ? el('span', 'tag good', 'In use') : button('Use', () => setAi({ action: 'set', model: m.file })), used ? null : twice('Delete', () => setAi({ action: 'remove', model: m.file })));
        if (used) r.classList.add('on');
        page.append(r);
      }
      page.append(el('h3', null, 'Suggested'), el('p', 'muted', 'Tiny models are enough for simple jobs like meal planning and shopping because Smia does the sums, while the coordinator works best with a small or medium model.'));
      for (const m of ai.suggested) {
        if (m.here) installed(m);
        else {
          const get = button('Get it', () => download(m.link));
          get.disabled = getting;
          page.append(rowOf(m.name, [size(m.bytes) + ' · ' + m.size, m.line], get));
        }
      }
      if (ai.download) { const d = ai.download, p = el('progress'); p.max = d.bytes; p.value = d.done; page.append(rowOf('Getting ' + nice(d.file), [d.error || size(d.done) + ' of ' + size(d.bytes), d.error ? null : p], button(d.error ? 'Close' : 'Cancel', () => setAi({ action: 'cancel' })))); }
      page.append(el('h3', null, 'Other models'));
      for (const m of ai.models) if (!ai.suggested.some((x) => x.file === m.file)) installed(m);
      const f = el('form', 'field'), link = el('input'); link.type = 'text'; link.id = 'model-link'; link.placeholder = 'Hugging Face link'; link.setAttribute('aria-label', 'Address of a model on Hugging Face'); link.value = held['model-link'] || ''; const submit = el('button', null, 'Get model'); submit.disabled = getting; f.append(link, submit); f.addEventListener('submit', (e) => { e.preventDefault(); if (!getting && link.value.trim()) download(link.value.trim()); });
      const tip = el('p', 'muted', 'Paste the address of a .gguf file. Small ones of 1 to 4 GB fit this job. The download is compared with its checksum. You can also put files in ' + ai.folder); page.append(f, tip);
      if (ai.devices.length) { const l = el('label', 'row'), sel = el('select'); sel.append(new Option('Choose by itself', '')); for (const d of ai.devices) sel.append(new Option(d.name + ' (' + Math.round(d.megabytes / 1024) + ' GB)', d.id)); sel.value = s.device; sel.disabled = Boolean(aiBusy); sel.addEventListener('change', () => setAi({ action: 'set', device: sel.value })); const d = el('div'); d.append(el('b', null, 'Graphics card')); l.append(d, sel); page.append(l); }
    }
    if (s.source === 'address') {
      const f = el('form', 'field'), url = el('input'), name = el('input'); for (const [i, id, hint, v] of [[url, 'ai-url', 'Address, for example http://127.0.0.1:11434', s.url], [name, 'ai-name', 'Model name in that program', s.name]]) { i.type = 'text'; i.id = id; i.placeholder = hint; i.setAttribute('aria-label', hint); i.value = held[id] ?? v; }
      f.append(url, name, el('button', null, 'Save')); f.addEventListener('submit', (e) => { e.preventDefault(); setAi({ action: 'set', url: url.value, name: name.value.trim() }); }); page.append(f);
    }
    if (s.source !== 'off') {
      const t = ai.results[s.source === 'address' ? (s.url + ' ' + s.name).trim() : s.model], b = button('Try it', () => setAi({ action: 'check' }, 'Asking it seven questions with known answers…')); b.disabled = Boolean(aiBusy) || ai.checking;
      page.append(el('h2', null, 'Is it good enough?'), rowOf(t ? t.right + ' of ' + t.of + ' right in ' + t.seconds + ' seconds' : 'Not tried yet', ['Seven questions with known answers. Six or seven right is good; fewer means its suggestions often mislead.', t && 'Tried ' + clock(t.at)], b));
      page.append(el('h2', null, 'Projects it helps'));
      for (const p of ai.boards) page.append(rowOf(p.label.replace(/ To-Do$/, ''), [p.on ? p.error || (p.running ? (p.last ? 'Last worked ' + clock(p.last.at) : 'Watching the board') : 'Starting…') : ''], toggle(p.on ? 'On' : 'Off', p.on, (yes) => setAi({ action: 'set', board: p.key, on: yes }))));
      page.append(el('p', 'muted', 'Settings are kept in ' + ai.file));
    }
    for (const b of page.querySelectorAll('button')) if (aiBusy) b.disabled = true;
    if (focus && $(focus)) $(focus).focus();
  }
  // Fresh while it is looked at; never while somebody is typing or choosing.
  every(3000, () => { if (showing('ai') && !aiBusy && !document.activeElement?.matches('#view-ai input[type="text"], #view-ai select, #view-ai button')) return loadAi(); if (showing('ai') && ai?.download && !ai.download.error && !aiBusy) return loadAi(); }, () => showing('ai'));

  // ---- What the chat and the settings window build on
  const showing = (v) => view === v || window.smia.lent === v;
  let zoom = Number(recall('smia-size')) || 100;
  function scale(n) { if (n) { zoom = Math.min(200, Math.max(70, n)); remember('smia-size', String(zoom)); document.documentElement.style.setProperty('--size', zoom / 100); } return zoom; }
  scale(zoom);
  addEventListener('keydown', (e) => { if (!(e.ctrlKey || e.metaKey) || !['+', '=', '-', '0'].includes(e.key)) return; e.preventDefault(); scale(e.key === '0' ? 100 : zoom + (e.key === '-' ? -10 : 10)); });
  if (recall('smia-right') === '0') document.body.classList.add('no-right');
  window.smia = { every, wake, desktopLook: () => desktopLook, installs, listOf: (k) => lists.get(k), reload: () => overview(), $, el, button, toggle, named, twice, rowOf, get, post, clock, remember, recall, theme, scale, change, lent: '', view: () => view, meta: () => docs?.['meta/summary'] || {}, problem: () => problem, project: () => $('project-name').textContent, open: async (k) => { await overview(); go(k, 'board'); }, showSide: (what) => showSide(what), side: () => side, go: page, task, use: (k) => go(k, view), rows, live, no, key: () => key, boards: () => boards, showing, repaint: () => paint(), refresh: (v) => (['context', 'memory'].includes(v) ? window.smia[v].load() : loadAi()), source, saving: () => saving, again: async () => { seen = null; await pull(); } };

  // ---- Start
  async function overview() {
    try { boards = await get('/api/boards', 15000); $('offline').hidden = true; for (const b of boards) { if (b.key === key && lists.has(b.key) && lists.get(b.key) !== b.list) return location.reload(); lists.set(b.key, b.list); } } catch { $('offline').hidden = false; return; }
    if (key && !boards.some((b) => b.key === key)) { key = null; docs = null; $('board').removeAttribute('src'); window.smia.settings?.moved(); }
    if (!key && boards.length) { const [k, v] = location.hash.slice(1).split('/'), has = (x) => boards.some((b) => b.key === x), last = recall('smia-project'); go(has(k) ? k : has(last) ? last : boards[0].key, v || recall('smia-view') || 'board'); } else paintProjects();
  }
  const wantsNew = location.hash === '#new', settingsPage = /^#settings-(connect|engines|ai)$/.exec(location.hash);
  addEventListener('DOMContentLoaded', async () => { const last = recall('smia-side'); if (['projects', 'chat'].includes(recall('smia-last-side'))) lastSide = recall('smia-last-side'); showSide(small() || last === 'none' ? '' : last === 'chat' ? 'chat' : 'projects'); await overview(); if (wantsNew) window.smia.start(); else if (settingsPage) window.smia.settings.open(settingsPage[1]); else if ($('offline').hidden) window.smia.tour.begin(); });
  addEventListener('hashchange', () => { if (location.hash === '#new') window.smia.start(); }); every(10000, overview); every(2500, pull); // both pause while Smia is hidden; wake() brings them back at once
})();
