/** Cloudflare Tunnel: quick or named tunnel, live public URL. */
import { api, toast, errorText, icon, escapeHtml, statusBadge, copyText, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('cf.title')}</h1><p>${t('cf.subtitle')}</p></div><div class="spacer"></div><div id="cf-head" class="page-actions"></div></div><div id="cf-body"></div>`;
  const body = root.querySelector('#cf-body');
  let logTimer = null;

  async function load() {
    let st;
    try { st = await api.get('/api/cloudflared/status'); } catch (err) { body.innerHTML = `<div class="card card-pad muted">${escapeHtml(errorText(err))}</div>`; return; }

    root.querySelector('#cf-head').innerHTML = `
      ${statusBadge(st.state)}
      <button class="btn btn-sm" id="cf-start" ${st.available ? '' : 'disabled'}>${icon('play')}<span>${t('cf.start')}</span></button>
      <button class="btn btn-sm" id="cf-stop">${icon('stop')}<span>${t('cf.stop')}</span></button>`;
    root.querySelector('#cf-start')?.addEventListener('click', () => act('start'));
    root.querySelector('#cf-stop')?.addEventListener('click', () => act('stop'));

    body.innerHTML = `
      ${!st.available ? `<div class="card card-pad" style="margin-bottom:16px"><div class="row"><span class="dot danger"></span><span>${t('cf.notInstalled')}</span><a class="right" href="${st.installHint || '#'}" target="_blank" rel="noopener">${t('common.learnMore')}</a></div></div>` : ''}
      <div class="grid cols-2" style="align-items:start;margin-bottom:16px">
        <div class="card card-pad">
          <div class="section-title">${icon('cloud')}<span>${t('cf.mode')}</span></div>
          <div class="seg" style="margin-bottom:16px">
            <button data-mode="quick" class="${st.mode === 'quick' ? 'active' : ''}">${t('cf.quick')}</button>
            <button data-mode="token" class="${st.mode === 'token' ? 'active' : ''}">${t('cf.token')}</button>
          </div>
          <label class="field"><span>${t('cf.hostname')}</span><input id="cf-host" class="input" value="${escapeHtml(st.hostname || '')}" placeholder="panel.example.com"></label>
          <label class="field" id="cf-token-field" style="display:${st.mode === 'token' ? 'grid' : 'none'}"><span>Token</span><input id="cf-token" class="input" type="password" placeholder="${st.tokenSet ? escapeHtml(st.tokenPreview) : t('cf.tokenPlaceholder')}"></label>
          <button class="btn btn-primary btn-sm" id="cf-save">${icon('check')}<span>${t('common.save')}</span></button>
          <div class="muted" style="font-size:12px;margin-top:12px">Target: <span class="mono">${escapeHtml(st.target || '')}</span></div>
        </div>
        <div class="card card-pad">
          <div class="section-title">${icon('globe')}<span>${t('cf.publicUrl')}</span></div>
          ${st.publicUrl ? `<div class="row" style="gap:8px"><input class="input mono" readonly value="${escapeHtml(st.publicUrl)}" id="cf-url"><button class="icon-btn" id="cf-copy">${icon('copy')}</button><a class="icon-btn" href="${escapeHtml(st.publicUrl)}" target="_blank" rel="noopener">${icon('external')}</a></div>`
            : `<p class="muted">${t('common.noData')}</p>`}
          <div class="code" id="cf-log" style="margin-top:14px;min-height:140px;max-height:260px;overflow:auto"></div>
        </div>
      </div>`;

    body.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => {
      body.querySelectorAll('[data-mode]').forEach(x => x.classList.toggle('active', x === b));
      body.querySelector('#cf-token-field').style.display = b.dataset.mode === 'token' ? 'grid' : 'none';
    }));
    body.querySelector('#cf-save').addEventListener('click', async () => {
      const mode = body.querySelector('[data-mode].active').dataset.mode;
      try {
        await api.post('/api/cloudflared/config', {
          mode,
          hostname: body.querySelector('#cf-host').value.trim(),
          token: body.querySelector('#cf-token').value || undefined,
        });
        toast(t('common.saved'), 'ok'); await load();
      } catch (err) { toast(errorText(err), 'err'); }
    });
    body.querySelector('#cf-copy')?.addEventListener('click', () => copyText(st.publicUrl));

    loadLogs();
  }

  async function loadLogs() {
    clearInterval(logTimer);
    const tick = async () => {
      try {
        const data = await api.get('/api/cloudflared/logs', { query: { limit: 120 } });
        const el = body.querySelector('#cf-log');
        if (!el) return;
        el.textContent = (data.entries || []).slice(-120).map(e => `${new Date(e.ts).toLocaleTimeString()} ${e.text}`).join('\n') || '(no output)';
        el.scrollTop = el.scrollHeight;
        if (data.publicUrl) { const u = body.querySelector('#cf-url'); if (!u) { /* refresh */ } }
      } catch { /* ignore */ }
    };
    tick();
    logTimer = setInterval(tick, 4000);
    ctx.setCleanup(() => clearInterval(logTimer));
  }

  async function act(action) {
    try { await api.post(`/api/cloudflared/${action}`); toast(t('common.saved'), 'ok'); await load(); }
    catch (err) { toast(errorText(err), 'err'); }
  }

  await load();
}
