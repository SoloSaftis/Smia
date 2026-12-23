// Which programs agents can use on this computer: agent programs, model runners, containers, and what
// builds apps and games. Looking only runs "--version"; installing is in install.mjs.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { having } from './adapters/index.mjs';
import { findJava, ghidraHere, memoryFor } from './ghidra.mjs';
import { records, recipes } from './install.mjs';
import { programEnv, startOf, settings, smiaFolder, writeJson } from './settings.mjs';

const run = promisify(execFile), home = os.homedir();
const newest = (dir, test, inside = '') => { try { return fs.readdirSync(dir).filter((n) => test.test(n)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map((n) => path.join(dir, n, inside)); } catch { return []; } };
// id, name, group, what for, where to get it, names to try, arguments, places besides PATH
const ENGINES = [
  ['claude', 'Claude Code', 'agents', 'Agents and chat', 'https://claude.com/claude-code', ['claude']],
  ['codex', 'Codex', 'agents', 'Agents, chat and background workers', 'https://developers.openai.com/codex/cli', ['codex']],
  ['opencode', 'OpenCode', 'agents', 'Agents', 'https://opencode.ai', ['opencode']],
  ['gemini', 'Gemini CLI', 'agents', 'Agents', 'https://geminicli.com', ['gemini']],
  ['llama', 'llama.cpp', 'models', 'Runs the coordinator\'s model', 'https://github.com/ggml-org/llama.cpp/releases', ['llama-server'], ['--version'], () => newest(path.join(home, '.local/opt'), /^llama\.cpp/, 'llama-server')],
  ['ollama', 'Ollama', 'models', 'Runs AI models', 'https://ollama.com', ['ollama']],
  ['lmstudio', 'LM Studio', 'models', 'Runs AI models', 'https://lmstudio.ai', ['lms'], ['version'], () => [path.join(home, '.lmstudio/bin/lms')], 'ai.lmstudio.lm-studio'],
  ['podman', 'Podman', 'containers', 'Runs the agents\' tools shut in', 'https://podman.io', ['podman']],
  ['docker', 'Docker', 'containers', 'Runs the agents\' tools shut in', 'https://www.docker.com', ['docker']],
  ['godot', 'Godot', 'games', 'Games and 3D', 'https://godotengine.org/download', ['godot', 'godot4'], ['--version'], () => newest(path.join(home, '.var/app/ai.storyteller.craft-anything/config/craft-anything/engines/godot'), /^Godot_v.*(x86_64|arm64)$/), 'org.godotengine.Godot'],
  ['unity', 'Unity', 'games', 'Games and 3D', 'https://unity.com/download', ['unity-editor'], ['-version'], () => newest(path.join(home, 'Unity/Hub/Editor'), /^\d/, 'Editor/Unity')],
  ['unreal', 'Unreal Engine', 'games', 'Games and 3D', 'https://www.unrealengine.com/linux', ['UnrealEditor'], null, () => ['UnrealEngine', 'Unreal'].map((d) => path.join(home, d, 'Engine/Binaries/Linux/UnrealEditor'))],
  ['blender', 'Blender', 'games', '3D models and films', 'https://www.blender.org/download', ['blender'], ['--version'], () => [], 'org.blender.Blender'],
  // Has no window: AI agents build 3D models with it from short scripts and convert between formats. Found by its file, never started to look.
  ['sculta', 'Sculta', 'games', '3D models from short scripts, made for AI agents; converts 20 formats', 'https://github.com/wrong-nebula/sculta/releases', [], null, () => [...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, process.platform === 'win32' ? 'sculta.exe' : 'sculta')), path.join(home, '.local/bin/sculta')]],
  // A window program (AppImage on Linux): starting it would open its window, so it is found by its file.
  ['qymcad', 'QymCAD', 'games', 'CAD for machine parts and assemblies, with STEP and STL', 'https://github.com/QymIs-Tech/QymCAD/releases', [], null, () => [...(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, process.platform === 'win32' ? 'qymcad.exe' : 'qymcad')), ...['Applications', '.local/opt', '.local/bin'].flatMap((d) => newest(path.join(home, d), /^qymcad.*\.AppImage$/i))]],
  ['git', 'Git', 'building', 'Keeps versions of your work', 'https://git-scm.com', ['git']],
  ['node', 'Node.js', 'building', 'JavaScript; Smia needs it', 'https://nodejs.org', ['node']],
  ['python', 'Python', 'building', 'Python programs', 'https://www.python.org', ['python3', 'python']],
  ['rust', 'Rust', 'building', 'Fast desktop programs', 'https://rustup.rs', ['cargo']],
  ['java', 'Java', 'building', 'Java programs', 'https://adoptium.net', ['java']],
  ['dotnet', '.NET', 'building', 'C# programs', 'https://dotnet.microsoft.com', ['dotnet']],
  ['go', 'Go', 'building', 'Go programs', 'https://go.dev', ['go'], ['version']],
  ['flutter', 'Flutter', 'building', 'Phone apps', 'https://flutter.dev', ['flutter']],
  ['ffmpeg', 'FFmpeg', 'building', 'Video and sound', 'https://ffmpeg.org', ['ffmpeg'], ['-version']],
  ['ghidra', 'Ghidra', 'inside', 'Turns finished programs back into readable code', 'https://github.com/NationalSecurityAgency/ghidra/releases', []],
  ['rizin', 'Rizin', 'inside', 'Looks through programs from the command line', 'https://rizin.re', ['rizin'], ['-v']],
  ['objdump', 'objdump', 'inside', 'Shows the machine code in a program', 'https://www.gnu.org/software/binutils/', ['objdump', 'llvm-objdump']],
  ['gdb', 'GDB', 'inside', 'Follows a running program step by step', 'https://www.sourceware.org/gdb/', ['gdb']],
  ['lldb', 'LLDB', 'inside', 'Follows a running program step by step', 'https://lldb.llvm.org', ['lldb']],
  ['frida', 'Frida', 'inside', 'Watches what a running program does', 'https://frida.re', ['frida']],
  ['ilspy', 'ILSpy command line', 'inside', 'Turns .NET programs back into C#', 'https://github.com/icsharpcode/ILSpy', ['ilspycmd']],
  ['vineflower', 'Vineflower', 'inside', 'Turns Java programs back into Java code', 'https://vineflower.org', ['vineflower'], ['--version']],
  ['jadx', 'JADX', 'inside', 'Turns Android apps back into Java code', 'https://github.com/skylot/jadx', ['jadx']],
  ['apktool', 'Apktool', 'inside', 'Takes Android apps apart and puts them together', 'https://apktool.org', ['apktool']],
  ['adb', 'Android platform tools (adb)', 'inside', 'Talks to an Android phone over a cable', 'https://developer.android.com/tools/releases/platform-tools', ['adb'], ['version'], () => [path.join(home, 'Android/Sdk/platform-tools/adb')]],
  ['binwalk', 'Binwalk', 'inside', 'Finds files hidden in other files', 'https://github.com/ReFirmLabs/binwalk', ['binwalk']],
  ['unblob', 'Unblob', 'inside', 'Unpacks firmware and unknown files', 'https://unblob.org', ['unblob']],
  ['mitmproxy', 'mitmproxy', 'inside', 'Shows what an app sends over the web', 'https://mitmproxy.org', ['mitmdump']],
  ['tshark', 'Wireshark (tshark)', 'inside', 'Records and reads network traffic', 'https://www.wireshark.org', ['tshark']],
  ['rtl433', 'rtl_433', 'inside', 'Reads radio sensors, with a small radio receiver', 'https://github.com/merbanan/rtl_433', ['rtl_433'], ['-V']],
  ['browser', 'Chromium-based browser', 'inside', 'Opens and tests web pages for agents', 'https://www.chromium.org/getting-involved/download-chromium/', ['chromium', 'chromium-browser', 'google-chrome-stable', 'google-chrome', 'brave', 'brave-browser', 'microsoft-edge-stable', 'vivaldi-stable'], ['--version'], () => (process.platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] : []), ['org.chromium.Chromium', 'com.google.Chrome', 'com.brave.Browser', 'com.microsoft.Edge', 'com.vivaldi.Vivaldi']],
].map(([id, name, group, use, link, names, args = ['--version'], places = () => [], flatpak]) => ({ id, name, group, use, link, names, args, places, flatpak }));
const FILE = () => path.join(smiaFolder(), 'engines.json');

