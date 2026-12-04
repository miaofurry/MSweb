/** Music player — browser side: a glass dock in the corner plus a library page. */
import { api, toast, escapeHtml, fmtBytes, confirmDialog } from '/assets/js/core.js';

const ID = 'music-player';
const BASE = `/api/p/${ID}`;
const DEFAULTS = { volume: 0.7, loop: 'all', currentId: null };

let audio = null;
let dock = null;
let tracks = [];
let settings = { ...DEFAULTS };
let mounted = false;

function ensureStyle() {
  if (document.getElementById('mp-style')) return;
  const style = document.createElement('style');
  style.id = 'mp-style';
  style.textContent = `
  body.has-player .toasts { bottom: 116px; }
  #mp-dock { position: fixed; right: 22px; bottom: 22px; z-index: 240; width: 340px; max-width: calc(100vw - 32px);
    border-radius: 18px; padding: 12px 14px; color: var(--text); font-size: 13px;
    background: rgba(18,19,26,.8); border: 1px solid rgba(255,255,255,.16);
    box-shadow: 0 18px 50px -20px rgba(0,0,0,.85), inset 0 1px 0 rgba(255,255,255,.18);
    backdrop-filter: blur(22px) saturate(170%); -webkit-backdrop-filter: blur(22px) saturate(170%); }
  #mp-dock .mp-row { display: flex; align-items: center; gap: 10px; }
  #mp-dock .mp-art { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; flex: 0 0 auto;
    background: linear-gradient(140deg, var(--accent), #ff5ca8); color: #fff; font-size: 18px; }
  #mp-dock .mp-info { flex: 1; min-width: 0; }
  #mp-dock .mp-title { font-weight: 620; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #mp-dock .mp-sub { font-size: 11.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #mp-dock .mp-btns { display: flex; align-items: center; gap: 4px; }
  #mp-dock button { border: none; background: none; color: var(--muted); width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; font-size: 14px; }
  #mp-dock button:hover { background: rgba(255,255,255,.1); color: var(--text); }
  #mp-dock button.on { color: var(--accent); }
  #mp-bar { height: 4px; border-radius: 999px; background: rgba(255,255,255,.14); margin: 10px 0 4px; cursor: pointer; position: relative; }
  #mp-bar > i { position: absolute; inset: 0 auto 0 0; width: 0; border-radius: 999px; background: linear-gradient(90deg, var(--accent), #ff9f6b); }
  #mp-dock .mp-bottom { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); }
  #mp-dock .mp-vol { width: 70px; accent-color: var(--accent); }
  #mp-list { max-height: 0; overflow: hidden; transition: max-height .22s ease; }
  #mp-dock.open #mp-list { max-height: 210px; overflow-y: auto; margin-top: 8px; }
  #mp-list .mp-track { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 9px; cursor: pointer; }
  #mp-list .mp-track:hover { background: rgba(255,255,255,.08); }
  #mp-list .mp-track.active { background: rgba(255,122,60,.2); color: #ffd9b8; }
  #mp-list .mp-track span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #mp-list .mp-empty { color: var(--muted); font-size: 12px; padding: 10px 8px; }
  `;
  document.head.appendChild(style);
}

/* ----------------------------------------------------------------- mount -- */

export async function mount(host) {
  ensureStyle();
  if (mounted) return;
  mounted = true;
  await load();
  buildDock();
  host?.on?.('settings-changed', loadAndPaint);
}

async function load() {
  try {
    const data = await api.get(`${BASE}/tracks`);
    tracks = data.tracks || [];
    settings = { ...DEFAULTS, ...(data.settings || {}) };
  } catch { tracks = []; }
}

function current() {
  return tracks.find(t => t.id === settings.currentId) || tracks[0] || null;
}

