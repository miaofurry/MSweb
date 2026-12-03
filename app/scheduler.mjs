/**
 * Tiny scheduler for cron-driven jobs (backups today, more later).
 *
 * It ticks once a minute, compares against each job's cron expression, and runs
 * the job in the background with overlap protection. A failed job is logged and
 * retried on its next window — never in a tight loop.
 */
import { logbus } from './logbus.mjs';
import { cfg } from './store.mjs';
import { parseCron, matches } from './cron.mjs';
import { cronLabel } from './cron_label.mjs';

let timer = null;
let running = false;
const lastRun = new Map();

async function runBackup() {
  if (running) { logbus.warn('backup', 'previous backup still running; skipping this tick'); return; }
  running = true;
  const started = Date.now();
  try {
    const { createBackup } = await import('./services/backup_svc.mjs');
    const result = await createBackup({
      databases: Boolean(cfg.get('backup.includeDatabases', true)),
      config: Boolean(cfg.get('backup.includeConfig', true)),
    });
    cfg.set('backup.lastRun', Date.now());
    cfg.set('backup.lastResult', `ok: ${result.file} (${result.entries} entries)`);
    cfg.save();
    logbus.info('backup', `scheduled backup ok: ${result.file} in ${Date.now() - started}ms`);
  } catch (err) {
    cfg.set('backup.lastResult', `error: ${err.message}`);
    cfg.save();
    logbus.error('backup', `scheduled backup failed: ${err.message}`);
  } finally {
    running = false;
  }
}

const JOBS = [
  {
    id: 'backup',
    enabled: () => Boolean(cfg.get('backup.enabled', true)),
    cron: () => cfg.get('backup.cron', '0 3 * * *'),
    run: runBackup,
  },
];

function tick() {
  const now = new Date();
  for (const job of JOBS) {
    let parsed;
    try { parsed = parseCron(job.cron()); } catch { continue; }
    if (!matches(parsed, now)) continue;
    if (!job.enabled()) continue;
    const key = `${job.id}:${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    if (lastRun.get(job.id) === key) continue;
    lastRun.set(job.id, key);
    Promise.resolve().then(job.run).catch(err => logbus.error('app', `scheduler ${job.id} error: ${err.message}`));
  }
}

export function startScheduler() {
  if (timer) return;
  timer = setInterval(tick, 60_000);
  timer.unref?.();
  logbus.info('app', `scheduler started; backup cron = ${cronLabel(cfg.get('backup.cron', '0 3 * * *'))}`);
}

export function stopScheduler() {
  if (timer) { clearInterval(timer); timer = null; }
}

export function schedulerStatus() {
  return {
    running: Boolean(timer),
    jobs: JOBS.map(job => ({ id: job.id, cron: job.cron(), enabled: job.enabled(), text: cronLabel(job.cron()) })),
  };
}

export default { startScheduler, stopScheduler, schedulerStatus };
