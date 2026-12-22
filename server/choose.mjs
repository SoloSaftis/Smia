// The computer's own window for choosing a folder: Dolphin's on KDE, Files' on GNOME, Finder's, the
// Explorer's. The server runs on the owner's computer, so this works from the app and from a browser.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { programEnv } from './settings.mjs';
const exec = promisify(execFile);

/// D-Bus, as little as this needs: values of the types y b u i s o g v, arrays and dictionaries, little-endian.
export function pack(parts) {
  let b = Buffer.alloc(0); const align = (n) => { b = Buffer.concat([b, Buffer.alloc((n - (b.length % n)) % n)]); }, u32 = (n) => { align(4); const x = Buffer.alloc(4); x.writeUInt32LE(n); b = Buffer.concat([b, x]); };
  const text = (s, sig) => { const t = Buffer.from(s); if (sig) b = Buffer.concat([b, Buffer.from([t.length]), t, Buffer.alloc(1)]); else { u32(t.length); b = Buffer.concat([b, t, Buffer.alloc(1)]); } };
  const put = (t, v) => { if (t === 'y') b = Buffer.concat([b, Buffer.from([v])]); else if (t === 'b' || t === 'u') u32(Number(v)); else if (t === 's' || t === 'o') text(v); else if (t === 'g') text(v, true); else if (t === 'v') { text(v[0], true); put(v[0], v[1]); } else if (t === 'a{sv}' || t === 'a(yv)') { u32(0); const at = b.length - 4; align(8); const from = b.length; for (const [k, x] of v) { align(8); put(t[2], k); put('v', x); } b.writeUInt32LE(b.length - from, at); } };
  for (const [t, v] of parts) put(t, v); return b;
}
export function unpack(b, sig, at = 0) {
  const align = (n) => { at += (n - (at % n)) % n; }, u32 = () => { align(4); const n = b.readUInt32LE(at); at += 4; return n; };
  const end = (s, i) => { if (s[i] === 'a') return end(s, i + 1); if (!'({'.includes(s[i])) return i + 1; let n = 0; for (; ; i++) { if ('({'.includes(s[i])) n++; if (')}'.includes(s[i]) && !--n) return i + 1; } };
  const types = (s) => { const out = []; for (let i = 0; i < s.length;) { const e = end(s, i); out.push(s.slice(i, e)); i = e; } return out; };
  const size = (t) => ({ y: 1, g: 1, v: 1, n: 2, q: 2, x: 8, t: 8, d: 8, '(': 8, '{': 8 })[t[0]] ?? 4;
  const take = (t) => { if (t === 'y') return b[at++]; if (t === 'b') return u32() !== 0; if ('ui'.includes(t)) return u32(); if (t === 's' || t === 'o') { const n = u32(), s = b.toString('utf8', at, at + n); at += n + 1; return s; } if (t === 'g') { const n = b[at++], s = b.toString('utf8', at, at + n); at += n + 1; return s; } if (t === 'v') return take(take('g'));
    if (t[0] === 'a') { const n = u32(), x = t.slice(1); align(size(x)); const to = at + n, out = []; while (at < to) out.push(take(x)); return x[0] === '{' ? Object.fromEntries(out) : out; } if ('({'.includes(t[0])) { align(8); return types(t.slice(1, -1)).map(take); } align(size(t)); at += size(t); return null; };
  return { values: types(sig).map(take), at };
}
const ADDRESS = () => /unix:path=([^,;]+)/.exec(process.env.DBUS_SESSION_BUS_ADDRESS ?? '')?.[1] ?? `/run/user/${process.getuid()}/bus`;
/// Asks the desktop through its portal. The chosen folder, null when the owner closed the window; an error when there is no portal.
function portal(title, late) {
  return new Promise((yes, no) => {
    const s = net.connect(ADDRESS()), token = `smia${Date.now()}`; let buf = Buffer.alloc(0), said = false, n = 0, request = '', me = ''; const end = (e, v) => { clearTimeout(t); s.destroy(); if (e) no(e); else yes(v); }, t = setTimeout(() => end(null, null), late); let first = setTimeout(() => end(new Error('No portal')), 15000);
    const call = (to, at, face, name, sig, parts) => { const body = pack(parts), head = pack([['y', 108], ['y', 1], ['y', 0], ['y', 1], ['u', body.length], ['u', ++n], ['a(yv)', [[1, ['o', at]], [2, ['s', face]], [3, ['s', name]], [6, ['s', to]], ...(sig ? [[8, ['g', sig]]] : [])]]]); s.write(Buffer.concat([head, Buffer.alloc((8 - (head.length % 8)) % 8), body])); return n; }, BUS = ['org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus'];
    s.on('error', (e) => end(e)).on('close', () => end(new Error('The desktop closed the connection'))).on('connect', () => s.write(`\0AUTH EXTERNAL ${Buffer.from(String(process.getuid())).toString('hex')}\r\n`));
    s.on('data', (d) => { try {
      buf = Buffer.concat([buf, d]); if (!said) { const i = buf.indexOf('\r\n'); if (i < 0) return; if (!buf.toString('latin1', 0, i).startsWith('OK')) return end(new Error('Not allowed')); buf = buf.subarray(i + 2); said = true; s.write('BEGIN\r\n'); call(...BUS, 'Hello', '', []); }
      while (buf.length >= 16) {
        if (buf[0] !== 108) return end(new Error('Not understood')); const body = buf.readUInt32LE(4), fields = buf.readUInt32LE(12), from = 16 + fields + ((8 - ((16 + fields) % 8)) % 8); if (buf.length < from + body) return; const kind = buf[1], h = Object.fromEntries(unpack(buf, 'a(yv)', 12).values[0]), v = h[8] && kind !== 3 ? unpack(buf.subarray(from, from + body), h[8]).values : []; buf = Buffer.from(buf.subarray(from + body));
        if (kind === 3) return end(new Error(h[4] || 'No portal'));
        if (kind === 2 && h[5] === 1) { me = v[0]; request = `/org/freedesktop/portal/desktop/request/${me.slice(1).replaceAll('.', '_')}/${token}`; call(...BUS, 'AddMatch', 's', [['s', "type='signal',interface='org.freedesktop.portal.Request'"]]); call('org.freedesktop.portal.Desktop', '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.FileChooser', 'OpenFile', 'ssa{sv}', [['s', ''], ['s', title], ['a{sv}', [['handle_token', ['s', token]], ['directory', ['b', true]]]]]); }
        if (kind === 2 && h[5] === 3) { clearTimeout(first); request = v[0]; }
        if (kind === 4 && h[3] === 'Response' && h[1] === request) return end(null, v[0] === 0 && v[1].uris?.[0]?.startsWith('file:') ? fileURLToPath(v[1].uris[0]) : null);
      } } catch (e) { end(e); } });
  });
}
let open = false;
export async function chooseFolder({ title } = {}, { late = 600000 } = {}) {
  if (open) throw new Error('The window for choosing is open already. Look behind the others'); title = typeof title === 'string' && title.length < 100 ? title : 'Choose a folder'; open = true;
  const ask = async (program, args) => { try { return (await exec(program, args, { env: programEnv(), timeout: late })).stdout.trim() || null; } catch (e) { if (e.code === 'ENOENT') return undefined; return null; } };
  try {
    let folder; if (process.platform === 'darwin') folder = await ask('osascript', ['-e', 'on run a', '-e', 'activate', '-e', 'POSIX path of (choose folder with prompt (item 1 of a))', '-e', 'end run', title]);
    else if (process.platform === 'win32') folder = await ask('powershell', ['-NoProfile', '-STA', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; $o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog($o) -eq 'OK'){$d.SelectedPath}"]);
    else { if (!process.env.WAYLAND_DISPLAY && !process.env.DISPLAY && !process.env.DBUS_SESSION_BUS_ADDRESS) throw new Error('There is no desktop here. Choose in the list instead'); try { folder = await portal(title, late); } catch { folder = await ask('kdialog', ['--title', title, '--getexistingdirectory']); if (folder === undefined) folder = await ask('zenity', ['--file-selection', '--directory', `--title=${title}`]); } }
    if (folder === undefined) throw new Error('This computer offers no window for choosing. Use the list instead'); return { folder: folder && fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : null };
  } finally { open = false; }
}
