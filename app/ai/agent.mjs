/**
 * Site-building agent.
 *
 * A turn is: user message → model → (tool calls → results)* → answer. Tools that
 * mutate the site are paused for approval unless the user enabled "allow all"
 * for a limited time; the paused state is kept in memory so approving resumes
 * exactly where the model stopped.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cfg } from '../store.mjs';
import { DATA, SNAPSHOTS } from '../paths.mjs';
import { logbus } from '../logbus.mjs';
import { audit } from '../audit.mjs';
import { siteRoot, testConfig } from '../services/nginx_svc.mjs';
import * as mysql from '../services/mysql_svc.mjs';
import { TOOL_SPECS, buildSystemPrompt } from './prompts.mjs';
import { executeTool, needsConfirmation, pruneSnapshots, rollbackTurn, turnDir } from './tools.mjs';

const CONV_DIR = path.join(DATA, 'ai', 'conversations');
const MAX_TOOL_ROUNDS = 6;
const pending = new Map(); // turnId -> resume state

const uid = () => crypto.randomBytes(8).toString('hex');

/* ------------------------------------------------------- conversation store */

function convPath(siteId, id) { return path.join(CONV_DIR, siteId, `${id}.json`); }

export function listConversations(siteId) {
  const dir = path.join(CONV_DIR, siteId);
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')); } catch { return []; }
  const rows = [];
  for (const file of files) {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      rows.push({ id: data.id, title: data.title, createdAt: data.createdAt, updatedAt: data.updatedAt, messages: data.messages.length });
    } catch { /* skip */ }
  }
  return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export function loadConversation(siteId, id) {
  try { return JSON.parse(fs.readFileSync(convPath(siteId, id), 'utf8')); } catch { return null; }
}

export function saveConversation(conv) {
  fs.mkdirSync(path.join(CONV_DIR, conv.siteId), { recursive: true });
  conv.updatedAt = Date.now();
  fs.writeFileSync(convPath(conv.siteId, conv.id), JSON.stringify(conv, null, 2));
  return conv;
}

export function deleteConversation(siteId, id) {
  try { fs.unlinkSync(convPath(siteId, id)); return true; } catch { return false; }
}

export function newConversation(siteId, title) {
  return saveConversation({
    id: uid(),
    siteId,
    title: title || '新的对话',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    messages: [],
  });
}

/* ------------------------------------------------------------- permission */

export function permissionState() {
  const mode = cfg.get('ai.permissionMode', 'confirm');
  const until = Number(cfg.get('ai.allowAllUntil', 0));
  const active = mode === 'allow_all' && until > Date.now();
  return { mode: active ? 'allow_all' : 'confirm', until, active, minutesLeft: active ? Math.ceil((until - Date.now()) / 60000) : 0 };
}

export function setPermission(mode, minutes = 30) {
  if (mode === 'allow_all') {
    cfg.set('ai.permissionMode', 'allow_all');
    cfg.set('ai.allowAllUntil', Date.now() + Math.max(1, Math.min(240, Number(minutes) || 30)) * 60000);
  } else {
    cfg.set('ai.permissionMode', 'confirm');
    cfg.set('ai.allowAllUntil', 0);
  }
  cfg.save();
  return permissionState();
}

/* --------------------------------------------------------------- provider */

function endpoint(pathname) {
  const base = String(cfg.get('ai.baseUrl', '')).replace(/\/+$/, '');
  if (!base) throw Object.assign(new Error('AI endpoint not configured'), { code: 'ai.not_configured' });
  return `${base}${pathname}`;
}