function buildDock() {
  if (dock) return;
  dock = document.createElement('div');
  dock.id = 'mp-dock';
  dock.innerHTML = `
    <div class="mp-row">
      <div class="mp-art">♪</div>
      <div class="mp-info"><div class="mp-title">音乐播放器</div><div class="mp-sub">还没有歌曲</div></div>
      <div class="mp-btns">
        <button data-act="prev" title="上一首">⏮</button>
        <button data-act="play" title="播放/暂停">▶</button>
        <button data-act="next" title="下一首">⏭</button>
        <button data-act="list" title="播放列表">☰</button>
      </div>
    </div>
    <div id="mp-bar"><i></i></div>
    <div class="mp-bottom">
      <span data-time>0:00 / 0:00</span>
      <span style="flex:1"></span>
      <button data-act="loop" title="循环模式" style="width:22px;height:22px;font-size:12px">🔁</button>
      <input class="mp-vol" type="range" min="0" max="100" step="1" title="音量">
    </div>
    <div id="mp-list"></div>`;
  document.body.appendChild(dock);
  document.body.classList.add('has-player');

  audio = new Audio();
  audio.preload = 'metadata';
  audio.volume = Number(settings.volume ?? 0.7);
  dock.querySelector('.mp-vol').value = Math.round(audio.volume * 100);

  dock.querySelectorAll('button[data-act]').forEach(btn => {
    btn.addEventListener('click', () => act(btn.dataset.act));
  });
  dock.querySelector('.mp-vol').addEventListener('input', e => {
    audio.volume = Number(e.target.value) / 100;
    save({ volume: audio.volume });
  });
  const bar = dock.querySelector('#mp-bar');
  bar.addEventListener('click', e => {
    if (!audio.duration) return;
    const rect = bar.getBoundingClientRect();
    audio.currentTime = ((e.clientX - rect.left) / rect.width) * audio.duration;
  });

  audio.addEventListener('timeupdate', paintProgress);
  audio.addEventListener('ended', () => act('next', true));
  audio.addEventListener('play', () => paintState());
  audio.addEventListener('pause', () => paintState());
  audio.addEventListener('error', () => {
    const t = current();
    if (t) toast(`无法播放：${t.title}`, 'err');
  });
  loadAndPaint();
}

async function loadAndPaint() {
  await load();
  paintState();
  paintList();
}

