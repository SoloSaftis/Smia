// Flow charts: boxes (steps) joined by arrows, each filled green by how much of its work is done.
// They live in meta/summary.charts, keyed by chart id. A step's progress comes from the rows it
// names; a step without rows carries its own `progress` (0 to 1). The page draws them.
import { validSystemName } from './systems.mjs';

export const MAX_CHARTS = 12;
export const MAX_STEPS = 30;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\x00-\x1f\x7f]/.test(v);
const CHART_KEYS = ['id', 'title', 'system', 'steps', 'updatedAt', 'by'];
const STEP_KEYS = ['id', 'label', 'rows', 'after', 'progress'];

/// Throws unless `chart` is a valid flow chart. `rowExists(id)` says whether a row id exists.
export function checkChart(chart, rowExists = () => true, systems = []) {
  if (!isObject(chart)) throw new Error('A chart is an object: {"id", "title", "steps": [...]}');
  for (const k of Object.keys(chart)) if (!CHART_KEYS.includes(k)) throw new Error(`"${k}" is not a chart field. Fields: ${CHART_KEYS.join(', ')}`);
  if (!ID.test(chart.id ?? '')) throw new Error('Chart id: lowercase letters, digits and "-", up to 40');
  if (!text(chart.title, 80)) throw new Error('Give the chart a title of up to 80 characters');
  if (chart.system != null && (!validSystemName(chart.system) || (systems.length && !systems.includes(chart.system)))) {
    throw new Error(`Chart system must be one of the project's systems${systems.length ? `: ${systems.join(', ')}` : ''}`);
  }
  if (!Array.isArray(chart.steps) || !chart.steps.length || chart.steps.length > MAX_STEPS) throw new Error(`A chart has 1 to ${MAX_STEPS} steps`);
  const ids = new Set();
  for (const step of chart.steps) {
    if (!isObject(step)) throw new Error('Each step is an object: {"id", "label", "rows", "after"}');
    for (const k of Object.keys(step)) if (!STEP_KEYS.includes(k)) throw new Error(`"${k}" is not a step field. Fields: ${STEP_KEYS.join(', ')}`);
    if (!ID.test(step.id ?? '')) throw new Error('Step id: lowercase letters, digits and "-", up to 40');
    if (ids.has(step.id)) throw new Error(`Step id ${step.id} is used twice`);
    ids.add(step.id);
    if (!text(step.label, 60)) throw new Error(`Step ${step.id}: a label of up to 60 characters`);
    if (step.rows !== undefined && (!Array.isArray(step.rows) || step.rows.length > 20 || !step.rows.every((r) => typeof r === 'string' && rowExists(r)))) {
      throw new Error(`Step ${step.id}: rows lists up to 20 existing row ids`);
    }
    if (step.progress !== undefined && !(typeof step.progress === 'number' && step.progress >= 0 && step.progress <= 1)) {
      throw new Error(`Step ${step.id}: progress is a number from 0 to 1`);
    }
  }
  for (const step of chart.steps) {
    if (step.after === undefined) continue;
    if (!Array.isArray(step.after) || !step.after.every((a) => ids.has(a) && a !== step.id)) throw new Error(`Step ${step.id}: after names other steps of this chart`);
  }
  // No loops: a flow chart reads left to right.
  const depth = layout(chart.steps);
  if (!depth) throw new Error('The arrows go round in a loop; a flow chart must read left to right');
}

/// Column of each step: the longest path of `after` links before it. Null when there is a loop.
export function layout(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const column = new Map(), visiting = new Set();
  const visit = (id) => {
    if (column.has(id)) return column.get(id);
    if (visiting.has(id)) return null;
    visiting.add(id);
    let c = 0;
    for (const a of byId.get(id)?.after ?? []) { const p = visit(a); if (p === null) return null; c = Math.max(c, p + 1); }
    visiting.delete(id); column.set(id, c);
    return c;
  };
  for (const s of steps) if (visit(s.id) === null) return null;
  return column;
}

/// How far a step is: share of its rows done (dropped rows left out), whether any is running.
export function stepProgress(step, rowOf) {
  const named = (step.rows ?? []).map(rowOf).filter(Boolean);
  const rows = named.filter((r) => r.status !== 'dropped');
  if (named.length && !rows.length) return { done: 1, running: false, rows: 0 }; // nothing left to do: all of it was dropped
  if (!rows.length) return { done: Number(step.progress ?? 0), running: false, rows: 0 };
  const done = rows.filter((r) => r.status === 'done').length;
  return { done: done / rows.length, running: rows.some((r) => r.status === 'in_progress'), rows: rows.length };
}

/// Text form for the CLI and MCP: one line per step, in column order.
export function chartLines(chart, rowOf) {
  const column = layout(chart.steps) ?? new Map();
  const steps = [...chart.steps].sort((a, b) => column.get(a.id) - column.get(b.id));
  const lines = [`Chart ${chart.id}: ${chart.title}${chart.system ? ` (${chart.system})` : ''}`];
  for (const s of steps) {
    const p = stepProgress(s, rowOf);
    const bar = '█'.repeat(Math.round(p.done * 10)).padEnd(10, '░');
    lines.push(`  ${bar} ${String(Math.round(p.done * 100)).padStart(3)}%${p.running ? ' running' : ''}  ${s.label}  [${s.id}]`
      + (s.after?.length ? `  after ${s.after.join(', ')}` : '') + (s.rows?.length ? `  rows ${s.rows.join(', ')}` : ''));
  }
  return lines;
}
