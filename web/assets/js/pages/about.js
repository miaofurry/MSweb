/** About: version, components, update check, license. */
import { api, toast, errorText, icon, escapeHtml, fmtTime, copyText } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('about.title')}</h1></div></div><div id="ab-body"></div>`;
  const body = root.querySelector('#ab-body');

  let welcome;
  try { welcome = await api.get('/api/welcome'); } catch (err) { body.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; return; }

  body.innerHTML = `
    <div class="grid cols-2" style="align-items:start">
      <div class="card card-pad">
        <div class="row" style="gap:14px;margin-bottom:16px">
          <div style="color:var(--accent-2)"><svg viewBox="0 0 64 64" width="44" height="44"><use href="#i-logo"></use></svg></div>
          <div><div style="font-size:22px;font-weight:750">MSweb</div><div class="muted">${t('app.tagline')}</div></div>
        </div>
        <div class="kv-grid">
          ${kv(t('about.version'), welcome.app.version)}
          ${kv(t('about.license'), welcome.app.license)}
          ${kv('Node', welcome.integrity ? '' : '')}
        </div>
        <hr class="hr">
        <div class="row" style="gap:10px;flex-wrap:wrap">
          <a class="btn btn-sm" href="${welcome.app.github}" target="_blank" rel="noopener">${icon('external')}<span>${t('about.github')}</span></a>
          <button class="btn btn-sm" id="ab-check">${icon('refresh')}<span>${t('about.update')}</span></button>
        </div>
        <div id="ab-update" class="muted" style="font-size:12.5px;margin-top:12px"></div>
        <p class="muted" style="font-size:12px;margin-top:16px">${t('about.credits')}</p>
      </div>

      <div class="card card-pad">
        <div class="section-title">${icon('server')}<span>${t('about.components')}</span></div>
        <div style="display:grid;gap:8px">
          ${welcome.components.map(c => `<div class="row" style="padding:9px 12px;border:1px solid var(--border-soft);border-radius:9px">
            <span class="dot ${c.available ? (c.running ? 'ok' : 'warn') : 'danger'}"></span>
            <span style="flex:1">${escapeHtml(c.label)}</span>
            <span class="badge ${c.available ? '' : 'danger'}">${c.available ? (c.running ? t('common.running') : t('common.stopped')) : t('about.missing')}</span>
          </div>`).join('')}
        </div>
        ${welcome.missing?.length ? `<p class="muted" style="font-size:12px;margin-top:12px">${t('about.missing')}: ${welcome.missing.join(', ')}</p>` : ''}
      </div>
    </div>`;

  body.querySelector('#ab-check').addEventListener('click', async () => {
    const el = body.querySelector('#ab-update');
    el.innerHTML = '<span class="spinner"></span>';
    try {
      const r = await api.get('/api/update/check', { query: { force: '1' } });
      if (r.error) { el.innerHTML = `<span class="badge warn">${escapeHtml(r.error)}</span>`; return; }
      if (r.updateAvailable) el.innerHTML = `<span class="badge ok">${t('about.updateAvailable')}: ${escapeHtml(r.latest.tag)}</span> <a href="${r.latest.url}" target="_blank" rel="noopener">${t('common.learnMore')}</a>`;
      else el.innerHTML = `<span class="badge ok">${t('about.upToDate')}</span>`;
    } catch (err) { el.innerHTML = `<span class="badge danger">${escapeHtml(errorText(err))}</span>`; }
  });
}

function kv(k, v) {
  return `<div class="row" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--border-soft)"><span class="muted">${escapeHtml(k)}</span><span style="font-weight:600">${escapeHtml(v || '—')}</span></div>`;
}
