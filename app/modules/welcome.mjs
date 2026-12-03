/**
 * "Welcome" API — the first-run / onboarding information the dashboard shows:
 * what is installed, what still needs a download, and a short checklist.
 */
import fs from 'node:fs';
import { GET } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { COMPONENTS, DATA, COMPONENT_PATHS } from '../paths.mjs';
import { procs } from '../procman.mjs';
import { APP_NAME, VERSION, GITHUB_URL, LICENSE } from '../version.mjs';
import { describe as integrityDescribe } from '../integrity.mjs';
import * as mysql from '../services/mysql_svc.mjs';
import * as php from '../services/php_svc.mjs';
import { caInfo } from '../pki.mjs';

function componentInfo() {
  const all = procs.statusAll();
  return Object.values(all).map(status => ({
    name: status.name,
    label: status.label,
    available: status.available,
    running: status.running,
    state: status.state,
    port: status.port,
    dir: COMPONENT_PATHS[status.name],
  }));
}

GET('/api/welcome', async () => {
  const components = componentInfo();
  const missing = components.filter(c => !c.available).map(c => c.name);
  const sites = cfg.sites();

  let mysqlVersion = '';
  try { if (mysql.available()) mysqlVersion = await mysql.version(); } catch { /* not running */ }
  let phpVersion = '';
  try { if (php.available()) phpVersion = await php.version(); } catch { /* not running */ }

  const checklist = [
    { id: 'password', done: cfg.users().every(u => !u.mustChange), zh: '修改初始密码', en: 'Change the initial password' },
    { id: 'site', done: sites.length > 0, zh: '创建第一个站点', en: 'Create your first site' },
    { id: 'services', done: components.filter(c => c.available).every(c => c.running) && components.some(c => c.available), zh: '启动组件服务', en: 'Start the services' },
    { id: 'ai', done: cfg.hasSecret('aiKey'), zh: '配置 AI 助手（可选）', en: 'Configure the AI assistant (optional)' },
    { id: 'backup', done: Boolean(cfg.get('backup.lastRun', 0)), zh: '做一次备份', en: 'Run a backup' },
  ];

  return {
    app: { name: APP_NAME, version: VERSION, github: GITHUB_URL, license: LICENSE },
    components,
    missing,
    sites: sites.length,
    users: cfg.users().length,
    mysqlVersion,
    phpVersion,
    checklist,
    integrity: integrityDescribe(),
    ca: (() => { try { return caInfo(); } catch { return null; } })(),
    dataDir: DATA,
    firstRun: !cfg.isInitialized(),
  };
});
