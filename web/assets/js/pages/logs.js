/** Logs: live SSE stream per channel + audit log. */
import { api, toast, errorText, icon, escapeHtml, fmtTime } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  let tab = ctx.query.tab || 'stream';
  root.innerHTML = `<div class="page-head"><div><h1>${t('logs.title')}</h1><p>${t('logs.subtitle')}</p></div><div class="spacer"></div><div id="logs-actions" class="page-actions"></div></div><div id="logs-body"></div>`;
  const body = root.querySelector('#logs-body');
  let meta = { channels: [] };
  try { meta = await api.get('/api/logs/meta'); } catch { /* ignore */ }

  let channel = ctx.query.channel || 'app';
  let stream = null;
  let autoscroll = true;

  root.querySelector('#logs-actions').innerHTML = `
    <button class="btn btn-sm" id="lg-clear">${icon('trash')}<span>${t('logs.clear')}</span></button>
    <button class="btn btn-sm" id="lg-export">${icon('download')}<span>${t('logs.export')}</span></button>`;

  root.querySelector('#lg-clear').addEventListener('click', async () => {
    try { await api.post('/api/logs/clear', { channels: [channel] }); document.querySelector('#log-view').innerHTML = ''; } catch (err) { toast(errorText(err), 'err'); }
  });
  root.querySelector('#lg-export').addEventListener('click', () => window.open(`/api/logs/export?channels=${encodeURIComponent(channel)}`, '_blank'));

  body.innerHTML = `
    <div class="tabs">
      <button data-tab="stream" class="${tab === 'stream' ? 'active' : ''}">${t('logs.title')}</button>
      <button data-tab="audit" class="${tab === 'audit' ? 'active' : ''}">${t('logs.audit')}</button>
    </div>
    <div id="logs-tab"></div>`;
  body.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
    tab = b.dataset.tab;
    body.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
    stopStream();
    if (tab === 'stream') renderStream(); else renderAudit();
  }));

  function stopStream() { if (stream) { try { stream.close(); } catch { /* ignore */ } stream = null; } }
  ctx.setCleanup(stopStream);

  function renderStream() {
    const tabEl = body.querySelector('#logs-tab');
    tabEl.innerHTML = `
      <div class="toolbar">
        <div class="pill-row" id="ch-chips">${(meta.channels || []).map(c => `<button class="btn btn-sm ${c.name === channel ? 'btn-primary' : ''}" data-ch="${c.name}">${escapeHtml(c.name)}${c.count ? ` <span class="badge">${c.count}</span>` : ''}</button>`).join('')}</div>
        <label class="switch right"><input type="checkbox" id="lg-auto" checked><span class="track"></span><span>${t('logs.autoScroll')}</span></label>
      </div>
      <div id="log-view" class="code" style="height:calc(100vh - 300px);overflow:auto;white-space:pre-wrap;word-break:break-word"></div>`;
    tabEl.querySelectorAll('[data-ch]').forEach(btn => btn.addEventListener('click', () => { channel = btn.dataset.ch; stopStream(); renderStream(); }));
    tabEl.querySelector('#lg-auto').addEventListener('change', e => { autoscroll = e.target.checked; });
    loadHistory();
  }

  async function loadHistory() {
    const view = body.querySelector('#log-view');
    if (!view) return;
    try {
      const data = await api.get('/api/logs/history', { query: { channels: channel, limit: 300 } });
      view.innerHTML = '';
      (data.entries || []).forEach(appendLine);
      view.scrollTop = view.scrollHeight;
    } catch (err) { view.textContent = errorText(err); }
    startStream();
  }

  function appendLine(entry) {
    const view = body.querySelector('#log-view');
    if (!view) return;
    const color = entry.level === 'error' ? '#fca5a5' : entry.level === 'warn' ? '#fcd34d' : entry.level === 'debug' ? '#8b95a7' : '#c9d1e0';
    const line = document.createElement('div');
    line.style.color = color;
    line.textContent = `${new Date(entry.ts).toLocaleTimeString()} [${entry.level}] ${entry.text}`;
    view.appendChild(line);
    while (view.childNodes.length > 600) view.removeChild(view.firstChild);
    if (autoscroll) view.scrollTop = view.scrollHeight;
  }

  function startStream() {
    try {
      const es = new EventSource(`/api/logs/stream?channels=${encodeURIComponent(channel)}`);
      es.addEventListener('log', ev => { try { appendLine(JSON.parse(ev.data)); } catch { /* ignore */ } });
      stream = es;
    } catch { /* ignore */ }
  }

  async function renderAudit() {
    const tabEl = body.querySelector('#logs-tab');
    tabEl.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
    try {
      const data = await api.get('/api/logs/audit', { query: { limit: 200 } });
      const rows = (data.entries || []).map(e => `<tr><td class="muted" style="font-size:12px">${fmtTime(e.ts)}</td><td>${escapeHtml(e.actor?.username || '—')}</td><td><span class="badge">${escapeHtml(e.action)}</span></td><td class="mono" style="font-size:11.5px;max-width:420px;overflow:hidden;text-overflow:ellipsis">${escapeHtml(JSON.stringify(e.detail || {}))}</td></tr>`).join('');
      tabEl.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.time')}</th><th>${t('nav.account')}</th><th>Action</th><th>Detail</th></tr></thead><tbody>${rows || `<tr><td colspan="4" class="muted">${t('common.noData')}</td></tr>`}</tbody></table></div>`;
    } catch (err) { tabEl.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; }
  }

  if (tab === 'stream') renderStream(); else renderAudit();
}
