/**
 * Backup panel API: scheduled backups, manual snapshots, restore, retention.
 */
import fs from 'node:fs';
import path from 'node:path';
import { GET, POST, DELETE, bad, notFound } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { BACKUPS } from '../paths.mjs';
import { audit } from '../audit.mjs';
import * as backup from '../services/backup_svc.mjs';
import { describe as describeCron, nextRun } from '../cron.mjs';
import { cronLabel } from '../cron_label.mjs';
import { procs } from '../procman.mjs';
import * as mysql from '../services/mysql_svc.mjs';

GET('/api/backup/status', async () => {
  const cron = cfg.get('backup.cron', '0 3 * * *');
  const last = cfg.get('backup.lastRun', 0);
  return {
    enabled: Boolean(cfg.get('backup.enabled', true)),
    cron,
    cronText: cronLabel(cron, cfg.get('panel.lang', 'zh')),
    nextRun: cfg.get('backup.enabled', true) ? nextRun(cron) : null,
    lastRun: last || null,
    lastResult: cfg.get('backup.lastResult', ''),
    keep: Number(cfg.get('backup.keep', 14)),
    maxAgeDays: Number(cfg.get('backup.maxAgeDays', 0)),
    includeDatabases: Boolean(cfg.get('backup.includeDatabases', true)),
    includeConfig: Boolean(cfg.get('backup.includeConfig', true)),
    dir: BACKUPS,
    backups: backup.listBackups(),
  };
});

POST('/api/backup/config', async ctx => {
  const body = await ctx.json_body();
  if (body.enabled !== undefined) cfg.set('backup.enabled', Boolean(body.enabled));
  if (body.cron !== undefined) cfg.set('backup.cron', String(body.cron).trim());
  if (body.keep !== undefined) cfg.set('backup.keep', Math.max(1, Number(body.keep)));
  if (body.maxAgeDays !== undefined) cfg.set('backup.maxAgeDays', Math.max(0, Number(body.maxAgeDays)));
  if (body.includeDatabases !== undefined) cfg.set('backup.includeDatabases', Boolean(body.includeDatabases));
  if (body.includeConfig !== undefined) cfg.set('backup.includeConfig', Boolean(body.includeConfig));
  cfg.save();
  audit('backup.config', { cron: cfg.get('backup.cron'), keep: cfg.get('backup.keep'), enabled: cfg.get('backup.enabled') }, ctx.session);
  return { ok: true };
}, { role: 'admin' });

POST('/api/backup/run', async ctx => {
  const body = await ctx.json_body().catch(() => ({}));
  const result = await backup.createBackup({
    siteIds: Array.isArray(body.siteIds) ? body.siteIds : null,
    databases: body.databases !== undefined ? Boolean(body.databases) : Boolean(cfg.get('backup.includeDatabases', true)),
    config: body.config !== undefined ? Boolean(body.config) : Boolean(cfg.get('backup.includeConfig', true)),
    label: body.label || '',
  });
  cfg.set('backup.lastRun', Date.now());
  cfg.set('backup.lastResult', `ok: ${result.file}`);
  cfg.save();
  audit('backup.created', { file: result.file, entries: result.entries, size: result.size }, ctx.session);
  return { ...result, backups: backup.listBackups() };
}, { role: 'admin' });

GET('/api/backup/inspect', async ctx => backup.inspectBackup(ctx.query.file));

POST('/api/backup/restore', async ctx => {
  const body = await ctx.json_body();
  if (!body.confirm) throw bad('error.confirm_required');
  if (!body.file) throw bad('error.bad_request');
  const restored = await backup.restoreBackup(body.file, {
    sites: body.sites !== false,
    databases: Boolean(body.databases),
    config: Boolean(body.config),
    session: ctx.session,
  });
  return restored;
}, { role: 'admin' });

DELETE('/api/backup/:file', async ctx => {
  await backup.deleteBackup(ctx.params.file);
  audit('backup.deleted', { file: ctx.params.file }, ctx.session);
  return { ok: true, backups: backup.listBackups() };
}, { role: 'admin' });

POST('/api/backup/retention', async ctx => {
  const removed = backup.applyRetention();
  return { removed, backups: backup.listBackups() };
}, { role: 'admin' });

/** Download a backup file. */
GET('/api/backup/download/:file', async ctx => {
  const full = path.join(BACKUPS, path.basename(ctx.params.file));
  if (!fs.existsSync(full)) throw notFound('backup.missing');
  const info = fs.statSync(full);
  ctx.res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Length': info.size,
    'Content-Disposition': `attachment; filename="${encodeURIComponent(path.basename(full))}"`,
  });
  fs.createReadStream(full).pipe(ctx.res);
  return undefined;
});

/** Upload an external archive into the backup folder. */
POST('/api/backup/upload', async ctx => {
  const { files } = await ctx.multipart();
  const saved = [];
  for (const file of files) {
    if (!file.filename || !file.filename.endsWith('.zip')) continue;
    const dest = path.join(BACKUPS, path.basename(file.filename));
    fs.copyFileSync(file.path, dest);
    try { fs.unlinkSync(file.path); } catch { /* ignore */ }
    saved.push(path.basename(dest));
  }
  audit('backup.uploaded', { files: saved }, ctx.session);
  return { saved, backups: backup.listBackups() };
}, { role: 'admin' });

GET('/api/backup/preview-cron', async ctx => {
  const cron = String(ctx.query.cron || cfg.get('backup.cron', '0 3 * * *'));
  const runs = [];
  let cursor = Date.now();
  for (let i = 0; i < 5; i++) {
    const next = nextRun(cron, cursor);
    if (!next) break;
    runs.push(next);
    cursor = next;
  }
  return { cron, text: cronLabel(cron, ctx.lang), nextRuns: runs };
});
