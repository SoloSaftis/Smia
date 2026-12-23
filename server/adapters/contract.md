# Outside engines: one small file each

Everything Smia knows about a program somebody else makes (its flags, its file kinds, how its answers look) is in one
file here, named after its id in `server/engines.mjs`. When that program changes, only its file changes. A new engine is
a new file; nothing else has to list it.

```js
export const part = { id: 'blender', name: 'Blender', opener: { opens(kind) {}, args(file) {} } };
```

- `id` is the file's name. `name` is what people see. Every other key is a job from the table in `index.mjs`, with exactly
  the fields that job has. Anything else is refused.
- A part only answers questions: which arguments, what does this reply mean. It never starts a program, reads or writes a
  file, asks the network or keeps state. Loading one costs nothing, so an engine that is not used stays idle.
- The caller decides the rest: which project file, where output goes, time and size limits, what the owner said yes to.
  Arguments are a list, never a line for a shell.
- A part that cannot be loaded switches off only what needs it, with a reason the owner can read. Smia still starts.
- Text from outside (file names, replies) is data. A reply that is not understood is an error, never a guess.

| Job | Who has it | What it is for |
| --- | --- | --- |
| `opener` | Blender, QymCAD | opens a project's model in its own window |
| `geometry` | Sculta | builds and exports models from a script |
| `game` | Godot | opens the editor, exports to the web |
| `runner` | llama.cpp | runs models here, and tells which graphics cards it sees |
| `host` | Flatpak | finds and starts programs that came another way |

`tests/adapters.test.mjs` holds every part to this.
