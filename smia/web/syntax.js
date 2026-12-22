// Colours for code on Smia's own pages: the same as smia/tools/syntax in Rust, from the same table
// (languages.json, explained there). Both must give what is in tests/syntax.json.
(function (root) {
  const KIND = { '-': null, c: 'hl-c', s: 'hl-s', n: 'hl-n', k: 'hl-k', t: 'hl-t', f: 'hl-f' };
  let langs = [];
  const letter = (c) => /^[\p{Alphabetic}_]/u.test(c), part = (c) => /^[\p{Alphabetic}\p{N}_]/u.test(c), first = (s) => (s ? String.fromCodePoint(s.codePointAt(0)) : ''), last = (s) => (s ? [...s.slice(-2)].at(-1) : ''), set = (s) => new Set((s || '').split(/\s+/).filter(Boolean));
  const run = (s, fits) => { let n = 0; for (const c of s) { if (!fits(c)) break; n += c.length; } return n; };
  function use(list) { langs = list.map((v) => ({ name: v.n, ends: v.e || [], files: v.f || [], runs: (v.x || '').split(/\s+/).filter(Boolean), line: v.l || [], pairs: [...(v.b || []), ...(v.s || [])].map((p) => [p[0], p[1], p[2] || '']), comments: (v.b || []).length, words: [set(v.k), set(v.t), set(v.c)], ci: v.ci === 1, mode: v.mode || '', has: v.p || '' })); }
  const named = (n) => Math.max(0, langs.findIndex((l) => l.name === n));
  const called = (w) => { w = w.toLowerCase(); return Math.max(0, langs.findIndex((l) => l.name.toLowerCase() === w || l.ends.includes(w) || l.runs.includes(w))); };
  function of(file, line = '') {
    const name = file.split(/[/\\]/).at(-1).toLowerCase(); let i = langs.findIndex((l) => l.files.includes(name)); if (i >= 0) return i;
    if (name.includes('.')) { const end = name.slice(name.lastIndexOf('.') + 1); i = langs.findIndex((l) => l.ends.includes(end)); if (i >= 0) return i; }
    const start = name.split('.')[0]; if (start.length > 3) { i = langs.findIndex((l) => l.files.includes(start)); if (i >= 0) return i; } if (name.startsWith('.env')) return named('INI');
    if (line.startsWith('#!')) { const p = (line.slice(2).split(/\s+/).filter(Boolean).map((x) => x.split('/').at(-1)).find((x) => x !== 'env' && !x.startsWith('-')) || '').replace(/[0-9.]+$/, ''); i = langs.findIndex((l) => l.runs.includes(p)); if (i >= 0) return i; if (['node', 'deno', 'bun'].includes(p)) return named('JavaScript'); }
    return line.startsWith('<?xml') ? named('XML') : 0;
  }
  class Out { constructor() { this.list = []; } to(end, kind) { const x = this.list.at(-1); if (end <= (x ? x[0] : 0)) return; if (x && x[1] === kind) x[0] = end; else this.list.push([end, kind]); } }
  const fresh = () => ({ open: 0, depth: 0, tag: 0, lang: 0, in: { open: 0, depth: 0 } });

  function finish(l, st, s, i) {
    const [from, to, how] = l.pairs[st.open - 1], nests = how.includes('n'), escapes = how.includes('e');
    while (i < s.length) {
      if (s.startsWith(to, i)) { i += to.length; st.depth = Math.max(0, st.depth - 1); if (!st.depth || !nests) { st.open = 0; return i; } }
      else if (nests && s.startsWith(from, i)) { i += from.length; st.depth++; }
      else { const c = first(s.slice(i, i + 2)); i += c.length; if (escapes && c === '\\' && i < s.length) i += first(s.slice(i, i + 2)).length; }
    }
    return s.length;
  }
  function key(l, s, end) { const r = s.slice(end).trimStart(); if (l.has.includes('q')) return r.startsWith(':'); return l.has.includes('y') && (r === ':' || r.startsWith(': ') || r.startsWith(':=') || (r.startsWith('=') && !r.startsWith('=='))); }
  function code(l, st, s, base, out) {
    const is = (c) => l.has.includes(c), css = is('k'), start = s.length - s.trimStart().length; let i = 0, word = 0;
    if (st.open) { const kind = st.open <= l.comments ? 'c' : 's'; i = finish(l, st, s, 0); out.to(base + i, kind); }
    next: while (i < s.length) {
      const r = s.slice(i), before = last(s.slice(0, i)), long = word, c = first(r), after = r.slice(c.length), nx = first(after); word = 0;
      for (const [n, [from, , how]] of l.pairs.entries()) {
        if (!r.startsWith(from) || (from.startsWith('=') && i > 0) || (from === "'" && long > 2)) continue;
        st.open = n + 1; st.depth = 1; i = finish(l, st, s, i + from.length); if (n < l.comments) out.to(base + i, 'c'); else { if (!how.includes('m')) st.open = 0; out.to(base + i, key(l, s, i) ? 'f' : 's'); } continue next;
      }
      for (const x of l.line) if ((l.ci ? r.slice(0, x.length).toLowerCase() === x : r.startsWith(x)) && !(is('w') && before && !/\s/.test(before)) && !(letter(x) && (part(before) || part(r.slice(x.length))))) { out.to(base + s.length, 'c'); return; }
      if (c === "'" && is("'")) {
        let n = 0; if (after.startsWith('\\')) { const e = after.indexOf("'", 1 + first(after.slice(1)).length); if (e >= 0) n = e + 2; } else if (nx && r[nx.length + 1] === "'") n = nx.length + 2;
        const kind = n ? 's' : 't'; i += n || 1 + run(after, part); out.to(base + i, kind); continue;
      }
      if (i === start && c === '#' && is('#')) {
        if (after.replace(/^!+/, '').startsWith('[')) { const e = r.indexOf(']'); i += e < 0 ? r.length : e + 1; out.to(base + i, 'f'); }
        else { const gap = after.length - after.trimStart().length, n = run(after.slice(gap), part); i += 1 + gap + n; out.to(base + i, 'k'); const rest = s.slice(i); if (after.startsWith('inc', gap) && rest.trimStart().startsWith('<')) { out.to(base + i + rest.indexOf('<'), '-'); const e = rest.indexOf('>'); i += e < 0 ? rest.length : e + 1; out.to(base + i, 's'); } }
        continue;
      }
      if (i === start && c === '[' && is('[')) { const e = r.lastIndexOf(']'); i += e < 0 ? r.length : e + 1; out.to(base + i, 'k'); continue; }
      const hex = () => { const n = run(after, (x) => /[0-9a-f]/i.test(x)); return [3, 4, 6, 8].includes(n) && !/^[\p{Alphabetic}\p{N}_-]/u.test(after.slice(n)); };
      const sign = c === '@' && is('@') && letter(nx) ? (css ? 'k' : 'f') : (c === '\\' && is('\\') || c === '`' && is('`')) && letter(nx) ? 'k' : c === ':' && is(':') && letter(nx) && before !== ':' && !part(before) ? 'n' : c === '$' && is('$') && letter(nx) ? 't' : c === '.' && css && letter(nx) ? 't' : c === '#' && css && part(nx) ? (hex() ? 'n' : 't') : null;
      if (sign) { i += 1 + run(after, (x) => part(x) || (x === '-' && (css || is('('))) || (x === '.' && is('@') && !css)); out.to(base + i, sign); continue; }
      if (c === '$' && is('$') && (nx === '{' || nx === '(')) { const n = run(after.slice(1), (x) => part(x) || x === '-'); if (n && after[1 + n] === (nx === '{' ? '}' : ')')) { i += n + 3; out.to(base + i, 't'); continue; } }
      if (c === '%' && is('%')) { const n = run(after, part); if (n && after[n] === '%') { i += n + 2; out.to(base + i, 't'); continue; } }
      if (/[0-9]/.test(c) || (c === '.' && before !== '.' && /^[0-9]/.test(nx))) {
        let n = 1; for (;;) { const a = first(r.slice(n)), b = r[n + 1] || ''; if (a && (part(a) || (a === '%' && css))) n += a.length; else if ((a === '.' && /[0-9]/.test(b) && c !== '.') || (a === "'" && is('#') && /[0-9]/.test(b))) n += 2; else break; } i += n; out.to(base + i, 'n'); continue;
      }
      if (letter(c) || (c === '-' && css && (letter(nx) || nx === '-') && !part(before))) {
        let n = c.length; for (;;) { n += run(r.slice(n), part); const a = r[n], b = first(r.slice(n + 1)); if ((a === '-' && is('-') && (part(b) || b === '-')) || (a === '.' && is('.') && !css && part(b))) n++; else break; }
        const w = r.slice(0, n), rest = r.slice(n), soon = rest.trimStart(), low = l.ci ? w.toLowerCase() : w, member = before === '.' && low !== 'await'; word = [...w].length; i += n;
        const kind = key(l, s, i) || (css && soon.startsWith(':') && !soon.startsWith('::') && !rest.includes('{')) ? 'f' : is('!') && rest.startsWith('!') && !rest.startsWith('!=') ? (i++, 'f') : !member && l.words[2].has(low) ? 'n' : !member && l.words[0].has(low) ? 'k' : !member && l.words[1].has(low) ? 't' : rest.startsWith('(') || (is('(') && before === '(') ? 'f' : !l.ci && !/[qwk\\]/.test(l.has) && !(is('y') && !l.words[0].size) && word > 1 && /^\p{Uppercase}/u.test(c) ? (/\p{Lowercase}/u.test(w) ? 't' : 'n') : '-';
        out.to(base + i, kind); continue;
      }
      i += c.length; out.to(base + i, '-');
    }
  }
  const inTag = (c) => part(c) || '-:.'.includes(c);
  function markup(l, st, s, out) {
    let i = 0; while (i < s.length) {
      const r = s.slice(i), c = first(r);
      if (st.lang) { const inner = langs[st.lang], e = r.toLowerCase().indexOf(inner.name === 'CSS' ? '</style' : '</script'), n = e < 0 ? r.length : e; code(inner, st.in, r.slice(0, n), i, out); i += n; if (e < 0) return; st.lang = 0; st.in = { open: 0, depth: 0 }; }
      else if (st.open) { i = finish(l, st, s, i); out.to(i, 'c'); }
      else if (st.tag) {
        if (st.tag > 3 || c === '"' || c === "'") { const held = st.tag > 3, q = held ? (st.tag & 8 ? '"' : "'") : c, e = r.indexOf(q, held ? 0 : 1); i += e < 0 ? r.length : e + 1; st.tag = (st.tag & 3) | (e >= 0 ? 0 : q === '"' ? 8 : 4); out.to(i, 's'); }
        else if (c === '>' || r.startsWith('/>') || r.startsWith('?>')) { i += c === '>' ? 1 : 2; out.to(i, 'k'); if (c === '>' && st.tag > 1) st.lang = named(st.tag === 2 ? 'TypeScript' : 'CSS'); st.tag = 0; }
        else if (letter(c) || '@:#'.includes(c)) { i += c.length + run(r.slice(c.length), inTag); out.to(i, 'f'); } else { i += c.length; out.to(i, '-'); }
      } else if (r.startsWith('<!--')) { st.open = st.depth = 1; i = finish(l, st, s, i + 4); out.to(i, 'c'); }
      else if (c === '<' && letter(r.slice(1).replace(/^[/!?]+/, ''))) { const from = r.length - r.slice(1).replace(/^[/!?]+/, '').length, n = from + run(r.slice(from), inTag), name = r.slice(from, n).toLowerCase(); st.tag = from === 1 && name === 'script' ? 2 : from === 1 && name === 'style' ? 3 : 1; i += n; out.to(i, 'k'); }
      else if (c === '&' && (r[1] === '#' || letter(r.slice(1)))) { const n = 1 + first(r.slice(1)).length + run(r.slice(1 + first(r.slice(1)).length), part), e = r[n] === ';'; i += n + (e ? 1 : 0); out.to(i, e ? 'n' : '-'); }
      else { i += c.length; out.to(i, '-'); }
    }
  }
  function markdown(l, st, s, out) {
    if (!st.tag && !st.open && s.length > 20000) { out.to(s.length, '-'); return; } // looking for links in it would take seconds
    const t = s.trimStart(), start = s.length - t.length; let i = 0;
    if (st.tag) { if (t.startsWith(st.tag === 1 ? '```' : '~~~')) { Object.assign(st, fresh()); out.to(s.length, 'c'); return; } const inner = langs[st.lang]; if (!inner.mode) code(inner, st.in, s, 0, out); else out.to(s.length, '-'); return; }
    if (st.open) { i = finish(l, st, s, 0); out.to(i, 'c'); }
    else if (t.startsWith('```') || t.startsWith('~~~')) { st.tag = t[0] === '`' ? 1 : 2; st.lang = called(t.slice(3).match(/^[\p{Alphabetic}\p{N}_+#-]*/u)[0]); out.to(s.length, 'c'); return; }
    else if (/^#+ /.test(t)) { out.to(s.length, 'k'); return; } else if (t.startsWith('>')) { out.to(s.length, 'c'); return; }
    else { const m = t.match(/^(?:[-*+](?= )|[0-9]+\.(?= ))/); if (m) { out.to(start, '-'); i = start + m[0].length; out.to(i, 'n'); } }
    while (i < s.length) {
      const r = s.slice(i); let m;
      if (r.startsWith('<!--')) { st.open = st.depth = 1; i = finish(l, st, s, i + 4); out.to(i, 'c'); } else if ((m = r.match(/^`[^`]+`/))) { i += m[0].length; out.to(i, 's'); } else if ((m = r.match(/^\*\*(?!\*\*).+?\*\*/))) { i += m[0].length; out.to(i, 't'); } else if ((m = r.match(/^(\[(?!\]\().+?\])\([^)]*\)/))) { out.to(i + m[1].length, 'f'); i += m[0].length; out.to(i, 's'); } else { i += first(r).length; out.to(i, '-'); }
    }
  }
  /// The pieces of one line: [[end, kind], …]
  function line(lang, st, s) { const l = langs[lang], out = new Out(); if (l.mode === 'plain') out.to(s.length, '-'); else if (l.mode === 'markup') markup(l, st, s, out); else if (l.mode === 'markdown') markdown(l, st, s, out); else if (l.mode === 'diff') out.to(s.length, /^(diff |index |--- |\+\+\+ )/.test(s) ? 'c' : { '+': 's', '-': 'k', '@': 'f' }[s[0]] || '-'); else code(l, st, s, 0, out); return out.list; }
  function pieces(lang, text) { const st = fresh(); return text.split('\n').map((s) => { let from = 0; return line(lang, st, s).map(([to, kind]) => { const p = kind + ':' + s.slice(from, to); from = to; return p; }); }); }
  /// One line as spans.
  function paint(box, lang, st, s, from = 0) { let at = 0; const t = s.slice(from); for (const [to, kind] of line(lang, st, t)) { const p = t.slice(at, to); at = to; if (KIND[kind]) { const n = document.createElement('span'); n.className = KIND[kind]; n.textContent = p; box.append(n); } else box.append(p); } return box; }
  /// A whole text into `box`; very long ones stay plain, so that the page never waits.
  function show(box, lang, text) { if (!lang || !langs.length || text.length > 400000) { box.append(text); return box; } const st = fresh(); text.split('\n').forEach((s, i) => { if (i) box.append('\n'); paint(box, lang, st, s); }); return box; }
  const ready = typeof document === 'undefined' ? null : fetch('/app/languages.json').then((r) => r.json()).then(use).catch(() => {});
  root.syntax = { use, of, called, name: (i) => langs[i].name, count: () => langs.length, line, pieces, paint, show, fresh, ready };
})(typeof window === 'undefined' ? globalThis : window.smia);
