/**
 * AI assistant API: config, chat, approvals, conversations, snapshots,
 * templates and the global permission switch.
 */
import { GET, POST, DELETE, bad, notFound } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import * as agent from '../ai/agent.mjs';
import { TEMPLATES, templateFor } from '../ai/prompts.mjs';

GET('/api/ai/config', async () => ({
  baseUrl: cfg.get('ai.baseUrl', ''),
  model: cfg.get('ai.model', ''),
  temperature: Number(cfg.get('ai.temperature', 0.3)),
  maxTokens: Number(cfg.get('ai.maxTokens', 4096)),
  timeoutMs: Number(cfg.get('ai.timeoutMs', 180000)),
  keySet: cfg.hasSecret('aiKey'),
  keyPreview: cfg.secretSummary().aiKey.preview,
  snapshotKeep: Number(cfg.get('ai.snapshotKeep', 20)),
  permission: agent.permissionState(),
  presets: [
    { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    { id: 'moonshot', label: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
    { id: 'dashscope', label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    { id: 'ollama', label: 'Ollama (本地)', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b' },
  ],
}));

POST('/api/ai/config', async ctx => {
  const body = await ctx.json_body();
  for (const key of ['baseUrl', 'model']) {
    if (body[key] !== undefined) cfg.set(`ai.${key}`, String(body[key]).trim());
  }
  for (const key of ['temperature', 'maxTokens', 'timeoutMs', 'snapshotKeep']) {
    if (body[key] !== undefined) cfg.set(`ai.${key}`, Number(body[key]));
  }
  if (body.key !== undefined) cfg.setSecret('aiKey', String(body.key).trim());
  cfg.save();
  audit('ai.config', { baseUrl: cfg.get('ai.baseUrl'), model: cfg.get('ai.model'), keySet: cfg.hasSecret('aiKey') }, ctx.session);
  return { ok: true, keySet: cfg.hasSecret('aiKey') };
}, { role: 'admin' });

POST('/api/ai/test', async () => agent.testConnection());

GET('/api/ai/models', async () => ({ models: await agent.fetchModels() }));

GET('/api/ai/templates', async () => ({ templates: TEMPLATES }));

GET('/api/ai/templates/:id', async ctx => {
  const template = templateFor(ctx.params.id, ctx.lang);
  if (!template) throw notFound('error.route_not_found');
  return template;
});

POST('/api/ai/chat', async ctx => {
  const body = await ctx.json_body();
  const siteId = String(body.siteId || '');
  if (!siteId) throw bad('error.bad_request');
  const result = await agent.runTurn({
    siteId,
    conversationId: body.conversationId || null,
    userText: String(body.message || ''),
    images: Array.isArray(body.images) ? body.images : [],
    lang: ctx.lang,
    session: ctx.session,
  });
  return result;
}, { role: 'admin', csrf: true });

POST('/api/ai/approve', async ctx => {
  const body = await ctx.json_body();
  const result = await agent.resolveApprovals(String(body.turnId || ''), body.decisions || {}, ctx.session);
  return result;
}, { role: 'admin', csrf: true });

GET('/api/ai/conversations', async ctx => {
  const siteId = String(ctx.query.siteId || '');
  if (!siteId) throw bad('error.bad_request');
  return { conversations: agent.listConversations(siteId) };
});

GET('/api/ai/conversations/:siteId/:id', async ctx => {
  const conv = agent.loadConversation(ctx.params.siteId, ctx.params.id);
  if (!conv) throw notFound('error.route_not_found');
  return conv;
});

POST('/api/ai/conversations', async ctx => {
  const body = await ctx.json_body();
  if (!cfg.site(body.siteId)) throw notFound('site.not_found');
  return agent.newConversation(body.siteId, body.title);
}, { role: 'admin' });

DELETE('/api/ai/conversations/:siteId/:id', async ctx => {
  agent.deleteConversation(ctx.params.siteId, ctx.params.id);
  return { ok: true };
}, { role: 'admin' });

GET('/api/ai/snapshots', async ctx => {
  const siteId = String(ctx.query.siteId || '');
  if (!siteId) throw bad('error.bad_request');
  return { snapshots: agent.listSnapshots(siteId) };
});

POST('/api/ai/rollback', async ctx => {
  const body = await ctx.json_body();
  const result = agent.rollback(body.siteId, body.turnId);
  audit('ai.rollback_requested', { siteId: body.siteId, turnId: body.turnId, files: result.restored }, ctx.session);
  return result;
}, { role: 'admin' });

GET('/api/ai/permission', async () => agent.permissionState());

POST('/api/ai/permission', async ctx => {
  const body = await ctx.json_body();
  const state = agent.setPermission(body.mode === 'allow_all' ? 'allow_all' : 'confirm', body.minutes);
  audit('ai.permission', state, ctx.session);
  return state;
}, { role: 'admin' });
