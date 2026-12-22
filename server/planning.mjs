// Local calendar dates stay valid for the whole deadline day.
export function validDate(value) {
  return typeof value === 'string' && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function effortFor(t) {
  if (['low', 'medium', 'high'].includes(t.effort)) return t.effort;
  const count = key => Array.isArray(t[key]) ? t[key].length : 0;
  const title = String(t.title || '');
  if (count('files') >= 4 || count('subtasks') >= 5 ||
      /\b(security|auth|encryption|migration|firmware|kernel|boot|recovery|firewall|vpn|rollback|architecture)\b/i.test(title)) return 'high';
  if (t.kind !== 'bug' && count('files') <= 1 && count('subtasks') <= 1 &&
      /\b(typos?|spelling|copyedit|rename|readme|labels?|formatting)\b/i.test(title)) return 'low';
  return 'medium';
}

export function today(at) {
  const date = new Date(at);
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

export function checkPlan(patch) {
  if (Object.hasOwn(patch, 'deadline') && patch.deadline !== '' && !validDate(patch.deadline)) throw new Error('Use a valid YYYY-MM-DD deadline or clear it.');
  if (Object.hasOwn(patch, 'pace') && !['relaxed','normal','fast'].includes(patch.pace)) throw new Error('Invalid pace.');
  if (Object.hasOwn(patch, 'effort') && !['auto','low','medium','high'].includes(patch.effort)) throw new Error('Invalid effort.');
}

// Releases are local calendar plans. Keep the owner's wall time intact.
export function checkRelease(release, docs) {
  if (release === null) return;
  const shape = (item, keys) => item && typeof item === 'object' && !Array.isArray(item)
    && Object.keys(item).length === keys.length && keys.every(key => Object.hasOwn(item, key));
  const name = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit
    && !/[\x00-\x1f\x7f]/.test(value);
  if (!shape(release, ['name', 'deadline', 'steps']) || !name(release.name, 80)) {
    throw new Error('Give the release a name of up to 80 characters.');
  }
  const { deadline, steps } = release;
  if (typeof deadline !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/.test(deadline)
      || !validDate(deadline.slice(0, 10))) throw new Error('Use a local release deadline in YYYY-MM-DDTHH:mm format.');
  if (!Array.isArray(steps) || !steps.length || steps.length > 8) throw new Error('Choose 1 to 8 release steps.');
  let previous = '';
  const assigned = new Set();
  for (const step of steps) {
    if (!shape(step, ['name', 'date', 'tasks']) || !name(step.name, 60)) throw new Error('Name each release step using up to 60 characters.');
    if (!validDate(step.date) || step.date < previous) throw new Error('Give each release step a valid date in chronological order.');
    previous = step.date;
    if (!Array.isArray(step.tasks) || !step.tasks.length) throw new Error('Assign at least one task to each release step.');
    for (const id of step.tasks) {
      if (typeof id !== 'string' || !id.trim() || !Object.hasOwn(docs, 'tasks/' + id)) throw new Error('Choose existing task IDs for the release.');
      if (assigned.has(id)) throw new Error('Each task can appear only once in a release.');
      assigned.add(id);
    }
  }
  if (previous !== deadline.slice(0, 10)) throw new Error('The final step must fall on the release deadline day.');
}
