#!/usr/bin/env node
// Makes knowledge/mcp-catalog.json, the offline list of MCP servers in Docker's reviewed catalog, from
// an unpacked copy of https://github.com/docker/mcp-registry (MIT). Usage: node bin/make-catalog.mjs FOLDER
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME, readCatalog } from '../server/tools.mjs';

const from = process.argv[2]; if (!from) { console.error('Usage: node bin/make-catalog.mjs FOLDER'); process.exit(2); }
const plain = (v, n) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n), servers = [];
for (const name of fs.readdirSync(path.join(from, 'servers')).sort()) {
  const dir = path.join(from, 'servers', name); let yaml; try { yaml = fs.readFileSync(path.join(dir, 'server.yaml'), 'utf8'); } catch { continue; } if (!NAME.test(name)) continue;
  const c = readCatalog(yaml), tags = [...(yaml.match(/^ *tags:\n((?: *- .*\n?)+)/m)?.[1] ?? '').matchAll(/- *["']?([^"'\n]+)/g)].map((m) => plain(m[1], 30)); let tools = [];
  try { tools = JSON.parse(fs.readFileSync(path.join(dir, 'tools.json'), 'utf8')).map((t) => plain(t.name, 50)).filter(Boolean).slice(0, 25); } catch { /* not listed */ }
  const about = yaml.match(/^about:\n((?: +.*\n?)+)/m)?.[1] ?? '', words = about.match(/^ *description: *(?:[|>][+-]?\n((?: {4,}.*\n?)+)|["']?(.+?)["']?$)/m);
  servers.push({ name, title: plain(c.title, 80), about: plain(words?.[1] ?? words?.[2] ?? c.description, 400), category: plain(yaml.match(/category: *["']?([^"'\n]+)/)?.[1], 30).toLowerCase(), tags: tags.slice(0, 8), tools, ...(c.kind === 'remote' ? { remote: true } : {}), ...(c.secrets ? { key: true } : {}) });
}
fs.writeFileSync(fileURLToPath(new URL('../knowledge/mcp-catalog.json', import.meta.url)), `{"source":"https://github.com/docker/mcp-registry","license":"MIT License, Copyright (c) 2025 Docker","made":"${new Date().toISOString().slice(0, 10)}","servers":[\n${servers.map((s) => JSON.stringify(s)).join(',\n')}\n]}\n`); console.log(servers.length, 'servers');
