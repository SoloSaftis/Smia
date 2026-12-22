# Smia

One window around your agents' work: ToDoBoard, a chat with your agents, what they know about you and each project, their tools, and every setting. The same page runs in the browser and in the desktop app.

- **In the browser:** start ToDoBoard's server and open `http://127.0.0.1:47615/app`.
- **On the desktop:** `cargo build --release` in `desktop/`, then start `desktop/target/release/smia`. It uses the server that runs already, or starts one and stops it when the window closes. `SMIA_BOARD` names another ToDoBoard folder, `SMIA_PORT` another port than the one in `projects.json`. Linux needs GTK 3 and WebKitGTK 4.1, Windows needs WebView2 (part of Windows 11).

**Start a project:** press **+ New** above the project list, or **Start a new project** on the server's first page. Give it a name, choose a new folder or one you have, say what you want to make, and Smia sets up the board with a first task and opens the chat to plan it.

The layout follows the workbench of [Craft Anything](https://github.com/storytold/craft-anything); no code, name or logo of it is used. The rail icons are drawn after [Lucide](https://lucide.dev) (ISC License).
