// Starting a project: a name, a place, what it should become, and the systems it is for.
(function () {
  const { $, el, button, get, post } = window.smia, dialog = $('start'), form = $('start-form');
  let info = null, state = null, busy = false, note = '', place = null, named = '';
  const blank = () => ({ name: '', mode: 'new', folder: '', goal: '', systems: [info.system], git: true });
  const field = (title, hint, control) => { const l = el('label', 'f', title); if (hint) l.append(el('small', null, hint)); l.append(control); return l; };
  const picks = (title, options, on, fn) => { const f = el('fieldset'); f.append(el('legend', null, title)); const p = el('div', 'picks'); for (const [v, n] of options) { const b = button(n, () => { fn(v); paint(); [...form.querySelectorAll('.picks button')].find((x) => x.textContent === n)?.focus(); }); b.setAttribute('aria-pressed', String(on(v))); p.append(b); } f.append(p); return f; };
  const input = (id, key, hint) => { const i = el('input'); i.type = 'text'; i.id = id; i.value = state[key]; i.placeholder = hint; i.addEventListener('input', () => { state[key] = i.value; }); return i; };
  function paint() {
    const goal = el('textarea'); goal.rows = 4; goal.value = state.goal; goal.placeholder = 'For example: a small program that sorts my photos by date'; goal.addEventListener('input', () => { state.goal = goal.value; });
    const name = input('start-name', 'name', 'My project'); name.maxLength = 60;
    const parts = [field('Name', '', name), picks('Where', [['new', 'A new folder'], ['have', 'A folder I have']], (v) => state.mode === v, (v) => { state.mode = v; })];
    if (state.mode === 'new') parts.push(el('p', 'hint', 'Made in ' + info.place + ', with Git to keep versions of your work. Change the place in Settings, General.'));
    else {
      const f = input('start-folder', 'folder', 'Full path of the folder'), l = el('datalist'); l.id = 'start-folders'; for (const x of info.folders) l.append(new Option(x, x)); f.setAttribute('list', 'start-folders');
      f.addEventListener('change', () => { if (!state.name && f.value) { state.name = f.value.split(/[\\/]/).filter(Boolean).at(-1) || ''; name.value = state.name; } });
      const list = el('div', 'folders'), go = async (to) => { try { place = await get('/api/projects?folder=' + encodeURIComponent(to)); } catch { return; } const first = state.folder; state.folder = to ? place.folder : first; if (to && (!state.name || state.name === named)) state.name = named = place.folder.split(/[\\/]/).filter(Boolean).at(-1) || ''; paint(); form.querySelector('.folders button')?.focus(); };
      if (place) { if (place.up) list.append(button('↑ Up', () => go(place.up))); for (const x of place.folders) list.append(button(x.split(/[\\/]/).at(-1), () => go(x))); if (!place.folders.length) list.append(el('p', 'hint', 'No folders in here. This one is chosen.')); } else go('');
      const own = button('Choose in your file manager…', async () => { own.disabled = true; note = ''; try { const r = await post('/api/choose', { title: 'Choose the project folder' }); if (r.folder) { state.folder = r.folder; await go(r.folder); return; } } catch (e) { note = e.message; } paint(); }); own.type = 'button';
      list.setAttribute('role', 'group'); list.setAttribute('aria-label', 'Folders in ' + (place?.folder || ''));
      parts.push(field('Folder', 'Nothing in it is changed; the board is added beside your files. Click a folder to choose it.', f), l, own, list);
    }
    parts.push(field('What do you want to make?', 'Becomes the first task: an agent plans the steps from it.', goal),
      picks('Made for', ['Linux', 'Windows', 'macOS', 'Android', 'iOS', 'Web'].map((n) => [n, n]), (v) => state.systems.includes(v), (v) => { state.systems = state.systems.includes(v) ? state.systems.filter((x) => x !== v) : [...state.systems, v]; }));
    if (note) { const n = el('p', 'err', note); n.setAttribute('role', 'alert'); parts.push(n); }
    const ends = el('div', 'ends'), go = el('button', 'main', busy ? 'Starting…' : 'Start project'); go.disabled = busy; ends.append(button('Cancel', () => dialog.close()), go); parts.push(ends);
    form.replaceChildren(...parts);
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); if (busy) return; note = '';
    if (state.mode === 'have' && !state.folder.trim()) { note = 'Choose the folder'; paint(); return; }
    busy = true; paint();
    try {
      const made = await post('/api/projects', { action: 'new', name: state.name, goal: state.goal, systems: state.systems, ...(state.mode === 'have' ? { folder: state.folder } : {}) }), planned = Boolean(state.goal.trim());
      state = null; dialog.close(); await window.smia.open(made.key); window.smia.showSide('chat'); if (planned) window.smia.chat.suggest(made.key, 'Plan the first version with me: read task 001, ask me what you need to know, then put the steps on the board.');
    } catch (x) { note = x.message; }
    busy = false; if (state) paint();
  });
  window.smia.start = async () => { note = ''; try { info = await get('/api/projects'); } catch (e) { return; } state ||= blank(); place = null; paint(); dialog.showModal(); $('start-name').focus(); };
  $('new-project').addEventListener('click', window.smia.start); $('close-start').addEventListener('click', () => dialog.close());
})();
