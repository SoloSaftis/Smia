// The desktop's own colours and font, so Smia looks like the rest of the owner's desktop.
// KDE Plasma keeps them in kdeglobals: [Colors:Window], [Colors:View], [Colors:Selection], [General].
// Nothing is changed on the desktop; this only reads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const rgb = (text) => {
  const n = String(text ?? '').split(',').map((x) => Number(x.trim()));
  return n.length >= 3 && n.slice(0, 3).every((x) => Number.isInteger(x) && x >= 0 && x <= 255) ? n.slice(0, 3) : null;
};
const hex = (c) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const light = (c) => { const l = c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; };
/// WCAG contrast between two colours, 1 to 21.
export const contrast = (a, b) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const WHITE = [255, 255, 255], BLACK = [0, 0, 0];
/// White or black, whichever stands out more on this background.
const away = (bg) => contrast(WHITE, bg) >= contrast(BLACK, bg) ? WHITE : BLACK;
const least = (c, bgs) => Math.min(...bgs.map((bg) => contrast(c, bg)));
/// Moves a colour towards white or black until it reads on every one of the backgrounds it is used on.
function readable(c, bgs, need) {
  const to = away(bgs[0]);
  for (let t = 0; t <= 1.0001; t += 0.05) { const m = mix(c, to, Math.min(t, 1)); if (least(m, bgs) >= need) return m; }
  return to;
}
/// Moves a background towards the cards' colour until the text reads on it (text matters more than a shade).
function fit(bg, toward, fg, need) {
  for (let t = 0; t <= 1.0001; t += 0.05) { const m = mix(bg, toward, Math.min(t, 1)); if (contrast(fg, m) >= need) return m; }
  return toward;
}

const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);
/// The sections and keys of an ini file such as kdeglobals. Nested groups ("[Colors:Header][Inactive]") stay their own section.
export function ini(text) {
  const out = Object.create(null); let at = null;
  for (const line of String(text).split(/\r?\n/)) {
    const head = /^\s*\[(.+)\]\s*$/.exec(line);
    if (head) { at = UNSAFE.has(head[1]) ? null : (out[head[1]] ??= Object.create(null)); continue; }
    const kv = /^\s*([^=#;\s][^=]*?)\s*=\s*(.*)$/.exec(line);
    if (kv && at && !UNSAFE.has(kv[1])) at[kv[1]] = kv[2];
  }
  return out;
}

/// Smia's colour variables from a KDE colour scheme. Every text colour reads (4.5:1, body text 7:1) on every surface it is
/// used on: the window (--bg), the side panel and title bar (--side), cards (--card) and, for the accent, selected items (--on-bg).
/// Null when the scheme lacks the basics.
export function fromKde(text) {
  const k = ini(text), g = (section, key) => rgb(k[`Colors:${section}`]?.[key]);
  const win0 = g('Window', 'BackgroundNormal'), view0 = g('View', 'BackgroundNormal') ?? win0, fg0 = g('View', 'ForegroundNormal') ?? g('Window', 'ForegroundNormal');
  if (!win0 || !view0 || !fg0) return null;
  // On a mid-grey card no text reaches 7:1: move the card away from the text's side until the best text does.
  const ink = away(view0), view = contrast(ink, view0) >= 7.2 ? view0 : fit(view0, ink === WHITE ? BLACK : WHITE, ink, 7.2);
  const dark = away(view) === WHITE, fg = readable(fg0, [view], 7);
  // A window or header much lighter or darker than the cards would lose the text: bring it towards the cards until it reads.
  const bg = fit(win0, view, fg, 7), side = fit(g('Header', 'BackgroundNormal') ?? win0, view, fg, 7), surfaces = [view, bg, side];
  const muted = readable(g('View', 'ForegroundInactive') ?? mix(fg, view, 0.35), surfaces, 4.5);
  // The accent: the owner's accent colour, else the selection colour, else the focus colour.
  const accent0 = rgb(k.General?.AccentColor) ?? g('Selection', 'BackgroundNormal') ?? g('View', 'DecorationFocus') ?? [61, 174, 233];
  const accent = readable(accent0, surfaces, 4.5), onBg = fit(mix(view, accent0, dark ? 0.28 : 0.16), view, accent, 4.6);
  // Filled buttons and switches: white text on them (4.5:1) and, where the colours allow it, a shape that stands out from the card (3:1).
  const sel = g('Selection', 'BackgroundNormal') ?? accent0;
  let act = readable(sel, [WHITE], 4.5);
  if (contrast(act, view) < 3) search: for (let t = 0; t <= 1.0001; t += 0.02) for (const end of [BLACK, WHITE]) {
    const m = mix(sel, end, Math.min(t, 1));
    if (contrast(m, WHITE) >= 4.6 && contrast(m, view) >= 3.05) { act = m; break search; }
  }
  const font = String(k.General?.font ?? '').split(',')[0].trim();
  return {
    desktop: 'KDE', name: String(k.General?.ColorScheme ?? '').slice(0, 80), dark,
    font: /^[\p{L}\p{N} ._-]{1,60}$/u.test(font) ? font : '',
    colours: {
      '--bg': hex(bg), '--side': hex(side), '--card': hex(view), '--line': hex(mix(view, fg, dark ? 0.16 : 0.18)),
      '--fg': hex(fg), '--muted': hex(muted), '--on': hex(accent), '--on-bg': hex(onBg),
      '--act': hex(act),
      '--warn': hex(readable(g('View', 'ForegroundNeutral') ?? [246, 116, 0], surfaces, 4.5)),
      '--bad': hex(readable(g('View', 'ForegroundNegative') ?? [218, 68, 83], surfaces, 4.5)),
    },
  };
}

/// The desktop's look now, or { desktop: '' } when Smia cannot read one.
export function desktopLook({ env = process.env, read = (f) => fs.readFileSync(f, 'utf8') } = {}) {
  const config = env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(env.HOME || os.homedir(), '.config');
  try { return fromKde(read(path.join(config, 'kdeglobals'))) ?? { desktop: '' }; } catch { return { desktop: '' }; }
}
