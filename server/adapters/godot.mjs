// Godot: its editor for a project's folder, and a web export with the project's own preset called Web.
export const part = {
  id: 'godot', name: 'Godot',
  game: { edit: (folder) => ['--editor', '--path', folder], export: (output) => ['--headless', '--export-release', 'Web', output] },
};