function headers() {
  const key = cfg.secret('aiKey');
  if (!key) throw Object.assign(new Error('AI key not configured'), { code: 'ai.not_configured' });
  return { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
}

async function callAPI(messages, { tools = true } = {}) {
  const controller = new AbortController();
  const timeout = Number(cfg.get('ai.timeoutMs', 180000));
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const body = {
      model: cfg.get('ai.model', 'deepseek-chat'),
      messages,
      temperature: Number(cfg.get('ai.temperature', 0.3)),
      max_tokens: Number(cfg.get('ai.maxTokens', 4096)),
      stream: false,
    };
    if (tools) { body.tools = TOOL_SPECS; body.tool_choice = 'auto'; }
    const res = await fetch(endpoint('/chat/completions'), {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    if (!res.ok) {
      const detail = json?.error?.message || json?.message || text.slice(0, 300) || `HTTP ${res.status}`;
      throw Object.assign(new Error(detail), { code: 'ai.request_failed', params: { detail } });
    }
    const message = json?.choices?.[0]?.message;
    if (!message) throw Object.assign(new Error('unexpected response shape'), { code: 'ai.request_failed', params: { detail: text.slice(0, 300) } });
    return { message, usage: json.usage || null, raw: json };
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchModels() {
  const res = await fetch(endpoint('/models'), { headers: headers() });
  const text = await res.text();
  if (!res.ok) throw Object.assign(new Error(text.slice(0, 200)), { code: 'ai.request_failed', params: { detail: text.slice(0, 200) } });
  const json = JSON.parse(text);
  const models = (json.data || json.models || []).map(m => String(m.id || m.name || m)).filter(Boolean);
  return models.sort();
}

export async function testConnection() {
  const started = Date.now();
  const models = await fetchModels();
  return { ok: true, models: models.slice(0, 200), ms: Date.now() - started };
}

/* ----------------------------------------------------------------- context */

async function siteContext(site) {
  let nginxConf = '';
  try {
    nginxConf = fs.readFileSync(path.join(path.dirname(DATA), 'components', 'nginx', 'conf', 'sites-available', `${site.name}.conf`), 'utf8');
  } catch { nginxConf = ''; }

  let databases = [];
  if (mysql.available()) {
    try { databases = await mysql.listDatabases(); } catch { databases = []; }
  }

  let logs = '';
  try {
    const errorLog = path.join(DATA, 'logs', `site-${site.name}-error.log`);
    if (fs.existsSync(errorLog)) {
      const text = fs.readFileSync(errorLog, 'utf8');
      logs = text.split('\n').slice(-25).join('\n');
    }
  } catch { /* ignore */ }

  return { nginxConf, databases, logs };
}

/* -------------------------------------------------------------------- turn */

function toApiMessage(message) {
  // Strip UI-only fields before sending to the provider.
  const clean = { role: message.role };
  if (Array.isArray(message.content)) clean.content = message.content;
  else clean.content = message.content ?? '';
  if (message.tool_calls) clean.tool_calls = message.tool_calls;
  if (message.tool_call_id) clean.tool_call_id = message.tool_call_id;
  if (message.name) clean.name = message.name;
  return clean;
}

export async function runTurn({ siteId, conversationId, userText, images = [], lang = 'zh', session }) {
  const site = cfg.site(siteId);
  if (!site) throw Object.assign(new Error('site not found'), { code: 'site.not_found' });

  let conv = conversationId ? loadConversation(siteId, conversationId) : null;
  if (!conv) conv = newConversation(siteId, (userText || '').slice(0, 40) || '新的对话');

  const content = images.length
    ? [{ type: 'text', text: userText || '' }, ...images.slice(0, 4).map(url => ({ type: 'image_url', image_url: { url } }))]
    : (userText || '');
  conv.messages.push({ role: 'user', content, at: Date.now() });

  const ctx = await siteContext(site);
  const system = {
    role: 'system',
    content: buildSystemPrompt({
      site: { ...site, root: siteRoot(site), url: `${site.https ? 'https' : 'http'}://${site.domains?.[0] || 'localhost'}${site.port === 80 ? '' : `:${site.port}`}` },
      nginxConf: ctx.nginxConf,
      databases: ctx.databases,
      logs: ctx.logs,
      lang,
    }),
  };

  const turnId = Date.now().toString(36);
  const permissions = permissionState();
  const state = {
    turnId,
    site,
    conv,
    system,
    lang,
    session,
    round: 0,
    permissions,
    siteId,
  };

  return continueTurn(state);
}

async function continueTurn(state) {
  const { turnId, site, conv, system, session } = state;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const apiMessages = [system, ...conv.messages.map(toApiMessage)];
    const { message, usage } = await callAPI(apiMessages);
    const assistantMessage = {
      role: 'assistant',
      content: message.content || '',
      tool_calls: message.tool_calls || undefined,
      at: Date.now(),
      usage: usage || null,
    };
    conv.messages.push(assistantMessage);
    saveConversation(conv);

    if (!message.tool_calls || !message.tool_calls.length) {
      pruneSnapshots(site.id);
      return {
        status: 'done',
        conversationId: conv.id,
        messages: visibleMessages(conv.messages),
        usage,
        turnId,
      };
    }

    // Run the tools that do not need approval; pause on the first that does.
    const pendingApprovals = [];
    for (const call of message.tool_calls) {
      let args = {};
      try { args = JSON.parse(call.function?.arguments || '{}'); } catch { args = {}; }
      const name = call.function?.name;
      const mustAsk = needsConfirmation(name, args) && !permissionState().active;

      if (mustAsk) {
        pendingApprovals.push({
          toolCallId: call.id,
          tool: name,
          args,
          preview: previewOf(name, args, site),
        });
        continue;
      }
      const result = await safeExecute(name, args, { site, turnId, session });
      conv.messages.push({ role: 'tool', tool_call_id: call.id, name, content: result.content, at: Date.now() });
    }

    if (pendingApprovals.length) {
      pending.set(turnId, { ...state, approvals: pendingApprovals });
      saveConversation(conv);
      return {
        status: 'awaiting_approval',
        conversationId: conv.id,
        turnId,
        approvals: pendingApprovals,
        messages: visibleMessages(conv.messages),
      };
    }
    saveConversation(conv);
  }

  return { status: 'done', conversationId: conv.id, turnId, messages: visibleMessages(conv.messages), note: 'tool round limit reached' };
}

async function safeExecute(name, args, ctx) {
  try {
    const result = await executeTool(name, args, ctx);
    safeAudit(name, args, result, ctx, true);
    return result;
  } catch (err) {
    if (err.code) {
      return { summary: 'failed', content: `ERROR: ${err.message}` };
    }
    logbus.error('ai', `tool ${name} crashed: ${err.stack || err.message}`);
    return { summary: 'failed', content: `ERROR: ${err.message}` };
  }
}

function safeAudit(name, args, result, ctx, confirmed) {
  try {
    audit(`ai.${name}`, { site: ctx.site.name, args: { ...args, content: args.content ? `[${String(args.content).length} bytes]` : undefined }, summary: result?.summary, confirmed, turnId: ctx.turnId }, ctx.session);
  } catch { /* ignore */ }
}

function previewOf(name, args, site) {
  if (name === 'write_file') {
    let old = '';
    try { old = fs.readFileSync(path.resolve(siteRoot(site), args.path), 'utf8'); } catch { old = ''; }
    return { type: 'diff', path: args.path, old, new: String(args.content ?? '') };
  }
  if (name === 'delete_file') return { type: 'delete', path: args.path };
  if (name === 'execute_sql') return { type: 'sql', sql: args.sql, database: args.database || '' };
  if (name === 'nginx_directives') return { type: 'nginx', extra: args.directives || '' };
  return { type: name, args };
}

/** Resume a paused turn after the user approved/denied the pending tools. */
export async function resolveApprovals(turnId, decisions, session) {
  const state = pending.get(turnId);
  if (!state) throw Object.assign(new Error('no pending approval'), { code: 'ai.no_pending' });
  pending.delete(turnId);

  for (const approval of state.approvals) {
    const decision = decisions?.[approval.toolCallId] ?? decisions?.[approval.tool];
    const approved = decision === true || decision === 'approve' || decision === 'approved';
    const { site, turnId: tid, conv } = state;
    if (!approved) {
      conv.messages.push({ role: 'tool', tool_call_id: approval.toolCallId, name: approval.tool, content: 'DENIED by the user. Do not retry this operation unless asked.', at: Date.now() });
      safeAudit(approval.tool, approval.args, { summary: 'denied by user' }, { site, turnId: tid, session }, false);
      continue;
    }
    const result = await executeTool(approval.tool, approval.args, { site, turnId: tid, session });
    safeAudit(approval.tool, approval.args, result, { site, turnId: tid, session }, true);
    conv.messages.push({ role: 'tool', tool_call_id: approval.toolCallId, name: approval.tool, content: result.content, at: Date.now() });
    if (!conv.appliedDiffs) conv.appliedDiffs = [];
    if (result.diff) conv.appliedDiffs.push({ path: approval.args.path, diff: result.diff, at: Date.now() });
  }
  saveConversation(state.conv);
  return continueTurn(state);
}

/** Hide tool plumbing from the chat bubbles, keep it for context. */
function visibleMessages(messages) {
  return messages
    .filter(m => m.role === 'user' || m.role === 'assistant')
    .map(m => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : ''),
      at: m.at,
      hasTools: Boolean(m.tool_calls?.length),
    }));
}

/* --------------------------------------------------------------- snapshots */

export function listSnapshots(siteId) {
  const dir = path.join(SNAPSHOTS, siteId);
  let turns = [];
  try { turns = fs.readdirSync(dir); } catch { return []; }
  const rows = [];
  for (const turn of turns) {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(turnDir({ id: siteId }, turn), 'manifest.json'), 'utf8'));
      rows.push({ turnId: turn, createdAt: manifest.createdAt, files: manifest.files });
    } catch { /* skip */ }
  }
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

export function rollback(siteId, turnId) {
  const site = cfg.site(siteId);
  if (!site) throw Object.assign(new Error('site not found'), { code: 'site.not_found' });
  const result = rollbackTurn(site, turnId);
  audit('ai.rollback', { site: site.name, turnId, files: result.restored }, null);
  return result;
}

export { pending };
