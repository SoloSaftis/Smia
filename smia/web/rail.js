// The left menu as the owner wants it: the pages in their own order, the unused ones hidden.
// Remembered on this computer; Settings › General changes it and can go back to the usual menu.
(function () {
  const KEY = 'smia-rail', nav = document.querySelector('nav.rail');
  if (!nav) return;
  const buttons = () => [...nav.querySelectorAll('button[data-view]')];
  const USUAL = buttons().map((b) => b.dataset.view); // the order in the page, before any change
  const label = (id) => nav.querySelector(`button[data-view="${id}"]`)?.getAttribute('aria-label') || id;
  function read() {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || 'null');
      const order = Array.isArray(v?.order) ? v.order.filter((id) => USUAL.includes(id)) : [];
      return { order: [...new Set([...order, ...USUAL])], hidden: Array.isArray(v?.hidden) ? v.hidden.filter((id) => USUAL.includes(id)) : [] };
    } catch { return { order: [...USUAL], hidden: [] }; }
  }
  function write(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch { /* private window */ } apply(); }
  function apply() {
    const { order, hidden } = read(), gap = nav.querySelector('.rail-gap'), grow = nav.querySelector('.grow');
    for (const id of order) { const b = nav.querySelector(`button[data-view="${id}"]`); if (!b) continue; nav.insertBefore(b, grow); b.hidden = hidden.includes(id); }
    if (gap) gap.hidden = order.every((id) => hidden.includes(id));
  }
  function move(id, step) {
    const v = read(), i = v.order.indexOf(id), j = i + step; if (i < 0 || j < 0 || j >= v.order.length) return;
    [v.order[i], v.order[j]] = [v.order[j], v.order[i]]; write(v);
  }
  function show(id, on) { const v = read(); v.hidden = on ? v.hidden.filter((x) => x !== id) : [...new Set([...v.hidden, id])]; write(v); }
  const changed = () => { const v = read(); return v.hidden.length > 0 || v.order.some((id, i) => id !== USUAL[i]); };
  apply();
  window.smia = window.smia || {};
  window.smia.rail = { list: () => { const v = read(); return v.order.map((id) => ({ id, label: label(id), shown: !v.hidden.includes(id) })); }, move, show, reset: () => write(null), changed, apply };
})();
