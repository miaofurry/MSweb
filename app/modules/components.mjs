/**
 * Component install API — Lite downloads its binaries instead of bundling them.
 *
 *   GET  /api/components                    list + live progress
 *   GET  /api/components/jobs               only the running jobs
 *   POST /api/components/:id/install        start (or re-install) one
 *   POST /api/components/:id/cancel         abort a running install
 *   POST /api/components/:id/uninstall      delete the folder
 *   POST /api/components/install-recommended  queue everything the panel needs
 */
import { GET, POST, bad, ApiError } from '../httpd.mjs';
import { audit } from '../audit.mjs';
import { procs } from '../procman.mjs';
import { list, install, cancel, uninstall, activeJobs, jobOf, publicJob, byId, describe, CATALOG } from '../components.mjs';

const COMPONENT_FOR = { frp: 'frpc' };

GET('/api/components', async () => {
  const components = list();
  for (const item of components) {
    const name = COMPONENT_FOR[item.id] || item.id;
    const status = procs.status(name);
    item.running = Boolean(status?.running);
    item.state = status?.state || 'stopped';
  }
  const jobs = activeJobs().map(publicJob);
  const missing = components.filter(c => !c.installed).map(c => c.id);
  return {
    components,
    jobs,
    missing,
    recommended: CATALOG.filter(c => c.recommended).map(c => c.id),
    busy: jobs.length > 0,
  };
});

GET('/api/components/jobs', async () => ({ jobs: activeJobs().map(publicJob) }));

GET('/api/components/job/:jobId', async ctx => {
  const job = jobOf(ctx.params.jobId);
  if (!job) throw new ApiError(404, 'component.job_gone');
  return { job: publicJob(job) };
});

POST('/api/components/install-recommended', async ctx => {
  const started = [];
  const skipped = [];
  for (const entry of CATALOG.filter(c => c.recommended)) {
    const result = install(entry.id, { force: false });
    if (result.skipped) skipped.push(entry.id);
    else started.push({ id: entry.id, job: result.job });
  }
  audit('components.install_recommended', { started: started.map(s => s.id) }, ctx.session);
  return { started, skipped, components: list() };
}, { role: 'admin' });

POST('/api/components/:id/install', async ctx => {
  const id = ctx.params.id;
  const entry = byId(id);
  if (!entry) throw bad('component.unknown', { id });
  const body = await ctx.json_body().catch(() => ({}));
  const result = install(id, { force: Boolean(body?.force) });
  audit('components.install', { id, skipped: Boolean(result.skipped), force: Boolean(body?.force) }, ctx.session);
  return result;
}, { role: 'admin' });

POST('/api/components/:id/cancel', async ctx => {
  const id = ctx.params.id;
  if (!byId(id)) throw bad('component.unknown', { id });
  const result = cancel(id);
  audit('components.cancel', { id, cancelled: result.cancelled }, ctx.session);
  return result;
}, { role: 'admin' });

POST('/api/components/:id/uninstall', async ctx => {
  const id = ctx.params.id;
  const entry = byId(id);
  if (!entry) throw bad('component.unknown', { id });
  const name = COMPONENT_FOR[id] || id;
  const status = procs.status(name);
  if (status?.running) {
    throw new ApiError(409, 'component.running', { id });
  }
  const result = uninstall(id);
  audit('components.uninstall', { id }, ctx.session);
  return { ...result, component: describe(entry) };
}, { role: 'admin' });
