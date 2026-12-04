/**
 * Plugin management API: list / toggle / settings / install from zip / remove.
 * Media and per-plugin endpoints are registered by each plugin's own server module.
 */
import { GET, POST, PUT, DELETE, bad, notFound } from '../httpd.mjs';
import {
  listPlugins, getPlugin, enablePlugin, patchSettings, installFromZip, removePlugin, scan,
} from '../plugins.mjs';

GET('/api/plugins', () => ({ plugins: listPlugins() }));

GET('/api/plugins/:id', ctx => {
  const p = listPlugins().find(x => x.id === ctx.params.id);
  if (!p) throw notFound('error.not_found');
  return p;
});

POST('/api/plugins/:id/enable', async ctx => ({ plugin: await enablePlugin(ctx.params.id, true) }));
POST('/api/plugins/:id/disable', async ctx => ({ plugin: await enablePlugin(ctx.params.id, false) }));

PUT('/api/plugins/:id/settings', async ctx => {
  const p = getPlugin(ctx.params.id);
  if (!p) throw notFound('error.not_found');
  const body = await ctx.json_body();
  const patch = body.patch && typeof body.patch === 'object' ? body.patch : body;
  return { settings: patchSettings(p.id, patch) };
});

POST('/api/plugins/install', async ctx => {
  const form = await ctx.multipart();
  const file = (form.files || []).find(f => f.filename && /\.zip$/i.test(f.filename));
  if (!file) throw bad('plugin.need_zip');
  const fs = await import('node:fs');
  const buf = fs.readFileSync(file.path);
  try { fs.unlinkSync(file.path); } catch { /* ignore */ }
  return { plugin: installFromZip(buf), plugins: listPlugins() };
});

DELETE('/api/plugins/:id', ctx => removePlugin(ctx.params.id));

// Diagnostics: where plugins are loaded from.
GET('/api/plugins/_meta/sources', () => ({
  plugins: [...scan(true).values()].map(p => ({ id: p.id, source: p.source, dir: p.dir })),
}));