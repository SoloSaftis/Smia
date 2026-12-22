// Runs in the game origin only, before the game's scripts. No privileged
// messages: Smia can set mute and receives just a frame count.
(() => {
  if (parent === window) return;
  let muted = new URLSearchParams(location.search).get('preview') === 'muted';
  const silenced = new Set(), paused = new Set(), playing = new Set();
  function quiet(media) {
    if (muted && !media.muted) { silenced.add(media); media.muted = true; }
  }
  document.addEventListener('play', event => quiet(event.target), true);
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    // new Audio() is often played without ever being added to the document.
    if (!playing.has(this)) {
      playing.add(this);
      this.addEventListener('pause', () => playing.delete(this), { once: true });
    }
    quiet(this);
    return play.apply(this, args);
  };

  const contexts = new Set();
  function suspend(context) {
    if (muted && context.state === 'running') {
      paused.add(context);
      context.suspend().catch(() => {});
    }
    if (context.state === 'closed') { contexts.delete(context); paused.delete(context); }
  }
  for (const key of ['AudioContext', 'webkitAudioContext']) {
    const Audio = window[key];
    if (!Audio) continue;
    window[key] = class extends Audio {
      constructor(...args) {
        super(...args);
        contexts.add(this);
        this.addEventListener('statechange', () => suspend(this));
        suspend(this);
      }
    };
  }
  addEventListener('message', event => {
    if (event.source !== parent || typeof event.data?.smiaMute !== 'boolean') return;
    muted = event.data.smiaMute;
    if (muted) {
      document.querySelectorAll('video,audio').forEach(quiet);
      playing.forEach(quiet);
      contexts.forEach(suspend);
    } else {
      silenced.forEach(media => { media.muted = false; });
      paused.forEach(context => context.resume().catch(() => {}));
      silenced.clear(); paused.clear();
    }
  });

  // Count distinct animation frames actually requested by the game. This is
  // neither the host page's refresh rate nor a guess for worker-rendered frames.
  const request = window.requestAnimationFrame.bind(window);
  let last = -1, count = 0, since = performance.now();
  window.requestAnimationFrame = callback => request(time => {
    if (time !== last) { last = time; count++; }
    callback(time);
  });
  setInterval(() => {
    const now = performance.now();
    parent.postMessage({ smiaFrames: Math.round(count * 1000 / (now - since)) }, '*');
    since = now; count = 0;
  }, 1000);
})();
