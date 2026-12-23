// The walk-through: a few cards that point at the parts of Smia. It comes at every start, until it is
// turned off on a card or in Settings. A reload of the same window does not bring it again.
(function () {
  const { $, el, button, remember, recall } = window.smia, wanted = () => recall('smia-tour') !== '0', want = (on) => remember('smia-tour', on ? '1' : '0');
  const rail = (...v) => v.map((x) => document.querySelector(`.rail [data-view=${x}]`)), side = (what) => () => window.smia.showSide(what), simple = () => document.body.classList.contains('simple'), page = (v) => () => { if (window.smia.key() && !document.body.classList.contains('chat-wide')) window.smia.go(v); };
  const right = () => { const c = document.body.classList; c.remove('no-right'); if (innerWidth <= 1080) c.add('show-right'); };
  const setting = (id) => Object.assign(() => { const d = $('settings'); window.smia.settings.open(id); if (box.open) { moving = true; box.close(); box.showModal(); moving = false; } d.dataset.tour = '1'; }, { inSettings: true }), parts = (name) => () => [...document.querySelectorAll(`#settings-pane [data-tour=${name}]`)];
  // Title, words, what it points at, what to open first, and the words in Simple, where some pages are hidden.
  const STEPS = [
    ['Welcome to Smia', 'Here you and your AIs work on your projects together. You say what you want, they do the work, and you keep the overview. This takes about two minutes; Skip ends it at any time.'],
    ['Your projects', 'Choose a project here. "+ New" starts one: give it a name and say what you want to make.', () => [$('left')], side('projects')],
    ['Talk to an AI', 'Say what you want in plain words. "Just ask" changes nothing. "Change it" lets the AI change the project\'s files.', () => [$('chat')], side('chat')],
    ['ToDoBoard: the plan', 'Every task is here. Agents take tasks from it, and you see what is done and how it was checked. "New flow chart" draws the plan as boxes that fill as the work gets done.', () => rail('board'), page('board')],
    ['Files, Slate Editor and Branchlane', 'Look at the files and what changed, write in them yourself, and keep every version. Nothing goes to GitHub until you press Push.', () => rail('work', 'code', 'git'), () => page(simple() ? 'code' : 'work')(), ['Slate Editor and Branchlane', 'Write in the project\'s files yourself, and keep every version. Nothing goes to GitHub until you press Push.']],
    ['What your AIs know', 'Agents shows who works on what. Context is what you want every AI to know. AI memory is what they noted themselves.', () => rail('agents', 'context', 'memory'), page('context'), ['What your AIs know', 'Context is what you want every AI to know. Tell them something once, and it counts from then on.']],
    ['Work slate', 'Design a job in your own words. Choose what it may reach and when it repeats, then add it to any assistant.', () => rail('workslate'), page('workslate')],
    ['AI assistants', 'Choose a model for each assistant and start it when you need it. Open an assistant to talk or add a job. Try the meal planner first, then answer its questions in Talk.', () => rail('helpers'), page('helpers')],
    ['Give them more skills', 'Plugins teach Claude how to do a job well. MCP servers let any AI do something new, such as using a browser. Coordinator AI is a small AI on this computer that sorts the tasks.', () => rail('plugins', 'mcp', 'ai'), page('plugins'), ['Give them more skills', 'Plugins teach Claude how to do a job well. MCP servers let any AI do something new, such as using a browser.']],
    ['What waits for you', 'How far the project is, and the questions only you can answer. Look here first when you come back.', () => [$('right')], () => { page('board')(); right(); }],
    ['You are in charge', 'Pause stops new work. Non-stop lets the agents go on by themselves until the board is done.', () => [$('nonstop'), $('pause')]],
    ['Connect your AIs', 'Smia works with Claude, Codex, Grok, Gemini and AIs on your own computer. Claude and Codex use the plan you have there: get the program and sign in once. For Grok and Gemini you paste a key. You find this under Settings, Connections.', parts('ai'), setting('connect')],
    ['Your boards as a tool for AIs', 'ToDoBoard is also an MCP server. Switched on, Claude Code and Codex can take tasks, save proof, ask you questions and find checked tools while they develop, even when you work in their own window instead of Smia.', parts('board'), setting('connect')],
    ['Smia in your browser', 'A small web server on this computer shows the same Smia at this address. Let it start with the computer, and it is always there. Other computers cannot reach it.', parts('web'), setting('connect')],
    ['Settings', 'Every choice, by subject: how Smia looks, which programs it uses, how chats and agents work, and what they must ask you first (Safety).', () => [$('settings-nav')], setting('general')],
    ['What is safe, and what leaves this computer', 'What Claude or Codex reads for you goes to their makers, as in their own apps; the local AI sends nothing. Background agents work on a copy of the project, and nothing goes to GitHub by itself unless you allow it here.', () => [$('settings-pane')], setting('safety')],
    ['Find your way', 'The magnifying glass, or Ctrl+K, finds anything. The question mark explains every part and has this walk-through again. The wheel at the bottom left opens Settings. "Advanced" at the top shows every page, "Simple" only the most used.', () => [$('mode'), $('find'), $('help')]],
  ];
  const box = el('dialog'), ring = el('div', 'tour-ring'), card = el('div', 'tour-card'); box.id = 'tour'; box.append(ring, card); document.body.append(box);
  let steps = [], at = 0, was = null, moving = false;
  const visited = new Set();
  const seen = (list) => (list || []).filter((e) => e && e.getClientRects().length);
  const panels = () => { const c = document.body.classList; c.toggle('no-right', was.noRight); c.toggle('show-right', was.showRight); };
  function begin(asked) {
    if (box.open || (!asked && (!wanted() || document.querySelector('dialog[open]')))) return;
    if (!asked) { try { if (sessionStorage.getItem('smia-toured')) return; sessionStorage.setItem('smia-toured', '1'); } catch { /* private window */ } }
    run(STEPS.filter(([, , points, first]) => !points || first?.inSettings || points().some((e) =>
      e && (['left','chat','right','settings-nav'].includes(e.id) || e.getClientRects().length))));
  }
  function run(list, key, asked = false, restore) {
    if (!list.length || box.open || document.querySelector('dialog[open]')) return;
    if (key) {
      if (!asked && (!wanted() || visited.has(key) || recall(key))) return;
      visited.add(key); remember(key, '1');
    }
    const c = document.body.classList; was = { view: window.smia.view(), side: window.smia.side(), noRight: c.contains('no-right'), showRight: c.contains('show-right') };
    was.key = key; was.restore = restore;
    steps = list; at = 0; box.showModal(); show(); window.smia.wake();
  }
  /// Puts everything back as it was before.
  const shut = () => { const d = $('settings'); if (d.dataset.tour) { delete d.dataset.tour; d.close(); } };
  function back() {
    if (!was || box.open || moving) return;
    shut();
    const w = was;
    panels(); was = null;
    w.restore?.();
    window.smia.showSide(w.side);
    if (window.smia.key() && window.smia.view() !== w.view) window.smia.go(w.view);
    // A window restored directly to assistants may have opened the main tour first.
    else if (!w.key && w.view === 'helpers') window.smia.helpers.walk();
  }
  function show() {
    const [, , , first, plain] = steps[at], [title, words] = simple() && plain ? plain : steps[at], last = at === steps.length - 1, always = el('label', 'tour-always'), tick = el('input'), foot = el('div', 'tour-foot'), bar = el('div', 'tour-bar'); bar.append(el('i')); bar.firstChild.style.width = (at + 1) / steps.length * 100 + '%'; panels(); if (!first?.inSettings) shut(); first?.();
    tick.type = 'checkbox'; tick.checked = was.key ? !wanted() : wanted();
    tick.addEventListener('change', () => want(was.key ? !tick.checked : tick.checked));
    always.append(tick, was.key ? 'Don’t show walk-throughs automatically' : 'Show this every time Smia starts'); bar.setAttribute('aria-hidden', 'true');
    const next = button(last ? 'Done' : 'Next', () => step(1), 'main'), fresh = !was.key && last && button('Start a project', () => { box.close(); setTimeout(() => window.smia.start(), 60); }), h = el('h2', null, title), p = el('p', null, words); h.id = 'tour-title'; p.id = 'tour-words'; box.setAttribute('aria-labelledby', h.id); box.setAttribute('aria-describedby', p.id);
    if (!last) foot.append(button('Skip', () => box.close())); foot.append(el('span', 'grow')); if (at) foot.append(button('Back', () => step(-1))); if (fresh) foot.append(fresh); foot.append(next); card.replaceChildren(el('small', null, `${at + 1} of ${steps.length}`), bar, h, p, foot, always); place(); next.focus();
  }
  function step(n) { if (at + n >= steps.length) { box.close(); return; } at = Math.max(0, at + n); show(); }
  function place() {
    if (!box.open) return; const list = seen(steps[at][2]?.()); if (was.key || steps[at][3]?.inSettings) for (const e of [...list].reverse()) e.scrollIntoView({ block: 'nearest' });
    // Measured on the ring itself, so that the size chosen in Settings counts too.
    ring.style.transition = 'none'; const old = ring.style.cssText; Object.assign(ring.style, { left: '0px', top: '0px', width: '100px', height: '100px' }); const zero = ring.getBoundingClientRect(), k = zero.width / 100 || 1; ring.style.cssText = old; ring.getBoundingClientRect(); ring.style.transition = '';
    const all = box.getBoundingClientRect(), W = all.width / k, H = all.height / k, w = card.offsetWidth, h = card.offsetHeight, gap = 14; let x = (W - w) / 2, y = (H - h) / 2;
    if (!list.length) Object.assign(ring.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px', opacity: '0' });
    else {
      const r = list.map((e) => e.getBoundingClientRect()), l = Math.max(2, (Math.min(...r.map((q) => q.left)) - zero.left) / k - 4), t = Math.max(2, (Math.min(...r.map((q) => q.top)) - zero.top) / k - 4), R = Math.min(W - 2, (Math.max(...r.map((q) => q.right)) - zero.left) / k + 4), B = Math.min(H - 2, (Math.max(...r.map((q) => q.bottom)) - zero.top) / k + 4);
      Object.assign(ring.style, { left: l + 'px', top: t + 'px', width: R - l + 'px', height: B - t + 'px', opacity: '1' }); y = (t + B - h) / 2;
      if (R + gap + w <= W - 8) x = R + gap; else if (l - gap - w >= 8) x = l - gap - w; else if (B + gap + h <= H - 8 || t - gap - h >= 8) { x = (l + R - w) / 2; y = B + gap + h <= H - 8 ? B + gap : t - gap - h; }
      else { // no free side: the corner that hides least of it, low rather than high, since things start at the top
        const over = ([a, b]) => Math.max(0, Math.min(a + w, R) - Math.max(a, l)) * Math.max(0, Math.min(b + h, B) - Math.max(b, t)); [x, y] = [[W - w - 8, H - h - 8], [8, H - h - 8], [W - w - 8, 8], [8, 8]].reduce((m, c) => (over(c) < over(m) * 0.6 ? c : m)); }
    }
    card.style.left = Math.max(8, Math.min(W - w - 8, x)) + 'px'; card.style.top = Math.max(8, Math.min(H - h - 8, y)) + 'px';
  }
  box.addEventListener('close', back); addEventListener('pagehide', () => { if (box.open) box.close(); back(); }); addEventListener('resize', place); window.smia.every(700, place, () => box.open); // pages arrive a little later
  box.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); });
  window.smia.tour = { begin, wanted, want, run, setting };
})();
