// Files: the project's files, what changed, earlier versions and proven results, with what runs now below.
(function () {
  const { $, el, button, get, clock } = window.smia, box = $('view-work');
  const TABS = [['source', 'Source'], ['changes', 'Changes'], ['history', 'Versions'], ['result', 'Results']], KIND = { new: 'New', changed: 'Changed', removed: 'Removed', renamed: 'Renamed' };
  let key = null, list = null, tab = 'source', name = null, version = null, asked = 0, dock = 'jobs', open = true, find = '';
  const api = (part, more) => get('/api/' + encodeURIComponent(key) + '/work?part=' + part + (more || '')).catch(() => { throw new Error('It could not be shown. The file or folder may be gone.'); });
  const tree = el('div', 'tree'), search = el('input'), names = el('div'), bench = el('div', 'bench'), tabs = el('div', 'tabs'), sheet = el('div', 'sheet'), below = el('div', 'dock'), dockTabs = el('div', 'tabs'), dockBody = el('div');
  search.type = 'search'; search.id = 'file-find'; search.placeholder = 'Find a file…'; search.setAttribute('aria-label', 'Find a file'); search.addEventListener('input', () => { find = search.value; paintNames(); }); tabs.setAttribute('role', 'tablist'); dockTabs.setAttribute('role', 'tablist'); sheet.tabIndex = 0; sheet.id = 'file-sheet';
  tree.append(search, names); below.append(dockTabs, dockBody); bench.append(tabs, sheet, below); box.append(tree, bench);
  const tabOf = (id, label, on, fn) => { const b = button(label, fn); b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(on)); b.dataset.tab = id; return b; };

  function item(f, label) { const b = button(label, () => { name = f; tab = 'source'; show(); }); b.title = f; b.dataset.file = f; b.setAttribute('aria-current', String(f === name)); return b; }
  function branch(files, at) { // one folder deep at a time, so big projects stay quick
    const out = [], folders = new Map(); for (const f of files) { const rest = f.slice(at.length), cut = rest.indexOf('/'); if (cut < 0) out.push(item(f, rest)); else { const d = rest.slice(0, cut); if (!folders.has(d)) folders.set(d, []); folders.get(d).push(f); } }
    return [...[...folders].map(([d, inner]) => { const x = el('details'), c = el('div'), fill = () => { if (!c.childNodes.length) c.append(...branch(inner, at + d + '/')); }; x.append(el('summary', null, d), c); x.addEventListener('toggle', () => { if (x.open) fill(); }); if (name?.startsWith(at + d + '/')) { fill(); x.open = true; } return x; }), ...out];
  }
  function paintNames() {
    if (!list) { names.replaceChildren(el('p', 'muted', 'Loading…')); return; } const q = find.trim().toLowerCase(), hits = q ? list.files.filter((f) => f.toLowerCase().includes(q)) : list.files;
    names.replaceChildren(...(q ? hits.slice(0, 300).map((f) => item(f, f)) : branch(hits, ''))); if (!hits.length) names.append(el('p', 'muted', q ? 'No file has that name.' : 'No files yet.')); if (list.more) names.append(el('small', 'muted', 'Only the first 5,000 files are listed.'));
  }
  /// A change with the colours of its language; the old and the new lines each have their own thread.
  function diff(text) {
    const X = window.smia.syntax, out = el('pre', 'diff'), lang = text.length > 300000 ? 0 : X.of(text.match(/^diff --git a\/.+? b\/(.+)$/m)?.[1] ?? ''); let now = X.fresh(), old = X.fresh();
    for (const l of text.split('\n')) {
      const kind = /^\+(?!\+\+ )/.test(l) ? 'add' : /^-(?!-- )/.test(l) ? 'del' : /^(@@|diff |index |\+\+\+ |--- |new file |deleted file |similarity |rename |old mode |new mode |Binary )/.test(l) ? 'at' : null, line = el('span', kind); if (l.startsWith('@@')) { now = X.fresh(); old = X.fresh(); }
      if (kind === 'at' || !l || !lang || !X.count()) line.textContent = l || ' '; else { line.append(l[0]); if (kind === 'del') X.paint(line, lang, old, l, 1); else { X.paint(line, lang, now, l, 1); if (!kind) old = structuredClone(now); } }
      out.append(line);
    }
    return out;
  }
  function patches(text) { return text.split(/^(?=diff --git )/m).filter((p) => p.trim()).map((p, i) => { if (!p.startsWith('diff --git ')) return el('p', null, p.trim()); const x = el('details', 'change'), n = p.match(/^\+\+\+ b\/(.+)$/m)?.[1] ?? p.match(/^diff --git a\/(.+?) b\//)?.[1] ?? 'File', add = (p.match(/^\+(?!\+\+ )/gm) || []).length, del = (p.match(/^-(?!-- )/gm) || []).length; x.open = i < 3 && p.length < 20000; const s = el('summary'); s.append(el('b', null, n), document.createTextNode('  +' + add + ' −' + del)); x.append(s, diff(p.trimEnd())); return x; }); }
  const NOGIT = 'This project has no Git, so there are no versions to compare. An agent can turn it on: ask in the chat.';
  const VIEW = {
    async source() {
      if (!name) return [el('p', 'muted', list?.files.length ? 'Choose a file on the left.' : 'No files yet. Ask for something in the chat, and the files show up here.')];
      await window.smia.syntax.ready; const f = await api('file', '&name=' + encodeURIComponent(name)), out = [el('b', null, f.name), el('p', 'muted', (f.bytes < 1000 ? f.bytes + ' bytes' : (f.bytes / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' kB') + ' · ' + clock(f.at))];
      if (f.image) { const i = el('img'); i.src = f.image; i.alt = f.name; return [...out, i]; } if (f.binary) return [...out, el('p', 'muted', 'This file is not text, so it cannot be shown here.')];
      const c = el('div', 'code'); const top = el('div', 'btns'); top.append(button('Edit', () => window.smia.code.open(f.name))); out.push(top); c.append(el('pre', null, f.text.replace(/\n$/, '').split('\n').map((_, i) => i + 1).join('\n')), window.smia.syntax.show(el('pre'), window.smia.syntax.of(f.name, f.text.split('\n')[0]), f.text)); if (f.cut) out.push(el('p', 'err', 'Only the start of this big file is shown.')); return [...out, c];
    },
    async changes() {
      const c = await api('changes'); if (!c.git) return [el('p', 'muted', NOGIT)]; if (!c.files.length) return [el('p', 'muted', 'Nothing has changed since the last saved version.')];
      const fresh = c.files.filter((f) => f.kind === 'new' && !c.text.includes(' b/' + f.name + '\n')), out = [el('p', 'muted', c.files.length + (c.files.length === 1 ? ' file differs' : ' files differ') + ' from the last saved version.'), ...patches(c.text)];
      if (fresh.length) { out.push(el('h2', null, 'New files'), ...fresh.map((f) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, f.name)); r.append(d, button('Show', () => { name = f.name; tab = 'source'; show(); })); return r; })); } if (c.cut) out.push(el('p', 'err', 'There is more than can be shown here.')); return out;
    },
    async history() {
      if (version) { const v = await api('history', '&id=' + version.id), b = el('div', 'btns'); b.append(button('Back', () => { version = null; show(); })); return [b, el('h1', null, version.title), el('p', 'muted', version.by + ' · ' + clock(version.at)), ...patches(v.text)]; }
      const h = await api('history'); if (!h.git) return [el('p', 'muted', NOGIT)]; if (!h.versions.length) return [el('p', 'muted', 'No version is saved yet.')];
      return h.versions.map((v) => { const r = el('div', 'row'), d = el('div'); d.append(el('b', null, v.title), el('p', 'muted', v.by + ' · ' + clock(v.at))); r.append(d, button('Show', () => { version = v; show(); })); return r; });
    },
    async result() {
      const done = window.smia.rows().filter((r) => r.status === 'done').sort((a, b) => (String(a.doneAt || '') < String(b.doneAt || '') ? 1 : -1)); if (!done.length) return [el('p', 'muted', 'Nothing is finished yet. Finished tasks show here with how they were checked.')];
      return done.slice(0, 200).map((r) => { const c = el('div', 'row'), d = el('div'); d.append(el('b', null, window.smia.no(r) + ' ' + r.title + (r.system ? ' (' + r.system + ')' : '')), el('p', 'muted', r.evidence || 'Nothing was written about how it was checked.')); if (r.doneAt) d.append(el('small', null, clock(r.doneAt))); c.append(d, el('span', r.evidence ? 'tag good' : 'tag ask', r.evidence ? 'Checked' : 'No proof')); return c; });
    },
  };
  async function show() {
    const mine = ++asked; paintTabs(); paintNames(); sheet.replaceChildren(el('p', 'muted', 'Loading…')); let out; try { out = await VIEW[tab](); } catch (e) { out = [el('p', 'err', e.message)]; } if (mine === asked) { sheet.replaceChildren(...out); sheet.scrollTop = 0; }
  }
  function paintTabs() { const held = tabs.contains(document.activeElement); tabs.replaceChildren(...TABS.map(([id, label]) => tabOf(id, label, id === tab, () => { tab = id; version = null; show(); }))); const r = button('Refresh', load); tabs.append(el('span', 'grow'), r); if (held) tabs.querySelector('[aria-selected="true"]').focus(); }
  let shown = '';
  function paintDock() {
    const rows = window.smia.rows(), busy = [...rows.filter(window.smia.live).map((r) => [r.claim.by, window.smia.no(r) + ' ' + r.title, r.claim.at]), ...window.smia.chat.busy().map((c) => ['Chat', c.title, c.at])], lines = rows.flatMap((r) => (Array.isArray(r.log) ? r.log : []).filter((l) => l?.at).map((l) => [l.by, window.smia.no(r) + ' ' + l.text, l.at])).sort((a, b) => (a[2] < b[2] ? 1 : -1)).slice(0, 60), sign = JSON.stringify([busy, lines.slice(0, 60), dock, open]); if (sign === shown) return; shown = sign;
    const n = el('span', 'muted', busy.length ? busy.length + ' running' : 'Nothing runs now'), fold = button(open ? 'Hide' : 'Show', () => { open = !open; paintDock(); }); fold.setAttribute('aria-expanded', String(open)); dockTabs.replaceChildren(tabOf('jobs', 'Running', open && dock === 'jobs', () => { dock = 'jobs'; open = true; paintDock(); }), tabOf('log', 'Log', open && dock === 'log', () => { dock = 'log'; open = true; paintDock(); }), el('span', 'grow'), n, fold);
    dockBody.hidden = !open; const show = dock === 'jobs' ? busy : lines; dockBody.replaceChildren(...show.map(([by, text, at]) => { const d = el('div', 'line'), t = el('span'); t.append(el('b', null, by + ' '), document.createTextNode(text)); d.append(el('small', null, clock(at)), t); return d; })); if (!show.length) dockBody.append(el('p', 'muted', dock === 'jobs' ? 'No agent or chat works on this project now.' : 'No work logged yet.'));
  }
  async function load() {
    const k = window.smia.key(); if (!k) return; if (k !== key) { key = k; list = null; name = version = null; find = search.value = ''; } paintTabs(); paintNames(); paintDock();
    try { const l = await api('files'); if (k !== key) return; list = l; if (name && !l.files.includes(name)) name = null; } catch (e) { list = { files: [] }; } show();
  }
  window.smia.diff = diff;
  window.smia.work = { load, tick: () => { if (!box.hidden) paintDock(); }, files: async () => { if (key !== window.smia.key() || !list) { const k = window.smia.key(), l = await get('/api/' + encodeURIComponent(k) + '/work?part=files').catch(() => null); return l?.files || []; } return list.files; }, open(f) { if (key !== window.smia.key()) { key = window.smia.key(); list = null; } name = f; tab = 'source'; window.smia.go('work'); } };
})();
