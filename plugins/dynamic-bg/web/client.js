/**
 * Dynamic background — browser side.
 * Mounts a fixed layer behind the panel and paints the chosen wallpaper on it.
 */
import { api, toast, escapeHtml, fmtBytes, confirmDialog } from '/assets/js/core.js';

const ID = 'dynamic-bg';
const BASE = `/api/p/${ID}`;

let layer = null;      // #msweb-bg
let mediaEl = null;    // <video> or <img>
let overlayEl = null;
let state = { list: [], settings: {} };
let lastUrl = '';
let observer = null;

const DEFAULTS = {
  activeId: null,
  fit: 'cover',
  blur: 0,
  dim: 38,
  opacity: 100,
  muted: true,
  rate: 1,
};

/* ------------------------------------------------------------------- css -- */

function ensureStyle() {
  if (document.getElementById('dynbg-style')) return;
  const style = document.createElement('style');
  style.id = 'dynbg-style';
  style.textContent = `
  html.has-bg { background: #08090d !important; }
  html.has-bg body { background: transparent !important; }
  #msweb-bg { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; background: #08090d; }
  #msweb-bg .dynbg-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transform: scale(1.02); }
  #msweb-bg .dynbg-media[data-fit="contain"] { object-fit: contain; }
  #msweb-bg .dynbg-media[data-fit="fill"] { object-fit: fill; }
  #msweb-bg .dynbg-overlay { position: absolute; inset: 0; background: #05060a; opacity: .28; transition: opacity .3s; }
  #msweb-bg .dynbg-empty { position: absolute; inset: 0;
    background: radial-gradient(1200px 700px at 15% -10%, rgba(255,140,66,.22), transparent 60%),
                radial-gradient(900px 600px at 95% 100%, rgba(255,92,168,.16), transparent 55%),
                linear-gradient(160deg, #0b0d14, #07080c); }
  `;
  document.head.appendChild(style);
}

/* ----------------------------------------------------------------- mount -- */

export async function mount(host) {
  ensureStyle();
  if (!document.getElementById('msweb-bg')) {
    layer = document.createElement('div');
    layer.id = 'msweb-bg';
    layer.innerHTML = '<div class="dynbg-overlay"></div>';
    document.body.insertBefore(layer, document.body.firstChild);
  } else {
    layer = document.getElementById('msweb-bg');
  }
  overlayEl = layer.querySelector('.dynbg-overlay');
  await reload();
  document.addEventListener('visibilitychange', () => {
    if (!mediaEl || mediaEl.tagName !== 'VIDEO') return;
    if (document.hidden) mediaEl.pause();
    else mediaEl.play().catch(() => {});
  });
  host?.on?.('settings-changed', reload);
}

export async function reload() {
  try {
    const data = await api.get(`${BASE}/list`);
    state.list = data.wallpapers || [];
    state.settings = { ...DEFAULTS, ...(data.settings || {}) };
    apply();
  } catch { /* keep last frame on error */ }
}

function apply() {
  const s = state.settings;
  const item = state.list.find(w => w.id === s.activeId) || state.list[0] || null;
  const url = item ? item.url : '';
  document.documentElement.classList.toggle('has-bg', !!item);
  if (overlayEl) {
    overlayEl.style.opacity = `${Math.max(0, Math.min(90, Number(s.dim) || 0)) / 100}`;
  }
  if (layer) layer.style.opacity = `${Math.max(10, Math.min(100, Number(s.opacity) || 100)) / 100}`;
  if (!item) {
    if (mediaEl) { mediaEl.remove(); mediaEl = null; }
    lastUrl = '';
    if (!layer.querySelector('.dynbg-empty')) {
      const empty = document.createElement('div');
      empty.className = 'dynbg-empty';
      layer.insertBefore(empty, overlayEl);
    }
    return;
  }
  layer.querySelector('.dynbg-empty')?.remove();
  if (url === lastUrl && mediaEl) { tune(); return; }
  lastUrl = url;
  const next = document.createElement(item.kind === 'video' ? 'video' : 'img');
  next.className = 'dynbg-media';
  if (item.kind === 'video') {
    next.src = url;
    next.autoplay = true;
    next.loop = true;
    next.playsInline = true;
    next.muted = true; // autoplay policies: always start muted
    next.preload = 'auto';
  } else {
    next.src = url;
    next.alt = '';
  }
  next.dataset.fit = s.fit || 'cover';
  const blur = Math.max(0, Math.min(40, Number(s.blur) || 0));
  next.style.filter = blur ? `blur(${blur}px)` : '';
  if (mediaEl) mediaEl.remove();
  mediaEl = next;
  layer.insertBefore(next, overlayEl);
  tune();
}

