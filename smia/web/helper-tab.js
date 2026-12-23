// Bookmarks still open a particular job. Use the same assistant and guide as the main window.
(async function () {
  const status = document.getElementById('none');
  try {
    await import('./app.js');
    const { el } = window.smia, box = el('main', 'view pad'), home = el('a', null, 'Open Smia');
    box.id = 'view-helpers';
    home.href = '/app';
    const bar = el('header', 'assistant-home');
    bar.append(home);
    document.body.append(bar, box);
    Object.assign(window.smia, {
      standalone: true, showing: (view) => view === 'helpers', repaint() {},
      rich: (text) => el('p', 'assistant-text', text), diff: (text) => el('pre', 'diff', text),
      settings: { open: (section) => window.open('/app#settings-' + section, '_blank', 'noopener') }
    });
    await import('./ais.js');
    await import('./helper-guide.js');
    await import('./helpers.js');
    status.hidden = true;
    window.smia.helpers.load();
    addEventListener('hashchange', () => window.smia.helpers.load());
  } catch (e) {
    // A module that did not come means the server is away; anything else is a fault of the page, and says what it was.
    const away = /import|fetch|load/i.test(e?.message || '');
    status.textContent = away ? 'Could not open your assistant. Check that Smia is running and reload this page.' : 'This page could not start: ' + (e?.message || e);
  }
})();
