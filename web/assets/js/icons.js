/**
 * Inline SVG icon sprite. Everything ships with the app — no icon CDN, no font
 * download, so the panel works fully offline.
 */
const ICONS = {
  logo: '<rect width="64" height="64" rx="16" fill="none"/><path d="M14 44V24l9 11 9-13 9 13 9-13v20" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  check: '<path d="M20 6 9 17l-5-5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18" fill="none"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" fill="none"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  cloud: '<path d="M6 18a4 4 0 0 1-.9-7.9A6 6 0 0 1 17 8a4.5 4.5 0 0 1 1 8.9" fill="none"/>',
  sparkles: '<path d="M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8z"/><path d="M18 14l.9 2.2L21 17l-2.1.8L18 20l-.9-2.2L15 17l2.1-.8z"/>',
  logs: '<path d="M4 4h16v16H4z" fill="none"/><path d="M8 9h8M8 13h8M8 17h5" fill="none" stroke-linecap="round"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" fill="none"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2" fill="none" stroke-linecap="round"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none"/><path d="M7 9l3 3-3 3M13 15h4" fill="none" stroke-linecap="round"/>',
  cog: '<circle cx="12" cy="12" r="3.2" fill="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9L17 7M7 17l-2.1 2.1" fill="none" stroke-linecap="round"/>',
  info: '<circle cx="12" cy="12" r="9" fill="none"/><path d="M12 11v5M12 8h.01" stroke-linecap="round"/>',
  search: '<circle cx="11" cy="11" r="7" fill="none"/><path d="M20 20l-3.5-3.5" stroke-linecap="round"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16" stroke-linecap="round"/>',
  moon: '<path d="M21 12.8A8.5 8.5 0 1 1 11.2 3a6.5 6.5 0 0 0 9.8 9.8z"/>',
  sun: '<circle cx="12" cy="12" r="4.4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" stroke-linecap="round"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0" fill="none"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 12h10M17 9l3 3-3 3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  chevron: '<path d="M6 9l6 6 6-6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  plus: '<path d="M12 5v14M5 12h14" stroke-linecap="round"/>',
  close: '<path d="M6 6l12 12M18 6L6 18" stroke-linecap="round"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13" fill="none" stroke-linecap="round"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke-linejoin="round"/><path d="M14 6l4 4" stroke-linecap="round"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2" fill="none"/><path d="M5 15V5a2 2 0 0 1 2-2h8" fill="none"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M4 4h16" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-1.5 6.5M20 5v6h-6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  play: '<path d="M7 4l12 8-12 8z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  restart: '<path d="M4 12a8 8 0 1 1 2.4 5.7M4 12V6M4 12h6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" fill="none" stroke-linejoin="round"/><path d="M9 12l2 2 4-4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2" fill="none"/><path d="M8 11V8a4 4 0 0 1 8 0v3" fill="none"/>',
  key: '<circle cx="8" cy="14" r="4" fill="none"/><path d="M11 11l9-9M17 5l2 2M14 8l2 2" fill="none" stroke-linecap="round"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2" fill="none"/><rect x="3" y="13" width="18" height="7" rx="2" fill="none"/><path d="M7 7.5h.01M7 16.5h.01" stroke-linecap="round"/>',
  alert: '<path d="M12 3l9.5 17H2.5z" fill="none" stroke-linejoin="round"/><path d="M12 10v4M12 17h.01" stroke-linecap="round"/>',
  clock: '<circle cx="12" cy="12" r="9" fill="none"/><path d="M12 7v5l3 2" fill="none" stroke-linecap="round"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2" fill="none"/><path d="M3 7l9 6 9-6" fill="none"/>',
  music: '<path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="16.5" cy="16" r="2.6"/>',
  plug: '<path d="M9 3v6M15 3v6M7 9h10v3a5 5 0 0 1-10 0zM12 17v4" fill="none" stroke-linecap="round"/>',
  route: '<circle cx="6" cy="19" r="2.5" fill="none"/><circle cx="18" cy="5" r="2.5" fill="none"/><path d="M8.5 19H14a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h6.5" fill="none"/>',
  layout: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none"/><path d="M3 9h18M9 9v11" fill="none"/>',
  bug: '<path d="M8 7a4 4 0 0 1 8 0M12 3v2M5 11H3M21 11h-2M5 17H3M21 17h-2M6 8l2 2M18 8l-2 2" fill="none" stroke-linecap="round"/><rect x="7" y="8" width="10" height="11" rx="5" fill="none"/>',
  stethoscope: '<path d="M6 3v6a4 4 0 0 0 8 0V3M6 5H4M14 5h2M10 13v3a4 4 0 0 0 8 0v-1" fill="none" stroke-linecap="round"/><circle cx="18" cy="14" r="2" fill="none"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" fill="none"/><circle cx="12" cy="12" r="2.6" fill="none"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.8M6.1 8.1A17 17 0 0 0 2 12s3.5 6 10 6a9.6 9.6 0 0 0 3.9-.8" fill="none" stroke-linecap="round"/>',
  file: '<path d="M6 2h7l5 5v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z" fill="none" stroke-linejoin="round"/><path d="M13 2v5h5" fill="none"/>',
  folderopen: '<path d="M3 8a2 2 0 0 1 2-2h4l2 2h3l-2 3H3z" fill="none"/><path d="M3 8v10a1 1 0 0 0 1 1h14l3-9H6" fill="none"/>',
  home: '<path d="M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10" fill="none" stroke-linejoin="round"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  send: '<path d="M4 12l16-8-6 16-3-6z" fill="none" stroke-linejoin="round"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2" fill="none"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M4 17l5-5 4 4 3-3 4 4" fill="none" stroke-linejoin="round"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowup: '<path d="M12 19V5M5 12l7-7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  arrowdown: '<path d="M12 5v14M5 12l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  bell: '<path d="M6 9a6 6 0 1 1 12 0c0 5 2 6 2 6H4s2-1 2-6M10 20a2 2 0 0 0 4 0" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
};

export function mountIcons() {
  const host = document.getElementById('icon-defs');
  if (!host) return;
  host.innerHTML = Object.entries(ICONS).map(([name, body]) =>
    `<symbol id="i-${name}" viewBox="0 0 24 24" fill="currentColor">${body}</symbol>`
  ).join('');
}

export function icon(name, cls = 'ic') {
  return `<svg viewBox="0 0 24 24" class="${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export { ICONS };
