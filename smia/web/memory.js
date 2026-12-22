// AI memory in two plain parts: notes (what the AI learned) and rules (what it is asked to follow).
(function () {
  const { $, el, button, toggle, twice, get, post, clock } = window.smia, box = $('view-memory');
  const ALL = '*all', OUT = '*outside'; // two choices beside the projects
  let place = null, data = null, page = null, note = '', bad = false, find = '', asked = 0, last = null; // page: { kind: 'new' | 'note' | 'rule', file, title, text, was, stamp }
  const boards = () => window.smia.boards(), name = (k) => (boards().find((b) => b.key === k)?.label || k || '').replace(/ To-Do$/, ''), key = () => (place === ALL || place === OUT ? window.smia.key() : place);
  const dirty = () => Boolean(page) && (page.text !== page.was.text || page.title !== page.was.title || page.about !== page.was.about), say = (t, b) => { note = t; bad = Boolean(b); };
  const WHO = { claude: 'Rules for Claude', codex: 'Rules for Codex and other agents' }, whose = (r) => WHO[r.who] + (r.more ? ', ' + r.more : '');
  async function load() {
    const mine = ++asked, board = window.smia.key(); if (!board) { box.replaceChildren(el('h1', null, 'AI memory'), el('p', 'muted', 'Start a project first.')); return; }
    if (board !== last || (place !== ALL && place !== OUT && !boards().some((b) => b.key === place))) place = board; last = board; // opening another project shows its memory
    const k = key(); if (data?.key !== k) data = null; paint();
    try { const d = await get('/api/' + encodeURIComponent(k) + '/memory'); if (mine !== asked) return; data = { key: k, ...d }; if (place === OUT && !d.outside.length) place = board; } catch (e) { if (mine === asked) say(e.message, true); } paint();
  }
  async function send(body, done) { const k = page?.key || key(); say('Saving…'); paint(); try { const d = await post('/api/' + encodeURIComponent(k) + '/memory', body, page?.list); if (k === key()) data = { key: k, ...d }; say(done); return true; } catch (e) { say(e.message, true); return false; } finally { paint(); } }
  function open(p) { page = { ...p, key: key(), list: window.smia.listOf?.(key()), was: { title: p.title, text: p.text, about: p.about } }; say(''); paint(); (p.kind === 'new' ? $('memory-title') : $('memory-text')).focus(); box.scrollTop = 0; }
  let sure = 0; function back() { if (dirty() && Date.now() - sure > 4000) { sure = Date.now(); say('Not saved yet. Save, or press Back again to leave it.', true); paint(); return; } page = null; say(''); paint(); }
  const status = () => { const n = el('p', bad ? 'err' : 'muted', note); n.setAttribute('role', 'status'); return n; };

  function editor() {
    const p = page, out = el('div', 'narrow'), text = el('textarea', 'words'), b = el('div', 'btns'), here = place === ALL ? 'every project' : name(key()); text.id = 'memory-text'; text.value = p.text; text.addEventListener('input', () => { p.text = text.value; }); b.id = 'memory-buttons';
    if (p.kind === 'rule') { text.setAttribute('aria-label', whose(p)); text.placeholder = 'One rule on each line, for example:\nAnswer in Norwegian.\nAsk before you delete anything.'; out.append(el('h1', null, whose(p)), el('p', 'muted', (p.who === 'claude' ? 'Claude' : 'Codex and other agents') + (p.who === 'claude' ? ' reads' : ' read') + ' this at the start of every session in ' + here + '.')); }
    else {
      const t = el('input'); t.type = 'text'; t.id = 'memory-title'; t.maxLength = 100; t.placeholder = 'Title, for example: How we release'; t.setAttribute('aria-label', 'Title'); t.value = p.title; t.addEventListener('input', () => { p.title = t.value; }); text.setAttribute('aria-label', 'What to remember'); text.placeholder = 'What Claude should remember';
      out.append(el('h1', null, p.kind === 'new' ? 'New note for ' + here : 'Note'), t);
      // The line an agent sees first. When someone wrote it apart from the note, it must be put right apart too.
      if (p.own) { const a = el('input'), l = el('label', null, 'In one line. Claude reads this first, so keep it right too:'); a.type = 'text'; a.id = 'memory-about'; l.htmlFor = a.id; a.maxLength = 200; a.value = p.about; a.addEventListener('input', () => { p.about = a.value; }); out.append(l, a); }
    }
    b.append(button('Save', async () => { if (p.kind === 'note' && p.own && p.text !== p.was.text && p.about === p.was.about && p.warned !== p.text) { p.warned = p.text; say('You changed the note. Is the line above it still right? Change it, or press Save again to keep it.', true); paint(); $('memory-about').focus(); return; } const sent = { title: p.title, text: p.text, ...(p.own ? { about: p.about } : {}) }, ok = await send(p.kind === 'new' ? { action: 'new', ...sent } : { action: 'save', file: p.file, seen: p.stamp, ...sent }, 'Saved. The AI reads it from the next session.'); if (ok && page === p) { if (p.kind === 'new' && data.made) { p.kind = 'note'; p.file = data.made; } if (p.text === sent.text && p.title === sent.title && (!p.own || p.about === sent.about)) page = null; else { const d = data, now = [...d.notes, ...d.rules, ...d.everywhere, ...d.outside.flatMap((o) => o.notes)].find((x) => x.file === p.file); if (now) { p.stamp = now.stamp; p.was = { about: p.about, ...sent }; } else page = null; } paint(); } }, 'main'), button('Back', back));
    if (p.kind === 'note' && place !== OUT) { const all = button('Tell every AI', () => { if (dirty()) { say('Save it first.', true); paint(); return; } if (window.smia.context.draft(p.key, p.title, p.text, p.list)) { page = null; window.smia.go('context'); } else { say('A text on the Context page is not saved yet. Finish that first.', true); paint(); } }); all.title = 'Puts these words on the Context page, for you to read through and save'; b.append(all); }
    if (p.kind === 'note') {
      const others = boards().filter((x) => place === OUT || x.key !== place); if (others.length) { const to = el('select'); to.id = 'memory-to'; to.setAttribute('aria-label', 'Move to another project'); to.append(new Option('Move to…', '')); for (const x of others) to.append(new Option(name(x.key), 'move ' + x.key)); const g = el('optgroup'); g.label = 'Copy to'; for (const x of others) g.append(new Option('Copy to ' + name(x.key), 'copy ' + x.key)); to.append(g);
        to.addEventListener('change', async () => { const at = to.value.indexOf(' '), action = to.value.slice(0, at), k = to.value.slice(at + 1); if (at < 0) return; if (dirty()) { say('Save it first.', true); paint(); return; } if (await send({ action, file: p.file, seen: p.stamp, to: k }, (action === 'copy' ? 'Copied to ' : 'Moved to ') + name(k) + '.')) { page = null; paint(); } }); b.append(to); }
      b.append(twice('Remove', async () => { if (await send({ action: 'remove', file: p.file, seen: p.stamp }, 'Removed. You can bring it back for 30 days, under "Changed or removed lately".')) { page = null; paint(); } }));
    }
    out.append(text, b, status()); if (p.file) { const d = el('details'); d.append(el('summary', null, 'Where it is kept'), el('small', 'muted', p.file)); out.append(d); } return out;
  }
  const show = (n) => open({ kind: 'note', file: n.file, title: n.title, text: n.body, stamp: n.stamp, about: n.about, own: n.about !== n.body.replace(/\s+/g, ' ').trim().slice(0, 120) && n.about !== n.body.replace(/\s+/g, ' ').trim().slice(0, 200) });
  function cards(list) {
    // Every word must be there, in any order; a hit in the title counts most, then in the line about it.
    const q = find.toLowerCase().split(/\s+/).filter(Boolean), g = el('div', 'cards'), rank = (n) => { let sum = 0; for (const w of q) { const at = n.title.toLowerCase().includes(w) ? 9 : n.about.toLowerCase().includes(w) ? 4 : n.body.toLowerCase().includes(w) ? 1 : 0; if (!at) return 0; sum += at; } return sum || 1; }, shown = list.map((n) => [rank(n), n]).filter(([k]) => k).sort((a, b) => b[0] - a[0]).map(([, n]) => n);
    const hit = (n) => { if (!q.length || (n.title + ' ' + n.about).toLowerCase().includes(q[0])) return n.about; const at = n.body.toLowerCase().indexOf(q[0]); return at < 0 ? n.about : '…' + n.body.slice(Math.max(0, at - 50), at + 120).replace(/\s+/g, ' ') + '…'; };
    for (const n of shown) { const c = el('button', 'card'); c.type = 'button'; c.dataset.file = n.file; c.append(el('b', null, n.title), el('p', 'muted', hit(n)), el('small', 'muted', clock(n.at))); c.addEventListener('click', () => show(n)); g.append(c); }
    return shown.length ? g : el('p', 'muted', 'No note has those words.');
  }
  const search = (list) => { if (list.length < 4 && !find) return []; const i = el('input'); i.type = 'search'; i.id = 'memory-find'; i.placeholder = 'Find a note…'; i.setAttribute('aria-label', 'Find a note'); i.value = find; i.addEventListener('input', () => { find = i.value; paint(); }); return [i]; };
  const rules = (list) => list.map((r) => { const first = r.text.split('\n').map((l) => l.replace(/^[#*\-\s]+/, '').trim()).filter(Boolean), c = el('button', 'row'), d = el('div'); c.type = 'button'; c.disabled = Boolean(r.locked); d.append(el('b', null, whose(r)), el('p', 'muted', r.unread ? 'Not read now: the one below takes its place.' : r.locked ? 'It cannot be shown here: it is very big, or a link to a place outside the project.' : first.length ? first.slice(0, 2).join(' · ').slice(0, 160) : 'None yet')); c.append(d, el('span', 'tag', first.length ? 'Open' : 'Write')); c.addEventListener('click', () => open({ kind: 'rule', who: r.who, more: r.more, file: r.file, title: '', text: r.text, stamp: r.stamp })); return c; });

  /// Things to look at, one by one, each with what can be done about it.
  function look(list = data.look, notes = data.notes) {
    if (!list.length) return []; const out = [el('h2', null, list.length === 1 ? 'One thing to look at' : list.length + ' things to look at')], note = (f) => notes.find((n) => n.file === f), all = open.look ? list : list.slice(0, 3);
    for (const x of all) {
      const r = el('div', 'row'), d = el('div'), b = el('div', 'btns'), a = note(x.files[0]), two = note(x.files[1]), see = (n, t) => button(t || 'Open', () => show(n)), fix = (t) => button(t, () => send({ action: 'list', file: x.files[0] }, 'Done.')); let fine = true;
      const [head, line] = { alike: () => ['Two notes say nearly the same', a.title + ' · ' + two.title + '. Keep the right one and remove the other.'], unlisted: () => ['Claude may not find this note', a.title + '. It is not in the list Claude reads first.'], gone: () => { fine = false; return ['A note in Claude\'s list is gone', x.name]; }, late: () => ['The list of notes is too long', 'Claude reads only the start of it by itself. ' + (x.count === 1 ? 'One note comes' : x.count + ' notes come') + ' after that. Remove or join some.'], unreadable: () => ['A note cannot be shown here', x.name + ' is very big or cannot be read.'], long: () => ['The rules for Codex are too long', 'Codex reads only the first part. Shorten them.'] }[x.kind]();
      d.append(el('b', null, head), el('p', 'muted', line)); if (x.kind === 'alike') b.append(see(a, 'Open the first'), see(two, 'Open the second')); if (x.kind === 'unlisted') b.append(fix('Put it in the list'), see(a)); if (x.kind === 'gone') b.append(fix('Take it out of the list')); if (fine) b.append(button('It is fine', () => send({ action: 'fine', id: x.id }, 'You are not asked about this again, unless it changes.'))); d.append(b); r.append(d); out.push(r);
    }
    if (list.length > all.length) { const b = el('div', 'btns'); b.append(button('Show all ' + list.length, () => { open.look = true; paint(); })); out.push(b); } return out;
  }
  function past() {
    const list = data.earlier.filter((e) => (place === ALL) === data.everywhere.some((r) => r.file === e.file)), out = el('details'); if (!list.length) return []; out.id = 'memory-past'; out.append(el('summary', null, 'Changed or removed lately (' + list.length + ')'), el('p', 'muted', 'How it was before you changed it here. Kept for 30 days, only on this computer.'));
    for (const e of list) { const r = el('div', 'row'), d = el('div'), b = el('div', 'btns'), w = el('details'); w.append(el('summary', null, 'See the words'), el('pre', 'shownfile', e.text)); d.append(el('b', null, e.title || 'Rules'), el('p', 'muted', e.what + ' ' + clock(e.at)), w); b.append(button('Bring it back', () => send({ action: 'back', id: e.id }, 'It is back.')), twice('Delete for good', () => send({ action: 'forget', id: e.id }, 'Deleted.'))); d.append(b); r.append(d); out.append(r); } return [out];
  }
  function view() {
    const out = el('div', 'narrow'), where = el('div', 'where'), pick = el('select'), many = data?.outside.reduce((n, o) => n + o.notes.length, 0) || 0; pick.id = 'memory-project';
    const mine = el('optgroup'); mine.label = 'Projects'; for (const b of boards()) mine.append(new Option(name(b.key), b.key)); pick.append(mine, new Option('Every project', ALL)); if (many || place === OUT) pick.append(new Option('Outside projects' + (many ? ' (' + many + ')' : ''), OUT)); pick.value = place;
    pick.addEventListener('change', () => { place = pick.value; find = ''; say(''); load(); }); const l = el('label', null, 'Show memory for'); l.htmlFor = 'memory-project'; where.append(l, pick);
    out.append(el('h1', null, 'AI memory'), el('p', 'muted', 'What the AI remembers from one session to the next. Each project has its own.'), where, status());
    if (!data) { out.append(el('p', 'muted', 'Loading…')); return out; }
    if (place === OUT) {
      out.append(el('p', 'muted', 'Claude noted these while it worked in a folder that is not a project, and uses them only there. Open one to move it to the project it belongs to.')); const all = data.outside.flatMap((o) => o.notes); out.append(...look(data.outside.flatMap((o) => o.look), all), ...search(all));
      for (const o of data.outside) { if (data.outside.length > 1) out.append(el('h2', null, o.folder.split(/[\\/]/).at(-1))); out.append(cards(o.notes)); } return out;
    }
    if (place !== ALL) {
      out.append(...look());
      const head = el('div', 'headline'), b = el('div', 'btns'), fresh = () => open({ kind: 'new', title: '', text: '' }); head.append(el('h2', null, 'Notes' + (data.notes.length ? ' (' + data.notes.length + ')' : ''))); if (data.notes.length) { b.append(button('+ New note', fresh)); head.append(b); }
      out.append(head, el('p', 'muted', 'Things to know about ' + name(place) + '. Claude writes them as it learns, and you can too.'));
      if (data.notes.length) out.append(...search(data.notes), cards(data.notes)); else { const n = el('div', 'none'), c = el('div', 'btns'); n.append(el('p', 'muted', 'No notes yet.')); c.append(button('Write the first one', fresh, 'main')); n.append(c); out.append(n); }
    }
    out.append(el('h2', null, 'Rules'), el('p', 'muted', place === ALL ? 'Read at the start of every session, in every project. An AI nearly always follows them, but they are no lock.' : 'Read at the start of every session in ' + name(place) + '. For rules that count everywhere, choose "Every project" above.'), ...rules(place === ALL ? data.everywhere : data.rules));
    if (place !== ALL) { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, 'Let Claude use notes here'), el('p', 'muted', 'Off: it neither reads nor writes notes in this project. Nothing is removed.')); r.append(d, toggle(data.takesNotes ? 'On' : 'Off', data.takesNotes, (on) => send({ action: 'notes', on }, on ? 'Claude uses notes here again, from the next session.' : 'Claude uses no notes here, from the next session.'))); out.append(el('h2', null, 'Setting'), r); }
    if (place === ALL && data.codex.length) { out.append(el('h2', null, 'What Codex noted by itself'), el('p', 'muted', 'From all projects together. Codex keeps these in order itself, so here you can only read them.')); for (const n of data.codex) { const x = el('details', 'one'); x.append(el('summary', null, n.title + ' · ' + clock(n.at)), el('pre', 'shownfile', n.text)); out.append(x); } }
    out.append(...past());
    const d = el('details'); d.append(el('summary', null, 'What is not shown here'), el('p', 'muted', (data.codex.length ? '' : 'Codex has no notes of its own that can be shown on this computer. ') + 'To tell something to every AI, also the coordinator and the background workers, use Context in the left menu.')); out.append(d); return out;
  }
  function paint() {
    const held = box.contains(document.activeElement) ? document.activeElement : null, id = held?.id, caret = held?.selectionStart, top = box.scrollTop; box.replaceChildren(page ? editor() : view()); box.scrollTop = top;
    if (id && $(id)) { $(id).focus(); if (Number.isInteger(caret) && $(id).setSelectionRange) $(id).setSelectionRange(caret, caret); }
  }
  addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
  window.smia.memory = { load: () => { if (page) return paint(); say(''); return load(); } }; // an open note stays open until the owner leaves it
})();
