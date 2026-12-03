/**
 * Core client utilities: API wrapper, toasts, modals, route helpers, formatters.
 * Everything is framework-free and works offline.
 */
import { t } from './i18n.js';
import { icon } from './icons.js';

/* -------------------------------------------------------------------- api */

let csrf = '';
let onUnauthorized = null;
export function setCsrf(token) { csrf = token || ''; }
export function getCsrf() { return csrf; }
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export class ApiError extends Error {
  constructor(payload) {
    super(payload?.message || payload?.code || 'error');
    this.code = payload?.code || 'error';
    this.params = payload?.params || {};
    this.status = payload?.status || 0;
  }
}

async function request(method, path, { body, query, raw, form } = {}) {
  let url = path;
  if (query) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    if ([...qs].length) url += (url.includes('?') ? '&' : '?') + qs.toString();
  }
  const headers = { 'X-MSWeb-Lang': localStorage.getItem('msweb_lang') || 'zh' };
  if (csrf && method !== 'GET') headers['X-CSRF-Token'] = csrf;
  let payload;
  if (form) { payload = form; }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }

  const res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin' });
  if (res.status === 401) {
    if (onUnauthorized) onUnauthorized();
    throw new ApiError({ code: 'auth.required', status: 401, message: t('common.error') });
  }
  if (raw) return res;
  const type = res.headers.get('content-type') || '';
  if (!type.includes('application/json')) {
    if (!res.ok) throw new ApiError({ code: 'http.' + res.status, status: res.status, message: `HTTP ${res.status}` });
    return res;
  }
  const json = await res.json();
  if (!json.ok) throw new ApiError({ ...json, status: res.status });
  return json.data;
}

export const api = {
  get: (path, opts) => request('GET', path, opts),
  post: (path, body, opts) => request('POST', path, { ...opts, body }),
  put: (path, body, opts) => request('PUT', path, { ...opts, body }),
  del: (path, opts) => request('DELETE', path, opts),
  upload: (path, formData) => request('POST', path, { form: formData }),
  raw: (path, opts) => request('GET', path, { ...opts, raw: true }),
};

export function errorText(err) {
  if (err instanceof ApiError) {
    const key = `err.${err.code}`;
    const translated = t(key);
    if (translated !== key) return translated;
    return err.params?.detail ? `${err.code}: ${err.params.detail}` : err.code;
  }
  return err?.message || t('common.error');
}

/* ----------------------------------------------------------------- toasts */

export function toast(message, kind = 'ok', title = '') {
  const host = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const iconName = kind === 'err' ? 'alert' : kind === 'warn' ? 'alert' : 'check';
  el.innerHTML = `${icon(iconName)}<div class="body">${title ? `<b>${escapeHtml(title)}</b>` : ''}${escapeHtml(message)}</div>`;
  host.appendChild(el);
  setTimeout(() => {
    el.style.transition = 'opacity .25s, transform .25s';
    el.style.opacity = '0';
    el.style.transform = 'translateX(30px)';
    setTimeout(() => el.remove(), 260);
  }, kind === 'err' ? 6000 : 3400);
}

/* ----------------------------------------------------------------- modals */

export function modal({ title, body, actions = [], wide = false, onClose }) {
  const root = document.getElementById('modal-root');
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.innerHTML = `
    <div class="modal ${wide ? 'wide' : ''}">
      <div class="modal-head"><h3>${escapeHtml(title || '')}</h3>
        <button class="icon-btn" data-close>${icon('close')}</button></div>
      <div class="modal-body">${body || ''}</div>
      ${actions.length ? '<div class="modal-foot"></div>' : ''}
    </div>`;
  const foot = mask.querySelector('.modal-foot');
  const close = () => { mask.remove(); onClose?.(); };
  mask.querySelector('[data-close]').addEventListener('click', close);
  mask.addEventListener('click', e => { if (e.target === mask) close(); });
  actions.forEach(action => {
    const btn = document.createElement('button');
    btn.className = `btn ${action.className || ''}`;
    btn.innerHTML = action.label;
    btn.addEventListener('click', async () => {
      if (action.onClick) {
        const keep = await action.onClick({ close, mask, button: btn });
        if (keep === false) return;
      }
      if (action.keepOpen !== true) close();
    });
    foot.appendChild(btn);
  });
  root.appendChild(mask);
  const firstInput = mask.querySelector('input, textarea, select');
  if (firstInput) setTimeout(() => firstInput.focus(), 50);
  return { close, mask, bodyEl: mask.querySelector('.modal-body') };
}

