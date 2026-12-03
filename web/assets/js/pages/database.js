/** MySQL: databases, tables, SQL console, users, backups. */
import { api, toast, errorText, icon, escapeHtml, fmtBytes, fmtTime, confirmDialog, modal, promptDialog, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  let tab = ctx.query.tab || 'databases';
  root.innerHTML = `
    <div class="page-head">
      <div><h1>${t('db.title')}</h1><p>${t('db.subtitle')}</p></div>
      <div class="spacer"></div>
      <div id="db-status" class="page-actions"></div>
    </div>
    <div id="db-body"></div>`;

  const body = root.querySelector('#db-body');

  async function loadStatus() {
    let st;
    try { st = await api.get('/api/mysql/status'); } catch { st = { available: false, running: false }; }
    const badge = st.ok ? `<span class="badge ok"><span class="dot ok"></span>${escapeHtml(st.version || 'MySQL')}</span>`
      : `<span class="badge danger">${t('db.notAvailable')}</span>`;
    root.querySelector('#db-status').innerHTML = badge;
    if (!st.ok) {
      body.innerHTML = `<div class="card">${emptyState('database', t('db.notAvailable'), '', `<a class="btn btn-sm" href="#/settings">${t('nav.settings')}</a>`)}</div>`;
      return false;
    }
    return st;
  }

  async function load() {
    const st = await loadStatus();
    if (!st) return;
    body.innerHTML = `
      <div class="tabs">
        <button data-tab="databases" class="${tab === 'databases' ? 'active' : ''}">${t('db.databases')}</button>
        <button data-tab="sql" class="${tab === 'sql' ? 'active' : ''}">${t('db.sql')}</button>
        <button data-tab="users" class="${tab === 'users' ? 'active' : ''}">${t('db.users')}</button>
        <button data-tab="backups" class="${tab === 'backups' ? 'active' : ''}">${t('db.backup')}</button>
      </div>
      <div id="tab-content"></div>`;
    body.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => { tab = b.dataset.tab; load(); }));
    const tc = body.querySelector('#tab-content');
    if (tab === 'databases') await renderDatabases(tc);
    else if (tab === 'sql') renderSql(tc);
    else if (tab === 'users') await renderUsers(tc);
    else await renderBackups(tc);
  }

  async function renderDatabases(tc) {
    tc.innerHTML = `<div class="toolbar"><button class="btn btn-primary btn-sm" id="new-db">${icon('plus')}<span>${t('db.newDatabase')}</span></button></div><div id="db-list"></div>`;
    tc.querySelector('#new-db').addEventListener('click', async () => {
      const name = await promptDialog(t('db.newDatabase'), { label: t('db.dbName'), placeholder: 'myapp' });
      if (!name) return;
      try { await api.post('/api/mysql/databases', { name }); toast(t('common.saved'), 'ok'); await load(); }
      catch (err) { toast(errorText(err), 'err'); }
    });
    const list = tc.querySelector('#db-list');
    try {
      const data = await api.get('/api/mysql/databases');
      if (!data.databases.length) { list.innerHTML = `<div class="card">${emptyState('database', t('common.noData'), '', '')}</div>`; return; }
      list.innerHTML = `<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(260px,1fr))">${data.databases.map(db => `
        <div class="card card-pad db-card" data-db="${escapeHtml(db.name)}" style="cursor:pointer">
          <div class="row"><div class="site-icon">${icon('database')}</div>
            <div class="grow"><div style="font-weight:650">${escapeHtml(db.name)}</div>
            <div class="muted" style="font-size:12px">${db.tables} ${t('db.tables')} · ${db.mb} MB</div></div>
            <button class="icon-btn" data-del="${escapeHtml(db.name)}">${icon('trash')}</button></div>
          <div class="muted mono" style="font-size:11.5px;margin-top:10px">${escapeHtml(db.charset || '')}</div>
        </div>`).join('')}</div>`;
      list.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async e => {
        e.stopPropagation();
        if (!(await confirmDialog(t('db.confirmDrop'), { danger: true }))) return;
        try { await api.del(`/api/mysql/databases/${encodeURIComponent(btn.dataset.del)}`, { body: { confirm: true } }); toast(t('common.saved'), 'ok'); await load(); }
        catch (err) { toast(errorText(err), 'err'); }
      }));
      list.querySelectorAll('.db-card').forEach(card => card.addEventListener('click', () => openDatabase(card.dataset.db)));
    } catch (err) { list.innerHTML = `<div class="card card-pad muted">${escapeHtml(errorText(err))}</div>`; }
  }

  async function openDatabase(dbName) {
    const ref = modal({
      title: dbName, wide: true,
      body: `<div class="toolbar"><button class="btn btn-sm" id="d-export">${icon('download')}<span>${t('db.export')}</span></button>
        <button class="btn btn-sm" id="d-backup">${icon('archive')}<span>${t('db.backup')}</span></button></div>
        <div id="tables"></div>`,
      actions: [{ label: t('common.close'), className: 'btn-ghost' }],
    });
    ref.mask.querySelector('#d-export').addEventListener('click', () => window.open(`/api/mysql/databases/${encodeURIComponent(dbName)}/export`, '_blank'));
    ref.mask.querySelector('#d-backup').addEventListener('click', async () => {
      try { const r = await api.post(`/api/mysql/databases/${encodeURIComponent(dbName)}/backup`); toast(r.file, 'ok'); }
      catch (err) { toast(errorText(err), 'err'); }
    });
    const tablesEl = ref.mask.querySelector('#tables');
    try {
      const data = await api.get(`/api/mysql/databases/${encodeURIComponent(dbName)}/tables`);
      if (!data.tables.length) { tablesEl.innerHTML = `<div class="empty">${icon('database', 'ic-lg')}<h3>${t('db.noTables')}</h3></div>`; return; }
      tablesEl.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th>${t('db.rows')}</th><th>${t('common.size')}</th><th></th></tr></thead>
        <tbody>${data.tables.map(tb => `<tr><td class="mono">${escapeHtml(tb.name)}</td><td class="num">${tb.rows_estimate}</td><td class="muted">${tb.kb} KB</td>
          <td style="text-align:right"><button class="btn btn-sm" data-tb="${escapeHtml(tb.name)}">${t('db.structure')}</button></td></tr>`).join('')}</tbody></table></div>`;
      tablesEl.querySelectorAll('[data-tb]').forEach(btn => btn.addEventListener('click', () => openTable(dbName, btn.dataset.tb)));
    } catch (err) { tablesEl.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; }
  }

  async function openTable(dbName, table) {
    const data = await api.get(`/api/mysql/databases/${encodeURIComponent(dbName)}/tables/${encodeURIComponent(table)}`);
    const cols = (data.columns || []).map(c => `<tr><td class="mono">${escapeHtml(c.name)}</td><td class="muted">${escapeHtml(c.type)}</td><td>${c.nullable === 'YES' ? 'NULL' : 'NOT NULL'}</td><td class="muted">${escapeHtml(c.def ?? '')}</td><td>${c.key ? `<span class="badge info">${escapeHtml(c.key)}</span>` : ''}</td></tr>`).join('');
    modal({ title: `${dbName} / ${table}`, wide: true,
      body: `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th>${t('common.type')}</th><th>NULL</th><th>Default</th><th>Key</th></tr></thead><tbody>${cols}</tbody></table></div>`,
      actions: [{ label: t('common.close'), className: 'btn-ghost' }] });
  }

  function renderSql(tc) {
    tc.innerHTML = `<div class="card card-pad">
      <div class="toolbar"><input id="sql-db" class="input" placeholder="${t('db.dbName')} (${t('common.optional')})" style="max-width:260px">
        <button class="btn btn-primary btn-sm right" id="sql-run">${icon('play')}<span>${t('db.runSql')}</span></button></div>
      <textarea id="sql-input" class="textarea" style="min-height:180px" placeholder="${t('db.queryPlaceholder')}"></textarea>
      <div id="sql-result" style="margin-top:14px"></div></div>`;
    const input = tc.querySelector('#sql-input');
    const run = async () => {
      const sql = input.value.trim();
      if (!sql) return;
      const resultEl = tc.querySelector('#sql-result');
      resultEl.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
      try {
        const res = await api.post('/api/mysql/query', { sql, database: tc.querySelector('#sql-db').value.trim() || undefined });
        if (res.rows && res.rows.length) {
          const cols = res.columns;
          resultEl.innerHTML = `<div class="muted" style="margin-bottom:8px">${res.rows.length} ${t('db.rows')} · ${res.ms}ms</div>
            <div class="table-wrap"><table class="tbl"><thead><tr>${cols.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
            <tbody>${res.rows.slice(0, 200).map(r => `<tr>${cols.map(c => `<td class="mono" style="font-size:12px">${r[c] === null ? '<span class="muted">NULL</span>' : escapeHtml(String(r[c]))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
        } else {
          resultEl.innerHTML = `<div class="badge ok">OK</div> <span class="muted">${escapeHtml(res.output || res.info || (res.affected + ' ' + t('db.affected')))}</span>`;
        }
      } catch (err) { resultEl.innerHTML = `<div class="form-error">${escapeHtml(errorText(err))}</div>`; }
    };
    tc.querySelector('#sql-run').addEventListener('click', run);
    input.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); run(); } });
  }

  async function renderUsers(tc) {
    tc.innerHTML = `<div class="toolbar"><button class="btn btn-primary btn-sm" id="new-user">${icon('plus')}<span>${t('db.newUser')}</span></button></div><div id="users-list"></div>`;
    tc.querySelector('#new-user').addEventListener('click', createUser);
    const list = tc.querySelector('#users-list');
    try {
      const data = await api.get('/api/mysql/users');
      list.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('db.username')}</th><th>${t('db.host')}</th><th>Plugin</th><th>${t('common.status')}</th><th></th></tr></thead>
        <tbody>${data.users.map(u => `<tr><td class="mono">${escapeHtml(u.name)}</td><td class="muted">${escapeHtml(u.host)}</td><td class="muted">${escapeHtml(u.plugin)}</td>
          <td>${u.locked === 'Y' ? `<span class="badge warn">locked</span>` : `<span class="badge ok">active</span>`}</td>
          <td style="text-align:right">${u.isRoot ? '' : `<button class="icon-btn" data-del="${escapeHtml(u.name)}|${escapeHtml(u.host)}">${icon('trash')}</button>`}</td></tr>`).join('')}</tbody></table></div>`;
      list.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
        const [name, host] = btn.dataset.del.split('|');
        if (!(await confirmDialog(t('common.confirmDelete'), { danger: true }))) return;
        try { await api.del(`/api/mysql/users/${encodeURIComponent(name)}?host=${encodeURIComponent(host)}`); toast(t('common.saved'), 'ok'); await renderUsers(tc); }
        catch (err) { toast(errorText(err), 'err'); }
      }));
    } catch (err) { list.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; }
  }

  function createUser() {
    modal({
      title: t('db.newUser'),
      body: `<label class="field"><span>${t('db.username')}</span><input id="u-name" class="input"></label>
        <label class="field"><span>${t('db.password')}</span><input id="u-pass" class="input" type="text"></label>
        <label class="field"><span>${t('db.host')}</span><input id="u-host" class="input" value="localhost"></label>
        <label class="field"><span>${t('db.grants')}</span><input id="u-grants" class="input" placeholder="ALL PRIVILEGES ON db.*"></label>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost' },
        { label: t('common.create'), className: 'btn-primary', onClick: async ({ mask, close }) => {
          const grants = mask.querySelector('#u-grants').value.trim() ? [mask.querySelector('#u-grants').value.trim()] : [];
          try { await api.post('/api/mysql/users', { username: mask.querySelector('#u-name').value.trim(), password: mask.querySelector('#u-pass').value, host: mask.querySelector('#u-host').value.trim() || 'localhost', grants }); toast(t('common.saved'), 'ok'); close(); await load(); }
          catch (err) { toast(errorText(err), 'err'); return false; }
        } },
      ],
    });
  }

  async function renderBackups(tc) {
    const data = await api.get('/api/mysql/backups');
    tc.innerHTML = data.backups.length
      ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th>${t('common.size')}</th><th>${t('common.time')}</th><th></th></tr></thead>
         <tbody>${data.backups.map(b => `<tr><td class="mono" style="font-size:12px">${escapeHtml(b.file)}</td><td class="muted">${fmtBytes(b.size)}</td><td class="muted">${fmtTime(b.mtime)}</td>
           <td style="text-align:right"><button class="icon-btn" data-del="${escapeHtml(b.file)}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table></div>`
      : `<div class="card">${emptyState('archive', t('common.noData'))}</div>`;
    tc.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async () => {
      if (!(await confirmDialog(t('common.confirmDelete'), { danger: true }))) return;
      try { await api.del(`/api/mysql/backups/${encodeURIComponent(btn.dataset.del)}`); await renderBackups(tc); } catch (err) { toast(errorText(err), 'err'); }
    }));
  }

  await load();
}
