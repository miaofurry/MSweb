/**
 * Plugin host: loads the browser half of every enabled plugin.
 * A plugin's client module may export `mount(host)` and `renderSettings(el)`.
 * `host` gives it a tiny event bus so panels can push "settings changed".
 */
import { api } from '/assets/js/core.js';

const loaded = new Map();
const bus = new Map(); // id -> Set<fn>

function hostFor(id) {
  return {
    id,
    on(event, fn) {
      if (!bus.has(id)) bus.set(id, new Set());
      if (event === 'settings-changed') bus.get(id).add(fn);
    },
    emit(event) {
      if (event !== 'settings-changed') return;
      for (const fn of bus.get(id) || []) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}

export function emitSettingsChanged(id) {
  hostFor(id).emit('settings-changed');
}

async function mountOne(p) {
  if (loaded.has(p.id)) return loaded.get(p.id);
  try {
    const mod = await import(/* @vite-ignore */ `${p.client}?v=${encodeURIComponent(p.version)}`);
    if (typeof mod.mount === 'function') await mod.mount(hostFor(p.id));
    loaded.set(p.id, mod);
    return mod;
  } catch (err) {
    console.error(`[plugin] ${p.id} client failed:`, err);
    loaded.set(p.id, null);
    return null;
  }
}

/** Fetch plugin list once and mount everything enabled. Called after login. */
export async function startPlugins() {
  let data;
  try { data = await api.get('/api/plugins'); } catch { return []; }
  const list = data.plugins || [];
  for (const p of list) {
    if (p.enabled && p.hasClient) await mountOne(p);
  }
  return list;
}

/** Load (or reuse) a plugin client module, for the plugin settings page. */
export async function loadClient(plugin) {
  if (loaded.has(plugin.id)) return loaded.get(plugin.id);
  return mountOne(plugin);
}