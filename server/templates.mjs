import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { smiaFolder, writeJson } from './settings.mjs';
import { withLock } from './lock.mjs';

const catalog = JSON.parse(fs.readFileSync(new URL('./models.json', import.meta.url))).models;
export const modelInfo = file => catalog.find(m => m.file === file);

function suggested(kind) {
  const rank = m => m.best.includes(kind) ? 0 : m.for.includes(kind) ? 1 : 2;
  return [...catalog].sort((a, b) => rank(a) - rank(b) || a.bytes - b.bytes)[0];
}

// Access and schedules are applied only when the owner chooses a template.
export const templates = [
  {
    id: 'food', kind: 'food', name: 'Meal planner and shopping list',
    promise: 'Plans every meal of the week from real shop prices, with almost no food left over: a shopping list with pictures, prices and product numbers, and a recipe for each meal. It finds the price sources for your country itself.',
    reach: 'Internet', job: 'Plan my food and make the shopping list.',
    tasks: [{ label: 'Plan next week every Sunday at 18:00', job: 'Plan next week', when: 'week', weekday: 0, at: '18:00' }]
  },
  {
    id: 'mail', kind: 'mail', name: 'Mail summary',
    promise: 'See what matters in your inbox and which messages need an answer.',
    reach: 'Mail', job: 'Summarize important unread mail, replies I owe and deadlines. Leave out advertising and newsletters.',
    tasks: [{ label: 'Sum up my mail every workday at 07:30', job: 'Sum up my mail', when: 'workday', at: '07:30' }]
  },
  {
    id: 'web', kind: 'plain', name: 'News on a topic',
    promise: 'Get the three most important updates with their sources.',
    reach: 'Internet', job: 'Tell me what changed since the last report. Include sources for the three most important updates.',
    tasks: [{ label: 'Tell me what is new every morning at 08:00', job: 'Tell me what is new', when: 'day', at: '08:00' }]
  },
  {
    id: 'folder', kind: 'plain', name: 'Watch a folder',
    promise: 'See which files are new or changed, without changing them.',
    reach: 'One folder', job: 'Compare /folder with your last list of files. Keep the list in /work and report new or changed files.',
    tasks: [{ label: 'Check for changes every workday at 16:00', job: 'Check for changes', when: 'workday', at: '16:00' }]
  },
  {
    id: 'own', kind: 'plain', name: 'Start from scratch',
    promise: 'Describe a job in your own words.', reach: 'Only what you choose', job: '', tasks: []
  }
].map(t => ({ ...t, suggested: suggested(t.id).name }));

