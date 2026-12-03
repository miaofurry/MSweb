/**
 * Minimal 5-field cron parser (minute hour day-of-month month day-of-week).
 * Supports *, ranges (1-5), lists (1,3,5) and steps (STAR/15).
 */
const FIELDS = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'dom', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12 },
  { name: 'dow', min: 0, max: 6 },
];

export function parseCron(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`cron expects 5 fields, got ${parts.length}`);
  return parts.map((part, i) => parseField(part, FIELDS[i]));
}

function parseField(text, field) {
  const values = new Set();
  for (const chunk of text.split(',')) {
    const [range, stepText] = chunk.split('/');
    const step = stepText ? Number(stepText) : 1;
    if (!Number.isFinite(step) || step < 1) throw new Error(`bad step in "${chunk}"`);
    let start;
    let end;
    if (range === '*' || range === '?') { start = field.min; end = field.max; }
    else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number);
      start = a; end = b;
    } else { start = Number(range); end = Number(range); }
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw new Error(`bad field "${chunk}"`);
    if (start < field.min || end > field.max || start > end) throw new Error(`${field.name} out of range: "${chunk}"`);
    for (let v = start; v <= end; v += step) values.add(v);
  }
  return values;
}

export function matches(parsed, date = new Date()) {
  return parsed[0].has(date.getMinutes())
    && parsed[1].has(date.getHours())
    && parsed[2].has(date.getDate())
    && parsed[3].has(date.getMonth() + 1)
    && parsed[4].has(date.getDay());
}

export function describe(expr) {
  try {
    parseCron(expr);
    return { valid: true, expr };
  } catch (err) {
    return { valid: false, expr, error: err.message };
  }
}

/** Next occurrence, used by the UI ("next run in …"). */
export function nextRun(expr, from = new Date()) {
  let parsed;
  try { parsed = parseCron(expr); } catch { return null; }
  const cursor = new Date(from.getTime() + 60_000);
  cursor.setSeconds(0, 0);
  for (let i = 0; i < 60 * 24 * 366; i++) {
    if (matches(parsed, cursor)) return cursor.getTime();
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

export default { parseCron, matches, describe, nextRun };
