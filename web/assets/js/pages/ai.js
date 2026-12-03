/** AI builder: config, chat with approvals, templates, snapshots. */
import { api, toast, errorText, icon, escapeHtml, fmtTime, confirmDialog, modal, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  let sites = [];
  try { sites = (await api.get('/api/sites')).sites || []; } catch { /* none */ }
  let siteId = ctx.query.site || (sites[0]?.id || '');
  let conversationId = null;

  root.innerHTML = `
    <div class="page-head">
      <div><h1>${t('ai.title')}</h1><p>${t('ai.subtitle')}</p></div>
      <div class="spacer"></div>
      <div class="page-actions">
        <select id="ai-site" class="select" style="max-width:200px">${sites.map(s => `<option value="${s.id}" ${s.id === siteId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}</select>
        <button class="btn btn-sm" id="ai-cfg">${icon('cog')}<span>${t('ai.config')}</span></button>
      </div>
    </div>
    <div class="ai-layout">
      <div class="ai-side card">
        <div class="card-pad">
          <div class="row" style="margin-bottom:12px"><span class="section-title" style="margin:0;flex:1">${t('ai.templates')}</span></div>
          <div id="ai-templates" class="tpl-grid"></div>
          <hr class="hr">
          <div class="row" style="margin-bottom:10px"><span class="section-title" style="margin:0;flex:1">${t('ai.conversations')}</span>
            <button class="icon-btn" id="ai-new-chat" title="${t('ai.newChat')}">${icon('plus')}</button></div>
          <div id="ai-convs" class="conv-list"></div>
          <hr class="hr">
          <button class="btn btn-sm btn-block" id="ai-snapshots">${icon('archive')}<span>${t('ai.snapshots')}</span></button>
        </div>
      </div>
      <div class="ai-main card">
        <div id="ai-messages" class="ai-messages">
          <div class="empty">${icon('sparkles', 'ic-lg')}<h3>${t('ai.title')}</h3><p id="ai-greeting">${t('ai.subtitle')}</p></div>
        </div>
        <div id="ai-approvals"></div>
        <form id="ai-form" class="ai-inputbar">
          <textarea id="ai-input" class="ai-input" rows="1" placeholder="${t('ai.chatPlaceholder')}"></textarea>
          <button class="btn btn-primary" id="ai-send" type="submit">${icon('send')}<span>${t('ai.send')}</span></button>
        </form>
      </div>
    </div>`;

  const messagesEl = root.querySelector('#ai-messages');
  const approvalsEl = root.querySelector('#ai-approvals');
  const input = root.querySelector('#ai-input');
  const body = root.querySelector('#ai-input');

  let permission = null;
  let config = null;
  try { config = await api.get('/api/ai/config'); } catch { /* ignore */ }
  try { permission = await api.get('/api/ai/permission'); } catch { /* ignore */ }

  root.querySelector('#ai-site').addEventListener('change', e => { siteId = e.target.value; conversationId = null; messagesEl.innerHTML = greeting(); loadConversations(); });
  root.querySelector('#ai-cfg').addEventListener('click', openConfig);
  root.querySelector('#ai-new-chat').addEventListener('click', () => { conversationId = null; messagesEl.innerHTML = greeting(); });
  root.querySelector('#ai-snapshots').addEventListener('click', openSnapshots);

  await loadTemplates();
  await loadConversations();

  /* ------------------------------------------------------------- config */

  async function openConfig() {
    const cfgData = await api.get('/api/ai/config');
    const ref = modal({
      title: t('ai.config'), wide: true,
      body: `
        <div class="grid cols-2">
          <label class="field"><span>${t('ai.baseUrl')}</span><input id="cf-base" class="input" value="${escapeHtml(cfgData.baseUrl)}"></label>
          <label class="field"><span>${t('ai.model')}</span><input id="cf-model" class="input" value="${escapeHtml(cfgData.model)}"></label>
        </div>
        <label class="field"><span>${t('ai.apiKey')}</span><input id="cf-key" class="input" type="password" placeholder="${cfgData.keySet ? escapeHtml(cfgData.keyPreview) : 'sk-...'}"></label>
        <div class="pill-row" style="margin-bottom:14px">${cfgData.presets.map(p => `<button type="button" class="btn btn-sm" data-preset="${p.id}" data-base="${escapeHtml(p.baseUrl)}" data-model="${escapeHtml(p.model)}">${escapeHtml(p.label)}</button>`).join('')}</div>
        <div class="grid cols-2">
          <label class="field"><span>${t('ai.permission')}</span>
            <select id="cf-perm" class="select"><option value="confirm" ${cfgData.permission.mode === 'confirm' ? 'selected' : ''}>${t('ai.permConfirm')}</option><option value="allow_all" ${cfgData.permission.mode === 'allow_all' ? 'selected' : ''}>${t('ai.permAllow')}</option></select></label>
          <label class="field"><span>${t('backup.keep')} (${t('ai.snapshots')})</span><input id="cf-keep" class="input" type="number" value="${cfgData.snapshotKeep}"></label>
        </div>
        <div id="cf-test-msg" class="muted" style="font-size:12.5px"></div>`,
      actions: [
        { label: t('ai.test'), className: 'btn-ghost', keepOpen: true, onClick: async ({ mask }) => {
          const msg = mask.querySelector('#cf-test-msg');
          msg.innerHTML = '<span class="spinner"></span>';
          try {
            await api.post('/api/ai/config', { baseUrl: mask.querySelector('#cf-base').value.trim(), model: mask.querySelector('#cf-model').value.trim(), key: mask.querySelector('#cf-key').value || undefined });
            const r = await api.post('/api/ai/test');
            msg.innerHTML = `<span class="badge ok">OK</span> ${r.models?.length || 0} models`;
          } catch (err) { msg.innerHTML = `<span class="badge danger">${escapeHtml(errorText(err))}</span>`; }
          return false;
        } },
        { label: t('common.save'), className: 'btn-primary', onClick: async ({ mask, close }) => {
          try {
            await api.post('/api/ai/config', {
              baseUrl: mask.querySelector('#cf-base').value.trim(),
              model: mask.querySelector('#cf-model').value.trim(),
              key: mask.querySelector('#cf-key').value || undefined,
              snapshotKeep: Number(mask.querySelector('#cf-keep').value),
            });
            await api.post('/api/ai/permission', { mode: mask.querySelector('#cf-perm').value, minutes: 60 });
            toast(t('common.saved'), 'ok'); close(); load();
          } catch (err) { toast(errorText(err), 'err'); return false; }
        } },
      ],
    });
    ref.mask.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => {
      ref.mask.querySelector('#cf-base').value = btn.dataset.base;
      ref.mask.querySelector('#cf-model').value = btn.dataset.model;
    }));
  }

  /* ---------------------------------------------------------- templates */

  async function loadTemplates() {
    try {
      const data = await api.get('/api/ai/templates');
      const el = root.querySelector('#ai-templates');
      el.innerHTML = (data.templates || []).slice(0, 6).map(tpl => `<button class="tpl" data-tpl="${tpl.id}">${icon(tpl.icon)}<span>${escapeHtml(tpl.title[localLang()] || tpl.title.zh)}</span></button>`).join('');
      el.querySelectorAll('[data-tpl]').forEach(btn => btn.addEventListener('click', () => useTemplate(btn.dataset.tpl, data.templates)));
    } catch { /* ignore */ }
  }

  function useTemplate(id, templates) {
    const tpl = templates.find(x => x.id === id);
    if (!tpl) return;
    input.value = tpl.prompt[localLang()] || tpl.prompt.zh;
    input.focus();
    autoGrow();
  }

  /* ------------------------------------------------------------- chats */

  async function loadConversations() {
    const el = root.querySelector('#ai-convs');
    try {
      const data = await api.get('/api/ai/conversations', { query: { siteId } });
      if (!data.conversations.length) { el.innerHTML = `<div class="muted" style="font-size:12px">${t('common.noData')}</div>`; return; }
      el.innerHTML = data.conversations.map(c => `<div class="conv ${c.id === conversationId ? 'active' : ''}" data-conv="${c.id}">
        <span>${escapeHtml(c.title)}</span><button class="icon-btn" data-del="${c.id}">${icon('trash')}</button></div>`).join('');
      el.querySelectorAll('.conv').forEach(row => row.addEventListener('click', e => {
        if (e.target.closest('[data-del]')) return;
        openConversation(row.dataset.conv);
      }));
      el.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async e => {
        e.stopPropagation();
        try { await api.del(`/api/ai/conversations/${siteId}/${btn.dataset.del}`); await loadConversations(); } catch (err) { toast(errorText(err), 'err'); }
      }));
    } catch { /* ignore */ }
  }

  async function openConversation(id) {
    conversationId = id;
    const conv = await api.get(`/api/ai/conversations/${siteId}/${id}`);
    messagesEl.innerHTML = '';
    (conv.messages || []).filter(m => m.role === 'user' || m.role === 'assistant').forEach(m => {
      const text = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') : '');
      appendBubble(m.role, text);
    });
    loadConversations();
  }

  /* -------------------------------------------------------------- chat */

  function greeting() {
    return `<div class="empty">${icon('sparkles', 'ic-lg')}<h3>${t('ai.title')}</h3><p>${t('ai.subtitle')}</p></div>`;
  }

  function appendBubble(role, text, extra = '') {
    const existingEmpty = messagesEl.querySelector('.empty');
    if (existingEmpty) existingEmpty.remove();
    const el = document.createElement('div');
    el.className = `bubble ${role}`;
    el.innerHTML = `<div class="bubble-avatar">${role === 'user' ? icon('user') : icon('sparkles')}</div>
      <div class="bubble-body"><div class="bubble-text">${formatText(text)}</div>${extra}</div>`;
    messagesEl.appendChild(el);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return el;
  }

  function formatText(text) {
    let html = escapeHtml(text || '');
    html = html.replace(/```([\s\S]*?)```/g, (_, code) => `<pre class="code" style="margin:8px 0">${code}</pre>`);
    html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  function appendThinking() {
    const el = document.createElement('div');
    el.className = 'bubble assistant thinking';
    el.innerHTML = `<div class="bubble-avatar">${icon('sparkles')}</div><div class="bubble-body"><span class="spinner"></span> ${t('ai.thinking')}</div>`;
    messagesEl.appendChild(el);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return el;
  }

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    if (!siteId) { toast(t('ai.noSite'), 'warn'); return; }
    if (!config || !config.keySet) { toast(t('ai.notConfigured'), 'warn'); openConfig(); return; }

    appendBubble('user', text);
    input.value = ''; autoGrow();
    const thinking = appendThinking();
    approvalsEl.innerHTML = '';

    try {
      const result = await api.post('/api/ai/chat', { siteId, conversationId, message: text });
      thinking.remove();
      conversationId = result.conversationId;
      renderResult(result);
      loadConversations();
    } catch (err) {
      thinking.remove();
      appendBubble('assistant', `⚠️ ${errorText(err)}`);
    }
  }

  function renderResult(result) {
    // Render only new assistant messages since last render: simplest is to
    // render the final assistant text; tool approvals handled separately.
    const msgs = result.messages || [];
    const last = msgs[msgs.length - 1];
    if (last && last.role === 'assistant') appendBubble('assistant', last.content || '');
    if (result.status === 'awaiting_approval') renderApprovals(result);
  }

  function renderApprovals(result) {
    const approvals = result.approvals || [];
    if (!approvals.length) return;
    approvalsEl.innerHTML = `<div class="approval-box">
      <div class="row" style="margin-bottom:10px">${icon('alert')}<b>${t('ai.approvalNeeded')}</b></div>
      ${approvals.map(a => approvalCard(a)).join('')}
      <div class="row" style="gap:8px;margin-top:12px">
        <button class="btn btn-sm btn-primary" id="ap-all">${t('ai.approve')} (${approvals.length})</button>
        <button class="btn btn-sm" id="ap-deny">${t('ai.deny')}</button>
      </div></div>`;
    approvalsEl.querySelector('#ap-all').addEventListener('click', () => resolveApprovals(result.turnId, approvals, true));
    approvalsEl.querySelector('#ap-deny').addEventListener('click', () => resolveApprovals(result.turnId, approvals, false));
  }

  function approvalCard(a) {
    const p = a.preview || {};
    let detail = '';
    if (p.type === 'diff') {
      detail = `<div class="diff"><div class="diff-title mono">${escapeHtml(p.path)}</div><pre class="code" style="max-height:220px">${escapeHtml(simpleDiff(p.old, p.new))}</pre></div>`;
    } else if (p.type === 'delete') detail = `<div class="mono">${escapeHtml(p.path)}</div>`;
    else if (p.type === 'sql') detail = `<pre class="code">${escapeHtml(p.sql)}</pre>`;
    else if (p.type === 'nginx') detail = `<pre class="code">${escapeHtml(p.extra)}</pre>`;
    else detail = `<pre class="code">${escapeHtml(JSON.stringify(a.args, null, 2))}</pre>`;
    return `<div class="approval-card"><div class="row" style="margin-bottom:8px"><span class="badge info">${escapeHtml(a.tool)}</span></div>${detail}</div>`;
  }

  function simpleDiff(oldText, newText) {
    const a = String(oldText || '').split('\n');
    const b = String(newText || '').split('\n');
    const out = [];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
      if (a[i] === b[i]) { out.push('  ' + (a[i] ?? '')); continue; }
      if (a[i] !== undefined) out.push('- ' + a[i]);
      if (b[i] !== undefined) out.push('+ ' + b[i]);
    }
    return out.slice(0, 300).join('\n');
  }

  async function resolveApprovals(turnId, approvals, approve) {
    const decisions = {};
    approvals.forEach(a => { decisions[a.toolCallId] = approve; });
    approvalsEl.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
    try {
      const result = await api.post('/api/ai/approve', { turnId, decisions });
      approvalsEl.innerHTML = '';
      renderResult(result);
    } catch (err) { approvalsEl.innerHTML = ''; toast(errorText(err), 'err'); }
  }

  async function openSnapshots() {
    try {
      const data = await api.get('/api/ai/snapshots', { query: { siteId } });
      const rows = (data.snapshots || []).map(s => `<tr><td class="mono" style="font-size:12px">${escapeHtml(s.turnId)}</td><td class="muted">${fmtTime(s.createdAt)}</td>
        <td class="muted">${(s.files || []).length} files</td>
        <td style="text-align:right"><button class="btn btn-sm" data-rb="${escapeHtml(s.turnId)}">${t('ai.rollback')}</button></td></tr>`).join('');
      const ref = modal({ title: t('ai.snapshots'), wide: true,
        body: rows ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Turn</th><th>${t('common.time')}</th><th>${t('common.units')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : emptyState('archive', t('common.noData')),
        actions: [{ label: t('common.close'), className: 'btn-ghost' }] });
      ref.mask.querySelectorAll('[data-rb]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await confirmDialog(t('ai.rollback') + '?', { danger: true }))) return;
        try { const r = await api.post('/api/ai/rollback', { siteId, turnId: btn.dataset.rb }); toast(`${t('ai.rollback')}: ${r.restored.length}`, 'ok'); }
        catch (err) { toast(errorText(err), 'err'); }
      }));
    } catch (err) { toast(errorText(err), 'err'); }
  }

  /* ------------------------------------------------------------- events */

  root.querySelector('#ai-form').addEventListener('submit', e => { e.preventDefault(); send(); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  input.addEventListener('input', autoGrow);
  function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(200, input.scrollHeight) + 'px'; }

  function localLang() { return (localStorage.getItem('msweb_lang') || 'zh') === 'en' ? 'en' : 'zh'; }

  async function load() { /* re-render not needed for chat */ }
}
