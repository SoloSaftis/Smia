// Shared by the chat and the standalone assistant. No browser speech services.
(function () {
  let session, playing, context;
  const status = async () => (await fetch('/api/voice', { cache: 'no-store' })).json();
  async function ready() {
    try { const s = await status(); return Boolean(s.enabled && !s.job); } catch { return false; }
  }
  async function post(path, body, type, signal) {
    const r = await fetch('/api/voice/' + path, { method: 'POST', signal, body, headers: { 'x-todo': '1', 'content-type': type } });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Voice is unavailable. Try again.');
    return r;
  }
  // Resume during the button press, before waiting for a reply or microphone permission.
  function unlock() {
    if (!window.AudioContext) return;
    try { context ??= new AudioContext(); } catch { return; }
    if (context.state === 'suspended') return context.resume().catch(() => {});
  }
  function hush() {
    playing?.abort();
    playing = null;
  }
  async function speak(text, lang) {
    hush();
    if (!text?.trim()) return;
    const turn = playing = new AbortController(), signal = turn.signal;
    try {
      const resuming = unlock();
      if (resuming) await Promise.race([resuming, new Promise((resolve) => setTimeout(resolve, 1500))]);
      if (!context || context.state !== 'running') throw new Error('Allow sound in this window and try again.');
      // Keep each request short and, where possible, end on a word boundary.
      const rest = Array.from(text.trim());
      while (rest.length && !signal.aborted) {
        let end = Math.min(600, rest.length);
        if (end < rest.length) {
          while (end > 300 && !/\s/.test(rest[end - 1])) end--;
          if (end === 300) end = 600;
        }
        const part = rest.splice(0, end).join('').trim();
        if (!part) continue;
        const reply = await post('say', JSON.stringify({ text: part, lang }), 'application/json', signal);
        const audio = await context.decodeAudioData(await reply.arrayBuffer());
        if (signal.aborted) break;
        const source = context.createBufferSource();
        source.buffer = audio;
        source.connect(context.destination);
        await new Promise((done) => {
          const stop = () => { source.stop(); done(); };
          signal.addEventListener('abort', stop, { once: true });
          source.onended = () => { signal.removeEventListener('abort', stop); done(); };
          source.start();
        });
        source.disconnect();
      }
    } catch (e) { if (!signal.aborted) throw e; }
    finally { if (playing === turn) playing = null; }
  }

  // Resample in Web Audio, then write a mono 16-bit PCM WAV in memory.
  async function wav(samples, rate) {
    const count = Math.min(960000, Math.floor(samples.length * 16000 / rate));
    if (!count) throw new Error('Speak a little longer and try again.');
    const offline = new OfflineAudioContext(1, count, 16000);
    const source = offline.createBufferSource();
    source.buffer = offline.createBuffer(1, samples.length, rate);
    source.buffer.copyToChannel(samples, 0);
    source.connect(offline.destination);
    source.start();
    const pcm = (await offline.startRendering()).getChannelData(0);
    const bytes = new ArrayBuffer(44 + count * 2), view = new DataView(bytes);
    const label = (at, text) => { for (const c of text) view.setUint8(at++, c.charCodeAt(0)); };
    label(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); label(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 16000, true); view.setUint32(28, 32000, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true);
    label(36, 'data'); view.setUint32(40, count * 2, true);
    for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, pcm[i] * 32768)), true);
    return bytes;
  }

  async function listen(turn, seconds, conversation) {
    const { signal, show } = turn;
    if (!context || !navigator.mediaDevices?.getUserMedia) throw new Error('This window cannot use a microphone. Try opening Smia in your browser.');
    show('Waiting for the microphone…');
    let stream, input, processor, timer;
    try {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false }); }
      catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw new Error('Microphone access is blocked. Allow it for Smia and try again.');
        if (e.name === 'NotFoundError') throw new Error('No microphone found. Connect one and try again.');
        throw new Error('The microphone is unavailable. Check it is connected and free.');
      }
      signal.throwIfAborted();
      show('Listening…');
      const rate = context.sampleRate, data = new Float32Array(rate * seconds);
      let used = 0, lastSound = 0;
      input = context.createMediaStreamSource(stream);
      // WebKit also supports this capture path without a separate worklet script.
      processor = context.createScriptProcessor(2048, 1, 1);
      await new Promise((done, fail) => {
        turn.finish = done;
        signal.addEventListener('abort', done, { once: true });
        stream.getAudioTracks()[0].onended = () => fail(new Error('The microphone was disconnected.'));
        timer = setTimeout(done, seconds * 1000);
        processor.onaudioprocess = (e) => {
          const chunk = e.inputBuffer.getChannelData(0).subarray(0, data.length - used);
          data.set(chunk, used);
          used += chunk.length;
          if (conversation) {
            let power = 0;
            for (const sample of chunk) power += sample * sample;
            if (power > chunk.length * 0.012 ** 2) lastSound = used;
            if (lastSound && used - lastSound >= rate * 1.5) done();
          }
          if (used === data.length) done();
        };
        input.connect(processor);
        processor.connect(context.destination); // silent output
      });
      signal.removeEventListener('abort', turn.finish);
      signal.throwIfAborted();
      if (conversation && !lastSound) throw new Error('I did not hear anything. Press to try again.');
      return { samples: data.subarray(0, used), rate };
    } finally {
      turn.finish = null;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      input?.disconnect();
      if (processor) { processor.onaudioprocess = null; processor.disconnect(); }
    }
  }

  // Only return the transcript to the conversation, so it holds no samples while waiting.
  async function hear(turn, seconds, conversation, lang) {
    const { samples, rate } = await listen(turn, seconds, conversation);
    turn.signal.throwIfAborted();
    turn.show('Writing it down…');
    const path = 'hear?lang=' + encodeURIComponent(lang);
    const r = await post(path, await wav(samples, rate), 'audio/wav', turn.signal);
    return r.json();
  }

  function cancel() {
    session?.cancel();
    hush();
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (session || playing)) { e.preventDefault(); e.stopPropagation(); cancel(); }
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cancel(); });
  window.addEventListener('pagehide', cancel);

  function control({ lang, send, onText, onState, seconds = 60, label }) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'voice-button';
    b.setAttribute('aria-live', 'polite');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    path.setAttribute('d', 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6');
    svg.append(path);
    const normal = label || (send ? 'Talk' : 'Dictate');
    const hint = send ? 'Talk with your assistant. Press again or say stop to end.' : 'Press to speak. Press again to write what you said.';
    function show(message = '', error = false) {
      b.textContent = message || normal;
      if (!message && !label && !send) b.replaceChildren(svg);
      b.setAttribute('aria-label', message || normal);
      b.title = message && !error ? 'Press to stop. Escape cancels.' : hint;
      b.classList.toggle('voice-listening', message === 'Listening…');
      b.classList.toggle('voice-error', error);
      b.setAttribute('aria-pressed', String(Boolean(message && !error)));
      if (message || b.isConnected) onState?.(message);
    }
    show();
    b.addEventListener('click', async () => {
      if (session?.button === b) {
        if (!send && session.finish) session.finish();
        else cancel();
        return;
      }
      cancel();
      const controller = new AbortController(), signal = controller.signal;
      const turn = session = { button: b, signal, show, cancel() { controller.abort(); session = null; show(); } };
      const check = setInterval(() => {
        if (!b.isConnected || b.closest('[hidden],dialog:not([open])')) cancel();
      }, 200);
      signal.addEventListener('abort', () => clearInterval(check), { once: true });
      let error = '';
      try {
        unlock();
        show('Getting ready…');
        const s = await status();
        signal.throwIfAborted();
        if (!s.enabled || s.job) throw new Error('Set up Voice in Settings first.');
        do {
          const { text } = await hear(turn, seconds, Boolean(send), lang || s.lang);
          signal.throwIfAborted();
          if (!text) throw new Error('I did not hear any words. Press to try again.');
          if (!send) { await onText?.(text); break; }
          if (/^(stopp?|slutt|sluta)[\s.!?,…]*$/i.test(text.trim())) break;
          show('Waiting for an answer…');
          const answer = await send(text);
          signal.throwIfAborted();
          show('Speaking…');
          await speak(answer, lang || s.lang);
        } while (!signal.aborted);
      } catch (e) { error = e.message || 'Voice is unavailable. Try again.'; }
      finally {
        clearInterval(check);
        if (session === turn) { session = null; show(error, Boolean(error)); }
      }
    });
    return b;
  }

  window.smiaVoice = { ready, mic: control, talk: control, speak, hush, cancel, unlock, status };
})();
