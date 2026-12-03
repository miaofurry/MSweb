/**
 * Update check: asks GitHub for the latest release and compares versions.
 * It never downloads or replaces anything on its own — it points at the release
 * page, which is the honest behaviour for a portable app.
 */
import { GET, POST } from '../httpd.mjs';
import { cfg } from '../store.mjs';
import { audit } from '../audit.mjs';
import { VERSION, GITHUB_URL } from '../version.mjs';

const CACHE_MS = 6 * 60 * 60 * 1000;

function parseVersion(v) {
  return String(v || '').replace(/^v/i, '').split(/[.-]/).map(p => Number(p) || 0);
}

export function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] || 0;
    const y = pb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

async function githubLatest() {
  const repo = /github\.com\/([^/]+)\/([^/]+)/.exec(GITHUB_URL);
  if (!repo) return null;
  const api = `https://api.github.com/repos/${repo[1]}/${repo[2].replace(/\.git$/, '')}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(api, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `MSweb/${VERSION}` },
      signal: controller.signal,
    });
    if (!res.ok) return { error: `GitHub responded ${res.status}` };
    const json = await res.json();
    return {
      tag: json.tag_name || json.name || '',
      name: json.name || '',
      notes: (json.body || '').slice(0, 6000),
      url: json.html_url || GITHUB_URL,
      publishedAt: json.published_at || null,
      prerelease: Boolean(json.prerelease),
      assets: (json.assets || []).map(a => ({ name: a.name, size: a.size, url: a.browser_download_url, downloads: a.download_count })),
    };
  } catch (err) {
    return { error: err.message };
  } finally {
    clearTimeout(timer);
  }
}

GET('/api/update/check', async ctx => {
  const force = String(ctx.query.force || '') === '1';
  const cached = cfg.get('general.updateCache', null);
  if (!force && cached && Date.now() - (cached.at || 0) < CACHE_MS) {
    return { ...cached, cached: true, current: VERSION };
  }
  const latest = await githubLatest();
  if (!latest || latest.error) {
    return { current: VERSION, latest: null, error: latest?.error || 'cannot reach GitHub', updateAvailable: false };
  }
  const updateAvailable = compareVersions(latest.tag, VERSION) > 0;
  const result = { current: VERSION, latest, updateAvailable, checkedAt: Date.now() };
  cfg.set('general.updateCache', { ...result, at: Date.now() });
  cfg.save();
  return { ...result, cached: false };
});

GET('/api/update/version', async () => ({ version: VERSION, github: GITHUB_URL }));

POST('/api/update/check', async ctx => {
  const latest = await githubLatest();
  audit('update.checked', { latest: latest?.tag || null }, ctx.session);
  if (!latest || latest.error) return { current: VERSION, latest: null, error: latest?.error || 'cannot reach GitHub', updateAvailable: false };
  return { current: VERSION, latest, updateAvailable: compareVersions(latest.tag, VERSION) > 0, checkedAt: Date.now() };
}, { role: 'admin' });
