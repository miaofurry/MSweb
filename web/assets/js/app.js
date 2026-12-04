/**
 * Application shell: authentication flow, navigation, routing, command palette,
 * theme handling and the global status indicator.
 */
import { mountIcons, icon } from './icons.js';
import { t, getLang, setLang, toggleLang, applyI18n } from './i18n.js';
import { api, setCsrf, setUnauthorizedHandler, toast, errorText, escapeHtml, modal } from './core.js';

/* ------------------------------------------------------------------ routes */

const ROUTES = [
  { id: 'dashboard', group: 'nav.group.main', icon: 'dashboard', load: () => import('./pages/dashboard.js') },
  { id: 'sites', group: 'nav.group.web', icon: 'globe', load: () => import('./pages/sites.js') },
  { id: 'files', group: 'nav.group.web', icon: 'folder', load: () => import('./pages/files.js') },
  { id: 'database', group: 'nav.group.data', icon: 'database', load: () => import('./pages/database.js') },
  { id: 'redis', group: 'nav.group.data', icon: 'bolt', load: () => import('./pages/redis.js') },
  { id: 'frp', group: 'nav.group.publish', icon: 'plug', load: () => import('./pages/frp.js') },
  { id: 'cloudflared', group: 'nav.group.publish', icon: 'cloud', load: () => import('./pages/cloudflared.js') },
  { id: 'ai', group: 'nav.group.ai', icon: 'sparkles', load: () => import('./pages/ai.js') },
  { id: 'logs', group: 'nav.group.ops', icon: 'logs', load: () => import('./pages/logs.js') },
  { id: 'backup', group: 'nav.group.ops', icon: 'archive', load: () => import('./pages/backup.js') },
  { id: 'stats', group: 'nav.group.ops', icon: 'chart', load: () => import('./pages/stats.js') },
  { id: 'terminal', group: 'nav.group.ops', icon: 'terminal', load: () => import('./pages/terminal.js') },
  { id: 'plugins', group: 'nav.group.system', icon: 'plug', load: () => import('./pages/plugins.js') },
  { id: 'settings', group: 'nav.group.system', icon: 'cog', load: () => import('./pages/settings.js') },
  { id: 'about', group: 'nav.group.system', icon: 'info', load: () => import('./pages/about.js') },
];

const state = {
  user: null,
  desktop: false,
  version: '',
  currentRoute: null,
  pageCleanup: null,
};

/* ------------------------------------------------------------------ helpers */

const $ = sel => document.querySelector(sel);
const show = el => el.classList.remove('hidden');
const hide = el => el.classList.add('hidden');

function parseHash() {
  const hash = location.hash.replace(/^#\/?/, '');
  const [pathPart, queryPart] = hash.split('?');
  const [route, sub] = pathPart.split('/');
  const query = Object.fromEntries(new URLSearchParams(queryPart || ''));
  return { route: route || 'dashboard', sub: sub || '', query };
}

/* ------------------------------------------------------------------- theme */

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  localStorage.setItem('msweb_theme', theme);
  const btn = $('#theme-toggle');
  if (btn) btn.innerHTML = icon(theme === 'light' ? 'sun' : 'moon');
}

function initTheme() {
  const saved = localStorage.getItem('msweb_theme') || 'dark';
  applyTheme(saved);
}

/* ------------------------------------------------------------------- login */

function bindLogin() {
  const form = $('#login-form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const errBox = $('#login-error');
    hide(errBox);
    const btn = $('#login-submit');
    btn.disabled = true;
    const original = btn.textContent;
    btn.innerHTML = '<span class="spinner"></span>';
    try {
      const data = await api.post('/api/auth/login', {
        username: $('#login-user').value.trim(),
        password: $('#login-pass').value,
      });
      setCsrf(data.csrf);
      state.user = data.users ? data.users[0] : data.user;
      if (data.mustChange || data.user?.mustChange) {
        enterForceChange(true);
        return;
      }
      await enterApp(data.user, data.csrf);
    } catch (err) {
      errBox.textContent = errorText(err);
      show(errBox);
    } finally {
      btn.disabled = false;
      btn.textContent = original;
    }
  });
}

