// Sculta builds 3D models from short scripts. It always runs with --no-fs: a script can never read or write a file.
/// A small part to begin with: the sizes on top become sliders under Customize.
const STARTER = `# A wall bracket. The sizes below show as sliders under Customize.
units("mm")
width = 60   # 20..200
depth = 40   # 10..120
thick = 5    # 2..20
hole = 3     # 1..10
_base = box(width, depth, thick)
_wall = box(width, thick, depth, at=(0, depth/2 - thick/2, depth/2))
bracket = _base | add(_wall) | cut(cyl(hole, thick*3), at=(-width/4, -depth/6, 0)) | cut(cyl(hole, thick*3), at=(width/4, -depth/6, 0))
`;

/// The sizes on top of a script: `name = number`, with an optional "# low..high" after it.
function sizesOf(text) {
  const out = [];
  for (const [i, line] of String(text).split('\n').entries()) {
    const m = /^([A-Za-z][\w]*)\s*=\s*(-?\d+(?:\.\d+)?)\s*(?:#\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?))?\s*(?:#.*)?$/.exec(line);
    if (!m) continue;
    const value = Number(m[2]), low = m[3] !== undefined ? Number(m[3]) : value > 0 ? Math.min(value, value / 4) : value * 4, high = m[4] !== undefined ? Number(m[4]) : value > 0 ? value * 4 : Math.max(1, -value / 4);
    out.push({ name: m[1], value, low: Math.min(low, value), high: Math.max(high, value), line: i });
  }
  return out;
}
const unitOf = (text) => /^\s*units\(\s*"(m|cm|mm|um|in|ft)"\s*\)/m.exec(String(text))?.[1] || 'm';

const corner = (shown, key, pick) => [0, 1, 2].map((k) => pick(...shown.map((s) => s[key]?.[k] ?? 0)));

export const part = {
  id: 'sculta', name: 'Sculta',
  geometry: {
    formats: ['stl', 'obj', 'glb', '3mf', 'step'], starter: STARTER, sizes: sizesOf, units: unitOf,
    /// Its own short guide to its language.
    guide: () => ['spec'],
    /// Builds `script` in the folder it runs in; `files` are what it writes there.
    build: ({ script, scene }) => ({
      args: ['eval', '--no-fs', '--json', ...(scene ? ['--scene'] : []), '--out', 'model.stl,model.glb', '--draw', 'drawing.svg', '--render', 'views.png', '--view', 'quad', '--size', '900', script],
      files: { stl: 'model.stl', glb: 'model.glb', drawing: 'drawing.svg', views: 'views.png' },
    }),
    /// What it said about a build: { ok, … numbers } or { ok: false, error }.
    read: ({ code, stdout, stderr }, { scene } = {}) => {
      let j = null; try { j = JSON.parse(stdout); } catch { /* not JSON */ }
      if (!j?.ok) return { ok: false, error: String(j?.error || stderr || 'Sculta could not build this script').trim().slice(0, 2000), strict: code === 3 };
      const parts = j.parts || {}, all = Object.keys(parts), named = all.filter((n) => !n.startsWith('_')), last = /only the last part \('([^']+)'\)/.exec(stderr)?.[1] ?? named.at(-1);
      const shown = scene ? Object.values(parts) : [parts[last] ?? Object.values(parts).at(-1)].filter(Boolean), low = corner(shown, 'bbox_min', Math.min), high = corner(shown, 'bbox_max', Math.max);
      return {
        ok: true, part: scene ? '' : last || '', parts: named.length || all.length, size: high.map((h, k) => Math.round((h - low[k]) * 1000) / 1000),
        tris: shown.reduce((s, x) => s + (x.tris || 0), 0), watertight: shown.every((x) => x.watertight), volume: shown.reduce((s, x) => s + (x.volume || 0), 0), warnings: (j.warnings || []).map(String).slice(0, 20),
      };
    },
    export: ({ script, format, scene }) => ({ args: ['eval', '--no-fs', ...(scene ? ['--scene'] : []), '--out', `model.${format}`, script], file: `model.${format}` }),
  },
};
