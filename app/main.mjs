#!/usr/bin/env node
/**
 * MSweb Pro — entry point.
 *
 * Boot order: dirs → config → orphan reaping → integrity → first-run account →
 * panel port → component config files → HTTP routes → services → scheduler.
 *
 * Console contract:
 *   • first run (or after a reset) prints Panel URL + username + password ONCE
 *   • every later start prints only the Panel URL
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';

import { ensureDirs, migrateLegacyData, relocateComponents, BOOT_MIGRATION, LOGS, DATA, ROOT, COMPONENTS, RUN, RUNTIME_ROOT, RELOCATED } from './paths.mjs';
import { cfg } from './store.mjs';
import { logbus } from './logbus.mjs';
import { procs } from './procman.mjs';
import { sessions } from './session.mjs';
import { verify as verifyIntegrity } from './integrity.mjs';
import { isFree } from './ports.mjs';
import { createServer, setAuthHooks } from './httpd.mjs';
import { ensureComponentConfigs } from './bootstrap_conf.mjs';
import { startScheduler, stopScheduler } from './scheduler.mjs';
import { APP_NAME, VERSION, BUILD, GITHUB_URL, LICENSE } from './version.mjs';

const C = {
  reset: '\x1b[0m', bold: '\x1b[1m', dim: '\x1b[2m',
  orange: '\x1b[38;5;209m', green: '\x1b[38;5;114m', red: '\x1b[38;5;203m',
  yellow: '\x1b[38;5;221m', blue: '\x1b[38;5;111m', gray: '\x1b[38;5;245m',
};

const BANNER = String.raw`
   __  __ _____  __        __
  |  \/  / ____| \ \      / /__  _   _| |__
  | |\/| \___ \  \ \ /\ / / _ \| | | | '_ \
  | |  | |___) |  \ V  V / (_) | |_| | |_) |
  |_|  |_|____/    \_/\_/ \___/ \__,_|_.__/
`;

const state = { server: null, port: 0, host: '', url: '', startedAt: Date.now() };

function line(char = '─', width = 66) { return char.repeat(width); }
function say(text = '') { process.stdout.write(text + '\n'); }

function writeCredentials(username, password, url) {
  const file = path.join(LOGS, 'initial-credentials.log');
  const body = [
    'MSweb initial credentials (shown once / 仅显示一次)',
    `time     : ${new Date().toISOString()}`,
    `panel    : ${url}`,
    `username : ${username}`,
    `password : ${password}`,
    '',
    'You must change both the username and the password at first sign-in.',
    '首次登录必须同时修改用户名与密码。修改后请删除本文件。',
    '',
  ].join('\n');
  try { fs.mkdirSync(LOGS, { recursive: true }); fs.writeFileSync(file, body, { encoding: 'utf8' }); } catch { /* ignore */ }
  return file;
}

function bannerFirstRun({ username, password, url, file }) {
  say(`${C.orange}${BANNER}${C.reset}`);
  say(`  ${C.bold}${APP_NAME} v${VERSION}${C.reset} ${C.gray}${BUILD}${C.reset}  —  portable web stack · Windows / Linux`);
  say(`  ${C.gray}${line()}${C.reset}`);
  say(`  ${C.green}✔ 首次初始化完成 / First-time setup finished${C.reset}`);
  say('');
  say(`  ${C.bold}面板地址  Panel URL ${C.reset}: ${C.blue}${url}${C.reset}`);
  say(`  ${C.bold}初始用户名 Username  ${C.reset}: ${C.yellow}${username}${C.reset}`);
  say(`  ${C.bold}初始密码  Password  ${C.reset}: ${C.yellow}${password}${C.reset}`);
  say('');
  say(`  ${C.red}! 该账号密码只显示这一次，请立即保存。${C.reset}`);
  say(`  ${C.red}! Shown only once — save it now.${C.reset}`);
  say(`  ${C.gray}> 已写入 / saved to: ${file}${C.reset}`);
  say(`  ${C.gray}${line('·')}${C.reset}`);
  say(`  ${C.gray}数据目录 Data : ${DATA}${C.reset}`);
  say(`  ${C.gray}组件目录 Comp : ${COMPONENTS}${C.reset}`);
  say(`  ${C.gray}按 Ctrl+C 停止全部服务 / press Ctrl+C to stop everything${C.reset}`);
  say(`  ${C.gray}${line()}${C.reset}`);
}

function bannerNormal(url) {
  say(`${C.orange}${BANNER}${C.reset}`);
  say(`  ${C.bold}${APP_NAME} v${VERSION}${C.reset} ${C.gray}${BUILD}${C.reset}  —  portable web stack · Windows / Linux`);
  say(`  ${C.gray}${line('·')}${C.reset}`);
  say(`  ${C.bold}面板地址 Panel : ${C.reset}${C.blue}${url}${C.reset}`);
  say(`  ${C.gray}正常启动不会再显示初始账号密码 / initial credentials are not printed again${C.reset}`);
  say(`  ${C.gray}${line('·')}${C.reset}`);
}

