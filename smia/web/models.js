// The 3D page: a workbench for the project's Sculta scripts (talk to your AI, change sizes with sliders, or write
// the script), the model drawn here with WebGL, Sculta's drawings, and the project's other models, which open in
// Blender or QymCAD. Nothing is fetched from outside: it works offline. An AI only proposes a script; it is used
// when the owner presses "Use this version", and saved only when they save.
(function () {
  const { $, el, button, get, post, remember, recall } = window.smia, box = $('view-models');
  const NAMES = { blender: 'Blender', qymcad: 'QymCAD' }, AIS = { claude: 'Claude', codex: 'Codex', local: 'local model', gemini: 'Gemini', grok: 'Grok' };
  const MODES = [['shaded', 'Shaded'], ['clay', 'Clay'], ['wire', 'Wire'], ['views', '4-View'], ['blueprint', 'Blueprint']], VIEWS = [['iso', 'Iso'], ['front', 'Front'], ['top', 'Top']];
  let data = null, wb = null, shown = null, note = '', bad = false, asked = 0, last = null, list = null, find = '';
  // last and list: the project this page shows and its identity. Everything here goes to that project, also when another
  // one is chosen, or gets its name, while an answer is on its way.
  const drafts = new Map(); // text not saved yet, kept while another script or project is open
  // The workbench: the script open now, the last build, and how it is shown.
  let cur = null, tab = recall('smia-3d-tab') || 'chat', mode = 'shaded', scene = true, building = 0, reading = 0, timer = 0;
  const cam = { yaw: 0.6, pitch: 0.45, zoom: 1 }; // from above, at an angle
  let talk = { list: [], id: '', chat: null, sending: false, note: '', poll: 0 };
  const api = (rest = '') => '/api/' + encodeURIComponent(last) + rest, tell = (body) => post(api('/3d'), body, list);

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
  /// Sculta and 3D printing keep Z up; the drawing keeps Y up.
  const zUp = (t) => { const o = new Float32Array(t.length); for (let i = 0; i < t.length; i += 3) { o[i] = t[i]; o[i + 1] = t[i + 2]; o[i + 2] = -t[i + 1]; } return o; };
  const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  /// A binary glTF: every part's triangles with its material's colour and metalness. Y is up already.
  function glb(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file');
    const jsonLength = view.getUint32(12, true), json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength))), binAt = 20 + jsonLength + 8;
    const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }, TYPES = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array };
    const access = (i) => { const a = json.accessors[i], bv = json.bufferViews[a.bufferView ?? 0], T = TYPES[a.componentType], n = a.count * SIZES[a.type], at = binAt + (bv.byteOffset || 0) + (a.byteOffset || 0); const copy = new Uint8Array(n * T.BYTES_PER_ELEMENT); copy.set(bytes.subarray(at, at + copy.length)); return new T(copy.buffer); };
    const mul = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
    const local = (n) => { if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
      return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1]; };
    const tris = [], norms = [], colours = [], srgb = (v) => Math.pow(Math.max(0, Math.min(1, v)), 1 / 2.2);
    function walk(i, parent) {
      const n = json.nodes[i], m = mul(parent, local(n));
      for (const p of json.meshes?.[n.mesh]?.primitives ?? []) {
        if ((p.mode ?? 4) !== 4 || p.attributes?.POSITION === undefined) continue;
        const pos = access(p.attributes.POSITION), nor = p.attributes.NORMAL !== undefined ? access(p.attributes.NORMAL) : null, idx = p.indices !== undefined ? access(p.indices) : Uint32Array.from({ length: pos.length / 3 }, (_, k) => k);
        const mat = json.materials?.[p.material]?.pbrMetallicRoughness ?? {}, [r, g, b] = (mat.baseColorFactor ?? [0.8, 0.8, 0.8]).map(srgb), metal = mat.metallicFactor ?? 0;
        for (const k of idx) { const x = pos[k * 3], y = pos[k * 3 + 1], z = pos[k * 3 + 2]; tris.push(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]); colours.push(r, g, b, metal);
          if (nor) { const a = nor[k * 3], c = nor[k * 3 + 1], e = nor[k * 3 + 2], nx = m[0] * a + m[4] * c + m[8] * e, ny = m[1] * a + m[5] * c + m[9] * e, nz = m[2] * a + m[6] * c + m[10] * e, l = Math.hypot(nx, ny, nz) || 1; norms.push(nx / l, ny / l, nz / l); } else norms.push(NaN, NaN, NaN); }
      }
      for (const c of n.children ?? []) walk(c, m);
    }
    const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const i of json.scenes?.[json.scene ?? 0]?.nodes ?? json.nodes.map((_, k) => k)) walk(i, I);
    return { tris: new Float32Array(tris), colours: new Float32Array(colours), normals: norms.some((n) => Number.isNaN(n)) ? null : new Float32Array(norms) };
  }

  // ---- Drawing: one light from the eye, turned by dragging, zoomed by the wheel. Shaded, clay or wire.
  function viewer(tris, camera = { yaw: 0.6, pitch: -0.5, zoom: 1 }, look = () => 'shaded', colours = null, smooth = null) {
    const canvas = el('canvas', 'model3d'); canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', 'The model. Drag to turn it, use the wheel or + and − to come closer, the arrow keys to turn.'); canvas.tabIndex = 0;
    const gl = canvas.getContext?.('webgl'); if (!gl) return el('p', 'muted', 'This window cannot draw 3D. The 4-View and Blueprint still show, and the model opens in Blender or QymCAD.');
    let lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < tris.length; i += 3) for (let k = 0; k < 3; k++) { if (tris[i + k] < lo[k]) lo[k] = tris[i + k]; if (tris[i + k] > hi[k]) hi[k] = tris[i + k]; }
    const mid = lo.map((l, k) => (l + hi[k]) / 2), size = Math.max(...hi.map((h, k) => h - lo[k]), 1e-9), normals = new Float32Array(tris.length);
    for (let i = 0; i < tris.length; i += 9) {
      const a = [tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]], b = [tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]];
      const n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], l = Math.hypot(...n) || 1;
      for (let j = 0; j < 9; j++) normals[i + j] = n[j % 3] / l;
    }
    const shade = smooth ?? normals; // the model's own smooth normals when it has them; wire edges still use the flat ones
    const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const program = (vs, fs) => { const p = gl.createProgram(); gl.attachShader(p, shader(gl.VERTEX_SHADER, vs)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); return p; };
    // Each point has its part's colour and metalness when the model has them; otherwise the page's colour.
    const solid = program('attribute vec3 p;attribute vec3 n;attribute vec4 k;uniform mat4 m;uniform float z;varying float l;varying float f;varying vec4 col;void main(){vec4 q=m*vec4(p,1.0);gl_Position=vec4(q.xy*z,-q.z,1.0);vec3 d=normalize((m*vec4(n,0.0)).xyz*vec3(1.0,1.0,2.0));l=abs(dot(d,normalize(vec3(0.35,0.45,0.82))));f=abs(dot(d,normalize(vec3(-0.6,0.3,0.5))));col=k;}',
      'precision mediump float;uniform vec3 c;uniform float s;uniform float own;varying float l;varying float f;varying vec4 col;void main(){vec3 k=own>0.5?col.rgb:mix(c,vec3(1.0),0.15);float metal=own>0.5?col.a:0.0;vec3 lit=k*(0.22+0.62*l+0.18*f);float shine=pow(l,mix(24.0,60.0,metal))*(s+metal*0.6);gl_FragColor=vec4(lit*(1.0+metal*0.25)+vec3(shine)*mix(vec3(1.0),k,metal*0.6),1.0);}');
    const flat = program('attribute vec3 p;uniform mat4 m;uniform float z;void main(){vec4 q=m*vec4(p,1.0);gl_Position=vec4(q.xy*z,-q.z,1.0);}', 'precision mediump float;uniform vec3 c;void main(){gl_FragColor=vec4(c,1.0);}');
    const buf = (d) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW); return b; };
    const pos = buf(tris), nor = buf(shade), tint = buf(colours ?? new Float32Array(tris.length / 3 * 4)); let edges = null, edgeCount = 0;
    const attr = (prog, b, name, size = 3) => { const a = gl.getAttribLocation(prog, name); if (a < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 0, 0); };
    function wire() { // the model's real edges: outlines and creases, not the lines inside a flat face
      if (edges) return; const seen = new Map(), out = [], key = (i) => tris[i].toFixed(4) + ',' + tris[i + 1].toFixed(4) + ',' + tris[i + 2].toFixed(4);
      for (let i = 0; i < tris.length; i += 9) for (const [a, b] of [[0, 3], [3, 6], [6, 0]]) {
        const ka = key(i + a), kb = key(i + b), k = ka < kb ? ka + '|' + kb : kb + '|' + ka, e = seen.get(k);
        if (e) e.faces.push(i); else seen.set(k, { at: [i + a, i + b], faces: [i] });
      }
      for (const { at: [a, b], faces } of seen.values()) {
        const crease = faces.length !== 2 || normals[faces[0]] * normals[faces[1]] + normals[faces[0] + 1] * normals[faces[1] + 1] + normals[faces[0] + 2] * normals[faces[1] + 2] < 0.94; // over about 20°
        if (crease) out.push(tris[a], tris[a + 1], tris[a + 2], tris[b], tris[b + 1], tris[b + 2]);
      }
      edges = buf(new Float32Array(out)); edgeCount = out.length / 3;
    }
    const css = (name, fallback) => { const t = getComputedStyle(box).getPropertyValue(name).trim(), m = /^#?([0-9a-f]{6})$/i.exec(t), v = m ? parseInt(m[1], 16) : fallback; return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; };
    let drag = null;
    function draw() {
      const w = canvas.clientWidth || 640, h = canvas.clientHeight || 420, r = devicePixelRatio || 1; canvas.width = w * r; canvas.height = h * r; gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST);
      const cy = Math.cos(camera.yaw), sy = Math.sin(camera.yaw), cp = Math.cos(camera.pitch), sp = Math.sin(camera.pitch), s = 1.6 / size, ax = Math.min(1, h / w), ay = Math.min(1, w / h);
      // Turn round the up axis, then tilt; centred and scaled to fit, the window's shape kept.
      const M = [[cy, 0, sy], [sp * sy, cp, -sp * cy], [-cp * sy, sp, cp * cy]], scale = [s * ax, s * ay, s * 0.5]; // tilt × turn, by rows
      const m = new Float32Array(16); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m[c * 4 + r] = M[r][c] * scale[r]; // WebGL keeps columns
      for (let k = 0; k < 3; k++) { m[12 + k] = -(m[k] * mid[0] + m[4 + k] * mid[1] + m[8 + k] * mid[2]); } m[15] = 1;
      const how = look();
      if (how === 'wire') {
        wire(); gl.useProgram(flat); attr(flat, edges, 'p');
        gl.uniformMatrix4fv(gl.getUniformLocation(flat, 'm'), false, m); gl.uniform1f(gl.getUniformLocation(flat, 'z'), camera.zoom); gl.uniform3fv(gl.getUniformLocation(flat, 'c'), css('--act', 0x6aa0ff));
        gl.drawArrays(gl.LINES, 0, edgeCount); return;
      }
      gl.useProgram(solid); attr(solid, pos, 'p'); attr(solid, nor, 'n'); attr(solid, tint, 'k', 4); gl.uniform1f(gl.getUniformLocation(solid, 'own'), colours && how !== 'clay' ? 1 : 0);
      gl.uniformMatrix4fv(gl.getUniformLocation(solid, 'm'), false, m); gl.uniform1f(gl.getUniformLocation(solid, 'z'), camera.zoom);
      gl.uniform3fv(gl.getUniformLocation(solid, 'c'), how === 'clay' ? [0.66, 0.64, 0.6] : css('--act', 0x6aa0ff)); gl.uniform1f(gl.getUniformLocation(solid, 's'), how === 'clay' ? 0 : 0.35);
      gl.drawArrays(gl.TRIANGLES, 0, tris.length / 3);
    }
    const tilt = (v) => Math.max(-Math.PI / 2, Math.min(Math.PI / 2, v));
    canvas.addEventListener('pointerdown', (e) => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture?.(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => { if (!drag) return; camera.yaw += (e.clientX - drag[0]) / 120; camera.pitch = tilt(camera.pitch + (e.clientY - drag[1]) / 120); drag = [e.clientX, e.clientY]; draw(); });
    canvas.addEventListener('pointerup', () => { drag = null; });
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); camera.zoom = Math.max(0.2, Math.min(8, camera.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); draw(); }, { passive: false });
    canvas.addEventListener('keydown', (e) => { const turn = { ArrowLeft: [-0.2, 0], ArrowRight: [0.2, 0], ArrowUp: [0, -0.2], ArrowDown: [0, 0.2] }[e.key]; if (turn) { e.preventDefault(); camera.yaw += turn[0]; camera.pitch = tilt(camera.pitch + turn[1]); draw(); } else if (e.key === '+' || e.key === '-') { camera.zoom = Math.max(0.2, Math.min(8, camera.zoom * (e.key === '+' ? 1.15 : 1 / 1.15))); draw(); } });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(draw); if (typeof ResizeObserver === 'function') new ResizeObserver(() => draw()).observe(canvas);
    canvas.redraw = draw;
    return canvas;
  }

  // ---- Small parts
  const say = (t, b) => { note = t; bad = Boolean(b); };
  const status = (t = note, isBad = bad) => { const n = el('p', isBad ? 'err' : 'muted', t); n.setAttribute('role', 'status'); return n; };
  function seg(label, now, items, pick) {
    const g = el('div', 'seg'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', label);
    for (const [id, name] of items) { const b = button(name, () => pick(id)); b.setAttribute('aria-pressed', String(id === now)); g.append(b); }
    return g;
  }
  const fmt = (n) => (Math.abs(n) >= 100 ? n.toFixed(1) : Math.abs(n) >= 10 ? n.toFixed(2) : n.toFixed(3)).replace(/\.?0+$/, '');

  // ---- The workbench
  async function openScript(name) {
    // The script that is open stays, with its text, until the other one is really here.
    const mine = ++reading; say('Opening ' + name + '…'); paint();
    let j; try { j = await tell({ action: 'read', name }); } catch (e) { if (mine === reading) { say(name + ' could not be opened: ' + e.message, true); paint(); } return; }
    if (mine !== reading) return; keep(); say('');
    const text = String(j.text ?? ''), own = drafts.get(draftOf(name)); drafts.delete(draftOf(name));
    cur = { name, text: own?.text ?? text, saved: text, stamp: own?.stamp ?? j.stamp, result: null, error: '' }; remember('smia-3d-' + last, name);
    if (own) say('Your changes that were not saved are still here.'); paint(); build();
  }
  const draftOf = (name) => JSON.stringify([last, list, name]);
  function keep() { if (cur && cur.text !== cur.saved) drafts.set(draftOf(cur.name), { text: cur.text, stamp: cur.stamp }); }
  async function build() {
    if (!cur || !wb?.sculta) return; const mine = ++building, on = cur, text = cur.text; cur.busy = true; paintStats();
    try { const r = await tell({ action: 'build', text, scene }); if (mine !== building || on !== cur) return; cur.result = r; cur.built = text; cur.error = r.ok ? '' : r.error; if (r.ok && (r.glb || r.stl)) { let m = null; try { m = r.glb ? glb(bytesOf(r.glb)) : null; } catch { m = null; } cur.tris = m?.tris.length ? m.tris : zUp(stl(bytesOf(r.stl))); cur.colours = m?.tris.length ? m.colours : null; cur.normals = m?.tris.length ? m.normals : null; cur.canvas = null; } }
    catch (e) { if (mine === building && on === cur) cur.error = e.message; }
    if (mine === building && on === cur) { cur.busy = false; paintView(); paintStats(); paintSizes(); }
  }
  const later = () => { clearTimeout(timer); timer = setTimeout(build, 260); };
  function setText(text, how) { cur.text = text; const code = $('code3d'); if (code && code.value !== text) code.value = text; paintSaved(); if (how === 'now') build(); else later(); }
  async function save(over) {
    if (!cur) return; const on = cur, text = cur.text; // what is typed while it is saved is not saved yet
    try { const r = await tell({ action: 'save', name: on.name, text, ...(over === true ? {} : { was: on.stamp }) }); on.saved = text; on.stamp = r.stamp; on.clash = false; if (on === cur) say('Saved ' + on.name + '.'); }
    catch (e) { on.clash = e.status === 409 && /changed somewhere else/.test(e.message); if (on === cur) say(e.message, true); }
    if (on === cur) { paintSaved(); paintStats(); }
  }
  /// The name of the file it made, or null: only a file from this export is opened afterwards.
  async function exportAs(format) {
    if (!cur) return null; const on = cur; let made = null; say('Exporting…'); paintStats();
    try { made = (await tell({ action: 'export', name: on.name, text: on.text, scene, format })).exported; if (on === cur) { say('Exported ' + made + ', next to the script.'); if (last === window.smia.key()) load(true); } } catch (e) { if (on === cur) say(e.message, true); }
    paintStats(); return on === cur ? made : null;
  }
  async function start(name) {
    try { await tell({ action: 'save', name, text: wb.starter, fresh: true }); wb.scripts = [...new Set([...wb.scripts, name])].sort(); await openScript(name); } catch (e) { say(e.message, true); paint(); }
  }

  // ---- Talking to the AI: the project's chat, continued, or a new one. It only proposes.
  const blockOf = (text) => /```(?:sculta|python|text)?[ \t]*\n([\s\S]*?)```/i.exec(String(text || ''))?.[1]?.trim() || '';
  const shortOf = (text) => String(text || '').split('\n\n[3D workbench]')[0];
  async function chats() {
    try { const l = await get(api('/chat')); talk.list = Array.isArray(l) ? l : []; } catch { talk.list = []; }
    const k = last, mine = recall('smia-3d-chat-' + k), project = recall('smia-chat-' + k);
    if (!talk.id || !talk.list.some((c) => c.id === talk.id)) talk.id = [mine, project, [...talk.list].sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0]?.id].find((id) => id && talk.list.some((c) => c.id === id)) || ''; // the newest chat when none is remembered
    if (talk.id) await pull(); else { talk.chat = null; paintChat(); }
  }
  async function pull() {
    const id = talk.id; if (!id) return; try { const c = await get(api('/chat?id=' + id)); if (talk.id !== id) return; talk.chat = c; } catch { talk.chat = null; }
    paintChat(); clearTimeout(talk.poll); if (talk.chat?.busy && !box.hidden) talk.poll = setTimeout(pull, 900);
  }
  async function send(words) {
    const say3 = String(words || '').trim(), t = talk, k = last; if (!say3 || talk.sending || !cur) return; talk.sending = true; talk.note = '';
    const first = !talk.chat?.messages?.some((m) => m.by === 'you' && m.text.includes('[3D workbench]'));
    const text = say3 + '\n\n[3D workbench] The owner is working on the Sculta script "' + cur.name + '" in Smia\'s 3D page. Answer in a few words, then give the whole changed script in one ```sculta block. Keep the sizes the owner may want to change as `name = number  # low..high` lines on top, name helper shapes with a leading _, and keep units("mm") for parts. The owner decides whether to use it.' +
      (first && wb?.guide ? '\n\nSculta in short:\n' + wb.guide : '') + '\n\nThe script now:\n```sculta\n' + cur.text + '\n```';
    try {
      const { id } = await post(api('/chat'), { action: 'send', text, files: [], ...(talk.id ? { id: talk.id } : {}), mode: 'look' }, list);
      t.id = id; remember('smia-3d-chat-' + k, id); if (t !== talk) return; const input = $('ask3d'); if (input && input.value.trim() === say3) input.value = ''; await chats();
    } catch (e) { t.note = e.message; }
    t.sending = false; if (t === talk) paintChat();
  }

  // ---- Painting: the frame once, then its parts, so typing and sliding never lose their place.
  function paintSaved() { const s = $('saved3d'); if (s && cur) { const same = cur.text === cur.saved; s.textContent = same ? 'Saved' : 'Not saved'; s.className = same ? 'tag good' : 'tag'; } }
  function paintStats() {
    const bar = $('stats3d'); if (!bar || !cur) return; const r = cur.result, out = [];
    if (cur.busy) out.push(el('span', 'muted', 'Building…'));
    if (r?.ok) {
      out.push(el('span', r.watertight ? 'tag good' : 'tag warn', r.watertight ? '● Watertight' : '● Not watertight'), el('code', null, r.size.map(fmt).join(' × ') + ' ' + r.units),
        el('span', 'muted', r.parts + (r.parts === 1 ? ' part' : ' parts')), el('span', 'muted', r.tris.toLocaleString() + ' triangles'), el('span', 'muted', r.ms + ' ms'));
      if (r.part && !scene) out.push(el('span', 'muted', 'showing ' + r.part));
    }
    out.push(el('span', 'grow')); const end = el('span', 'end3d');
    const sc = button(scene ? 'Whole scene' : 'Last part', () => { scene = !scene; build(); }); sc.setAttribute('aria-pressed', String(scene)); sc.title = 'Show every named part together, or only the last one'; end.append(sc);
    const pick = el('select'); pick.setAttribute('aria-label', 'Export as'); for (const f of wb?.exports || []) pick.append(new Option('.' + f.toUpperCase(), f));
    const ex = button('Export', () => exportAs(pick.value)); ex.disabled = !r?.ok; end.append(pick, ex);
    if (data?.programs?.blender) { const b = button('Open in Blender', async () => { const m = await exportAs('glb'); if (!m) return; try { await tell({ name: m, with: 'blender' }); say(m + ' opens in Blender, in its own window.'); } catch (e) { say(e.message, true); } paintStats(); }); b.disabled = !r?.ok; end.append(b); }
    out.push(end); bar.replaceChildren(...out);
    const msg = $('msg3d'); if (msg) msg.replaceChildren(...(cur.error ? [status('Sculta: ' + cur.error, true)] : []), ...(note && (bad || !cur.error) ? [status()] : []), ...(cur.clash ? [clashed()] : []));
  }
  /// Changed somewhere else since it was opened: the owner chooses which text stays.
  function clashed() {
    const b = el('div', 'btns'), name = cur.name;
    b.append(button('Open the newer one, without mine', () => { cur.text = cur.saved; openScript(name); }), button('Save mine over it', () => save(true))); return b;
  }
  function paintView() {
    const v = $('view3d'); if (!v || !cur) return; const r = cur.result;
    if (!wb?.sculta) { v.replaceChildren(el('p', 'muted', 'Sculta is not on this computer, so scripts cannot be built here yet.'), button('Get it under Settings › Engines', () => window.smia.settings?.open?.('engines'))); return; }
    if (mode === 'views' || mode === 'blueprint') {
      const src = mode === 'views' ? (r?.views ? 'data:image/png;base64,' + r.views : '') : (r?.drawing ? 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(r.drawing))) : '');
      if (!src) { v.replaceChildren(el('p', 'muted', r?.ok === false ? 'Nothing to show until the script builds.' : 'Building…')); return; }
      const img = el('img', mode === 'blueprint' ? 'paper3d' : 'views3d'); img.src = src; img.alt = mode === 'views' ? 'The model from the front, the right, the top and at an angle' : 'A drawing of the model in three views'; v.replaceChildren(img); return;
    }
    if (!cur.tris) { v.replaceChildren(el('p', 'muted', r?.ok === false ? 'Nothing to show until the script builds.' : 'Building…')); return; }
    cur.canvas ??= viewer(cur.tris, cam, () => mode, cur.colours, cur.normals); v.replaceChildren(cur.canvas); cur.canvas.redraw?.();
  }
  function paintSizes() {
    const s = $('sizes3d'); if (!s || !cur) return; const sizes = cur.result?.sizes || [];
    if (!sizes.length) { s.replaceChildren(el('p', 'muted', 'No sizes yet. Lines on top of the script like "width = 60   # 20..200" show here as sliders.')); return; }
    const lines = () => cur.text.split('\n'), out = [];
    for (const z of sizes) {
      const row = el('label', 'size3d'), name = el('span', null, z.name), r = el('input'), n = el('input'), step = Math.abs(z.high - z.low) <= 20 ? 0.1 : 1;
      r.type = 'range'; r.min = z.low; r.max = z.high; r.step = step; r.value = z.value; r.setAttribute('aria-label', z.name);
      n.type = 'number'; n.step = step; n.value = z.value; n.setAttribute('aria-label', z.name + ', exact');
      const put = (v) => { const all = lines(), own = (l) => new RegExp('^' + z.name + '\\s*=\\s*-?\\d').test(l), same = all.flatMap((l, i) => (own(l) ? [i] : [])), at = own(all[z.line] ?? '') ? z.line : same.length === 1 ? same[0] : -1;
        if (at < 0) { build(); return; } // the script changed since the sliders were made: look again, change nothing
        all[at] = all[at].replace(/=\s*-?\d+(?:\.\d+)?/, '= ' + v); setText(all.join('\n')); };
      r.addEventListener('input', () => { n.value = r.value; put(r.value); }); n.addEventListener('change', () => { if (n.value === '' || !Number.isFinite(+n.value)) return; r.value = n.value; put(n.value); });
      row.append(name, r, n); out.push(row);
    }
    s.replaceChildren(...out);
  }
  function paintChat() {
    const c = $('chat3d'); if (!c) return; const out = [], ch = talk.chat;
    const pick = el('select'); pick.setAttribute('aria-label', 'Which chat');
    pick.append(new Option('New chat with your AI', ''));
    for (const x of talk.list) pick.append(new Option((String(x.title || 'Chat').split('[3D workbench]')[0].trim() || 'Chat') + ' · ' + (AIS[x.engine] || x.engine), x.id));
    pick.value = talk.id; pick.addEventListener('change', () => { talk.id = pick.value; remember('smia-3d-chat-' + last, talk.id); if (talk.id) pull(); else { talk.chat = null; paintChat(); } });
    out.push(pick, el('p', 'muted', talk.id ? 'Continues this chat with ' + (AIS[ch?.engine] || ch?.engine || 'its AI') + '. It proposes a script; you choose whether to use it.' : 'Starts a chat with the AI you chose for chats. It proposes a script; you choose whether to use it.'));
    const log = el('div', 'log3d');
    for (const m of (ch?.messages || []).slice(-12)) {
      const mine = m.by === 'you', b = el('div', mine ? 'msg3d you' : 'msg3d ai'), words = mine ? shortOf(m.text) : m.text.replace(/```[\s\S]*?```/g, '').trim(), block = mine ? '' : blockOf(m.text);
      b.append(el('b', null, mine ? 'You' : AIS[m.by] || m.by), el('p', null, words || (block ? 'A new version of the script.' : '…')));
      if (block) { const u = button(block === cur?.text ? 'In use' : 'Use this version', () => { setText(block, 'now'); tab = 'code'; paint(); }, 'main'); u.disabled = block === cur?.text; b.append(u); }
      log.append(b);
    }
    if (ch?.busy) log.append(el('p', 'muted', 'Thinking…'));
    if (!ch?.messages?.length) {
      const tips = el('div', 'tips3d'); tips.append(el('p', 'muted', 'Try:'));
      for (const t of ['Make it 10 mm taller and a little rounder', 'Add a row of small details along the top edge', 'Give it a second colour where it would look best', 'Start over: a small box with a lid, 80 × 50 × 30 mm']) tips.append(button(t, () => { const a = $('ask3d'); if (a) { a.value = t; a.focus(); } }));
      log.append(tips);
    }
    out.push(log);
    const form = el('form', 'ask3d'), ask = el('textarea'); ask.id = 'ask3d'; ask.rows = 3; ask.placeholder = 'Describe a model, or how to change this one…'; ask.setAttribute('aria-label', 'Message to your AI about this model');
    const go = el('button', 'main', talk.sending ? 'Sending…' : 'Send'); go.type = 'submit'; go.disabled = talk.sending || Boolean(ch?.busy) || !cur;
    ask.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(ask.value); } });
    form.addEventListener('submit', (e) => { e.preventDefault(); send(ask.value); }); form.append(ask, go); out.push(form);
    if (talk.note) out.push(status(talk.note, true));
    const kept = $('ask3d')?.value; c.replaceChildren(...out); if (kept) ask.value = kept;
  }

  function bench() {
    const wrap = el('section', 'wb3d'), head = el('div', 'btns');
    const pick = el('select'); pick.setAttribute('aria-label', 'Sculta script'); for (const s of wb.scripts) pick.append(new Option(s, s)); pick.value = cur?.name || '';
    pick.addEventListener('change', () => openScript(pick.value));
    const fresh = button('New 3D model', () => { const n = prompt3d(); if (n) start(n); });
    const saved = el('span', 'tag'); saved.id = 'saved3d';
    head.append(pick, fresh, saved, el('span', 'grow'), el('span', 'muted', wb.sculta?.version ? 'Sculta ' + wb.sculta.version : ''));
    const left = el('div', 'side3d'), tabs = seg('Workbench', tab, [['chat', 'AI chat'], ['custom', 'Customize'], ['code', 'Code']], (t) => { tab = t; remember('smia-3d-tab', t); paint(); if (t === 'custom' && cur && cur.built !== cur.text) build(); });
    tabs.className = 'seg tabs3d'; left.append(tabs);
    if (tab === 'chat') { const c = el('div'); c.id = 'chat3d'; left.append(c); }
    if (tab === 'custom') { const s = el('div', 'sizes3d'); s.id = 'sizes3d'; left.append(el('p', 'muted', 'Each slider changes one size on top of the script, and the model is built again.'), s); }
    if (tab === 'code') {
      const code = el('textarea', 'code3d'); code.id = 'code3d'; code.spellcheck = false; code.wrap = 'off'; code.value = cur?.text || ''; code.setAttribute('aria-label', 'The Sculta script');
      code.addEventListener('input', () => { cur.text = code.value; paintSaved(); });
      code.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); build(); } if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); } });
      const b = el('div', 'btns'); b.append(button('Build', () => build(), 'main'), button('Save', () => save()), button('Undo my changes', () => { setText(cur.saved, 'now'); }));
      left.append(code, el('p', 'muted', 'Ctrl+Enter builds, Ctrl+S saves. Sculta cannot read or write files from a script here.'), b);
    }
    const right = el('div', 'stage3d'), tools = el('div', 'btns tools3d');
    tools.append(seg('How it is drawn', mode, MODES, (m) => { mode = m; paint(); }), el('span', 'grow'));
    if (!['views', 'blueprint'].includes(mode)) tools.append(seg('From where', '', VIEWS, (v) => { Object.assign(cam, { iso: { yaw: 0.6, pitch: 0.45 }, front: { yaw: 0, pitch: 0 }, top: { yaw: 0, pitch: Math.PI / 2 } }[v], { zoom: 1 }); cur?.canvas?.redraw?.(); }));
    const view = el('div', 'view3d'); view.id = 'view3d';
    const stats = el('div', 'stats3d'); stats.id = 'stats3d'; const msg = el('div'); msg.id = 'msg3d';
    right.append(tools, view, stats, msg);
    wrap.append(head, el('div', 'cols3d'));
    wrap.lastChild.append(left, right);
    return wrap;
  }
  function prompt3d() { const base = (last || 'part').replace(/[^\w-]+/g, '-'); let i = 1, n = 'models/' + base + '.sculta'; while (wb.scripts.includes(n)) n = 'models/' + base + '-' + ++i + '.sculta'; return n; }

  // ---- Loading and the page
  async function load(again) {
    const mine = ++asked, key = window.smia.key(), now = window.smia.listOf(key); if (!key) { box.replaceChildren(el('h1', null, '3D'), el('p', 'muted', 'Start a project first: a 3D model belongs to a project.'), button('New project', () => window.smia.start?.())); return; }
    if (key !== last || now !== list) { keep(); clearTimeout(talk.poll); clearTimeout(timer); reading++; data = null; wb = null; shown = null; cur = null; find = ''; talk = { list: [], id: '', chat: null, sending: false, note: '', poll: 0 }; say(''); } last = key; list = now; if (!again) paint();
    try { const [d, w] = await Promise.all([get(api('/3d')), get(api('/3d?sculta=1'))]); if (mine !== asked) return; data = d; wb = w; } catch (e) { if (mine === asked) say(e.message, true); }
    if (mine !== asked) return;
    if (!again && wb?.scripts?.length && !cur) { const want = recall('smia-3d-' + key); openScript(wb.scripts.includes(want) ? want : wb.scripts[0]); } else paint();
    if (!again) chats();
  }
  async function show(m) {
    shown = { name: m.name, tris: null }; say('Reading ' + m.name + '…'); paint();
    try {
      const r = await fetch(api('/3d?name=' + encodeURIComponent(m.name)), { cache: 'no-store' });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || 'The board server answered ' + r.status);
      const tris = read(m.name, new Uint8Array(await r.arrayBuffer())); if (shown?.name !== m.name) return;
      if (!tris.length) throw new Error('No triangles were found in ' + m.name);
      shown.tris = tris; say((tris.length / 9).toLocaleString() + ' triangles');
    } catch (e) { if (shown?.name === m.name) shown = null; say(e.message, true); }
    paint();
  }
  async function open(m, engine) {
    say('Opening ' + m.name + ' in ' + NAMES[engine] + '…'); paint();
    try { await tell({ name: m.name, with: engine }); say(m.name + ' opens in ' + NAMES[engine] + ', in its own window.'); } catch (e) { say(e.message, true); }
    paint();
  }
  function programs() {
    const out = el('div', 'btns');
    out.append(el('span', wb?.sculta ? 'tag good' : 'tag', 'Sculta ' + (wb?.sculta ? 'ready' : 'not here')));
    for (const id of ['blender', 'qymcad']) { const p = data?.programs?.[id]; out.append(el('span', p ? 'tag good' : 'tag', NAMES[id] + (p ? ' ready' + (p.version ? ' · ' + p.version : '') : ' not here'))); }
    if (data && (!wb?.sculta || !data.programs?.blender || !data.programs?.qymcad)) out.append(button('Get them under Settings › Engines', () => window.smia.settings?.open?.('engines')));
    return out;
  }
  function others() {
    const out = [];
    if (shown) {
      out.push(el('h2', null, shown.name));
      if (shown.tris) out.push(shown.canvas ??= viewer(shown.tris));
      const m = data.models.find((x) => x.name === shown.name), b = el('div', 'btns');
      for (const id of m?.open ?? []) b.append(button('Open in ' + NAMES[id], () => open(m, id), data.programs?.[id] ? 'main' : ''));
      b.append(button('Close the preview', () => { shown = null; say(''); paint(); })); out.push(b, status());
    }
    const list = data.models.filter((m) => !find || m.name.toLowerCase().includes(find.toLowerCase()));
    if (!data.models.length) { out.push(el('p', 'muted', 'No other models in this project: STL, OBJ, PLY, glTF, FBX, Blender files, STEP, IGES or QymCAD files. Exports from the workbench show here.')); return out; }
    out.push(el('h2', null, 'Models in this project (' + data.models.length + ')'));
    if (data.models.length > 8) { const f = el('input'); f.type = 'search'; f.placeholder = 'Filter…'; f.value = find; f.setAttribute('aria-label', 'Filter models'); f.addEventListener('input', () => { find = f.value; paint(); $('models-filter')?.focus(); }); f.id = 'models-filter'; out.push(f); }
    const rows = el('div', 'models-list');
    for (const m of list) {
      const row = el('div', 'row'), name = el('span', 'grow', m.name), b = el('div', 'btns');
      if (m.preview) b.append(button('Show', () => show(m)));
      for (const id of m.open) { const o = button(NAMES[id], () => open(m, id)); o.setAttribute('aria-label', 'Open ' + m.name + ' in ' + NAMES[id]); o.disabled = !data.programs?.[id]; o.title = data.programs?.[id] ? '' : NAMES[id] + ' is not on this computer'; b.append(o); }
      row.append(name, b); rows.append(row);
    }
    out.push(rows); return out;
  }
  function paint() {
    const out = [el('h1', null, '3D'), el('p', 'muted', 'Make parts with your AI and Sculta: ask in the chat, change sizes with sliders, or write the script yourself. The model is built on this computer and saved in the project. Other models show and open in Blender or QymCAD.'), programs()];
    if (!data || !wb) { out.push(note ? status() : el('p', 'muted', 'Looking…')); box.replaceChildren(...out); return; }
    if (cur) out.push(bench());
    else if (wb.sculta) {
      const card = el('section', 'start3d'), b = el('div', 'btns'); b.append(button('Start a 3D model', () => start(prompt3d()), 'main'), ...wb.scripts.slice(0, 20).map((s) => button('Open ' + s, () => openScript(s))));
      card.append(el('h2', null, wb.scripts.length ? 'Sculta scripts' : 'No 3D model in this project yet'), el('p', 'muted', 'Start with a small bracket in ' + prompt3d() + ', then change it with your AI or the sliders. It is a plain text file in the project, so your agents and Git see it too.'), b);
      out.push(card);
    } else out.push(el('p', 'muted', 'To make models here, get Sculta under Settings › Engines. It builds models from short scripts on this computer.'));
    out.push(...others());
    if (!cur && note && !shown) out.push(status());
    box.replaceChildren(...out);
    paintSaved(); paintStats(); paintView(); if (tab === 'custom') paintSizes(); if (tab === 'chat') paintChat();
  }
  window.smia.models = { load, read, sizes: () => cur?.result?.sizes || [] };
})();