// Files shared between people contain only the editable fields. No ids,
// credentials, host folders or executable template hooks cross this boundary.
const file = () => path.join(smiaFolder(), 'workslate.json');
const repo = fileURLToPath(new URL('../', import.meta.url));
const sizes = ['small', 'medium', 'large'];
const suggestions = Object.fromEntries(sizes.map(size => {
  const model = catalog.find(m => m.size === size) ?? [...catalog].sort((a,b) => b.bytes - a.bytes)[0];
  return [size, model.name + (model.size === size ? '' : ' (largest available)')];
}));
const reach = {
  none: 'No mail, folders or internet', mail: 'Read mail', drafts: 'Read mail and save drafts',
  read: 'Read one folder', ask: 'Change one folder after your approval', write: 'Change one folder at once',
  internet: 'Public internet', network: 'Full network, including your home network'
};
export const schedules = ['hand', 'hour', 'day', 'workday', 'week', 'month'];
export function checkSchedule({ when, at, weekday }) {
  if (!schedules.includes(when)) throw new Error('That is not a time it can run');
  if (typeof at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) throw new Error('Give the time as 08:00');
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new Error('Choose a day of the week');
}
function keys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k)))
    throw new Error('This template has unexpected fields. Choose a Work slate file.');
}
function words(value, max, label, multiline = false) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value) ||
      (!multiline && /[\r\n]/.test(value))) throw new Error(`${label} needs ${multiline ? 'text' : 'one line'} of up to ${max} characters.`);
  // /work and /folder are the fixed names inside the job, never host paths.
  // Also after = , ; [ { < ` | and home-folder names ($HOME, ${HOME}, %USERPROFILE%, ~name/); a web address stays allowed.
  if (/(?:^|[\s"'(=,;[{<`|])(?:[a-z]:[\\/]|\\\\|file:\/|(?:~[\w.-]*|\.{1,2})[\\/]|\/(?!work\b|folder\b)[\w.])|[\\/]\.\.[\\/]|\$\{?\w+\}?[\\/]|%\w+%[\\/]/i.test(value))
    throw new Error('Leave file paths out of templates. Choose the folder when you add the job.');
  return value.trim();
}
function lines(items, max, label) {
  if (!Array.isArray(items) || items.length > max) throw new Error(`Use up to ${max} ${label}.`);
  return items.map(line => words(line, 300, label));
}
function checked(t) {
  keys(t, ['name','promise','job','steps','questions','reach','when','at','weekday','size','output']);
  const { when, at, weekday, size, output } = t;
  checkSchedule(t);
  if (!Object.keys(reach).includes(t.reach)) throw new Error('Choose one kind of access. Internet jobs cannot use mail or folders.');
  if (!sizes.includes(size) || !['talk','page'].includes(output)) throw new Error('Choose a model size and where to show the result.');
  return { name: words(t.name, 80, 'Name'), promise: words(t.promise, 200, 'What it does for you'),
    job: words(t.job, 8000, 'What the AI should do', true), steps: lines(t.steps, 20, 'steps'),
    questions: lines(t.questions, 12, 'questions'), reach: t.reach, when, at, weekday, size, output };
}
/// The owner's templates. A damaged row is left out of the list (and kept as it is in the file); a file that is not a list
/// at all is marked broken, so a save moves it aside instead of writing over it. Built-in templates always show.
function stored() {
  let raw;
  try { raw = JSON.parse(fs.readFileSync(file(), 'utf8')); }
  catch (e) { return { rows: [], bad: [], broken: e.code !== 'ENOENT' }; }
  if (!Array.isArray(raw)) return { rows: [], bad: [], broken: true };
  const rows = [], bad = [];
  for (const row of raw) {
    try {
      const { id, ...fields } = row ?? {};
      if (typeof id !== 'string' || !/^user-[a-f0-9-]{36}$/.test(id) || rows.some(r => r.id === id)) throw new Error('id');
      rows.push({ id, ...checked(fields) });
    } catch { bad.push(row); }
  }
  return { rows, bad, broken: false };
}
const read = () => stored().rows;
const stampOf = t => createHash('sha256').update(JSON.stringify(t)).digest('hex');
export function jobTemplates() {
  return templates.concat(read().map(t => ({ ...t, yours: true,
    stamp: stampOf(t), suggested: suggestions[t.size], accessLabel: reach[t.reach], tasks: [] })));
}
export const workslate = () => ({ templates: jobTemplates(), suggestions, reach });
export function changeWorkslate(body) {
  keys(body, ['action', 'id', 'template', 'was']);
  const { action, id, template, was } = body;
  if (!['save', 'import', 'remove'].includes(action) || (action === 'import' && id !== undefined) ||
      (action === 'remove' && (id === undefined || template !== undefined))) throw new Error('Choose a template to save, import or remove.');
  const fields = action === 'remove' ? null : checked(template);
  fs.mkdirSync(smiaFolder(), { recursive: true, mode: 0o700 });
  const relative = path.relative(repo, fs.realpathSync(smiaFolder()));
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))
    throw new Error('Choose a Smia data folder outside the project.');
  return withLock(file(), stillMine => {
    const { rows, bad, broken } = stored(), index = rows.findIndex(t => t.id === id);
    if (id !== undefined && index < 0) throw new Error('Choose one of your own templates. Built-in templates cannot be changed.');
    // `was` is the stamp of the template the page opened: a newer one is never written over or removed unseen.
    if (id !== undefined && was !== undefined && stampOf(rows[index]) !== was)
      throw new Error('This template was changed in another window, so nothing was done. Copy what you need from here, then open it again.');
    const key = id ?? 'user-' + randomUUID();
    if (fields) rows[index < 0 ? rows.length : index] = { id: key, ...fields };
    else rows.splice(index, 1);
    stillMine();
    if (broken) fs.renameSync(file(), file().replace(/\.json$/, `.damaged-${Date.now()}.json`));
    writeJson(file(), [...rows, ...bad]);
    return { id: key, ...workslate() };
  });
}
