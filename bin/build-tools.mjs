#!/usr/bin/env node
// Builds Branchlane and Slate (smia/tools, Rust) for Smia's page and puts them in smia/web, where
// they are kept, so using Smia needs no Rust. Needs cargo, the target wasm32-unknown-unknown and
// wasm-bindgen-cli of the version in Cargo.lock, now 0.2.130 (WASM_BINDGEN can name the program); it checks that first.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), TOOLS = path.join(ROOT, 'smia/tools'), WEB = path.join(ROOT, 'smia/web'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'smia-tools-'));
const home = os.homedir(), clean = [[TOOLS, 'smia'], [path.join(process.env.CARGO_HOME ?? path.join(home, '.cargo'), 'registry/src'), 'crates'], [home, '~']].map(([a, b]) => `--remap-path-prefix=${a}=${b}`).reverse(); // no folder names of this computer in the result; the last match wins
const run = (program, args, env = {}) => execFileSync(program, args, { cwd: TOOLS, stdio: 'inherit', env: { ...process.env, ...env } });
// The wasm-bindgen program must be the very version of the library in Cargo.lock, or the page it makes does not load.
const want = fs.readFileSync(path.join(TOOLS, 'Cargo.lock'), 'utf8').match(/name = "wasm-bindgen"\r?\nversion = "([^"]+)"/)?.[1], bindgen = process.env.WASM_BINDGEN ?? 'wasm-bindgen';
let have = ''; try { have = execFileSync(bindgen, ['--version'], { encoding: 'utf8' }).trim().split(/\s+/).pop(); } catch { have = ''; }
if (!want || have !== want) { console.error(`${have ? `${bindgen} is version ${have}` : `${bindgen} was not found`}, and these tools need ${want ?? 'the version in smia/tools/Cargo.lock'}.\nInstall it with: cargo install wasm-bindgen-cli --version ${want} --locked\n(or set WASM_BINDGEN to that program).`); fs.rmSync(out, { recursive: true, force: true }); process.exit(1); }
try {
  run('cargo', ['build', '--locked', '--profile', 'web', '--target', 'wasm32-unknown-unknown', '-p', 'branchlane', '-p', 'slate-editor'], { CARGO_ENCODED_RUSTFLAGS: clean.join('\x1f') });
  for (const [made, name] of [['branchlane', 'branchlane'], ['slate-editor', 'slate']]) {
    run(bindgen, ['--target', 'web', '--no-typescript', '--remove-producers-section', '--out-name', name, '--out-dir', out, path.join(TOOLS, 'target/wasm32-unknown-unknown/web', `${made}.wasm`)]);
    fs.copyFileSync(path.join(out, `${name}.js`), path.join(WEB, `${name}.js`)); fs.copyFileSync(path.join(out, `${name}_bg.wasm`), path.join(WEB, `${name}.wasm`)); console.log(name, fs.statSync(path.join(WEB, `${name}.wasm`)).size);
  }
} finally { fs.rmSync(out, { recursive: true, force: true }); }
