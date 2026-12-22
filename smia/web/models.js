// The 3D page: the project's models, a turning preview of STL and OBJ drawn here with WebGL, and opening a
// model in Blender or QymCAD. Nothing is fetched from outside: it works offline.
(function () {
  const { $, el, button, get, post } = window.smia, box = $('view-models');
  const NAMES = { blender: 'Blender', qymcad: 'QymCAD' };
  let data = null, shown = null, note = '', bad = false, asked = 0, last = null, find = '';

  // ---- Reading models: a flat list of triangles, 9 numbers each.
  function stl(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), count = bytes.byteLength >= 84 ? view.getUint32(80, true) : -1;
    if (count >= 0 && 84 + count * 50 === bytes.byteLength) { // binary
      const out = new Float32Array(count * 9);
      for (let i = 0; i < count; i++) for (let j = 0; j < 9; j++) out[i * 9 + j] = view.getFloat32(84 + i * 50 + 12 + j * 4, true);
      return out;
    }
    const text = new TextDecoder().decode(bytes), v = [...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap((m) => [+m[1], +m[2], +m[3]]);
    return new Float32Array(v.slice(0, v.length - (v.length % 9)));
  }
  function obj(bytes) {
    const at = [], out = [];
    for (const line of new TextDecoder().decode(bytes).split('\n')) {
      const p = line.trim().split(/\s+/);
      if (p[0] === 'v') at.push([+p[1], +p[2], +p[3]]);
      else if (p[0] === 'f') { const ids = p.slice(1).map((x) => { const n = parseInt(x, 10); return n < 0 ? at.length + n : n - 1; }); for (let i = 1; i + 1 < ids.length; i++) for (const k of [ids[0], ids[i], ids[i + 1]]) out.push(...(at[k] ?? [0, 0, 0])); }
    }
    return new Float32Array(out);
  }
  const read = (name, bytes) => (/\.obj$/i.test(name) ? obj(bytes) : stl(bytes));

  // ---- Drawing: one light from the eye, the model turned by dragging and zoomed by the wheel.
  function viewer(tris) {
    const canvas = el('canvas', 'model3d'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'Preview of the model. Drag to turn it, use the wheel to come closer.'); canvas.tabIndex = 0;
    const gl = canvas.getContext?.('webgl'); if (!gl) return el('p', 'muted', 'This window cannot draw 3D. Open the model in Blender or QymCAD.');
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { if (tris[i + k] < lo[k]) lo[k] = tris[i + k]; if (tris[i + k] > hi[k]) hi[k] = tris[i + k]; }
    const mid = lo.map((l, k) => (l + hi[k]) / 2), size = Math.max(...hi.map((h, k) => h - lo[k]), 1e-9), normals = new Float32Array(tris.length);
    for (let i = 0; i < tris.length; i += 9) {
      const a = [tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]], b = [tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]];
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1;
      for (let j = 0; j < 9; j++) normals[i + j] = n[j % 3] / l;
    }
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }, prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, 'attribute vec3 p;attribute vec3 n;uniform mat4 m;uniform float z;varying float l;void main(){vec4 q=m*vec4(p,1.0);gl_Position=vec4(q.xy*z,-q.z,1.0);vec3 d=normalize((m*vec4(n,0.0)).xyz*vec3(1.0,1.0,2.0));l=abs(dot(d,normalize(vec3(0.35,0.45,0.82))));}'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, 'precision mediump float;uniform vec3 c;varying float l;void main(){vec3 k=mix(c,vec3(1.0),0.15);gl_FragColor=vec4(k*(0.25+0.75*l)+vec3(pow(l,24.0)*0.35),1.0);}'));
    gl.linkProgram(prog); gl.useProgram(prog);
    const buffer = (data, name) => { gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); const a = gl.getAttribLocation(prog, name); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 0, 0); };
    buffer(tris, 'p'); buffer(normals, 'n'); gl.enable(gl.DEPTH_TEST);
    const colour = () => { const t = getComputedStyle(box).getPropertyValue('--act').trim() || '#6aa0ff', m = /^#?([0-9a-f]{6})$/i.exec(t); const v = m ? parseInt(m[1], 16) : 0x6aa0ff; return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };
    let yaw = 0.6, pitch = -0.5, zoom = 1, drag = null;
    function draw() {
      const w = canvas.clientWidth || 640, h = canvas.clientHeight || 420, r = devicePixelRatio || 1; canvas.width = w * r; canvas.height = h * r; gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), s = 1.6 / size, ax = Math.min(1, h / w), ay = Math.min(1, w / h);
      // Turn round the up axis, then tilt; centred and scaled to fit, the window's shape kept.
      const M = [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]], scale = [s * ax, s * ay, s * 0.5]; // tilt × turn, by rows
      const m = new Float32Array(16); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[c * 4 + r] = M[r][c] * scale[r]; // WebGL keeps columns
      for (let k = 0; k < 3; k++) { m[12 + k] = -(m[k] * mid[0] + m[4 + k] * mid[1] + m[8 + k] * mid[2]); } m[15] = 1;
      gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'm'), false, m); gl.uniform1f(gl.getUniformLocation(prog, 'z'), zoom); gl.uniform3fv(gl.getUniformLocation(prog, 'c'), colour());
      gl.drawArrays(gl.TRIANGLES, 0, tris.length / 3);
    }
    canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (!drag) return; yaw += (e.clientX - drag[0]) / 120; pitch = Math.max(-1.5, Math.min(1.5, pitch + (e.clientY - drag[1]) / 120)); drag = [e.clientX, e.clientY]; draw(); });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom = Math.max(0.2, Math.min(8, zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); draw(); }, { passive: false });
    canvas.addEventListener('keydown', (e) => { const turn = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key]; if (turn) { e.preventDefault(); yaw += turn[0]; pitch = Math.max(-1.5, Math.min(1.5, pitch + turn[1])); draw(); } else if (e.key === '+' || e.key === '-') { zoom = Math.max(0.2, Math.min(8, zoom * (e.key === '+' ? 1.15 : 1 / 1.15))); draw(); } });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(draw); if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw()).observe(canvas);
    return canvas;
  }

  // ---- The page
  const say = (t, b) => { note = t; bad = Boolean(b); };
  const status = () => { const n = el('p', bad ? 'err' : 'muted', note); n.setAttribute('role', 'status'); return n; };
  async function load() {
    const mine = ++asked, key = window.smia.key(); if (!key) { box.replaceChildren(el('h1', null, '3D'), el('p', 'muted', 'Start a project first.')); return; }
    if (key !== last) { data = null; shown = null; find = ''; say(''); } last = key; paint();
    try { const d = await get('/api/' + encodeURIComponent(key) + '/3d'); if (mine === asked) data = d; } catch (e) { if (mine === asked) say(e.message, true); }
    if (mine === asked) paint();
  }
  async function show(m) {
    const key = window.smia.key(); shown = { name: m.name, tris: null }; say('Reading ' + m.name + '…'); paint();
    try {
      const r = await fetch('/api/' + encodeURIComponent(key) + '/3d?name=' + encodeURIComponent(m.name), { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || 'The board server answered ' + r.status);
      const tris = read(m.name, new Uint8Array(await r.arrayBuffer())); if (shown?.name !== m.name) return;
      if (!tris.length) throw new Error('No triangles were found in ' + m.name);
      shown.tris = tris; say((tris.length / 9).toLocaleString() + ' triangles');
    } catch (e) { if (shown?.name === m.name) shown = null; say(e.message, true); }
    paint();
  }
  async function open(m, engine) {
    say('Opening ' + m.name + ' in ' + NAMES[engine] + '…'); paint();
    try { await post('/api/' + encodeURIComponent(window.smia.key()) + '/3d', { name: m.name, with: engine }); say(m.name + ' opens in ' + NAMES[engine] + ', in its own window.'); } catch (e) { say(e.message, true); }
    paint();
  }
  function programs() {
    const out = el('div', 'btns');
    for (const id of ['blender', 'qymcad']) { const p = data?.programs?.[id]; out.append(el('span', p ? 'tag good' : 'tag', NAMES[id] + (p ? ' ready' + (p.version ? ' · ' + p.version : '') : ' not here'))); }
    if (data && (!data.programs?.blender || !data.programs?.qymcad)) out.append(button('Get it under Settings › Engines', () => window.smia.settings?.open?.('engines')));
    return out;
  }
  function paint() {
    const out = [el('h1', null, '3D'), el('p', 'muted', 'The models in this project. STL and OBJ show here: drag to turn them, use the wheel to come closer. Blender is for modelling, scenes and films; QymCAD for machine parts, with STEP and exact sizes. Each opens in its own window. Agents can also make models from short scripts with Sculta, which has no window: find it under Settings › Engines.'), programs()];
    if (!data) { out.push(note ? status() : el('p', 'muted', 'Looking…')); box.replaceChildren(...out); return; }
    if (shown) {
      out.push(el('h2', null, shown.name));
      if (shown.tris) out.push(shown.canvas ??= viewer(shown.tris)); // one drawing for each model shown, kept while the page is painted again
      const m = data.models.find((x) => x.name === shown.name), b = el('div', 'btns');
      for (const id of m?.open ?? []) b.append(button('Open in ' + NAMES[id], () => open(m, id), data.programs?.[id] ? 'main' : ''));
      b.append(button('Close the preview', () => { shown = null; say(''); paint(); })); out.push(b, status());
    } else if (note) out.push(status());
    const list = data.models.filter((m) => !find || m.name.toLowerCase().includes(find.toLowerCase()));
    if (!data.models.length) out.push(el('p', 'muted', 'No models in this project yet: STL, OBJ, PLY, glTF, FBX, Blender files, STEP, IGES or QymCAD files. Ask an agent to make one, or put one in the project\'s folder.'));
    else {
      out.push(el('h2', null, 'Models (' + data.models.length + ')'));
      if (data.models.length > 8) { const f = el('input'); f.type = 'search'; f.placeholder = 'Filter…'; f.value = find; f.setAttribute('aria-label', 'Filter models'); f.addEventListener('input', () => { find = f.value; paint(); $('models-filter')?.focus(); }); f.id = 'models-filter'; out.push(f); }
      const rows = el('div', 'models-list');
      for (const m of list) {
        const row = el('div', 'row'), name = el('span', 'grow', m.name), b = el('div', 'btns');
        if (m.preview) b.append(button('Show', () => show(m)));
        for (const id of m.open) { const o = button(NAMES[id], () => open(m, id)); o.setAttribute('aria-label', 'Open ' + m.name + ' in ' + NAMES[id]); o.disabled = !data.programs?.[id]; o.title = data.programs?.[id] ? '' : NAMES[id] + ' is not on this computer'; b.append(o); }
        row.append(name, b); rows.append(row);
      }
      out.push(rows);
    }
    box.replaceChildren(...out);
  }
  window.smia.models = { load, read };
})();
