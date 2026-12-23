// The bottom panel: a terminal in the project's folder, what the AI is doing now, the problems and the board's log.
// Opened with the panel button at the bottom of the left menu or Ctrl+`. Nothing here reaches the internet.
(() => {
  const { $, el, get, post, remember, recall } = window.smia;
  const TABS = [['term', 'Terminal'], ['ai', 'AI at work'], ['problems', 'Problems'], ['log', 'Log']];
  const panel = $('panel'), head = el('div', 'panel-head'), tabs = el('div', 'panel-tabs'), body = el('div', 'panel-body'), tools = el('div', 'panel-tools');
  let tab = recall('smia-panel-tab') || 'term', key = null, timer = 0, aiChat = null, logFilter = '';
  const api = (p) => '/api/' + encodeURIComponent(key) + p;
  tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Bottom panel');
  const close = el('button', 'panel-x', '×'); close.type = 'button'; close.setAttribute('aria-label', 'Close the bottom panel'); close.addEventListener('click', () => toggle(false));
  head.append(tabs, tools, close); panel.append(el('div', 'panel-drag'), head, body);

  // ---- Showing, size and tabs
  function toggle(on = panel.hidden) {
    panel.hidden = !on; remember('smia-panel', on ? '1' : '0'); window.smia.wake(); $('toggle-panel')?.setAttribute('aria-pressed', String(on));
    if (on) { key = window.smia.key(); paint(); } else { clearTimeout(timer); if (panel.contains(document.activeElement)) $('toggle-panel')?.focus(); }
  }
  panel.style.height = (recall('smia-panel-height') || 260) + 'px';
  panel.querySelector('.panel-drag').onpointerdown = (e) => {
    const y0 = e.clientY, h0 = panel.offsetHeight; e.target.setPointerCapture(e.pointerId);
    e.target.onpointermove = (m) => { const h = Math.max(120, Math.min(innerHeight - 160, h0 + y0 - m.clientY)); panel.style.height = h + 'px'; };
    e.target.onpointerup = () => { e.target.onpointermove = null; remember('smia-panel-height', String(panel.offsetHeight)); term.fit(); };
  };
  function paint() {
    tabs.replaceChildren(...TABS.map(([id, name]) => { const b = el('button', null, name); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(id === tab)); b.id = 'panel-tab-' + id; b.addEventListener('click', () => { tab = id; remember('smia-panel-tab', id); paint(); }); if (id === 'problems' && problems.length) b.append(el('span', 'count', String(problems.length))); return b; }));
    body.setAttribute('role', 'tabpanel'); body.setAttribute('aria-labelledby', 'panel-tab-' + tab); tools.replaceChildren(); clearTimeout(timer);
    if (!key) { body.replaceChildren(el('p', 'muted', 'Open a project first.')); return; }
    ({ term: term.show, ai: showAi, problems: showProblems, log: showLog })[tab]();
  }

  // ---- Terminal: the shell's output is read with escape codes for colour; cursor moves are left out.
  const COLOURS = ['#2e3436', '#cc3333', '#3fa34d', '#c4a000', '#3465a4', '#a347ba', '#2aa1b3', '#d3d7cf', '#6e7375', '#ef5050', '#5fd16d', '#e5c43c', '#6a9eef', '#c27ad6', '#4fd0e0', '#f4f4f2'];
  const term = (() => {
    const of = new Map(); // project → { id, since, screen, lines, line, style, alive, note }
    let screenEl = null; const attached = new Set(); // projects whose open terminal was looked for after a reload
    // A screen like a real terminal's: rows of cells, a cursor, a scroll region, the alternate screen and scrollback.
    const blank = (cols = 120, rows = 30) => ({ id: null, since: 0, cols, rows, grid: Array.from({ length: rows }, () => []), back: [], r: 0, c: 0, top: 0, bottom: rows - 1, style: {}, saved: null, alt: null, cursor: true, alive: false, note: '', rest: '' });
    function size() { const w = screenEl?.clientWidth || body.clientWidth || 900, h = screenEl?.clientHeight || body.clientHeight || 220; return { cols: Math.max(20, Math.floor((w - 16) / 7.8)), rows: Math.max(5, Math.floor((h - 8) / 17)) }; }
    function sgr(style, codes) {
      const c = codes.length ? codes : [0];
      for (let i = 0; i < c.length; i++) {
        const n = c[i];
        if (n === 0) { for (const k of Object.keys(style)) delete style[k]; }
        else if (n === 1) style.bold = true; else if (n === 22) style.bold = false; else if (n === 3) style.italic = true; else if (n === 23) style.italic = false;
        else if (n === 4) style.under = true; else if (n === 24) style.under = false; else if (n === 7) style.inverse = true; else if (n === 27) style.inverse = false;
        else if (n >= 30 && n <= 37) style.fg = COLOURS[n - 30]; else if (n >= 90 && n <= 97) style.fg = COLOURS[n - 82]; else if (n === 39) delete style.fg;
        else if (n >= 40 && n <= 47) style.bg = COLOURS[n - 40]; else if (n >= 100 && n <= 107) style.bg = COLOURS[n - 92]; else if (n === 49) delete style.bg;
        else if ((n === 38 || n === 48) && c[i + 1] === 5) { const v = c[i + 2]; style[n === 38 ? 'fg' : 'bg'] = v < 16 ? COLOURS[v] : v < 232 ? `rgb(${[36, 6, 1].map((d) => { const x = Math.floor((v - 16) / d) % 6; return x ? x * 40 + 55 : 0; }).join(',')})` : `rgb(${Array(3).fill((v - 232) * 10 + 8).join(',')})`; i += 2; }
        else if ((n === 38 || n === 48) && c[i + 1] === 2) { style[n === 38 ? 'fg' : 'bg'] = `rgb(${c[i + 2]},${c[i + 3]},${c[i + 4]})`; i += 4; }
      }
    }
    function scrollUp(t, n = 1) { for (let i = 0; i < n; i++) { const [gone] = t.grid.splice(t.top, 1); if (!t.alt && t.top === 0) { t.back.push(gone); if (t.back.length > 3000) t.back.shift(); } t.grid.splice(t.bottom, 0, []); } }
    function scrollDown(t, n = 1) { for (let i = 0; i < n; i++) { t.grid.splice(t.bottom, 1); t.grid.splice(t.top, 0, []); } }
    function write(t, text, answer = () => {}) {
      text = t.rest + text; t.rest = '';
      const row = () => t.grid[t.r], fit = () => { t.r = Math.max(0, Math.min(t.rows - 1, t.r)); t.c = Math.max(0, Math.min(t.cols - 1, t.c)); };
      const erase = (line, from, to) => { for (let x = from; x < Math.min(to, line.length); x++) line[x] = { ch: ' ', bg: t.style.bg }; if (to >= t.cols) line.length = Math.min(line.length, from); };
      const lf = () => { if (t.r === t.bottom) scrollUp(t); else if (t.r < t.rows - 1) t.r++; };
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (ch < ' ' && ch !== '\x1b' && ch !== '\x07') t.wrap = false; // a real terminal waits at the last column; a move ends that, a colour does not
        if (ch === '\x1b') {
          const rest = text.slice(i + 1);
          if (!rest.length || (/^[[\]]/.test(rest) && !/^(\[[\x20-\x3f]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\))/.test(rest) && rest.length < 400)) { t.rest = text.slice(i); break; } // the rest comes in the next part
          const csi = /^\[([?>=!]?)([\d;:]*)([\x20-\x2f]*)([@-~])/.exec(rest), osc = /^\][^\x07\x1b]*(\x07|\x1b\\)/.exec(rest);
          if (csi) {
            i += csi[0].length; const [, priv, raw, , f] = csi, nums = raw ? raw.split(/[;:]/).map((v) => Number(v) || 0) : [], n = nums[0] || 1;
            if (priv === '?') { const on = f === 'h'; for (const m of nums) { if (m === 25) t.cursor = on; if ((m === 1049 || m === 47 || m === 1047) && on !== !!t.alt) { if (on) { t.alt = { grid: t.grid, r: t.r, c: t.c }; t.grid = Array.from({ length: t.rows }, () => []); t.r = t.c = 0; } else { ({ grid: t.grid, r: t.r, c: t.c } = t.alt); t.alt = null; } } } continue; }
            if (priv) continue;
            switch (f) {
              case 'm': sgr(t.style, nums); break;
              case 'A': t.r = Math.max(t.r < t.top ? 0 : t.top, t.r - n); break; case 'B': case 'e': t.r = Math.min(t.r > t.bottom ? t.rows - 1 : t.bottom, t.r + n); break;
              case 'C': case 'a': t.c += n; break; case 'D': t.c -= n; break; case 'E': t.r += n; t.c = 0; break; case 'F': t.r -= n; t.c = 0; break;
              case 'G': case '`': t.c = n - 1; break; case 'd': t.r = n - 1; break; case 'H': case 'f': t.r = (nums[0] || 1) - 1; t.c = (nums[1] || 1) - 1; break;
              case 'K': { const l = row(), m = nums[0] || 0; if (m === 0) erase(l, t.c, t.cols); else if (m === 1) erase(l, 0, t.c + 1); else erase(l, 0, t.cols); break; }
              case 'J': { const m = nums[0] || 0; if (m === 0) { erase(row(), t.c, t.cols); for (let y = t.r + 1; y < t.rows; y++) t.grid[y] = []; } else if (m === 1) { for (let y = 0; y < t.r; y++) t.grid[y] = []; erase(row(), 0, t.c + 1); } else { t.grid = t.grid.map(() => []); if (m === 3) t.back = []; } break; }
              case 'X': erase(row(), t.c, t.c + n); break; case 'P': row().splice(t.c, n); break; case '@': row().splice(t.c, 0, ...Array.from({ length: n }, () => ({ ch: ' ' }))); row().length = Math.min(row().length, t.cols); break;
              case 'L': if (t.r >= t.top && t.r <= t.bottom) for (let k = 0; k < n; k++) { t.grid.splice(t.bottom, 1); t.grid.splice(t.r, 0, []); } break;
              case 'M': if (t.r >= t.top && t.r <= t.bottom) for (let k = 0; k < n; k++) { t.grid.splice(t.r, 1); t.grid.splice(t.bottom, 0, []); } break;
              case 'S': scrollUp(t, n); break; case 'T': scrollDown(t, n); break;
              case 'r': t.top = (nums[0] || 1) - 1; t.bottom = Math.min(t.rows - 1, (nums[1] || t.rows) - 1); if (t.top >= t.bottom) { t.top = 0; t.bottom = t.rows - 1; } t.r = t.c = 0; break;
              case 's': t.saved = { r: t.r, c: t.c }; break; case 'u': if (t.saved) ({ r: t.r, c: t.c } = t.saved); break;
              case 'n': if (nums[0] === 6) answer(`\x1b[${t.r + 1};${t.c + 1}R`); else if (nums[0] === 5) answer('\x1b[0n'); break;
              case 'c': answer('\x1b[?1;2c'); break;
            }
            if (f !== 'm') t.wrap = false; fit(); continue;
          }
          if (osc) { i += osc[0].length; continue; }
          const e = rest[0]; i++;
          if ('78MDEc'.includes(e)) t.wrap = false;
          if (e === '7') t.saved = { r: t.r, c: t.c }; else if (e === '8' && t.saved) ({ r: t.r, c: t.c } = t.saved);
          else if (e === 'M') { if (t.r === t.top) scrollDown(t); else if (t.r > 0) t.r--; } else if (e === 'D') lf(); else if (e === 'E') { lf(); t.c = 0; }
          else if (e === 'c') Object.assign(t, blank(t.cols, t.rows), { id: t.id, since: t.since, alive: t.alive, back: t.back });
          else if ('()*+'.includes(e)) i++;
          continue;
        }
        if (ch === '\n' || ch === '\v' || ch === '\f') lf(); else if (ch === '\r') t.c = 0; else if (ch === '\b') t.c = Math.max(0, t.c - 1);
        else if (ch === '\t') t.c = Math.min(t.cols - 1, (Math.floor(t.c / 8) + 1) * 8);
        else if (ch < ' ' || ch === '\x7f') continue;
        else {
          if (t.wrap) { t.c = 0; lf(); t.wrap = false; }
          const l = row(); while (l.length < t.c) l.push({ ch: ' ' }); l[t.c] = { ch, ...t.style }; if (t.c >= t.cols - 1) t.wrap = true; else t.c++;
        }
      }
    }
    function draw(t) {
      if (!screenEl?.isConnected) return; const low = screenEl.scrollHeight - screenEl.scrollTop - screenEl.clientHeight < 30;
      const out = document.createDocumentFragment(), lines = t.alt ? t.grid : [...t.back, ...t.grid], last = lines.length - t.rows; let end = lines.length;
      if (!t.alt) { while (end > last + t.r + 1 && !lines[end - 1].length) end--; } // no empty rows under the prompt
      for (let n = 0; n < end; n++) {
        const line = lines[n], row = el('div', 'tline'), at = n - last === t.r && t.alive && t.cursor ? t.c : -1; let run = null, sig = '';
        const cells = at >= line.length ? [...line, ...Array.from({ length: at - line.length + 1 }, () => ({ ch: ' ' }))] : line;
        cells.forEach((c, x) => {
          const fg = c.inverse ? c.bg || 'var(--card)' : c.fg, bg = c.inverse ? c.fg || 'var(--fg)' : c.bg, s = [fg, bg, c.bold, c.italic, c.under].join('|'), cursor = x === at;
          if (s !== sig || cursor || !run) { run = el('span'); if (fg) run.style.color = fg; if (bg) run.style.background = bg; if (c.bold) run.style.fontWeight = '700'; if (c.italic) run.style.fontStyle = 'italic'; if (c.under) run.style.textDecoration = 'underline'; if (cursor) run.className = 'cur'; row.append(run); sig = cursor ? '' : s; }
          run.textContent += c.ch; if (cursor) run = null;
        });
        out.append(row);
      }
      screenEl.replaceChildren(out); if (low) screenEl.scrollTop = screenEl.scrollHeight;
    }
    // Read only while somebody can see it. Out of sight it gets one small sign of life now and then, so a long command
    // goes on, and what it wrote meanwhile is read when it is shown again.
    const shown = (k) => k === key && tab === 'term' && !panel.hidden && !document.hidden;
    function rest(t) {
      clearTimeout(t.resting);
      t.resting = setTimeout(async () => {
        if (of.get(t.key) !== t || !t.id || !t.alive || t.reading) return; if (shown(t.key)) { pump(t.key); return; }
        try { if (!(await post(api0(t.key, '/term'), { action: 'keep', id: t.id })).alive) return; } catch (e) { if (e.answered) return; }
        rest(t);
      }, 45000);
    }
    document.addEventListener('visibilitychange', () => { if (key && shown(key)) pump(key); });
    async function pump(k) {
      const t = of.get(k); if (!t || t.reading) return; t.reading = true;
      while (t.id && of.get(k) === t) {
        if (!shown(k)) { t.reading = false; return rest(t); }
        try { const r = await post(api0(k, '/term'), { action: 'read', id: t.id, since: t.since }); if (of.get(k) !== t) return; t.since = r.next; t.alive = r.alive; if (r.out) write(t, r.out, (reply) => send(reply, t)); if (k === key && tab === 'term') draw(t); if (!r.alive) { t.reading = false; return paintTools(); } }
        catch (e) { t.alive = false; t.reading = false; t.note = e.message; if (k === key && tab === 'term') { paintTools(); draw(t); } return; }
      }
    }
    const api0 = (k, p) => '/api/' + encodeURIComponent(k) + p;
    async function start() {
      const k = key, z = size(), t = Object.assign(blank(z.cols, z.rows), { key: k }); of.set(k, t); t.note = 'Starting…'; paintTools();
      try { const r = await post(api('/term'), { action: 'open', ...z }); Object.assign(t, { id: r.id, alive: true, note: '' }); }
      catch (e) { t.note = e.message; } if (k === key && tab === 'term') term.show(); else pump(k);
    }
    async function stop() { const t = of.get(key); of.delete(key); if (t?.id) try { await post(api('/term'), { action: 'close', id: t.id }); } catch { /* gone */ } paint(); }
    // Keys go one request at a time and in order; keys typed meanwhile go together in the next one.
    function send(data, t = of.get(key)) {
      if (!t?.id || !t.alive) return; t.queue = (t.queue || '') + data; if (t.sending) return; t.sending = true;
      (async () => { while (t.queue && t.alive) { const d = t.queue; t.queue = ''; try { await post(api0(t.key, '/term'), { action: 'input', id: t.id, data: d }); } catch (e) { t.note = e.message; paintTools(); break; } } t.sending = false; })();
    }
    const KEYS = { Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D', Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~', PageUp: '\x1b[5~', PageDown: '\x1b[6~' };
    function key2(e) {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') { navigator.clipboard?.writeText(getSelection().toString()); e.preventDefault(); return; }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'v') return; // the paste event sends it
      if (e.ctrlKey && e.key === '`') return; // the panel's own shortcut
      // Shift+Tab always leaves the terminal, and a shell that has ended takes no keys at all.
      if ((e.key === 'Tab' && e.shiftKey) || !of.get(key)?.alive) return;
      let d = null;
      if (e.ctrlKey && !e.altKey && e.key.length === 1 && /[a-z@[\\\]^_]/i.test(e.key)) d = String.fromCharCode(e.key.toUpperCase().charCodeAt(0) & 31);
      else if (KEYS[e.key]) d = KEYS[e.key]; else if (e.key.length === 1 && !e.metaKey) d = (e.altKey ? '\x1b' : '') + e.key;
      if (d !== null) { e.preventDefault(); send(d); }
    }
    function paintTools() {
      if (tab !== 'term') return; const t = of.get(key); tools.replaceChildren();
      if (t?.note) tools.append(el('span', 'muted', t.note)); else if (t?.id) tools.append(el('span', 'muted', t.alive ? 'In the project\'s folder · Ctrl+Shift+C/V to copy and paste · Shift+Tab to leave' : 'The shell has ended'));
      const again = el('button', null, t?.id ? 'New terminal' : 'Open a terminal'); again.type = 'button'; again.addEventListener('click', async () => { if (t?.id) await stop(); start(); }); tools.append(again);
      if (t?.id) { const x = el('button', null, 'Close'); x.type = 'button'; x.addEventListener('click', stop); tools.append(x); }
    }
    return {
      show() {
        screenEl = el('div', 'term'); screenEl.tabIndex = 0; screenEl.setAttribute('role', 'log'); screenEl.setAttribute('aria-label', 'Terminal: type here to write to the shell. Shift+Tab leaves it.');
        screenEl.onkeydown = key2; screenEl.onpaste = (e) => { e.preventDefault(); send(e.clipboardData.getData('text').replace(/\r?\n/g, '\r')); };
        body.replaceChildren(screenEl); const t = of.get(key);
        if (!t && !attached.has(key)) { attached.add(key); const k = key; post(api('/term'), { action: 'list' }).then((r) => { const own = (r.terminals || []).find((x) => x.alive); if (!own || of.has(k)) return; const z = size(); of.set(k, Object.assign(blank(z.cols, z.rows), { key: k, id: own.id, alive: true })); if (k === key && tab === 'term') term.show(); else pump(k); }).catch(() => {}); }
        if (!t) { const p = el('div', 'term-start'), b = el('button', 'main', 'Open a terminal'); b.type = 'button'; b.addEventListener('click', start); p.append(el('p', null, 'Your own shell, started in this project\'s folder. Only you use it: an assistant never gets one.'), b); body.replaceChildren(p); }
        else { draw(t); if (t.id && t.alive) pump(key); setTimeout(() => screenEl?.focus(), 0); }
        paintTools();
      },
      fit() { /* the shell keeps the size it got; a new terminal takes the new size */ },
      write, blank,
    };
  })();

  // ---- AI at work: the steps of the chat the AI is busy with, and a line to write to it.
  async function showAi() {
    const k = key, box = el('div', 'ai-feed'), form = el('form', 'panel-ask'), input = el('input'), send = el('button', 'main', 'Send'), stop = el('button', null, 'Stop');
    input.placeholder = 'Write to the AI; it reads it after its current step'; input.setAttribute('aria-label', 'Message to the AI that is working'); send.type = 'submit'; stop.type = 'button';
    form.append(input, send, stop); body.replaceChildren(box, form);
    const pick = el('select'); pick.setAttribute('aria-label', 'Which chat to follow'); tools.append(pick);
    form.onsubmit = async (e) => { e.preventDefault(); const text = input.value.trim(); if (!text || !aiChat) return; try { await post(api('/chat'), { action: 'send', id: aiChat, text, files: [] }); input.value = ''; } catch (er) { box.append(el('p', 'tline bad', er.message)); } };
    stop.addEventListener('click', async () => { if (aiChat) try { await post(api('/chat'), { action: 'stop', id: aiChat }); } catch { /* ended */ } });
    pick.onchange = () => { aiChat = pick.value || null; tick(); };
    async function tick() {
      if (k !== key || tab !== 'ai' || panel.hidden) return;
      try {
        const list = await get(api('/chat')), chats = Array.isArray(list) ? list : [];
        if (!chats.some((c) => c.id === aiChat)) aiChat = (chats.find((c) => c.busy) || chats[0])?.id || null;
        if (document.activeElement !== pick) { pick.replaceChildren(...chats.map((c) => new Option((c.busy ? '● ' : '') + c.title.replace(/^\[3D workbench\]\s*/, ''), c.id))); pick.value = aiChat || ''; }
        const c = aiChat ? await get(api('/chat') + '?id=' + aiChat) : null; if (k !== key || tab !== 'ai') return;
        const low = box.scrollHeight - box.scrollTop - box.clientHeight < 30, rows = [];
        if (!c) rows.push(el('p', 'muted', 'No chat yet. Start one in the chat panel; what the AI does shows here.'));
        else for (const m of (c.messages || []).slice(-6)) {
          rows.push(el('div', 'tline ' + (m.by === 'you' || m.mine ? 'you' : 'ai'), `${new Date(m.at).toLocaleTimeString()}  ${m.by === 'you' || m.mine ? 'You' : m.by || 'AI'}: ${String(m.text || '').replace(/\s+/g, ' ').slice(0, 220)}`));
          for (const s of m.steps || []) rows.push(el('div', 'tline step', '  › ' + s));
        }
        for (const q of c?.queue || []) rows.push(el('div', 'tline wait', '  ⧗ waits: ' + q.text));
        if (c?.busy) rows.push(el('div', 'tline busy', '  ● working…'));
        box.replaceChildren(...rows); stop.disabled = !c?.busy; if (low) box.scrollTop = box.scrollHeight;
      } catch (e) { box.replaceChildren(el('p', 'tline bad', e.message)); }
      clearTimeout(timer); timer = setTimeout(tick, 1500);
    }
    tick();
  }

  // ---- Problems: errors from anywhere in Smia, newest first; each can be cleared.
  const problems = [];
  function problem(where, text, go) {
    const t = String(text || '').trim(); if (!t) return; const last = problems[0];
    if (last && last.where === where && last.text === t) { last.at = new Date(); last.times++; } else problems.unshift({ where, text: t.slice(0, 600), go, at: new Date(), times: 1 });
    problems.length = Math.min(problems.length, 200); if (!panel.hidden) { if (tab === 'problems') showProblems(); else paintCount(); }
  }
  function paintCount() { const b = $('panel-tab-problems'); if (!b) return; b.querySelector('.count')?.remove(); if (problems.length) b.append(el('span', 'count', String(problems.length))); }
  function showProblems() {
    tools.replaceChildren(); const clear = el('button', null, 'Clear'); clear.type = 'button'; clear.addEventListener('click', () => { problems.length = 0; paint(); }); if (problems.length) tools.append(clear);
    body.replaceChildren(problems.length ? el('ul', 'problems', '') : el('p', 'muted', 'No problems. Errors from builds, the 3D page, chats and jobs show here.'));
    const ul = body.querySelector('ul'); for (const p of problems) { const li = el('li'); li.append(el('b', null, p.where), el('span', null, ' ' + p.text + (p.times > 1 ? ` (${p.times}×)` : '')), el('small', 'muted', ' ' + p.at.toLocaleTimeString())); if (p.go) { const b = el('button', null, 'Show'); b.type = 'button'; b.addEventListener('click', p.go); li.append(b); } ul.append(li); }
    paintCount();
  }
  addEventListener('error', (e) => problem('Smia', e.message)); addEventListener('unhandledrejection', (e) => problem('Smia', e.reason?.message || String(e.reason)));
  // The pages' own messages that read as errors: the 3D page's status, the chat's notes.
  new MutationObserver((list) => {
    for (const m of list) { const n = m.target.nodeType === 1 ? m.target : m.target.parentElement; if (!n?.closest) continue; const msg = n.closest('#msg3d, .bad, [role="alert"]'); if (!msg || panel.contains(msg)) continue;
      const t = msg.textContent.trim(); if (t && (/^(error|line \d+|could not|can't|cannot|failed|the board server answered)/i.test(t) || msg.matches('.bad, [role="alert"]'))) { const view = window.smia.view(); problem(view === 'models' ? '3D' : view, t, () => window.smia.use(key || window.smia.key())); } }
  }).observe(document.querySelector('main') || document.body, { subtree: true, childList: true, characterData: true });

  // ---- Log: the board's own record of claims, work and finished rows, newest last.
  function showLog() {
    const k = key, filter = el('input'); filter.placeholder = 'Filter…'; filter.value = logFilter; filter.setAttribute('aria-label', 'Filter the log'); tools.replaceChildren(filter);
    const box = el('div', 'ai-feed'); body.replaceChildren(box);
    const draw = () => {
      const all = window.smia.rows().flatMap((r) => (r.log || []).map((l) => ({ ...l, row: window.smia.no(r), title: r.title }))).sort((a, b) => String(a.at).localeCompare(String(b.at))).slice(-400);
      const f = logFilter.toLowerCase(), shown = f ? all.filter((l) => `${l.by} ${l.row} ${l.title} ${l.text}`.toLowerCase().includes(f)) : all;
      const low = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
      box.replaceChildren(...(shown.length ? shown.map((l) => el('div', 'tline ' + (/^done/.test(l.text) ? 'done' : /^claimed/.test(l.text) ? 'claim' : /fail|error|blocked/i.test(l.text) ? 'bad' : ''), `${new Date(l.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}  ${l.row} ${l.by || ''}: ${l.text}`)) : [el('p', 'muted', all.length ? 'Nothing matches.' : 'The board has no work logged yet.')]));
      if (low) box.scrollTop = box.scrollHeight;
    };
    filter.oninput = () => { logFilter = filter.value; draw(); };
    const tick = () => { if (k !== key || tab !== 'log' || panel.hidden) return; draw(); timer = setTimeout(tick, 2000); }; tick();
  }

  // ---- Wiring
  $('toggle-panel').addEventListener('click', () => toggle());
  addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === '`') { e.preventDefault(); toggle(); } });
  addEventListener('hashchange', () => { const k = window.smia.key(); if (k !== key && !panel.hidden) { key = k; paint(); } });
  window.smia.every(1000, () => { const k = window.smia.key(); if (k && k !== key) { key = k; paint(); } }, () => !panel.hidden); // only while the panel is open
  window.smia.panel = { toggle, problem, show: (t) => { tab = t; toggle(true); }, term };
  if (recall('smia-panel') === '1') toggle(true);
})();
