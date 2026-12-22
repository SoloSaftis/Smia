// The coordinator's own place: not part of a project. Its rules for every project, its budget, its own wiki (the
// offline handbook), how big its start is, and a reset that can be undone for 30 days.
(function () {
  const { $, el, button, twice, get, post } = window.smia, box = $('view-coordinator');
  let data = null, book = null, page = null, note = '', bad = false, asked = 0, bookAsk = 0; // book: { q, kind, hidden, data, one }; page: an open editor
  const say = (t, b) => { note = t; bad = Boolean(b); }, status = () => { const n = el('p', bad ? 'err' : 'muted', note); n.setAttribute('role', 'status'); return n; };
  const fmt = (n) => Number(n || 0).toLocaleString(), dirty = () => Boolean(page) && (page.text !== page.was.text || page.title !== page.was.title);
  async function load() { const mine = ++asked; try { const d = await get('/api/coordinator'); if (mine === asked) data = d; } catch (e) { if (mine === asked) say(e.message, true); } paint(); if (!book) openBook('', '', false, true); }
  async function send(body, done) { say('Saving…'); paint(); try { data = await post('/api/coordinator', body); say(done); return data; } catch (e) { say(e.message, true); return null; } finally { paint(); } }
  let sure = 0; function back() { if (dirty() && Date.now() - sure > 4000) { sure = Date.now(); say('Not saved yet. Save, or press Back again to leave it.', true); paint(); return; } page = null; say(''); paint(); }

  // ---- Its rules for every project
  function ruleEditor() {
    const p = page, out = el('div', 'narrow'), text = el('textarea', 'words'), b = el('div', 'btns'), left = el('small', 'muted'), count = () => { left.textContent = p.text.trim().length + ' of 1,500 characters'; }; text.id = 'coordinator-text'; text.value = p.text; text.setAttribute('aria-label', 'Rules'); text.placeholder = 'One rule on each line, for example:\nBugs come before new features.\nAlways send a scout first in the video code.'; text.addEventListener('input', () => { p.text = text.value; count(); }); count();
    b.append(button('Save', async () => { const sent = p.text; if (!await send({ action: 'rules', text: sent, seen: p.seen }, 'Saved. The coordinator follows them from its next question.') || page !== p) return; page = null; paint(); }, 'main'), button('Back', back));
    out.append(el('h1', null, 'Coordinator\'s rules for every project'), el('p', 'muted', 'It is a small AI: a few short, clear rules work best, one on each line. A project\'s own rules are on its Context page and weigh more.'), text, left, b, status()); return out;
  }
  // ---- Its own wiki: the handbook
  async function openBook(q, kind, hidden, quiet) {
    book = { q: q || '', kind: kind || '', hidden: Boolean(hidden), data: book?.data || null, one: null }; const mine = ++bookAsk; if (!quiet) paint();
    try { const d = await get('/api/handbook?' + new URLSearchParams({ ...(book.q ? { q: book.q } : {}), ...(book.kind ? { kind: book.kind } : {}), ...(book.hidden ? { hidden: '1' } : {}) })); if (mine === bookAsk && book) book.data = d; } catch (e) { if (mine === bookAsk) say(e.message, true); } paint();
  }
  async function onePage(id) { const mine = ++bookAsk; try { const d = await get('/api/handbook?' + new URLSearchParams({ id })); if (mine !== bookAsk || !book) return; book.data = { ...book.data, ...d, list: book.data?.list }; book.one = d.page; } catch (e) { say(e.message, true); } paint(); box.scrollTop = 0; }
  async function bookSend(body, done) { say('Saving…'); paint(); try { const d = await post('/api/handbook', body); say(done); return d; } catch (e) { say(e.message, true); return null; } finally { paint(); } }
  function ownPage(p) { page = { book: true, id: p?.id, seen: p?.stamp, title: p?.title || '', text: p?.text || '', was: { title: p?.title || '', text: p?.text || '' } }; say(''); paint(); $(p ? 'coordinator-text' : 'coordinator-title').focus(); box.scrollTop = 0; }
  function bookEditor() {
    const p = page, out = el('div', 'narrow'), t = el('input'), text = el('textarea', 'words'), b = el('div', 'btns'); t.type = 'text'; t.id = 'coordinator-title'; t.maxLength = 100; t.placeholder = 'Title, for example: Which agent for the video code'; t.setAttribute('aria-label', 'Title'); t.value = p.title; t.addEventListener('input', () => { p.title = t.value; }); text.id = 'coordinator-text'; text.value = p.text; text.setAttribute('aria-label', 'Text'); text.placeholder = 'What works best, when to use it and when not to. Use the words your tasks use, so it is found.'; text.addEventListener('input', () => { p.text = text.value; });
    b.append(button('Save', async () => { const d = await bookSend({ action: 'save', id: p.id, seen: p.seen, title: p.title, text: p.text }, 'Saved. The coordinator finds it from its next question.'); if (d && page === p) { page = null; openBook('', 'own'); } }, 'main'), button('Back', back)); if (p.id) b.append(twice('Remove', async () => { if (await bookSend({ action: 'remove', id: p.id, seen: p.seen }, 'Removed. You can bring it back below for 30 days.')) { page = null; openBook('', 'own'); } }));
    out.append(el('h1', null, p.id ? 'Your page' : 'New page in the coordinator\'s wiki'), t, text, b, status()); return out;
  }
  function shown() {
    const p = book.one, d = book.data, out = el('div', 'narrow'), top = el('div', 'btns'), x = el('div', 'said'), h = el('div', 'headline');
    top.append(button('Back', () => { say(''); openBook(book.q, book.kind, book.hidden); }));
    if (p.kind === 'own') top.append(button('Change', () => ownPage(p)));
    else top.append(button(p.hidden ? 'Show to the AIs again' : 'Hide from the AIs', async () => { const r = await bookSend({ action: p.hidden ? 'unhide' : 'hide', id: p.id }, p.hidden ? 'The AIs get it again.' : 'Hidden: kept here, but no AI gets it.'); if (r && book) { book.one = r.page; book.data = { ...book.data, hidden: r.hidden }; paint(); } }));
    h.append(el('h1', null, p.title)); if (p.hidden) h.append(el('span', 'tag', 'Hidden')); if (['skill', 'plugin', 'mcp'].includes(p.kind)) h.append(el('span', p.ready ? 'tag good' : 'tag', p.ready ? 'Ready here' : 'Not connected'));
    for (const l of p.text.split('\n')) if (l.trim()) x.append(el('p', null, l));
    out.append(top, h, el('p', 'muted', d.kinds[p.kind] + ' · ' + p.from), x, status()); return out;
  }
  function wiki() {
    const out = [], d = book?.data, top = el('div', 'btns'), find = el('input');
    top.append(button('+ Add your own page', () => ownPage()), button('Look again at this computer', async () => { say('Looking at your plugins, skills and servers. This can take half a minute…'); paint(); try { const n = await post('/api/handbook', { action: 'update' }); say('Up to date: ' + n.total + ' pages.'); } catch (e) { say(e.message, true); } openBook(book?.q, book?.kind, book?.hidden); }));
    find.type = 'search'; find.id = 'book-find'; find.placeholder = 'Look something up, for example: pdf form, flaky test, which agent'; find.setAttribute('aria-label', 'Look something up in the coordinator\'s wiki'); find.value = book?.q || ''; let wait = 0; find.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => openBook(find.value, book?.kind), 250); });
    out.push(el('h2', null, 'Its own wiki'), el('p', 'muted', 'An offline book about agents, skills, plugins and MCP servers, and how to use them best. The coordinator looks things up here for each task, after a project\'s own wiki. Pages that came with Smia can be hidden; your own can be changed and removed.'), top, find);
    if (!d) { out.push(el('p', 'muted', 'Loading…')); return out; }
    const chips = el('div', 'chips'); for (const [k, n] of [['', 'All'], ...Object.entries(d.kinds)]) { const b = button(n + ' ' + (k ? d.counts[k] : d.total), () => openBook(book.q, book.kind === k ? '' : k)); b.setAttribute('aria-pressed', String(book.kind === k && !book.hidden)); chips.append(b); }
    if (d.hidden) { const b = button('Hidden ' + d.hidden, () => openBook('', '', !book.hidden)); b.setAttribute('aria-pressed', String(book.hidden)); chips.append(b); } out.push(chips);
    if (!book.q && !book.kind && !book.hidden) out.push(el('p', 'muted', d.at ? 'This computer was last looked at ' + window.smia.clock(d.at) + '. Pages about Docker\'s catalog came with Smia.' : 'Press "Look again at this computer" to add your own skills, plugins and servers.'));
    else if (!d.list?.length) out.push(el('p', 'muted', book.kind === 'own' && !book.q ? 'You have no pages of your own yet.' : 'Nothing about that. Try other words.'));
    const g = el('div', 'cards'); for (const p of d.list || []) { const c = el('button', 'card'); c.type = 'button'; c.append(el('b', null, p.title), el('p', 'muted', p.about), el('small', 'muted', d.kinds[p.kind] + (p.hidden ? ' · Hidden' : '') + (['skill', 'plugin', 'mcp'].includes(p.kind) ? (p.ready ? ' · Ready here' : ' · Not connected') : ''))); c.addEventListener('click', () => onePage(p.id)); g.append(c); } out.push(g);
    if (d.removed?.length) { const r = el('details'); r.id = 'removed-pages'; r.append(el('summary', null, 'Removed pages (' + d.removed.length + ')'), el('p', 'muted', 'Your own pages removed in the last 30 days.')); for (const x of d.removed) { const row = el('div', 'row'), t = el('div'); t.append(el('b', null, x.title), el('p', 'muted', 'Removed ' + window.smia.clock(x.at))); row.append(t, button('Bring back', async () => { if (await bookSend({ action: 'restore', id: x.file }, 'Back in the wiki.')) openBook(book.q, book.kind, book.hidden, true); })); r.append(row); } out.push(r); }
    return out;
  }
  // ---- The page
  const number = (label, id, value, min, max, fn) => { const i = el('input'); i.type = 'number'; i.id = id; i.min = min; i.max = max; i.step = 100; i.value = value; i.setAttribute('aria-label', label); i.addEventListener('change', () => { const v = Number(i.value); if (Number.isInteger(v) && v >= min && v <= max) fn(v); else { say('A whole number from ' + min.toLocaleString() + ' to ' + max.toLocaleString(), true); paint(); } }); return i; };
  const option = (title, line, control) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, title), el('p', 'muted', line)); r.append(d, control); return r; };
  function view() {
    const out = el('div', 'narrow'); out.append(el('h1', null, 'Coordinator'), el('p', 'muted', 'The small AI on this computer that manages your projects: it fills in thin tasks, picks the order and who does what, and checks results. It is not part of a project. Which model it uses is under Coordinator AI.'), status());
    if (!data) { out.append(el('p', 'muted', 'Loading…')); return out; }
    const r = data.rules, c = el('button', 'row'), d = el('div'); c.type = 'button'; c.id = 'open-coordinator-rules'; d.append(el('b', null, 'Your rules in every project'), el('p', 'muted', r.text ? r.text.split('\n').filter(Boolean).slice(0, 3).join(' · ').slice(0, 220) : 'None yet')); c.append(d, el('span', 'tag', r.text ? 'Open' : 'Write'));
    c.addEventListener('click', () => { page = { rule: true, title: '', text: r.text, seen: r.stamp, was: { title: '', text: r.text } }; say(''); paint(); $('coordinator-text').focus(); });
    const s = data.settings, p = data.prompt;
    out.append(el('h2', null, 'Its rules'), c, el('h2', null, 'Its budget'),
      option('Your notes in a project', 'Characters of your notes it gets in each project, unless the project chose otherwise. Default 2,500.', number('Characters of notes for the coordinator', 'set-notes', s.notes, 500, 12000, (v) => send({ action: 'settings', settings: { notes: v } }, 'Saved.'))),
      option('Wiki pages', 'Characters of wiki pages that fit the task, the project\'s own first. 0: none. Default 1,100.', number('Characters of wiki pages for the coordinator', 'set-wiki', s.wiki, 0, 4000, (v) => send({ action: 'settings', settings: { wiki: v } }, 'Saved.'))),
      option('How big its start is', 'Its job and your rules for every project: ' + fmt(p.chars) + ' characters, ' + (p.how === 'real' ? fmt(p.tokens) + ' tokens, counted by its own model.' : 'about ' + fmt(p.tokens) + ' tokens (an estimate; counted for real while its model runs).') + ' A project adds its notes, rules, board and wiki: see its Context page.', el('span')));
    out.append(...wiki());
    const b = el('div', 'btns'); b.append(twice('Reset coordinator', () => send({ action: 'reset' }, 'Reset: no rules for every project, the budgets as they come and no hidden pages. Undo it below for 30 days.')));
    out.append(el('h2', null, 'Start over'), el('p', 'muted', 'Empties its rules for every project, puts its budgets back and shows every hidden page again. Your own wiki pages and the projects stay as they are. A restore point is kept first.'), b);
    for (const x of data.restore || []) { const row = el('div', 'row'), t = el('div'); t.append(el('b', null, 'Reset of ' + window.smia.clock(x.at)), el('p', 'muted', 'Brings back its rules, budgets and hidden pages as they were then.')); row.append(t, twice('Undo reset', async () => { if (await send({ action: 'restore', id: x.id }, 'Back as it was before that reset.')) openBook(book?.q, book?.kind, false, true); })); out.append(row); }
    return out;
  }
  function paint() {
    const held = box.contains(document.activeElement) ? document.activeElement : null, id = held?.id, caret = held?.selectionStart, top = box.scrollTop;
    box.replaceChildren(page?.rule ? ruleEditor() : page?.book ? bookEditor() : book?.one ? shown() : view()); box.scrollTop = top;
    if (id && $(id)) { $(id).focus(); if (Number.isInteger(caret) && $(id).setSelectionRange) $(id).setSelectionRange(caret, caret); }
  }
  addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
  window.smia.coordinator = { load: () => { if (page) return paint(); say(''); return load(); } };
})();
