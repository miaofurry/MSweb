/** Dashboard: system metrics, services, quick actions. */
import { api, toast, errorText, icon, fmtBytes, fmtNum, fmtDuration, statusBadge, escapeHtml } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `
    <div class="page-head">
      <div><h1>${t('dash.title')}</h1><p>${t('dash.subtitle')}</p></div>
      <div class="spacer"></div>
      <div class="page-actions">
        <button class="btn btn-sm" id="dash-refresh">${icon('refresh')}<span>${t('common.refresh')}</span></button>
      </div>
    </div>
    <div id="dash-body">${'<div class="loading-center"><span class="spinner"></span></div>'}</div>`;

  const body = root.querySelector('#dash-body');
  let timer = null;

  async function load() {
    let overview;
    try {
      overview = await api.get('/api/system/overview');
    } catch (err) {
      body.innerHTML = `<div class="card card-pad"><p class="muted">${escapeHtml(errorText(err))}</p></div>`;
      return;
    }
    let traffic = { total: 0, bytes: 0, errors: 0, uniqueIps: 0 };
    try { traffic = await api.get('/api/stats/traffic'); } catch { /* optional */ }
    let compState = { components: [], jobs: [], missing: [], recommended: [] };
    try { compState = await api.get('/api/components'); } catch { /* optional */ }

    const comps = Object.values(overview.components || {});
    const runningCount = comps.filter(c => c.running).length;
    const missing = compState.components.filter(c => !c.installed);
    const recMissing = missing.filter(c => c.recommended);
    const recBytes = recMissing.reduce((sum, c) => sum + (c.size || 0), 0);
    const fmtSize = n => {
      if (!n) return '0 B';
      const u = ['B', 'KB', 'MB', 'GB'];
      let i = 0; let v = Number(n);
      while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
      return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`;
    };
    const activeJob = (compState.jobs || [])[0];
    const banner = (missing.length && recMissing.length) ? `
      <div class="comp-banner">
        <h3>${t('comp.dashTitle')} · ${recMissing.length} / ${compState.components.length}</h3>
        <p>${t('comp.dashHint').replace('{size}', fmtSize(recBytes))}</p>
        ${activeJob ? `<div class="progress"><span style="width:${Math.max(2, activeJob.percent || 0)}%"></span></div>
          <div class="progress-label"><span>${escapeHtml(activeJob.label)} · ${escapeHtml(activeJob.phase || '')}</span></div>` : ''}
        <div class="row" style="gap:8px;margin-top:12px">
          <button class="btn btn-sm btn-primary" id="dash-install-missing" ${activeJob ? 'disabled' : ''}>${icon('download')}<span>${t('comp.installAll')}</span></button>
          <a class="btn btn-sm btn-ghost" href="#/settings">${t('comp.dashCta')}</a>
        </div>
      </div>` : '';

    body.innerHTML = `
      ${overview.paths?.relocated ? `<div class="card card-pad" style="margin-bottom:16px;border-color:var(--warn,#e6a23c)">
        <div class="row" style="gap:10px;align-items:flex-start">
          <span class="badge warn">!</span>
          <div>
            <strong>${escapeHtml(overview.paths.note || t('dash.pathRelocated'))}</strong>
            <p class="muted" style="margin:4px 0 0">${t('dash.pathRuntime')} <code>${escapeHtml(overview.paths.runtimeRoot || '')}</code></p>
          </div>
        </div>
      </div>` : ''}
      ${banner}
      <div class="grid cols-4" style="margin-bottom:16px">
        ${statCard('dash.cpu', `${overview.cpu?.usage ?? 0}%`, 'cpu', `${overview.host?.cpus || 0} cores`)}
        ${statCard('dash.memory', `${overview.memory?.percent ?? 0}%`, 'chart', `${fmtBytes(overview.memory?.used)} / ${fmtBytes(overview.memory?.total)}`)}
        ${statCard('dash.disk', `${overview.disk?.percent ?? 0}%`, 'server', `${fmtBytes(overview.disk?.used)} / ${fmtBytes(overview.disk?.total)}`)}
        ${statCard('dash.requests', fmtNum(traffic.total), 'globe', `${fmtNum(traffic.uniqueIps)} ${t('stats.uniqueIps')}`)}
      </div>

      <div class="grid cols-2" style="align-items:start">
        <div class="card">
          <div class="card-pad">
            <div class="section-title">${icon('server')}<span>${t('dash.services')}</span>
              <span class="spacer"></span>
              <span class="badge ${runningCount ? 'ok' : ''}">${runningCount}/${comps.length}</span>
            </div>
            <div id="svc-list" style="display:grid;gap:10px"></div>
            <div class="row" style="margin-top:16px;gap:8px">
              <button class="btn btn-sm" id="start-all">${icon('play')}<span>${t('dash.startAll')}</span></button>
              <button class="btn btn-sm" id="stop-all">${icon('stop')}<span>${t('dash.stopAll')}</span></button>
            </div>
          </div>
        </div>

        <div class="grid" style="gap:16px">
          <div class="card card-pad">
            <div class="section-title">${icon('bolt')}<span>${t('dash.quick')}</span></div>
            <div class="pill-row">
              <a class="btn btn-sm" href="#/sites">${icon('plus')}<span>${t('dash.newSite')}</span></a>
              <a class="btn btn-sm" href="#/files">${icon('folder')}<span>${t('dash.openFiles')}</span></a>
              <a class="btn btn-sm" href="#/ai">${icon('sparkles')}<span>${t('dash.aiAsk')}</span></a>
              <a class="btn btn-sm" href="#/backup">${icon('archive')}<span>${t('nav.backup')}</span></a>
            </div>
          </div>
          <div class="card card-pad">
            <div class="section-title">${icon('chart')}<span>${t('dash.overview')}</span></div>
            <div class="kv-grid">
              ${kv(t('dash.traffic'), fmtBytes(traffic.bytes))}
              ${kv(t('dash.errorRate'), traffic.total ? ((traffic.errors / traffic.total) * 100).toFixed(1) + '%' : '0%')}
              ${kv(t('dash.sites'), String(overview.counts?.sites ?? 0))}
              ${kv(t('dash.uptime'), fmtDuration(Date.now() - (overview.panel?.startedAt || Date.now())))}
            </div>
          </div>
        </div>
      </div>`;

    const svcList = body.querySelector('#svc-list');
    svcList.innerHTML = comps.map(c => `
      <div class="row" style="padding:10px 12px;border:1px solid var(--border-soft);border-radius:10px">
        <span class="dot ${c.running ? 'ok' : c.available ? 'warn' : 'danger'}"></span>
        <div class="grow">
          <div style="font-weight:600">${escapeHtml(c.label)}</div>
          <div class="muted" style="font-size:12px">${c.available ? (c.port ? ':' + c.port : '') : t('about.missing')}</div>
        </div>
        ${statusBadge(c.state)}
        <button class="icon-btn" data-toggle="${c.name}" title="${c.running ? t('common.stop') : t('common.start')}" ${c.available ? '' : 'disabled'}>
          ${icon(c.running ? 'stop' : 'play')}
        </button>
      </div>`).join('');

    svcList.querySelectorAll('[data-toggle]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const name = btn.dataset.toggle;
        const running = btn.querySelector('use')?.getAttribute('href') === '#i-stop';
        btn.disabled = true;
        try {
          await api.post(`/api/system/component/${name}/${running ? 'stop' : 'start'}`);
          await load();
        } catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
      });
    });

    body.querySelector('#dash-install-missing')?.addEventListener('click', async e => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const r = await api.post('/api/components/install-recommended', {});
        toast(`${r.started.length} queued`, 'ok');
        await load();
      } catch (err) { toast(errorText(err), 'err'); btn.disabled = false; }
    });

    body.querySelector('#start-all')?.addEventListener('click', () => bulk('start'));
    body.querySelector('#stop-all')?.addEventListener('click', () => bulk('stop'));
  }

  async function bulk(action) {
    try {
      await api.post(`/api/system/all/${action}`);
      toast(action === 'start' ? t('common.start') : t('common.stop'), 'ok');
      await load();
    } catch (err) { toast(errorText(err), 'err'); }
  }

  root.querySelector('#dash-refresh').addEventListener('click', load);
  await load();
  timer = setInterval(load, 10000);
  ctx.setCleanup(() => clearInterval(timer));
}

function statCard(labelKey, value, iconName, sub) {
  return `<div class="card stat">
    <div class="label">${icon(iconName, 'ic sm')}<span>${t(labelKey)}</span></div>
    <div class="value">${value}</div>
    <div class="sub">${escapeHtml(sub || '')}</div>
  </div>`;
}

function kv(k, v) {
  return `<div class="row" style="justify-content:space-between;padding:6px 0"><span class="muted">${escapeHtml(k)}</span><span style="font-weight:600">${escapeHtml(v)}</span></div>`;
}