/* -------------------------------------------------- forced credential change */

function bindForce() {
  const pw = $('#force-password');
  const strength = $('#force-strength');
  pw.addEventListener('input', () => {
    const v = pw.value;
    let score = 0;
    if (v.length >= 8) score++;
    if (v.length >= 12) score++;
    if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++;
    if (/\d/.test(v)) score++;
    if (/[^A-Za-z0-9]/.test(v)) score++;
    const pct = Math.min(100, score * 20);
    const color = score <= 2 ? 'var(--danger)' : score <= 3 ? 'var(--warn)' : 'var(--ok)';
    strength.innerHTML = `<span style="width:${pct}%;background:${color}"></span>`;
  });

  $('#force-form').addEventListener('submit', async e => {
    e.preventDefault();
    const errBox = $('#force-error');
    hide(errBox);
    const password = $('#force-password').value;
    if (password !== $('#force-confirm').value) {
      errBox.textContent = t('err.auth.password_mismatch');
      show(errBox);
      return;
    }
    try {
      const data = await api.post('/api/auth/change-credentials', {
        currentPassword: $('#force-current').value,
        username: $('#force-username').value.trim(),
        password,
      });
      setCsrf(data.csrf);
      toast(t('common.saved'), 'ok');
      await enterApp(data.user, data.csrf);
    } catch (err) {
      errBox.textContent = errorText(err);
      show(errBox);
    }
  });
}

function enterForceChange(first = false) {
  hide($('#login-view'));
  hide($('#app'));
  hide($('#boot'));
  show($('#force-view'));
  if (first) $('#force-current').value = $('#login-pass').value;
  applyI18n(document);
}

/* ---------------------------------------------------------------- app boot */

function buildNav() {
  const nav = $('#nav');
  let html = '';
  let lastGroup = '';
  for (const route of ROUTES) {
    if (route.group !== lastGroup) {
      html += `<div class="nav-group">${t(route.group)}</div>`;
      lastGroup = route.group;
    }
    html += `<a class="nav-item" href="#/${route.id}" data-route="${route.id}">${icon(route.icon)}<span>${t('nav.' + route.id)}</span></a>`;
  }
  nav.innerHTML = html;
  nav.querySelectorAll('.nav-item').forEach(item => {
    item.addEventListener('click', () => {
      if (window.innerWidth <= 860) $('#sidebar').classList.remove('open');
    });
  });
}

function updateActiveNav(route) {
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.route === route);
  });
}

async function enterApp(user, csrfToken) {
  state.user = user;
  setCsrf(csrfToken);
  hide($('#login-view'));
  hide($('#force-view'));
  show($('#app'));
  applyI18n(document);
  buildNav();
  $('#user-name').textContent = user.username;
  $('#user-avatar').textContent = (user.username || 'M').slice(0, 1).toUpperCase();

  try {
    const meta = await api.get('/api/update/version');
    state.version = meta.version;
    $('#brand-ver').textContent = 'v' + meta.version;
  } catch { /* non-fatal */ }

  await navigate();
  startStatusPolling();

  // Plugins: paint the background layer, start the music dock, etc.
  try {
    const { startPlugins } = await import('./plugin-host.js');
    startPlugins();
  } catch { /* plugins are optional */ }
}

/* -------------------------------------------------------------- navigation */

