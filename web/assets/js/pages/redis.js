/** Redis: key browser, editor, memory stats, console. */
import { api, toast, errorText, icon, escapeHtml, fmtBytes, confirmDialog, modal, promptDialog, emptyState } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('redis.title')}</h1><p>${t('redis.subtitle')}</p></div><div class="spacer"></div><div id="redis-head" class="page-actions"></div></div>
    <div id="redis-body"></div>`;
  const body = root.querySelector('#redis-body');

  async function load() {
    let st;
    try { st = await api.get('/api/redis/status'); } catch { st = { ok: false, running: false }; }
    root.querySelector('#redis-head').innerHTML = st.ok
      ? `<span class="badge ok"><span class="dot ok"></span>${st.keys} keys</span><span class="badge info">${fmtBytes(st.memory?.usedMemory || 0)}</span>`
      : `<span class="badge danger">${t('redis.notAvailable')}</span>`;
    if (!st.ok) {
      body.innerHTML = `<div class="card">${emptyState('bolt', t('redis.notAvailable'), st.error || '', `<a class="btn btn-sm" href="#/settings">${t('nav.settings')}</a>`)}</div>`;
      return;
    }
    body.innerHTML = `
      <div class="grid cols-4" style="margin-bottom:16px">
        ${mini(t('redis.memory'), fmtBytes(st.memory?.usedMemory || 0), st.memory?.usedMemoryHuman)}
        ${mini(t('redis.keys'), String(st.keys), `db0`)}
        ${mini('Clients', String(st.connectedClients || 0), '')}
        ${mini('Version', st.version || '—', st.role || '')}
      </div>
      <div class="tabs">
        <button data-tab="keys" class="active">${t('redis.keys')}</button>
        <button data-tab="console">${t('redis.console')}</button>
        <button data-tab="slowlog">${t('redis.slowlog')}</button>
      </div>
      <div id="rtab"></div>`;
    const rtab = body.querySelector('#rtab');
    body.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
      body.querySelectorAll('[data-tab]').forEach(x => x.classList.toggle('active', x === b));
      if (b.dataset.tab === 'keys') renderKeys(rtab);
      else if (b.dataset.tab === 'console') renderConsole(rtab);
      else renderSlowlog(rtab);
    }));
    renderKeys(rtab);
  }

  async function renderKeys(tc) {
    tc.innerHTML = `<div class="toolbar">
        <input id="rk-pattern" class="input" placeholder="*" value="*" style="max-width:220px">
        <button class="btn btn-sm" id="rk-search">${icon('search')}<span>${t('common.search')}</span></button>
        <button class="btn btn-sm" id="rk-new">${icon('plus')}<span>${t('redis.newKey')}</span></button>
        <button class="btn btn-sm btn-danger right" id="rk-flush">${icon('trash')}<span>${t('redis.flush')}</span></button>
      </div><div id="rk-list"></div>`;
    const list = tc.querySelector('#rk-list');
    const search = async () => {
      list.innerHTML = '<div class="loading-center"><span class="spinner"></span></div>';
      try {
        const data = await api.get('/api/redis/keys', { query: { pattern: tc.querySelector('#rk-pattern').value || '*', limit: 500 } });
        if (!data.keys.length) { list.innerHTML = `<div class="card">${emptyState('bolt', t('redis.noKeys'))}</div>`; return; }
        list.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>${t('redis.key')}</th><th>${t('redis.type')}</th><th>TTL</th><th>${t('common.size')}</th><th></th></tr></thead>
          <tbody>${data.keys.map(k => `<tr class="rk-row" data-key="${escapeHtml(k.key)}" style="cursor:pointer">
            <td class="mono">${escapeHtml(k.key)}</td><td><span class="badge">${escapeHtml(k.type)}</span></td>
            <td class="muted">${k.ttl < 0 ? t('redis.ttlForever') : k.ttl + 's'}</td>
            <td class="muted">${k.size ? fmtBytes(k.size) : '—'}</td>
            <td style="text-align:right"><button class="icon-btn" data-del="${escapeHtml(k.key)}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table></div>`;
        list.querySelectorAll('.rk-row').forEach(row => row.addEventListener('click', () => viewKey(row.dataset.key)));
        list.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', async e => {
          e.stopPropagation();
          if (!(await confirmDialog(t('common.confirmDelete'), { danger: true }))) return;
          try { await api.del('/api/redis/key', { query: { key: btn.dataset.del } }); toast(t('common.saved'), 'ok'); search(); } catch (err) { toast(errorText(err), 'err'); }
        }));
      } catch (err) { list.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; }
    };
    tc.querySelector('#rk-search').addEventListener('click', search);
    tc.querySelector('#rk-flush').addEventListener('click', async () => {
      if (!(await confirmDialog(t('redis.confirmFlush'), { danger: true }))) return;
      try { await api.post('/api/redis/flushdb', { confirm: true }); toast(t('common.saved'), 'ok'); search(); } catch (err) { toast(errorText(err), 'err'); }
    });
    tc.querySelector('#rk-new').addEventListener('click', () => editKey(null));
    search();
  }

  async function viewKey(key) {
    try {
      const data = await api.get('/api/redis/key', { query: { key } });
      const val = typeof data.value === 'object' ? JSON.stringify(data.value, null, 2) : String(data.value ?? '');
      const ref = modal({
        title: key, wide: true,
        body: `<div class="row" style="gap:8px;margin-bottom:12px"><span class="badge">${escapeHtml(data.type)}</span>
          <span class="badge">TTL ${data.ttl < 0 ? t('redis.ttlForever') : data.ttl + 's'}</span></div>
          <div class="code" style="max-height:50vh">${escapeHtml(val)}</div>`,
        actions: [
          { label: t('common.delete'), className: 'btn-danger', onClick: async () => { await api.del('/api/redis/key', { query: { key } }); toast(t('common.saved'), 'ok'); load(); } },
          { label: t('common.close'), className: 'btn-ghost' },
        ],
      });
    } catch (err) { toast(errorText(err), 'err'); }
  }

  function editKey(key) {
    modal({
      title: key ? `${t('common.edit')} · ${key}` : t('redis.newKey'),
      body: `<label class="field"><span>${t('redis.key')}</span><input id="k-name" class="input" value="${key ? escapeHtml(key) : ''}" ${key ? 'readonly' : ''}></label>
        <label class="field"><span>${t('redis.type')}</span><select id="k-type" class="select"><option value="string">string</option><option value="list">list</option><option value="set">set</option><option value="hash">hash</option></select></label>
        <label class="field"><span>${t('redis.value')}</span><textarea id="k-value" class="textarea"></textarea></label>
        <label class="field"><span>${t('redis.ttl')}</span><input id="k-ttl" class="input" type="number" value="-1"></label>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost' },
        { label: t('common.save'), className: 'btn-primary', onClick: async ({ mask, close }) => {
          const type = mask.querySelector('#k-type').value;
          const raw = mask.querySelector('#k-value').value;
          let value = raw;
          if (type === 'list' || type === 'set') value = raw.split('\n').filter(Boolean);
          if (type === 'hash') { try { value = JSON.parse(raw || '{}'); } catch { toast('invalid JSON', 'err'); return false; } }
          try { await api.post('/api/redis/key', { key: mask.querySelector('#k-name').value.trim(), type, value, ttl: Number(mask.querySelector('#k-ttl').value) }); toast(t('common.saved'), 'ok'); close(); load(); }
          catch (err) { toast(errorText(err), 'err'); return false; }
        } },
      ],
    });
  }

  function renderConsole(tc) {
    tc.innerHTML = `<div class="card card-pad"><div class="toolbar"><input id="rc-cmd" class="input mono" placeholder="${t('redis.commandPlaceholder')}" style="max-width:none;flex:1"><button class="btn btn-primary btn-sm" id="rc-run">${t('term.run')}</button></div>
      <div id="rc-out" class="code" style="min-height:160px;max-height:50vh"></div></div>`;
    const out = tc.querySelector('#rc-out');
    const run = async () => {
      const cmd = tc.querySelector('#rc-cmd').value.trim();
      if (!cmd) return;
      try { const r = await api.post('/api/redis/command', { command: cmd }); out.textContent = `${'> ' + cmd}\n${JSON.stringify(r.result, null, 2)}`; }
      catch (err) { out.textContent = errorText(err); }
    };
    tc.querySelector('#rc-run').addEventListener('click', run);
    tc.querySelector('#rc-cmd').addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
  }

  async function renderSlowlog(tc) {
    try {
      const data = await api.get('/api/redis/slowlog');
      tc.innerHTML = data.entries.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>ID</th><th>μs</th><th>Command</th></tr></thead>
        <tbody>${data.entries.map(e => `<tr><td class="mono">${e.id}</td><td class="num">${e.micros}</td><td class="mono" style="font-size:12px">${escapeHtml(e.command)}</td></tr>`).join('')}</tbody></table></div>`
        : `<div class="card">${emptyState('clock', t('common.noData'))}</div>`;
    } catch (err) { tc.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`; }
  }

  await load();
}

function mini(label, value, sub) {
  return `<div class="card stat"><div class="label">${escapeHtml(label)}</div><div class="value" style="font-size:20px">${escapeHtml(value)}</div><div class="sub">${escapeHtml(sub || '')}</div></div>`;
}
