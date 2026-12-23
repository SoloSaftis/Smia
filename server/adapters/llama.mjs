// llama.cpp: its server runs models on this computer. Builds are numbered: "llama.cpp-b1234".
const build = (name) => Number(name.match(/b(\d+)/)?.[1] ?? 0);
export const part = {
  id: 'llama', name: 'llama.cpp',
  runner: {
    folder: ['.local', 'opt'],
    /// From the names in that folder: the server programs, newest build first.
    newest: (names) => names.filter((n) => /^llama\.cpp/.test(n)).sort((a, b) => build(b) - build(a)).map((n) => [n, 'llama-server']),
    probe: () => ['--list-devices'],
    /// The graphics cards it says it can use. A list in another shape gives none, never a guess.
    devices: (text) => [...text.matchAll(/^ {2}(\w+): (.+?) \((\d+) MiB, (\d+) MiB free\)$/gm)].map((m) => ({ id: m[1], name: m[2].replace(/ \(RADV[^)]*\)/, ''), megabytes: Number(m[3]) })),
  },
};
