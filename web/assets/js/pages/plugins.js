/** Plugin gallery: enable/disable, install from zip, per-plugin settings. */
import {
  api, toast, escapeHtml, errorText, emptyState, modal, icon, confirmDialog,
} from '../core.js';
import { emitSettingsChanged, loadClient } from '../plugin-host.js';

const LANG = () => (localStorage.getItem('msweb_lang') === 'en' ? 'en' : 'zh');
const label = p => (LANG() === 'en' ? p.name_en || p.name : p.name);
const desc = p => (LANG() === 'en' ? p.description_en || p.description : p.description);

export async function render(el) {
  el.innerHTML = `
    <div class="page-head">
      <div>
        <h1>插件</h1>
        <p>插件给面板加上新能力，开关随时生效。</p>
      </div>
      <span class="spacer"></span>
      <div class="page-actions">
        <button class="btn" id="plug-dir">打开插件目录</button>
        <button class="btn btn-primary" id="plug-install">安装插件包（.zip）</button>
      </div>
    </div>
    <div id="plug-list" class="plug-grid"><div class="loading-center"><span class="spinner"></span> 正在读取…</div></div>
    <input type="file" id="plug-file" accept=".zip" hidden>
    <div id="plug-settings" class="plug-settings"></div>`;

  const listEl = el.querySelector('#plug-list');
  const settingsEl = el.querySelector('#plug-settings');
  const fileEl = el.querySelector('#plug-file');
  let plugins = [];

  const paint = () => {
    if (!plugins.length) {
      listEl.innerHTML = emptyState('plug', '还没有插件', '标准版与桌面版自带「动态背景」「音乐播放器」，也可以安装自己的插件包。');
      return;
    }
    listEl.innerHTML = plugins.map(p => `
      <article class="plug-card ${p.enabled ? 'on' : ''}" data-id="${p.id}">
        <div class="plug-head">
          <div class="plug-icon">${icon(p.icon)}</div>
          <div class="plug-title">
            <h3>${escapeHtml(label(p))}</h3>
            <div class="plug-sub">v${escapeHtml(p.version)} · ${p.builtin ? '内置' : '已安装'} · ${escapeHtml(p.author)}</div>
          </div>
          <label class="switch" title="${p.enabled ? '停用' : '启用'}">
            <input type="checkbox" data-toggle="${p.id}" ${p.enabled ? 'checked' : ''}>
            <span class="track"></span>
          </label>
        </div>
        <p class="plug-desc">${escapeHtml(desc(p))}</p>
        <div class="plug-foot">
          <button class="btn btn-sm" data-config="${p.id}" ${p.enabled ? '' : 'disabled'}>设置</button>
          <span class="spacer"></span>
          <span class="badge ${p.enabled ? 'ok' : ''}">${p.enabled ? '运行中' : '已停用'}</span>
          ${p.builtin ? '' : `<button class="btn btn-sm btn-danger" data-remove="${p.id}">卸载</button>`}
        </div>
      </article>`).join('');

    listEl.querySelectorAll('[data-toggle]').forEach(input => {
      input.addEventListener('change', async () => {
        const id = input.dataset.toggle;
        const on = input.checked;
        input.disabled = true;
        try {
          await api.post(`/api/plugins/${id}/${on ? 'enable' : 'disable'}`);
          toast(on ? '插件已启用，刷新后完全生效' : '插件已停用', 'ok');
          await load();
          if (on) emitSettingsChanged(id);
        } catch (err) {
          input.checked = !on;
          toast(errorText(err), 'err');
        } finally { input.disabled = false; }
      });
    });

    listEl.querySelectorAll('[data-config]').forEach(btn => {
      btn.addEventListener('click', () => openSettings(btn.dataset.config));
    });

    listEl.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', async () => {
        if (!await confirmDialog('卸载这个插件？插件数据会保留。')) return;
        try {
          await api.del(`/api/plugins/${btn.dataset.remove}`);
          toast('已卸载', 'ok');
          await load();
        } catch (err) { toast(errorText(err), 'err'); }
      });
    });
  };

  const load = async () => {
    try {
      const data = await api.get('/api/plugins');
      plugins = data.plugins || [];
      paint();
    } catch (err) {
      listEl.innerHTML = `<div class="card card-pad">${escapeHtml(errorText(err))}</div>`;
    }
  };

  async function openSettings(id) {
    const p = plugins.find(x => x.id === id);
    if (!p) return;
    settingsEl.innerHTML = `
      <div class="card card-pad" style="margin-top:20px">
        <div class="section-title">${icon(p.icon)} ${escapeHtml(label(p))} 设置<span class="spacer"></span>
          <button class="btn btn-sm" id="ps-close">收起</button>
        </div>
        <div id="ps-body"><div class="loading-center"><span class="spinner"></span></div></div>
      </div>`;
    settingsEl.querySelector('#ps-close').addEventListener('click', () => { settingsEl.innerHTML = ''; });
    const body = settingsEl.querySelector('#ps-body');
    try {
      const mod = p.hasClient ? await loadClient(p) : null;
      if (mod && typeof mod.renderSettings === 'function') {
        await mod.renderSettings(body);
      } else if (mod && typeof mod.mount === 'function') {
        body.innerHTML = '<p class="muted">这个插件没有独立设置页，效果直接体现在界面上。</p>';
      } else {
        body.innerHTML = '<p class="muted">这个插件只提供后端能力，没有可调节的界面。</p>';
      }
      emitSettingsChanged(id);
    } catch (err) {
      body.innerHTML = `<p class="muted">${escapeHtml(errorText(err))}</p>`;
    }
    settingsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  el.querySelector('#plug-install').addEventListener('click', () => fileEl.click());
  fileEl.addEventListener('change', async () => {
    const file = fileEl.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file, file.name);
    try {
      toast('正在安装插件…', 'info');
      const res = await api.upload('/api/plugins/install', fd);
      toast(`已安装 ${res.plugin?.name || '插件'}`, 'ok');
      await load();
    } catch (err) {
      toast(errorText(err), 'err');
    } finally { fileEl.value = ''; }
  });

  el.querySelector('#plug-dir').addEventListener('click', () => {
    modal({
      title: '插件目录',
      body: `<p class="muted" style="margin-top:0">自己写的插件放进这个目录，重启面板后就会出现在列表里。</p>
        <div class="code">plugins/<span style="color:#8b95a7">  内置插件（程序目录）</span>
data/plugins/<span style="color:#8b95a7">  手动安装的插件</span></div>
        <p class="muted" style="margin-bottom:0">一个插件至少包含 <b>plugin.json</b>，可选 <b>server.mjs</b>（接口）与 <b>web/client.js</b>（界面）。</p>`,
      actions: [{ label: '知道了', kind: 'primary' }],
    });
  });

  await load();
}