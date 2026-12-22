// Runs inside the closed frame that shows a page an AI assistant made. The assistant's page is only read, never
// run: what is on the lists below is built anew here, and everything else is left out. Nothing here has an
// address of its own; a press on a button or link is told to Smia around the frame, which decides.
(function () {
  const SVG = 'http://www.w3.org/2000/svg', set = (t) => new Set(t.split(' ')), page = document.getElementById('page');
  const TAGS = set('a abbr article aside b blockquote br button caption code col colgroup datalist dd del details div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i img input ins kbd label legend li main mark meter nav ol optgroup option output p pre progress q s samp section select small span strong style sub summary sup table tbody td textarea tfoot th thead time tr u ul var wbr');
  const DRAWN = set('svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop title desc clipPath marker');
  const ATTR = set('class id style title lang dir role alt width height for name value placeholder checked selected disabled required multiple min max step minlength maxlength rows cols low high optimum colspan rowspan span scope open start datetime label list data-say data-keep data-price data-total data-done data-copy hidden');
  const LINES = set('d x y x1 y1 x2 y2 cx cy r rx ry dx dy fx fy points viewBox preserveAspectRatio transform fill stroke fill-opacity fill-rule stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset stroke-opacity opacity offset stop-color stop-opacity text-anchor dominant-baseline font-size font-weight font-family letter-spacing gradientUnits gradientTransform clip-path marker-end marker-start marker-mid markerWidth markerHeight refX refY orient');
  const INPUT = set('text number date time datetime-local month week checkbox radio range color search'), PICTURE = /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i, WEB = /^https?:\/\//i;
  const tell = (m) => parent.postMessage({ smiaHelper: true, ...m }, '*'); let parts = 0;
  // A name or id may not hide the document's or a form's own properties: <img name="getElementById"> would replace
  // document.getElementById, <input name="getAttribute"> the form's getAttribute. Such names are left out.
  const FORMISH = /^(button|fieldset|input|object|output|select|textarea|img)$/, NAMED = { name: /^(form|img|iframe|embed|object)$/, id: /^(img|object|embed)$/ };
  const shadows = (tag, name, value) => (name === 'name' || name === 'id') && ((NAMED[name].test(tag) && value in document) || (FORMISH.test(tag) && value in HTMLFormElement.prototype));
  function build(from, to, depth) {
    for (const n of from.childNodes) {
      if (n.nodeType === 3) { to.append(document.createTextNode(n.data)); continue; } if (n.nodeType !== 1 || depth > 60 || ++parts > 20000) continue;
      const drawn = n.namespaceURI === SVG, tag = drawn ? n.localName : n.localName.toLowerCase(); if (!(drawn ? DRAWN : TAGS).has(tag)) { if (!drawn && /^(html|body|center|font|picture)$/.test(tag)) build(n, to, depth + 1); continue; }
      if (tag === 'style') { const s = document.createElement('style'); s.textContent = n.textContent; to.append(s); continue; }
      if (tag === 'input' && /^(password|file|hidden)$/i.test(n.getAttribute('type') || '')) continue; // it may not ask for these
      const e = drawn ? document.createElementNS(SVG, tag) : document.createElement(tag);
      for (const { name, value } of n.attributes) if ((ATTR.has(name) || /^aria-[a-z]+$/.test(name) || (drawn && LINES.has(name))) && !shadows(tag, name, value)) e.setAttribute(name, value);
      if (tag !== 'button' && tag !== 'form') e.removeAttribute('data-say'); if (tag === 'input') e.removeAttribute('multiple');
      if (tag === 'img') { const src = n.getAttribute('src') || ''; if (!PICTURE.test(src)) { to.append(document.createTextNode(n.getAttribute('alt') || '')); continue; } e.src = src; }
      if (tag === 'input') { const t = (n.getAttribute('type') || 'text').toLowerCase(); e.type = INPUT.has(t) ? t : 'text'; } if (tag === 'button') e.type = 'button'; if (['input', 'textarea'].includes(tag)) e.autocomplete = 'off';
      if (tag === 'a') { const url = n.getAttribute('href') || ''; if (WEB.test(url)) { e.dataset.go = url; e.tabIndex = 0; e.setAttribute('role', 'link'); } else if (/^#./.test(url)) { e.dataset.to = url.slice(1); e.tabIndex = 0; e.setAttribute('role', 'link'); } }
      build(n, e, depth + 1); to.append(e);
    }
  }
  const words = (e) => (e.getAttribute('aria-label') || e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  // A page may hide a field or a button in many ways that keep its size and opacity: cut away by clip-path or clip,
  // inside a box of no size that hides what overflows, moved off the page, hidden by an ancestor, made see-through or
  // dark by a filter, written in the colour of what lies behind it, in letters of no size, or pushed out by text-indent.
  // All of those count as not seen. An AI page has no need to cut out its own fields, so any clip-path or clip hides it.
  // A box that scrolls does not hide: what lies further down in it is seen once the owner scrolls there.
  const cut = (s) => (s.clipPath && s.clipPath !== 'none') || (s.clip && s.clip !== 'auto'), axes = (s) => [s.overflowX || s.overflow || 'visible', s.overflowY || s.overflow || 'visible'];
  const hides = (v) => /hidden|clip/.test(v), boxed = (v) => /hidden|clip|scroll|auto/.test(v);
  /// Whether a box that hides or scrolls what overflows it keeps `r` from being seen: one that hides, along the axis
  /// where `r` lies outside it; any such box of no size. Scrolling along an axis hides nothing along it.
  const shut = (r, x, s) => {
    const [h, v] = axes(s); if (!boxed(h) && !boxed(v)) return false;
    if (x === document.documentElement || x === document.body) return (hides(h) && r.left >= innerWidth) || (hides(v) && r.top >= innerHeight);
    const b = x.getBoundingClientRect(); return b.width <= 3 || b.height <= 3 || (hides(h) && (r.right <= b.left || r.left >= b.right)) || (hides(v) && (r.bottom <= b.top || r.top >= b.bottom));
  };
  const rgb = (t) => { const m = /^rgba?\(([^)]*)\)$/.exec(String(t || '').trim()); if (!m) return /^transparent$/i.test(String(t || '').trim()) ? [0, 0, 0, 0] : null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x))); return p.length >= 3 && p.every(Number.isFinite) ? [p[0], p[1], p[2], p.length > 3 ? p[3] : 1] : null; };
  /// How much a filter lets through: opacity() and brightness() at or near nothing hide what is under them.
  const filtered = (s) => { let o = 1; for (const m of String(s.filter || '').matchAll(/(opacity|brightness)\(\s*([\d.]+)(%?)\s*\)/g)) { const v = Number(m[2]) / (m[3] ? 100 : 1); if (Number.isFinite(v)) o *= Math.min(1, v); } return o; };
  /// The colour behind an element: the first ancestor with a background, else the page's own.
  /// A picture or gradient behind it is not judged: null.
  const behind = (e) => { for (let x = e; x && x.nodeType === 1; x = x.parentNode) { const s = getComputedStyle(x), b = rgb(s.backgroundColor); if (b && b[3] > 0.1) return b; if (s.backgroundImage && s.backgroundImage !== 'none') return null; } return document.documentElement.style?.colorScheme === 'dark' ? [0, 0, 0, 1] : [255, 255, 255, 1]; };
  const blends = (c, e) => { const f = rgb(c.color); if (!f) return false; if (f[3] <= 0.1) return true; const b = behind(e); return Boolean(b) && Math.abs(f[0] - b[0]) + Math.abs(f[1] - b[1]) + Math.abs(f[2] - b[2]) <= 24; };
  const seen = (e) => {
    const r = e.getClientRects()[0], c = getComputedStyle(e); if (!(r && r.width > 3 && r.height > 3) || c.visibility !== 'visible' || blends(c, e)) return false;
    if (r.right <= 0 || r.bottom <= 0) return false; // left of or above the page: nobody can scroll there
    const size = parseFloat(c.fontSize), indent = parseFloat(c.textIndent); if (size === 0 || (Number.isFinite(size) && size < 1)) return false;
    if (Number.isFinite(indent) && (indent <= -Math.max(r.width, 100) || indent >= Math.max(r.width, innerWidth))) return false;
    // Opacity does not pass down in the computed style, so a see-through parent hides a field that looks fine by itself.
    let o = 1; for (let x = e; x && x.nodeType === 1; x = x.parentNode) {
      const s = x === e ? c : getComputedStyle(x); if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || s.contentVisibility === 'hidden' || cut(s)) return false;
      if (x !== e && shut(r, x, s)) return false;
      const v = Number(s.opacity); o *= (Number.isFinite(v) ? v : 1) * filtered(s); if (o <= 0.1) return false;
    } return true;
  };
  // The text of a pressed button's card that the owner can see, so Smia can tell when a press sends only that.
  const CARD = 'article, li, tr, section, figure, fieldset, .card';
  function shown(e) {
    let t = ''; const walk = (n) => { for (const k of n.childNodes) { if (t.length > 2000) return; if (k.nodeType === 3) t += k.data + ' '; else if (k.nodeType === 1 && seen(k)) walk(k); } }; walk(e);
    return t.replace(/\s+/g, ' ').trim().slice(0, 2000);
  }
  const cardOf = (b) => { const c = b.closest(CARD); return c && page.contains(c) && c !== page ? c : b.parentNode !== page ? b.parentNode : null; };
  const dirty = new Set(), waits = new Map(), part = (e) => e.closest('form') || page, typing = () => tell({ typing: dirty.size > 0 }); let count = 0, last = 0;
  // Only what the owner can see is sent. A field's name can hide the form's own functions, so those are not used through it.
  // sent: the fields that went, so that only those are emptied after the owner's yes.
  function filled(form, sent = new Set()) {
    const out = []; for (const f of page.querySelectorAll('input, select, textarea')) {
      const name = (f.getAttribute('name') || f.id || '').replace(/\s+/g, ' ').trim().slice(0, 80); if (f.closest('form') !== form || !name || f.disabled || !seen(f) || (f.type === 'radio' && !f.checked)) continue;
      out.push(name + ': ' + (f.type === 'checkbox' ? (f.checked ? 'yes' : 'no') : f.localName === 'select' && f.multiple ? [...f.selectedOptions].map((o) => o.value).join(', ') : f.value)); sent.add(f);
    } return out;
  }
  // What each field of a form held when it was sent. When the owner said yes, only the fields not changed since go back.
  const fields = (form) => [...page.querySelectorAll('input, select, textarea')].filter((f) => f.closest('form') === form);
  const now = (f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked : f.localName === 'select' ? [...f.options].map((o) => o.selected).join() : f.value);
  // A radio group is kept and put back as a whole: putting back one of its buttons changes the others too.
  // Only the fields that were sent are kept to be emptied: one that was left out (not seen, no name) keeps its words.
  const snapshot = (form, sent) => { const out = [], groups = new Map(); for (const f of fields(form)) { const g = f.type === 'radio' && f.getAttribute('name'); if (g && groups.has(g)) { groups.get(g).push(f); continue; } const list = [f]; if (g) groups.set(g, list); out.push(list); } return out.filter((list) => list.some((f) => sent.has(f))).map((list) => [list, list.map(now).join()]); };
  const untouched = (f) => (f.type === 'checkbox' || f.type === 'radio' ? f.checked === f.defaultChecked : f.localName === 'select' ? [...f.options].every((o) => o.selected === o.defaultSelected) : f.value === f.defaultValue);
  function clear(f) { if (f.type === 'checkbox' || f.type === 'radio') f.checked = f.defaultChecked; else if (f.localName === 'select') { for (const o of f.options) o.selected = o.defaultSelected; } else f.value = f.defaultValue; }
  function press(b) {
    const form = b.closest('form'), say = b.getAttribute('data-say') ?? (form ? Element.prototype.getAttribute.call(form, 'data-say') : undefined); if (b.disabled || !seen(b) || ((say === null || say === undefined) && !form)) return; if (form && !HTMLFormElement.prototype.reportValidity.call(form)) return; if (Date.now() - last < 800) return; last = Date.now();
    const sent = new Set(), given = form ? filled(form, sent) : []; if (form) waits.set(++count, { form, was: snapshot(form, sent) }); const card = cardOf(b); tell({ say: say || '', label: words(b), face: shown(b).slice(0, 200), card: card && seen(card) ? shown(card) : '', fields: given, number: form ? count : 0 });
  }
  // data-keep names a checkbox, radio or disclosure. Only names and booleans leave the frame.
  const choices = 'input[type=checkbox],input[type=radio]', kept = 'input[type=checkbox][data-keep],input[type=radio][data-keep],details[data-keep]';
  function remember() {
    const state = []; for (const x of page.querySelectorAll(kept)) {
      const k = x.dataset.keep; if (k && k.length <= 80) state.push([k, x.matches('details') ? x.open : x.checked]); if (state.length === 256) break;
    }
    tell({ state });
  }
  // data-price is the whole line price. data-total sums remaining lines, data-done counts ticks.
  function totals() {
    const boxes = page.querySelectorAll('input[type=checkbox]'); let sum = 0, done = 0;
    for (const x of boxes) { const n = Number(x.dataset.price); if (x.checked) done++; else if (n >= 0 && n < 1e9) sum += Math.round(n * 100); }
    let format; try { format = new Intl.NumberFormat(page.lang || undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); } catch { format = new Intl.NumberFormat(); }
    for (const x of page.querySelectorAll('[data-total]')) x.textContent = format.format(sum / 100);
    for (const x of page.querySelectorAll('[data-done]')) x.textContent = done + ' / ' + boxes.length;
  }
  // data-copy points to visible text. In a checklist copy just the labels still to buy.
  function copy(b) {
    const area = document.getElementById(b.dataset.copy); if (!area || !page.contains(area) || !seen(area) || b.disabled || !seen(b)) return;
    const boxes = area.querySelectorAll('input[type=checkbox]'), lines = [];
    for (const x of boxes) if (!x.checked && seen(x)) {
      const item = [...x.labels].find((l) => area.contains(l) && seen(l)) || x.closest('li, tr');
      if (item && area.contains(item) && seen(item)) lines.push(item.innerText.replace(/\s+/g, ' ').trim());
    }
    const t = (boxes.length ? lines.join('\n') : area.innerText || '').trim(); if (t && t.length <= 16000) tell({ copy: t });
  }
  function act(t) { t = t.closest?.('button, a[data-go], a[data-to]'); if (!t || !page.contains(t)) return; if (t.dataset.go) tell({ go: t.dataset.go }); else if (t.dataset.to) document.getElementById(t.dataset.to)?.scrollIntoView(); else if (t.matches('button[data-copy]')) copy(t); else press(t); }
  page.addEventListener('click', (e) => { if (e.isTrusted) act(e.target); });
  page.addEventListener('keydown', (e) => {
    if (!e.isTrusted || e.key !== 'Enter' || e.isComposing) return; const t = e.target; if (t.matches('a[data-go], a[data-to]')) act(t);
    else if (t.matches('input:not([type=checkbox], [type=radio], [type=color], [type=range])')) { const form = t.closest('form'), b = form && [...page.querySelectorAll('button')].filter((x) => x.closest('form') === form && seen(x)); if (b?.length === 1) { e.preventDefault(); press(b[0]); } }
  });
  page.addEventListener('submit', (e) => e.preventDefault()); page.addEventListener('input', (e) => {
    const x = e.target; if (x.matches(choices)) { totals(); if (x.matches(kept)) { remember(); return; } if (!x.closest('form')) return; }
    dirty.add(part(x)); typing();
  });
  page.addEventListener('toggle', (e) => { if (e.target.matches('details[data-keep]')) remember(); }, true);
  addEventListener('message', (e) => {
    if (e.source !== parent) return; const m = e.data || {};
    if (m.number) { const w = waits.get(m.number); waits.delete(m.number); if (m.sent && w) { let changed = false; const done = new Set(); for (const [list, v] of w.was) { list.forEach((f) => done.add(f)); if (list.map(now).join() === v) list.forEach(clear); else changed = true; } if (fields(w.form).some((f) => !done.has(f) && !untouched(f))) changed = true; totals(); remember(); if (!changed) dirty.delete(w.form); typing(); } }
    if (m.colours) { for (const [k, v] of Object.entries(m.colours)) document.documentElement.style.setProperty(k, v); document.documentElement.style.colorScheme = m.dark ? 'dark' : 'light'; }
    if (typeof m.html === 'string') { const top = scrollY, open = new Set([...page.querySelectorAll('details[open][id]')].map((d) => d.id)); parts = 0; dirty.clear(); waits.clear(); const next = document.createDocumentFragment(), doc = new DOMParser().parseFromString(m.html, 'text/html'); for (const s of doc.head.querySelectorAll('style')) { const c = document.createElement('style'); c.textContent = s.textContent; next.append(c); } build(doc.body, next, 0); page.replaceChildren(next); for (const id of open) { const d = document.getElementById(id); if (d?.matches('details')) d.open = true; } page.lang = doc.documentElement.lang || page.querySelector('[lang]')?.lang || '';
      const state = new Map(m.state || []); for (const x of page.querySelectorAll(kept)) {
        const v = state.get(x.dataset.keep); if (typeof v !== 'boolean') continue;
        if (x.matches('details')) x.open = v; else x.checked = v;
      }
      totals(); scrollTo(0, top);
    }
  });
  tell({ ready: true });
})();
