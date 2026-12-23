// How long Smia waits for a sender that says nothing more: a download may take hours, but it must keep moving.
export const STILL = 'The sender stopped sending, so the download was stopped. Try again';

/// `signal` ends with the caller's own, or after `ms` without a sign of life. race() gives up on a promise at that
/// moment, also when what made it does not listen; body() gives the pieces of an answer, each in time. end() when over.
export function patience(own, ms = 60000) {
  const late = new AbortController(), signal = own ? AbortSignal.any([own, late.signal]) : late.signal; let timer;
  const race = async (promise) => {
    let stop; clearTimeout(timer); timer = setTimeout(() => late.abort(new Error(STILL)), ms);
    try { signal.throwIfAborted(); return await Promise.race([promise, new Promise((_, no) => { stop = () => no(signal.reason); signal.addEventListener('abort', stop, { once: true }); })]); }
    finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
  };
  async function* body(pieces) {
    const it = pieces[Symbol.asyncIterator](); let whole = false;
    try { for (;;) { const { done, value } = await race(it.next()); if (done) { whole = true; return; } yield value; } }
    finally { if (!whole) Promise.resolve(it.return?.()).catch(() => {}); }
  }
  return { signal, race, body, end: () => clearTimeout(timer) };
}