async function navigate() {
  const { route, sub, query } = parseHash();
  const def = ROUTES.find(r => r.id === route) || ROUTES[0];
  state.currentRoute = def.id;

  if (state.pageCleanup) { try { state.pageCleanup(); } catch { /* ignore */ } state.pageCleanup = null; }

  updateActiveNav(def.id);
  document.title = `${t('nav.' + def.id)} · MSweb`;

  const crumbs = $('#crumbs');
  crumbs.innerHTML = `<span>${t('app.name')}</span><svg viewBox="0 0 24 24" class="ic sm"><use href="#i-chevron"></use></svg><span class="cur">${t('nav.' + def.id)}</span>`;

  const page = $('#page');
  page.innerHTML = '<div class="page-inner"></div>';
  const inner = page.querySelector('.page-inner');

  try {
    const mod = await def.load();
    const ctx = { sub, query, user: state.user, navigate, setCleanup: fn => { state.pageCleanup = fn; } };
    await mod.render(inner, ctx);
    applyI18n(inner);
  } catch (err) {
    inner.innerHTML = `<div class="card card-pad"><h3>${t('common.error')}</h3><p class="muted">${escapeHtml(errorText(err))}</p></div>`;
    console.error(err);
  }
}

/* ---------------------------------------------------------------- polling */

let statusTimer = null;
function startStatusPolling() {
  clearInterval(statusTimer);
  const tick = async () => {
    try {
      const data = await api.get('/api/system/components');
      const comps = Object.values(data.statuses || {});
      const running = comps.filter(c => c.running).length;
      const available = comps.filter(c => c.available).length;
      const el = $('#global-status');
      const cls = running === available && running > 0 ? 'up' : running > 0 ? 'warn' : '';
      el.innerHTML = `<span class="dot ${cls}"></span>${running}/${available}`;
      el.title = comps.map(c => `${c.label}: ${c.state}`).join('\n');
    } catch { /* ignore */ }
  };
  tick();
  statusTimer = setInterval(tick, 8000);
}

/* --------------------------------------------------------- command palette */

function openPalette() {
  const box = $('#palette');
  show(box);
  const input = $('#palette-search');
  input.value = '';
  renderPalette('');
  setTimeout(() => input.focus(), 30);
}

function renderPalette(q) {
  const list = $('#palette-list');
  const query = q.toLowerCase();
  const items = ROUTES
    .map(r => ({ type: 'route', id: r.id, label: t('nav.' + r.id), icon: r.icon }))
    .filter(item => !query || item.label.toLowerCase().includes(query));
  if (!items.length) {
    list.innerHTML = `<div class="palette-item">${t('common.noData')}</div>`;
    return;
  }
  list.innerHTML = items.map((item, i) => `<div class="palette-item ${i === 0 ? 'active' : ''}" data-route="${item.id}">${icon(item.icon)}<span>${escapeHtml(item.label)}</span></div>`).join('');
  list.querySelectorAll('.palette-item').forEach(el => {
    el.addEventListener('click', () => { closePalette(); location.hash = '#/' + el.dataset.route; });
  });
}

function closePalette() { hide($('#palette')); }

function bindPalette() {
  $('#palette-btn')?.addEventListener('click', openPalette);
  $('#palette')?.addEventListener('click', e => { if (e.target.id === 'palette') closePalette(); });
  const input = $('#palette-search');
  input.addEventListener('input', () => renderPalette(input.value));
  input.addEventListener('keydown', e => {
    const items = [...document.querySelectorAll('.palette-item')];
    let idx = items.findIndex(i => i.classList.contains('active'));
    if (e.key === 'ArrowDown') { e.preventDefault(); items[idx]?.classList.remove('active'); idx = Math.min(items.length - 1, idx + 1); items[idx]?.classList.add('active'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[idx]?.classList.remove('active'); idx = Math.max(0, idx - 1); items[idx]?.classList.add('active'); }
    else if (e.key === 'Enter') { e.preventDefault(); items[idx]?.click(); }
    else if (e.key === 'Escape') closePalette();
  });
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    if (e.key === 'Escape') closePalette();
  });
}

/* -------------------------------------------------------------- topbar bits */

