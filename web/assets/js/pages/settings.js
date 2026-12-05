/** Settings: panel, component ports, general, data management, integrity. */
import { api, toast, errorText, icon, escapeHtml, confirmDialog, modal, promptDialog } from '../core.js';
import { t, getLang, setLang } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('set.title')}</h1><p>${t('set.subtitle')}</p></div></div><div id="set-body"></div>`;
  const body = root.querySelector('#set-body');
  let st = await api.get('/api/settings');

  body.innerHTML = `
    <div class="tabs">
      <button data-tab="panel" class="active">${t('set.panel')}</button>
      <button data-tab="components">${t('set.components')}</button>
      <button data-tab="downloads">${t('comp.tab')}</button>
      <button data-tab="general">${t('set.general')}</button>
      <button data-tab="data">${t('set.data')}</button>
    </div>
    <div id="set-tab"></div>`;
  const tabEl = body.querySelector('#set-tab');
  body.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
    body.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
    renderTab(b.dataset.tab);
  }));

  function renderTab(tab) {
    if (tab !== 'downloads') clearTimeout(downloadsTimer);
    if (tab === 'panel') return renderPanel();
    if (tab === 'components') return renderComponents();
    if (tab === 'downloads') return renderDownloads();
    if (tab === 'general') return renderGeneral();
    return renderData();
  }

  function renderPanel() {
    tabEl.innerHTML = `<div class="card card-pad" style="max-width:640px">
      <div class="grid cols-2">
        <label class="field"><span>${t('set.host')}</span>
          <select id="s-host" class="select"><option value="127.0.0.1" ${st.panel.host === '127.0.0.1' ? 'selected' : ''}>127.0.0.1</option><option value="0.0.0.0" ${st.panel.host === '0.0.0.0' ? 'selected' : ''}>0.0.0.0</option></select></label>
        <label class="field"><span>${t('set.port')}</span><input id="s-port" class="input" type="number" value="${st.panel.port}"></label>
      </div>
      <div class="grid cols-2">
        <label class="field"><span>${t('set.lang')}</span><select id="s-lang" class="select"><option value="zh" ${st.panel.lang === 'zh' ? 'selected' : ''}>中文</option><option value="en" ${st.panel.lang === 'en' ? 'selected' : ''}>English</option></select></label>
        <label class="field"><span>${t('set.theme')}</span><select id="s-theme" class="select"><option value="dark">Dark</option><option value="light">Light</option></select></label>
      </div>
      <label class="field"><span>${t('set.sessionHours')}</span><input id="s-session" class="input" type="number" value="${st.panel.sessionHours}"></label>
      <div class="row" style="gap:20px;margin:8px 0 16px">
        <label class="switch"><input type="checkbox" id="s-lan" ${st.panel.allowLan ? 'checked' : ''}><span class="track"></span><span>${t('set.allowLan')}</span></label>
        <label class="switch"><input type="checkbox" id="s-proxy" ${st.panel.trustProxy ? 'checked' : ''}><span class="track"></span><span>${t('set.trustProxy')}</span></label>
        <label class="switch"><input type="checkbox" id="s-autoopen" ${st.panel.autoOpen ? 'checked' : ''}><span class="track"></span><span>${t('set.autoOpen')}</span></label>
      </div>
      <button class="btn btn-primary btn-sm" id="s-panel-save">${icon('check')}<span>${t('common.save')}</span></button>
      <div id="s-panel-msg" class="muted" style="font-size:12.5px;margin-top:10px"></div>
    </div>`;
    tabEl.querySelector('#s-theme').value = document.documentElement.getAttribute('data-theme') || 'dark';
    tabEl.querySelector('#s-panel-save').addEventListener('click', async () => {
      try {
        const r = await api.put('/api/settings/panel', {
          host: tabEl.querySelector('#s-host').value,
          port: Number(tabEl.querySelector('#s-port').value),
          lang: tabEl.querySelector('#s-lang').value,
          theme: tabEl.querySelector('#s-theme').value,
          sessionHours: Number(tabEl.querySelector('#s-session').value),
          allowLan: tabEl.querySelector('#s-lan').checked,
          trustProxy: tabEl.querySelector('#s-proxy').checked,
          autoOpen: tabEl.querySelector('#s-autoopen').checked,
        });
        localStorage.setItem('msweb_theme', tabEl.querySelector('#s-theme').value);
        toast(t('common.saved'), 'ok');
        if (r.restartRequired) tabEl.querySelector('#s-panel-msg').textContent = t('set.restartRequired');
      } catch (err) { toast(errorText(err), 'err'); }
    });
  }

  function renderComponents() {
    tabEl.innerHTML = `<div class="card card-pad" style="max-width:640px">
      <div class="grid cols-2">
        <label class="field"><span>${t('set.nginxPort')}</span><input id="c-nginx" class="input" type="number" value="${st.components.nginx.port}"></label>
        <label class="field"><span>${t('set.nginxSslPort')}</span><input id="c-nginx-ssl" class="input" type="number" value="${st.components.nginx.sslPort}"></label>
        <label class="field"><span>${t('set.mysqlPort')}</span><input id="c-mysql" class="input" type="number" value="${st.components.mysql.port}"></label>
        <label class="field"><span>${t('set.redisPort')}</span><input id="c-redis" class="input" type="number" value="${st.components.redis.port}"></label>
        <label class="field"><span>${t('set.phpPort')}</span><input id="c-php" class="input" type="number" value="${st.components.php.port}"></label>
      </div>
      <button class="btn btn-primary btn-sm" id="c-save">${icon('check')}<span>${t('common.save')}</span></button>
      <div id="c-msg" class="muted" style="font-size:12.5px;margin-top:10px"></div>
    </div>`;
    tabEl.querySelector('#c-save').addEventListener('click', async () => {
      try {
        const r = await api.put('/api/settings/components', {
          nginx: { port: Number(tabEl.querySelector('#c-nginx').value), sslPort: Number(tabEl.querySelector('#c-nginx-ssl').value) },
          mysql: { port: Number(tabEl.querySelector('#c-mysql').value) },
          redis: { port: Number(tabEl.querySelector('#c-redis').value) },
          php: { port: Number(tabEl.querySelector('#c-php').value) },
        });
        toast(t('common.saved'), 'ok');
        if (r.restartRequired) tabEl.querySelector('#c-msg').textContent = t('set.restartRequired');
      } catch (err) { toast(errorText(err), 'err'); }
    });
  }

  /* ------------------------------------------------------- downloads (Lite) */

  let downloadsTimer = null;

  function fmtSize(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0; let v = Number(n);
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
  }

  async function renderDownloads() {
    clearTimeout(downloadsTimer);
    downloadsTimer = null;
    tabEl.innerHTML = `<div class="card card-pad" style="max-width:860px">
      <div class="section-title">${icon('download')}<span>${t('comp.title')}</span>
        <span class="spacer"></span>
        <button class="btn btn-sm btn-primary" id="comp-all">${icon('bolt')}<span>${t('comp.installAll')}</span></button>
      </div>
      <p class="muted" style="font-size:12.5px;margin:6px 0 4px">${t('comp.subtitle')}</p>
      <p class="muted" style="font-size:12px;margin:0 0 16px">${t('comp.installAllHint')}</p>
      <div class="comp-list" id="comp-list">${'<div class="loading-center"><span class="spinner"></span></div>'}</div>
    </div>`;

    async function load() {
      let data;
      try { data = await api.get('/api/components'); }
      catch (err) {
        tabEl.querySelector('#comp-list').innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`;
        return;
      }
      if (!tabEl.querySelector('#comp-list')) return;
      draw(data);
      const busy = (data.jobs || []).length > 0;
      if (busy) downloadsTimer = setTimeout(load, 900);
    }

    function draw(data) {
      const jobs = data.jobs || [];
      const jobOf = id => jobs.find(j => j.component === id);
      tabEl.querySelector('#comp-list').innerHTML = data.components.map(c => {
        const job = jobOf(c.id);
        const badge = job
          ? `<span class="badge info">${job.status === 'extracting' ? t('comp.extracting') : t('comp.downloading')}</span>`
          : c.installed
            ? `<span class="badge ok">${t('comp.installed')}</span>`
            : `<span class="badge warn">${t('comp.missing')}</span>`;
        const running = c.running ? `<span class="badge info">${t('comp.running')}</span>` : '';
        const progress = job ? `
          <div class="progress"><span style="width:${Math.max(2, job.percent || 0)}%"></span></div>
          <div class="progress-label"><span>${escapeHtml(job.phase || '')}</span>${job.message ? `<span>${escapeHtml(job.message)}</span>` : ''}</div>` : '';
        const actions = job
          ? `<button class="btn btn-sm btn-ghost" data-cancel="${c.id}">${t('comp.cancel')}</button>`
          : `${c.installed
            ? `<button class="btn btn-sm" data-install="${c.id}" data-force="1">${t('comp.reinstall')}</button>
               <button class="btn btn-sm btn-ghost" data-remove="${c.id}" ${c.running ? 'disabled title="' + escapeHtml(t('comp.runningBlocked')) + '"' : ''}>${t('comp.uninstall')}</button>`
            : `<button class="btn btn-sm btn-primary" data-install="${c.id}">${icon('download')}<span>${t('comp.install')}</span></button>`}`;
        return `<div class="comp-row ${c.installed ? 'installed' : ''}">
          <div class="head">
            <span class="dot ${c.installed ? 'ok' : 'warn'}"></span>
            <span class="name">${escapeHtml(c.label)}</span>
            <span class="badge">v${escapeHtml(c.version)}</span>
            ${badge}${running}
            <div class="actions">${actions}</div>
          </div>
          <div class="meta">
            <span>${t('comp.size')}: ${escapeHtml(c.sizeText)}</span>
            ${c.installed ? `<span>${t('comp.disk')}: ${escapeHtml(fmtSize(c.sizeOnDisk))}</span>` : ''}
            ${c.installed && c.installedAt ? `<span>${new Date(c.installedAt).toLocaleString()}</span>` : ''}
            <span>${t('comp.expected')}: ${c.expected.map(escapeHtml).join(' · ')}</span>
            ${c.huge ? `<span>${t('comp.hugeHint')}</span>` : ''}
          </div>
          ${progress}
        </div>`;
      }).join('');

      tabEl.querySelectorAll('[data-install]').forEach(btn => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const r = await api.post(`/api/components/${btn.dataset.install}/install`, { force: btn.dataset.force === '1' });
          if (r.skipped && r.alreadyRunning) toast(t('comp.busy'), 'warn');
          else if (r.skipped && r.systemManaged) toast(r.message || '系统包组件不能用面板下载', 'warn');
          await load();
        } catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
      }));
      tabEl.querySelectorAll('[data-cancel]').forEach(btn => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try { await api.post(`/api/components/${btn.dataset.cancel}/cancel`); await load(); }
        catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
      }));
      tabEl.querySelectorAll('[data-remove]').forEach(btn => btn.addEventListener('click', async () => {
        if (!(await confirmDialog(t('comp.uninstall') + ' ' + btn.dataset.remove + '?', { danger: true }))) return;
        btn.disabled = true;
        try {
          const r = await api.post(`/api/components/${btn.dataset.remove}/uninstall`);
          if (r.systemManaged) toast(r.message || '系统包组件不在面板卸载', 'warn');
          else toast(t('comp.removed'), 'ok');
          await load();
        }
        catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
      }));
    }

    tabEl.querySelector('#comp-all').addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const r = await api.post('/api/components/install-recommended', {});
        toast(`${r.started.length} queued`, 'ok');
        await load();
      } catch (err) { toast(errorText(err), 'err'); }
      btn.disabled = false;
    });

    await load();
  }

  function renderGeneral() {
    tabEl.innerHTML = `<div class="card card-pad" style="max-width:640px">
      <div class="row" style="gap:20px;flex-wrap:wrap">
        <label class="switch"><input type="checkbox" id="g-autostart" ${st.general.autoStart ? 'checked' : ''}><span class="track"></span><span>${t('set.autoStart')}</span></label>
        <label class="switch"><input type="checkbox" id="g-update" ${st.general.checkUpdate ? 'checked' : ''}><span class="track"></span><span>${t('set.checkUpdate')}</span></label>
        <label class="switch"><input type="checkbox" id="g-crash" ${st.general.crashGuard ? 'checked' : ''}><span class="track"></span><span>${t('set.crashGuard')}</span></label>
      </div>
      <button class="btn btn-primary btn-sm" id="g-save" style="margin-top:16px">${icon('check')}<span>${t('common.save')}</span></button>
      <hr class="hr">
      <div class="section-title">${icon('shield')}<span>${t('set.integrity')}</span></div>
      <div id="integrity-box" class="muted" style="font-size:13px">${t('common.loading')}</div>
      <button class="btn btn-sm" id="rebuild-integrity" style="margin-top:10px">${t('set.rebuildIntegrity')}</button>
    </div>`;
    tabEl.querySelector('#g-save').addEventListener('click', async () => {
      try {
        await api.put('/api/settings/general', {
          autoStart: tabEl.querySelector('#g-autostart').checked,
          checkUpdate: tabEl.querySelector('#g-update').checked,
          crashGuard: tabEl.querySelector('#g-crash').checked,
        });
        toast(t('common.saved'), 'ok');
      } catch (err) { toast(errorText(err), 'err'); }
    });
    loadIntegrity();
    tabEl.querySelector('#rebuild-integrity').addEventListener('click', async () => {
      try { const r = await api.post('/api/settings/integrity/rebuild', {}); toast(`${r.files} files`, 'ok'); loadIntegrity(); }
      catch (err) { toast(errorText(err), 'err'); }
    });
  }

  async function loadIntegrity() {
    try {
      const r = await api.get('/api/settings/integrity');
      const el = tabEl.querySelector('#integrity-box');
      if (!el) return;
      el.innerHTML = r.skipped ? `<span class="badge">skipped</span>` : r.ok ? `<span class="badge ok">OK</span> ${r.checked} files` : `<span class="badge danger">${(r.tampered || []).length} tampered / ${(r.missing || []).length} missing</span>`;
    } catch { /* ignore */ }
  }

  function renderData() {
    tabEl.innerHTML = `<div class="card card-pad" style="max-width:640px">
      <div class="section-title">${icon('download')}<span>${t('set.data')}</span></div>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:20px">
        <a class="btn btn-sm" href="/api/settings/export">${icon('download')}<span>${t('set.export')}</span></a>
        <button class="btn btn-sm" id="d-import">${icon('upload')}<span>${t('set.import')}</span></button>
      </div>
      <hr class="hr">
      <div class="section-title">${icon('alert')}<span>${t('set.reset')}</span></div>
      <p class="muted" style="font-size:13px">${t('set.resetHint')}</p>
      <button class="btn btn-sm btn-danger" id="d-reset">${t('set.reset')}</button>
      <hr class="hr">
      <div class="section-title">${icon('alert')}<span>${t('set.factoryReset')}</span></div>
      <p class="muted" style="font-size:13px">${t('set.factoryHint')}</p>
      <button class="btn btn-sm btn-danger" id="d-factory">${t('set.factoryReset')}</button>
    </div>`;
    tabEl.querySelector('#d-import').addEventListener('click', () => {
      modal({
        title: t('set.import'),
        body: `<textarea id="imp-json" class="textarea" style="min-height:240px" placeholder='{"panel":{...}}'></textarea>`,
        actions: [{ label: t('common.cancel'), className: 'btn-ghost' },
          { label: t('set.import'), className: 'btn-primary', onClick: async ({ mask, close }) => {
            try { const obj = JSON.parse(mask.querySelector('#imp-json').value); await api.post('/api/settings/import', { config: obj }); toast(t('common.saved'), 'ok'); close(); }
            catch (err) { toast(errorText(err), 'err'); return false; }
          } }],
      });
    });
    tabEl.querySelector('#d-reset').addEventListener('click', async () => {
      if (!(await confirmDialog(t('set.resetHint'), { danger: true }))) return;
      try { const r = await api.post('/api/settings/reset', { confirm: true }); toast(t('set.resetDone'), 'ok'); setTimeout(() => location.reload(), 1500); }
      catch (err) { toast(errorText(err), 'err'); }
    });
    tabEl.querySelector('#d-factory').addEventListener('click', async () => {
      const phrase = await promptDialog(t('set.factoryReset'), { label: 'Type RESET to confirm', placeholder: 'RESET' });
      if (phrase !== 'RESET') { toast(t('common.cancel'), 'warn'); return; }
      try { await api.post('/api/settings/factory-reset', { confirm: true, phrase: 'RESET' }); toast(t('set.resetDone'), 'ok'); setTimeout(() => location.reload(), 1500); }
      catch (err) { toast(errorText(err), 'err'); }
    });
  }

  renderTab('panel');
  ctx.setCleanup?.(() => clearTimeout(downloadsTimer));
}
