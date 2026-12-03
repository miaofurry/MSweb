/** Sites: list, create/edit modal, per-site actions. */
import { api, toast, errorText, icon, confirmDialog, modal, escapeHtml, copyText, fmtTime } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `
    <div class="page-head">
      <div><h1>${t('sites.title')}</h1><p>${t('sites.subtitle')}</p></div>
      <div class="spacer"></div>
      <div class="page-actions">
        <button class="btn btn-sm" id="ca-btn">${icon('shield')}<span>${t('sites.caInstall')}</span></button>
        <button class="btn btn-primary btn-sm" id="new-site">${icon('plus')}<span>${t('sites.new')}</span></button>
      </div>
    </div>
    <div id="sites-body"></div>`;

  const body = root.querySelector('#sites-body');
  let cache = [];

  async function load() {
    body.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
    try {
      const data = await api.get('/api/sites');
      cache = data.sites || [];
      if (!cache.length) {
        body.innerHTML = `<div class="card">${emptySites()}</div>`;
        body.querySelector('#empty-new')?.addEventListener('click', () => openEditor(null));
        return;
      }
      body.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(340px,1fr))">${cache.map(siteCard).join('')}</div>`;
      bindCards();
    } catch (err) {
      body.innerHTML = `<div class="card card-pad"><p class="muted">${escapeHtml(errorText(err))}</p></div>`;
    }
  }

  function emptySites() {
    return `<div class="empty">${icon('globe', 'ic-lg')}<h3>${t('sites.empty')}</h3><p>${t('sites.emptyHint')}</p>
      <button class="btn btn-primary" id="empty-new">${icon('plus')}<span>${t('sites.new')}</span></button></div>`;
  }

  function siteCard(site) {
    const domain = site.domains?.[0] || site.name;
    const scheme = site.https ? 'https' : 'http';
    const portPart = [80, 443].includes(site.https ? site.sslPort : site.port) ? '' : `:${site.https ? site.sslPort : site.port}`;
    return `<div class="card site-card" data-id="${site.id}">
      <div class="card-pad">
        <div class="row" style="margin-bottom:12px">
          <div class="site-icon">${icon('globe')}</div>
          <div class="grow">
            <div style="font-weight:650;font-size:15px">${escapeHtml(site.name)}</div>
            <a class="muted" style="font-size:12px" href="${scheme}://${escapeHtml(domain)}${portPart}/" target="_blank" rel="noopener">${scheme}://${escapeHtml(domain)}${portPart}</a>
          </div>
          <span class="badge ${site.enabled ? 'ok' : ''}">${site.enabled ? t('common.enabled') : t('common.disabled')}</span>
        </div>
        <div class="pill-row" style="margin-bottom:14px">
          ${site.php ? `<span class="badge info">PHP ${escapeHtml(site.phpVersion || '')}</span>` : ''}
          ${site.https ? `<span class="badge ok">HTTPS</span>` : ''}
          ${site.spa ? `<span class="badge">SPA</span>` : ''}
          ${site.auth?.enabled ? `<span class="badge warn">${icon('lock', 'ic sm')} ${t('sites.auth')}</span>` : ''}
          <span class="badge">:${site.port}</span>
        </div>
        <div class="muted" style="font-size:12px;margin-bottom:14px">${escapeHtml(site.root)}</div>
        <div class="row wrap" style="gap:6px">
          <button class="btn btn-sm" data-act="files">${icon('folder')}<span>${t('nav.files')}</span></button>
          <button class="btn btn-sm" data-act="edit">${icon('edit')}<span>${t('common.edit')}</span></button>
          <button class="btn btn-sm" data-act="toggle">${icon(site.enabled ? 'stop' : 'play')}<span>${site.enabled ? t('common.disable') : t('common.enable')}</span></button>
          <button class="icon-btn" data-act="more" title="${t('common.actions')}">${icon('more')}</button>
        </div>
      </div>
    </div>`;
  }

  function bindCards() {
    body.querySelectorAll('.site-card').forEach(card => {
      const id = card.dataset.id;
      const site = cache.find(s => s.id === id);
      card.querySelector('[data-act="files"]').addEventListener('click', () => { location.hash = `#/files?site=${id}`; });
      card.querySelector('[data-act="edit"]').addEventListener('click', () => openEditor(site));
      card.querySelector('[data-act="toggle"]').addEventListener('click', async () => {
        try { await api.post(`/api/sites/${id}/toggle`, { enabled: !site.enabled }); await load(); toast(t('common.saved'), 'ok'); }
        catch (err) { toast(errorText(err), 'err'); }
      });
      card.querySelector('[data-act="more"]').addEventListener('click', e => { e.stopPropagation(); openMoreMenu(site, e.currentTarget); });
    });
  }

  function openMoreMenu(site, anchor) {
    const rect = anchor.getBoundingClientRect();
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.style.position = 'fixed';
    menu.style.top = `${rect.bottom + 6}px`;
    menu.style.left = `${Math.min(rect.left, window.innerWidth - 220)}px`;
    menu.style.zIndex = '80';
    menu.innerHTML = `
      <button data-m="check">${icon('stethoscope')}<span>${t('sites.check')}</span></button>
      <button data-m="cert">${icon('shield')}<span>${t('sites.genCert')}</span></button>
      <button data-m="hosts">${icon('edit')}<span>${t('sites.hosts')}</span></button>
      <button data-m="firewall">${icon('shield')}<span>${t('sites.firewall')}</span></button>
      <button data-m="backup">${icon('archive')}<span>${t('db.backup')}</span></button>
      <button data-m="delete" class="danger">${icon('trash')}<span>${t('common.delete')}</span></button>`;
    document.body.appendChild(menu);
    const close = () => menu.remove();
    setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
    menu.querySelectorAll('button').forEach(btn => btn.addEventListener('click', async () => {
      close();
      const act = btn.dataset.m;
      try {
        if (act === 'check') await healthCheck(site);
        else if (act === 'cert') await genCert(site);
        else if (act === 'hosts') { const r = await api.post(`/api/sites/${site.id}/hosts`); toast(r.ok ? t('common.saved') : (r.command || r.reason || ''), r.ok ? 'ok' : 'warn'); }
        else if (act === 'firewall') { const r = await api.post(`/api/sites/${site.id}/firewall`, { port: site.port }); toast(r.ok ? t('common.saved') : (r.command || r.reason || ''), r.ok ? 'ok' : 'warn'); }
        else if (act === 'backup') { const r = await api.post(`/api/sites/${site.id}/backup`); toast(`${t('db.backup')}: ${r.file}`, 'ok'); }
        else if (act === 'delete') await removeSite(site);
      } catch (err) { toast(errorText(err), 'err'); }
    }));
  }

  async function healthCheck(site) {
    const res = await api.get(`/api/sites/${site.id}/check`);
    const rows = (res.checks || []).map(c => `<div class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border-soft)">
      <span>${c.ok ? `<span class="dot ok"></span>` : `<span class="dot danger"></span>`} ${escapeHtml(c.key)}</span>
      <span class="muted mono" style="font-size:12px">${escapeHtml(String(c.detail || ''))}</span></div>`).join('');
    modal({ title: `${t('sites.check')} · ${site.name}`, body: `<div>${rows}</div>`, actions: [{ label: t('common.close'), className: 'btn-ghost' }] });
  }

  async function genCert(site) {
    try {
      const r = await api.post(`/api/sites/${site.id}/ssl/generate`, { useCa: true });
      toast(t('sites.genCert') + ' ✓', 'ok');
      await load();
    } catch (err) { toast(errorText(err), 'err'); }
  }

  function removeSite(site) {
    return new Promise(resolve => {
      const doDelete = async query => {
        try { await api.del(`/api/sites/${site.id}?deleteFiles=${query}`); toast(t('common.saved'), 'ok'); await load(); }
        catch (err) { toast(errorText(err), 'err'); }
        resolve();
      };
      modal({
        title: `${t('common.delete')} · ${site.name}`,
        body: `<p style="margin:0 0 12px">${t('common.confirmDelete')}</p>`,
        actions: [
          { label: t('common.cancel'), className: 'btn-ghost', onClick: () => resolve() },
          { label: t('common.delete'), className: 'btn-danger', onClick: () => doDelete('0') },
          { label: `${t('common.delete')} + ${t('sites.deleteFiles')}`, className: 'btn-danger', onClick: () => doDelete('1') },
        ],
        onClose: () => resolve(),
      });
    });
  }

  /* ------------------------------------------------------------- editor */

  async function openEditor(site) {
    const editing = Boolean(site);
    const s = site || { name: '', domains: [], port: 8080, php: false, https: false, spa: false, enabled: true, auth: { enabled: false } };
    const ref = modal({
      title: editing ? t('sites.edit') : t('sites.new'),
      wide: true,
      body: `
        <div class="grid cols-2">
          <label class="field"><span>${t('sites.name')} *</span><input id="f-name" class="input" value="${escapeHtml(s.name)}" placeholder="mysite"></label>
          <label class="field"><span>${t('sites.port')} *</span><input id="f-port" class="input" type="number" value="${s.port}" placeholder="8080"></label>
        </div>
        <label class="field"><span>${t('sites.domains')}</span><input id="f-domains" class="input" value="${escapeHtml((s.domains || []).join(', '))}" placeholder="example.com, www.example.com"></label>
        <div class="grid cols-2">
          <label class="field"><span>${t('sites.index')}</span><input id="f-index" class="input" value="${escapeHtml(s.index || 'index.html')}" placeholder="index.html"></label>
          <div class="field"><span>${t('common.type')}</span>
            <label class="switch" style="height:38px"><input type="checkbox" id="f-enabled" ${s.enabled ? 'checked' : ''}><span class="track"></span><span>${t('common.enable')}</span></label>
          </div>
        </div>
        <div class="grid cols-3">
          <label class="switch"><input type="checkbox" id="f-php" ${s.php ? 'checked' : ''}><span class="track"></span><span>${t('sites.php')}</span></label>
          <label class="switch"><input type="checkbox" id="f-https" ${s.https ? 'checked' : ''}><span class="track"></span><span>${t('sites.https')}</span></label>
          <label class="switch"><input type="checkbox" id="f-spa" ${s.spa ? 'checked' : ''}><span class="track"></span><span>${t('sites.spa')}</span></label>
        </div>
        <hr class="hr">
        <label class="switch"><input type="checkbox" id="f-auth" ${s.auth?.enabled ? 'checked' : ''}><span class="track"></span><span>${t('sites.auth')}</span></label>
        <div class="grid cols-2" id="auth-fields" style="margin-top:12px;display:${s.auth?.enabled ? 'grid' : 'none'}">
          <label class="field"><span>${t('sites.authUser')}</span><input id="f-auth-user" class="input" value="${escapeHtml(s.auth?.user || 'site')}"></label>
          <label class="field"><span>${t('sites.authPass')}</span><input id="f-auth-pass" class="input" type="password" placeholder="${editing ? '••••••' : ''}"></label>
        </div>
        <label class="field" style="margin-top:12px"><span>${t('sites.extra')}</span><textarea id="f-extra" class="textarea" placeholder="add_header X-Foo bar;">${escapeHtml(s.extra || '')}</textarea></label>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost' },
        { label: editing ? t('common.save') : t('sites.create'), className: 'btn-primary', onClick: async ({ mask, close }) => {
          const payload = {
            name: mask.querySelector('#f-name').value.trim(),
            port: Number(mask.querySelector('#f-port').value),
            domains: mask.querySelector('#f-domains').value.split(',').map(x => x.trim()).filter(Boolean),
            index: mask.querySelector('#f-index').value.trim(),
            enabled: mask.querySelector('#f-enabled').checked,
            php: mask.querySelector('#f-php').checked,
            https: mask.querySelector('#f-https').checked,
            spa: mask.querySelector('#f-spa').checked,
            extra: mask.querySelector('#f-extra').value,
            auth: {
              enabled: mask.querySelector('#f-auth').checked,
              user: mask.querySelector('#f-auth-user').value.trim(),
              password: mask.querySelector('#f-auth-pass').value || undefined,
            },
          };
          try {
            if (editing) await api.put(`/api/sites/${site.id}`, payload);
            else await api.post('/api/sites', payload);
            toast(t('common.saved'), 'ok');
            close();
            await load();
          } catch (err) { toast(errorText(err), 'err'); return false; }
        } },
      ],
    });
    const authToggle = ref.mask.querySelector('#f-auth');
    authToggle.addEventListener('change', () => {
      ref.mask.querySelector('#auth-fields').style.display = authToggle.checked ? 'grid' : 'none';
    });
  }

  root.querySelector('#new-site').addEventListener('click', () => openEditor(null));
  root.querySelector('#ca-btn').addEventListener('click', async () => {
    try {
      const ca = await api.get('/api/sites/ca');
      const r = await api.post('/api/sites/ca/install');
      modal({
        title: t('sites.caInstall'),
        body: `<p class="muted">${r.ok ? t('common.saved') : escapeHtml(r.reason || r.command || '')}</p>
          ${ca ? `<div class="code">${escapeHtml(JSON.stringify(ca, null, 2))}</div>` : ''}
          <p style="margin-top:12px"><a href="/api/sites/ca/download" class="btn btn-sm">${icon('download')}<span>${t('sites.caDownload')}</span></a></p>`,
        actions: [{ label: t('common.close'), className: 'btn-ghost' }],
      });
    } catch (err) { toast(errorText(err), 'err'); }
  });

  await load();
}