function tune() {
  if (!mediaEl) return;
  const s = state.settings;
  mediaEl.dataset.fit = s.fit || 'cover';
  const blur = Math.max(0, Math.min(40, Number(s.blur) || 0));
  mediaEl.style.filter = blur ? `blur(${blur}px)` : '';
  if (mediaEl.tagName === 'VIDEO') {
    mediaEl.muted = true;
    const rate = Math.max(0.25, Math.min(2, Number(s.rate) || 1));
    mediaEl.playbackRate = rate;
    mediaEl.play().catch(() => {});
  }
  if (overlayEl) overlayEl.style.opacity = `${Math.max(0, Math.min(90, Number(s.dim) || 0)) / 100}`;
}

async function save(patch) {
  state.settings = { ...state.settings, ...patch };
  apply();
  try {
    await api.put(`/api/plugins/${ID}/settings`, { patch });
  } catch (err) { toast(err.message || '保存失败', 'err'); }
}

/* --------------------------------------------------------- settings page -- */

export async function renderSettings(el) {
  const css = document.createElement('style');
  css.textContent = `
  .dynbg-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; }
  .dynbg-tile { border: 1px solid var(--border); border-radius: 16px; overflow: hidden; background: var(--panel-2); cursor: pointer; transition: border-color .15s, transform .1s; }
  .dynbg-tile:hover { transform: translateY(-1px); border-color: var(--accent); }
  .dynbg-tile.active { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft); }
  .dynbg-thumb { aspect-ratio: 16/9; background: #0a0b10; display: grid; place-items: center; overflow: hidden; position: relative; }
  .dynbg-thumb img, .dynbg-thumb video { width: 100%; height: 100%; object-fit: cover; }
  .dynbg-thumb .tag { position: absolute; left: 8px; top: 8px; font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(0,0,0,.55); color: #ffd9b8; }
  .dynbg-meta { padding: 10px 12px; display: flex; align-items: center; gap: 8px; }
  .dynbg-meta .t { flex: 1; min-width: 0; font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dynbg-meta .s { font-size: 11.5px; color: var(--muted); }
  .dynbg-note { font-size: 12px; color: var(--warn); padding: 0 12px 10px; }
  .dynbg-sliders { display: grid; gap: 14px; margin-top: 18px; }
  .dynbg-slider { display: grid; grid-template-columns: 110px 1fr 52px; align-items: center; gap: 12px; font-size: 13px; color: var(--muted); }
  .dynbg-slider input[type=range] { width: 100%; accent-color: var(--accent); }
  .dynbg-slider b { color: var(--text); text-align: right; font-variant-numeric: tabular-nums; }
  .dynbg-drop { border: 1px dashed var(--border); border-radius: 16px; padding: 22px; text-align: center; color: var(--muted); font-size: 13px; }
  .dynbg-drop.over { border-color: var(--accent); color: var(--text); background: var(--accent-soft); }
  `;
  el.appendChild(css);

  el.innerHTML = `
    <div class="card card-pad" style="margin-bottom:16px">
      <div class="section-title">壁纸库<span class="spacer"></span>
        <button class="btn btn-sm" id="dbg-path">从本地文件夹导入</button>
        <button class="btn btn-sm btn-primary" id="dbg-upload">上传壁纸 / 压缩包</button>
      </div>
      <div class="dynbg-drop" id="dbg-drop">把视频、GIF、图片，或 Wallpaper Engine 壁纸压缩包拖到这里</div>
      <input type="file" id="dbg-file" accept="video/*,image/*,.zip" multiple hidden>
      <div id="dbg-list" style="margin-top:16px"></div>
    </div>
    <div class="card card-pad">
      <div class="section-title">显示效果</div>
      <div class="dynbg-sliders">
        <label class="dynbg-slider"><span>暗度</span><input type="range" id="dbg-dim" min="0" max="90" step="2"><b id="dbg-dim-v"></b></label>
        <label class="dynbg-slider"><span>模糊</span><input type="range" id="dbg-blur" min="0" max="24" step="1"><b id="dbg-blur-v"></b></label>
        <label class="dynbg-slider"><span>不透明度</span><input type="range" id="dbg-op" min="20" max="100" step="5"><b id="dbg-op-v"></b></label>
        <label class="dynbg-slider"><span>播放速度</span><input type="range" id="dbg-rate" min="0.25" max="2" step="0.25"><b id="dbg-rate-v"></b></label>
        <label class="dynbg-slider"><span>填充方式</span>
          <select class="select" id="dbg-fit" style="max-width:220px">
            <option value="cover">铺满（裁剪）</option>
            <option value="contain">完整显示</option>
            <option value="fill">拉伸铺满</option>
          </select><b></b>
        </label>
      </div>
    </div>`;

  const listEl = el.querySelector('#dbg-list');
  const fileEl = el.querySelector('#dbg-file');
  const dropEl = el.querySelector('#dbg-drop');

  const paint = () => {
    const s = state.settings;
    el.querySelector('#dbg-dim').value = s.dim ?? 38;
    el.querySelector('#dbg-dim-v').textContent = `${s.dim ?? 38}%`;
    el.querySelector('#dbg-blur').value = s.blur ?? 0;
    el.querySelector('#dbg-blur-v').textContent = `${s.blur ?? 0}px`;
    el.querySelector('#dbg-op').value = s.opacity ?? 100;
    el.querySelector('#dbg-op-v').textContent = `${s.opacity ?? 100}%`;
    el.querySelector('#dbg-rate').value = s.rate ?? 1;
    el.querySelector('#dbg-rate-v').textContent = `${s.rate ?? 1}×`;
    el.querySelector('#dbg-fit').value = s.fit || 'cover';

    if (!state.list.length) {
      listEl.innerHTML = `<div class="empty"><h3>还没有壁纸</h3><p>上传一个视频或 Wallpaper Engine 壁纸压缩包就能开始。</p></div>`;
      return;
    }
    const active = state.list.find(w => w.id === s.activeId) || state.list[0];
    listEl.innerHTML = `<div class="dynbg-grid">${state.list.map(w => `
      <div class="dynbg-tile ${w.id === active?.id ? 'active' : ''}" data-id="${w.id}">
        <div class="dynbg-thumb">
          ${w.kind === 'video'
            ? `<video src="${w.url}" muted loop preload="metadata" onmouseover="this.play()" onmouseout="this.pause()"></video>`
            : `<img src="${w.url}" loading="lazy" alt="">`}
          <span class="tag">${w.kind === 'video' ? '视频' : '图片'}${w.source === 'wallpaper-engine' ? ' · WE' : ''}</span>
        </div>
        <div class="dynbg-meta">
          <span class="t" title="${escapeHtml(w.title)}">${escapeHtml(w.title)}</span>
          <span class="s">${fmtBytes(w.size)}</span>
          <button class="icon-btn" data-del="${w.id}" title="删除" style="width:28px;height:28px">✕</button>
        </div>
        ${w.note ? `<div class="dynbg-note">${escapeHtml(w.note)}</div>` : ''}
      </div>`).join('')}</div>`;

    listEl.querySelectorAll('.dynbg-tile').forEach(tile => {
      tile.addEventListener('click', async ev => {
        if (ev.target.closest('[data-del]')) return;
        await save({ activeId: tile.dataset.id });
        paint();
      });
    });
    listEl.querySelectorAll('[data-del]').forEach(btn => {
      btn.addEventListener('click', async ev => {
        ev.stopPropagation();
        if (!await confirmDialog('删除这张壁纸？')) return;
        try {
          const res = await api.del(`${BASE}/${btn.dataset.del}`);
          state.list = res.wallpapers || [];
          await reload();
          paint();
        } catch (err) { toast(err.message || '删除失败', 'err'); }
      });
    });
  };

  const upload = async files => {
    if (!files.length) return;
    const fd = new FormData();
    for (const f of files) fd.append('file', f, f.name);
    toast('正在上传壁纸…', 'info');
    try {
      const res = await api.upload(`${BASE}/upload`, fd);
      state.list = res.wallpapers || [];
      await reload();
      paint();
      toast('已添加壁纸', 'ok');
    } catch (err) { toast(err.message || '上传失败', 'err'); }
  };

  el.querySelector('#dbg-upload').addEventListener('click', () => fileEl.click());
  fileEl.addEventListener('change', () => upload([...fileEl.files]));
  dropEl.addEventListener('dragover', e => { e.preventDefault(); dropEl.classList.add('over'); });
  dropEl.addEventListener('dragleave', () => dropEl.classList.remove('over'));
  dropEl.addEventListener('drop', e => {
    e.preventDefault();
    dropEl.classList.remove('over');
    upload([...e.dataTransfer.files]);
  });

  el.querySelector('#dbg-path').addEventListener('click', async () => {
    const p = prompt('输入壁纸文件夹或文件的完整路径（Wallpaper Engine 壁纸请填项目文件夹）：');
    if (!p) return;
    try {
      const res = await api.post(`${BASE}/import-path`, { path: p });
      state.list = res.wallpapers || [];
      await reload();
      paint();
      toast('已导入', 'ok');
    } catch (err) { toast(err.message || '导入失败', 'err'); }
  });

  const bind = (id, key, fmt = v => v) => {
    const input = el.querySelector(`#${id}`);
    input.addEventListener('input', () => {
      const v = Number(input.value);
      el.querySelector(`#${id}-v`).textContent = fmt(v);
      save({ [key]: v });
    });
  };
  bind('dbg-dim', 'dim', v => `${v}%`);
  bind('dbg-blur', 'blur', v => `${v}px`);
  bind('dbg-op', 'opacity', v => `${v}%`);
  bind('dbg-rate', 'rate', v => `${v}×`);
  el.querySelector('#dbg-fit').addEventListener('change', e => save({ fit: e.target.value }));

  await reload();
  paint();
}