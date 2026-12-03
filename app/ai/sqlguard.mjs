/**
 * SQL safety policy shared by the database panel and the AI agent.
 *
 * Not a replacement for least-privilege: it stops the obvious foot-cannon
 * (DROP, TRUNCATE, DELETE/UPDATE without WHERE, multi-statement injection) and
 * tells the UI whether a second confirmation is required.
 */
const DANGEROUS = [
  { re: /^\s*drop\s+(database|table|schema|user)\b/i, key: 'drop', label: 'DROP' },
  { re: /^\s*truncate\s+table\b/i, key: 'truncate', label: 'TRUNCATE' },
  { re: /^\s*delete\s+from\b(?![\s\S]*\bwhere\b)/i, key: 'delete_all', label: 'DELETE without WHERE' },
  { re: /^\s*update\s+\S+\s+set\b(?![\s\S]*\bwhere\b)/i, key: 'update_all', label: 'UPDATE without WHERE' },
  { re: /^\s*alter\s+table\b/i, key: 'alter', label: 'ALTER TABLE' },
  { re: /^\s*(grant|revoke)\b/i, key: 'grants', label: 'GRANT/REVOKE' },
  { re: /^\s*flush\s+/i, key: 'flush', label: 'FLUSH' },
  { re: /^\s*shutdown\b/i, key: 'shutdown', label: 'SHUTDOWN' },
  { re: /^\s*(create|drop)\s+user\b/i, key: 'user', label: 'USER DDL' },
];

/** Split into statements while ignoring semicolons inside quotes/comments. */
export function splitStatements(sql) {
  const out = [];
  let current = '';
  let quote = null;
  let lineComment = false;
  let blockComment = false;
  const text = String(sql || '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (lineComment) { current += ch; if (ch === '\n') lineComment = false; continue; }
    if (blockComment) { current += ch; if (ch === '*' && next === '/') { current += next; i++; blockComment = false; } continue; }
    if (quote) {
      current += ch;
      if (ch === '\\') { current += next ?? ''; i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '-' && next === '-') { lineComment = true; current += ch; continue; }
    if (ch === '#') { lineComment = true; current += ch; continue; }
    if (ch === '/' && next === '*') { blockComment = true; current += ch + next; i++; continue; }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; current += ch; continue; }
    if (ch === ';') { if (current.trim()) out.push(current.trim()); current = ''; continue; }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/**
 * @returns {{ok:boolean, dangerous:boolean, hazards:string[], statements:string[], reason?:string}}
 */
export function inspect(sql, { allowMultiple = false } = {}) {
  const statements = splitStatements(sql);
  if (!statements.length) return { ok: false, dangerous: false, hazards: [], statements: [], reason: 'empty' };
  if (statements.length > 1 && !allowMultiple) {
    return { ok: false, dangerous: true, hazards: ['multiple statements'], statements, reason: 'multiple_statements' };
  }
  const hazards = [];
  for (const statement of statements) {
    for (const rule of DANGEROUS) if (rule.re.test(statement)) hazards.push(rule.label);
  }
  return { ok: true, dangerous: hazards.length > 0, hazards, statements };
}

export function isReadOnly(sql) {
  return /^\s*(select|show|describe|desc|explain|with)\b/i.test(String(sql || '').trim());
}

export default { inspect, splitStatements, isReadOnly };
