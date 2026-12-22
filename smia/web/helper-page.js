// Shows the page an assistant made, in a closed frame, with what Smia itself has to say above it. Used on the
// assistant's page in Smia and in a browser tab of its own (helper.html).
window.smiaHelperPage = function ({ id, name, assistant, post, say }) {
  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }, button = (text, fn, cls = '') => { const b = make('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const root = make('section', 'ownpage'), bar = make('div', 'ownbar'), who = make('div'), by = make('b'), told = make('span', 'muted'), ask = make('div', 'ownask'), newer = make('div', 'ownask'), frame = make('iframe'); told.setAttribute('role', 'status'); for (const q of [ask, newer]) { q.hidden = true; q.setAttribute('role', 'group'); q.setAttribute('aria-live', 'polite'); }
  const named = (n) => { by.textContent = 'Assistant · ' + n; root.setAttribute('aria-label', 'Job page for ' + n); frame.title = 'Job page for ' + n; }; named(name); who.append(by, make('small', 'muted', 'An AI made what is below. Never type a password there.'));
  frame.setAttribute('sandbox', 'allow-scripts'); frame.src = '/helper-frame'; bar.append(who, told); root.append(bar, ask, newer, frame);
  let held = null, trusted = new Set(), stamp = null, loaded = null, ready = false, typing = false, later = null, busy = false, now = '', note = '', timer = 0, turn = 0, over = false;
  const send = (m) => { if (ready) frame.contentWindow?.postMessage(m, '*'); }, tell = () => { told.textContent = note || (busy ? now || 'Working…' : ''); };
  const brief = (t) => { note = t; tell(); clearTimeout(timer); timer = setTimeout(() => { note = ''; tell(); }, 6000); };
  const question = (box, text, ...buttons) => { if (box === ask && held) { const h = held; held = null; h(false); } const t = make('span', 'asked', text); t.tabIndex = 0; box.replaceChildren(t, ...buttons); box.hidden = !text; };
  /// A question with words shown exactly as they are, on lines of their own.
  const exact = (line, words, ...buttons) => { question(ask, ''); const w = (t) => { const x = make('pre', 'asked', t); x.tabIndex = 0; return x; }; ask.replaceChildren(make('span', null, line), ...[].concat(words).map(w), ...buttons); ask.hidden = false; };
  function colours() { const c = getComputedStyle(document.documentElement); send({ dark: c.colorScheme.includes('dark'), colours: Object.fromEntries(['--bg', '--side', '--card', '--line', '--fg', '--muted', '--on', '--on-bg', '--warn', '--bad', '--act'].map((k) => [k, c.getPropertyValue(k).trim()])) }); }
  // Keep a bounded set of switches per job. Never store free text from a form.
  const key = 'smia.page.' + id, switches = (a) => Array.isArray(a) ? a.slice(0, 256).filter((x) => Array.isArray(x) && x.length === 2 && typeof x[0] === 'string' && x[0].length <= 80 && typeof x[1] === 'boolean') : [];
  function saved() { try { return switches(JSON.parse(localStorage.getItem(key))); } catch { return []; } }
  // A new page is a new revision: a "Don't ask again" given on the old one does not carry over.
  function show(html) { if (held) question(ask, ''); later = null; trusted.clear(); typing = false; question(newer, ''); send({ html, state: saved() }); }
  /// Only the newest answer counts, and a page that could not be read is asked for again.
  async function fetchPage() {
    const mine = ++turn, want = stamp; try { const r = await post('/api/helpers', { action: 'page', assistant, id }); if (mine !== turn || over || !r.html) return; loaded = want; if (typing) { later = r.html; question(newer, 'It made a newer page. What you typed is not sent yet.', button('Show the new one', () => show(later))); } else show(r.html); } catch { if (mine === turn && !over) brief('Its page could not be read'); }
  }
  async function hear(e) {
    if (over || !frame.contentWindow || e.source !== frame.contentWindow || !e.data?.smiaHelper) return; const m = e.data;
    if (m.ready) { ready = true; colours(); fetchPage(); return; } if (typeof m.typing === 'boolean') { typing = m.typing; if (!typing && later) show(later); return; }
    if (Array.isArray(m.state)) { try { localStorage.setItem(key, JSON.stringify(switches(m.state))); } catch { brief('Could not keep these ticks on this computer'); } return; }
    if (typeof m.copy === 'string' && m.copy && m.copy.length <= 16000) {
      try { await navigator.clipboard.writeText(m.copy); brief('Copied'); }
      catch {
        if (over) return;
        const retry = button('Copy', async () => {
          try { await navigator.clipboard.writeText(m.copy); brief('Copied'); question(ask, ''); }
          catch { getSelection()?.selectAllChildren(ask.firstChild); brief('Use Copy on the selected text'); }
        }, 'main');
        question(ask, m.copy, retry, button('Cancel', () => question(ask, '')));
      }
      return;
    }
    if (typeof m.go === 'string' && /^https?:\/\//i.test(m.go) && m.go.length <= 2000) {
      let url; try { url = new URL(m.go); } catch { return; } const href = url.href, go = () => { const a = make('a'); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.click(); };
      if (!/^https?:$/.test(url.protocol) || window.smiaHelperPage.near(url.hostname)) { brief('Smia does not open addresses on this computer or its home network'); return; }
      // Only a plain address on a known shop or food site opens at once. Any other address is shown whole first, with
      // the words in it: an AI could have put the owner's own name or street in it, also in the path.
      if (window.smiaHelperPage.plain(url)) { go(); return; }
      const said = (t) => { try { return decodeURIComponent(t); } catch { return t; } }, parts = url.pathname.split('/').filter(Boolean).map(said).join(' / ');
      const carried = [parts, url.search && said(url.search.slice(1).replaceAll('+', ' ')), url.hash && said(url.hash.slice(1)), (url.username || url.password) && 'a name and password'].filter(Boolean).join(' · ');
      const done = () => { question(ask, ''); frame.focus(); }, no = button('No', done);
      exact('Open this address outside Smia? ' + url.hostname + ' is told every word in it' + (carried ? ': ' + carried.slice(0, 600) : '.'), href, button('Open it', () => { done(); go(); }, 'main'), no); no.focus(); return;
    }
    if (typeof m.say === 'string') {
      const label = String(m.label || 'a button').slice(0, 200).replaceAll('"', '\''), text = m.say.trim(), fields = Array.isArray(m.fields) ? m.fields.map(String) : [], all = 'On your page I pressed "' + label + '"' + (text && text !== label ? ': ' + text : '.') + (fields.length ? '\n' + fields.join('\n') : '');
      const answer = (sent) => { if (Number.isInteger(m.number) && m.number) send({ number: m.number, sent }); };
      if (busy) { answer(false); brief('Please wait for this job to finish.'); return; }
      if (all.length > 5000) { answer(false); brief('That is too much text for one time'); return; }
      const deliver = async () => { const sent = await say(all); if (over) return; answer(sent); brief(!sent ? 'It could not be sent. Your words are still there' : (busy ? 'Sent, it reads this when it is done: ' : 'Sent: ') + (text || label).slice(0, 120)); };
      // A press that sends only what the owner sees on the button and its card may go without asking, once the owner
      // said so for exactly these words of that button on this page revision. Other words are asked about every time.
      const plain = !fields.length && window.smiaHelperPage.onlySeen(String(m.label || ''), String(m.face || ''), String(m.card || ''), text), exactly = JSON.stringify([label, all]);
      if (plain && trusted.has(exactly)) { question(ask, ''); deliver(); return; }
      // The page was made by an AI: what it sends is shown here, outside its frame, word for word, and goes only after a yes.
      const end = (sent) => { if (held === end) held = null; question(ask, ''); answer(sent); }, keep = make('input'), always = make('label');
      keep.type = 'checkbox'; always.append(keep, ' Don\'t ask again for exactly these words on this page');
      const yes = button('Send it', async () => {
        if (held !== end) return; if (busy) { end(false); brief('Please wait for this job to finish.'); return; }
        if (plain && keep.checked) trusted.add(exactly); held = null; question(ask, ''); await deliver();
      }, 'main'), no = button('Cancel', () => { if (held !== end) return; end(false); brief('Not sent'); frame.focus(); });
      exact('Send this to your assistant? It gets exactly these words:', all, ...(plain ? [always] : []), yes, no); held = end; yes.focus();
    }
  }
  addEventListener('message', hear); const mode = matchMedia('(prefers-color-scheme: dark)'), eye = new MutationObserver(colours); mode.addEventListener('change', colours); eye.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
  return { id, root, bar, update(next, working, n, step = '') { if (n) named(n); busy = working; now = working ? String(step) : ''; tell(); const fresh = next !== stamp; stamp = next; if (ready && (fresh || (loaded !== stamp && !later))) fetchPage(); }, close() { over = true; removeEventListener('message', hear); mode.removeEventListener('change', colours); eye.disconnect(); clearTimeout(timer); root.remove(); } };
};

// Shop sites whose product pages Smia knows by their form. Only such a product page opens at once: an address on
// https, on the shop itself or its www., with no "?", "#", port or login, and a path of a product number and
// lower-case words that hold nothing like a name, a street or a mail address. Any other address, also elsewhere on
// these shops, is shown with its words first.
window.smiaHelperPage.SHOPS = {
  'oda.com': /^\/(no|se|dk|fi)\/products\/\d{1,12}-[a-z0-9]+(-[a-z0-9]+)*\/?$/,
  'spar.no': /^\/varer(\/[a-z0-9]+(-[a-z0-9]+)*){1,4}\/?$/, 'meny.no': /^\/varer(\/[a-z0-9]+(-[a-z0-9]+)*){1,4}\/?$/, 'joker.no': /^\/varer(\/[a-z0-9]+(-[a-z0-9]+)*){1,4}\/?$/,
  'kassal.app': /^\/vare\/\d{8,14}(\/[a-z0-9]+(-[a-z0-9]+)*)?\/?$/,
};
/// Words that look like they are about a person, not a product: streets, mail, phone, names of who and where.
window.smiaHelperPage.PERSONAL = /(^|[-\/])([a-z]*(gata|gaten|gate|gatan|veien|vegen|vei|veg|vagen|plass|torget|alle)|street|st|road|rd|avenue|ave|lane|postboks|mail|email|epost|phone|tlf|telefon|mobil|name|navn|address|adresse|adress|kunde|customer|account|konto|user|bruker|password|passord|token|session|order|ordre|faktura|invoice|birth|fodt|fodselsnummer|personnummer|ssn)([-\/]|$)/;
window.smiaHelperPage.plain = (url) => {
  const h = url.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, ''), rule = Object.hasOwn(window.smiaHelperPage.SHOPS, h) && window.smiaHelperPage.SHOPS[h];
  if (!rule || url.protocol !== 'https:' || url.port || url.search || url.hash || url.username || url.password || url.pathname.length > 200) return false;
  return rule.test(url.pathname) && !window.smiaHelperPage.PERSONAL.test(url.pathname);
};
/// This computer, the home network or a name that only works there. Also an address that carries one inside its
/// name (127.0.0.1.nip.io): those reach the same place.
window.smiaHelperPage.near = (host) => {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (h.includes(':')) return /^(::|fc|fd|fe[89ab]|64:ff9b)/.test(h) || h === '::1';
  if (!h.includes('.') || /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|private|home\.arpa)$/.test(h)) return true;
  const inner = (a, b, c) => a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19));
  for (const m of h.matchAll(/(?:^|[.-])(\d{1,3})[.-](\d{1,3})[.-](\d{1,3})[.-](\d{1,3})(?=$|[.-])/g)) if (inner(Number(m[1]), Number(m[2]), Number(m[3]))) return true;
  return /^\d+$/.test(h.split('.').at(-1)) && !/^\d+\.\d+\.\d+\.\d+$/.test(h); // an odd number form the browser may read as this computer
};
/// The words of a press are only what the owner sees: the button's own visible label, alone or followed by text that
/// stands on its card, as in "I have this · Tine lettmelk".
window.smiaHelperPage.onlySeen = (label, face, card, text) => {
  const norm = (t) => t.replace(/\s+/g, ' ').trim(), l = norm(label); if (!l || l !== norm(face) || /\n/.test(text)) return false;
  const t = norm(text); if (!t || t === l) return true; if (!t.startsWith(l)) return false;
  const rest = t.slice(l.length).replace(/^\s*[·:|,–—-]?\s*/, ''); return Boolean(rest) && rest !== t.slice(l.length) && norm(card).includes(rest);
};