let looking = null, looked = 0;
/// One look at a time, good for half a minute; `fresh` looks again.
export function engines(fresh = false) {
  if (looking && !fresh && Date.now() - looked < 30000) return looking;
  looked = Date.now(); const mine = look(); mine.catch(() => { looking = null; }); return looking = mine;
}
/// One engine, without looking for all the others: from the last look when that is recent, else only this one.
export async function engine(id) {
  if (looking && Date.now() - looked < 30000) return (await looking).find((e) => e.id === id) ?? null;
  const e = ENGINES.find((x) => x.id === id); return e ? lookFor(e, { env: programEnv(), own: settings().paths, flat: boxed() }) : null;
}
/// How to start a found program that works in `folder`: [program, ...first arguments].
export function startIn(program, folder) { const h = having('host').find((p) => p.host.owns(program)); return h ? h.host.launch(program, folder) : startOf(program); }
/// The programs that came another way (Flatpak), asked at most once a look and only when one is needed: id → version.
function boxed() {
  let asked = null;
  return () => asked ??= Promise.all(having('host').map(async ({ host }) => { try { const [program, ...args] = host.list(); return [...host.read((await run(program, args, { timeout: 10000 })).stdout)]; } catch { return []; /* not here */ } })).then((all) => new Map(all.flat()));
}
async function look() {
  const o = { env: programEnv(), own: settings().paths, flat: boxed() }, list = await Promise.all(ENGINES.map((e) => lookFor(e, o)));
  try { writeJson(FILE(), list.filter((e) => e.ready).map(({ id, name, group, version, program }) => ({ id, name, group, version, program }))); } catch { /* only a hint for agents */ }
  return list;
}
async function lookFor(e, { env, own, flat }) {
  const base = { id: e.id, name: e.name, group: e.group, use: e.use, link: e.link, path: own[e.id] ?? '' }, mine = records()[e.id];
  if (e.id === 'ghidra') { // known from its files; starting it takes long
    let g = null; try { g = ghidraHere(); } catch { /* cannot be read */ } const extra = { ghidra: g ? { folder: g.folder, memory: g.memory, java: g.java, min: g.min, window: g.window, old: g.old } : { folder: '', memory: memoryFor(), java: null, min: 25 } };
    return g ? { ...base, ...extra, ready: Boolean(g.java), version: g.version, program: g.program } : { ...base, ...extra, ready: false, version: '', program: '' };
  }
  // What Smia installed is known without starting it.
  if (mine && fs.existsSync(mine.program) && (!own[e.id] || own[e.id] === mine.program) && !['unity', 'rust'].includes(e.id)) return { ...base, path: '', ready: !recipes[e.id]?.java || Boolean(findJava(recipes[e.id].java)), version: mine.version, program: mine.program };
  for (const program of own[e.id] ? [own[e.id]] : [...e.names, ...e.places()]) {
    // These two servers are contacted over HTTP only. Starting their CLI
    // just to populate Settings can wake a local service.
    if (e.id === 'ollama' || e.id === 'lmstudio') {
      const paths = path.isAbsolute(program) ? [program] : env.PATH.split(path.delimiter).filter(Boolean)
        .map(dir => path.join(dir, program + (process.platform === 'win32' ? '.exe' : '')));
      const found = paths.find(file => { try { return fs.statSync(file).isFile(); } catch { return false; } });
      if (found) return { ...base, ready: true, version: '', program: found };
      continue;
    }
    if (!e.args) { if (fs.existsSync(program)) return { ...base, ready: true, version: '', program }; continue; } // starting it would open its window
    try {
      const { stdout, stderr } = await run(startOf(program)[0], [...startOf(program).slice(1), ...(e.id === 'docker' ? ['--context', 'default'] : []), ...e.args], { env, timeout: 10000, cwd: home, windowsHide: true });
      return { ...base, ready: true, version: (e.id === 'llama' && program.match(/b\d{4,}/)?.[0]) || (`${stdout}\n${stderr}`.match(/\d+\.\d+(?:\.\d+)*/)?.[0] ?? `${stdout}\n${stderr}`.match(/\bb?\d{4,}\b/)?.[0] ?? ''), program };
    } catch { /* the next one */ }
  }
  if (e.flatpak && !own[e.id]) { const have = await flat(), app = [e.flatpak].flat().find((f) => have.has(f)); if (app) return { ...base, ready: true, version: String(have.get(app)).split('-')[0], program: `flatpak run ${app}` }; }
  return { ...base, ready: false, version: '', program: '' };
}
/// One line for agents, from the last look: what there is to build with, and where when it is not on PATH.
export function engineLine() {
  if (!settings().engineHints) return '';
  try {
    const all = JSON.parse(fs.readFileSync(FILE(), 'utf8')), say = (...groups) => all.filter((e) => groups.includes(e.group)).map((e) => `${e.name}${e.version ? ` ${e.version}` : ''}${/[\\/ ]/.test(e.program) ? ` (${e.program})` : ''}`).join(', '), build = say('games', 'building'), look = say('inside');
    return [build && `Programs on this computer: ${build}.`, look && `To look inside programs, files and traffic: ${look}.`].filter(Boolean).join(' ');
  } catch { return ''; }
}
