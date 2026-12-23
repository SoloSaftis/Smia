// Flatpak: programs that live in their own box. Smia writes such a program as "flatpak run <app>".
const app = (program) => /^flatpak run (\S+)$/.exec(program)?.[1];
export const part = {
  id: 'flatpak', name: 'Flatpak',
  host: {
    list: () => ['flatpak', 'list', '--app', '--columns=application,version'],
    read: (text) => new Map(text.split('\n').filter(Boolean).map((l) => l.split('\t'))),
    owns: (program) => Boolean(app(program)),
    // It sees only its own files: for this start it gets the one folder it works in, and nothing more.
    launch: (program, folder) => ['flatpak', 'run', `--filesystem=${folder}`, app(program)],
  },
};