export function confirmDialog(message, { danger = false, title = t('common.confirm') } = {}) {
  return new Promise(resolve => {
    let done = false;
    modal({
      title,
      body: `<p style="margin:0">${escapeHtml(message)}</p>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost', onClick: () => { done = true; resolve(false); } },
        { label: t('common.confirm'), className: danger ? 'btn-danger' : 'btn-primary', onClick: () => { done = true; resolve(true); } },
      ],
      onClose: () => { if (!done) resolve(false); },
    });
  });
}

export function promptDialog(title, { label = '', value = '', placeholder = '', type = 'text' } = {}) {
  return new Promise(resolve => {
    let done = false;
    let inputEl;
    const ref = modal({
      title,
      body: `<label class="field"><span>${escapeHtml(label)}</span><input id="__prompt" type="${type}" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}"></label>`,
      actions: [
        { label: t('common.cancel'), className: 'btn-ghost', onClick: () => { done = true; resolve(null); } },
        { label: t('common.confirm'), className: 'btn-primary', onClick: ({ mask }) => { done = true; resolve(mask.querySelector('#__prompt').value); } },
      ],
      onClose: () => { if (!done) resolve(null); },
    });
    inputEl = ref.mask.querySelector('#__prompt');
    inputEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') { done = true; resolve(inputEl.value); ref.close(); }
    });
  });
}

/* --------------------------------------------------------------- formatters */

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtBytes(n) {
  if (!n || n < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtNum(n) {
  if (n === null || n === undefined) return '0';
  return Number(n).toLocaleString();
}

export function fmtTime(ts) {
  if (!ts) return t('common.never');
  const d = new Date(typeof ts === 'number' ? ts : Date.parse(ts));
  if (isNaN(d)) return t('common.never');
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function timeAgo(ts) {
  if (!ts) return t('common.never');
  const diff = Date.now() - (typeof ts === 'number' ? ts : Date.parse(ts));
  const s = Math.floor(diff / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export function fmtDuration(ms) {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

export function statusBadge(state) {
  const map = { running: ['ok', 'common.running'], stopped: ['', 'common.stopped'], starting: ['warn', 'common.starting'], stopping: ['warn', 'common.starting'], crashed: ['danger', 'common.crashed'], failed: ['danger', 'common.failed'] };
  const [cls, key] = map[state] || ['', 'common.stopped'];
  return `<span class="badge ${cls}"><span class="dot ${cls}"></span>${t(key)}</span>`;
}

export function copyText(text) {
  navigator.clipboard?.writeText(text).then(() => toast(t('common.copiedHint'), 'ok')).catch(() => {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast(t('common.copiedHint'), 'ok'); } catch { /* ignore */ }
    ta.remove();
  });
}

export function spinner(label = t('common.loading')) {
  return `<div class="loading-center"><span class="spinner"></span><span>${escapeHtml(label)}</span></div>`;
}

export function emptyState(iconName, title, hint = '', actionHtml = '') {
  return `<div class="empty">${icon(iconName, 'ic-lg')}<h3>${escapeHtml(title)}</h3>${hint ? `<p>${escapeHtml(hint)}</p>` : ''}${actionHtml}</div>`;
}

/** Simple debounce. */
export function debounce(fn, ms = 300) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

export { icon };
