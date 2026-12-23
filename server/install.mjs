// "Get" on the Engines and Plugins pages: one click fetches, checks and installs a program.
//   1. the version is looked up at the maker, and downloaded from the maker's own place only
//   2. the file must have exactly the checksum the maker published; else it is thrown away
//   3. it is unpacked beside, never in place, and ClamAV looks through it (shut in a container)
//   4. only then it gets its place in ~/.local/opt/smia. No administrator rights are used.
// A few programs belong to the system itself (git, containers): there the system's own package
// program does it, checks its signatures, and the computer asks the owner for the password.
// What cannot be checked is not installed before the owner has said yes to exactly that.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { findJava, ghidraHere } from './ghidra.mjs';
import { hold } from './lock.mjs';
import { patience } from './patience.mjs';
import { changeSettings, programEnv, settings, smiaFolder, writeJson } from './settings.mjs';

const start = promisify(execFile), home = os.homedir(), ARM = process.arch === 'arm64', A = ARM ? 'arm64' : 'x64';
export const ROOT = () => process.env.TODO_PROGRAMS || path.join(home, '.local/opt/smia');
const BIN = () => process.env.TODO_LINKS || path.join(home, '.local/bin'), MENU = () => (process.env.TODO_LINKS ? path.join(process.env.TODO_LINKS, 'menu') : path.join(home, '.local/share/applications'));
const RECORD = () => path.join(smiaFolder(), 'installs.json');
const MAX = 15e9, plain = (v, n = 300) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, n);
export const records = () => { try { const r = JSON.parse(fs.readFileSync(RECORD(), 'utf8')); return r && typeof r === 'object' ? r : {}; } catch { return {}; } };

// ---- Fetching: https only, and only from the hosts a recipe names, also after a redirect
const GITHUB = ['api.github.com', 'github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'];
async function open(url, hosts, { fetcher = fetch, signal } = {}) {
  for (let at = url, n = 0; n < 6; n++) {
    const u = new URL(at); if (u.protocol !== 'https:' || !hosts.includes(u.hostname)) throw new Error(`The download points to ${plain(u.hostname, 80)}, which is not the maker's place`);
    const r = await fetcher(u.href, { redirect: 'manual', signal, headers: { 'user-agent': 'smia' } });
    if ([301, 302, 303, 307, 308].includes(r.status)) { at = new URL(r.headers.get('location'), u).href; continue; }
    if (r.status === 403 && u.hostname === 'api.github.com') throw new Error('GitHub answers no more questions for now. Try again in an hour'); if (!r.ok) throw new Error(`${u.hostname} answered ${r.status}`); return Object.assign(r, { at: u.href });
  }
  throw new Error('Too many redirects');
}
const read = async (url, hosts, o = {}) => { const r = await open(url, hosts, { ...o, signal: AbortSignal.any([AbortSignal.timeout(30000), ...(o.signal ? [o.signal] : [])]) }), t = await r.text(); if (t.length > 6e7) throw new Error('The maker sent too much'); return t; };
const json = async (...a) => JSON.parse(await read(...a));
/// The checksum of one file in the usual list "hash  name".
export function sumOf(text, name) { for (const l of String(text).split('\n')) { const m = l.trim().match(/^([a-f0-9]{64}|[a-f0-9]{128})\s+\*?(?:\.\/)?(.+)$/i); if (m && m[2].trim() === name) return m[1].toLowerCase(); } throw new Error('The maker published no checksum for this file'); }
/// The newest release on GitHub that has the file. GitHub works out the checksum itself.
async function github(repo, name, o, { tag = /./, pre = false } = {}) {
  const list = await json(`https://api.github.com/repos/${repo}/releases?per_page=30`, GITHUB, o);
  for (const r of list) { if (r.draft || (r.prerelease && !pre) || !tag.test(r.tag_name)) continue; const a = r.assets.find((x) => name.test(x.name)); if (!a) continue; return { version: plain(r.tag_name.replace(/^(rust-)?v(?=\d)/, ''), 40), url: a.browser_download_url, name: a.name, sum: String(a.digest ?? '').replace(/^sha256:/, ''), size: a.size, hosts: GITHUB }; }
  throw new Error('The maker has no download for this computer');
}
/// Which line of versions is the long-term one. Only a number is taken from here, never a download.
async function longTerm(product, o) { const l = (await json(`https://endoflife.date/api/${product}.json`, ['endoflife.date'], o)).filter((x) => x.lts && /^\d+(\.\d+)+$/.test(x.latest)); if (!l.length) throw new Error('Could not find out which version is the long-term one'); return l.sort((a, b) => b.latest.localeCompare(a.latest, 'en', { numeric: true }))[0]; }

