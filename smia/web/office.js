// The agent office: each agent the board knows of, drawn at work. Working at its desk with what it said last,
// off to the arcade when it has been quiet a while, hand up when it waits for you, on the couch with no task,
// and confetti when it just finished one. Click an agent to open its task. The cards below say the same in words.
(() => {
  const QUIET = 10 * 60e3, RECENT = 24 * 3600e3, CHEER = 90e3, H = 300, SEAT = 92;
  const box = document.getElementById('office'); if (!box) return;
  const canvas = document.createElement('canvas'), ctx = canvas.getContext?.('2d'), tip = document.createElement('p');
  canvas.setAttribute('role', 'img'); canvas.tabIndex = 0; tip.className = 'muted office-tip';
  box.append(canvas, tip); // without a 2D canvas the office still says in words who does what
  const still = matchMedia?.('(prefers-reduced-motion: reduce)');
  const people = new Map(); let rows = [], frame = 0, last = 0, drawn = 0, confetti = [], width = 900, hover = null, seen = false, stale = false;
  // Nothing runs while the office is out of sight: the browser says when it comes into view, and only then is it worked out and drawn.
  const shown = () => seen && !document.hidden;
  if (globalThis.IntersectionObserver) new IntersectionObserver((e) => { seen = e.at(-1).isIntersecting; if (seen && stale) update(rows); else start(); }).observe(box);
  else seen = true; // no observer (a test page): treat it as in view
  document.addEventListener?.('visibilitychange', () => { if (shown() && stale) update(rows); else start(); });

  const hue = (name) => { let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
  const css = (v, d) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || d;
  const ago = (ms) => (ms < 60e3 ? 'just now' : Math.round(ms / 60e3) + ' min ago');

  /// Who is in the office and what each is doing, from the board's rows.
  function cast(now = Date.now()) {
    const seen = new Map();
    for (const r of rows) for (const l of Array.isArray(r.log) ? r.log : []) {
      if (!l?.by || l.by === 'owner' || l.by === 'you' || now - Date.parse(l.at) > RECENT) continue;
      const p = seen.get(l.by) || { name: l.by, said: null, row: null, done: null }; if (!p.said || l.at > p.said.at) p.said = { ...l, row: r };
      if (/^done/.test(l.text) && (!p.done || l.at > p.done.at)) p.done = { at: l.at, row: r }; seen.set(l.by, p);
    }
    for (const r of rows) if (r.claim?.by && r.status !== 'done' && r.status !== 'dropped') { const p = seen.get(r.claim.by) || { name: r.claim.by, said: null, done: null }; p.row = r; seen.set(r.claim.by, p); }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 12).map((p) => {
      const mine = p.row && (p.row.log || []).filter((l) => l.by === p.name && l.at >= (p.row.claim?.at || '')).at(-1), since = Date.parse(mine?.at || p.row?.claim?.at || 0);
      const mood = !p.row ? 'idle' : p.row.status === 'waiting' ? 'waiting' : now - since > QUIET ? 'quiet' : 'working';
      return { ...p, mood, since, words: mood === 'working' && mine && !mine.start ? mine.text : '', cheer: p.done && now - Date.parse(p.done.at) < CHEER ? p.done : null };
    });
  }

  // ---- Places in the room: desks along the left, the arcade, coffee and the couch on the right.
  const desk = (i) => ({ x: 70 + (i % 6) * 118, y: i < 6 ? 150 : 255 });
  const spot = (p, i) => {
    if (p.mood === 'working' || p.mood === 'waiting') { const d = desk(i); return { x: d.x + 12, y: d.y - 14 }; } // seated behind the desk
    if (p.mood === 'quiet') return { x: width - 230 + (i % 3) * 14, y: 150 + (i % 2) * 8 };
    return { x: width - 140 + (i % 4) * 26, y: 236 + (i % 2) * 10 };
  };

  function update(list) {
    rows = Array.isArray(list) ? list : []; if (!shown()) { stale = true; return; } stale = false; const now = Date.now(), all = cast(now);
    for (const [name] of people) if (!all.some((p) => p.name === name)) people.delete(name);
    all.forEach((p, i) => {
      const at = spot(p, i), had = people.get(p.name);
      if (had?.cheer?.at !== p.cheer?.at && p.cheer) for (let k = 0; k < 40; k++) confetti.push({ x: at.x, y: at.y - 40, vx: (Math.random() - 0.5) * 160, vy: -80 - Math.random() * 120, c: `hsl(${Math.random() * 360} 90% 60%)`, life: 1.6 });
      people.set(p.name, { ...p, i, to: at, x: had?.x ?? at.x, y: had?.y ?? at.y, step: had?.step ?? 0 });
    });
    const words = { working: 'working', quiet: 'quiet for a while', waiting: 'waiting for you', idle: 'free' };
    const summary = all.length ? all.map((p) => `${p.name} is ${words[p.mood]}${p.row ? ' on ' + window.smia.no(p.row) + ' ' + p.row.title : ''}`).join('; ') : 'Nobody has worked on this board today.';
    canvas.setAttribute('aria-label', 'The agent office. ' + summary); tip.textContent = all.length ? 'Click an agent to open its task.' : 'Agents show up here when they take a task.';
    start();
  }

  // ---- Drawing
  function room(t) {
    const bg = css('--card', '#1f2125'), line = css('--line', '#34373d');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, width, H);
    ctx.fillStyle = line; for (let x = 0; x < width; x += 40) ctx.fillRect(x, 0, 1, 60); ctx.fillRect(0, 60, width, 2); // wall panels
    ctx.globalAlpha = 0.25; for (let x = 0; x < width; x += 48) for (let y = 62; y < H; y += 48) { ctx.fillStyle = (x / 48 + y / 48) % 2 ? line : bg; ctx.fillRect(x, y, 48, 48); } ctx.globalAlpha = 1;
    // window with sky that follows the clock
    const hr = new Date().getHours(), day = hr >= 7 && hr < 19; ctx.fillStyle = day ? '#7cc4f2' : '#1b2350'; ctx.fillRect(width / 2 - 70, 12, 140, 40);
    ctx.fillStyle = day ? '#fff6b0' : '#f0f0e0'; ctx.beginPath(); ctx.arc(width / 2 + 40, 28, day ? 9 : 6, 0, 7); ctx.fill(); ctx.strokeStyle = line; ctx.lineWidth = 3; ctx.strokeRect(width / 2 - 70, 12, 140, 40); ctx.fillStyle = line; ctx.fillRect(width / 2 - 1, 12, 2, 40);
    // arcade cabinet
    const ax = width - 210; ctx.fillStyle = '#5b2a86'; ctx.fillRect(ax, 76, 46, 74); ctx.fillStyle = '#111'; ctx.fillRect(ax + 6, 84, 34, 26);
    ctx.fillStyle = `hsl(${(t * 90) % 360} 90% 60%)`; ctx.fillRect(ax + 10 + Math.sin(t * 3) * 8 + 8, 92, 6, 6); ctx.fillStyle = '#ffd34d'; ctx.fillRect(ax + 6, 116, 34, 6);
    ctx.fillStyle = css('--muted', '#a6adb8'); ctx.font = '10px system-ui'; ctx.fillText('ARCADE', ax + 3, 72);
    // coffee machine and couch
    const cx = width - 60; ctx.fillStyle = '#6b6f78'; ctx.fillRect(cx, 92, 34, 52); ctx.fillStyle = '#2a2c31'; ctx.fillRect(cx + 6, 110, 22, 18); ctx.fillStyle = '#c97b3a'; ctx.fillRect(cx + 12, 122, 10, 6);
    if (!still?.matches) { ctx.strokeStyle = css('--muted', '#aaa'); ctx.lineWidth = 1; for (let k = 0; k < 2; k++) { ctx.beginPath(); const s = (t * 20 + k * 9) % 18; ctx.moveTo(cx + 15 + k * 4, 104 - s); ctx.quadraticCurveTo(cx + 19 + k * 4, 100 - s, cx + 15 + k * 4, 96 - s); ctx.stroke(); } }
    ctx.fillStyle = '#3d6f8c'; ctx.fillRect(width - 160, 240, 130, 30); ctx.fillRect(width - 160, 222, 130, 14); ctx.fillStyle = '#335e77'; ctx.fillRect(width - 166, 228, 10, 42); ctx.fillRect(width - 34, 228, 10, 42);
    // plant
    const px = width / 2 + 100; ctx.fillStyle = '#8b5a3c'; ctx.fillRect(px - 10, 76, 20, 22); ctx.fillStyle = '#3fa34d'; for (const [dx, dy] of [[0, -14], [-8, -6], [8, -8], [-3, -22], [6, -18]]) { ctx.beginPath(); ctx.ellipse(px + dx, 74 + dy, 6, 10, dx / 10, 0, 7); ctx.fill(); }
  }
  function deskAt(i, p, t) {
    const d = desk(i), on = p && (p.mood === 'working' || p.mood === 'waiting') && Math.abs(p.x - p.to.x) < 2;
    ctx.fillStyle = '#9a6b45'; ctx.fillRect(d.x - 42, d.y - 22, 84, 10); ctx.fillStyle = '#7d5536'; ctx.fillRect(d.x - 38, d.y - 12, 6, 26); ctx.fillRect(d.x + 32, d.y - 12, 6, 26); ctx.fillStyle = '#86593a'; ctx.fillRect(d.x - 38, d.y - 12, 76, 14);
    const m = d.x - 34; ctx.fillStyle = '#26282d'; ctx.fillRect(m, d.y - 50, 32, 24); ctx.fillRect(m + 13, d.y - 26, 6, 4);
    ctx.fillStyle = on ? `hsl(${hue(p.name)} 70% 45%)` : '#3a3d44'; ctx.fillRect(m + 3, d.y - 47, 26, 18);
    if (on && p.mood === 'working') { ctx.fillStyle = 'rgba(255,255,255,.8)'; for (let k = 0; k < 4; k++) ctx.fillRect(m + 5, d.y - 44 + k * 4, 4 + ((k * 7 + Math.floor(t * 6)) % 16), 2); }
    ctx.fillStyle = '#4a4d55'; ctx.fillRect(d.x + 2, d.y - 25, 22, 3); // keyboard
  }
  function person(p, t) {
    const h = hue(p.name), moving = Math.hypot(p.to.x - p.x, p.to.y - p.y) > 2, sit = !moving && p.mood !== 'quiet', y = p.y, x = p.x, b = still?.matches ? 0 : t;
    const skin = `hsl(${(h * 7) % 40 + 15} 45% ${55 + (h % 20)}%)`, shirt = `hsl(${h} 65% 50%)`;
    ctx.fillStyle = 'rgba(0,0,0,.18)'; ctx.beginPath(); ctx.ellipse(x, y + 26, 14, 4, 0, 0, 7); ctx.fill();
    // legs
    ctx.fillStyle = '#2f3542'; const swing = moving ? Math.sin(b * 12) * 5 : 0;
    if (sit) { ctx.fillRect(x - 8, y + 12, 7, 12); ctx.fillRect(x + 1, y + 12, 7, 12); } else { ctx.fillRect(x - 7 + swing, y + 10, 6, 16); ctx.fillRect(x + 1 - swing, y + 10, 6, 16); }
    // body and arms
    ctx.fillStyle = shirt; ctx.fillRect(x - 10, y - 8, 20, 22);
    const typing = p.mood === 'working' && !moving, wave = p.mood === 'waiting' && !moving;
    ctx.fillStyle = skin;
    if (typing) { ctx.fillRect(x - 13, y - 2 + Math.sin(b * 20) * 1.5, 5, 10); ctx.fillRect(x + 8, y - 2 + Math.cos(b * 20) * 1.5, 5, 10); }
    else if (wave) { ctx.fillRect(x - 13, y - 4, 5, 12); ctx.save(); ctx.translate(x + 10, y - 6); ctx.rotate(-2.6 + Math.sin(b * 6) * 0.3); ctx.fillRect(0, 0, 5, 16); ctx.restore(); }
    else if (p.mood === 'quiet' && !moving) { ctx.fillRect(x - 13, y - 6, 5, 10); ctx.fillRect(x + 8, y - 6, 5, 10); ctx.fillStyle = '#222'; ctx.fillRect(x - 8, y - 8, 16, 8); ctx.fillStyle = `hsl(${(b * 200) % 360} 90% 60%)`; ctx.fillRect(x - 5, y - 7, 4, 3); }
    else { ctx.fillRect(x - 13, y - 6, 5, 14); ctx.fillRect(x + 8, y - 6, 5, 14); }
    // head, hair and eyes
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(x, y - 18, 10, 0, 7); ctx.fill();
    ctx.fillStyle = `hsl(${(h * 3) % 360} 35% 25%)`; ctx.beginPath(); ctx.arc(x, y - 21, 10, Math.PI, 0); ctx.fill();
    const blink = Math.sin(b * 2 + h) > 0.97; ctx.fillStyle = '#1a1a1a'; if (!blink) { ctx.fillRect(x - 5, y - 18, 2, 3); ctx.fillRect(x + 3, y - 18, 2, 3); } else { ctx.fillRect(x - 5, y - 17, 3, 1); ctx.fillRect(x + 3, y - 17, 3, 1); }
    if (p.mood === 'idle' && !moving) { ctx.fillStyle = '#fff'; ctx.fillRect(x + 12, y - 2, 8, 10); ctx.fillStyle = '#c97b3a'; ctx.fillRect(x + 13, y - 1, 6, 3); } // a coffee
    if (p.mood === 'idle' && !moving && !p.cheer && !still?.matches && Math.sin(b + h) > 0.6) { ctx.fillStyle = css('--muted', '#aaa'); ctx.font = '11px system-ui'; ctx.fillText('z', x + 12, y - 30 - ((b * 8) % 10)); }
    // name tag
    ctx.font = '600 11px system-ui'; const label = p.name.length > 14 ? p.name.slice(0, 13) + '…' : p.name, w = ctx.measureText(label).width + 10;
    ctx.fillStyle = hover === p.name ? css('--act', '#3fd193') : 'rgba(0,0,0,.55)'; round(x - w / 2, y + 30, w, 15, 7); ctx.fill(); ctx.fillStyle = '#fff'; ctx.fillText(label, x - w / 2 + 5, y + 41);
    // what it says
    const say = p.cheer ? `Done! ${window.smia.no(p.cheer.row)} ✓` : wave ? '! I need you' : p.mood === 'quiet' && !moving ? `quiet ${ago(Date.now() - p.since)}…` : typing && p.words ? p.words : '';
    if (say) bubble(x, y - 34, say, p.cheer ? '#2e9e5b' : wave ? '#d9822b' : null);
  }
  function round(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function bubble(x, y, text, colour) {
    ctx.font = '11px system-ui'; const words = String(text).replace(/\s+/g, ' ').split(' '), lines = []; let cur = '';
    for (const w of words) { if (ctx.measureText(cur + ' ' + w).width > 150 && cur) { lines.push(cur); cur = w; if (lines.length === 2) break; } else cur = cur ? cur + ' ' + w : w; }
    if (lines.length < 2 && cur) lines.push(cur); else if (cur && lines.length === 2) lines[1] = lines[1].replace(/.{0,2}$/, '…');
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 14, h = lines.length * 13 + 8, bx = Math.max(4, Math.min(width - w - 4, x - w / 2)), by = Math.max(2, y - h);
    ctx.fillStyle = colour || '#ffffff'; round(bx, by, w, h, 7); ctx.fill(); if (!colour) { ctx.strokeStyle = 'rgba(0,0,0,.25)'; ctx.lineWidth = 1; ctx.stroke(); } ctx.beginPath(); ctx.moveTo(x - 4, by + h); ctx.lineTo(x, by + h + 6); ctx.lineTo(x + 4, by + h); ctx.fill();
    ctx.fillStyle = colour ? '#fff' : '#1c1e22'; lines.forEach((l, k) => ctx.fillText(l, bx + 7, by + 15 + k * 13));
  }

  function draw(now) {
    frame = 0; if (now - drawn < 33 && !still?.matches) { start(); return; } drawn = now; // 30 frames a second is plenty for a little office
    const t = now / 1000, dt = Math.min(0.1, (now - (last || now)) / 1000); last = now;
    const w = Math.max(560, box.clientWidth || 900), dpr = globalThis.devicePixelRatio || 1;
    if (w !== width || canvas.width !== Math.round(w * dpr)) { width = w; canvas.width = Math.round(w * dpr); canvas.height = Math.round(H * dpr); canvas.style.width = w + 'px'; canvas.style.height = H + 'px'; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); room(t);
    const list = [...people.values()];
    for (const p of list) { p.to = spot(p, p.i); const dx = p.to.x - p.x, dy = p.to.y - p.y, d = Math.hypot(dx, dy), v = still?.matches ? d : 70 * dt; if (d > 0.5) { p.x += (dx / d) * Math.min(d, v); p.y += (dy / d) * Math.min(d, v); } }
    // Empty desks first; a seated agent, then its desk in front of it; then everyone else from the back of the room forward.
    const deskOf = new Map(list.filter((p) => (p.mood === 'working' || p.mood === 'waiting') && Math.hypot(p.to.x - p.x, p.to.y - p.y) < 2).map((p) => [p.i, p]));
    for (let i = 0; i < Math.max(4, Math.min(12, list.length)); i++) { const p = deskOf.get(i); if (p) person(p, t); deskAt(i, p, t); }
    for (const p of list.filter((q) => !deskOf.has(q.i) || deskOf.get(q.i) !== q).sort((a, b) => a.y - b.y)) person(p, t);
    confetti = confetti.filter((c) => (c.life -= dt) > 0); for (const c of confetti) { c.vy += 260 * dt; c.x += c.vx * dt; c.y += c.vy * dt; ctx.fillStyle = c.c; ctx.fillRect(c.x, c.y, 4, 4); }
    if (!list.length) { ctx.fillStyle = css('--muted', '#aaa'); ctx.font = '13px system-ui'; ctx.fillText('The office is empty. Agents come in when they take a task.', 70, 110); }
    if (!still?.matches || confetti.length || [...people.values()].some((p) => Math.hypot(p.to.x - p.x, p.to.y - p.y) > 0.5)) start(); // with less motion: one drawing per change
  }
  function start() { if (!frame && ctx && shown()) frame = requestAnimationFrame(draw); }

  // ---- Clicking an agent opens its task
  const at = (e) => { const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; return [...people.values()].find((p) => Math.abs(p.x - x) < 16 && y > p.y - 30 && y < p.y + 46); };
  canvas.addEventListener('mousemove', (e) => { const p = at(e); hover = p?.name || null; canvas.style.cursor = p?.row ? 'pointer' : ''; canvas.title = p ? p.name + (p.row ? ': ' + window.smia.no(p.row) + ' ' + p.row.title : '') : ''; });
  canvas.addEventListener('click', (e) => { const p = at(e); if (p?.row) window.smia.task(p.row.id); });
  canvas.addEventListener('keydown', (e) => { if (e.key !== 'Enter') return; const p = [...people.values()].find((q) => q.row); if (p) window.smia.task(p.row.id); });
  window.smia.office = { update, cast: (list, now) => { rows = list; return cast(now); } };
})();
