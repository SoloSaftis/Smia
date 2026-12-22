// Plugins and MCP servers: two pages in the left bar for browsing, adding and turning off.
(function () {
  const { $, el, button, toggle, twice, rowOf, get, post, remember, recall, installs, source } = window.smia;
  const SITES = [['mcpservers.org', 'https://mcpservers.org/search?query='], ['mcp.so', 'https://mcp.so/search?q='], ['Toolradar', 'https://toolradar.com/search?q=']];
  const link = (text, href) => { const a = el('a', 'button', text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  const muted = (text) => el('p', 'muted', text), err = (text) => { const p = el('p', 'err', text); p.setAttribute('role', 'alert'); return p; };
  /// A search field that outlives every new drawing of what is under it.
  function search(id, label, hint, fn) {
    const f = el('form', 'field'), i = el('input'); i.type = 'search'; i.id = id; i.placeholder = hint; i.setAttribute('aria-label', label); f.append(i, el('button', 'main', 'Search'));
    f.addEventListener('submit', (e) => { e.preventDefault(); fn(i.value.trim()); }); return [f, i];
  }
  /// One page: name, what it is, tabs, and the chosen tab's fixed top with what changes under it.
  function pageOf(id, title, line, tabs) {
    const box = $('view-' + id), wrap = el('div', 'narrow wide'), bar = el('div', 'tabs'), top = el('div'), body = el('div'), lead = el('p', 'muted', line + ' '); let tab = recall('smia-tab-' + id), built = false; if (!tabs.some((t) => t[0] === tab)) tab = tabs[0][0];
    const what = button('Plugin or MCP server?', () => window.smia.shell.help('kinds'), 'linky'); lead.append(what); bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', title); body.className = 'results'; wrap.append(el('h1', null, title), lead, bar, top, body);
    for (const [t, name] of tabs) { const b = button(name, () => open(t)); b.dataset.tab = t; b.id = `tab-${id}-${t}`; b.setAttribute('role', 'tab'); bar.append(b); } bar.addEventListener('keydown', (e) => { const n = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!n) return; const all = [...bar.children], b = all[(all.findIndex((x) => x.dataset.tab === tab) + n + all.length) % all.length]; b.focus(); b.click(); });
    const spec = () => tabs.find((t) => t[0] === tab)[2];
    function draw() { if (!built) return; const was = document.activeElement, name = body.contains(was) ? was.getAttribute('aria-label') || was.textContent : ''; body.replaceChildren(...spec().body().filter(Boolean)); if (name) [...body.querySelectorAll('button, input, select')].find((x) => (x.getAttribute('aria-label') || x.textContent) === name)?.focus(); }
    function open(t) { tab = t; built = true; remember('smia-tab-' + id, t); if (!wrap.parentNode) box.replaceChildren(wrap); for (const b of bar.children) { const on = b.dataset.tab === t; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; } top.replaceChildren(...(spec().top?.() || [])); box.scrollTop = 0; draw(); spec().load?.(); }
    return { open, draw, tab: () => tab, load: () => { if (built) { draw(); spec().load?.(); } else open(tab); }, count: (t, n) => { const b = $(`tab-${id}-${t}`); if (b) b.textContent = tabs.find((x) => x[0] === t)[1] + (n ? '  ' + n : ''); } };
  }
  const card = (title, lines, ...ends) => { const c = el('div', 'card offer'), foot = el('div', 'btns'); c.append(el('b', null, title)); for (const l of lines) if (l) c.append(typeof l === 'string' ? el('p', null, l) : l); foot.append(...ends.filter(Boolean)); c.append(foot); return c; };
  const cards = (list) => { const g = el('div', 'cards'); g.append(...list); return g; };

  // ---- Plugins of Claude Code
  let have = null, shelf = null, note = '', words = '', asked = 0;
  const KINDS = [['', 'Most used'], ['github', 'GitHub'], ['design', 'Design'], ['documents', 'Documents'], ['database', 'Databases'], ['test', 'Testing'], ['security', 'Security'], ['review', 'Reviewing'], ['data', 'Data'], ['marketing', 'Marketing']];
  async function look() { try { have = await get('/api/plugins'); note = ''; } catch (e) { note = e.message; } plugins.count('mine', mine().length); plugins.draw(); }
  const mine = () => (have?.claude || []).filter((x) => !x.id.endsWith('@builtin'));
  async function browse(q) { words = q; const now = ++asked; shelf = { busy: true }; plugins.draw(); let out; try { out = await post('/api/plugins', { action: 'browse', query: q }); } catch (e) { out = { more: [], error: e.message }; } if (now === asked) { shelf = out; plugins.draw(); } }
  const plugins = pageOf('plugins', 'Plugins', 'Packages that teach Claude Code new skills. They count for every project on this computer.', [
    ['browse', 'Browse', {
      top() { const [f, i] = search('plugin-words', 'Find a plugin', 'What should it help with? For example: slides', browse); i.value = words; const chips = el('div', 'chips'); for (const [q, name] of KINDS) chips.append(button(name, () => { i.value = q; browse(q); })); return [f, chips]; },
      load() { if (!have) look(); if (!shelf) browse(''); else installs.load(); },
      body() {
        if (have && !have.claude) return [muted('Claude Code was not found on this computer. Get it under Settings, Engines.')];
        const out = [note && err(note), shelf?.error && err(shelf.error)]; if (!shelf || shelf.busy) return [...out, muted('Looking…')]; if (!shelf.more.length && !shelf.error) return [...out, muted('Nothing found. Try other words.')];
        return [...out, muted((words ? 'Found for "' + words + '"' : 'Most used') + '. Get fetches one exact version, looks for viruses and turns it on. A plugin runs with your own rights, so take only what you need.'), cards(shelf.more.map((m) => {
          const id = 'plugin:' + m.id, here = m.have || have?.claude?.some((x) => x.id === m.id), b = button('Get', async () => { b.disabled = true; note = ''; try { await post('/api/plugins', { action: 'get', id: m.id }); } catch (x) { note = x.message; } await installs.load(); plugins.draw(); }, 'main'); b.setAttribute('aria-label', 'Get ' + m.name); b.disabled = installs.busy(id);
          return card(m.name, [m.description, el('small', null, 'From ' + m.from + (m.users ? ' · ' + m.users.toLocaleString('en') + ' installs' : '')), installs.show(id)], here ? el('span', 'tag good', 'Installed') : b, m.fixed ? null : el('span', 'tag ask', 'Version not fixed'), source(m.repo));
        }))];
      } }],
    ['mine', 'Installed', {
      load() { look(); },
      body() {
        if (!have) return [note ? err(note) : muted('Loading…')]; if (!have.claude) return [muted('Claude Code was not found on this computer.')];
        const list = mine().sort((a, b) => b.enabled - a.enabled || a.id.localeCompare(b.id)); return [note && err(note), muted('Turn off what you do not use: agents are quicker with less. A change counts from the next Claude session.'), ...(list.length ? list.map((p) => rowOf(p.id.split('@')[0], [p.from === 'synced' ? 'From your Claude account; change it there' : p.version && 'Version ' + p.version], p.change ? named(toggle(p.enabled ? 'On' : 'Off', p.enabled, async (on) => { try { have = { ...have, ...await post('/api/plugins', { action: 'switch', id: p.id, on }) }; note = ''; } catch (e) { note = e.message; } plugins.draw(); }), p.id.split('@')[0]) : el('span', 'muted', p.enabled ? 'On' : 'Off'))) : [muted('None yet.')])];
      } }],
  ]);
  function named(b, name) { b.setAttribute('aria-label', name); return b; }

  // ---- MCP servers: checked ones shut in a container, and the ones Claude and Codex start themselves
  let needs = [], found = null, last = '', servers = null, craft = null, said = '', saying = '', turn = 0;
  async function find(what, name) { last = name; const now = ++turn; found = { busy: true }; mcp.draw(); let out; try { out = await post('/api/plugins', { action: 'find', ...what }); } catch (e) { out = { tools: [], error: e.message }; } if (now === turn) { found = out; mcp.draw(); } }
  async function act(body) { saying = 'Saving…'; said = ''; mcp.draw(); let ok = true; try { servers = await post('/api/mcp', body); } catch (e) { said = e.message; ok = false; } saying = ''; counts(); mcp.draw(); return ok; }
  const counts = () => { mcp.count('project', Object.values(tools()).filter(Boolean).length); if (servers) mcp.count('computer', (servers.claude?.length || 0) + (servers.codex?.length || 0)); if (craft) mcp.count('craft', craft.apps.length); };
  async function list() { try { servers = await get('/api/mcp'); said = ''; } catch (e) { said = e.message; } counts(); mcp.draw(); if (!craft) await crafts(get('/api/craft')); }
  async function crafts(asking) { try { craft = await asking; } catch (e) { craft = { apps: [], error: e.message }; } counts(); mcp.draw(); }
  const tools = () => window.smia.meta().tools || {}, WHO = [['claude', 'Claude Code'], ['codex', 'Codex']], says = () => [saying && muted(saying), said && err(said)];
  const decide = (name, patch, t = tools()[name]) => window.smia.change({ tools: { [name]: { decidedAt: new Date().toISOString(), ...patch } }, $expect: { $tools: { [name]: t?.at || null } } });
  const mcp = pageOf('mcp', 'MCP servers', 'Connections that let any AI do new things: use a browser, read a database, draw in an app.', [
    ['find', 'Find', {
      top() {
        const [f, i] = search('tool-words', 'Find an MCP server', 'What should agents be able to do? Or paste an address you found', (q) => { if (q) find({ query: q }, q); }); i.value = last && !needs.some((n) => n.what === last) ? last : ''; const out = [f]; f.append(...[]);
        if (recall('smia-sites') !== '0') { const s = el('div', 'chips sites'); s.append(el('span', 'muted', 'Look on:')); for (const [name, url] of SITES) { const a = link(name, url.split('/search')[0]); a.addEventListener('click', () => { const q = i.value.trim(); a.href = q && !/^https?:/.test(q) ? url + encodeURIComponent(q) : url.split('/search')[0]; }); s.append(a); } out.push(s); } return out;
      },
      async load() { installs.load(); if (!needs.length) { try { needs = (await get('/api/needs')).needs; } catch (e) { found ??= { tools: [], error: e.message }; } mcp.draw(); } },
      body() {
        const out = []; if (found?.busy) return [muted('Searching and checking…')]; if (found?.error) out.push(err(found.error));
        if (found?.tools) {
          const back = button('All subjects', () => { found = null; last = ''; $('tool-words').value = ''; mcp.draw(); }), head = el('div', 'headline'), b = el('div', 'btns'); b.append(back); head.append(el('h2', null, 'Found for: ' + last), b); out.push(head);
          if (found.unlisted) { const p = el('div', 'row warn'), d = el('div'); d.append(el('b', null, 'This one is not on a checked list'), muted('Smia cannot check it or shut it in. Read its page; if you trust the maker, add it yourself with the start command written there.' + (found.tools.length ? ' These are close to it:' : ''))); p.append(d, button('Add it myself', () => mcp.open('add'))); out.push(p); } else if (!found.tools.length && !found.error) out.push(muted('Nothing suitable found. Try other words, or look on one of the sites above.'));
          if (found.tools.length) out.push(cards(found.tools.map((t) => {
            const on = tools()[t.name]?.status === 'allowed', b = button('Add to this project', async () => { b.disabled = true; try { await post('/api/plugins', { action: 'add', board: window.smia.key(), name: t.name }); await window.smia.again(); await installs.load(); counts(); mcp.draw(); } catch (e) { b.disabled = false; b.after(err(e.message)); } }, 'main'); b.setAttribute('aria-label', 'Add ' + (t.title || t.name));
            return card(t.title || t.name, [t.description, el('small', null, t.why.join('; ')), installs.show('tool:' + t.name)], on ? el('span', 'tag good', 'Added') : b, el('span', 'tag ' + (t.verdict === 'safe' ? 'good' : 'ask'), t.verdict === 'safe' ? 'Checked: safe' : 'Look before you add'), source(t.repo));
          }))); return out;
        }
        out.push(el('h2', null, 'What do you need?')); const g = el('div', 'cards'); for (const n of needs) { const c = el('button', 'card'); c.type = 'button'; c.append(el('b', null, n.name), el('p', null, n.what.charAt(0).toUpperCase() + n.what.slice(1))); c.addEventListener('click', () => find({ need: n.need }, n.name)); g.append(c); }
        out.push(g, muted('Smia searches Docker\'s reviewed servers and the official MCP registry, and sends only your words. What you add here runs shut in a container.')); return out;
      } }],
    ['project', 'This project', {
      body() {
        const all = Object.entries(tools()).filter(([, t]) => t), out = [muted('Servers the agents may use in ' + window.smia.project() + ', shut in a container.')]; if (window.smia.problem()) out.push(err(window.smia.problem()));
        if (!all.length) { const n = el('div', 'none'), b = el('div', 'btns'); b.append(button('Find one', () => mcp.open('find'), 'main')); n.append(muted('None yet. Agents ask you when they need one.'), b); out.push(n); }
        for (const [name, t] of all) {
          const alone = t.status === 'allowed' && t.unattended === 'asked', ask = t.status === 'asked', on = t.status === 'allowed', ends = [], owner = { decidedBy: 'owner' };
          if (ask) ends.push(button('Allow', () => decide(name, { status: 'allowed', ...owner }, t), 'main'), button('Do not allow', () => decide(name, { status: 'refused', ...owner }, t)));
          else if (alone) ends.push(button('Allow for background workers', () => decide(name, { unattended: 'allowed' }, t)), button('Only while I watch', () => decide(name, { unattended: 'refused' }, t)));
          else if (t.verdict !== 'no') ends.push(named(toggle(on ? 'Allowed' : 'Off', on, (yes) => decide(name, { status: yes ? 'allowed' : 'refused', ...owner }, t)), t.title || name));
          for (const b of ends) b.disabled = window.smia.saving(); out.push(rowOf(t.title || name, [t.description, (ask ? 'Waits for you: ' : '') + (t.why || []).join('; '), t.reason && (t.askedBy || 'An agent') + ' wants it for: ' + t.reason, source(t.repo)], ...ends));
        }
        return out;
      } }],
    ['computer', 'Claude and Codex', {
      load: list,
      body() {
        const out = [muted('Servers these programs start themselves, in every project. They run with your own rights, not shut in, and count from the next session.'), ...says()]; if (!servers) return [...out, said ? null : muted('Loading…')];
        for (const [where, name] of WHO) {
          out.push(el('h2', null, name)); const all = servers[where]; if (!all) { out.push(muted('Not found on this computer.')); continue; }
          if (!all.some((x) => x.board)) out.push(rowOf('ToDoBoard', ['Lets ' + name + ' see and work your boards in every session.'], button('Add', () => act({ action: 'add', where, name: 'todoboard', line: 'board' }), 'main')));
          for (const x of all) { const b = twice('Remove', () => act({ action: 'remove', where, name: x.name })); out.push(rowOf(x.name, [x.what], el('span', x.on ? 'tag good' : 'tag', x.board ? 'Your board' : x.on ? 'On' : 'Off'), b)); }
        } return out;
      } }],
    ['craft', 'ArtCraft apps', {
      load() { if (!servers || !craft) list(); },
      body() {
        if (!craft || !servers) return [...says(), muted('Looking for Craft apps…')]; const again = el('div', 'btns'); again.append(button('Look again', () => { craft = null; mcp.draw(); crafts(post('/api/craft', {})); })); if (!craft.apps.length) return [craft.error ? err(craft.error) : muted('No Craft apps with an MCP server were found on this computer.'), again];
        const n = craft.apps.filter((a) => a.tools && !a.shared).length, has = (w, a) => (servers[w] || []).find((x) => x.app === a.id);
        return [muted(n + ' apps on this computer have their own MCP server. The first line reaches all of them with only a few tools, so agents stay quick; add a single app only when you use it a lot.' + (craft.apps.some((a) => a.held) ? ' Apps marked "one folder" may use only ' + craft.folder + '.' : '')), ...says(),
          ...craft.apps.map((a) => rowOf(a.name, [a.tools ? a.tools + ' tools' + (a.held ? ' · one folder' : '') : a.error, a.off ? el('p', 'err', a.off) : null], ...(a.tools ? WHO.filter(([w]) => servers[w]).map(([w, name]) => (has(w, a) ? el('span', 'tag good', 'In ' + name) : named(button('Add to ' + name, () => act({ action: 'add', where: w, app: a.id }), a.shared ? 'main' : ''), `Add ${a.name} to ${name}`))) : []))), again];
      } }],
    ['add', 'Add yourself', {
      top() {
        const f = el('form', 'stack'), where = el('select'), name = el('input'), line = el('input'), part = (label, x, hint) => { const l = el('label', 'f', label); x.setAttribute('aria-label', label); if (hint) { x.type = 'text'; x.placeholder = hint; } l.append(x); return l; }; for (const [v, n] of WHO) where.append(new Option(n, v)); where.value = recall('smia-mcp-where') === 'codex' ? 'codex' : 'claude';
        name.id = 'mcp-name'; line.id = 'mcp-line'; const go = el('button', 'main', 'Add'), b = el('div', 'btns'); b.append(go); f.append(part('For', where), part('Name', name, 'For example: my-notes'), part('Address or start command', line, 'https://… or the command from the server\'s own page'), b);
        f.addEventListener('submit', async (e) => { e.preventDefault(); go.disabled = true; const ok = await act({ action: 'add', where: where.value, name: name.value.trim(), line: line.value.trim() }); go.disabled = false; if (ok) { name.value = line.value = ''; mcp.open('computer'); } }); return [muted('For a server that is not on a checked list. It runs with your own rights, so add only what you trust.'), f];
      },
      body: says }],
  ]);

  installs.watch(async (over) => { if (over && have) { try { have = await get('/api/plugins'); } catch (e) { note = e.message; } } if (window.smia.view() === 'plugins') plugins.draw(); if (window.smia.view() === 'mcp') mcp.draw(); });
  let sign = '';
  window.smia.plugins = { load: plugins.load, open: plugins.open };
  window.smia.mcp = { load: () => { counts(); mcp.load(); }, open: (t) => mcp.open(t), tick() { const now = JSON.stringify([window.smia.key(), tools(), window.smia.saving(), window.smia.problem()]); if (now === sign) return; sign = now; counts(); if (['project', 'find'].includes(mcp.tab())) mcp.draw(); } };
})();