function bindTopbar() {
  $('#theme-toggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });
  const langBtn = $('#lang-toggle');
  langBtn.textContent = getLang() === 'zh' ? 'EN' : '中';
  langBtn.addEventListener('click', () => {
    toggleLang();
    langBtn.textContent = getLang() === 'zh' ? 'EN' : '中';
    buildNav();
    updateActiveNav(state.currentRoute);
    applyI18n(document);
    navigate();
  });

  $('#sidebar-toggle')?.addEventListener('click', () => $('#sidebar').classList.toggle('open'));

  const userBtn = $('#user-btn');
  const userMenu = $('#user-menu');
  userBtn.addEventListener('click', e => { e.stopPropagation(); userMenu.classList.toggle('hidden'); });
  document.addEventListener('click', () => userMenu.classList.add('hidden'));
  if (state.desktop) userMenu.querySelector('[data-act="logout"]')?.remove();
  userMenu.querySelectorAll('button').forEach(btn => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      if (act === 'logout') logout();
      else if (act === 'settings') location.hash = '#/settings';
      else if (act === 'account') openAccountDialog();
    });
  });
}

async function openAccountDialog() {
  const ref = modal({
    title: t('nav.account'),
    body: `
      <label class="field"><span>${t('set.lang')}</span>
        <select id="acct-lang" class="select"><option value="zh">中文</option><option value="en">English</option></select></label>
      <label class="field"><span>${t('set.theme')}</span>
        <select id="acct-theme" class="select"><option value="dark">Dark</option><option value="light">Light</option></select></label>
      ${state.desktop ? '' : `<hr class="hr">
      <h4 style="margin:0 0 12px">${t('force.password')}</h4>
      <label class="field"><span>${t('force.current')}</span><input id="acct-cur" type="password"></label>
      <label class="field"><span>${t('force.password')}</span><input id="acct-new" type="password"></label>
      <div id="acct-msg" class="form-error hidden"></div>`}`,
    actions: [
      { label: t('common.cancel'), className: 'btn-ghost' },
      { label: t('common.save'), className: 'btn-primary', onClick: async ({ mask }) => {
        const lang = mask.querySelector('#acct-lang').value;
        const theme = mask.querySelector('#acct-theme').value;
        setLang(lang); applyTheme(theme);
        const cur = mask.querySelector('#acct-cur').value;
        const nw = mask.querySelector('#acct-new').value;
        if (cur && nw) {
          try {
            await api.post('/api/auth/password', { currentPassword: cur, password: nw });
            toast(t('common.saved'), 'ok');
          } catch (err) {
            const box = mask.querySelector('#acct-msg');
            box.textContent = errorText(err); box.classList.remove('hidden');
            return false;
          }
        }
        location.reload();
        return true;
      } },
    ],
  });
  ref.mask.querySelector('#acct-lang').value = getLang();
  ref.mask.querySelector('#acct-theme').value = document.documentElement.getAttribute('data-theme') || 'dark';
}

async function logout() {
  try { await api.post('/api/auth/logout', {}); } catch { /* ignore */ }
  location.reload();
}

/* ------------------------------------------------------------------- start */

async function boot() {
  mountIcons();
  initTheme();
  applyI18n(document);

  const langBtn = $('#lang-toggle');
  if (langBtn) langBtn.textContent = getLang() === 'zh' ? 'EN' : '中';

  setUnauthorizedHandler(() => {
    hide($('#app'));
    show($('#login-view'));
  });

  bindLogin();
  bindForce();
  bindPalette();
  bindTopbar();

  window.addEventListener('hashchange', () => { if (state.user) navigate(); });

  // Try to restore an existing session.
  try {
    const me = await api.get('/api/auth/me');
    state.desktop = Boolean(me.desktop);
    if (state.desktop) document.body.classList.add('desktop-mode');
    if (me.user?.mustChange) { enterForceChange(false); hide($('#boot')); return; }
    setCsrf(me.csrf);
    hide($('#boot'));
    await enterApp(me.user, me.csrf);
    return;
  } catch {
    hide($('#boot'));
    show($('#login-view'));
    applyI18n(document);
  }
}

boot();