function openBrowser(url) {
  try {
    if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '""', url], { windowsHide: true }, () => {});
    else if (process.platform === 'darwin') execFile('open', [url], () => {});
    else execFile('xdg-open', [url], () => {});
  } catch { /* headless */ }
}

async function pickPanelPort(host, preferred) {
  const probeHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  if (await isFree(preferred, probeHost)) return { port: preferred, shifted: false };
  for (let port = preferred + 1; port < preferred + 60 && port < 65536; port++) {
    if (await isFree(port, probeHost)) return { port, shifted: true };
  }
  throw new Error(`no free panel port near ${preferred}`);
}

function importAllModules() {
  // Import order matters only for readability: every module registers its routes.
  const modules = [
    './modules/auth.mjs',
    './modules/system.mjs',
    './modules/components.mjs',
    './modules/sites.mjs',
    './modules/files.mjs',
    './modules/db_mysql.mjs',
    './modules/db_redis.mjs',
    './modules/frp.mjs',
    './modules/cloudflared.mjs',
    './modules/ai.mjs',
    './modules/logs.mjs',
    './modules/backup.mjs',
    './modules/settings.mjs',
    './modules/stats.mjs',
    './modules/terminal.mjs',
    './modules/update.mjs',
    './modules/welcome.mjs',
    './modules/plugins.mjs',
  ];
  return Promise.all(modules.map(m => import(m)));
}

let shuttingDown = false;
async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  say(`\n  ${C.yellow}正在停止所有服务 stopping services ...${C.reset}`);
  try { stopScheduler(); } catch { /* ignore */ }
  try { await procs.shutdownAll(); } catch { /* ignore */ }
  try {
    const pidFile = path.join(RUN, 'panel.pid');
    if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidFile);
  } catch { /* ignore */ }
  try { state.server?.close(); } catch { /* ignore */ }
  logbus.info('app', 'MSweb stopped');
  say(`  ${C.green}已退出 bye.${C.reset}\n`);
  setTimeout(() => process.exit(code), 150);
}

