// Starts Branchlane or Slate Editor (Rust, smia/tools) inside this page: tool.html#tool&project&name
const tool = location.hash.slice(1).split('&')[0], wait = document.getElementById('wait');
// Light or dark, as chosen in Smia
const system = matchMedia('(prefers-color-scheme: dark)'), look = () => { let t = null; try { t = localStorage.getItem('todoboard-theme'); } catch { /* private window */ } document.documentElement.dataset.dark = (t === 'dark' || (t !== 'light' && system.matches)) ? '1' : '0'; window.smiaTool?.wake(); };
look(); system.addEventListener('change', look); addEventListener('storage', (e) => { if (e.key === 'todoboard-theme') look(); });
try {
  if (!['branchlane', 'slate'].includes(tool)) throw new Error('unknown');
  const code = await import(`/app/${tool}.js`); await code.default({ module_or_path: `/app/${tool}.wasm` });
  window.smiaTool = { wake: code.wake, names: code.names, show: code.show_file, ready: () => document.documentElement.dataset.ready === '1' };
  const started = setInterval(() => { const r = document.documentElement.dataset.ready; if (!r) return; clearInterval(started); if (r === '1') { wait.remove(); parent.postMessage({ tool }, location.origin); } else wait.textContent = 'This needs WebGL, which is turned off here.'; }, 50);
} catch { wait.textContent = 'It could not be started. Reload the page to try again.'; }
