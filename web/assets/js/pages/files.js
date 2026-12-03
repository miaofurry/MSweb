/** Files: browser + editor, jailed to a chosen site. */
import { api, toast, errorText, icon, escapeHtml, fmtBytes, fmtTime, confirmDialog, modal, promptDialog, debounce, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  const sites = (await api.get('/api/sites')).sites || [];
  if (!sites.length) {
    root.innerHTML = `<div class="page-head"><div><h1>${t('files.title')}</h1><p>${t('files.subtitle')}</p></div></div>
      <div class="card">${emptyState('folder', t('sites.empty'), t('sites.emptyHint'), `<a class="btn btn-primary" href="#/sites">${t('sites.new')}</a>`)}</div>`;
    return;
  }
  let siteId = ctx.query.site || sites[0].id;
  if (!sites.find(s => s.id === siteId)) siteId = sites[0].id;

  root.innerHTML = `
    <div class="page-head">
      <div><h1>${t('files.title')}</h1><p>${t('files.subtitle')}</p></div>
      <div class="spacer"></div>
      <div class="page-actions">
        <select id="site-select" class="select" style="max-width:220px">
          ${sites.map(s => `<option value="${s.id}" ${s.id === siteId ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="card card-pad" style="margin-bottom:16px">
      <div class="toolbar" style="margin-bottom:0">
        <button class="btn btn-sm" id="btn-up">${icon('up')}<span>${t('files.up')}</span></button>
        <div id="breadcrumb" class="mono muted" style="font-size:12.5px;flex:1;min-width:120px;overflow:hidden;text-overflow:ellipsis"></div>
        <button class="btn btn-sm" id="btn-newfile">${icon('file')}<span>${t('files.newFile')}</span></button>
        <button class="btn btn-sm" id="btn-newfolder">${icon('folder')}<span>${t('files.newFolder')}</span></button>
        <button class="btn btn-sm" id="btn-upload">${icon('upload')}<span>${t('files.upload')}</span></button>
        <button class="btn btn-sm" id="btn-trash">${icon('trash')}<span>${t('files.trash')}</span></button>
      </div>
      <input type="file" id="file-input" multiple class="hidden">
    </div>
    <div class="card" id="list-card"></div>`;

  let cwd = '';
  const listCard = root.querySelector('#list-card');
  const crumb = root.querySelector('#breadcrumb');

  root.querySelector('#site-select').addEventListener('change', e => { siteId = e.target.value; cwd = ''; location.hash = `#/files?site=${siteId}`; load(); });
  root.querySelector('#btn-up').addEventListener('click', () => { if (cwd) { cwd = cwd.split('/').slice(0, -1).join('/'); load(); } });
  root.querySelector('#btn-newfile').addEventListener('click', async () => {
    const name = await promptDialog(t('files.newFile'), { label: t('files.namePlaceholder'), placeholder: 'index.html' });
    if (!name) return;
    try { await api.post(`/api/sites/${siteId}/files/touch`, { path: joinPath(cwd, name), content: '' }); await load(); openEditor(joinPath(cwd, name)); }
    catch (err) { toast(errorText(err), 'err'); }
  });
  root.querySelector('#btn-newfolder').addEventListener('click', async () => {
    const name = await promptDialog(t('files.newFolder'), { label: t('files.namePlaceholder'), placeholder: 'assets' });
    if (!name) return;
    try { await api.post(`/api/sites/${siteId}/files/mkdir`, { path: joinPath(cwd, name) }); await load(); }
    catch (err) { toast(errorText(err), 'err'); }
  });
  const fileInput = root.querySelector('#file-input');
  root.querySelector('#btn-upload').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    if (!fileInput.files.length) return;
    const fd = new FormData();
    fd.append('path', cwd);
    for (const f of fileInput.files) fd.append('files', f, f.name);
    try { await api.upload(`/api/sites/${siteId}/files/upload`, fd); toast(t('common.saved'), 'ok'); await load(); }
    catch (err) { toast(errorText(err), 'err'); }
    fileInput.value = '';
  });
  root.querySelector('#btn-trash').addEventListener('click', openTrash);

  async function load() {
    listCard.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
    try {
      const data = await api.get(`/api/sites/${siteId}/files`, { query: { path: cwd } });
      cwd = data.path;
      crumb.innerHTML = `<a href="#" id="crumb-root">/</a>${cwd ? ' ' + cwd.split('/').map((p, i, arr) => `<a href="#" data-crumb="${arr.slice(0, i + 1).join('/')}">${escapeHtml(p)}</a>`).join(' / ') : ''}`;
      crumb.querySelector('#crumb-root')?.addEventListener('click', e => { e.preventDefault(); cwd = ''; load(); });
      crumb.querySelectorAll('[data-crumb]').forEach(a => a.addEventListener('click', e => { e.preventDefault(); cwd = a.dataset.crumb; load(); }));
      renderList(data.items);
    } catch (err) {
      listCard.innerHTML = `<div class="card-pad"><p class="muted">${escapeHtml(errorText(err))}</p></div>`;
    }
  }

  function renderList(items) {
    if (!items.length) {
      listCard.innerHTML = `<div class="empty">${icon('folder', 'ic-lg')}<h3>${t('files.empty')}</h3><p>${t('files.dropHint')}</p></div>`;
      return;
    }
    listCard.innerHTML = `<div class="table-wrap" style="border:none;border-radius:0"><table class="tbl">
      <thead><tr><th>${t('common.name')}</th><th>${t('common.size')}</th><th>${t('files.modified')}</th><th style="text-align:right">${t('common.actions')}</th></tr></thead>
      <tbody>${items.map(row).join('')}</tbody></table></div>`;
    listCard.querySelectorAll('tr[data-path]').forEach(tr => bindRow(tr, items.find(i => i.path === tr.dataset.path)));
  }

  function row(item) {
    const ic = item.type === 'dir' ? 'folder' : fileIcon(item);
    return `<tr data-path="${escapeHtml(item.path)}">
      <td><div class="row" style="gap:10px">${icon(ic, 'ic')}<span style="font-weight:${item.type === 'dir' ? 600 : 400}">${escapeHtml(item.name)}</span></div></td>
      <td class="muted">${item.type === 'dir' ? '—' : escapeHtml(item.sizeText)}</td>
      <td class="muted" style="font-size:12.5px">${fmtTime(item.mtime)}</td>
      <td style="text-align:right;white-space:nowrap">
        ${item.type === 'file' && item.editable ? `<button class="icon-btn" data-a="edit" title="${t('files.edit')}">${icon('edit')}</button>` : ''}
        ${item.type === 'file' ? `<button class="icon-btn" data-a="download" title="${t('files.download')}">${icon('download')}</button>` : ''}
        <button class="icon-btn" data-a="rename" title="${t('files.rename')}">${icon('edit')}</button>
        <button class="icon-btn" data-a="delete" title="${t('files.delete')}">${icon('trash')}</button>
      </td></tr>`;
  }

  function bindRow(tr, item) {
    tr.querySelector('td')?.addEventListener('dblclick', () => { if (item.type === 'dir') { cwd = item.path; load(); } else if (item.editable) openEditor(item.path); });
    tr.querySelectorAll('[data-a]').forEach(btn => btn.addEventListener('click', async e => {
      e.stopPropagation();
      const a = btn.dataset.a;
      if (a === 'edit') openEditor(item.path);
      else if (a === 'download') window.open(`/api/sites/${siteId}/files/download?path=${encodeURIComponent(item.path)}`, '_blank');
      else if (a === 'rename') {
        const name = await promptDialog(t('files.rename'), { label: t('common.name'), value: item.name });
        if (name && name !== item.name) { try { await api.post(`/api/sites/${siteId}/files/rename`, { path: item.path, name: joinPath(item.path.split('/').slice(0, -1).join('/'), name) }); await load(); } catch (err) { toast(errorText(err), 'err'); } }
      } else if (a === 'delete') {
        if (!(await confirmDialog(t('files.confirmDelete'), { danger: true }))) return;
        try { await api.post(`/api/sites/${siteId}/files/delete`, { paths: [item.path] }); await load(); } catch (err) { toast(errorText(err), 'err'); }
      }
    }));
    tr.addEventListener('click', () => tr.classList.toggle('selected'));
  }

  async function openEditor(path) {
    let file;
    try { file = await api.get(`/api/sites/${siteId}/files/read`, { query: { path } }); }
    catch (err) { toast(errorText(err), 'err'); return; }
    const ref = modal({
      title: path,
      wide: true,
      body: `<textarea id="editor" class="textarea" style="min-height:52vh;width:100%">${escapeHtml(file.content)}</textarea>
             <div id="edit-msg" class="form-error hidden" style="margin-top:10px"></div>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost' },
        { label: t('files.save'), className: 'btn-primary', onClick: async ({ mask, close }) => {
          try {
            await api.post(`/api/sites/${siteId}/files/write`, { path, content: mask.querySelector('#editor').value });
            toast(t('common.saved'), 'ok'); close(); load();
          } catch (err) { const m = mask.querySelector('#edit-msg'); m.textContent = errorText(err); m.classList.remove('hidden'); return false; }
        } },
      ],
    });
    const ta = ref.mask.querySelector('#editor');
    ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); ref.mask.querySelector('.btn-primary').click(); } });
  }

  async function openTrash() {
    let data;
    try { data = await api.get('/api/trash'); } catch { data = { items: [] }; }
    const rows = (data.items || []).map(it => `<tr>
      <td>${escapeHtml(it.name)}</td><td class="muted mono" style="font-size:12px">${escapeHtml(it.siteName || '')} / ${escapeHtml(it.path)}</td>
      <td class="muted">${fmtTime(it.deletedAt)}</td>
      <td style="text-align:right"><button class="btn btn-sm" data-restore="${it.id}">${t('files.restore')}</button></td></tr>`).join('');
    const ref = modal({
      title: t('files.trash'), wide: true,
      body: rows ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('common.name')}</th><th>${t('common.type')}</th><th>${t('common.time')}</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="empty">${icon('trash', 'ic-lg')}<h3>${t('common.noData')}</h3></div>`,
      actions: [{ label: t('files.emptyTrash'), className: 'btn-danger', onClick: async () => { await api.post('/api/trash/empty', {}); toast(t('common.saved'), 'ok'); } }, { label: t('common.close'), className: 'btn-ghost' }],
    });
    ref.mask.querySelectorAll('[data-restore]').forEach(btn => btn.addEventListener('click', async () => {
      try { await api.post('/api/trash/restore', { id: btn.dataset.restore }); toast(t('common.saved'), 'ok'); btn.closest('tr').remove(); load(); }
      catch (err) { toast(errorText(err), 'err'); }
    }));
  }

  await load();
}

function fileIcon(item) {
  const ext = (item.ext || '').toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico'].includes(ext)) return 'image';
  if (['js', 'mjs', 'ts', 'php', 'css', 'html', 'json'].includes(ext)) return 'file';
  return 'file';
}

function joinPath(dir, name) {
  if (!dir) return name;
  return `${dir.replace(/\/+$/, '')}/${name.replace(/^\/+/, '')}`;
}