async function main(argv) {
  const args = argv.slice(2);
  const flag = name => args.includes(`--${name}`);
  if (flag('desktop')) process.env.MSWEB_DESKTOP = '1';
  const DESKTOP = process.env.MSWEB_DESKTOP === '1';
  const value = name => {
    const idx = args.indexOf(`--${name}`);
    return idx >= 0 ? args[idx + 1] : null;
  };

  if (flag('version')) {
    say(`${APP_NAME} ${VERSION} ${BUILD} — ${LICENSE} — ${GITHUB_URL}`);
    return 0;
  }
  if (flag('help')) {
    say(`${APP_NAME} ${VERSION}\n\n  --console            keep logs in this console (start.bat)\n  --no-tray            do not create a tray icon\n  --no-services        do not auto-start components\n  --no-browser         do not open the browser\n  --host <ip>          override panel bind address\n  --port <n>           override panel port\n  --lang <zh|en>       console banner language\n  --version            print version\n`);
    return 0;
  }

  const ttyColors = process.stdout.isTTY;
  if (!ttyColors) Object.keys(C).forEach(k => { C[k] = ''; });

  ensureDirs();
  const moved = BOOT_MIGRATION.moved;
  const componentsRelocated = BOOT_MIGRATION.components;
  if (RELOCATED) {
    say(`${C.yellow}[提示] 安装路径含非 ASCII 字符，组件与数据改用 ${RUNTIME_ROOT}${C.reset}`);
    logbus.warn('app', `runtime relocated to ${RUNTIME_ROOT} (install path is not ANSI-safe: ${ROOT})`);
    if (moved.length) logbus.info('app', `migrated from the old data folder: ${moved.join(', ')}`);
    if (componentsRelocated) logbus.info('app', `components moved to ${COMPONENTS}`);
  }
  global.__MSWEB_STARTED_AT = Date.now();
  cfg.load();
  sessions.setTtlHours(cfg.get('panel.sessionHours', 12));

  // 1. Kill children left over from a previous crashed run.
  procs.reapOrphans();

  // 2. Integrity — tampered binaries are a hard stop.
  const integrity = await verifyIntegrity();
  if (!integrity.ok) {
    logbus.error('app', `integrity failure: ${integrity.tampered.join(', ')}`);
    say(`\n${C.red}[FATAL] 内置组件被篡改，拒绝启动 / bundled components were modified, refusing to start:${C.reset}`);
    for (const f of integrity.tampered) say(`  - ${f}`);
    say(`${C.gray}  删除 data/integrity.json 可重新生成基准（确认文件来源可信后再这么做）${C.reset}`);
    return 2;
  }

  // 3. First-run account.
  const { bootstrap, resolveSession } = await import('./modules/auth.mjs');
  const boot = bootstrap();
  const firstRun = Boolean(boot.created);

  const hostCfg = DESKTOP ? '127.0.0.1' : (value('host') || (cfg.get('panel.allowLan') ? '0.0.0.0' : cfg.get('panel.host', '127.0.0.1')));
  const preferred = Number(value('port') || cfg.get('panel.port', 8080));
  let picked;
  try {
    picked = await pickPanelPort(hostCfg, preferred);
  } catch (err) {
    say(`${C.red}[FATAL] ${err.message}${C.reset}`);
    return 3;
  }
  if (picked.port !== preferred) {
    cfg.set('panel.port', picked.port);
    cfg.save();
    logbus.warn('app', `panel port ${preferred} busy → using ${picked.port}`);
  }
  const displayHost = hostCfg === '0.0.0.0' ? '127.0.0.1' : hostCfg;
  const url = `http://${displayHost}:${picked.port}/`;

  state.host = hostCfg;
  state.port = picked.port;
  state.url = url;
  cfg.set('panel.runtimePort', picked.port);

  // 4. Component configuration files (nginx.conf, my.ini, redis.conf, php.ini...).
  try { ensureComponentConfigs(); } catch (err) {
    logbus.warn('app', `could not write component configs: ${err.message}`);
  }

  // 5. Console banner.
  if (DESKTOP) {
    say(`${C.green}${APP_NAME} ${VERSION} — 桌面模式 / desktop mode${C.reset}`);
    say(`${C.gray}本机免登录，地址 ${url}${C.reset}`);
  } else if (firstRun) {
    const file = writeCredentials(boot.username, boot.password, url);
    bannerFirstRun({ username: boot.username, password: boot.password, url, file });
  } else {
    bannerNormal(url);
  }

  // 6. Routes + auth hook.
  await importAllModules();
  setAuthHooks({ resolve: sid => resolveSession(sid), });

  // 6b. Plugins: serve /plugin/<id>/… assets and mount enabled plugins' routes.
  try {
    const { addStaticHandler } = await import('./httpd.mjs');
    const { servePluginAsset, registerEnabledPlugins } = await import('./plugins.mjs');
    addStaticHandler((req, res, pathname) => (pathname.startsWith('/plugin/') ? servePluginAsset(req, res, pathname) : false));
    await registerEnabledPlugins();
  } catch (err) {
    console.error('[plugins] init failed:', err?.message || err);
  }

  // 7. HTTP server.
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(picked.port, hostCfg, resolve);
  });
  state.server = server;
  // The pid file lets stop.bat / the tray know exactly which process to end.
  try {
    fs.mkdirSync(RUN, { recursive: true });
    fs.writeFileSync(path.join(RUN, 'panel.pid'), String(process.pid));
  } catch { /* ignore */ }
  logbus.info('app', `panel listening on ${hostCfg}:${picked.port}`);

  // 8. Components + scheduler.
  if (!flag('no-services')) {
    setTimeout(() => {
      procs.startEnabled({ silent: true }).catch(err => logbus.error('app', `auto-start failed: ${err.message}`));
    }, 400);
  }
  startScheduler();

  if (!flag('no-browser') && cfg.get('panel.autoOpen', true) && !process.env.MSWEB_NO_BROWSER) {
    setTimeout(() => openBrowser(url), 900);
  }

  // Allow the settings module to re-print credentials after a reset.
  global.__MSWEB_PRINT_CREDENTIALS = (username, password) => {
    const file = writeCredentials(username, password, state.url);
    bannerFirstRun({ username, password, url: state.url, file });
  };
  global.__MSWEB_STATE = state;

  say(`\n  ${C.green}✔ 面板已就绪 Panel ready${C.reset} → ${C.blue}${url}${C.reset}`);
  say(`  ${C.gray}${line('─')}${C.reset}\n`);
  return 0;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
process.on('uncaughtException', err => {
  logbus.error('app', `uncaught: ${err.stack || err.message}`);
  say(`${C.red}[ERROR] ${err.message}${C.reset}`);
});
process.on('unhandledRejection', err => {
  logbus.error('app', `unhandled rejection: ${err && err.stack ? err.stack : err}`);
});

main(process.argv).then(code => {
  if (code) process.exit(code);
  // Keep the event loop alive; server + scheduler hold it open already.
}).catch(err => {
  say(`${C.red}[FATAL] ${err.stack || err.message}${C.reset}`);
  process.exit(1);
});

export { state, shutdown };
