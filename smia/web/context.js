// Context: what the owner tells every AI, what the AIs find by themselves, and who gets what.
(function () {
  const { $, el, button, toggle, twice, get, post } = window.smia, box = $('view-context');
  const PLACE = { personal: ['About you', 'Counts in every project. For example how you like things done.', 'How I like things'], project: ['About ', 'Counts only here: decisions, and words that need explaining.', 'What this project is'] };
  let key = null, data = null, ai = null, page = null, note = '', bad = false, asked = 0; // page: { scope, id, title, text, on, seen, was }
  const boards = () => window.smia.boards(), name = (k) => (boards().find((b) => b.key === k)?.label || k || '').replace(/ To-Do$/, ''), url = () => '/api/' + encodeURIComponent(key) + '/context';
  const dirty = () => Boolean(page) && (page.text !== page.was.text || page.title !== page.was.title || Boolean(page.first) !== Boolean(page.wasFirst)), say = (t, b) => { note = t; bad = Boolean(b); };
  // A later request wins even if the owner switched away and back to the same project.
  function request() {
    const project = key, generation = ++asked;
    return { project, address: url(), current: () => generation === asked && project === key };
  }
  let last = null;
  async function load(to) {
    const board = window.smia.key(); if (!board) { ++asked; box.replaceChildren(el('h1', null, 'What your AIs know'), el('p', 'muted', 'Start a project first.')); return; }
    if (to) key = to; else if (board !== last || !boards().some((b) => b.key === key)) key = board; last = board; const req = request(); if (data?.key !== key) data = null; paint();
    try {
      const [d, a] = await Promise.all([get(req.address), get('/api/ai').catch(() => null)]);
      if (!req.current()) return;
      data = { ...d, key: req.project }; ai = a;
    } catch (e) { if (!req.current()) return; say(e.message, true); }
    paint();
  }
  async function send(body, done) {
    const req = request();
    say('Saving…'); paint();
    try {
      const r = await post(req.address, body, page?.list);
      if (!req.current()) return null;
      const d = await get(req.address);
      if (!req.current()) return null;
      data = { ...d, key: req.project }; say(r?.message || done); return r;
    } catch (e) { if (req.current()) say(e.message, true); return null; }
    finally { if (req.current()) paint(); }
  }
  function open(scope, e) { const was = { title: e?.title || '', text: e?.text || '' }; page = { scope, list: window.smia.listOf?.(key), first: Boolean(e?.first), id: e?.id, wasFirst: Boolean(e?.first), on: e ? e.on : true, seen: e?.stamp, editable: !e || e.editable, ...was, was }; say(''); paint(); $(e ? 'context-text' : 'context-title').focus(); box.scrollTop = 0; }
  let sure = 0; function back() { if (dirty() && Date.now() - sure > 4000) { sure = Date.now(); say('Not saved yet. Save, or press Back again to leave it.', true); paint(); return; } page = null; say(''); paint(); }
  const status = () => { const n = el('p', bad ? 'err' : 'muted', note); n.setAttribute('role', 'status'); return n; };
  function editor() {
    const p = page, out = el('div', 'narrow'), t = el('input'), text = el('textarea', 'words'), b = el('div', 'btns'), put = (extra, done) => send({ scope: p.scope, id: p.id, seen: p.seen, title: p.title, text: p.text, first: p.first, ...extra }, done);
    t.type = 'text'; t.id = 'context-title'; t.maxLength = 100; t.placeholder = 'Title, for example: ' + PLACE[p.scope][2]; t.setAttribute('aria-label', 'Title'); t.value = p.title; t.addEventListener('input', () => { p.title = t.value; }); text.id = 'context-text'; text.value = p.text; text.setAttribute('aria-label', 'Text'); text.placeholder = 'Write it as you would tell a new colleague.'; text.addEventListener('input', () => { p.text = text.value; }); t.readOnly = text.readOnly = !p.editable;
    const must = el('div', 'row'), md = el('div'); md.append(el('b', null, 'Important'), el('p', 'muted', 'Always goes along, also when there is not room for everything.')); must.append(md, toggle(p.first ? 'Yes' : 'No', p.first, (on) => { p.first = on; paint(); }));
    if (p.editable) b.append(button('Save', async () => { const sent = { title: p.title, text: p.text }, r = await put({}, 'Saved. Your AIs get it from their next task.'); if (!r || page !== p) return; if (p.title === sent.title && p.text === sent.text) page = null; else { const e = data.places.find((x) => x.scope === p.scope).entries.find((x) => x.id === r.id); p.id = r.id; p.seen = e?.stamp; p.was = sent; p.wasFirst = Boolean(e?.first); } paint(); }, 'main')); b.append(button('Back', back));
    if (p.editable && p.id) b.append(twice('Remove', async () => { if (await put({ remove: true }, 'Removed. The file is kept in the folder "removed" beside the others.')) { page = null; paint(); } }));
    out.append(el('h1', null, p.id ? PLACE[p.scope][0] + (p.scope === 'project' ? name(key) : '') : 'Tell your AIs something ' + (p.scope === 'project' ? 'about ' + name(key) : 'about you')), el('p', 'muted', 'Keep passwords and private details out: Claude and Codex send it to their makers.'), t, text, ...(p.editable ? [must] : []), b, status()); if (!p.editable) out.append(el('p', 'muted', 'This file\'s name has signs this page cannot handle. Change it with a text editor.')); return out;
  }
  // ---- The coordinator's rules for this project; its own place (rules for every project, its wiki) is the Coordinator page
  function ruleEditor() {
    const p = page, out = el('div', 'narrow'), text = el('textarea', 'words'), b = el('div', 'btns'), left = el('small', 'muted'), count = () => { left.textContent = p.text.trim().length + ' of 1,500 characters'; }; text.id = 'context-text'; text.value = p.text; text.setAttribute('aria-label', 'Rules'); text.placeholder = 'One rule on each line, for example:\nBugs come before new features.\nAlways send a scout first in the video code.'; text.addEventListener('input', () => { p.text = text.value; count(); }); count();
    b.append(button('Save', async () => { const sent = p.text, r = await send({ scope: 'rules', place: 'project', text: sent, seen: p.seen }, 'Saved. The coordinator follows them from its next question.'); if (!r || page !== p) return; if (p.text === sent) page = null; else { p.seen = data.rules.find((x) => x.scope === 'project').stamp; p.was = { title: '', text: sent }; } paint(); }, 'main'), button('Back', back));
    out.append(el('h1', null, 'Coordinator\'s rules for ' + name(key)), el('p', 'muted', 'It is a small AI: a few short, clear rules work best, one on each line. It is best at rules about order ("Bugs come before new features") and about who does what ("Send a scout first in the video code"). They steer what it suggests; what the board itself keeps cannot be changed by a rule.'), text, left, b, status()); return out;
  }
  const goCoordinator = () => window.smia.go('coordinator');
  function rules() {
    const r = data.rules.find((x) => x.scope === 'project') || { text: '', stamp: '' }, everywhere = data.rules.find((x) => x.scope === 'everywhere'), c = el('button', 'row'), d = el('div'), to = el('button', 'row'), t = el('div');
    c.type = 'button'; c.id = 'open-rules'; d.append(el('b', null, 'Your rules only for ' + name(key)), el('p', 'muted', r.text ? r.text.split('\n').filter(Boolean).slice(0, 3).join(' · ').slice(0, 220) : 'None yet')); c.append(d, el('span', 'tag', r.text ? 'Open' : 'Write')); c.addEventListener('click', () => { page = { rule: true, list: window.smia.listOf?.(key), place: 'project', title: '', text: r.text, seen: r.stamp, was: { title: '', text: r.text } }; say(''); paint(); $('context-text').focus(); });
    to.type = 'button'; to.id = 'to-coordinator'; t.append(el('b', null, 'The coordinator itself'), el('p', 'muted', 'Its rules for every project' + (everywhere?.text ? ' (' + everywhere.text.split('\n').filter(Boolean).length + ')' : '') + ', its own wiki and its budget are not part of a project: change them on the Coordinator page.')); to.append(t, el('span', 'tag', 'Open')); to.addEventListener('click', goCoordinator);
    return [el('h2', null, 'Coordinator\'s rules'), el('p', 'muted', 'The coordinator AI follows these when it fills in tasks, picks the order and the agent, and checks results.'), c, to];
  }
  // ---- How much they get, and how big it is now
  const number = (label, id, value, min, max, fn) => { const i = el('input'); i.type = 'number'; i.id = id; i.min = min; i.max = max; i.step = 100; i.value = value; i.setAttribute('aria-label', label); i.addEventListener('change', () => { const v = Number(i.value); if (Number.isInteger(v) && v >= min && v <= max) fn(v); else { say('A whole number from ' + min.toLocaleString() + ' to ' + max.toLocaleString(), true); paint(); } }); return i; };
  const option = (title, line, control) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, title), el('p', 'muted', line)); r.append(d, control); return r; };
  const setting = (change, done) => send({ scope: 'settings', settings: change }, done || 'Saved. It counts from the next task or message.');
  function budget() {
    const s = data.settings; if (!s) return [];
    return [el('h2', null, 'How much they get here'), el('p', 'muted', 'Smaller is cheaper: fewer tokens each time. Only this project changes.'),
      option('For Claude, Codex and API AIs', 'Characters of your notes and the programs line, before each task. Default 12,000.', number('Characters for Claude, Codex and API AIs', 'set-agent', s.agent, 2000, 100000, (v) => setting({ agent: v }))),
      option('For the coordinator AI', 'Characters of your notes for the small AI on this computer. Default: as on the Coordinator page.', number('Characters for the coordinator AI', 'set-coordinator', s.coordinator, 500, 12000, (v) => setting({ coordinator: v }))),
      option('Chat window, local AI', 'Characters of earlier messages it reads again each time. Older ones are put aside with a summary.', number('Chat window for the local AI', 'set-chat-local', s.chatLocal, 2000, 30000, (v) => setting({ chatLocal: v }))),
      option('Chat window, API AIs', 'The same for AIs over an API.', number('Chat window for API AIs', 'set-chat-api', s.chatApi, 10000, 400000, (v) => setting({ chatApi: v }))),
      option('Your notes for every project', 'Used in this project too. Off: kept, but not given here.', toggle(s.personal ? 'Used' : 'Not used', s.personal, (on) => setting({ personal: on }))),
      option('Programs on this computer', 'The line that says which programs are here. Also needs Settings, Engines.', toggle(s.engine ? 'Used' : 'Not used', s.engine, (on) => setting({ engine: on }))),
      option('The coordinator\'s own wiki', 'Its own pages, after this project\'s wiki. Off: only this project\'s wiki.', toggle(s.wiki ? 'Used' : 'Not used', s.wiki, (on) => setting({ wiki: on })))];
  }
  const fmt = (n) => Number(n || 0).toLocaleString();
  function sizeTable(title, z, line) {
    const t = el('table', 'knows'), head = el('tr'), body = el('tbody'), top = el('thead'); t.id = 'sizes-' + title.split(' ')[0].toLowerCase(); for (const h of ['What', 'Characters', 'Tokens']) { const c = el('th', null, h); c.scope = 'col'; head.append(c); } top.append(head); t.append(top, body);
    for (const p of z.pieces) { const r = el('tr'), th = el('th', null, p.label + (p.off ? ' (off here)' : '') + (p.note ? ' (' + p.note + ')' : '')); th.scope = 'row'; r.append(th, el('td', null, fmt(p.chars)), el('td', null, (p.how === 'real' ? '' : '~') + fmt(p.tokens))); body.append(r); }
    const r = el('tr'), th = el('th', null, 'All together'); th.scope = 'row'; r.append(th, el('td', null, fmt(z.chars)), el('td', null, (z.how === 'real' ? '' : '~') + fmt(z.tokens))); body.append(r);
    const wrap = el('div', 'scroll'); wrap.append(t); return [el('h3', null, title), el('p', 'muted', line + ' Your notes: ' + fmt(z.used) + ' of ' + fmt(z.budget) + ' characters. ' + (z.how === 'real' ? 'Tokens counted by its own model.' : 'Tokens are an estimate (~).')), wrap];
  }
  function sizes() {
    const z = data.sizes; if (!z) return [];
    return [el('h2', null, 'How big it is now'), ...sizeTable('Claude, Codex and API AIs', z.agents, 'Before each task, and in a chat. CLAUDE.md, AGENTS.md and Claude\'s memory are read by the programs themselves, outside your budget. About four characters a token.'), ...sizeTable('Coordinator AI', z.coordinator, 'The small AI on this computer, before each question. Nothing of it leaves this computer.')];
  }
  // ---- The project's own wiki: only the coordinator of this project reads it, before its own
  const KIND = [['how', 'How to'], ['trouble', 'When it goes wrong'], ['agent', 'Agents'], ['tool', 'About tools']];
  function wikiEditor() {
    const p = page, out = el('div', 'narrow'), t = el('input'), w = el('input'), text = el('textarea', 'words'), b = el('div', 'btns'), k = el('select'); t.type = w.type = 'text'; t.id = 'context-title'; t.maxLength = 100; t.placeholder = 'Title, for example: How we test the video code'; t.setAttribute('aria-label', 'Title'); t.value = p.title; t.addEventListener('input', () => { p.title = t.value; });
    w.id = 'wiki-words'; w.maxLength = 300; w.placeholder = 'Words it is found by, for example: video codec test'; w.setAttribute('aria-label', 'Words it is found by'); w.value = p.words; w.addEventListener('input', () => { p.words = w.value; }); k.id = 'wiki-kind'; k.setAttribute('aria-label', 'Kind'); for (const [v, n] of KIND) k.append(new Option(n, v)); k.value = p.kind; k.addEventListener('change', () => { p.kind = k.value; });
    text.id = 'context-text'; text.value = p.text; text.setAttribute('aria-label', 'Text'); text.placeholder = 'What works best here, when to use it and when not to.'; text.addEventListener('input', () => { p.text = text.value; });
    const put = (extra, done) => send({ scope: 'wiki', action: 'save', id: p.id, seen: p.seen, title: p.title, kind: p.kind, words: p.words, text: p.text, ...extra }, done);
    b.append(button('Save', async () => { if (await put({}, 'Saved. The coordinator finds it from its next question.') && page === p) { page = null; paint(); } }, 'main'), button('Back', back)); if (p.id) b.append(twice('Remove', async () => { if (await put({ action: 'remove' }, 'Removed. The file is kept in the folder "removed" beside the others.')) { page = null; paint(); } }));
    out.append(el('h1', null, p.id ? 'Wiki page of ' + name(key) : 'New wiki page for ' + name(key)), el('p', 'muted', 'Only the coordinator of this project reads it, before its own wiki. It is kept in the project\'s .todo/wiki folder.'), t, k, w, text, b, status()); return out;
  }
  function wiki() {
    const h = el('div', 'headline'), b = el('div', 'btns'), list = data.wiki || [], edit = (x) => { page = { wiki: true, list: window.smia.listOf?.(key), id: x?.id, seen: x?.stamp, title: x?.title || '', kind: x?.kind || 'how', words: x?.words || '', text: x?.text || '', was: { title: x?.title || '', text: x?.text || '' } }; say(''); paint(); $(x ? 'context-text' : 'context-title').focus(); box.scrollTop = 0; };
    b.append(button('+ Add', () => edit())); b.firstChild.setAttribute('aria-label', 'Add a wiki page'); h.append(el('h2', null, 'Wiki of ' + name(key)), b);
    const out = [h, el('p', 'muted', 'Pages for the coordinator about this project only: which agent for which part, how things are tested here. It reads them before its own wiki.')];
    if (!list.length) out.push(el('p', 'muted', 'No pages yet.'));
    for (const x of list) { const o = el('button', 'row'), d = el('div'); o.type = 'button'; d.append(el('b', null, x.title), el('p', 'muted', x.text.slice(0, 160))); o.append(d, el('span', 'tag', 'Open')); o.addEventListener('click', () => edit(x)); out.push(o); }
    return out;
  }
  // ---- Start over: everything here off, and back again for 30 days
  async function fresh() { const req = request(); say('Starting the chats fresh…'); paint(); try { const r = await post('/api/' + encodeURIComponent(key) + '/chat', { action: 'fresh' }, window.smia.listOf?.(key)); if (!req.current()) return; say(r.fresh + (r.fresh === 1 ? ' chat starts' : ' chats start') + ' a new session with the next message. Nothing was deleted.' + (r.busy ? ' ' + r.busy + ' answering now: press it again when they are done.' : '')); } catch (e) { if (!req.current()) return; say(e.message, true); } paint(); }
  function start() {
    const b = el('div', 'btns'); b.append(twice('Reset this project\'s context', () => send({ scope: 'reset' }, 'Reset. Your notes here are off, the log is empty and the settings are as they come. Undo it below for 30 days.')), button('Start chats fresh', fresh));
    const out = [el('h2', null, 'Start over'), el('p', 'muted', 'Reset turns all notes of this project off, your notes for every project off here (they stay in the other projects), empties "What they were given lately" and puts the settings above back. A restore point is kept first. Start chats fresh: the next message in each chat of this project starts a new session; nothing is deleted.'), b];
    for (const r of data.restore || []) { const row = el('div', 'row'), d = el('div'); d.append(el('b', null, 'Reset of ' + window.smia.clock(r.at)), el('p', 'muted', 'Brings back the notes, settings, log and rules as they were then.')); row.append(d, twice('Undo reset', () => send({ scope: 'restore', id: r.id }, 'Back as it was before that reset.'))); out.push(row); }
    return out;
  }
  function view() {
    const out = el('div', 'narrow'), where = el('div', 'where'), pick = el('select'), l = el('label', null, 'Show for'); pick.id = 'context-project'; l.htmlFor = pick.id; for (const b of boards()) pick.append(new Option(name(b.key), b.key)); pick.value = key; pick.addEventListener('change', () => { say(''); load(pick.value); }); where.append(l, pick);
    out.append(el('h1', null, 'What your AIs know'), el('p', 'muted', 'Your AIs are told this before they start on a task. Change it here at any time.'), where, status()); if (!data) { out.append(el('p', 'muted', 'Loading…')); return out; }
    { const big = data.left, small = data.small.left; if (big.length || small.length) out.append(el('p', 'warnline', (big.length ? 'You wrote more than your AIs have room for.' : 'You wrote more than the small coordinator AI has room for.') + ' For each task they get the notes marked important, then those that fit the task best. Shorten some, or turn off what is no longer needed.')); }
    out.append(...rules(), ...budget(), ...sizes());
    for (const p of data.places) {
      const h = el('div', 'headline'), b = el('div', 'btns'), title = PLACE[p.scope][0] + (p.scope === 'project' ? name(key) : ''); b.append(button('+ Add', () => open(p.scope))); b.firstChild.setAttribute('aria-label', 'Add to ' + title); h.append(el('h2', null, title)); if (p.entries.length) h.append(b); out.append(h, el('p', 'muted', PLACE[p.scope][1]));
      if (!p.entries.length) { const n = el('div', 'none'), c = el('div', 'btns'); n.append(el('p', 'muted', 'They know nothing here yet.')); c.append(button('Tell them something', () => open(p.scope), 'main')); n.append(c); out.append(n); }
      for (const e of p.entries) { const r = el('div', 'row' + (e.on ? '' : ' off')), o = el('button', 'item2'); o.type = 'button'; o.append(el('b', null, e.title + (e.first ? ' · important' : '')), el('p', 'muted', e.text || 'Empty')); o.addEventListener('click', () => open(p.scope, e)); r.append(o); if (e.editable) { const t = toggle(e.on ? 'Used' : 'Not used', e.on, (on) => send({ scope: p.scope, id: e.id, seen: e.stamp, title: e.title, text: e.text, on }, on ? 'Your AIs get it again.' : 'Kept, but your AIs no longer get it.')); t.setAttribute('aria-label', 'Use "' + e.title + '"'); r.append(t); } out.append(r); }
    }
    out.append(...wiki(), ...start());
    const f = data.found, row = (t, line) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, t), el('p', 'muted', line)); r.append(d); return r; };
    out.append(el('h2', null, 'What they see by themselves'), row('The board', f.open + (f.open === 1 ? ' open task, ' : ' open tasks, ') + f.done + ' done'), row('The project\'s files', f.files ? f.files + (f.files === 1 ? ' file' : ' files') : 'No files under Git yet'), row('Programs on this computer', f.programs.join(', ') || 'Not told. Turn it on under Settings, Engines.'));
    const g = el('details'); g.id = 'given'; g.append(el('summary', null, 'What they were given lately' + (data.given.length ? ' (' + data.given.length + ')' : '')), el('p', 'muted', data.given.length ? 'Long handovers show how much was cut from the log. Kept only on this computer; the newest 15 of each project. What else a program reads by itself is not seen here.' : 'Nothing yet. When an AI starts on a task or you chat with one, you see here what it was told.'));
    for (const x of data.given) { const d = el('details', 'one'), s = el('summary'), n = x.notes?.length || 0; s.append(el('b', null, x.to), document.createTextNode(' · ' + x.about + ' · ' + window.smia.clock(x.at) + ' · ' + (n ? n + (n === 1 ? ' note' : ' notes') : 'no notes') + (x.left?.length ? ', ' + x.left.length + ' left out' : ''))); d.append(s, ...(x.left?.length ? [el('p', 'muted', 'Left out: ' + x.left.join(', '))] : []), el('pre', null, x.text)); g.append(d); }
    if (data.given.length) { const b = el('div', 'btns'); b.append(button('Forget these', () => send({ scope: 'given' }, 'Forgotten.'))); g.append(b); } out.append(g);
    const told = (scope) => (data.places.find((p) => p.scope === scope).entries.some((e) => e.on && e.text) ? true : 'none'), mine = ai?.boards.find((b) => b.key === key), off = !ai || ai.settings.source === 'off' || !mine?.on, t = el('table', 'knows'), head = el('tr'), th = (s, scope) => { const c = el('th', null, s); c.scope = scope; return c; };
    head.append(th('', 'col'), th('Coordinator AI' + (off ? ' (off here)' : ''), 'col'), th('Claude and Codex', 'col')); const top = el('thead'), body = el('tbody'); top.append(head); t.append(top, body);
    for (const [what, a, b] of [['Coordinator\'s rules', true, false], ['Coordinator\'s wiki', data.settings?.wiki === false ? (data.wiki?.length ? true : 'none') : true, 'look'], ['About you', told('personal'), told('personal')], ['About ' + name(key), told('project'), told('project')], ['Tasks on the board', true, true], ['Names of the project\'s files', f.files ? true : 'none', true], ['What is inside the files', false, true], ['Programs on this computer', false, f.programs.length ? true : 'none'], ['AI memory', false, 'own']]) { const r = el('tr'); r.append(th(what, 'row')); for (const v of [a, b]) r.append(el('td', v && v !== 'none' ? 'yes' : 'no', v === 'own' ? 'Each its own' : v === 'look' ? 'When they look it up' : v === 'none' ? 'Nothing yet' : v ? '✓' : 'No')); body.append(r); }
    const wrap = el('div', 'scroll'); wrap.append(t); out.append(el('h2', null, 'Who knows what'), el('p', 'muted', 'The coordinator AI is the small one on this computer. It fills in thin tasks, picks the order and who does what, and checks results.' + (off ? ' It is not turned on for this project; see Coordinator AI in the left menu.' : '')), wrap);
    for (const [title, words, line] of [['What the coordinator AI starts with', data.small.text, 'First its job and rules, then what you wrote. Wiki pages that fit (those of this project first) and the task come after it. Nothing of it leaves this computer.'], ['What Claude and Codex start with', data.preview, 'Followed by the task. When there is not room for all, the notes that fit the task are chosen. It goes to the AI service they use.']]) { const d = el('details'); d.append(el('summary', null, title), el('p', 'muted', line), el('pre', null, words || 'Nothing yet.')); out.append(d); }
    const d = el('details'); d.append(el('summary', null, 'Where it is kept'), ...data.places.map((p) => el('p', 'muted', p.folder))); if (data.own.length) d.append(el('p', 'muted', 'Agent programs also read these by themselves: ' + data.own.join(', '))); out.append(d); return out;
  }
  function paint() {
    const held = box.contains(document.activeElement) ? document.activeElement : null, id = held?.id, caret = held?.selectionStart, top = box.scrollTop, opened = new Set([...box.querySelectorAll('details[open] > summary')].map((s) => s.textContent)); box.replaceChildren(page?.rule ? ruleEditor() : page?.wiki ? wikiEditor() : page ? editor() : view()); box.scrollTop = top;
    for (const s of box.querySelectorAll('summary')) if (opened.has(s.textContent)) s.parentNode.open = true;
    if (id && $(id)) { $(id).focus(); if (Number.isInteger(caret) && $(id).setSelectionRange) $(id).setSelectionRange(caret, caret); }
  }
  addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
  /// Another page hands over words to tell every AI; the owner reads them here and saves. list: the project identity
  /// the words were begun under, so they never land in a project that took the same name meanwhile.
  function draft(board, title, text, list) { if (dirty()) return false; key = board; last = window.smia.key(); if (data?.key !== board) data = null; page = { scope: 'project', list: list ?? window.smia.listOf?.(board), first: false, wasFirst: false, on: true, editable: true, title, text, was: { title: '', text: '' } }; say('Read it through and shorten it. Nobody is told before you press Save.'); const req = request(); get(req.address).then((d) => { if (req.current()) data = { ...d, key: board }; }).catch(() => {}); return true; }
  window.smia.context = { draft, load: () => { if (page) return paint(); say(''); return load(); } }; // an open text stays open until the owner leaves it
})();
