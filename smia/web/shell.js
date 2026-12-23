// Around the pages: which AI, Simple or Advanced, the project's card, Ctrl+K and help.
(function () {
  const { $, el, button, get, post, remember, recall } = window.smia;

  // ---- The AI for new chats: the same choice as in Settings
  const pick = $('ai-pick'); get('/api/settings').then((i) => { window.smia.ais.fill(pick, i.settings.chatEngine); }, () => {}); // the owner's choice stays shown, marked "not set up" when it cannot answer
  pick.addEventListener('change', async () => { if (window.smia.ais.more(pick)) return; try { const i = await post('/api/settings', { chatEngine: pick.value }); window.smia.chat.defaults(i.settings); window.smia.chat.use(pick.value); } catch { get('/api/settings').then((i) => { pick.value = i.settings.chatEngine; }, () => {}); } });

  // ---- Simple shows projects, chat, the board and context; nothing is turned off by it
  const HIDDEN = ['work', 'agents', 'memory', 'ai', 'coordinator'];
  function mode(v) { const simple = v === 'simple'; document.body.classList.toggle('simple', simple); for (const b of $('mode').children) b.setAttribute('aria-pressed', String(b.dataset.mode === (simple ? 'simple' : 'advanced'))); if (simple && window.smia.key() && HIDDEN.includes(window.smia.view())) window.smia.go('board'); drawn = ''; card(); }
  for (const b of $('mode').children) b.addEventListener('click', () => { remember('smia-mode', b.dataset.mode); mode(b.dataset.mode); });

  // ---- The project's card
  const box = $('project-card'); let info = null, of = null, drawn = '', naming = false, note = '', asked = 0;
  async function project() { const k = window.smia.key(), mine = ++asked; if (k !== of) { of = k; info = null; naming = false; note = ''; drawn = ''; } if (!k) { box.replaceChildren(); return; } try { const i = await get('/api/' + encodeURIComponent(k) + '/work'); if (mine === asked) { info = i; card(); } } catch { if (mine === asked) { info = null; note = 'The project\'s folder is not there now.'; card(); } } }
  const time = (m) => (m < 1 ? 'Less than a minute' : m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min');
  const act = async (body) => { note = ''; try { const r = await post('/api/' + encodeURIComponent(of) + '/work', body); drawn = ''; card(); return r; } catch (e) { note = e.message; card(); return null; } };
  function card() {
    const k = window.smia.key(); if (!k || naming) return; const meta = window.smia.meta(), rows = window.smia.rows(), waits = rows.some((r) => r.decision?.question && !r.decision.answer && r.status !== 'done' && r.status !== 'dropped'), i = info, name = window.smia.project(), sign = JSON.stringify([k, name, i, meta.dispatchPaused, waits, note, document.body.classList.contains('simple')]); if (sign === drawn) return; drawn = sign;
    const head = el('div', 'top-line'), left = i ? i.tasks - i.done : 0, state = !i ? '' : meta.dispatchPaused ? 'Paused' : i.working ? 'Working' : waits ? 'Waits for you' : !i.tasks ? 'Not started' : left ? 'Ready to go on' : 'Finished'; head.append(el('h2', null, name)); if (state) head.append(el('span', 'tag' + (i.working || state === 'Finished' ? ' good' : waits || meta.dispatchPaused ? ' ask' : ''), state)); const out = [head];
    if (i) {
      const d = el('dl'), fact = (t, v) => { if (v) d.append(el('dt', null, t), el('dd', null, v)); }; fact('Folder', i.folder); fact('Made with', i.made.join(', ')); fact('Branch', i.branch); fact('Agents worked', i.minutes ? time(i.minutes) : ''); out.push(d);
      const steps = [['Plan', i.tasks > 0, i.tasks ? i.tasks + (i.tasks === 1 ? ' task' : ' tasks') : 'No tasks yet'], ['Build', i.tasks > 0 && !left, i.tasks ? (left ? left + ' left' : 'Done') : ''], ['Check', i.tasks > 0 && !left && !i.unproven, i.done ? (i.unproven ? i.unproven + ' without proof' : 'All proven') : ''], ['Ready', i.tasks > 0 && !left && !i.unproven, '']], at = steps.findIndex((s) => !s[1]), ol = el('ol');
      steps.forEach(([t, did, line], n) => { const li = el('li', did ? 'did' : n === at ? 'now' : ''); if (n === at) li.setAttribute('aria-current', 'step'); li.append(el('span', 'dot', did ? '✓' : String(n + 1)), el('b', null, t), el('span', null, line)); ol.append(li); }); out.push(ol);
    }
    if (note) out.push(el('p', 'err', note));
    const a = el('div', 'acts'); a.append(button('Add files or pictures', () => { window.smia.showSide('chat'); window.smia.chat.attach(); }), button('Open folder', () => act({ action: 'folder' })), button('Rename', rename)); if (!document.body.classList.contains('simple')) a.append(button('Show files and changes', () => window.smia.go('work'))); out.push(a); box.replaceChildren(...out);
  }
  function rename() {
    naming = true; const f = el('form'), i = el('input'); i.type = 'text'; i.maxLength = 60; i.value = window.smia.project(); i.setAttribute('aria-label', 'New name'); const ok = el('button', null, 'Save'); f.append(i, ok, button('Cancel', () => { naming = false; drawn = ''; card(); }));
    f.addEventListener('submit', async (e) => { e.preventDefault(); naming = false; if (await act({ action: 'rename', name: i.value })) { await window.smia.reload(); drawn = ''; card(); } }); box.append(f); i.select(); i.focus();
  }

  // ---- Ctrl+K: any page, project, task, file or action
  const dialog = $('palette'), text = $('palette-text'), list = $('palette-list'); let all = [], hits = [], on = 0;
  async function palette() {
    if (dialog.open) { dialog.close(); return; } if (document.querySelector('dialog[open]')) return; const simple = document.body.classList.contains('simple'), k = window.smia.key(); text.value = '';
    all = [...[...document.querySelectorAll('.rail [data-view]')].filter((b) => !simple || !HIDDEN.includes(b.dataset.view)).map((b) => [b.getAttribute('aria-label'), 'Page', () => window.smia.go(b.dataset.view)]),
      ['New chat', 'Action', () => { window.smia.showSide('chat'); window.smia.chat.fresh(); }], ['New project', 'Action', () => window.smia.start()], ['Open the project\'s folder', 'Action', () => act({ action: 'folder' })], ['Add files or pictures to the chat', 'Action', () => { window.smia.showSide('chat'); window.smia.chat.attach(); }], [window.smia.meta().dispatchPaused ? 'Resume the agents' : 'Pause the agents', 'Action', () => $('pause').click()], ['Settings', 'Action', () => $('open-settings').click()], ['Help', 'Action', () => help()], ['Show me around', 'Help', () => window.smia.tour.begin(true)], ['Plugin or MCP server?', 'Help', () => help('kinds')],
      ...[...document.querySelectorAll('#settings-nav button')].filter((b) => getComputedStyle(b).display !== 'none' || !simple).map((b) => ['Settings: ' + b.textContent, 'Settings', () => { $('open-settings').click(); b.click(); }]),
      ...window.smia.boards().map((b) => [b.label.replace(/ To-Do$/, ''), 'Project', () => window.smia.use(b.key)]), ...window.smia.rows().map((r) => [window.smia.no(r) + ' ' + r.title + (r.system ? ' (' + r.system + ')' : ''), r.status === 'done' ? 'Done task' : 'Task', () => { window.smia.task(r.id); }])];
    on = 0; paint(); dialog.showModal(); text.focus(); if (!simple && k) { const f = await window.smia.work.files(); if (dialog.open && k === window.smia.key()) { all.push(...f.map((n) => [n, 'File', () => window.smia.work.open(n)])); paint(); } }
  }
  function paint() {
    const words = text.value.toLowerCase().split(/\s+/).filter(Boolean), rank = ([t]) => { const l = t.toLowerCase(); return l.startsWith(words[0] || '') ? 0 : 1; }; hits = all.filter(([t, kind]) => words.every((w) => (t + ' ' + kind).toLowerCase().includes(w))); if (words.length) hits.sort((a, b) => rank(a) - rank(b)); hits = hits.slice(0, 60); on = Math.min(on, Math.max(0, hits.length - 1));
    list.replaceChildren(...hits.map(([t, kind], i) => { const o = el('div'); o.id = 'hit-' + i; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', String(i === on)); o.append(el('span', null, t), el('small', null, kind)); o.addEventListener('click', () => run(i)); return o; })); if (!hits.length) list.append(el('p', 'muted', 'Nothing has that name.')); if (hits.length) text.setAttribute('aria-activedescendant', 'hit-' + on); else text.removeAttribute('aria-activedescendant'); $('hit-' + on)?.scrollIntoView({ block: 'nearest' });
  }
  function run(i) { const h = hits[i]; if (!h) return; dialog.close(); h[2](); }
  text.addEventListener('input', () => { on = 0; paint(); }); text.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); run(on); } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); on = (on + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % (hits.length || 1); paint(); } }); dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
  const keys = (e) => { if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); palette(); } };
  addEventListener('keydown', keys); $('board').addEventListener('load', () => { try { $('board').contentWindow.addEventListener('keydown', keys); } catch { /* not our page */ } }); $('find').addEventListener('click', palette);

  // ---- Help
  const HELP = [['Projects', 'Choose a project or start a new one.'], ['Chat', 'Talk to an AI about the project. "Just ask" changes nothing; "Change it" lets it change files. What you write while it works waits its turn.'], ['ToDoBoard', 'All tasks. Agents take them from here, and questions for you show on the right.'], ['Files', 'The project\'s files, what changed, earlier versions and how finished work was checked.'], ['Slate Editor', 'Write and change the project\'s files yourself. What you have not saved yet is kept.'], ['Branchlane', 'Every version, branches, and sending your work to GitHub. Nothing is sent until you press Push.'], ['Agents', 'Who works on what right now.'], ['Context', 'What you want every AI to know.'], ['AI memory', 'What Claude and Codex noted by themselves.'], ['Work slate', 'Design a job, save it as a template and try it on an assistant.'], ['AI assistants', 'Make an assistant and choose its model. Start it, then open Jobs to add a meal planner, mail summary or another job.'], ['Plugins', 'Packages that teach Claude Code new skills. Browse, get, turn off.'], ['MCP servers', 'Connections that let any AI do new things, such as use a browser. You decide which.'], ['Coordinator AI', 'The small AI on this computer that fills in tasks and picks the order.'], ['Non-stop and Pause', 'Non-stop: agents go on by themselves. Pause: nobody starts a new task.']], KEYS = [['Ctrl + K', 'Find any page, project, task, file or action'], ['Enter', 'Send; Shift + Enter makes a new line'], ['Arrow up', 'In an empty message: take back the last one that waits'], ['Ctrl + and −', 'Bigger or smaller; Ctrl + 0 sets it back'], ['Esc', 'Close a window like this one']];
  // What people mix up most, with an example each.
  function kinds() {
    const d = el('div'), g = el('div', 'cards'), side = (title, rows) => { const c = el('div', 'card'), l = el('dl'); for (const [a, b] of rows) l.append(el('dt', null, a), el('dd', null, b)); c.append(el('b', null, title), l); return c; }; d.id = 'help-kinds'; d.tabIndex = -1;
    g.append(side('Plugin: know-how', [['What', 'A package that teaches one AI program how to do a job well. It can hold instructions, ready commands and also MCP servers.'], ['Example', 'A plugin for reviewing code or for making slides.'], ['Works with', 'Claude Code'], ['Counts for', 'Every project on this computer'], ['Safety', 'Runs with your own rights. Smia fetches one exact version and looks for viruses.']]),
      side('MCP server: a connection', [['What', 'A small program that gives an AI something new it can do.'], ['Example', 'Opening web pages, reading a database, drawing in a Craft app.'], ['Works with', 'Claude, Codex and most other AIs'], ['Counts for', 'One project when you add it from Find; every project when you add it yourself'], ['Safety', 'From Find: shut in a container. Added by yourself: runs with your own rights.']]));
    d.append(el('h2', null, 'Plugin or MCP server?'), el('p', null, 'Should the AI know better how to do something? Take a plugin. Should it be able to do something it cannot do now? Take an MCP server. Not sure? Ask in the chat; agents also ask by themselves when they need one.'), g); return d;
  }
  function help(at) { const table = (rows) => { const d = el('dl'); for (const [a, b] of rows) d.append(el('dt', null, a), el('dd', null, b)); return d; }; const around = el('div', 'btns'); around.append(button('Show me around', () => { $('help-box').close(); window.smia.tour.begin(true); }),
      button('AI assistants walk-through', () => {
        $('help-box').close();
        if (!window.smia.showing('helpers')) window.smia.go('helpers');
        window.smia.helpers.walk(true);
      })); $('help-text').replaceChildren(around, el('p', 'muted', 'Say in the chat what you want, or put it on the board. The AIs do the work, and what needs you shows on the right.'), table(HELP), kinds(), el('h2', null, 'Keys'), table(KEYS)); $('help-box').showModal(); if (at === 'kinds') { $('help-kinds').scrollIntoView(); $('help-kinds').focus({ preventScroll: true }); } else $('help-text').scrollTop = 0; }
  $('help').addEventListener('click', () => help()); $('close-help').addEventListener('click', () => $('help-box').close()); $('help-box').addEventListener('click', (e) => { if (e.target === $('help-box')) $('help-box').close(); });

  mode(recall('smia-mode') || 'advanced'); window.smia.every(8000, project, () => box.offsetParent !== null); // only while the project card is on screen
  window.smia.shell = { project, help, keys, tick: () => { card(); window.smia.work?.tick(); }, engine: (v) => { window.smia.ais.fill(pick, v); } };
})();