const NEW = ['newest', 'Newest'], LTS = ['lts', 'Long-term (LTS)'], digits = (a, b) => b.localeCompare(a, 'en', { numeric: true });
// lines: which versions there are. find: what to download. program: what it starts with, inside the folder.
const HOW = {
  blender: { lines: [NEW, LTS], program: /^[^/]+\/blender$/, links: ['blender'], menu: { name: 'Blender', icon: /blender\.svg$/, kind: 'Graphics;3DGraphics;' }, async find(line, o) {
    if (ARM) throw new Error('Blender has no Linux version for this kind of computer'); const H = ['download.blender.org'], root = 'https://download.blender.org/release/';
    const short = line === 'lts' ? (await longTerm('blender', o)).latest.split('.').slice(0, 2).join('.') : [...(await read(root, H, o)).matchAll(/Blender(\d+\.\d+)\//g)].map((m) => m[1]).sort(digits)[0], dir = `${root}Blender${short}/`;
    const version = [...(await read(dir, H, o)).matchAll(/blender-(\d+\.\d+\.\d+)-linux-x64\.tar\.xz/g)].map((m) => m[1]).sort(digits)[0]; if (!version) throw new Error('The maker has no download for this computer'); const name = `blender-${version}-linux-x64.tar.xz`;
    return { version, name, url: dir + name, sum: sumOf(await read(`${dir}blender-${version}.sha256`, H, o), name), hosts: H }; } },
  godot: { lines: [NEW, LTS], program: /^Godot_v[^/]+(linux\.(x86_64|arm64)|x11\.64)$/, links: ['godot'], menu: { name: 'Godot', kind: 'Development;IDE;' }, async find(line, o) { const major = line === 'lts' ? (await longTerm('godot', o)).cycle.split('.')[0] : null; return github('godotengine/godot', major === '3' ? /_x11\.64\.zip$/ : ARM ? /stable_linux\.arm64\.zip$/ : /stable_linux\.x86_64\.zip$/, o, { tag: major ? new RegExp(`^${Number(major)}\\.`) : /^\d/ }); } },
  unity: { lines: [NEW], what: 'Unity Hub', after: 'Open Unity Hub, sign in and choose an editor there: long-term or newest. Then press Look again.', program: /\.AppImage$/, menu: { name: 'Unity Hub', kind: 'Development;' }, async find(line, o) { const H = ['public-cdn.cloud.unity3d.com'], root = 'https://public-cdn.cloud.unity3d.com/hub/prod/', y = await read(`${root}latest-linux.yml`, H, o), m = y.match(new RegExp(`url: *(\\S+${ARM ? 'arm64' : 'x86_64'}\\.AppImage)\\s+sha512: *(\\S+)\\s+size: *(\\d+)`)); if (!m) throw new Error('The maker has no download for this computer'); return { version: plain(y.match(/^version: *(\S+)/m)?.[1], 40), url: root + m[1], name: path.basename(m[1]), sum: Buffer.from(m[2], 'base64').toString('hex'), size: Number(m[3]), hosts: H }; } },
  claude: { lines: [NEW, ['lts', 'Stable']], program: /^claude$/, links: ['claude'], async find(line, o) { const H = ['downloads.claude.ai'], root = 'https://downloads.claude.ai/claude-code-releases/', version = (await read(root + (line === 'lts' ? 'stable' : 'latest'), H, o)).trim(); if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('The maker gave no version'); const p = (await json(`${root}${version}/manifest.json`, H, o)).platforms[`linux-${A}`]; return { version, url: `${root}${version}/linux-${A}/claude`, name: 'claude', sum: p.checksum, size: p.size, hosts: H }; } },
  codex: { lines: [NEW], program: /^codex-[^/]+-linux-musl$/, links: ['codex'], find: (line, o) => github('openai/codex', new RegExp(`^codex-${ARM ? 'aarch64' : 'x86_64'}-unknown-linux-musl\\.tar\\.gz$`), o, { tag: /^rust-v\d/ }) },
  opencode: { lines: [NEW], program: /^opencode$/, links: ['opencode'], find: (line, o) => github('anomalyco/opencode', new RegExp(`^opencode-linux-${A}\\.tar\\.gz$`), o, { tag: /^v\d/ }) },
  gemini: { lines: [NEW], program: /(^|\/)gemini\.js$/, links: ['gemini'], node: true, find: (line, o) => github('google-gemini/gemini-cli', /^gemini-cli-bundle\.zip$/, o, { tag: /^v\d/ }) },
  llama: { lines: [NEW], program: /(^|\/)llama-server$/, find: (line, o) => github('ggml-org/llama.cpp', new RegExp(`-bin-ubuntu-vulkan-${A}\\.tar\\.gz$`), o, { pre: true, tag: /^b\d+$/ }) },
  ollama: { lines: [NEW], program: /^bin\/ollama$/, links: ['ollama'], find: (line, o) => github('ollama/ollama', new RegExp(`^ollama-linux-${ARM ? 'arm64' : 'amd64'}\\.tar\\.zst$`), o, { tag: /^v\d/ }) },
  lmstudio: { lines: [NEW], program: /\.AppImage$/, menu: { name: 'LM Studio', kind: 'Development;' }, async find(line, o) { const H = ['lmstudio.ai', 'installers.lmstudio.ai'], t = (await read('https://lmstudio.ai/download', H, o)).replace(/\\"/g, '"'), sum = t.match(new RegExp(`linuxInstallerSha512ByArch":\\{.*?"${A}":\\{"appImageSha512":"([a-f0-9]{128})"`))?.[1]; if (!sum) throw new Error('The maker published no checksum for this file'); const r = await open(`https://lmstudio.ai/download/latest/linux/${A}`, H, o), url = r.at; try { await r.body?.cancel(); } catch { /* only the address was wanted */ } if (!new URL(url).pathname.endsWith('.AppImage')) throw new Error('The maker has no download for this computer'); return { version: path.basename(url).match(/\d+\.\d+\.\d+(-\d+)?/)?.[0] ?? 'newest', url, name: path.basename(new URL(url).pathname), sum, hosts: H }; } },
  node: { lines: [NEW, LTS], program: /^[^/]+\/bin\/node$/, links: ['node', 'npm', 'npx'], async find(line, o) { const H = ['nodejs.org'], l = (await json('https://nodejs.org/dist/index.json', H, o)).filter((x) => /^v\d+\.\d+\.\d+$/.test(x.version) && (line !== 'lts' || x.lts)), v = l.map((x) => x.version).sort(digits)[0], name = `node-${v}-linux-${A}.tar.xz`; return { version: v.slice(1), name, url: `https://nodejs.org/dist/${v}/${name}`, sum: sumOf(await read(`https://nodejs.org/dist/${v}/SHASUMS256.txt`, H, o), name), hosts: H }; } },
  rust: { lines: [NEW], setup: 'rustup', program: /^rustup-init$/, async find(line, o) { const H = ['static.rust-lang.org'], t = `https://static.rust-lang.org/rustup/dist/${ARM ? 'aarch64' : 'x86_64'}-unknown-linux-gnu/rustup-init`; return { version: 'stable', name: 'rustup-init', url: t, sum: sumOf(await read(`${t}.sha256`, H, o), 'rustup-init'), hosts: H }; } },
  java: { lines: [NEW, LTS], program: /^[^/]+\/bin\/java$/, links: ['java', 'javac', 'jar'], async find(line, o) { const H = ['api.adoptium.net', ...GITHUB], a = await json('https://api.adoptium.net/v3/info/available_releases', H, o), n = Number(line === 'lts' ? a.most_recent_lts : a.most_recent_feature_release), [x] = await json(`https://api.adoptium.net/v3/assets/latest/${n}/hotspot?os=linux&architecture=${ARM ? 'aarch64' : 'x64'}&image_type=jdk`, H, o), p = x?.binary?.package; if (!p) throw new Error('The maker has no download for this computer yet. Try the other version'); return { version: plain(x.release_name, 40).replace(/^jdk-/, ''), url: p.link, name: p.name, sum: p.checksum, size: p.size, hosts: H }; } },
  dotnet: { lines: [NEW, LTS], program: /^dotnet$/, links: ['dotnet'], async find(line, o) { const H = ['builds.dotnet.microsoft.com'], l = (await json('https://builds.dotnet.microsoft.com/dotnet/release-metadata/releases-index.json', H, o))['releases-index'].filter((x) => ['active', 'maintenance'].includes(x['support-phase']) && (line !== 'lts' || x['release-type'] === 'lts')).sort((a, b) => digits(a['channel-version'], b['channel-version']))[0], d = await json(l['releases.json'], H, o), version = d['latest-sdk'], sdk = d.releases.flatMap((r) => [r.sdk, ...(r.sdks ?? [])]).find((s) => s?.version === version), f = sdk?.files.find((x) => x.name === `dotnet-sdk-linux-${A}.tar.gz`); if (!f) throw new Error('The maker has no download for this computer'); return { version, url: f.url, name: f.name, sum: f.hash, hosts: H }; } },
  go: { lines: [NEW, ['lts', 'The one before']], program: /^go\/bin\/go$/, links: ['go', 'gofmt'], async find(line, o) { const H = ['go.dev', 'dl.google.com'], l = await json('https://go.dev/dl/?mode=json', H, o), v = l.filter((x) => x.stable !== false)[line === 'lts' ? 1 : 0], f = v?.files.find((x) => x.os === 'linux' && x.arch === (ARM ? 'arm64' : 'amd64') && x.kind === 'archive'); if (!f) throw new Error('The maker has no download for this computer'); return { version: v.version.slice(2), url: `https://go.dev/dl/${f.filename}`, name: f.filename, sum: f.sha256, size: f.size, hosts: H }; } },
  flutter: { lines: [NEW], program: /^flutter\/bin\/flutter$/, links: ['flutter', 'dart'], async find(line, o) { if (ARM) throw new Error('Flutter has no Linux version for this kind of computer'); const H = ['storage.googleapis.com'], root = 'https://storage.googleapis.com/flutter_infra_release/releases/', d = await json(`${root}releases_linux.json`, H, o), r = d.releases.find((x) => x.hash === d.current_release.stable && x.channel === 'stable'); return { version: r.version, url: root + r.archive, name: path.basename(r.archive), sum: r.sha256, hosts: H }; } },
  ffmpeg: { lines: [NEW, ['lts', 'The one before']], program: /^[^/]+\/bin\/ffmpeg$/, links: ['ffmpeg', 'ffprobe'], async find(line, o) { const r = await json('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/tags/latest', GITHUB, o), l = r.assets.map((a) => ({ a, v: a.name.match(new RegExp(`^ffmpeg-n(\\d+\\.\\d+)-latest-linux${ARM ? 'arm' : ''}64-gpl-\\d`))?.[1] })).filter((x) => x.v && x.a.name.endsWith('.tar.xz')).sort((x, y) => digits(x.v, y.v)), { a, v } = l[line === 'lts' ? 1 : 0] ?? {}; if (!a) throw new Error('The maker has no download for this computer'); return { version: v, url: a.browser_download_url, name: a.name, sum: String(a.digest ?? '').replace(/^sha256:/, ''), size: a.size, hosts: GITHUB }; } },
  // ---- Looking inside programs. java: the oldest Java it runs on; Smia fetches one when there is none.
  ghidra: { lines: [NEW], java: 25, program: /^ghidra_[^/]+\/ghidraRun$/, links: ['ghidra', 'analyzeHeadless'], menu: { name: 'Ghidra', icon: /support\/ghidra\.(png|ico)$/, kind: 'Development;' }, async find(line, o) { if (ARM) throw new Error('Ghidra has no ready version for this kind of computer'); return github('NationalSecurityAgency/ghidra', /^ghidra_[\d.]+_PUBLIC_\d+\.zip$/, o, { tag: /^Ghidra_/ }).then((f) => ({ ...f, version: f.version.replace(/^Ghidra_|_build$/g, '') })); } },
  jadx: { lines: [NEW], java: 11, program: /^bin\/jadx$/, links: ['jadx', 'jadx-gui'], find: (line, o) => github('skylot/jadx', /^jadx-[\d.]+\.zip$/, o, { tag: /^v\d/ }) },
  apktool: { lines: [NEW], java: 8, program: /^apktool_[\d.]+\.jar$/, links: ['apktool'], find: (line, o) => github('iBotPeaches/Apktool', /^apktool_[\d.]+\.jar$/, o, { tag: /^v\d/ }) },
  vineflower: { lines: [NEW], java: 17, program: /^vineflower-[\d.]+\.jar$/, links: ['vineflower'], find: (line, o) => github('Vineflower/vineflower', /^vineflower-[\d.]+\.jar$/, o, { tag: /^\d/ }) },
  rizin: { lines: [NEW], program: /^bin\/rizin$/, links: ['rizin', 'rz-bin', 'rz-asm', 'rz-diff', 'rz-find', 'rz-hash', 'rz-ax'], async find(line, o) { if (ARM) throw new Error('Rizin has no ready version for this kind of computer'); return github('rizinorg/rizin', /^rizin-v[\d.]+-static-x86_64\.tar\.xz$/, o, { tag: /^v\d/ }); } },
  ilspy: { lines: [NEW], program: /^tools\/any\/linux-x64\/ilspycmd$/, links: ['ilspycmd'], async find(line, o) { if (ARM) throw new Error('ILSpy has no ready version for this kind of computer'); const H = ['api.nuget.org'], root = 'https://api.nuget.org/v3-flatcontainer/ilspycmd.linux-x64/', version = (await json(`${root}index.json`, H, o)).versions.filter((v) => /^\d+(\.\d+)+$/.test(v)).sort(digits)[0], leaf = await json(`https://api.nuget.org/v3/registration5-semver1/ilspycmd.linux-x64/${version}.json`, H, o), c = await json(typeof leaf.catalogEntry === 'string' ? leaf.catalogEntry : leaf.catalogEntry['@id'], H, o); if (c.packageHashAlgorithm !== 'SHA512') throw new Error('The maker published no checksum for this file'); return { version, url: `${root}${version}/ilspycmd.linux-x64.${version}.nupkg`, name: 'ilspycmd.zip', sum: Buffer.from(c.packageHash, 'base64').toString('hex'), size: c.packageSize, hosts: H }; } },
  frida: { lines: [NEW], pypi: 'frida-tools', links: ['frida', 'frida-ps', 'frida-trace'] },
  unblob: { lines: [NEW], pypi: 'unblob', links: ['unblob'], after: 'Some kinds of files need more programs; "unblob --show-external-dependencies" names them.' },
  ...Object.fromEntries(['podman', 'docker', 'git', 'python', 'adb', 'browser', 'gdb', 'lldb', 'mitmproxy', 'binwalk', 'tshark', 'objdump', 'rtl433'].map((id) => [id, { lines: [['newest', 'Your system\'s version']], system: id }])),
};
const PACKAGES = { pacman: { python: 'python', adb: 'android-tools', browser: 'chromium', tshark: 'wireshark-cli', objdump: 'binutils', rtl433: 'rtl_433' }, 'apt-get': { python: 'python3', docker: 'docker.io', browser: 'chromium', objdump: 'binutils', rtl433: 'rtl-433' },
  dnf: { python: 'python3', docker: 'moby-engine', adb: 'android-tools', browser: 'chromium', tshark: 'wireshark-cli', objdump: 'binutils', rtl433: 'rtl-433' }, zypper: { python: 'python3', adb: 'android-tools', browser: 'chromium', tshark: 'wireshark', objdump: 'binutils', rtl433: 'rtl_433' } }, ADD = { pacman: ['-S', '--needed', '--noconfirm'], 'apt-get': ['install', '-y'], dnf: ['install', '-y'], zypper: ['--non-interactive', 'install'] };
const onPath = (name, env = programEnv()) => { for (const d of env.PATH.split(path.delimiter)) { if (!d) continue; const f = path.join(d, name); try { fs.accessSync(f, fs.constants.X_OK); if (fs.statSync(f).isFile()) return f; } catch { /* next */ } } return null; };
export const possible = (id) => process.platform === 'linux' && Object.hasOwn(HOW, id);

// ---- After the download
function walk(dir, fn, at = '') { for (const e of fs.readdirSync(path.join(dir, at), { withFileTypes: true })) { const rel = at ? `${at}/${e.name}` : e.name; fn(rel, e); if (e.isDirectory()) walk(dir, fn, rel); } }
/// Nothing unpacked may point out of its own folder or carry another user's rights.
export function tidy(dir) {
  const real = fs.realpathSync(dir);
  walk(dir, (rel, e) => { const f = path.join(dir, rel); if (e.isSymbolicLink()) { const to = path.resolve(path.dirname(f), fs.readlinkSync(f)); if (path.isAbsolute(fs.readlinkSync(f)) || !(`${to}/`).startsWith(`${path.resolve(dir)}/`)) throw new Error(`The download holds a link that points out of its folder (${plain(rel, 80)})`); let r; try { r = fs.realpathSync(f); } catch { return; } if (!(`${r}/`).startsWith(`${real}/`)) throw new Error(`The download holds a link that points out of its folder (${plain(rel, 80)})`); } else if (e.isFile()) { const s = fs.lstatSync(f); if (s.mode & 0o7000) fs.chmodSync(f, s.mode & 0o777); } else if (!e.isDirectory()) throw new Error('The download holds something that is not a file'); });
}
async function unpack(file, dir, signal) {
  const o = { signal, maxBuffer: 1e8, env: programEnv() };
  if (/\.(tar\.(xz|gz|zst)|tgz)$/.test(file)) { const names = (await start('tar', ['-tf', file], o)).stdout.split('\n'); if (names.some((n) => n.startsWith('/') || n.split('/').includes('..'))) throw new Error('The download wants to write outside its folder'); await start('tar', ['-xf', file, '-C', dir, '--no-same-owner'], o); }
  else if (/\.zip$/.test(file)) { const zip = onPath('bsdtar') ? ['bsdtar', ['-xf', file, '-C', dir]] : onPath('unzip') ? ['unzip', ['-q', file, '-d', dir]] : ['python3', ['-I', '-m', 'zipfile', '-e', file, dir]]; await start(...zip, o); }
  else fs.renameSync(file, path.join(dir, path.basename(file)));
}

// ---- The virus checker: the one of the system, else ClamAV's own container without internet
const CLAM = 'docker.io/clamav/clamav:stable', LIST = 'smia-virus-list', LIMITS = ['-r', '--no-summary', '--infected', '--alert-exceeds-max=yes', '--max-filesize=2000M', '--max-scansize=4000M', '--max-files=200000', '--max-recursion=30', '--max-scantime=600000'];
let engine = null; const works = async (p) => { try { await start(p, ['info'], { timeout: 15000, env: programEnv() }); return true; } catch { return false; } };
const onSystem = (env) => onPath('clamscan', env) && ['/var/lib/clamav', '/usr/share/clamav'].some((d) => { try { return fs.readdirSync(d).some((n) => /^daily\.c[lv]d$/.test(n) && Date.now() - fs.statSync(path.join(d, n)).mtimeMs < 14 * 864e5); } catch { return false; } });
let ready = null;
/// The checker and a virus list of today. Begun while the program still downloads; one at a time.
function checker(run = start) { return ready ??= (async () => {
  const env = programEnv(), o = { env, maxBuffer: 5e7, timeout: 1800000 }; if (onSystem(env)) return { program: 'clamscan' };
  engine ??= await works('podman') ? 'podman' : await works('docker') ? 'docker' : null; if (!engine) return { unknown: 'there is no virus checker on this computer, and no Podman or Docker to run one' };
  const mark = path.join(smiaFolder(), 'virus-list.json'); let at = 0; try { at = JSON.parse(fs.readFileSync(mark, 'utf8')).at; } catch { /* first time */ }
  try { if (!(Date.now() - at < 20 * 36e5)) { await run(engine, ['pull', '-q', CLAM], o); await run(engine, ['run', '--rm', '-v', `${LIST}:/var/lib/clamav`, '--entrypoint', 'freshclam', CLAM, '--stdout'], o); writeJson(mark, { at: Date.now() }); } } catch { if (!(Date.now() - at < 7 * 864e5)) return { unknown: 'the newest virus list could not be fetched' }; }
  return { program: engine, shut: true };
})().finally(() => { ready = null; }); }
/// Gives { ok: true }, { found: [names] } or { unknown: why }.
export async function virusCheck(dir, { signal, say = () => {}, run = start } = {}) {
  const o = { env: programEnv(), signal, maxBuffer: 5e7, timeout: 1800000 }; say('Getting the newest virus list. The first time takes a few minutes');
  const c = await Promise.race([checker(run), new Promise((_, no) => { const stop = () => no(new Error('stopped')); if (signal?.aborted) stop(); signal?.addEventListener('abort', stop, { once: true }); })]); if (c.unknown) return c;
  say('Looking for viruses'); const args = c.shut ? ['run', '--rm', '--network', 'none', '--cap-drop', 'all', '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', ...(c.program === 'docker' ? ['--user', `${process.getuid()}:${process.getgid()}`] : []), '-v', `${LIST}:/var/lib/clamav:ro`, '-v', `${dir}:/scan:ro`, '--entrypoint', 'clamscan', CLAM, ...LIMITS, '/scan'] : [...LIMITS, dir];
  let out = '', code = 0; try { out = (await run(c.program, args, o)).stdout; } catch (e) { if (signal?.aborted) throw e; out = String(e.stdout ?? ''); code = e.code; if (code !== 1) return { unknown: `the virus checker stopped: ${plain(String(e.stderr || e.message).trim().split('\n').at(-1), 160)}` }; }
  const hits = [...out.matchAll(/: (.+) FOUND$/gm)].map((m) => m[1]), real = hits.filter((h) => !/^Heuristics\.Limits\.Exceeded/.test(h)); if (real.length) return { found: [...new Set(real)].slice(0, 5) };
  return code === 1 && !hits.length ? { unknown: 'the virus checker gave no clear answer' } : { ok: true, ...(hits.length ? { part: true } : {}) };
}

// ---- One job after the other
const jobs = new Map(), line = []; let going = false;
const job = (id, name, work) => { const old = jobs.get(id); if (old && ['waiting', 'working', 'ask'].includes(old.state)) return; const stop = new AbortController(), j = { id, name, state: 'waiting', step: 'Waiting for its turn', part: null, note: '', stop, work }; jobs.set(id, j); line.push(j); next(); };
async function next() {
  if (going) return; const j = line.shift(); if (!j) return; going = true;
  if (!j.stop.signal.aborted) { j.state = 'working'; try { j.note = await j.work(j) ?? ''; j.state = 'done'; j.step = 'Ready'; } catch (e) { j.state = j.stop.signal.aborted ? 'stopped' : 'failed'; j.step = ''; j.note = j.stop.signal.aborted ? 'Stopped. Nothing was installed.' : plain(e.code === 'ENOSPC' ? 'The disk is full. Nothing was installed' : e.name === 'TimeoutError' || e.message === 'fetch failed' ? 'The maker\'s place did not answer. Are you online?' : String(e.stderr || '').trim().split('\n').at(-1) || e.message); } if (j.state !== 'done' && j.extra) j.note = j.note.replace('Nothing was installed.', `${plain(j.name, 60)} was not installed.`) + j.extra; j.part = null; delete j.answer; }
  going = false; next();
}
/// Waits for the owner's yes; a no ends the job.
const question = (j, text) => new Promise((yes, no) => { j.state = 'ask'; j.step = text; j.part = null; j.answer = (ok) => { delete j.answer; if (ok) { j.state = 'working'; yes(); } else { j.state = 'stopped'; j.step = ''; j.note = 'Stopped. Nothing was installed.'; j.stop.abort(); no(new Error('stopped')); } }; });
const checked = async (j, dir, look = virusCheck) => { const v = await look(dir, { signal: j.stop.signal, say: (t) => { j.step = t; j.part = null; } }); if (v.found) throw new Error(`The virus checker found ${plain(v.found.join(', '), 160)}. It was thrown away`); if (v.unknown) await question(j, `Not checked for viruses: ${v.unknown}. Its checksum is right. Install it anyway?`); return v.ok ? (v.part ? 'clean, very large files only in part' : 'clean') : 'not checked, you said yes'; };

export async function fetchTo(file, f, j, { fetcher, still } = {}) {
  const algo = { 64: 'sha256', 128: 'sha512' }[String(f.sum).length]; if (!algo || !/^[a-f0-9]+$/i.test(f.sum)) throw new Error('The maker published no checksum for this file');
  if (f.size > MAX) throw new Error('The download is too large'); const p = patience(j.stop.signal, still), r = await p.race(open(f.url, f.hosts, { fetcher, signal: p.signal })), size = Number(r.headers.get('content-length')) || f.size || 0, hash = createHash(algo); let got = 0;
  const disk = fs.statfsSync(path.dirname(file)); if (size * 5 > disk.bavail * disk.bsize) throw new Error(`Too little room: about ${Math.ceil(size * 5 / 1e9)} GB is needed`);
  const out = await fs.promises.open(file, 'wx', 0o600); try { for await (const c of p.body(r.body)) { got += c.length; if (got > MAX || (f.size && got > f.size)) throw new Error('The download is larger than the maker said'); hash.update(c); await out.writeFile(c); j.step = `Downloading ${plain(f.version, 40)}${size ? ` · ${size > 1e9 ? (size / 1e9).toFixed(1) + ' GB' : Math.ceil(size / 1e6) + ' MB'}` : ''}`; j.part = size ? got / size : null; } } finally { await out.close(); }
  j.step = 'Comparing the checksum'; j.part = null; if (hash.digest('hex') !== String(f.sum).toLowerCase()) throw new Error('The checksum is wrong: this is not the file the maker published. It was thrown away'); return algo;
}

function save(id, value) { const all = records(); if (value) all[id] = value; else delete all[id]; writeJson(RECORD(), all); }
const ours = (p) => typeof p === 'string' && path.resolve(p).startsWith(`${path.resolve(ROOT())}${path.sep}`);
const quote = (s) => `"${s.replace(/(["\\`$])/g, '\\$1')}"`;
/// Its names in ~/.local/bin, only where no other program has that name, and its line in the start menu.
function connect(id, how, dir, program, version) {
  const bin = BIN(), made = []; fs.mkdirSync(bin, { recursive: true });
  for (const n of how.links ?? []) { const to = n === how.links[0] ? program : path.join(path.dirname(program), n), at = path.join(bin, n); if (!fs.existsSync(to)) continue; const there = fs.lstatSync(at, { throwIfNoEntry: false }); if (there ? !(there.isSymbolicLink() && ours(fs.readlinkSync(at))) : onPath(n)) continue; fs.rmSync(at, { force: true }); fs.symlinkSync(to, at); made.push(at); }
  if (how.menu) { let icon = ''; if (how.menu.icon) walk(dir, (rel) => { if (!icon && how.menu.icon.test(rel)) icon = path.join(dir, rel); }); fs.mkdirSync(MENU(), { recursive: true }); const at = path.join(MENU(), `smia-${id}.desktop`); fs.writeFileSync(at, `[Desktop Entry]\nType=Application\nName=${how.menu.name}\nComment=Version ${plain(version, 40)}, installed by Smia\nExec=${quote(program).replace(/%/g, '%%')}${how.menu.icon ? ' %f' : ''}\n${icon ? `Icon=${icon}\n` : ''}Categories=${how.menu.kind}\n`); made.push(at); }
  return made;
}
const drop = (made, keep = []) => { for (const at of made ?? []) if (!keep.includes(at)) { const s = fs.lstatSync(at, { throwIfNoEntry: false }); if (s?.isSymbolicLink() ? ours(fs.readlinkSync(at)) : s && /\/smia-[a-z]+\.desktop$/.test(at)) fs.rmSync(at); } };

/// Two board servers can share one folder for programs: one installs a program at a time.
async function alone(id, work) {
  const free = hold(path.join(ROOT(), `.${id}.busy`)); if (!free) throw new Error('Another Smia is installing this right now');
  try { return await work(); } finally { free(); }
}
/// Keeps what stands at a place until the new one works: back() puts it there again, done() lets it go.
function aside(to) { const kept = `${to}.before`, had = fs.existsSync(to); fs.rmSync(kept, { recursive: true, force: true }); if (had) fs.renameSync(to, kept); return { back() { fs.rmSync(to, { recursive: true, force: true }); if (had) fs.renameSync(kept, to); }, done() { fs.rmSync(kept, { recursive: true, force: true }); } }; }
/// The version before stays: something may still be running from it. The one before that goes, and nothing Smia did not put there.
const older = (before, to) => (before && before.folder !== to ? before.folder : before?.had);
const clearOld = (before, to) => { const old = before?.had; if (ours(old) && old !== to && old !== before.folder && before.folder !== to) try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { console.error('an older version stays:', e.code ?? e.message); } };
/// What its names, its menu line and the choice in Settings point at now; gives what puts all of it back.
function footing(id, how, before) {
  const places = [...new Set([...(how.links ?? []).map((n) => path.join(BIN(), n)), ...(before?.links ?? []), ...(how.menu ? [path.join(MENU(), `smia-${id}.desktop`)] : [])])], chosen = settings().paths[id];
  const was = places.map((at) => { const s = fs.lstatSync(at, { throwIfNoEntry: false }); return [at, s?.isSymbolicLink() ? { link: fs.readlinkSync(at) } : s?.isFile() ? { text: fs.readFileSync(at) } : null, Boolean(s)]; });
  return () => {
    for (const [at, old, had] of was) try {
      const s = fs.lstatSync(at, { throwIfNoEntry: false }); if (s?.isSymbolicLink() ? fs.readlinkSync(at) === old?.link || !ours(fs.readlinkSync(at)) : s && !(how.menu && at.endsWith(`smia-${id}.desktop`))) continue; // the owner's own
      fs.rmSync(at, { force: true }); if (old?.link !== undefined) fs.symlinkSync(old.link, at); else if (had && old) fs.writeFileSync(at, old.text);
    } catch (e) { console.error('not put back:', at, e.code ?? e.message); }
    if (settings().paths[id] !== chosen) try { changeSettings({ paths: { [id]: chosen ?? '' } }); } catch (e) { console.error('not put back:', id, e.code ?? e.message); }
  };
}
const ownRust = () => [process.env.RUSTUP_HOME || path.join(home, '.rustup'), path.join(process.env.CARGO_HOME || path.join(home, '.cargo'), 'bin', 'rustup')].some((p) => fs.existsSync(p));
const getProgram = (j, id, which, options) => (HOW[id].system ? system(j, HOW[id].system) : alone(id, () => fetchProgram(j, id, which, options)));
async function fetchProgram(j, id, which, options) {
  const how = HOW[id], o = { ...options, signal: j.stop.signal };
  if (how.pypi) return pythonProgram(j, id, how, options);
  const java = () => findJava(how.java, id === 'ghidra' ? { compiler: true, own: settings().ghidraJava } : {});
  if (how.java && !java()) { if (id === 'ghidra' && settings().ghidraJava) throw new Error(`The Java chosen for Ghidra is too old or not the full kit. Choose version ${how.java} or newer, or leave it empty`); await how.find(which, o); await getProgram(j, 'java', 'lts', options); j.extra = ' Java was installed for it and stays; you can remove it under Building.'; } // from its own maker, checked the same way
  // Rust that was here before Smia is the owner's own: Smia never runs its installer over it, and so never removes it.
  if (how.setup === 'rustup' && records()[id]?.setup !== 'rustup' && ownRust()) throw new Error('Rust is already on this computer (rustup). Smia leaves it alone: update it with "rustup update" in a terminal.');
  j.step = 'Asking the maker for the version'; const f = await how.find(which, o), before = records()[id], version = plain(f.version, 40).replace(/[^A-Za-z0-9._+-]/g, '_') || 'x';
  if (before?.version === f.version && fs.existsSync(before.program)) { save(id, { ...before, line: which }); return `You already have ${f.version}, the ${how.lines.find((l) => l[0] === which)[1].toLowerCase()} one.`; }
  const base = path.join(ROOT(), id); fs.mkdirSync(base, { recursive: true }); for (const n of fs.readdirSync(base)) if (n.startsWith('.part-')) fs.rmSync(path.join(base, n), { recursive: true, force: true });
  const work = fs.mkdtempSync(path.join(base, '.part-')), dir = path.join(work, 'in'); fs.mkdirSync(dir); let kept = null, done = false, undo = null;
  try {
    if (!options.look) checker(); const file = path.join(work, path.basename(f.name)), algo = await fetchTo(file, f, j, options); j.step = 'Unpacking'; await unpack(file, dir, j.stop.signal); tidy(dir); fs.rmSync(file, { force: true });
    let rel = null; walk(dir, (r, e) => { if (!rel && !e.isDirectory() && how.program.test(r)) rel = r; }); if (!rel) throw new Error('The download does not hold the program');
    const virus = await checked(j, dir, options.look); j.step = 'Putting it in place'; fs.chmodSync(path.join(dir, rel), 0o755);
    if (how.setup === 'rustup') { j.step = 'Installing Rust'; await start(path.join(dir, rel), ['-y', '--no-modify-path', '--profile', 'default'], { env: programEnv(), signal: j.stop.signal, timeout: 1200000, maxBuffer: 5e7 }); const program = path.join(process.env.CARGO_HOME || path.join(home, '.cargo'), 'bin/cargo'); save(id, { version: 'stable', line: which, program, setup: 'rustup', algo, sum: f.sum, virus, at: new Date().toISOString() }); return `Ready. Checksum right, virus check: ${virus}.`; }
    if (how.node) { const s = path.join(dir, 'smia-start'); fs.writeFileSync(s, `#!/bin/sh\nexec ${quote(process.execPath)} "$(dirname "$(readlink -f "$0")")/${rel}" "$@"\n`, { mode: 0o755 }); rel = 'smia-start'; }
    // Java programs start through a small script that knows where Java is; it may be gone later, then the computer's own counts.
    if (how.java && id !== 'ghidra') { const jar = rel.endsWith('.jar'), own = path.dirname(rel), J = findJava(how.java)?.folder ?? ''; fs.mkdirSync(path.join(dir, 'smia')); for (const n of how.links) { if (!jar && !fs.existsSync(path.join(dir, own, n))) continue; if (!jar) fs.chmodSync(path.join(dir, own, n), 0o755); fs.writeFileSync(path.join(dir, 'smia', n), `#!/bin/sh\nhere="$(dirname "$(dirname "$(readlink -f "$0")")")"\nif [ -x ${quote(`${J}/bin/java`)} ]; then export JAVA_HOME=${quote(J)}; export PATH="$JAVA_HOME/bin:$PATH"; fi\nexec ${jar ? `java -jar "$here/${rel}"` : `"$here/${own}/${n}"`} "$@"\n`, { mode: 0o755 }); } rel = `smia/${how.links[0]}`; }
    const to = path.join(base, version); kept = aside(to); fs.renameSync(dir, to); let program = path.join(to, rel);
    if (id === 'ghidra') { walk(to, (f, e) => { if (e.isFile() && (/(^|\/)(ghidraRun|analyzeHeadless|launch\.sh)$/.test(f) || /\/os\/linux_[^/]+\/[^/.]+$/.test(f))) fs.chmodSync(path.join(to, f), 0o755); }); program = ghidraHere(to).window; }
    // Another copy has the name already: Smia and its agents use the chosen one, the rest of the computer keeps its own.
    undo = footing(id, how, before); const links = connect(id, how, to, program, f.version); drop(before?.links, links); const name = how.links?.[0], other = name && !links.some((l) => path.basename(l) === name && path.dirname(l) === BIN()); if (id !== 'ghidra' && (other || (settings().paths[id] && ours(settings().paths[id])))) changeSettings({ paths: { [id]: program } });
    save(id, { version: f.version, line: which, folder: to, had: older(before, to), program, links, from: new URL(f.url).hostname, algo, sum: f.sum, virus, at: new Date().toISOString() });
    done = true; clearOld(before, to); kept.done();
    return `Version ${f.version} is ready. Checksum right (${algo.toUpperCase()}), virus check: ${virus}.${how.after ? ` ${how.after}` : ''}`;
  } finally { fs.rmSync(work, { recursive: true, force: true }); if (!done) { kept?.back(); undo?.(); } try { fs.rmdirSync(base); } catch { /* another version is there */ } }
}
/// A Python program from PyPI, in a folder of its own. Only ready-made parts, each with the checksum PyPI
/// published for it; nothing of them runs before the virus check, and they are put together without internet.
async function pythonProgram(j, id, how, options) {
  const H = ['pypi.org'], o = { ...options, signal: j.stop.signal }, env = { ...programEnv(), PIP_CONFIG_FILE: os.devNull, PIP_DISABLE_PIP_VERSION_CHECK: '1' }, py = onPath('python3', env); if (!py) throw new Error('This needs Python. Get it first, under Building');
  j.step = 'Asking the maker for the version'; const version = plain((await json(`https://pypi.org/pypi/${how.pypi}/json`, H, o)).info.version, 40), before = records()[id]; if (!/^[\w.]+$/.test(version)) throw new Error('The maker gave no version'); if (before?.version === version && fs.existsSync(before.program)) return `You already have ${version}, the newest one.`;
  const base = path.join(ROOT(), id), run = (p, args) => start(p, args, { env, signal: j.stop.signal, timeout: 900000, maxBuffer: 5e7, cwd: base }); fs.mkdirSync(base, { recursive: true }); for (const n of fs.readdirSync(base)) if (n.startsWith('.part-')) fs.rmSync(path.join(base, n), { recursive: true, force: true });
  const work = fs.mkdtempSync(path.join(base, '.part-')), dir = path.join(work, 'in'), to = path.join(base, version); fs.mkdirSync(dir); let kept = null, done = false, undo = null;
  try {
    if (!options.look) checker(); j.step = 'Preparing Python'; try { await run(py, ['-I', '-m', 'venv', path.join(work, 'venv')]); } catch { throw new Error('Python on this computer lacks a part (venv). Install "python3-venv" with your system\'s own software program'); }
    j.step = `Downloading ${version}`; await run(path.join(work, 'venv/bin/python'), ['-I', '-m', 'pip', '--isolated', 'download', '-q', '--no-input', '--no-cache-dir', '--only-binary=:all:', '--index-url', 'https://pypi.org/simple', '-d', dir, `${how.pypi}==${version}`]);
    j.step = 'Comparing the checksums'; let sum = ''; const files = fs.readdirSync(dir); if (!files.length) throw new Error('The download does not hold the program');
    for (let i = 0; i < files.length; i += 8) await Promise.all(files.slice(i, i + 8).map(async (name) => { const m = name.match(/^([A-Za-z0-9_.]+)-([\w.!+]+)-.+\.whl$/); if (!m) throw new Error(`${plain(name, 80)} is not a ready-made part`); const want = (await json(`https://pypi.org/pypi/${m[1]}/${m[2]}/json`, H, o)).urls.find((u) => u.filename === name)?.digests?.sha256, is = createHash('sha256').update(fs.readFileSync(path.join(dir, name))).digest('hex'); if (!want || want !== is) throw new Error('The checksum is wrong: this is not the file the maker published. It was thrown away'); if (m[1].replace(/[_.]+/g, '-').toLowerCase() === how.pypi) sum = is; }));
    const virus = await checked(j, dir, options.look); j.step = 'Putting it in place'; kept = aside(to); await run(py, ['-I', '-m', 'venv', to]); await run(path.join(to, 'bin/python'), ['-I', '-m', 'pip', '--isolated', 'install', '-q', '--no-input', '--no-cache-dir', '--no-index', '--find-links', dir, `${how.pypi}==${version}`]);
    const program = path.join(to, 'bin', how.links[0]); if (!fs.existsSync(program)) throw new Error('The download does not hold the program'); undo = footing(id, how, before); const links = connect(id, how, to, program, version); drop(before?.links, links); const other = !links.some((l) => path.basename(l) === how.links[0]); if (other || (settings().paths[id] && ours(settings().paths[id]))) changeSettings({ paths: { [id]: program } });
    save(id, { version, line: 'newest', folder: to, had: older(before, to), program, links, from: 'pypi.org', algo: 'sha256', sum, virus, at: new Date().toISOString() }); done = true; clearOld(before, to); kept.done();
    return `Version ${version} is ready. Checksum right for all parts (${files.length}), virus check: ${virus}.${how.after ? ` ${how.after}` : ''}`;
  } finally { fs.rmSync(work, { recursive: true, force: true }); if (!done) { kept?.back(); undo?.(); } try { fs.rmdirSync(base); } catch { /* another version is there */ } }
}
async function system(j, id) {
  const env = programEnv(), tool = Object.keys(ADD).find((t) => onPath(t, env)); if (!tool) throw new Error('This system\'s package program is not known to Smia. Install it with your system\'s own software program');
  if (!onPath('pkexec', env)) throw new Error('This computer has no window to ask for the password. Install it with your system\'s own software program'); j.step = 'Your computer asks for your password'; const pack = PACKAGES[tool][id] ?? id;
  try { await start('pkexec', [onPath(tool, env), ...ADD[tool], pack], { env, signal: j.stop.signal, timeout: 1200000, maxBuffer: 5e7 }); } catch (e) { if (e.code === 126 || e.code === 127) throw new Error('No password was given. Nothing was installed'); throw e; }
  return 'Ready. Your system\'s package program fetched it and checked its signature.';
}
/// Puts away what Smia installed itself; anything else is never touched.
async function remove(id) {
  const r = records()[id]; if (!r) throw new Error('Smia did not install this, so it cannot remove it'); if (['waiting', 'working', 'ask'].includes(jobs.get(id)?.state)) throw new Error('It is being installed right now');
  if (r.setup === 'rustup') await start(path.join(path.dirname(r.program), 'rustup'), ['self', 'uninstall', '-y'], { env: programEnv(), timeout: 120000 });
  else { drop(r.links); const base = path.join(ROOT(), id); for (const f of [r.folder, r.had]) if (ours(f) && path.dirname(f) === base) fs.rmSync(f, { recursive: true, force: true }); if (id === 'ghidra') { const at = path.join(ROOT(), 'ghidra-start'); for (const n of ['ghidra', 'analyzeHeadless', 'ghidra.cmd', 'analyzeHeadless.cmd']) fs.rmSync(path.join(at, n), { force: true }); try { fs.rmdirSync(at); } catch { /* the owner keeps something there */ } } try { fs.rmdirSync(base); } catch { /* the owner keeps something there */ } if (settings().paths[id] && ours(settings().paths[id])) changeSettings({ paths: { [id]: '' } }); }
  save(id, null); jobs.delete(id);
}

// ---- For the page
export const state = () => ({ jobs: Object.fromEntries([...jobs].map(([id, { name, state: s, step, part, note }]) => [id, { name, state: s, step, part, note }])), here: Object.fromEntries(Object.entries(records()).map(([id, r]) => [id, { version: r.version, line: r.line, at: r.at, virus: r.virus, from: r.from }])), lines: process.platform === 'linux' ? Object.fromEntries(Object.entries(HOW).map(([id, h]) => [id, h.lines])) : {}, what: Object.fromEntries(Object.entries(HOW).filter(([, h]) => h.what).map(([id, h]) => [id, h.what])) });
export async function changeInstall({ action, id, line: which }, options = {}) {
  if (action === 'get') { if (!possible(id)) throw new Error('Smia cannot install this one by itself'); const l = HOW[id].lines, pick = which === undefined ? (l.find((x) => x[0] === settings().getLine) ?? l[0])[0] : l.find((x) => x[0] === which)?.[0]; if (!pick) throw new Error('There is no such version'); job(id, HOW[id].what ?? id, (j) => getProgram(j, id, pick, options)); }
  else if (action === 'stop') { const j = jobs.get(id); if (j?.answer) j.answer(false); else if (j && ['waiting', 'working'].includes(j.state)) { j.stop.abort(); if (j.state === 'waiting') { j.state = 'stopped'; j.note = 'Stopped. Nothing was installed.'; } } }
  else if (action === 'yes') jobs.get(id)?.answer?.(true);
  else if (action === 'clear') { if (!['waiting', 'working', 'ask'].includes(jobs.get(id)?.state)) jobs.delete(id); }
  else if (action === 'remove') await remove(id);
  else throw new Error('get, stop, yes, clear or remove'); return state();
}
export const stopInstalls = () => { for (const j of jobs.values()) j.stop.abort(); };
export const installing = (id) => ['waiting', 'working', 'ask'].includes(jobs.get(id)?.state);
/// A job of another kind in the same row, for plugins and tools.
export const alsoGet = (id, name, work) => job(id, name, (j) => work(j, { checked: (dir) => checked(j, dir), question: (t) => question(j, t), signal: j.stop.signal }));
export const recipes = HOW; // for the tests
