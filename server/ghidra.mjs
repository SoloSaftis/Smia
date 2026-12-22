// Ghidra on this computer: where it is, which Java it runs on and how much memory it may use. Smia starts
// it through two small scripts, "ghidra" (its window) and "analyzeHeadless" (for agents), which hold the
// owner's choices; Ghidra's own files are never changed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, records } from './install.mjs';
import { programEnv, settings } from './settings.mjs';

const home = os.homedir(), digits = (a, b) => b.localeCompare(a, 'en', { numeric: true });
const inside = (dir, test) => { try { return fs.readdirSync(dir).filter((n) => test.test(n)).sort(digits).map((n) => path.join(dir, n)); } catch { return []; } };
const prop = (text, name) => text.match(new RegExp(`^${name.replaceAll('.', '\\.')}=(.*)$`, 'm'))?.[1].trim();
const CRAFT = path.join(home, '.var/app/ai.storyteller.craft-anything/config/craft-anything/engines');
export const totalMemory = () => Math.max(1, Math.floor(os.totalmem() / 2 ** 30));
/// Half of the computer's memory, at most 31 GB: with more, Java needs longer addresses and gains little.
export const memoryFor = () => settings().ghidraMemory || Math.max(1, Math.min(31, Math.floor(totalMemory() / 2)));

/// The Java at a place: { folder, version }, read from its own files without starting it. `compiler`: the full kit.
export function javaAt(place, compiler = false) {
  if (!place) return null; let at; try { at = fs.realpathSync(place); } catch { return null; }
  if (path.basename(at) === 'bin') at = path.dirname(at);
  if (/^java(\.exe)?$/.test(path.basename(at)) && fs.statSync(at).isFile()) at = path.dirname(path.dirname(at));
  const has = (n) => ['', '.exe'].some((e) => { const f = path.join(at, 'bin', n + e); try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } }); if (!has('java') || (compiler && !has('javac'))) return null;
  let text = ''; try { text = fs.readFileSync(path.join(at, 'release'), 'utf8'); } catch { return null; }
  if (/OS_ARCH="(i[3-6]86|x86|arm)"/.test(text)) return null; // these programs need 64 bits
  const version = Number(text.match(/JAVA_VERSION="(?:1\.)?(\d+)/)?.[1]); return version ? { folder: at, version } : null;
}
/// A Java that is new enough: the owner's choice for Ghidra, else Smia's own, the computer's, or Craft Anything's.
export function findJava(min, { compiler = false, own = '' } = {}) {
  const l = own ? [own] : [settings().paths.java, records().java?.program, process.env.JAVA_HOME, ...programEnv().PATH.split(path.delimiter).filter(Boolean).map((d) => path.join(d, process.platform === 'win32' ? 'java.exe' : 'java')), ...inside('/usr/lib/jvm', /./), ...inside('/Library/Java/JavaVirtualMachines', /./).map((d) => path.join(d, 'Contents/Home')), ...inside(path.join(CRAFT, 'jdk'), /^jdk/)];
  for (const p of l) { const j = javaAt(p, compiler); if (j && j.version >= min) return j; } return null;
}
export const isGhidra = (dir) => fs.existsSync(path.join(dir, 'Ghidra/application.properties')) && fs.existsSync(path.join(dir, 'support/analyzeHeadless'));
const q = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
/// Where it is and what it needs, or null. Writes the two start scripts when something changed.
export function ghidraHere(only) {
  const own = settings().ghidraFolder, mine = records().ghidra?.folder, places = only ? [only] : own ? [own] : [...(mine ? inside(mine, /^ghidra_/) : []), ...inside(path.join(CRAFT, 'ghidra'), /^ghidra_/), '/opt/ghidra', '/usr/share/ghidra', ...inside('/opt', /^ghidra_/), ...inside(home, /^ghidra_/)];
  const folder = places.find(isGhidra); if (!folder) return null;
  const text = fs.readFileSync(path.join(folder, 'Ghidra/application.properties'), 'utf8'), version = prop(text, 'application.version') ?? '', min = Number(prop(text, 'application.java.min')) || 21, java = findJava(min, { compiler: true, own: settings().ghidraJava }), memory = memoryFor(), at = path.join(ROOT(), 'ghidra-start');
  let old = false; try { old = !fs.readFileSync(path.join(folder, 'support/analyzeHeadless'), 'utf8').includes('GHIDRA_MAXMEM'); } catch { /* shown as it is */ }
  const win = process.platform === 'win32', end = win ? '.cmd' : ''; const out = { old, version, folder, min, java, memory, program: path.join(at, `analyzeHeadless${end}`), window: path.join(at, `ghidra${end}`) }, names = ['GHIDRA_MAXMEM', 'GHIDRA_GUI_MAXMEM', 'GHIDRA_HEADLESS_MAXMEM'];
  const pct = (t) => t.replaceAll('%', '%%'), script = (file) => win ? `@echo off\r\nrem Written by Smia from Settings, Engines, Ghidra. Changes made here are lost.\r\n${java ? `set "JAVA_HOME=${pct(java.folder)}"\r\nset "PATH=${pct(java.folder)}\\bin;%PATH%"\r\n` : ''}${names.map((n) => `set "${n}=${memory}G"\r\n`).join('')}call "${pct(path.join(folder, `${file}.bat`))}" %*\r\n` : `#!/bin/sh\n# Written by Smia from Settings, Engines, Ghidra. Changes made here are lost.\n${java ? `export JAVA_HOME=${q(java.folder)}\nexport PATH="$JAVA_HOME/bin:$PATH"\n` : ''}${names.map((n) => `export ${n}=${memory}G\n`).join('')}exec ${q(path.join(folder, file))} "$@"\n`;
  for (const [f, body] of [[out.program, script('support/analyzeHeadless')], [out.window, script('ghidraRun')]]) { let had = ''; try { had = fs.readFileSync(f, 'utf8'); } catch { /* new */ } if (had !== body) { fs.mkdirSync(at, { recursive: true }); const temp = `${f}.${process.pid}.tmp`; fs.writeFileSync(temp, body, { mode: 0o755 }); fs.renameSync(temp, f); } }
  return out;
}
