/** FRP: provider token → fetch tunnels → toggle → start frpc. */
import { api, toast, errorText, icon, escapeHtml, statusBadge, confirmDialog, modal, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('frp.title')}</h1><p>${t('frp.subtitle')}</p></div><div class="spacer"></div><div id="frp-head" class="page-actions"></div></div><div id="frp-body"></div>`;
  const body = root.querySelector('#frp-body');

  async function load() {
    let st;
    try { st = await api.get('/api/frp/status'); } catch (err) { body.innerHTML = `<div class="card card-pad muted">${escapeHtml(errorText(err))}</div>`; return; }
    root.querySelector('#frp-head').innerHTML = `
      ${statusBadge(st.process?.state)}
      <button class="btn btn-sm" id="frp-start" ${st.binary ? '' : 'disabled'}>${icon('play')}<span>${t('frp.start')}</span></button>
      <button class="btn btn-sm" id="frp-stop">${icon('stop')}<span>${t('frp.stop')}</span></button>
      <button class="btn btn-sm" id="frp-restart">${icon('restart')}<span>${t('common.restart')}</span></button>`;

    root.querySelector('#frp-start')?.addEventListener('click', () => act('start'));
    root.querySelector('#frp-stop')?.addEventListener('click', () => act('stop'));
    root.querySelector('#frp-restart')?.addEventListener('click', () => act('restart'));

    const tunnels = st.tunnels || [];
    body.innerHTML = `
      <div class="grid cols-2" style="align-items:start;margin-bottom:16px">
        <div class="card card-pad">
          <div class="section-title">${icon('plug')}<span>${t('frp.provider')}</span></div>
          <label class="field"><span>${t('frp.provider')}</span>
            <select id="p-select" class="select">${st.providers.map(p => `<option value="${p.id}" ${p.id === st.provider ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('')}</select></label>
          <label class="field"><span>${t('frp.token')}</span><input id="p-token" class="input" type="password" placeholder="${st.tokenSet ? escapeHtml(st.tokenPreview) : ''}"></label>
          <div class="grid cols-2">
            <label class="field"><span>${t('frp.server')}</span><input id="p-server" class="input" value="${escapeHtml(st.server || '')}"></label>
            <label class="field"><span>${t('frp.serverPort')}</span><input id="p-port" class="input" type="number" value="${st.serverPort}"></label>
          </div>
          <div class="row" style="gap:8px;margin-top:6px">
            <button class="btn btn-sm btn-primary" id="p-save">${icon('check')}<span>${t('common.save')}</span></button>
            <button class="btn btn-sm" id="p-fetch">${icon('refresh')}<span>${t('frp.fetch')}</span></button>
            <button class="btn btn-sm" id="p-precheck">${icon('stethoscope')}<span>${t('frp.precheck')}</span></button>
          </div>
        </div>
        <div class="card card-pad">
          <div class="section-title">${icon('logs')}<span>${t('frp.config')}</span>
            <span class="spacer"></span>
            <button class="btn btn-sm" id="c-import">${t('frp.import')}</button>
            <button class="btn btn-sm" id="c-export">${t('frp.export')}</button>
            <button class="btn btn-sm" id="c-validate">${t('frp.validate')}</button>
          </div>
          <div id="frp-validation" class="muted" style="font-size:12.5px"></div>
        </div>
      </div>
      <div class="card">
        <div class="card-pad">
          <div class="section-title">${icon('plug')}<span>${t('frp.tunnels')}</span>
            <span class="spacer"></span><span class="badge">${tunnels.filter(x => x.enabled).length}/${tunnels.length}</span></div>
          ${tunnels.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.enable')}</th><th>${t('common.name')}</th><th>${t('frp.type')}</th><th>${t('frp.localPort')}</th><th>${t('frp.remotePort')}/${t('frp.domain')}</th></tr></thead>
            <tbody>${tunnels.map(tn => `<tr>
              <td><label class="switch"><input type="checkbox" data-tn="${escapeHtml(tn.name)}" ${tn.enabled ? 'checked' : ''}><span class="track"></span></label></td>
              <td class="mono">${escapeHtml(tn.name)}</td><td><span class="badge">${escapeHtml(tn.type)}</span></td>
              <td>127.0.0.1:${tn.localPort}</td>
              <td class="muted">${tn.remotePort ? ':' + tn.remotePort : ''}${tn.domains?.length ? ' ' + escapeHtml(tn.domains.join(', ')) : ''}${tn.subdomain ? ' ' + escapeHtml(tn.subdomain) : ''}</td>
            </tr>`).join('')}</tbody></table></div>` : emptyState('plug', t('frp.noTunnels'))}
        </div>
      </div>`;

    const renderValidation = () => {
      const v = st.validation || { ok: true, problems: [] };
      root.querySelector('#frp-validation').innerHTML = v.ok ? `<span class="badge ok">OK</span> ${t('frp.config')}` : `<span class="badge danger">${escapeHtml((v.problems || []).join('; '))}</span>`;
    };
    renderValidation();

    body.querySelectorAll('[data-tn]').forEach(cb => cb.addEventListener('change', async () => {
      try { await api.post(`/api/frp/tunnels/${encodeURIComponent(cb.dataset.tn)}/toggle`, {}); await load(); }
      catch (err) { toast(errorText(err), 'err'); }
    }));
    body.querySelector('#p-select').addEventListener('change', async e => { try { await api.post('/api/frp/provider', { provider: e.target.value }); } catch (err) { toast(errorText(err), 'err'); } });
    body.querySelector('#p-save').addEventListener('click', async () => {
      try {
        await api.post('/api/frp/credentials', {
          token: body.querySelector('#p-token').value || undefined,
          server: body.querySelector('#p-server').value.trim(),
          serverPort: Number(body.querySelector('#p-port').value),
        });
        toast(t('common.saved'), 'ok'); await load();
      } catch (err) { toast(errorText(err), 'err'); }
    });
    body.querySelector('#p-fetch').addEventListener('click', async () => {
      const btn = body.querySelector('#p-fetch'); btn.disabled = true;
      try {
        await api.post('/api/frp/credentials', { token: body.querySelector('#p-token').value || undefined });
        const r = await api.post('/api/frp/fetch', {});
        toast(`${t('frp.tunnels')}: ${r.tunnels.length}`, 'ok'); await load();
      } catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
    });
    body.querySelector('#p-precheck').addEventListener('click', async () => {
      try {
        const r = await api.get('/api/frp/precheck');
        modal({ title: t('frp.precheck'), body: `<div>${r.results.map(x => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-soft)"><span>${x.ok ? '<span class="dot ok"></span>' : '<span class="dot danger"></span>'} ${escapeHtml(x.key)}</span><span class="muted mono" style="font-size:12px">${escapeHtml(x.detail || '')}</span></div>`).join('')}</div>`, actions: [{ label: t('common.close'), className: 'btn-ghost' }] });
      } catch (err) { toast(errorText(err), 'err'); }
    });
    body.querySelector('#c-export').addEventListener('click', () => window.open('/api/frp/export', '_blank'));
    body.querySelector('#c-validate').addEventListener('click', async () => {
      try { const r = await api.post('/api/frp/validate'); toast(r.ok && r.binary?.ok ? 'OK' : (r.problems?.join('; ') || r.binary?.reason || 'check failed'), r.ok ? 'ok' : 'warn'); }
      catch (err) { toast(errorText(err), 'err'); }
    });
    body.querySelector('#c-import').addEventListener('click', () => {
      modal({
        title: t('frp.import'),
        body: `<textarea id="imp-txt" class="textarea" style="min-height:240px" placeholder="serverAddr = ..."></textarea>`,
        actions: [
          { label: t('common.cancel'), className: 'btn-ghost' },
          { label: t('frp.import'), className: 'btn-primary', onClick: async ({ mask, close }) => {
            try { await api.post('/api/frp/config', { content: mask.querySelector('#imp-txt').value }); toast(t('common.saved'), 'ok'); close(); await load(); }
            catch (err) { toast(errorText(err), 'err'); return false; }
          } },
        ],
      });
    });
  }

  async function act(action) {
    try { await api.post(`/api/frp/${action}`); toast(t('common.saved'), 'ok'); await load(); }
    catch (err) { toast(errorText(err), 'err'); }
  }

  await load();
}
