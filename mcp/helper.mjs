#!/usr/bin/env node
// The only tools of an AI helper. This hands each call to the board server, which runs it in the
// helper's container; the token is good for this one run.
import readline from 'node:readline';
const { TODO_HELPER_TOKEN: token = '', TODO_HELPER_PORT: port = '' } = process.env;
async function ask(body) {
  const r = await fetch(`http://127.0.0.1:${Number(port)}/api/helper-tool`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'x-todo': '1' }, body: JSON.stringify({ token, ...body }), signal: AbortSignal.timeout(125000) }), out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out.error || 'The board server does not answer'); return out;
}
const say = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
async function answer({ id, method, params }) {
  if (id === undefined) return;
  try {
    if (method === 'initialize') return say({ id, result: { protocolVersion: params?.protocolVersion ?? '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'helper', version: '1' } } });
    if (method === 'ping') return say({ id, result: {} });
    if (method === 'tools/list') return say({ id, result: await ask({ list: true }) });
    if (method === 'tools/call') { try { return say({ id, result: { content: [{ type: 'text', text: (await ask({ name: params?.name, args: params?.arguments })).text }] } }); } catch (e) { return say({ id, result: { isError: true, content: [{ type: 'text', text: e.message }] } }); } }
    say({ id, error: { code: -32601, message: 'Not offered' } });
  } catch (e) { say({ id, error: { code: -32000, message: e.message } }); }
}
readline.createInterface({ input: process.stdin }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (m && typeof m === 'object') answer(m); });
