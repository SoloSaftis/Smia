// Each assistant has its own conversation. Job details keep the files, approvals and reports for that job.
(function () {
  const { $, el, button, toggle, twice, get, post, clock, remember, recall } = window.smia, box = $('view-helpers');
  let all, data = null, form = null, note = '', bad = false, busy = false, open = {}, shown = '';
  const AI = window.smia.ais.names, WHEN = { hand: 'By hand', hour: 'Every hour', day: 'Every day', workday: 'Every workday', week: 'Once a week', month: 'The first of the month' }, DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const blank = { name: '', job: '', engine: 'local', box: '', when: 'hand', at: '08:00', on: true, minutes: 10, mail: null, folder: '', access: 'read', internet: false, weekday: 1, quiet: false, knows: false, open: false, daily: 60 };
  const say = (t, b) => { note = t; bad = Boolean(b); };
  async function load() {
    const previous = data;
    try {
      const next = await get('/api/helpers');
      if (previous !== data) return;
      receive(next);
      checkReply();
    } catch (e) { if (!data) say(e.message, true); }
    window.smia.repaint();
    if (window.smia.showing('helpers') && !form) paint();
  }
  async function act(body, done) { if (busy) return false; busy = true; say('…'); paint(true); try { const r = await post('/api/helpers', { assistant: owner || undefined, ...body }); if (r.helpers) receive(r); say(r.ok || done || ''); return true; } catch (e) { say(e.message, true); return false; } finally { busy = false; paint(true); window.smia.repaint(); } }
  const waiting = (h) => h.runs.reduce((n, r) => n + (r.end && r.changes ? r.changes.filter((c) => c.state === 'waits').length : 0), 0);
  const unread = (r) => r.end && !r.seen && !r.nothing;
  const unseen = (h) => h.runs.filter(unread).length;
  const asking = h => h.design && h.design.answers.length < h.design.questions.length;
  const approval = (h) => h.pending || h.offer || h.needsFood || h.needsMail;
  const foodJob = (h) => h.food || h.foodSetup || h.needsFood;
  const mailJob = (h) => h.mail || h.needsMail;
  const priority = (h) => foodJob(h) ? 0 : mailJob(h) ? 1 : 2;
  const ordered = (helpers) => [...helpers].sort((a, b) => priority(a) - priority(b));
  const hasNews = (h) => Boolean(unseen(h) || waiting(h) || approval(h) || asking(h) || h.foodSetup);
  const jobName = (h) => foodJob(h) ? 'Food' : mailJob(h) ? 'Mail' : h.name;
  function tabs({ assistant, helpers }, last, read) {
    const reply = assistant.runs.find((r) => r.end)?.id;
    // The top row is the assistant's own: Talk, Jobs, Settings. Each job (Food, Mail…) opens inside Jobs.
    const jobs = ordered(helpers).map((h) => ({ id: h.id, name: jobName(h), dot: hasNews(h) }));
    const items = [
      { id: 'talk', name: 'Talk', dot: Boolean(assistant.question || helpers.some(asking) || helpers.some(approval) || (reply && reply !== read)) },
      { id: 'all', name: 'Jobs', dot: jobs.some((j) => j.dot) }, { id: 'settings', name: 'Settings', dot: false }
    ];
    const plan = helpers.find((h) => h.food && h.page)?.id;
    const selected = items.some((t) => t.id === last) || jobs.some((j) => j.id === last) ? last : plan || 'talk';
    return { items, jobs, selected, reply, plan };
  }
  const field = (title, hint, ...c) => { const l = el(c.length > 1 ? 'div' : 'label', 'f'); l.append(el('b', null, title)); if (hint) l.append(el('small', 'muted', hint)); if (c.length > 1) { const d = el('div', 'line2'); d.append(...c); l.append(d); } else l.append(c[0]); return l; };
  const input = (key, hint, of = form.h, type = 'text') => { const i = el('input'); i.type = type; i.id = 'helper-' + key; i.placeholder = hint; i.setAttribute('aria-label', hint); i.value = of[key] ?? ''; i.addEventListener('input', () => { of[key] = type === 'number' ? Number(i.value) : i.value; }); return i; };
  const choose = (key, options, of = form.h) => { const s = el('select'); s.id = 'helper-' + key; s.setAttribute('aria-label', key); for (const [v, n] of options) s.append(new Option(n, v)); s.value = of[key]; s.addEventListener('change', () => { of[key] = s.value; paint(true); }); return s; };
  const sw = (key, on, fn) => { const t = toggle(on ? 'On' : 'Off', on, (v) => { fn(v); paint(true); }); t.id = 'helper-' + key; return t; };
  const row = (title, line, ...ends) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, title), el('p', 'muted', line)); r.append(d, ...window.smia.named(title, ...ends)); return r; };
  function edit(h, lend, password = '') { form = { id: h.id, had: h.hasPassword, password, lend: lend || Boolean(h.folder), h: structuredClone({ ...blank, ...h, engine: data.assistant.engine }) }; say(''); paint(true); $('helper-name').focus(); }
  function schedule(h) {
    const fields = [choose('when', Object.entries(WHEN), h)];
    if (h.when === 'week') {
      const week = el('select'); week.id = 'helper-weekday'; week.setAttribute('aria-label', 'Day');
      DAYS.forEach((n, i) => week.append(new Option(n, String(i))));
      week.value = String(h.weekday);
      week.addEventListener('change', () => { h.weekday = Number(week.value); });
      fields.push(week);
    }
    if (CLOCK.includes(h.when)) fields.push(input('at', 'Time', h, 'time'));
    return field('When', '', ...fields);
  }
  function settingsOf(h) {
    const result = { ...h };
    for (const key of ['runs', 'hasPassword', 'busy', 'work', 'next', 'knows', 'used', 'waiting', 'modelName', 'page', 'pending']) delete result[key];
    return result;
  }
  function paintForm(page) {
    const h = form.h, local = h.engine === 'local'; page.append(el('h1', null, form.id ? h.name : 'New job'));
    const job = el('textarea'); job.id = 'helper-job'; job.rows = 5; job.value = h.job; job.addEventListener('input', () => { h.job = job.value; }); job.setAttribute('aria-label', 'What it should do');
    page.append(field('Name', '', input('name', 'Name')), field('What should it do?', 'In your own words, as to a person. It works alone and gives you a short report.', job));
    page.append(schedule(h));
    if (h.privateWords && h.internet && h.tasks?.length) {
      page.append(el('b', null, 'Check these tasks before allowing internet access.'), ...h.tasks.map((t) => el('pre', 'assistant-text', t.job)));
    }
    if (h.when !== 'hand' || h.tasks?.length) page.append(row('Only tell me when there is something new', 'When nothing has changed, it stays silent. Mistakes always show.', sw('quiet', h.quiet, (v) => { h.quiet = v; })));
    page.append(el('h2', null, 'What it may reach'));
    page.append(row('My mail', 'Reads it without marking anything as read. It can never send, move or delete.', sw('mail', Boolean(h.mail), (v) => { h.mail = v ? { host: '', port: 993, user: '', drafts: true } : null; })));
    if (h.mail) {
      const m = h.mail, inner = el('div', 'inner'), pass = el('input'); pass.type = 'password'; pass.id = 'helper-password'; pass.autocomplete = 'off'; pass.placeholder = form.had ? 'Saved; empty keeps it' : 'Password'; pass.setAttribute('aria-label', 'Password'); pass.value = form.password; pass.addEventListener('input', () => { form.password = pass.value; });
      const fill = (host, port) => () => { if (m.host !== host) form.password = ''; m.host = host; m.port = port; paint(true); }, chips = el('div', 'chips'); for (const [n, a, p] of [['Proton Mail Bridge', '127.0.0.1', 1143], ['Gmail', 'imap.gmail.com', 993], ['iCloud', 'imap.mail.me.com', 993], ['Fastmail', 'imap.fastmail.com', 993]]) chips.append(button(n, fill(a, p)));
      inner.append(chips, field('Mail server and port', '', input('host', 'imap.example.com', m), input('port', 'Port', m, 'number')), field('Name there', '', input('user', 'you@example.com', m)), field('Password', m.host === '127.0.0.1' ? 'The one Proton Mail Bridge shows for your mailbox, not your Proton password. Bridge has to run.' : 'Make an app password at your mail service; your normal one often does not work, and an app password can be withdrawn.', pass), el('small', 'muted', 'Kept on this computer in a file only you can read. The AI never sees it.'), local ? row('Drafts', 'The local AI cannot save drafts. It tells you which mail needs an answer.') : row('May save drafts', 'Answers land in your Drafts folder.', sw('drafts', m.drafts, (v) => { m.drafts = v; }))); page.append(inner);
    }
    {
      page.append(row('One folder', 'The only files of yours it sees.', sw('lend', form.lend, (v) => { form.lend = v; if (!v) h.folder = ''; })));
      if (form.lend) { const inner = el('div', 'inner'); inner.append(field('Folder', 'It is called /folder in the assistant\'s own world.', input('folder', 'Full path of the folder'), button('Choose…', async () => { try { const r = await post('/api/choose', { title: 'Choose the folder for your assistant' }); if (r.folder) { form.h.folder = r.folder; paint(true); } } catch (e) { say(e.message, true); } }), choose('access', [['read', 'May only read'], ['ask', 'May change, you approve'], ['write', 'May change at once']]))); page.append(inner); }
      page.append(row('The internet', 'To search and to read public pages. It cannot reach your home network.', sw('internet', h.internet, (v) => { h.internet = v; })));
      if (h.internet && h.knows && !h.mail && !form.lend) page.append(row('It may remember private things', 'It had your mail, files or notes before. With the internet on, it must start with an empty memory.', sw('fresh', Boolean(h.fresh), (v) => { h.fresh = v; })));
      // Private things and the internet never go together; there is nothing to accept here, only one to turn off.
      if (h.design && h.internet) page.append(el('p', 'muted', 'Internet jobs cannot use private mail or folders.'));
      else if (h.internet && (h.mail || form.lend || (h.knows && !h.fresh))) { const l = el('div', 'row warn'), d = el('div'); d.append(el('b', null, 'Turn one off'), el('p', 'muted', 'A job cannot have both your private things and the internet: a mail or page made to trick it could make it send them out. Keep mail and folders in one job and the internet in another.')); l.append(d); page.append(l); }
    }
    const more = el('details'); more.open = Boolean(form.more); more.addEventListener('toggle', () => { form.more = more.open; }); more.append(el('summary', null, 'More'), field('Stop it after so many minutes', '', input('minutes', 'Minutes', h, 'number')), field('Most minutes a day by itself', 'Then it waits until tomorrow. Runs you start yourself always go.', input('daily', 'Minutes a day', h, 'number'))); if (h.internet) more.append(row('Full network', 'For jobs that must install or download with their own programs. It can then reach your home network too.', sw('open', h.open, (v) => { h.open = v; }))); page.append(more);
    const b = el('div', 'btns'); b.append(button(h.privateWords && h.internet ? 'Yes, look it up' : 'Save', async () => { const s = { ...settingsOf(h), folder: form.lend ? h.folder : '' }; if (form.lend && !s.folder) { say('Give the folder, or turn it off', true); paint(true); return; } const mail = s.mail, f = form; if (await act({ action: 'save', id: f.id, seen: h.changed, helper: s, password: f.password }, 'Saved.')) { const id = f.id ?? data.id; form = null; enter(id); if (mail && f.password) { await act({ action: 'check', id }); } } }, 'main'), button('Cancel', () => { form = null; say(''); paint(true); }));
    page.append(b);
  }
  const CLOCK = ['day', 'workday', 'week', 'month'], ago = (h) => { const d = new Date(h.next), days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 864e5), t = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return (days === 0 ? 'today' : days === 1 ? 'tomorrow' : days < 7 ? DAYS[d.getDay()] : d.toLocaleDateString()) + (h.when === 'hour' ? ' at ' + t : ''); };
  /// What it can and cannot do, in words.
  const reach = (h) => { const can = [h.mail && (h.mail.drafts ? 'reads your mail and saves drafts' : 'reads your mail'), h.folder && (h.access === 'write' ? 'changes files in one folder' : h.access === 'ask' ? 'suggests changes in one folder for your yes' : 'reads one folder'), h.internet && (h.open ? 'uses the internet and your home network' : 'reads the internet')].filter(Boolean), not = [!h.mail && !h.folder && 'see your mail or files', !h.internet && 'reach the internet', h.mail && 'send mail'].filter(Boolean), join = (l, w) => l.length > 1 ? l.slice(0, -1).join(', ') + ' ' + w + ' ' + l.at(-1) : l[0], s = (t) => t[0].toUpperCase() + t.slice(1) + '. '; return (can.length ? s(join(can, 'and')) : '') + (not.length ? 'Cannot ' + join(not, 'or') + '.' : ''); };
  /// The way out of the usual troubles.
  const BUSY = /at capacity|overloaded|rate.?limit|too many requests|\b(429|503|529)\b/i, USED = /usage limit|quota|out of credits/i, told = (e) => (BUSY.test(e) ? 'The AI has too much to do right now. Try again in a few minutes.' : USED.test(e) ? 'Your plan\'s share for now is used up. Try later, or choose another AI under Change.' : e);
  function gone(h) {
    const b = twice('Delete', async () => {
      const inRoutine = at === h.id;
      if (await act({ action: 'remove', id: h.id }, h.name + ' is deleted.') && inRoutine) enter('all');
    });
    b.setAttribute('aria-label', 'Delete ' + h.name + ' and its tasks. Press twice to confirm.');
    return b;
  }
  const repair = (e, h, task) => (BUSY.test(e) && !h.busy ? button('Try again', () => act({ action: 'run', id: h.id, task })) : /password|mail server|mailbox|Mail could not/i.test(e) ? button('Check the mail settings', () => edit(h)) : /Podman|Docker|container/i.test(e) ? button('See what is installed', () => window.smia.settings.open('engines')) : /not found on this computer|log ?in|sign|auth|the key|Connections/i.test(e) ? button('Connect the AI', () => window.smia.settings.open('connect')) : /minutes, so it was stopped/.test(e) ? button('Give it more time', () => { edit(h); form.more = true; paint(true); }) : null);
  const rich = (text) => window.smia.rich?.(text) || el('p', 'assistant-text', text);
  const STEP = { run: 'Worked in its closed room', mail_list: 'Looked through your mail', mail_read: 'Read a mail', mail_draft: 'Saved a draft', web_get: 'Read a page', WebSearch: 'Searched the web' }, plainly = (t) => STEP[t.match(/(?:helper(?:: |__)|^)(\w+)/)?.[1]] || t;
  // A running job's newest step, sent by the server as an AG-UI ACTIVITY_SNAPSHOT; anything else is ignored.
  const progress = (h) => { const a = h?.busy && h.activity; return a?.type === 'ACTIVITY_SNAPSHOT' && a.activityType === 'progress' && typeof a.content?.text === 'string' && a.content.text ? plainly(a.content.text) : ''; };
  // What it wants to change in the folder: look at each, then yes or no.
  const WHAT = { new: 'New', changed: 'Changed', removed: 'Remove' }, DONE = { done: 'Done', no: 'Not done', held: 'Left alone', back: 'Taken back' }, shownText = new Map();
  // The files looked at last, and never more than about two million characters: older ones are read again when opened.
  function keepText(key, text) { shownText.delete(key); shownText.set(key, text); let size = 0; for (const [k, t] of [...shownText].reverse()) { size += t?.length || 0; if (size > 2e6 && k !== key) shownText.delete(k); } while (shownText.size > 40) shownText.delete(shownText.keys().next().value); }
  function wishes(r, h) {
    const d = el('div', 'wishes'), waits = r.changes.filter((c) => c.state === 'waits'), did = r.changes.filter((c) => c.state === 'done'), decide = (files, yes) => act({ action: 'decide', id: h.id, run: r.id, files: files.map((c) => c.path), yes });
    d.append(el('b', null, waits.length ? (waits.length === 1 ? 'One file waits for your yes' : waits.length + ' files wait for your yes') : 'Changed files'));
    for (const c of r.changes.slice(0, open['all' + r.id] ? undefined : 50)) {
      const key = h.id + r.id + c.path, line = el('details'), s = el('summary'), body = el('div'); s.append(el('span', 'tag' + (c.what === 'removed' ? ' ask' : c.what === 'new' ? ' good' : ''), WHAT[c.what]), ' ' + c.path); if (c.state !== 'waits') s.append(el('small', 'muted', ' · ' + DONE[c.state])); if (c.note) body.append(el('p', 'err', c.note));
      const fill = () => { const t = shownText.get(key); body.querySelector('.diff')?.remove(); body.querySelector('.none')?.remove(); if (!shownText.has(key)) return; body.prepend(t ? window.smia.diff(t.replace(/\n$/, '')) : el('p', 'muted none', 'This is not text, or it is too long to show here.')); };
      line.open = Boolean(open[key]); line.addEventListener('toggle', async () => { open[key] = line.open; if (line.open && !shownText.has(key)) { let failed = ''; try { keepText(key, (await post('/api/helpers', { assistant: owner, action: 'preview', id: h.id, run: r.id, files: [c.path] })).text ?? null); } catch (e) { failed = e.message; } fill(); if (failed) body.prepend(el('p', 'err none', 'It could not be shown now: ' + failed + ' Close it and open it again to try once more.')); } }); fill();
      const b = el('div', 'btns'); if (c.state === 'waits') b.append(button('Yes, do it', () => decide([c], true), 'main'), button('No', () => decide([c], false))); else if (c.state === 'done') b.append(button('Take it back', () => act({ action: 'undo', id: h.id, run: r.id, files: [c.path] }))); else if (c.state === 'held') b.append(button('Try again', () => act({ action: 'retry', id: h.id, run: r.id, files: [c.path] }), 'main'), button('Let it go', () => act({ action: 'dismiss', id: h.id, run: r.id, files: [c.path] }))); body.append(b); line.append(s, body); d.append(line);
    }
    if (r.changes.length > 50 && !open['all' + r.id]) d.append(button('Show all ' + r.changes.length, () => { open['all' + r.id] = true; paint(true); })); if (r.moreChanges) d.append(el('p', 'muted', r.moreChanges + ' more were too many to keep. Run it again after these.'));
    const b = el('div', 'btns'); if (waits.length > 1) b.append(button('Yes to all ' + waits.length, () => decide(waits, true), 'main'), button('No to all', () => decide(waits, false))); else if (!waits.length && did.length > 1) b.append(button('Take all back', () => act({ action: 'undo', id: h.id, run: r.id, files: did.map((c) => c.path) }))); d.append(b); return d;
  }
  function report(r, live, h) {
    const d = el('div', 'report'); d.append(el('small', 'muted', clock(r.at) + (r.why === 'talk' ? ' · answer' : r.why === 'time' ? ' · by itself' : r.why === 'try' ? ' · trial, nothing was changed' : '') + (r.end ? ' · ' + Math.max(1, Math.round((Date.parse(r.end) - Date.parse(r.at)) / 1000)) + ' s' : '') + (r.mail ? ' · read ' + r.mail + ' mail' : '') + (r.drafts ? ' · saved ' + r.drafts + (r.drafts === 1 ? ' draft' : ' drafts') : '') + (r.stopped ? ' · stopped' : '')));
    if (r.note && r.why !== 'talk') d.append(el('p', 'muted', (r.task ? 'Task · ' : 'You added: ') + r.note)); if (live) { const s = el('p', 'muted'), now = progress(h); s.append(el('span', 'live'), document.createTextNode('Working…')); d.append(s); if (now) { const l = el('p', 'muted progress', now); l.setAttribute('aria-live', 'polite'); d.append(l); } } else if (r.nothing) d.append(el('p', 'muted', 'Nothing new.')); else { if (r.error) { d.append(el('p', 'err', told(r.error))); const f = repair(r.error, h, r.task); if (f) { const b = el('div', 'btns'); b.append(f); d.append(b); } } if (r.text) d.append(rich(r.text)); } if (r.changes && !live) d.append(wishes(r, h)); if (!live && r.steps?.length > 1) { const s = el('details'); s.append(el('summary', null, 'What it did, ' + r.steps.length + ' steps')); const same = []; for (const t of r.steps.map(plainly)) { if (same.at(-1)?.[0] === t) same.at(-1)[1]++; else same.push([t, 1]); } for (const [t, n] of same) s.append(el('p', 'step', t + (n > 1 ? ', ' + n + ' times' : ''))); d.append(s); } return d;
  }
  const when = (h) => [(h.when === 'week' ? 'Every ' + DAYS[h.weekday ?? 1] : WHEN[h.when]) + (CLOCK.includes(h.when) ? ' at ' + h.at : ''), h.next && h.used >= h.daily ? 'today\'s ' + h.daily + ' minutes are used, goes on tomorrow' : h.next ? 'next ' + ago(h) : !h.on && 'turned off'].filter(Boolean).join(' · ');
  const brief = (t) => { const x = t.replace(/^\s*\|.*$/gm, '').replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim(); return x.length > 170 ? x.slice(0, 170) + '…' : x; };
  const marks = (h, news) => (waiting(h) ? [el('span', 'tag ask', 'Waits for your yes')] : news ? [el('span', 'tag good', news === 1 ? 'New report' : news + ' new reports')] : []);
  const swift = (h) => {
    const on = toggle(h.on ? 'On' : 'Off', h.on, (yes) => act({ action: 'on', id: h.id, yes }));
    on.setAttribute('aria-label', h.name);
    if (!data.assistant.on || asking(h) || h.foodSetup || h.needsFood || h.needsMail) return [on];
    return [on, h.busy ? button('Stop', () => act({ action: 'stop', id: h.id })) : button('Run now', () => act({ action: 'run', id: h.id }))];
  };
  const guide = window.smiaHelperGuide({ el, button, toggle, get, post, act, edit, enter, say, AI, field, when, addDesign, paint, data: () => data });
  const standalone = window.smia.standalone;
  const route = () => standalone ? location.hash.slice(1) : (location.hash || '').split('/helpers/')[1] || '';
  let pendingRoute = route(), owner, at, inside2 = null, words = {}, low = true;
  let lastPlan, read, loadedJob, marking;
  const savedKey = k => 'smia-' + k + '-' + owner;
  const one = () => data?.helpers.find((h) => h.id === at);
  function scope() {
    const a = all.assistants.find(x => x.id === owner);
    if (!a) owner = null;
    data = { ...all, assistant: a && { ...a, runs: a.history }, helpers: all.helpers.filter(h => h.assistant === owner) };
  }
  function address() {
    const base = standalone ? '#' : (location.hash || '').split('/helpers')[0] + '/helpers';
    const path = owner ? owner + '/' + at : '';
    const next = base + (!standalone && path ? '/' : '') + path;
    if (location.hash !== next) history.replaceState(null, '', next);
    if (standalone) document.title = (one()?.name || data.assistant?.name || 'AI assistants') + ' · Smia';
  }
  function select(path) {
    if (!all) { pendingRoute = path; return; }
    const [id, tab] = path.split('/');
    const job = all.helpers.find(j => j.id === id);
    owner = job?.assistant || id;
    voiceReply?.finish('');
    guide.stop(); form = null; open = {}; inside2 = null; loadedJob = null; low = true;
    scope();
    if (owner && owner !== voiceButtons?.id) voiceReady();
    at = owner ? (job?.id || tab || recall(savedKey('helper-tab')) || 'talk') : null;
    read = recall(savedKey('talk-read')); lastPlan = recall(savedKey('first-plan'));
    say('');
  }
  function receive(value) {
    all = value;
    if (pendingRoute !== undefined) { select(pendingRoute); pendingRoute = undefined; }
    else if (owner && !all.assistants.some(a => a.id === owner)) select('');
    else scope();
  }
  function show(path) {
    if (busy) return;
    const previous = owner;
    select(path);
    paint(true); box.scrollTop = 0;
    $(owner ? 'routine-' + at : 'agent-' + previous)?.focus();
  }
  async function addDesign(t, assistant) {
    if (busy) throw new Error('Wait for the last change to finish.');
    busy = true;
    let focus;
    try {
      let folder;
      if (['read','ask','write'].includes(t.reach)) {
        ({ folder } = await post('/api/choose', { title: t.accessLabel }));
        if (!folder) return;
      }
      const result = await post('/api/helpers', { action: 'template', template: t.id, seen: t.stamp, assistant, folder });
      receive(result);
      if (!window.smia.showing('helpers')) window.smia.go('helpers');
      const questions = t.questions.length;
      select(assistant + '/' + (questions ? 'talk' : result.id));
      focus = questions ? 'setup-' + result.id : 'routine-back';
    } finally { busy = false; paint(true); }
    box.scrollTop = 0;
    $(focus)?.focus();
  }
  function power(a) {
    const b = button(a.on ? 'Stop' : 'Start', () => act({ action: a.on ? 'assistant_stop' : 'assistant_start', id: a.id }));
    b.id = 'power-' + a.id;
    b.setAttribute('aria-label', (a.on ? 'Stop ' : 'Start ') + a.name);
    return b;
  }
  // Show the real tabs without changing the bookmarked tab or marking anything as read.
  let touring = false;
  function walk(asked = false) {
    const tour = window.smia.tour;
    if (asked && !all) return load().then(() => { if (all) walk(true); });
    if (!tour || standalone || !window.smia.showing('helpers') || !all || busy || touring) return;
    const before = { owner, at, form, open, top: box.scrollTop, focus: document.activeElement?.id };
    const first = owner || all.assistants[0]?.id;
    const display = tab => () => {
      touring = true;
      owner = tab && first; at = tab; form = null; open = { add: tab === 'all' };
      scope(); paint(true);
    };
    const home = display(null), add = () => [$('assistant-model') || $('assistant-add') || $('assistant-home')];
    const steps = [
      ['Your AI assistants', 'Each assistant has its own model, jobs and conversation. Come back here to choose one.', () => [$('assistant-home')], home],
      ['Add an assistant', 'Give it a name and choose a model. Choose where it runs and, for a model on this computer, which graphics card to use. Automatic is a good start.', add, home],
      ['Start and Stop', 'Start loads the model. Ready means you can talk and run jobs. Stop pauses its jobs until you start it again.', first ? () => [$('power-' + first)] : add, home],
      ['Open an assistant', 'Choose its card. Use Talk to ask for help, Jobs to see its work, and Settings to change its name or model.', first ? () => [$('routine-talk'), $('routine-all'), $('routine-settings')] : add, display('all')],
      ['Try this first', 'Under Jobs, choose Add a job. Try the meal planner and answer its questions in Talk to get your meals and shopping list.', first ? () => [box.querySelector('.food-start')] : add, display('all')],
      ['What it remembers', 'Each assistant keeps a short summary and saves older talk to a file on this computer. In Talk, open What it remembers to read or change the summary.', first ? () => [$('assistant-memory')?.parentNode] : add, display('talk')],
      ['Work slate', 'Write your own instructions and questions here. Save the job and try it on an assistant.', () => [document.querySelector('.rail [data-view=workslate]')]],
      ['Add more models', 'Open Settings, then Connections. Search Hugging Face or paste a model link to add a model to this computer.',
        () => [document.querySelector('#settings-pane input[aria-label="Search or paste a .gguf link"]') || $('settings-nav')], tour.setting('connect')]
    ];
    tour.run(steps, 'smia-tour-helpers', asked, () => {
      touring = false;
      ({ owner, at, form, open } = before);
      scope(); paint(true); box.scrollTop = before.top;
      $(before.focus)?.focus({ preventScroll: true });
    });
  }
  function home(page) {
    const first = !all.assistants.length;
    const head = el('div', 'row plainrow'), title = el('div');
    title.append(el('h1', null, first ? 'Make your first AI assistant' : 'AI assistants'));
    head.id = 'assistant-home';
    head.append(title);
    if (!standalone && window.smia.tour) {
      const replay = button('Show the walk-through', () => walk(true));
      replay.id = 'assistant-walk'; head.append(replay);
    }
    page.append(head);
    if (first) page.append(el('p', 'muted', 'The meal planner is a good first job. You can try it with different models.'));
    if (first || open.add) guide.setup(page, null, id => show(id + '/talk'), first ? null : () => show(''));
    else {
      const add = button('Add an assistant', () => { guide.look(); open.add = true; paint(true); $('assistant-name')?.focus(); }, 'main');
      add.id = 'assistant-add'; head.append(add);
    }
    const grid = el('div', 'manage-grid');
    for (const a of all.assistants) {
      const card = el('div', 'manage-card agent-card'), link = button('', () => show(a.id), 'manage-open');
      link.id = 'agent-' + a.id;
      const head = el('span', 'manage-heading'), chips = el('span', 'chips');
      head.append(el('b', null, a.name));
      for (const h of ordered(all.helpers.filter(h => h.assistant === a.id))) chips.append(el('span', 'tag', h.name));
      const cardId = a.gpu === 'auto' ? all.automatic : a.gpu;
      const graphics = a.engine === 'local' && !a.fallback && all.cards.find(c => c.id === cardId)?.name;
      link.append(head, el('span', 'agent-state ' + a.status, a.status),
        el('span', null, a.modelName || AI[a.engine] || a.engine),
        el('span', 'muted', a.runtimeName || (a.runs === 'podman' ? 'Podman' : 'Docker') + ' · ' + (graphics || 'no graphics card')), chips);
      if (a.fallback) link.append(el('span', 'warn', 'The model started without the graphics card.'));
      link.append(el('span', 'manage-result ' + (a.error ? 'err' : 'muted'), a.error || brief(a.last || '') || 'No results yet.'));
      card.append(link, power(a)); grid.append(card);
    }
    page.append(grid);
  }
  function settings(page) {
    const a = all.assistants.find(x => x.id === owner);
    page.append(el('h1', null, 'Assistant settings'));
    guide.setup(page, a, () => { guide.stop(); say('Saved.'); paint(true); }, () => enter('talk'));
    page.append(twice('Delete this assistant and all its jobs', async () => {
      if (await act({ action: 'assistant_remove', id: a.id, yes: true })) show('');
    }));
  }
  function enter(id) {
    if (busy) return;
    guide.stop(); form = null; open.add = false; delete open.task;
    at = id || 'talk'; low = true; say('');
    if (at === 'settings') guide.look();
    paint(true);
    box.scrollTop = 0;
    $('routine-' + at)?.focus();
  }
  function navigation() {
    const model = tabs(data, at, read);
    const { items, reply, plan } = model;
    if (!touring) {
      // Show the very first plan once, then respect the owner's choice (including Talk).
      if (plan && lastPlan !== plan) {
        if (!at || (at === 'talk' && !data.helpers.some(asking) && !words[data.assistant.id] && !voiceReply)) model.selected = plan;
        lastPlan = plan; remember(savedKey('first-plan'), plan);
      }
      at = model.selected;
      remember(savedKey('helper-tab'), at);
      address();
      const h = one();
      const key = h && h.id + ':' + (h.runs.find((r) => r.end)?.id || '');
      if (loadedJob !== key) {
        if (!h || !loadedJob?.startsWith(h.id + ':')) inside2 = null;
        loadedJob = key;
        if (h) look();
      }
      if (!document.hidden && at === 'talk' && reply) { read = reply; remember(savedKey('talk-read'), read); }
      if (!document.hidden && h && unseen(h) && marking !== key) {
        marking = key;
        post('/api/helpers', { assistant: owner, action: 'seen', id: h.id, runs: h.runs.filter(unread).map((r) => r.id) })
          .then(load).catch(() => { shown = ''; }).finally(() => { if (marking === key) marking = null; });
      }
    }
    const bar = el('div', 'routine-tabs');
    bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'Your assistant');
    items.forEach(({ id, name, dot }, i) => {
      const selected = id === (data.helpers.some((h) => h.id === at) ? 'all' : at), tab = button(name, () => enter(id));
      tab.id = 'routine-' + id; tab.tabIndex = selected ? 0 : -1;
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(selected));
      tab.setAttribute('aria-controls', 'routine-panel');
      if (!selected && dot) {
        tab.append(el('span', 'routine-dot'));
        tab.setAttribute('aria-label', name + ', something new');
      }
      tab.addEventListener('keydown', (e) => {
        const n = items.length;
        const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
        if (Number.isInteger(next)) { e.preventDefault(); enter(items[next].id); }
      });
      bar.append(tab);
    });
    const nav = el('div', 'agent-nav'), head = el('div', 'row plainrow');
    const a = data.assistant;
    head.append(button('Back to AI assistants', () => show(''), 'routine-back'), el('b', null, a.name),
      el('span', 'agent-state ' + a.status, a.status), power(a));
    nav.append(head);
    if (!a.on && !a.error) nav.append(el('p', 'muted', 'Press Start to chat and run jobs.'));
    if (a.error || a.fallback) nav.append(el('p', a.error ? 'err' : 'warn', a.error || 'The model started without the graphics card.'));
    nav.append(bar);
    return nav;
  }
  async function look() { const id = at; if (!one()) return; try { const r = await post('/api/helpers', { assistant: owner, action: 'open', id }); if (id !== at) return; const notes = inside2?.edit; inside2 = { ...r, ...(notes !== undefined ? { edit: notes, stamp: inside2.stamp } : {}) }; paint(true); } catch { /* the page says it when the server is gone */ } }
  async function tell(h, text) { if (!text) return; words[h.id] = ''; low = true; if (!await act({ action: 'say', id: h.id, text })) { words[h.id] = [text, words[h.id]].filter(Boolean).join('\n'); paint(true); } $('helper-say')?.focus(); }
  const size = (n) => (n < 1000 ? n + ' bytes' : n < 1e6 ? Math.round(n / 1000) + ' KB' : (n / 1e6).toFixed(1) + ' MB');
  async function fetchFile(h, f) { try { const r = await post('/api/helpers', { assistant: owner, action: 'file', id: h.id, name: f.name }), bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)); let text = null; if (bytes.length < 300000 && !bytes.includes(0)) try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* no text */ } if (at !== h.id || !inside2) return; inside2.shown = { name: f.name, text, bytes }; paint(true); } catch (e) { say(e.message, true); paint(true); } }
  async function giveFiles(h, list) { for (const f of list) { if (f.size > 8e6) { say(f.name + ' is bigger than 8 MB', true); continue; } try { const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); const r = await post('/api/helpers', { assistant: owner, action: 'give', id: h.id, name: f.name, data: btoa(s) }); say(r.name + ' is in its folder. Tell it what to do with it.'); } catch (e) { say(e.message, true); } } await look(); paint(true); }
  function mailDrafts(page, h) {
    page.append(el('h2', null, 'Saved drafts'), el('p', 'muted', 'Review drafts in your mail. You send them yourself.'));
    const runs = h.runs.filter((r) => r.end && r.drafts);
    if (!runs.length) page.append(el('p', 'muted', 'No drafts saved recently.'));
    for (const r of runs) {
      if (!r.savedDrafts?.length) {
        page.append(el('p', null, clock(r.at) + ' · ' + r.drafts + (r.drafts === 1 ? ' draft' : ' drafts')));
        continue;
      }
      r.savedDrafts.forEach((draft, i) => {
        const d = el('details'), key = 'draft-' + r.id + '-' + i;
        d.open = Boolean(open[key]); d.addEventListener('toggle', () => { open[key] = d.open; });
        d.append(el('summary', null, draft.subject || 'No subject'),
          el('small', null, [draft.to, clock(r.at)].filter(Boolean).join(' · ')),
          el('p', 'assistant-text', draft.text + (draft.more ? '…' : '')));
        page.append(d);
      });
    }
  }
  function suggestions(h) {
    if (foodJob(h)) return [
      { label: 'Plan next week every Sunday at 18:00', job: 'Plan next week', when: 'week', weekday: 0, at: '18:00' },
      { label: 'Make the shopping list every Friday at 16:00', job: 'Make the shopping list', when: 'week', weekday: 5, at: '16:00' }
    ];
    if (mailJob(h)) return [
      { label: 'Sum up my mail every workday at 07:30', job: 'Sum up my mail', when: 'workday', at: '07:30' },
      { label: 'Find bills that are due, every Monday at 08:00', job: 'Find bills that are due', when: 'week', weekday: 1, at: '08:00' }
    ];
    if (h.folder) return [{ label: 'Find duplicate files every Friday at 15:00', job: 'Find duplicate files', when: 'week', weekday: 5, at: '15:00' }];
    if (h.internet || /news/i.test(h.name)) return [
      { label: 'Tell me what is new every morning at 08:00', job: 'Tell me what is new', when: 'day', at: '08:00' }
    ];
    return [{ label: 'Summarize the week every Friday at 16:00', job: 'Summarize the week', when: 'week', weekday: 5, at: '16:00' }];
  }
  function repeating(page, h) {
    const section = el('section', 'repeating'), tasks = h.tasks || [];
    const draft = open.task?.routine === h.id ? open.task : null;
    const title = el('div', 'row plainrow'), heading = el('div');
    heading.append(el('h2', null, 'Repeating tasks'));
    title.append(heading);
    section.append(title);
    page.append(section);
    const locked = Boolean(asking(h) || h.pending || h.foodSetup || h.needsFood || h.needsMail);
    if (locked) {
      section.append(el('p', 'muted', 'Finish the questions above before changing tasks.'));
      if (!tasks.length) return;
    }
    const close = () => {
      delete open.task; paint(true);
      $('add-task')?.focus();
    };
    const editTask = (item) => {
      open.task = { routine: h.id, changed: h.changed, item: { job: '', when: 'hand', weekday: 1, at: '08:00', on: true, ...item } };
      say(''); paint(true); $('helper-job').focus();
    };
    const save = (items, changed = h.changed) => act({ action: 'save', id: h.id, helper: { ...settingsOf(h), changed, tasks: items } }, 'Tasks saved.');
    const replace = (item, changed) => save(item.id ? tasks.map((t) => t.id === item.id ? item : t) : [...tasks, item], changed);
    if (!locked && !draft && tasks.length < 10) {
      const add = button('Add a task', () => editTask(), 'main'); add.id = 'add-task'; title.append(add);
    }
    if (!h.on) section.append(el('p', 'muted', 'All tasks are paused while this routine is off.'));
    if (draft && !locked) {
      const { item } = draft, editor = el('form', 'task-editor'), actions = el('div', 'btns');
      const job = input('job', 'What to do', item); job.required = true; job.maxLength = h.engine === 'local' ? 5500 - h.job.length : 20000;
      const submit = el('button', 'main', 'Save task'); submit.type = 'submit';
      const on = sw('task-on', item.on, (value) => { item.on = value; }); on.setAttribute('aria-label', 'Task on or off');
      actions.append(on, submit, button('Cancel', () => { say(''); close(); }));
      editor.append(field('What to do', '', job), schedule(item), actions);
      editor.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (await replace(item, draft.changed)) close();
      });
      section.append(editor);
    }
    for (const item of tasks) {
      const line = row(item.job, when(item));
      if (!locked && !draft) {
        const on = toggle(item.on ? 'On' : 'Off', item.on, (value) => replace({ ...item, on: value }));
        on.id = 'toggle-' + item.id; on.setAttribute('aria-label', item.job);
        const run = button('Run now', () => act({ action: 'run', id: h.id, task: item.id }));
        run.disabled = !item.on || !h.on || !data.assistant.on || h.busy;
        const remove = twice('Delete', () => save(tasks.filter((t) => t.id !== item.id)));
        line.setAttribute('role', 'group'); line.setAttribute('aria-label', item.job);
        line.append(on, button('Edit', () => editTask(item)), run, remove);
      }
      section.append(line);
    }
    if (locked || draft) return;
    if (tasks.length >= 10) { section.append(el('p', 'muted', 'This routine has all 10 tasks.')); return; }
    const choices = suggestions(h).filter((s) => !tasks.some((t) => t.job === s.job));
    if (choices.length) {
      const list = el('div', 'chips');
      for (const { label, ...item } of choices) list.append(button(label, () => replace(item)));
      section.append(el('p', 'muted', 'Add with one press'), list);
    }
  }
  const aiName = (h) => [AI[h.engine] || h.engine, h.modelName || (h.engine === 'local' && h.model) || 'Usual model'].join(' · ');
  function room(page, h) {
    // Inside Jobs: a smaller row to move between this assistant's jobs, and the way back to all of them.
    const sub = el('div', 'job-tabs'), jobs = tabs(data, at, read).jobs;
    sub.setAttribute('role', 'tablist'); sub.setAttribute('aria-label', 'Jobs');
    const allJobs = button('All jobs', () => { enter('all'); $('manage-' + h.id)?.focus(); }, 'job-all');
    sub.append(allJobs);
    jobs.forEach(({ id, name, dot }, i) => {
      const on = id === h.id, t = button(name, () => enter(id), 'job-tab');
      t.id = 'job-' + id; t.tabIndex = on ? 0 : -1; t.setAttribute('role', 'tab'); t.setAttribute('aria-selected', String(on));
      if (!on && dot) { t.append(el('span', 'routine-dot')); t.setAttribute('aria-label', name + ', something new'); }
      t.addEventListener('keydown', (e) => {
        const n = jobs.length, next = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[e.key];
        if (Number.isInteger(next)) { e.preventDefault(); enter(jobs[next].id); $('job-' + jobs[next].id)?.focus(); }
      });
      sub.append(t);
    });
    page.append(sub);
    const back = button('Back', () => { enter('all'); $('manage-' + h.id)?.focus(); }, 'routine-back');
    back.id = 'routine-back';
    const head = el('div', 'row plainrow'), d = el('div');
    d.append(el('h1', null, h.name), el('p', 'muted', aiName(h)));
    head.append(d, ...marks(h, 0), ...swift(h));
    const ready = !asking(h) && !h.foodSetup && !h.needsFood && !h.needsMail;
    if (data.assistant.on && ready && !h.busy) {
      const trial = button('Try it', () => act({ action: 'try', id: h.id }));
      trial.title = 'Try it without changing files, saving drafts or keeping notes';
      head.append(trial);
    }
    head.append(gone(h));
    page.append(back, head);
    const main = el('section', 'routine-main');
    main.append(el('h2', null, 'What it does'), el('p', 'assistant-text', h.job), el('p', 'muted', when(h)),
      el('h2', null, 'What it may reach'), el('p', 'muted', reach(h)));
    if (h.design) {
      const { steps, questions, answers } = h.design;
      if (steps.length) {
        const list = el('ol');
        for (const step of steps) list.append(el('li', null, step));
        main.append(el('h2', null, 'Steps'), list);
      }
      answers.forEach((answer, i) => main.append(el('b', null, questions[i]), el('p', 'assistant-text', answer)));
      if (asking(h)) main.append(button('Answer questions in Talk', () => { enter('talk'); $('setup-' + h.id)?.focus(); }));
    }
    if (ready) main.append(button(h.mail ? 'Mail settings' : 'Edit job and access', () => edit(h)));
    if (all.assistants.length > 1) {
      const others = all.assistants.filter(x => x.id !== owner), dest = el('select');
      dest.id = 'move-job'; dest.setAttribute('aria-label', 'Move to assistant');
      for (const a of others) dest.append(new Option(a.name, a.id));
      dest.value = open.move || others[0].id;
      dest.addEventListener('change', () => { open.move = dest.value; });
      main.append(field('Move to another assistant', 'Its access, files and reports go with it.', dest,
        button('Move job', async () => { if (await act({ action: 'move', id: h.id, to: dest.value })) show(h.id); })));
    }
    page.append(main);
    if (h.repair) { const n = el('p', 'err', h.repair); n.setAttribute('role', 'status'); page.append(n); }
    if (h.foodSetup) page.append(button('Continue meal questions in Talk', () => enter('talk')));
    else if (approval(h)) page.append(access(h));
    repeating(page, h);
    if (!standalone && h.page && hidden(h)) page.append(button('Show its page', () => { hide(h); paint(true); }));
    else if (data.assistant.on && ready && !h.page && !foodJob(h) && !h.needsMail && !(h.engine === 'local' && h.mail)) {
      page.append(button('Have it make a page', () => act({ action: 'run', id: h.id, note: 'Make a page of your own that shows what matters in your job, with buttons for what I would often ask you.' })));
    }
    const talk = el('div', 'talk'); talk.id = 'helper-talk'; talk.tabIndex = 0;
    talk.setAttribute('role', 'log'); talk.setAttribute('aria-label', 'Latest reports');
    page.append(el('h2', 'routine-history', h.mail ? 'Latest summary' : 'History'));
    if (!h.runs.length) talk.append(el('p', 'muted', 'No reports yet.'));
    for (const r of h.runs) {
      if (r.why === 'talk') talk.append(el('p', 'muted', 'You · ' + r.note));
      talk.append(report(r, h.busy && r === h.runs[0], h));
    }
    page.append(talk);
    talk.addEventListener('scroll', () => { open['at' + h.id] = talk.scrollTop; });
    if (h.mail) mailDrafts(page, h);
    if (h.waiting.length) page.append(el('p', 'muted', 'Messages saved before the update'), ...h.waiting.map((w) => el('p', null, w.text)));
    if (h.engine !== 'local' || !h.mail) {
      const files = el('details'), notes = el('details'); files.open = Boolean(open.files); files.addEventListener('toggle', () => { open.files = files.open; }); notes.open = Boolean(open.notes); notes.addEventListener('toggle', () => { open.notes = notes.open; });
      const up = el('input'); up.type = 'file'; up.multiple = true; up.hidden = true;
      up.addEventListener('change', () => giveFiles(h, [...up.files]));
      files.append(el('summary', null, 'Job files' + (inside2?.files.length ? ' (' + inside2.files.length + ')' : '')), ...(h.internet ? [el('p', 'muted', 'This job uses the internet, so it cannot be given your files. Give them to a job without internet.')] : [button('Give it a file', () => up.click()), up])); if (!inside2?.files.length) files.append(el('p', 'muted', 'None yet. What you give it and what it makes for you is here.')); for (const x of inside2?.files || []) { const r = el('div', 'row'), k = el('div'); k.append(el('b', null, x.name), el('p', 'muted', size(x.bytes) + ' · ' + clock(x.at))); r.append(k, button(inside2.shown?.name === x.name ? 'Close' : 'Open', () => { if (inside2.shown?.name === x.name) { inside2.shown = null; paint(true); } else fetchFile(h, x); })); files.append(r);
        if (inside2.shown?.name === x.name) { const y = inside2.shown, z = el('div', 'btns'); if (y.text !== null) files.append(el('pre', 'shownfile', y.text)); else files.append(el('p', 'muted', 'This is not text.')); z.append(button('Save a copy', () => { const a = el('a'); a.href = URL.createObjectURL(new Blob([y.bytes])); a.download = y.name.split('/').pop(); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); })); files.append(z); } }
      const q = el('textarea', 'words'); q.id = 'helper-notes'; q.rows = 6; q.value = inside2?.edit ?? inside2?.notes ?? ''; q.setAttribute('aria-label', 'Notes for this job'); q.placeholder = 'Nothing yet'; q.disabled = h.busy; q.readOnly = Boolean(h.internet); q.addEventListener('input', () => { if (inside2) inside2.edit = q.value; }); const z = el('div', 'btns'); z.append(button('Save', async () => { if (!inside2) return; const text = q.value; try { const r = await post('/api/helpers', { assistant: owner, action: 'notes', id: h.id, text, seen: inside2.stamp }); if (at !== h.id) return; inside2 = { ...inside2, notes: text, stamp: r.stamp, edit: undefined }; say('Saved. It reads them at its next start.'); } catch (e) { say(e.message, true); } paint(true); }));
      notes.append(el('summary', null, 'Notes for this job'), el('p', 'muted', h.internet ? 'Its own notes from one time to the next. It uses the internet, so what you would write here could be sent out: keep your own notes in a job without internet.' : 'Its own notes from one time to the next. Correct them as you like.'), q, ...(h.internet ? [] : [z])); page.append(files, notes);
    }
    const deep = el('details'); deep.open = Boolean(open.deep);
    deep.addEventListener('toggle', () => { open.deep = deep.open; });
    deep.append(el('summary', null, 'Details'), el('p', 'muted', 'Try it shows what would happen without saving drafts, changing your files or keeping notes.'));
    if (h.folder) deep.append(el('small', 'muted', 'The folder it may use: ' + h.folder), el('br'));
    deep.append(el('small', 'muted', 'Its own folder: ' + h.work)); page.append(deep);
  }
  // Its own page stands beside what is drawn anew here: a frame that is moved would load again.
  // One frame for each job that was opened, so that what was typed there is still there on coming back.
  let drawn = null; const pages = new Map(), hide = (h) => remember('smia-helper-page-' + h.id, recall('smia-helper-page-' + h.id) === '0' ? '1' : '0'), hidden = (h) => recall('smia-helper-page-' + h.id) === '0';
  const panel = el('div', 'routine-layout');
  panel.id = 'routine-panel';
  box.append(panel);
  let bar;
  function swap(page, nav) {
    if (bar) bar.replaceWith(nav); else box.prepend(nav);
    bar = nav;
    panel.setAttribute('role', data?.assistant && !form ? 'tabpanel' : 'group');
    if (data?.assistant && !form) panel.setAttribute('aria-labelledby', 'routine-' + at);
    else panel.removeAttribute?.('aria-labelledby');
    if (drawn) drawn.replaceWith(page); else panel.prepend(page);
    drawn = page;
    for (const [id, p] of pages) { const x = data?.helpers.find((y) => y.id === id); if (data && (!x || (!x.page && !x.busy))) { p.close?.(); pages.delete(id); } else p.root.hidden = true; }
    const h = !form && at ? one() : null; let p = h && pages.get(h.id); const want = h && (standalone || !hidden(h)) && (h.page || p);
    if (want) {
      if (!p) {
        p = window.smiaHelperPage({ id: h.id, name: h.name, assistant: owner, post, say: (note) => act({ action: 'run', id: h.id, note }) });
        if (!standalone) {
          const a = el('a', null, 'Open in a browser tab');
          a.href = '/app/helper.html#' + owner + '/' + h.id; a.target = '_blank'; a.rel = 'noopener';
          p.bar.append(a, button('Hide', () => { hide(h); paint(true); }));
        }
        panel.append(p.root); pages.set(h.id, p);
      }
      p.root.hidden = false;
      if (h.page) p.update(h.page, h.busy, h.name, progress(h));
    }
    panel.classList.toggle('has-page', Boolean(want));
  }
  async function askFood(h) {
    if (await act({ action: 'food', id: h?.id, seen: h?.changed, language: navigator.language || 'en' })) {
      enter('talk'); $('helper-say')?.focus();
    }
  }
  const connectMail = (h) => edit({ ...h, mail: { host: '', port: 993, user: '', drafts: h.design?.reach === 'drafts' } });
  function access(h) {
    const card = el('section', 'access-card'), actions = el('div', 'btns');
    const grant = (patch) => act({ action: 'save', seen: h.changed, id: h.id, helper: { ...settingsOf(h), ...patch, offer: false } });
    if (h.pending) {
      const { request, note, change, task, was, remove, kind } = h.pending;
      const decide = (yes) => act({ action: 'approve', id: h.id, request, yes });
      const adding = kind === 'task_add' || (task && !was && !remove), after = task || (change ? { ...h, ...change } : null);
      card.append(el('b', null, h.name + (remove ? ' · Remove this repeating task?' : adding ? ' · Save this repeating task?' : task ? ' · Change this repeating task?' : change ? ' · Change this job?' : ' · Use these words once?')),
        el('p', 'muted', h.internet ? 'This job uses the internet. Check exactly what it will see.' : 'Your assistant suggests this. Nothing is saved, changed or run until you say yes.'));
      // What changes, word for word: before and after.
      const schedule = (t) => when({ ...t, next: null, used: 0 });
      if (was && !remove) card.append(el('small', 'muted', 'Now'), el('pre', null, was.job ?? ''), el('p', 'muted', schedule({ ...h, ...was })), el('small', 'muted', 'After your yes'));
      card.append(el('pre', null, after ? after.job : h.job + '\n\n' + note));
      if (after) card.append(el('p', 'muted', schedule(after)));
      // What the job may reach, in full, so that a yes is never given blind.
      const lent = [h.folder && 'Folder: ' + h.folder + ' (' + ({ write: 'may change files at once', ask: 'may change files, you approve' }[h.access] || 'may only read') + ')', h.mail && 'Mail: ' + h.mail.user + ' at ' + h.mail.host + (h.mail.drafts ? ' (saves drafts)' : '')].filter(Boolean);
      card.append(el('p', 'muted', reach(h)), ...lent.map((t) => el('p', 'muted', t)));
      actions.append(button(remove ? 'Yes, remove it' : h.internet ? 'Yes, look it up' : adding ? 'Yes, add it' : change ? 'Yes, change it' : 'Yes, run it', () => decide(true), 'main'), button('No', () => decide(false)));
    } else if (h.needsMail) {
      card.append(el('b', null, h.name), el('p', null, 'Connect your mailbox here. Keep your password out of chat.'));
      actions.append(button('Connect mail', () => connectMail(h), 'main'));
    } else if (h.needsFood) {
      card.append(el('b', null, h.name), el('p', null, 'May I look up food and prices on the internet? I’ll ask about your meals here.'));
      actions.append(button('Yes, look it up', () => askFood(h), 'main'));
    } else {
      card.append(el('b', null, 'What may ' + h.name + ' use?'), el('pre', null, h.job), ...(h.tasks || []).map((t) => el('pre', null, t.job)), el('p', 'muted', 'It has no access yet. Choose here. Keep passwords out of chat.'));
      actions.append(button('Choose a folder', async () => {
        try {
          const r = await post('/api/choose', { title: 'Choose one folder for this job' });
          if (r.folder) await grant({ folder: r.folder, access: 'ask' });
        } catch { edit(h, true); }
      }), button('Connect mail', () => connectMail(h)),
      button(h.privateWords ? 'Yes, look it up' : 'Allow internet', () => h.knows ? edit({ ...h, internet: true }) : grant({ internet: true })), button('Keep private', () => grant({})));
    }
    if (at === 'talk' && (h.needsMail || h.needsFood)) actions.append(gone(h));
    card.append(actions); return card;
  }
  // The normal refresh loop sees both queued messages and finished replies.
  // Match by message id so even identical questions cannot pick up another answer.
  let voiceReply, voiceButtons, voiceCheck = 0;
  function checkReply() {
    if (!voiceReply) return;
    const { id, finish } = voiceReply, a = data.assistant;
    if (!a) return finish('');
    const run = a.runs.find((r) => r.message === id);
    if (run?.end) finish(run.stopped ? '' : run.error ? told(run.error) : run.text);
    else if (!run && !a.waiting.some((w) => w.id === id)) finish('');
  }
  async function voiceSend(text) {
    if (voiceReply || busy || at !== 'talk') throw new Error('Please wait a moment.');
    low = true;
    const id = owner;
    const result = await post('/api/helpers', { assistant: id, action: 'say', text });
    if (id !== owner) return '';
    receive(result);
    paint(true);
    return new Promise((resolve) => {
      const finish = (answer) => { clearTimeout(timer); voiceReply = null; resolve(answer); };
      const timer = setTimeout(() => finish('Check Talk for the answer.'), 12 * 60000);
      voiceReply = { id: result.message, finish };
      checkReply();
    });
  }
  async function voiceReady() {
    const voice = window.smiaVoice, turn = ++voiceCheck, id = owner;
    if (!id) return;
    let controls;
    try {
      if (await voice?.ready()) {
        const lang = (await voice.status?.())?.lang || navigator.language || 'en';
        if (voiceButtons?.lang === lang && voiceButtons.voice === voice && voiceButtons.id === id) return;
        const mic = voice.mic({ lang, onText(text) {
          const t = $('helper-say');
          if (!t || id !== owner) return;
          t.value = [t.value.trimEnd(), text].filter(Boolean).join(' ');
          words[data.assistant.id] = t.value;
          t.focus();
        } });
        const talk = voice.talk({ lang, label: 'Talk with me', send: text => id === owner ? voiceSend(text) : Promise.resolve('') });
        controls = { id, lang, voice, mic, talk };
      }
    } catch { /* Optional voice is unavailable. */ }
    if (turn !== voiceCheck || controls === voiceButtons) return;
    voiceButtons = controls;
    paint(true);
  }
  document.addEventListener?.('smia-voice', voiceReady);
  window.addEventListener?.('focus', () => {
    if (window.smia.showing('helpers')) { voiceReady(); shown = ''; }
  });
  function conversation(page, a) {
    if (!data.helpers.length) guide.jobs(page, true);
    for (const h of data.helpers.filter(asking)) {
      const { answers, questions } = h.design, index = answers.length;
      const setup = el('form', 'access-card'), answer = el('textarea'), send = el('button', 'main', 'Save answer');
      answer.id = 'setup-' + h.id;
      answer.required = true; answer.maxLength = 1000; answer.rows = 2;
      answer.value = words[answer.id] || '';
      answer.addEventListener('input', () => { words[answer.id] = answer.value; });
      setup.append(el('b', null, h.name + ' · ' + (index + 1) + ' of ' + questions.length),
        field(questions[index], h.internet ? 'This job uses the internet. Leave out private details and passwords.' : 'Keep passwords out of your answer.', answer), send);
      setup.addEventListener('submit', async e => {
        e.preventDefault();
        if (!await act({ action: 'answer', id: h.id, index, text: answer.value })) return;
        delete words[answer.id];
        if (index + 1 === questions.length) enter(h.id);
        else { paint(true); $(answer.id)?.focus(); }
      });
      page.append(setup);
    }
    if (a.engine !== 'local') page.append(el('p', 'muted', 'Your conversation, memory and job reports go to ' + (a.runtimeName || window.smia.ais.goes?.(a.engine) || AI[a.engine] || a.engine) + '.'));
    const talk = el('div', 'talk assistant-chat'); talk.id = 'helper-talk'; talk.setAttribute('role', 'log'); talk.tabIndex = 0;
    if (!a.runs.length && !a.question && data.helpers.length) talk.append(el('b', null, 'What would you like help with?'), el('p', 'muted', 'Tell me what you need and when. For example, “Plan my meals for the week” or “Read my mail every morning.”'));
    const results = data.helpers.filter(h => h.design?.output === 'talk').flatMap(h =>
      h.runs.filter(r => r.end && r.why !== 'try' && !r.error && !r.stopped && !r.nothing).map(r => ({ ...r, fromJob: h.name })));
    const messages = [...a.runs].reverse().concat(results);
    if (results.length) messages.sort((a, b) => (a.at || '').localeCompare(b.at || ''));
    for (const r of messages) {
      if (r.fromJob) {
        talk.append(el('small', 'muted', r.fromJob + ' · ' + clock(r.end)), el('p', 'assistant-text', r.text));
        continue;
      }
      const m = el('div', 'msg mine'); m.append(el('small', null, 'You · ' + clock(r.at)), el('p', null, r.note)); talk.append(m);
      if (!r.end) talk.append(el('p', 'muted', 'Thinking…'));
      else if (r.error) talk.append(el('p', 'err', /Podman|Docker|container/i.test(r.error) ? 'Check Podman or Docker in Settings.' : told(r.error)));
      else if (r.stopped) talk.append(el('p', 'muted', 'Stopped.'));
      else talk.append(rich(r.text));
    }
    if (a.question && !a.busy && a.runs[0]?.text !== a.question && !a.runs[0]?.retry) talk.append(el('p', null, a.question));
    for (const w of a.waiting) {
      const m = el('div', 'msg mine waits');
      m.append(el('p', null, w.text), button('Take back', async () => {
        if (await act({ action: 'unsay', id: a.id, at: w.id })) {
          words[a.id] = [data.taken, words[a.id]].filter(Boolean).join('\n'); paint(true);
        }
      })); talk.append(m);
    }
    talk.addEventListener('scroll', () => { low = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 60; open.scroll = talk.scrollTop; });
    const f = el('form', 'sayit'), t = el('textarea'), send = el('button', 'main', 'Send');
    t.id = 'helper-say'; t.rows = 2; t.value = words[a.id] || ''; t.placeholder = a.question ? 'Your answer' : 'Write to your assistant';
    t.setAttribute('aria-label', t.placeholder); t.maxLength = 5000;
    t.addEventListener('input', () => { words[a.id] = t.value; });
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); f.requestSubmit(); } });
    send.disabled = !a.on || busy;
    f.append(t);
    if (voiceButtons?.id === owner) {
      const { mic, talk } = voiceButtons;
      mic.disabled = busy; talk.disabled = busy || send.disabled;
      f.append(mic, send, talk);
    } else f.append(send);
    if (a.busy) f.append(button('Stop', () => act({ action: 'stop', id: a.id })));
    f.addEventListener('submit', (e) => { e.preventDefault(); if (!send.disabled) tell(a, t.value.trim()); });
    page.append(talk, f);
    const draft = data.helpers.find((h) => h.foodSetup);
    if (draft) page.append(twice('Cancel food questions', () => act({ action: 'remove', id: draft.id })));
    for (const h of data.helpers) if (approval(h)) page.append(access(h));
    const memory = el('details'), q = el('textarea', 'words');
    memory.open = Boolean(open.memory); memory.addEventListener('toggle', () => { open.memory = memory.open; });
    q.id = 'assistant-memory'; q.rows = 4; q.value = open.edit ?? a.memory; q.disabled = a.busy;
    q.setAttribute('aria-label', 'What your assistant remembers');
    q.addEventListener('input', () => { open.edit = q.value; open.stamp ??= a.stamp; });
    const summary = el('textarea', 'words');
    summary.id = 'assistant-summary'; summary.rows = 5; summary.disabled = a.busy;
    summary.value = open.summary ?? a.summary ?? '';
    summary.setAttribute('aria-label', 'Conversation summary');
    summary.addEventListener('input', () => { open.summary = summary.value; open.summaryStamp ??= a.summaryStamp; });
    if (a.memoryWarning) page.append(el('p', 'warn', a.memoryWarning));
    memory.append(el('summary', null, 'What it remembers'), el('p', 'muted', 'Conversation summary'), summary,
      button('Save summary', async () => {
        if (await act({ action: 'summary', id: a.id, text: summary.value, seen: open.summaryStamp ?? a.summaryStamp }, 'Saved.')) {
          delete open.summary; delete open.summaryStamp; await load();
        }
      }), el('p', 'muted', 'Notes for this conversation. Jobs cannot read them.'), q,
      button('Save', async () => {
        if (await act({ action: 'notes', id: a.id, text: q.value, seen: open.stamp ?? a.stamp }, 'Saved.')) {
          delete open.edit; delete open.stamp; await load();
        }
      })); page.append(memory);
  }
  function manage(page) {
    const head = el('div', 'row plainrow job-heading'), title = el('div');
    title.append(el('h1', null, 'Your jobs'));
    head.append(title, button(open.add ? 'Close' : 'Add a job', () => { open.add = !open.add; paint(true); }, 'main'));
    page.append(head);
    if (open.add) guide.jobs(page);
    if (!data.helpers.length && !open.add) page.append(el('p', 'muted', 'Add a job to get started.'));
    const grid = el('div', 'manage-grid');
    for (const h of ordered(data.helpers)) {
      const card = el('div', 'manage-card'), link = button('', () => {
        enter(h.id);
        $('routine-back')?.focus();
      }, 'manage-open');
      const name = foodJob(h) ? 'Food' : mailJob(h) ? 'Mail' : h.name;
      const heading = el('span', 'manage-heading'), letter = el('span', 'routine-letter', Array.from(name)[0].toUpperCase());
      letter.setAttribute('aria-hidden', 'true');
      heading.append(letter, el('b', null, name === h.name ? name : name + ' · ' + h.name));
      if (hasNews(h)) {
        const dot = el('span', 'routine-dot'); dot.setAttribute('role', 'img'); dot.setAttribute('aria-label', 'Something is waiting');
        heading.append(dot);
      }
      link.id = 'manage-' + h.id;
      const last = h.runs.find((r) => r.end);
      const result = !last ? 'No reports yet.' : last.nothing ? 'Nothing new.' : last.error ? told(last.error)
        : last.stopped ? 'Stopped before it was done.' : brief(last.text);
      const next = [h, ...(h.tasks || [])].map((t) => t.next).filter(Boolean).sort()[0];
      const time = !data.assistant.on || !h.on ? 'Paused' : asking(h) || h.needsMail || h.needsFood || h.foodSetup ? 'Finish setup'
        : !next ? 'By hand' : h.used >= h.daily ? 'Daily limit reached' : 'Next ' + clock(next);
      link.append(heading, el('span', 'muted', aiName(h)), el('span', null, time),
        el('span', 'manage-result ' + (last?.error ? 'err' : 'muted'), result));
      if (h.busy) link.append(el('span', 'muted progress', progress(h) || 'Working…'));
      const on = toggle(h.on ? 'On' : 'Off', h.on, (yes) => act({ action: 'on', id: h.id, yes }));
      on.id = 'switch-' + h.id; on.setAttribute('aria-label', h.name);
      card.append(link, on); grid.append(card);
    }
    page.append(grid);
  }

  function paint(force) {
    if (!window.smia.showing('helpers')) return;
    const sign = JSON.stringify([data, form?.id, note, busy, at]);
    if (!force && sign === shown) return;
    const active = document.activeElement, inside = box.contains(active);
    if (!force && inside && active.matches('input, textarea, select') && active.id !== 'helper-say') return;
    shown = sign;
    const focus = active?.id, caret = active?.selectionStart, top = box.scrollTop;
    const page = el('div', 'narrow'), nav = data?.assistant && !form ? navigation() : el('div');
    swap(page, nav);
    const status = el('p', bad ? 'err' : 'muted', note === '…' ? 'One moment…' : note);
    status.setAttribute('role', 'status');
    if (form) paintForm(page);
    else if (!data) { if (!bad) page.append(el('p', 'muted', 'Loading…')); }
    else if (!owner) { if (!touring) address(); home(page); }
    else if (at === 'settings') settings(page);
    else if (one()) {
      room(page, one());
      $('helper-talk').scrollTop = open['at' + at] || 0;
    } else if (at === 'all') manage(page);
    else {
      conversation(page, data.assistant);
      const t = $('helper-talk');
      t.scrollTop = low ? t.scrollHeight : open.scroll || 0;
    }
    if (note) {
      if (bad) {
        const editor = page.querySelector?.('.task-editor');
        if (editor) editor.append(status);
        else page.prepend(status);
      } else page.append(status);
    }
    if (busy) for (const b of [...page.querySelectorAll('button'), ...nav.querySelectorAll('button')]) b.disabled = true;
    box.scrollTop = top;
    if (inside && focus && $(focus)) {
      $(focus).focus({ preventScroll: true });
      try { if (Number.isInteger(caret)) $(focus).setSelectionRange(caret, caret); } catch { /* a number field */ }
    }
    const current = $('routine-' + at);
    if (current) current.parentNode.scrollLeft = Math.max(0, current.offsetLeft - (current.parentNode.clientWidth - current.offsetWidth) / 2);
  }
  function news() {
    return (all?.helpers || []).flatMap((h) => {
      const w = waiting(h);
      if (w) return [[h.name, w === 1 ? 'One changed file waits for your yes' : w + ' changed files wait for your yes', h.id]];
      const report = h.runs.find(unread);
      return report ? [[h.name, report.error ? told(report.error) : brief(report.text) || 'It has a report for you', h.id]] : [];
    });
  }
  window.smia.helpers = {
    tabs, show, news, walk, addDesign, cardFor: guide.cardFor, WHEN, DAYS, CLOCK,
    async addModel(file) {
      await guide.look(true);
      if (!all) await load();
      select(''); guide.prefer(file); open.add = true; paint(true);
      $('assistant-name')?.focus();
    },
    async load(asked = false) {
      select(route()); guide.look(); paint(true);
      await load();
      walk(asked);
    },
    any: () => all?.assistants.some(a => ['starting', 'working'].includes(a.status))
  };
  let turn = 0; window.smia.every(3000, () => { if (window.smia.showing('helpers') || window.smia.helpers.any() ? true : ++turn % 10 === 0) return load(); }); load(); // paused while Smia is hidden
})();
