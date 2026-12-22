// Finding tools (MCP servers) for agents, and deciding whether one is safe to use.
// Looked up only in official places: Docker's reviewed catalog, the official MCP registry, and the
// OSV database of known security holes. The decision is made here by fixed rules on facts these
// places report, never by a model and never by how a tool describes itself:
//   safe  the board may run it by itself, locked in a container
//   ask   the owner decides on the page
//   no    never
import { NEEDS } from './knowledge.mjs';

const CATALOG = 'https://raw.githubusercontent.com/docker/mcp-registry/main/servers/';
const HUB = 'https://hub.docker.com/v2/repositories/mcp/';
const REGISTRY = 'https://registry.modelcontextprotocol.io/v0.1/servers';
const OSV = 'https://api.osv.dev/v1/query';
export const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,60}$/; // in Docker's catalog
export const FULL_NAME = /^[A-Za-z0-9][A-Za-z0-9.-]{0,120}\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/; // in the MCP registry
const clean = (v, n = 300) => String(v ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, n);

/// Only the hosts above are ever asked, and nothing about the project is sent.
async function get(url, { fetcher = fetch, text = false, body } = {}) {
  const reply = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(15000), ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
  if (reply.status === 404) return null;
  if (!reply.ok) throw new Error(`${new URL(url).host} answered ${reply.status}`);
  const raw = await reply.text();
  if (raw.length > 5e6) throw new Error(`${new URL(url).host} sent too much`);
  return text ? raw : JSON.parse(raw);
}

/// The decision. Everything not plainly fine is the owner's to decide.
export function judge(f) {
  const no = [], ask = [];
  if (f.status && f.status !== 'active') no.push(`its publisher marked it "${clean(f.status, 30)}"`);
  if (f.malware) no.push('it is reported as harmful software');
  // A service Docker lists runs elsewhere, so there is no source to expect; the owner decides on it.
  if (!(f.source === 'docker' && f.kind === 'remote') && !/^https:\/\/(github|gitlab)\.com\/[^/\s]+\/[^/\s]+/.test(f.repo ?? '')) no.push('no public source code to look at');
  if (no.length) return { verdict: 'no', why: no };
  if (f.kind === 'remote') ask.push('it runs on somebody else\'s computer, so what agents send it leaves this PC');
  else if (f.source !== 'docker') ask.push('Docker has not reviewed it');
  if (f.kind === 'other') ask.push('the board cannot run it in a container');
  if (f.source === 'docker' && f.kind === 'image' && !/^mcp\/[a-z0-9._-]+$/i.test(f.image ?? '')) ask.push('Docker lists it but does not build it');
  if (f.kind !== 'remote' && f.kind !== 'other' && !f.pin) ask.push('it could not be fixed to one exact version');
  if (f.secrets) ask.push('it wants a password or key');
  if (f.network && f.project) ask.push('it wants both your project files and the internet');
  if (f.vulnerabilities?.length) ask.push(`known security holes: ${f.vulnerabilities.slice(0, 3).join(', ')}`);
  if (f.unchecked) ask.push(f.unchecked);
  if (ask.length) return { verdict: 'ask', why: ask };
  return { verdict: 'safe', why: ['reviewed and built by Docker', 'fixed to one exact version', f.project ? 'reads the project only, without internet' : 'cannot see your files'] };
}

/// Docker's catalog entry (YAML), read for the few facts that matter. Anything unexpected counts against it.
export function readCatalog(yaml) {
  const one = (key) => clean(yaml.match(new RegExp(`^ *${key}: *["']?([^"'\\n]+)`, 'm'))?.[1]);
  const type = one('type'), image = one('image');
  return { source: 'docker', status: 'active', title: one('title'), description: one('description'), repo: one('project'),
    kind: type === 'remote' ? 'remote' : type === 'server' && image ? 'image' : 'other', image,
    secrets: /^ *(?:secrets|oauth):/m.test(yaml), project: /^ *volumes:/m.test(yaml),
    ...(/docker\.sock|privileged|^ *(?:user|extra_hosts|devices): /m.test(yaml) ? { unchecked: 'it asks for more rights than usual' } : {}) };
}

/// Everything known about one tool, with the decision. `name` is a catalog name or a registry name.
export async function checkTool(name, options = {}) {
  let f;
  if (NAME.test(name)) {
    const yaml = await get(`${CATALOG}${name}/server.yaml`, { ...options, text: true });
    if (!yaml) return null;
    f = readCatalog(yaml);
    if (f.kind === 'image' && /^mcp\//.test(f.image)) {
      const tag = await get(`${HUB}${encodeURIComponent(f.image.slice(4))}/tags/latest`, options);
      if (/^sha256:[a-f0-9]{64}$/.test(tag?.digest ?? '')) { f.pin = tag.digest; f.updated = clean(tag.last_updated, 10); }
    }
  } else if (FULL_NAME.test(name)) {
    const found = await get(`${REGISTRY}/${encodeURIComponent(name)}/versions/latest`, options);
    if (!found?.server) return null;
    f = await readRegistry(found, options);
  } else throw new Error('A tool name looks like "playwright" or "io.github.someone/tool"');
  f.network = !f.project; // files or the internet, never both without asking
  if (f.source !== 'docker' && f.kind !== 'remote') f.network = true; // it has to be fetched when it starts
  return { name, ...f, ...judge(f) };
}

