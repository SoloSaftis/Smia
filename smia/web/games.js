// Keep the iframe alive while changing tabs, reading replies and resizing.
// Each visit owns its callbacks so a late answer cannot change another project.
(function () {
  const { $, el, button, get, post, remember, recall } = window.smia, box = $('view-games');
  let dispose;
  function close() { dispose?.(); dispose = null; box.replaceChildren(); }
  function labelled(tag, label) {
    const control = el(tag);
    control.setAttribute('aria-label', label);
    return control;
  }
  function group(label, choices, choose) {
    const row = el('div', 'seg');
    row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
    for (const name of choices) {
      const item = button(name, () => {
        for (const b of row.children) b.setAttribute('aria-pressed', String(item === b));
        choose(name);
      });
      item.setAttribute('aria-pressed', String(name === choices[0]));
      row.append(item);
    }
    return row;
  }

  async function load() {
    close();
    const key = window.smia.key();
    box.append(el('h1', null, 'Games'));
    if (!key) { box.append(el('p', 'muted', 'Choose a project to play or make a game.'), button('New project', () => window.smia.start?.())); return; }
    const base = '/api/' + encodeURIComponent(key), api = base + '/games', chat = base + '/chat';
    const studio = el('div', 'game-studio'), side = el('div', 'game-side'), stage = el('div', 'game-stage');
    const library = el('div', 'game-pane'), talk = el('div', 'game-pane'), engines = el('div', 'game-pane');
    const tabs = { Games: library, 'AI chat': talk, Engines: engines };
    const chooseTab = name => { for (const [t, pane] of Object.entries(tabs)) pane.hidden = t !== name; };
    side.append(group('Game studio', Object.keys(tabs), chooseTab), library, talk, engines);
    chooseTab('Games');
    studio.append(side, stage); box.append(studio);
    let active = true, scan = 0, request = 0, timer, game, frame, address = '', muted = false;
    dispose = () => {
      active = false; clearTimeout(timer); window.removeEventListener('message', hear);
      frame?.remove();
    };

    // The preview only receives a mute flag. Never interpret game messages
    // as commands, markup or chat, even when they come from the current frame.
    const screen = el('div', 'game-screen'), tools = el('div', 'btns game-tools'), bar = el('div', 'game-status');
    const status = el('span', 'grow'), frames = el('span', 'muted'), kind = el('span', 'tag good'), threads = el('p', 'game-threads');
    status.setAttribute('role', 'status');
    function say(words, error = false) { status.textContent = words; status.classList.toggle('err', error); }
    function hear(event) {
      if (!frame || event.source !== frame.contentWindow || event.origin !== new URL(address).origin) return;
      const n = event.data?.smiaFrames;
      frames.textContent = Number.isInteger(n) && n > 0 && n <= 1000 ? n + ' fps' : '';
    }
    frames.title = 'Animation frames requested by this game per second';
    window.addEventListener('message', hear);
    const play = button('Play', () => launch(true), 'main');
    const stop = button('Stop', () => { reset(); say('Stopped. Press Play to start again.'); play.focus(); });
    const size = group('Preview size', ['Desktop', 'Phone'], name => screen.classList.toggle('phone', name === 'Phone'));
    function syncMute() {
      frame?.contentWindow?.postMessage({ smiaMute: muted }, new URL(address).origin);
    }
    const mute = button('Mute', () => {
      muted = !muted; mute.setAttribute('aria-pressed', String(muted));
      syncMute();
    });
    mute.setAttribute('aria-pressed', 'false');
    const full = button('Fullscreen', async () => {
      try { await screen.requestFullscreen(); frame?.focus(); } catch { say('Fullscreen is unavailable here. Try the game in its own window.', true); }
    });
    const own = button('Open in its own window', () => window.open(address, '_blank', 'noopener,noreferrer'));
    tools.append(play, stop, size, mute, full, own);
    bar.append(kind, status, frames); stage.append(tools, screen, threads, bar);
    function reset() {
      request++; frame = null; address = ''; frames.textContent = '';
      screen.replaceChildren(el('p', 'muted', game ? game.name : 'Your game will appear here.'));
      kind.hidden = !game; kind.textContent = game?.kind || '';
      play.textContent = 'Play'; play.disabled = !game;
      stop.disabled = full.disabled = own.disabled = mute.disabled = true;
      threads.hidden = game?.kind !== 'Godot';
      threads.textContent = game?.threads ? 'This build uses threads. Open it in its own window for cross-origin isolation.' :
        'If this build uses threads, open it in its own window for cross-origin isolation.';
    }
    async function launch(focus = false) {
      reset();
      if (!game) { say('Choose a game or start a new one.'); return; }
      const mine = request;
      play.disabled = true; say('Opening ' + game.name + '…');
      try {
        const { url } = await post(api, { action: 'play', name: game.name });
        if (!active || mine !== request) return;
        const target = new URL(url);
        if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port || target.origin === window.location.origin || !target.pathname.startsWith('/game/'))
          throw new Error('This game needs a separate local address.');
        address = url;
        frame = el('iframe'); frame.title = 'Play ' + game.name;
        // A separate origin permits engine workers, storage and WASM without
        // giving the frame the parent's origin, pop-ups or top navigation.
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-pointer-lock');
        frame.setAttribute('allow', 'fullscreen; gamepad');
        frame.referrerPolicy = 'no-referrer';
        frame.addEventListener('load', syncMute);
        frame.src = address + '?preview=' + (muted ? 'muted' : 'sound');
        screen.replaceChildren(frame);
        play.textContent = 'Restart'; play.disabled = stop.disabled = own.disabled = mute.disabled = full.disabled = false;
        say(game.name);
        if (focus) frame.focus();
      } catch (e) { if (active && mine === request) { play.disabled = false; say(e.message, true); } }
    }
    reset();

    // Builds and tools
    const list = el('div', 'game-list'), summary = el('h2'), create = el('form', 'game-new btns');
    const name = labelled('input', 'Game folder name'); name.type = 'text'; name.maxLength = 60; name.placeholder = 'moon-ferry';
    const start = el('button', 'main', 'Start a browser game'); start.type = 'submit';
    create.append(el('h2', null, 'A new game'), el('small', null, 'Start with Moon Ferry. Catch falling stars using the arrow keys or touch. Your game gets its own folder in games/.'), name, start);
    create.addEventListener('submit', e => { e.preventDefault(); act(start, 'create', name.value.trim() || name.placeholder); });
    const refresh = button('Look again', () => refreshGames());
    library.append(summary, list, refresh, create);
    async function act(control, action, file) {
      control.disabled = true;
      say(action === 'export' ? 'Exporting for the web…' : action === 'open' ? 'Opening Godot…' : 'Making your game…');
      try {
        const result = await post(api, { action, name: file });
        if (!active) return;
        if (action === 'open') say('Godot opened in its own window.');
        else { if (action === 'create') name.value = ''; await refreshGames(result.name); play.focus(); }
      } catch (e) { say(e.message, true); }
      finally { control.disabled = false; }
    }
    function showEngines(data) {
      engines.replaceChildren(el('h2', null, 'On this computer'));
      for (const p of data.programs) engines.append(el('div', 'game-engine', p.name + (p.version ? ' · ' + p.version : '')));
      if (!data.programs.length) engines.append(el('small', null, 'No game engines found. Browser games work without one.'));
      engines.append(button('Settings › Engines', () => window.smia.settings.open('engines')));
      if (!data.godot.length) return;
      const ready = data.programs.some(p => p.id === 'godot');
      engines.append(el('h2', null, 'Godot projects'), el('small', null, ready ?
        'Only open or export projects you trust. Godot can run project code on your computer. Each export goes into a new web folder.' : 'Get Godot to open or export these projects.'));
      for (const p of data.godot) {
        engines.append(el('b', null, p.name));
        if (!ready) continue;
        engines.append(button('Open in Godot', b => act(b, 'open', p.name)));
        if (p.web) engines.append(button('Export for web', b => act(b, 'export', p.name)));
        else engines.append(el('small', null, 'To export here, add a preset called Web in Godot.'));
      }
    }
    async function refreshGames(preferred) {
      const mine = ++scan;
      refresh.disabled = true; say('Looking for games…');
      try {
        const data = await get(api);
        if (!active || mine !== scan) return;
        showEngines(data);
        summary.textContent = 'In this project (' + data.builds.length + ')';
        list.replaceChildren();
        if (!data.builds.length) list.append(el('p', 'muted', 'No games yet. Put a web build with an index.html in its own folder, or start below.'));
        function select(build) {
          game = build;
          if (build) remember('smia-game-' + key, build.name);
          for (const item of list.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.title === build?.name));
          return launch();
        }
        for (const build of data.builds) {
          const item = button('', () => select(build), 'game-choice');
          item.title = build.name;
          item.append(el('b', null, build.name.replace(/\/index\.html$/, '')), el('small', null, build.kind));
          list.append(item);
        }
        if (data.more) list.append(el('small', null, 'Only part of this large project was checked.'));
        const wanted = preferred || game?.name || recall('smia-game-' + key);
        await select(data.builds.find(b => b.name === wanted) || data.builds[0]);
      } catch (e) { if (active && mine === scan) say(e.message, true); }
      finally { if (mine === scan) refresh.disabled = false; }
    }

    // Continue the project's conversation. The permission is chosen here
    // for every visit, regardless of the mode already saved in the chat.
    const pick = labelled('select', 'Which chat'), mode = labelled('select', 'What your AI may do');
    const log = el('div', 'game-log'), note = el('small'), ask = labelled('textarea', 'Message about the game');
    const form = el('form', 'game-ask btns'), send = el('button', 'main', 'Send');
    send.type = 'submit'; ask.rows = 3; ask.placeholder = 'What would you like to try?';
    mode.append(new Option('Just ask', 'look'), new Option('Change it', 'work'));
    note.setAttribute('role', 'status');
    form.append(ask, mode, send);
    talk.append(pick, log, note, form);
    let pending = false, reading = 0;
    function busy(on) { pick.disabled = send.disabled = mode.disabled = on; }
    async function pull() {
      clearTimeout(timer);
      const mine = ++reading;
      busy(true);
      try {
        const c = pick.value ? await get(chat + '?id=' + encodeURIComponent(pick.value)) : null;
        if (!active || mine !== reading) return;
        log.replaceChildren();
        for (const m of c?.messages || []) {
          const item = el('div', 'game-message' + (m.by === 'you' ? ' mine' : ''));
          item.append(el('b', null, m.by === 'you' ? 'You' : m.by), el('p', null, m.text || m.error || '…'));
          log.append(item);
        }
        log.scrollTop = log.scrollHeight;
        const local = c?.engine === 'local';
        if (local) mode.value = 'look';
        mode.children[1].disabled = local;
        note.textContent = c?.busy ? 'Your AI is answering…' : local ? 'The local AI can only answer questions.' :
          'Choose Change it to let your AI edit project files. The game restarts after its reply.';
        if (c?.busy) { timer = setTimeout(pull, 900); return; }
        busy(false);
        // Chat reports completion, not a reliable list of edited files.
        if (pending) { pending = false; await refreshGames(); }
      } catch (e) {
        note.textContent = e.message; busy(false);
        if (active && pending) timer = setTimeout(pull, 2000);
      }
    }
    pick.addEventListener('change', () => { mode.value = 'look'; pending = false; pull(); });
    async function chats() {
      busy(true);
      pick.append(new Option('New chat with your AI', ''));
      try {
        const all = await get(chat);
        if (!active) return;
        for (const c of all) pick.append(new Option(c.title + ' · ' + c.engine, c.id));
        pick.value = all.find(c => c.id === recall('smia-chat-' + key))?.id || all[0]?.id || '';
        await pull();
      } catch (e) { note.textContent = e.message; busy(false); }
    }
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const words = ask.value.trim();
      if (!words || send.disabled) return;
      busy(true); note.textContent = 'Sending…';
      const text = words + (game ? '\n\nThe game open in Smia is ' + JSON.stringify(game.name) + ' (' + game.kind + ').' : '');
      try {
        const { id } = await post(chat, { action: 'send', ...(pick.value ? { id: pick.value } : {}), text, files: [], mode: mode.value });
        if (!active) return;
        if (!pick.value) pick.append(new Option(words.slice(0, 60), id));
        pick.value = id; remember('smia-chat-' + key, id);
        pending = mode.value === 'work' && !/^\/btw\b/i.test(words);
        if (ask.value.trim() === words) ask.value = '';
        await pull();
      } catch (e) { note.textContent = e.message; busy(false); }
    });
    ask.addEventListener('keydown', e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } });
    await Promise.all([refreshGames(), chats()]);
  }
  window.smia.games = { load, close };
})();