function fmtTime(sec) {
  if (!Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

function paintProgress() {
  if (!dock || !audio) return;
  const pct = audio.duration ? (audio.currentTime / audio.duration) * 100 : 0;
  dock.querySelector('#mp-bar > i').style.width = `${pct}%`;
  dock.querySelector('[data-time]').textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
}

function paintState() {
  if (!dock) return;
  const t = current();
  dock.querySelector('.mp-title').textContent = t ? t.title : '音乐播放器';
  dock.querySelector('.mp-sub').textContent = t
    ? `${tracks.length} 首 · ${t.ext.replace('.', '').toUpperCase()}`
    : '还没有歌曲';
  const playBtn = dock.querySelector('[data-act="play"]');
  playBtn.textContent = audio && !audio.paused ? '⏸' : '▶';
  const loopBtn = dock.querySelector('[data-act="loop"]');
  const mode = settings.loop || 'all';
  loopBtn.classList.toggle('on', mode !== 'off');
  loopBtn.textContent = mode === 'one' ? '🔂' : mode === 'off' ? '➡' : '🔁';
  if (audio && t && audio.dataset.trackId !== t.id && !audio.src.endsWith(t.url)) {
    audio.src = t.url;
    audio.dataset.trackId = t.id;
  }
  paintProgress();
}

function paintList() {
  if (!dock) return;
  const el = dock.querySelector('#mp-list');
  if (!tracks.length) { el.innerHTML = '<div class="mp-empty">还没有歌曲，到「插件 → 音乐播放器」里上传。</div>'; return; }
  const cur = current();
  el.innerHTML = tracks.map(t => `
    <div class="mp-track ${cur && cur.id === t.id ? 'active' : ''}" data-id="${t.id}">
      <span>${escapeHtml(t.title)}</span>
      <small style="color:var(--muted)">${fmtBytes(t.size)}</small>
    </div>`).join('');
  el.querySelectorAll('.mp-track').forEach(row => {
    row.addEventListener('click', async () => {
      settings.currentId = row.dataset.id;
      await save({ currentId: row.dataset.id });
      playCurrent();
      paintState();
      paintList();
    });
  });
}

function playCurrent() {
  const t = current();
  if (!t || !audio) return;
  if (audio.dataset.trackId !== t.id) {
    audio.src = t.url;
    audio.dataset.trackId = t.id;
  }
  audio.play().catch(() => toast('浏览器拦截了自动播放，请再点一次播放', 'warn'));
}

async function save(patch) {
  settings = { ...settings, ...patch };
  try { await api.put(`/api/plugins/${ID}/settings`, { patch }); } catch { /* non fatal */ }
}

function step(delta) {
  if (!tracks.length) return;
  const idx = tracks.findIndex(t => t.id === current()?.id);
  const next = tracks[(idx + delta + tracks.length) % tracks.length];
  settings.currentId = next.id;
  save({ currentId: next.id });
  audio.dataset.trackId = '';
  playCurrent();
  paintState();
  paintList();
}

function act(name, auto = false) {
  if (!dock) return;
  if (name === 'play') {
    if (!tracks.length) { toast('先上传几首歌吧', 'info'); return; }
    if (!audio.src) { playCurrent(); return; }
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  } else if (name === 'next') {
    if (settings.loop === 'one' && auto) { audio.currentTime = 0; audio.play().catch(() => {}); return; }
    step(1);
  } else if (name === 'prev') {
    step(-1);
  } else if (name === 'list') {
    dock.classList.toggle('open');
    paintList();
  } else if (name === 'loop') {
    const order = ['all', 'one', 'off'];
    const next = order[(order.indexOf(settings.loop || 'all') + 1) % order.length];
    settings.loop = next;
    save({ loop: next });
    paintState();
  }
}

/* --------------------------------------------------------- settings page -- */

export async function renderSettings(el) {
  el.innerHTML = `
    <div class="card card-pad" style="margin-bottom:16px">
      <div class="section-title">曲库<span class="spacer"></span>
        <button class="btn btn-sm btn-primary" id="mp-upload">上传音乐</button>
      </div>
      <input type="file" id="mp-file" accept="audio/*,.mp3,.flac,.wav,.m4a,.aac,.ogg" multiple hidden>
      <div id="mp-lib"></div>
    </div>
    <div class="card card-pad">
      <div class="section-title">播放器</div>
      <p class="muted" style="margin:0 0 14px">小播放器固定在面板右下角，切页不会中断播放。</p>
      <div class="row wrap">
        <button class="btn" id="mp-play">播放 / 暂停</button>
        <button class="btn" id="mp-next">下一首</button>
        <span class="badge" id="mp-count"></span>
      </div>
    </div>`;

  const lib = el.querySelector('#mp-lib');
  const fileEl = el.querySelector('#mp-file');

  const paint = () => {
    el.querySelector('#mp-count').textContent = `${tracks.length} 首`;
    if (!tracks.length) {
      lib.innerHTML = `<div class="empty"><h3>曲库是空的</h3><p>支持 mp3 / flac / wav / m4a / ogg。</p></div>`;
      return;
    }
    lib.innerHTML = `<div class="table-wrap"><table class="tbl"><thead><tr><th>标题</th><th>格式</th><th class="num">大小</th><th></th></tr></thead><tbody>
      ${tracks.map(t => `<tr><td>${escapeHtml(t.title)}</td><td>${t.ext.replace('.', '').toUpperCase()}</td><td class="num">${fmtBytes(t.size)}</td>
      <td style="text-align:right"><button class="btn btn-sm" data-play="${t.id}">播放</button>
      <button class="btn btn-sm btn-danger" data-del="${t.id}">删除</button></td></tr>`).join('')}
      </tbody></table></div>`;
    lib.querySelectorAll('[data-play]').forEach(b => b.addEventListener('click', async () => {
      settings.currentId = b.dataset.play;
      await save({ currentId: b.dataset.play });
      audio.dataset.trackId = '';
      playCurrent();
      paintState();
    }));
    lib.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      if (!await confirmDialog('删除这首歌？')) return;
      try {
        const res = await api.del(`${BASE}/${b.dataset.del}`);
        tracks = res.tracks || [];
        if (settings.currentId === b.dataset.del) {
          settings.currentId = tracks[0]?.id || null;
          await save({ currentId: settings.currentId });
          if (audio) { audio.pause(); audio.src = ''; audio.dataset.trackId = ''; }
        }
        paintState(); paint(); paintList();
      } catch (err) { toast(err.message || '删除失败', 'err'); }
    }));
  };

  el.querySelector('#mp-upload').addEventListener('click', () => fileEl.click());
  fileEl.addEventListener('change', async () => {
    const files = [...fileEl.files];
    if (!files.length) return;
    const fd = new FormData();
    for (const f of files) fd.append('file', f, f.name);
    toast('正在上传…', 'info');
    try {
      const res = await api.upload(`${BASE}/upload`, fd);
      tracks = res.tracks || [];
      paint(); paintState(); paintList();
      toast(`已添加 ${res.added?.length || 0} 首`, 'ok');
    } catch (err) { toast(err.message || '上传失败', 'err'); }
  });
  el.querySelector('#mp-play').addEventListener('click', () => act('play'));
  el.querySelector('#mp-next').addEventListener('click', () => act('next'));

  await load();
  paint();
  paintState();
  paintList();
}