async function readRegistry({ server, _meta }, options) {
  const own = _meta?.['io.modelcontextprotocol.registry/official'] ?? {};
  const pack = (server.packages ?? []).find((p) => ['npm', 'pypi'].includes(p.registryType) && (p.transport?.type ?? 'stdio') === 'stdio');
  const f = { source: 'registry', status: clean(own.status, 30) || 'unknown', title: clean(server.title || server.name, 120), description: clean(server.description), repo: clean(server.repository?.url), updated: clean(own.publishedAt, 10),
    kind: pack ? pack.registryType : server.remotes?.length && !server.packages?.length ? 'remote' : 'other', project: false,
    secrets: [...(pack?.environmentVariables ?? []), ...(server.remotes ?? []).flatMap((r) => r.headers ?? [])].some((v) => v.isSecret || v.isRequired) };
  if (!pack) return f;
  const version = clean(pack.version, 60), id = clean(pack.identifier, 200);
  const ok = pack.registryType === 'npm' ? /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/.test(id) : /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id);
  if (!ok) return { ...f, kind: 'other' };
  f.package = id;
  if (/^\d[A-Za-z0-9.+-]*$/.test(version)) f.pin = version;
  try {
    const known = await get(OSV, { ...options, body: { package: { name: id, ecosystem: pack.registryType === 'npm' ? 'npm' : 'PyPI' }, version } });
    const ids = (known?.vulns ?? []).map((v) => clean(v.id, 40));
    f.malware = ids.some((v) => v.startsWith('MAL-')); f.vulnerabilities = ids;
  } catch { f.unchecked = 'the database of known security holes did not answer'; }
  return f;
}

/// Tools for a job: a word from NEEDS, or general search words. Reviewed ones first.
export async function findTools({ need, query }, options = {}) {
  const known = need ? NEEDS[need] : null;
  if (need && !known) throw new Error(`need is one of ${Object.keys(NEEDS).join(', ')}; or give general words as query`);
  const words = clean(known?.search ?? query, 60);
  if (!/^[A-Za-z0-9 +.#-]{2,60}$/.test(words)) throw new Error('query: a few general words, such as "browser automation"');
  const guess = known ? known.catalog : [words.toLowerCase().replace(/ +/g, '-')].filter((n) => NAME.test(n));
  const failed = [];
  const reviewed = guess.map((n) => checkTool(n, options).catch((e) => { failed.push(e.message); return null; }));
  const listed = get(`${REGISTRY}?search=${encodeURIComponent(words.split(' ')[0])}&version=latest&limit=${known ? 3 : 6}`, options)
    .then((r) => Promise.all((r?.servers ?? []).map(async (s) => { const f = await readRegistry(s, options); f.network = true; return { name: clean(s.server.name, 250), ...f, ...judge(f) }; })))
    .catch((e) => { failed.push(e.message); return []; });
  const order = { safe: 0, ask: 1, no: 2 };
  const all = [...await Promise.all(reviewed), ...await listed].filter((t) => t && (NAME.test(t.name) || FULL_NAME.test(t.name)));
  if (!all.length && failed.length) throw new Error(`Could not look for tools: ${failed[0]}`);
  // Anyone can publish in the registry: it only adds noise once a reviewed tool fits.
  const fine = all.filter((t) => t.verdict === 'safe');
  return (known && fine.length ? fine : all.filter((t) => t.verdict !== 'no')).sort((a, b) => order[a.verdict] - order[b.verdict]);
}

/// One tool as a line for an agent.
export const toolLine = (t) => `${t.verdict === 'safe' ? 'SAFE ' : t.verdict === 'ask' ? 'ASK  ' : 'NEVER'} ${t.name}: ${t.description || t.title} [${t.why.join('; ')}]`;

/// What the board keeps about a tool (meta/summary.tools[name]). The same tool in another version is
/// a new decision: an earlier yes was for what the owner saw then.
export function recordOf(tool, before, { by, reason, at }) {
  const same = before && before.pin === (tool.pin ?? null) && before.kind === tool.kind && before.project === Boolean(tool.project) && before.network === Boolean(tool.network) && before.secrets === Boolean(tool.secrets) && before.verdict === tool.verdict;
  if (same && tool.verdict !== 'no') return before;
  const refused = before?.status === 'refused' && before.decidedBy === 'owner'; // a no holds for every version
  return { title: tool.title || tool.name, description: tool.description ?? '', source: tool.source, repo: tool.repo ?? '', kind: tool.kind, image: tool.image ?? null, package: tool.package ?? null, pin: tool.pin ?? null,
    network: Boolean(tool.network), project: Boolean(tool.project), secrets: Boolean(tool.secrets), verdict: tool.verdict, why: tool.why,
    status: tool.verdict === 'safe' ? 'allowed' : tool.verdict === 'ask' ? 'asked' : 'refused', decidedBy: tool.verdict === 'ask' ? null : 'checks', ...(before?.unattended === 'refused' ? { unattended: 'refused' } : {}), ...(refused ? { status: 'refused', decidedBy: 'owner' } : {}), askedBy: clean(by, 80), reason: clean(reason), at };
}

/// The owner's answer on the page may only allow or refuse a tool the board asked about.
export function checkToolsPatch(patch, stored) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('tools is an object of tools by name');
  for (const [name, change] of Object.entries(patch)) {
    if (!stored?.[name]) throw new Error(`No tool ${name} was asked about`);
    if (change === null) continue;
    if (typeof change !== 'object' || Object.keys(change).some((k) => !['status', 'unattended', 'decidedBy', 'decidedAt'].includes(k))
      || ![change.status, change.unattended].some(Boolean) || ![change.status, change.unattended].every((v) => [undefined, 'allowed', 'refused'].includes(v))) throw new Error('A tool is allowed or refused');
    if ((change.status === 'allowed' || change.unattended === 'allowed') && stored[name].verdict === 'no') throw new Error('This tool cannot be allowed');
  }
}
