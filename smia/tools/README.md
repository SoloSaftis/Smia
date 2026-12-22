# Branchlane and Slate

Two Rust programs (egui) that are also pages in Smia: **Branchlane** for Git and GitHub, **Slate** for
editing files. The same source gives both forms.

- On their own: `cargo run --release -p branchlane` or `cargo run --release -p slate-editor`, here.
- In Smia: `node bin/build-tools.mjs` in the repository builds them as WebAssembly into `smia/web`
  (`slate.wasm`, `branchlane.wasm` and their `.js`), which are kept in the repository. It needs the
  target `wasm32-unknown-unknown` and `cargo install wasm-bindgen-cli --version 0.2.130 --locked` (the version of `wasm-bindgen` in
  `Cargo.lock`; the build checks it and says so when another one is installed).

`look` holds Smia's colours and fonts, `syntax` the colours of code. The languages are a table,
`smia/web/languages.json`: add one there, put a sample in `tests/syntax.json`, and run
`SYNTAX_WRITE=1 cargo test -p syntax` to write down what it gives; read it before you keep it. The
colour schemes and their licences are in `slate/THEMES.md`.

Inside Smia they have no files, network or programs of their own. `bridge` asks the board's server,
which allows one project's files (`server/editor.mjs`) and a fixed list of Git commands
(`server/git.mjs`). Run the tests with `cargo test` here.
