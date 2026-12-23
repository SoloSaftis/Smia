# Smia

A local-first workbench for you and your AI agents, version 0.1.5. One window holds your projects and
their task boards, a chat with your agents (Claude Code, Codex, or a small model on your own computer),
AI assistants that run jobs for you in their own containers, and the tools they use.

| Dark | Light |
| --- | --- |
| [![Smia in dark: the made-up Aurora Photos project with its task flow and two agents at work](smia/docs/smia-dark.png)](smia/docs/smia-dark.png) | [![The same in light](smia/docs/smia-light.png)](smia/docs/smia-light.png) |

*A made-up sample project. Select a screenshot to see it full size.*

- **Projects and boards.** Every project keeps its tasks in its own file on your computer. Agents claim
  tasks, log progress and attach evidence; you review the result.
- **A coordinator on your computer.** A small local model fills in thin tasks, suggests the order and who
  does what, and checks results. It has its own wiki and rules, apart from any project.
- **Context you control.** See what each AI gets for a project and roughly what it costs in tokens (counted
  exactly by a local model when one runs), change the budgets, switch parts off, compact long chats and reset
  a project's context, with undo for 30 days.
- **Assistants with jobs.** Give an assistant a job from a template, such as the meal planner that plans a
  week, looks up prices and pictures in supported Norwegian and Swedish shops, and writes the shopping list
  and recipes.
- **Private by default.** A job that has internet does not get your private things (mail, folders, notes,
  your conversation) unless you approve the exact words, and changes an assistant proposes wait for your yes,
  except in folders you lend it with write access.
- **Slate Editor and Branchlane** are built in, for code and for Git.
- **3D workbench.** Make parts with your AI and [Sculta](https://github.com/wrong-nebula/sculta): ask in the
  chat, change sizes with sliders or write the script, and see the part, a measured drawing and whether it is
  watertight. The AI only proposes a script; you choose whether to use and save it. Export STL, OBJ, GLB, 3MF
  or STEP, or open models in Blender or QymCAD. Sculta is a separate program you install yourself (GPL-3.0);
  Smia runs it without file access. Under Engines, Smia also finds Godot, Rust and other build tools.
- **Games.** Play a project's browser games live inside Smia (plain HTML5, Godot and Unity web builds), on
  desktop or phone size, and ask your AI to change them. Each game runs on its own local address with no way
  into Smia. Start from a small original game, open Godot projects in Godot and export them for the web.
- **Agent office.** On the Agents page, watch your AI agents at work in a little office: at their desks with what
  they said last, off to the arcade when they have been quiet too long, hand up when they wait for you, and confetti
  when they finish. Click one to open its task.
- **Bottom panel.** A terminal in the project's folder, what your AI is doing right now (write to it or stop it),
  the problems Smia ran into and the board's log, all in one panel (Ctrl+`). The terminal is only yours: an
  assistant never gets one.
- **Your own menu.** Put the left menu's pages in the order you like and hide the ones you do not use
  (Settings › General).

## Start

You need [Node.js](https://nodejs.org) 22 or newer. There is no `npm install`: Smia itself has no
dependencies. Optional parts need their own programs: Podman or Docker for assistants, and a model runtime
(llama.cpp, Ollama or LM Studio) for local AI.

```sh
git clone https://github.com/SoloSaftis/Smia.git
cd Smia
node server/server.mjs
```

Open `http://127.0.0.1:47615/app`. The desktop window is described in [smia/README.md](smia/README.md).

Tested on Linux (CachyOS). Windows and macOS are untested so far, and so is voice on them.

## Licence

Smia is source-available under the [Functional Source License, Version 1.1, ALv2 Future License](LICENSE.md)
(FSL-1.1-ALv2): you may use, change and share it for anything except a competing commercial product or service, and
each version becomes Apache-2.0 two years after it is published. Contributions need the agreement in
[CONTRIBUTING.md](CONTRIBUTING.md). See [NOTICE.md](NOTICE.md) for the parts first published under MIT.
