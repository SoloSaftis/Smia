// The chat on the left: the owner talks to Claude, Codex or the local AI about the chosen project.
(function () {
  const { $, el, button, twice, get, post, clock, remember, recall } = window.smia;
  let older = null; // { id, text }: what was compacted, shown on request
  const NAMES = window.smia.ais.names;
  let key = null, list = [], chat = null, fresh = { engine: '', mode: '' }, freshOf = {}, defaults = null, note = '', timer = 0, drafts = {}, clipsOf = {}, files = []; // files: put in the message that is being written
  const CLIP = 'm21 11-9 9a5 5 0 0 1-7-7l9-9a3.500 3.500 0 0 1 5 5l-9 9a2 2 0 0 1-3-3l8-8', WIDE = 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7';
  const iconed = (label, d, fn) => { const b = button('', fn, 'icon'), s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), x = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('viewBox', '0 0 24 24'); x.setAttribute('d', d); s.append(x); b.append(s); b.title = label; b.setAttribute('aria-label', label); return b; };
  const seg = (label, value, options, fn, off) => { const g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label); for (const [v, n, hint] of options) { const b = button(n, () => fn(v)); b.title = hint; b.disabled = Boolean(off); b.setAttribute('aria-pressed', String(v === value)); g.append(b); } return g; };
  const lasted = (from, to) => { const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; };
  // Which project a key named when its drafts were begun: a draft never goes to another project that got the same name.
  const held = {}, hold = (k) => { const now = window.smia.listOf?.(k), kept = Object.keys(drafts).some((p) => p.startsWith(k + '/') && drafts[p]) || Object.keys(clipsOf).some((p) => p.startsWith(k + '/') && clipsOf[p]?.length); if (!held[k] || !kept) held[k] = now; };
  // fresh: the AI, mode and questions chosen for the next new chat, kept per project, so a choice made in one project never
  // changes where a draft in another goes.
  const url = (id) => '/api/' + encodeURIComponent(key) + '/chat' + (id ? '?id=' + id : '');

  const box = $('chat'), head = el('div', 'chat-head'), pick = el('select'), log = el('div', 'chat-log'), form = el('form', 'chat-form'), text = el('textarea'), bar = el('div', 'chat-bar');
  pick.setAttribute('aria-label', 'Chats'); text.setAttribute('aria-label', 'Message'); text.rows = 3; log.setAttribute('role', 'log'); log.tabIndex = 0;
  const place = () => key + '/' + (chat?.id || ''), takeUp = () => { text.value = drafts[place()] || ''; files = clipsOf[place()] || []; paintClips(); };
  const voice = window.smiaVoice;
  let dictating, aloud = false;
  const mic = voice.mic({
    onState(state) { if (state === 'Getting ready…') dictating = place(); },
    onText(words) {
      if (dictating !== place()) return;
      text.value = [text.value, words].filter(Boolean).join(' ');
      keepDraft();
      text.focus();
    },
  });
  mic.hidden = true;
  async function voiceSettings() {
    const s = await voice.status().catch(() => ({}));
    mic.hidden = !s.enabled || Boolean(s.job);
    aloud = !mic.hidden && s.readAloud;
  }
  voiceSettings();
  document.addEventListener('smia-voice', voiceSettings);
  window.addEventListener('focus', voiceSettings);
  function readReply(c) {
    const answer = c?.messages.at(-1);
    if (aloud && !box.hidden && !document.hidden && !c?.busy && answer?.until && !answer.error && !answer.stopped && mic.getAttribute('aria-pressed') !== 'true') {
      voice.speak(answer.text).catch((e) => { if (chat?.id === c.id) { note = e.message; paint(); } });
    }
  }
  const startNew = () => { keepDraft(); asked++; chat = null; note = ''; takeUp(); paint(); text.focus(); };
  const gone = el('span'), wide = iconed('Make the chat wide or narrow', WIDE, () => { const on = document.body.classList.toggle('chat-wide'); wide.setAttribute('aria-pressed', String(on)); remember('smia-wide', on ? '1' : '0'); }), clips = el('div', 'clips'), more = el('div', 'chat-more'), file = el('input'); file.type = 'file'; file.multiple = true; file.hidden = true; file.setAttribute('aria-label', 'Files to attach'); file.addEventListener('change', () => { add([...file.files]); file.value = ''; });
  if (recall('smia-wide') === '1') document.body.classList.add('chat-wide'); wide.setAttribute('aria-pressed', String(document.body.classList.contains('chat-wide')));
  head.append(pick, button('New', startNew), gone, wide);
  async function add(list) { // to the message being written
    note = ''; const k = key, to = place(), mine = files; for (const f of list) { if (mine.length >= 10) { note = 'At most ten files in one message'; break; } if (f.size > 12e6) { note = f.name + ' is bigger than 12 MB'; continue; }
      try { const r = await fetch('/api/' + encodeURIComponent(k) + '/attach?name=' + encodeURIComponent(f.name || 'picture.png'), { method: 'POST', headers: { 'x-todo': '1', ...(held[k] ? { 'x-todo-list': held[k] } : {}) }, body: f }), out = await r.json().catch(() => ({})); if (!r.ok) throw new Error(out.error || 'The file could not be added'); if (/^image\/(png|jpeg|gif|webp)$/.test(f.type)) out.look = '/api/' + encodeURIComponent(k) + '/attach?id=' + encodeURIComponent(out.id); if (to === place() && files !== mine) files.push(out); else { mine.push(out); if (to !== place()) clipsOf[to] = mine; } } catch (e) { note = e.message; } }
    paint(); paintClips(); text.focus();
  }
  function paintClips() { clips.replaceChildren(...files.map((f) => { const c = el('span', 'clip'), x = button('×', () => {  files = files.filter((y) => y !== f); post(url(), { action: 'drop', files: [f.id] }).catch(() => {}); paintClips(); }); x.setAttribute('aria-label', 'Take out ' + f.name); if (f.look) { const i = el('img'); i.src = f.look; i.alt = ''; c.classList.add('pic'); c.append(i); } c.append(el('span', null, f.name), x); return c; })); }
  text.addEventListener('paste', (e) => { const got = [...(e.clipboardData?.files || [])]; if (got.length) { e.preventDefault(); add(got); } });
  box.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); box.classList.add('drop'); } }); for (const x of ['dragleave', 'drop']) box.addEventListener(x, () => box.classList.remove('drop')); box.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add([...e.dataTransfer.files]); } });
  form.append(clips, text, bar, more, file); box.append(head, log, form);
  pick.addEventListener('change', () => { if (pick.value) open(pick.value); else startNew(); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } else if (e.key === 'ArrowUp' && !text.value && chat?.queue?.length) { e.preventDefault(); takeBack(chat.queue.at(-1)); } });
  form.addEventListener('submit', (e) => { e.preventDefault(); send(); });
  function keepDraft() { if (key) { drafts[place()] = text.value; clipsOf[place()] = files; } }

  // Code blocks, inline code and bold; everything else stays plain text. Never as HTML.
  function rich(value) {
    const out = el('div', 'said');
    // Between the words: the language after ``` and then the code.
    value.split(/```([^\n]*)\n?/).forEach((part, i, all) => {
      if (i % 2) return; if (i % 4) { const X = window.smia.syntax, name = (all[i - 1].match(/^\s*([\w+#.-]+)/) || [])[1] || ''; out.append(X.show(el('pre'), name.includes('.') ? X.of(name) : X.called(name), part.replace(/\n$/, ''))); return; }
      for (const p of part.split(/\n{2,}/)) { if (!p.trim()) continue; const n = el('p'); for (const bit of p.trim().split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/)) n.append(/^`.+`$/.test(bit) ? el('code', null, bit.slice(1, -1)) : /^\*\*.+\*\*$/.test(bit) ? el('b', null, bit.slice(2, -2)) : document.createTextNode(bit)); out.append(n); }
    });
    return out;
  }
  const drawn = []; let picked = '', noted = ''; const foot = el('div'), hello = el('p', 'muted', 'Ask about this project, or say what you want done. The agent sees the project\'s files, its board and your context.');
  log.append(foot);
  function message(m, live, newest) {
    const mine = m.by === 'you', d = el('div', mine ? 'msg mine' : 'msg'); d.append(el('small', null, (mine ? 'You' : NAMES[m.by] || m.by) + ' · ' + clock(m.at)));
    if (m.steps?.length) { const x = el('details'); x.append(el('summary', null, m.steps.length + (m.steps.length === 1 ? ' step' : ' steps'))); for (const t of m.steps) x.append(el('p', 'step', t)); d.append(x); }
    if (m.text) d.append(rich(m.text)); if (m.files?.length) d.append(shownFiles(m.files));
    if (live) { const w = el('div', 'working'), l = el('div'), t = el('small', 'took', lasted(m.at)); t.dataset.from = m.at; l.append(el('b', null, m.steps?.length ? m.steps.at(-1) : 'Thinking…'), t); w.append(el('i', 'spin'), l, el('i', 'moving')); d.append(w); }
    if (m.stopped) d.append(el('p', 'muted', 'Stopped.'));
    if (m.error) { const c = el('div', 'trouble'), b = el('div', 'btns'); c.setAttribute('role', 'alert'); c.append(el('b', null, 'That did not work'), el('p', null, m.error)); if (m.log) { const x = el('details'); x.append(el('summary', null, 'Show log'), el('pre', null, m.log)); c.append(x); } if (newest) b.append(button('Try again', () => act({ action: 'again', at: m.at, ...may() }))); c.append(b); d.append(c); }
    if (!mine && !live && m.until) d.append(el('small', 'muted', 'Took ' + lasted(m.at, m.until))); return d;
  }
  const shownFiles = (ids) => { const c = el('div', 'clips'); for (const id of ids) { const n = id.split('/').pop(); if (/\.(png|jpe?g|gif|webp)$/i.test(n)) { const i = el('img'); i.src = '/api/' + encodeURIComponent(key) + '/attach?id=' + encodeURIComponent(id); i.alt = n; i.title = n; c.append(i); } else c.append(el('span', 'clip', n)); } return c; };
  // A Try again or Send now that met a moved server keeps that exact action, so its "Send to" button replays it.
  async function showOlder() { const id = chat?.id; if (!id) return; try { const r = await get(url(id) + '&older=1'); if (chat?.id === id) older = { id, text: r.text }; } catch (e) { note = e.message; } paint(); }
  async function act(body) { const id = chat?.id; note = ''; moved = null; if (!id) return; try { await post(url(), { id, ...body }); } catch (e) { note = e.message; if (e.moved && chat?.id === id) moved = { id, to: e.moved, body }; } if (chat?.id === id) { await pull(true); paint(); } plan(); }
  // A waiting message comes back into the draft of its own chat, also when the owner has gone to another one meanwhile.
  function putBack(to, m) {
    const found = (m.files || []).map((f) => ({ id: f, name: f.split('/').pop() }));
    if (to === place()) { text.value = [m.text, text.value].filter(Boolean).join('\n'); files.push(...found); paintClips(); }
    else { drafts[to] = [m.text, drafts[to]].filter(Boolean).join('\n'); clipsOf[to] = [...(clipsOf[to] || []), ...found]; }
  }
  // Asked back while the connection broke: the chat itself tells later whether it still waits, was sent, or was taken out.
  const unsure = new Map();
  function settleUnsure(c) {
    for (const [at, { to, q }] of unsure) {
      if (to !== key + '/' + c.id) continue; unsure.delete(at);
      const sent = c.messages.some((m) => m.by === 'you' && m.at >= at && m.text.includes(q.text || '') && (q.files || []).every((f) => m.files?.includes(f)));
      if (!sent && !(c.queue || []).some((x) => x.at === at)) putBack(to, q);
    }
  }
  async function takeBack(q) {
    const id = chat.id, to = place();
    try { putBack(to, await post(url(), { action: 'unqueue', id, at: q.at })); if (to === place()) text.focus(); }
    catch (e) { if (!e.answered) unsure.set(q.at, { to, q }); if (to === place()) note = e.message; }
    if (chat?.id === id) { await pull(true); paint(); plan(); }
  }
  const waiting = () => { const q = chat?.queue || []; if (!q.length) return []; const out = q.map((m) => { const d = el('div', 'msg mine waits'), b = el('div', 'btns'); if (m.text) d.append(rich(m.text)); if (m.files) d.append(shownFiles(m.files)); if (m.mode && m.mode !== chat.mode) d.append(el('small', 'muted', m.mode === 'work' ? 'May change files' : 'Only asks')); b.append(button('Edit', () => takeBack(m)), button('Remove', () => act({ action: 'unqueue', at: m.at, drop: true }))); d.append(b); return d; }), l = el('p', 'muted', chat.busy ? 'Waits: it is read when this answer is done. ' : 'Not sent yet. '); l.append(button(chat.busy ? 'Stop and send now' : 'Send now', () => act({ action: 'now' }))); return [...out, l]; };
  // Only what changed is drawn again, so selected text and open lists stay while an answer comes in.
  function paint() {
    const names = JSON.stringify([list.map((c) => [c.id, c.title, c.busy])]);
    if (names !== picked && document.activeElement !== pick) { picked = names; pick.replaceChildren(new Option(list.length ? 'New chat' : 'No chats yet', '')); for (const c of list) pick.append(new Option((c.busy ? '● ' : '') + c.title, c.id)); }
    if (pick.value !== (chat?.id || '') && document.activeElement !== pick) pick.value = chat?.id || '';
    const low = log.scrollHeight - log.scrollTop - log.clientHeight < 60, messages = chat?.messages || [];
    messages.forEach((m, n) => { const live = Boolean(chat.busy) && n === messages.length - 1, newest = n === messages.length - 1, sign = JSON.stringify([chat.id, m, live, newest]); if (drawn[n]?.sign === sign) return; const node = message(m, live, newest), old = drawn[n]?.node; if (old) { if (old.querySelector('details')?.open && node.querySelector('details')) node.querySelector('details').open = true; old.replaceWith(node); } else log.insertBefore(node, foot); drawn[n] = { sign, node }; });
    while (drawn.length > messages.length) drawn.pop().node.remove();
    const there = note && moved && moved.id === (chat?.id || undefined) ? moved.to : '';
    const sign = JSON.stringify([!chat, note, chat?.id, chat?.busy, chat?.queue, there]); if (sign !== noted) { noted = sign; foot.replaceChildren(...(chat ? [] : [hello]), ...waiting(), ...(note ? [el('p', 'err', note)] : []), ...(there ? [button('Send to ' + there, () => { const again = moved?.body; note = ''; if (again) { act({ ...again, moved: there }); return; } goMoved = there; send(); })] : [])); }
    if (low) log.scrollTop = log.scrollHeight;
    paintBar();
  }
  let barSign = ''; document.addEventListener('smia-ais', () => { barSign = ''; if (defaults) paint(); });
  function paintBar() {
    const engine = engineOf(), mode = chat?.mode || fresh.mode || defaults?.chatMode || 'look', asks = (chat ? chat.asks : fresh.asks) !== false, busy = Boolean(chat?.busy), local = engine === 'local', sign = [engine, mode, asks, busy, chat?.id, chat?.compact?.upto, (chat?.messages?.length || 0) >= 4, older?.id, older?.text.length].join(); if (sign === barSign) return; barSign = sign;
    const who = el('select'); who.setAttribute('aria-label', 'Who answers'); window.smia.ais.fill(who, engine); who.disabled = Boolean(chat); who.title = chat ? 'A chat stays with one AI. Press New to talk to another.' : ''; who.addEventListener('change', () => { if (window.smia.ais.more(who)) return; fresh.engine = who.value; paint(); });
    const set = (name, v) => { if (chat) chat[name] = v; else fresh[name] = v; paint(); };
    const b = el('button', 'main', 'Send'); b.type = 'submit'; b.disabled = !usable(); bar.replaceChildren(iconed('Attach files or pictures', CLIP, () => file.click()), mic, who, el('span', 'grow'), ...(busy ? [button('Stop', () => act({ action: 'stop' }))] : []), b);
    const l = el('span', null, 'Its questions'), pair = (...x) => { const n = el('div', 'pair'); n.append(...x); return n; }; more.replaceChildren(seg('What it may do', local ? 'look' : mode, [['look', 'Just ask', 'It reads and answers, and changes no files'], ['work', 'Change it', 'It may change files in this project']], (v) => set('mode', v), busy || local), ...(local ? [] : [pair(l, seg('Its questions', asks ? 'ask' : 'decide', [['ask', 'Ask me', 'It asks when something important is unclear'], ['decide', 'Decide yourself', 'It chooses and tells you what it chose; still asks before anything public or irreversible']], (v) => set('asks', v === 'ask'), busy))])), more.append(el('small', 'muted', 'Enter sends, Shift+Enter makes a new line.' + (mode === 'work' && !local ? ' Start with /btw to only ask.' : '')));
    // The AI the owner chose stays chosen. When it cannot answer now, nothing is sent: never to another AI by itself.
    if (engine && !usable()) { const n = el('p', 'err', (NAMES[engine] || engine) + ' is not available right now, so nothing is sent. ' + (chat ? 'Set it up again, or press New to talk to another AI.' : 'Set it up again, or choose another AI here.')); n.setAttribute('role', 'status'); more.append(n); }
    gone.replaceChildren(); if (chat && !busy && (chat.messages?.length || 0) >= 4) gone.append(button('Compact', () => act({ action: 'compact' }))); if (chat?.compact) gone.append(button('Older part', showOlder));
    if (older && older.id === chat?.id) { const d = el('details'); d.id = 'chat-older'; d.open = true; d.append(el('summary', null, 'Put aside, word for word'), el('p', 'muted', 'Kept only on this computer, in ' + chat.compact.file + '. The AI gets this summary instead: ' + chat.compact.summary.slice(0, 600)), el('pre', null, older.text || 'Nothing.'), button('Close', () => { older = null; paint(); })); more.append(d); }
    if (chat && !busy) gone.append(twice('Delete', removeChat));
    text.placeholder = busy ? 'Add more. It is read when this answer is done.' : mode === 'work' && !local ? 'Say what to do. It may change files in this project.' : 'Write to ' + NAMES[engine] + '…';
  }
  async function removeChat() {
    const id = chat.id, k = key; note = '';
    try { await post(url(), { action: 'remove', id }); } catch (e) { if (chat?.id === id && k === key) { note = 'Not deleted: ' + e.message; paint(); } return; }
    if (k !== key) return;
    if (chat?.id === id) { // words written there stay, and stay meant for the same AI
      const words = text.value, clipped = files, who = chat.engine; asked++; chat = null; takeUp();
      if (!text.value && !files.length && (words || clipped.length)) { text.value = words; files = clipped; paintClips(); fresh.engine = who; }
    }
    await reload(); paint();
  }
  // "My own server" moved since this chat began: send there only after the owner presses the button for that exact address.
  let sending = false, asked = 0, moved = null, goMoved = '';
  const engineOf = () => chat?.engine || fresh.engine || defaults?.chatEngine || '', usable = () => { const e = engineOf(); return Boolean(e) && window.smia.ais.ready(e); };
  const chosen = () => ({ engine: engineOf(), mode: fresh.mode || defaults?.chatMode || 'look', asks: fresh.asks !== false }), may = () => ({ mode: chat.mode, asks: chat.asks !== false });
  async function send() {
    const say = text.value.trim(); if ((!say && !files.length) || sending) return; if (!usable()) { barSign = ''; paint(); return; } if (aloud) voice.unlock(); note = ''; sending = true; const sent = files; files = []; paintClips();
    const k = key, old = chat?.id, body = { action: 'send', text: say, files: sent.map((f) => f.id), ...(chat ? { id: chat.id, ...may() } : chosen()), ...(goMoved && moved?.id === old ? { moved: goMoved } : {}) }; goMoved = ''; moved = null;
    const from = k + '/' + (old || ''), here = () => k === key && (chat?.id || '') === (old || ''); text.value = ''; delete drafts[from]; delete clipsOf[from];
    try {
      const { id } = await post('/api/' + encodeURIComponent(k) + '/chat', body, held[k]); if (!here()) return;
      // From here the box belongs to that chat, so what is typed while it is read stays, and goes to the same AI.
      if (old) chat.busy = true; else { chat = { id, engine: body.engine, mode: body.mode, asks: body.asks, messages: [], queue: [], busy: true }; delete drafts[from]; delete clipsOf[from]; }
      await open(id, true); await reload();
    } catch (e) { // the words are never lost
      if (here()) { files = [...sent, ...files]; paintClips(); note = e.message; moved = e.moved ? { id: old, to: e.moved } : null; text.value = text.value ? say + '\n' + text.value : say; paint(); } else { drafts[from] = [say, drafts[from]].filter(Boolean).join('\n'); clipsOf[from] = [...sent, ...(clipsOf[from] || [])]; }
    } finally { sending = false; }
  }
  async function open(id, moved) {
    const k = key, mine = ++asked;
    let c = null; try { c = await get(url(id)); } catch { /* removed, or the server is away */ }
    if (k !== key || mine !== asked) return;
    // The chat, its AI and the draft change together, or not at all.
    if (!c) { if (!moved) note = 'That chat could not be opened. Try again in a moment.'; pick.value = chat?.id || ''; paint(); plan(); if (!moved) reload(); return; }
    if ((chat?.id || '') !== id) { keepDraft(); note = ''; chat = c; takeUp(); } else chat = c;
    settleUnsure(c); remember('smia-chat-' + k, id); if (moved) readReply(c); paint(); log.scrollTop = log.scrollHeight; plan();
  }
  async function pull(all) {
    const id = chat?.id, k = key, mine = asked; if (!id) return;
    try { const c = await get(url(id) + '&rev=' + (all ? '' : chat.rev || '')); if (!c || chat?.id !== id || k !== key || mine !== asked) return; const { mode, asks } = chat, done = chat.busy && !c.busy; chat = c; if (!c.busy) { chat.mode = mode; chat.asks = asks; } settleUnsure(c); if (done) { reload(); readReply(c); } paint(); } catch { /* the page says when the server is gone */ }
  }
  async function reload() { const k = key; try { const l = await get(url()); if (k === key) { list = l; paint(); } } catch { /* later */ } }
  function plan() { clearTimeout(timer); if (box.hidden || !key) return; timer = setTimeout(async () => { if (chat?.busy || unsure.size) await pull(); plan(); }, chat?.busy ? 700 : 1500); }
  window.smia.every(1000, () => { for (const t of log.querySelectorAll('.working .took')) t.textContent = lasted(t.dataset.from); }, () => !$('chat').hidden); // only while the chat is open
  window.smia.rich = rich;
  window.smia.chat = {
    async show(k) {
      if (!defaults) get('/api/settings').then((i) => { defaults = i.settings; paint(); }, () => { /* its defaults */ });
      if (k !== key) { keepDraft(); hold(k); asked++; key = k; fresh = (freshOf[k] ??= { engine: '', mode: '' }); barSign = ''; chat = null; list = []; note = ''; takeUp(); paint(); await reload(); const last = recall('smia-chat-' + k); if (k === key && !chat && !sending && !text.value && list.some((c) => c.id === last)) await open(last); }
      paint(); plan();
    },
    /// Puts words in the empty message box; the owner sends them.
    suggest(k, words) { drafts[k + '/'] ||= words; if (key === k && !chat && !text.value.trim()) text.value = words; text.focus(); },
    defaults(d) { defaults = d; $('ai-pick').value = d.chatEngine; barSign = ''; paint(); },
    /// Another AI for the next chat; an open one stays with its own.
    use(engine) { fresh.engine = engine; if (chat && chat.engine !== engine) startNew(); else paint(); }, attach() { file.click(); }, fresh: startNew, busy: () => list.filter((c) => c.busy), open,
  };
})();
