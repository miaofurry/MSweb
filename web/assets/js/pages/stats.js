/** Analytics: traffic stats with simple canvas charts. */
import { api, toast, errorText, icon, escapeHtml, fmtBytes, fmtNum } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('stats.title')}</h1><p>${t('stats.subtitle')}</p></div><div class="spacer"></div>
    <div class="page-actions"><button class="btn btn-sm" id="st-refresh">${icon('refresh')}<span>${t('common.refresh')}</span></button></div></div>
    <div id="st-body"></div>`;
  const body = root.querySelector('#st-body');

  async function load() {
    body.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
    let traffic;
    try { traffic = await api.get('/api/stats/traffic', { query: { force: '1' } }); }
    catch (err) { body.innerHTML = `<div class="card card-pad muted">${escapeHtml(errorText(err))}</div>`; return; }
    let sites = { sites: [] };
    try { sites = await api.get('/api/stats/sites'); } catch { /* ignore */ }

    const errRate = traffic.total ? ((traffic.errors / traffic.total) * 100).toFixed(1) : '0';
    body.innerHTML = `
      <div class="grid cols-4" style="margin-bottom:16px">
        ${stat(t('stats.requests'), fmtNum(traffic.total), 'globe')}
        ${stat(t('stats.bandwidth'), fmtBytes(traffic.bytes), 'chart')}
        ${stat(t('stats.uniqueIps'), fmtNum(traffic.uniqueIps), 'user')}
        ${stat(t('stats.errors'), `${fmtNum(traffic.errors)} (${errRate}%)`, 'alert')}
      </div>
      <div class="grid cols-2" style="align-items:start;margin-bottom:16px">
        <div class="card card-pad"><div class="section-title">${icon('chart')}<span>${t('stats.byHour')}</span></div>
          <canvas id="chart-hour" height="180"></canvas></div>
        <div class="card card-pad"><div class="section-title">${icon('chart')}<span>${t('stats.byDay')}</span></div>
          <canvas id="chart-day" height="180"></canvas></div>
      </div>
      <div class="grid cols-3" style="align-items:start">
        <div class="card card-pad"><div class="section-title">${icon('globe')}<span>${t('stats.topUrls')}</span></div>
          ${barList(traffic.topUrls, traffic.total)}</div>
        <div class="card card-pad"><div class="section-title">${icon('user')}<span>${t('stats.topIps')}</span></div>
          ${barList(traffic.topIps, traffic.total)}</div>
        <div class="card card-pad"><div class="section-title">${icon('server')}<span>${t('stats.perSite')}</span></div>
          ${sitesTable(sites.sites)}</div>
      </div>
      <div class="card card-pad" style="margin-top:16px"><div class="section-title">${icon('info')}<span>${t('stats.statusCodes')} / ${t('stats.methods')}</span></div>
        <div class="pill-row">${Object.entries(traffic.byStatus || {}).sort().map(([code, n]) => `<span class="badge ${Number(code) >= 400 ? 'danger' : code.startsWith('2') ? 'ok' : ''}">${escapeHtml(code)}: ${n}</span>`).join('')}
        <span style="width:1px;height:20px;background:var(--border)"></span>
        ${Object.entries(traffic.byMethod || {}).map(([m, n]) => `<span class="badge">${escapeHtml(m)}: ${n}</span>`).join('')}</div>
      </div>`;

    drawChart('chart-hour', Object.entries(traffic.byHour || {}).map(([k, v]) => ({ label: k, value: v })));
    drawChart('chart-day', Object.entries(traffic.byDay || {}).map(([k, v]) => ({ label: k.slice(5), value: v })));
  }

  function stat(label, value, ic) {
    return `<div class="card stat"><div class="label">${icon(ic, 'ic sm')}<span>${escapeHtml(label)}</span></div><div class="value">${escapeHtml(value)}</div></div>`;
  }

  function barList(items, total) {
    if (!items || !items.length) return `<div class="muted" style="font-size:13px">${t('common.noData')}</div>`;
    return `<div style="display:grid;gap:8px">${items.slice(0, 12).map(it => {
      const pct = total ? Math.round((it.count / total) * 100) : 0;
      return `<div><div class="row" style="justify-content:space-between;font-size:12.5px"><span class="mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:70%">${escapeHtml(it.key)}</span><span class="muted">${it.count}</span></div>
        <div style="height:5px;background:var(--panel-3);border-radius:4px;margin-top:3px"><div style="height:100%;width:${pct}%;background:linear-gradient(90deg,var(--accent),var(--accent-2));border-radius:4px"></div></div></div>`;
    }).join('')}</div>`;
  }

  function sitesTable(sites) {
    if (!sites || !sites.length) return `<div class="muted" style="font-size:13px">${t('common.noData')}</div>`;
    return `<div class="table-wrap" style="border:none"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th class="num">${t('stats.requests')}</th></tr></thead>
      <tbody>${sites.map(s => `<tr><td>${escapeHtml(s.name)}</td><td class="num">${fmtNum(s.requests)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function drawChart(id, points) {
    const canvas = document.getElementById(id);
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 400;
    const h = 180;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return; // headless / canvas-less environment
    ctx2d.scale(dpr, dpr);
    ctx2d.clearRect(0, 0, w, h);
    if (!points.length) { ctx2d.fillStyle = '#8b95a7'; ctx2d.font = '13px sans-serif'; ctx2d.fillText(t('common.noData'), 12, h / 2); return; }
    const max = Math.max(...points.map(p => p.value), 1);
    const pad = { l: 8, r: 8, t: 10, b: 20 };
    const plotW = w - pad.l - pad.r;
    const plotH = h - pad.t - pad.b;
    const barW = plotW / points.length;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#6366f1';
    const accent2 = getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim() || '#22d3ee';
    points.forEach((p, i) => {
      const bh = (p.value / max) * plotH;
      const x = pad.l + i * barW;
      const y = pad.t + plotH - bh;
      const grad = ctx2d.createLinearGradient(0, y, 0, pad.t + plotH);
      grad.addColorStop(0, accent2); grad.addColorStop(1, accent);
      ctx2d.fillStyle = grad;
      const bw = Math.max(2, barW - 3);
      roundRect(ctx2d, x + 1.5, y, bw, bh, 3);
      ctx2d.fill();
    });
    ctx2d.fillStyle = '#8b95a7';
    ctx2d.font = '10px sans-serif';
    const step = Math.ceil(points.length / 8);
    points.forEach((p, i) => {
      if (i % step !== 0 && i !== points.length - 1) return;
      const x = pad.l + i * barW + barW / 2;
      ctx2d.textAlign = 'center';
      ctx2d.fillText(p.label, x, h - 6);
    });
  }

  function roundRect(c, x, y, w, h, r) {
    h = Math.max(h, 1);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  root.querySelector('#st-refresh').addEventListener('click', load);
  window.addEventListener('resize', () => load());
  await load();
}
