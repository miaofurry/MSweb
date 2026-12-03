/** Backups: schedule + manual snapshots + restore. */
import { api, toast, errorText, icon, escapeHtml, fmtBytes, fmtTime, confirmDialog, modal, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('backup.title')}</h1><p>${t('backup.subtitle')}</p></div><div class="spacer"></div>
    <div class="page-actions"><button class="btn btn-primary btn-sm" id="bk-run">${icon('archive')}<span>${t('backup.run')}</span></button></div></div>
    <div id="bk-body"></div>`;
  const body = root.querySelector('#bk-body');

  async function load() {
    let st;
    try { st = await api.get('/api/backup/status'); } catch (err) { body.innerHTML = `<div class="card card-pad muted">${escapeHtml(errorText(err))}</div>`; return; }
    body.innerHTML = `
      <div class="grid cols-3" style="margin-bottom:16px">
        ${mini(t('backup.lastRun'), st.lastRun ? fmtTime(st.lastRun) : t('common.never'), st.lastResult || '')}
        ${mini(t('backup.nextRun'), st.nextRun ? fmtTime(st.nextRun) : '—', st.cronText || '')}
        ${mini(t('backup.list'), String((st.backups || []).length), fmtBytes((st.backups || []).reduce((a, b) => a + b.size, 0)))}
      </div>
      <div class="grid cols-2" style="align-items:start;margin-bottom:16px">
        <div class="card card-pad">
          <div class="section-title">${icon('clock')}<span>${t('backup.schedule')}</span></div>
          <label class="switch" style="margin-bottom:14px"><input type="checkbox" id="bk-enabled" ${st.enabled ? 'checked' : ''}><span class="track"></span><span>${t('backup.enabled')}</span></label>
          <label class="field"><span>${t('backup.cron')}</span><input id="bk-cron" class="input mono" value="${escapeHtml(st.cron)}"></label>
          <div class="grid cols-2">
            <label class="field"><span>${t('backup.keep')}</span><input id="bk-keep" class="input" type="number" value="${st.keep}"></label>
            <label class="field"><span>${t('backup.maxAge')}</span><input id="bk-age" class="input" type="number" value="${st.maxAgeDays}"></label>
          </div>
          <div class="row" style="gap:16px;margin:6px 0 14px">
            <label class="switch"><input type="checkbox" id="bk-db" ${st.includeDatabases ? 'checked' : ''}><span class="track"></span><span>${t('backup.includeDb')}</span></label>
            <label class="switch"><input type="checkbox" id="bk-cfg" ${st.includeConfig ? 'checked' : ''}><span class="track"></span><span>${t('backup.includeConfig')}</span></label>
          </div>
          <button class="btn btn-sm btn-primary" id="bk-save">${icon('check')}<span>${t('common.save')}</span></button>
        </div>
        <div class="card card-pad">
          <div class="section-title">${icon('info')}<span>${t('backup.list')}</span></div>
          <div id="bk-list">${(st.backups || []).length ? renderList(st.backups) : emptyState('archive', t('backup.empty'))}</div>
        </div>
      </div>`;

    body.querySelector('#bk-save').addEventListener('click', async () => {
      try {
        await api.post('/api/backup/config', {
          enabled: body.querySelector('#bk-enabled').checked,
          cron: body.querySelector('#bk-cron').value.trim(),
          keep: Number(body.querySelector('#bk-keep').value),
          maxAgeDays: Number(body.querySelector('#bk-age').value),
          includeDatabases: body.querySelector('#bk-db').checked,
          includeConfig: body.querySelector('#bk-cfg').checked,
        });
        toast(t('common.saved'), 'ok'); await load();
      } catch (err) { toast(errorText(err), 'err'); }
    });
    bindList();
  }

  function mini(label, value, sub) {
    return `<div class="card stat"><div class="label">${escapeHtml(label)}</div><div class="value" style="font-size:18px">${escapeHtml(value)}</div><div class="sub">${escapeHtml(sub || '')}</div></div>`;
  }

  function renderList(backups) {
    return `<div class="table-wrap" style="border:none"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th>${t('common.size')}</th><th>${t('common.time')}</th><th></th></tr></thead>
      <tbody>${backups.map(b => `<tr><td class="mono" style="font-size:12px">${escapeHtml(b.file)}</td><td class="muted">${fmtBytes(b.size)}</td><td class="muted">${fmtTime(b.mtime)}</td>
        <td style="text-align:right;white-space:nowrap">
          <button class="icon-btn" data-inspect="${escapeHtml(b.file)}" title="${t('backup.inspect')}">${icon('eye')}</button>
          <button class="icon-btn" data-restore="${escapeHtml(b.file)}" title="${t('backup.restore')}">${icon('restart')}</button>
          <a class="icon-btn" href="/api/backup/download/${encodeURIComponent(b.file)}" title="${t('common.download')}">${icon('download')}</a>
          <button class="icon-btn" data-del="${escapeHtml(b.file)}" title="${t('common.delete')}">${icon('trash')}</button>
        </td></tr>`).join('')}</tbody></table></div>`;
  }

  function bindList() {
    body.querySelectorAll('[data-inspect]').forEach(btn => btn.addEventListener('click', async () => {
      try {
        const r = await api.get('/api/backup/inspect', { query: { file: btn.dataset.inspect } });
        modal({ title: btn.dataset.inspect, wide: true,
          body: `<div class="muted" style="margin-bottom:10px">${fmtBytes(r.size)} · ${r.entries.length} ${t('common.units')}</div><div class="code" style="max-height:50vh">${escapeHtml(r.entries.join('\n'))}</div>`,
          actions: [{ label: t('common.close'), className: 'btn-ghost' }] });
      } catch (err) { toast(errorText(err), 'err'); }
    }));
    body.querySelectorAll('[data-restore]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await confirmDialog(t('backup.confirmRestore'), { danger: true }))) return;
      try { await api.post('/api/backup/restore', { file: btn.dataset.restore, confirm: true, sites: true }); toast(t('common.saved'), 'ok'); }
      catch (err) { toast(errorText(err), 'err'); }
    }));
    body.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await confirmDialog(t('common.confirmDelete'), { danger: true }))) return;
      try { await api.del(`/api/backup/${encodeURIComponent(btn.dataset.del)}`); await load(); } catch (err) { toast(errorText(err), 'err'); }
    }));
  }

  root.querySelector('#bk-run').addEventListener('click', async () => {
    const btn = root.querySelector('#bk-run'); btn.disabled = true;
    btn.innerHTML = `<span class="spinner"></span>`;
    try { const r = await api.post('/api/backup/run', {}); toast(`${r.file}`, 'ok'); await load(); }
    catch (err) { toast(errorText(err), 'err'); }
    finally { btn.disabled = false; btn.innerHTML = `${icon('archive')}<span>${t('backup.run')}</span>`; }
  });

  await load();
}
