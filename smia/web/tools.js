// Slate Editor and Branchlane: the two Rust programs, each in a frame for the chosen project.
(function () {
  const { $, el } = window.smia, TOOLS = { code: ['slate', 'Slate Editor'], git: ['branchlane', 'Branchlane'] };
  for (const [view, [tool, title]] of Object.entries(TOOLS)) {
    let frame = null, of = null, want = null; const box = $('view-' + view);
    const inside = () => { try { return frame?.contentWindow.smiaTool?.ready() ? frame.contentWindow.smiaTool : null; } catch { return null; } };
    const focus = () => { if (window.smia.view() === view) frame?.contentWindow.document.getElementById('tool')?.focus(); };
    const given = () => { const t = inside(); if (t && want) { t.show(want); want = null; } };
    function load() {
      const k = window.smia.key(); if (!k) return;
      if (k === of) { inside()?.wake(); given(); focus(); return; }
      if (frame) { const old = frame; old.hidden = true; setTimeout(() => old.remove(), 1500); } // time to keep what is not saved yet
      of = k; frame = el('iframe'); frame.title = title; frame.src = '/app/tool.html?' + encodeURIComponent(k) + '#' + [tool, encodeURIComponent(k), encodeURIComponent((window.smia.boards().find((b) => b.key === k)?.label || k).replace(/ To-Do$/, '')), window.smia.boards().find((b) => b.key === k)?.list || ''].join('&'); box.append(frame);
      frame.addEventListener('load', () => frame.contentWindow.addEventListener('keydown', window.smia.shell.keys, true));
    }
    addEventListener('message', (e) => { if (e.origin === location.origin && frame && e.source === frame.contentWindow && e.data?.tool === tool) { given(); focus(); } });
    window.smia[view] = { load, open: (name) => { want = name; window.smia.go(view); given(); } };
  }
})();
