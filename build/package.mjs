#!/usr/bin/env node
/**
 * Build a redistributable zip.
 *
 *   node build/package.mjs                      # Lite (code only, no binaries)
 *   node build/package.mjs --edition=standard --with-components --with-runtime
 *                                              # Standard (everything bundled)
 *   node build/package.mjs --with-components   # implicitly Standard
 *
 * Output:
 *   build/dist/MSweb-<version>-win64.zip           Standard
 *   build/dist/MSweb-Lite-<version>-win64.zip      Lite
 *   build/dist/<name>.zip.sha256
 *
 * Lite ships zero binaries on purpose: the panel installs every component from
 * the vendor URL on demand (Settings → 组件下载). The staged tree still gets an
 * integrity baseline so the first start verifies whatever it can find.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { writeZip, collectEntries } from '../app/zip.mjs';
import { VERSION } from '../app/version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(HERE, 'dist');
const args = process.argv.slice(2);
const flag = n => args.includes(`--${n}`);
const withComponents = flag('with-components');
const withRuntime = flag('with-runtime');
const editionArg = (args.find(a => a.startsWith('--edition=')) || '').split('=')[1] || '';
const EDITION = editionArg.trim() || (withComponents ? 'standard' : 'lite');
const STAGE_NAME = EDITION === 'standard' ? `MSweb-${VERSION}-win64` : `MSweb-Lite-${VERSION}-win64`;
const STAGE = path.join(DIST, STAGE_NAME);

const C = process.stdout.isTTY
  ? { r: '\x1b[0m', b: '\x1b[1m', g: '\x1b[38;5;114m', y: '\x1b[38;5;221m', d: '\x1b[2m', o: '\x1b[38;5;209m' }
  : { r: '', b: '', g: '', y: '', d: '', o: '' };
const say = (...a) => console.log(...a);

/** Files/dirs that must never end up in a release. */
const SKIP_TOP = new Set([
  '.git', '.github', 'node_modules', 'dist', '.stage', '.cache',
  'data', 'tests', 'runtime',
]);

/** Files that live in the repo but are not needed by users. */
const SKIP_FILES = new Set(['.gitignore', '.gitattributes', 'package-lock.json']);

function copyTree(from, to, filter = () => true) {
  let count = 0;
  const walk = (src, dst) => {
    const items = fs.readdirSync(src, { withFileTypes: true });
    for (const item of items) {
      const s = path.join(src, item.name);
      const d = path.join(dst, item.name);
      if (!filter(s, item)) continue;
      if (item.isDirectory()) {
        fs.mkdirSync(d, { recursive: true });
        walk(s, d);
      } else if (item.isFile()) {
        fs.mkdirSync(path.dirname(d), { recursive: true });
        fs.copyFileSync(s, d);
        count++;
      }
    }
  };
  walk(from, to);
  return count;
}

function rmrf(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Windows is unforgiving about launcher files: cmd.exe mis-parses LF-only
 * .bat files (parenthesised blocks fall apart) and a UTF-8 BOM breaks the
 * first command. Normalise every script we ship to CRLF + no BOM, so a
 * contributor's editor or a git autocrlf setting can never break the release.
 */
function normalizeScripts(stageRoot) {
  const wanted = /\.(bat|cmd|vbs|ps1)$/i;
  const fixed = [];
  const walk = dir => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, item.name);
      if (item.isDirectory()) { walk(full); continue; }
      if (!item.isFile() || !wanted.test(item.name)) continue;
      const before = fs.readFileSync(full);
      let text = before.toString('utf8').replace(/^\uFEFF/, '');
      if (!/\r\n/.test(text) || /\uFEFF/.test(before.toString('utf8'))) {
        text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n/g, '\r\n');
        fs.writeFileSync(full, text, 'utf8');
        fixed.push(path.relative(stageRoot, full));
      }
      if (/[^\x00-\x7F]/.test(text)) {
        say(`  ${C.y}!${C.r} ${path.relative(stageRoot, full)} contains non-ASCII text ${C.d}(may render oddly in cmd.exe)${C.r}`);
      }
    }
  };
  walk(stageRoot);
  return fixed;
}

/** Which component files the panel verifies at boot. */
const INTEGRITY_TARGETS = {
  nginx: ['nginx.exe', 'conf/nginx.conf', 'conf/mime.types'],
  mysql: ['bin/mysqld.exe', 'bin/mysql.exe', 'bin/mysqldump.exe'],
  redis: ['redis-server.exe', 'redis-cli.exe'],
  php: ['php-cgi.exe'],
  frp: ['frpc.exe'],
  cloudflared: ['cloudflared.exe'],
};

function buildIntegrity(stageRoot) {
  const files = {};
  for (const [component, relatives] of Object.entries(INTEGRITY_TARGETS)) {
    for (const rel of relatives) {
      const full = path.join(stageRoot, 'components', component, rel);
      if (!fs.existsSync(full)) continue;
      const buf = fs.readFileSync(full);
      files[`${component}/${rel}`] = { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
    }
  }
  const manifest = { version: 1, generatedAt: new Date().toISOString(), files };
  const out = path.join(stageRoot, 'data', 'integrity.json');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(manifest, null, 2));
  return Object.keys(files).length;
}

function writeComponentManifest(stageRoot) {
  const manifest = {};
  const map = [
    ['nginx', ['nginx.exe']],
    ['mysql', ['bin/mysqld.exe']],
    ['redis', ['redis-server.exe']],
    ['php', ['php-cgi.exe']],
    ['frp', ['frpc.exe']],
    ['cloudflared', ['cloudflared.exe']],
  ];
  for (const [id, checks] of map) {
    if (checks.some(rel => fs.existsSync(path.join(stageRoot, 'components', id, rel)))) {
      manifest[id] = { bundled: true };
    }
  }
  fs.mkdirSync(path.join(stageRoot, 'components'), { recursive: true });
  fs.writeFileSync(path.join(stageRoot, 'components', 'manifest.json'), JSON.stringify(manifest, null, 2));
  return Object.keys(manifest);
}

/** Small text file so the empty folder survives git / zip tools. */
function writeDataReadme(stageRoot) {
  fs.mkdirSync(path.join(stageRoot, 'data'), { recursive: true });
  const file = path.join(stageRoot, 'data', 'README.txt');
  if (fs.existsSync(file)) return;
  fs.writeFileSync(file, [
    'This folder holds everything MSweb creates at runtime:',
    '  config.json      panel + component settings (secrets are encrypted)',
    '  secrets.enc      AES-256-GCM encrypted passwords / tokens',
    '  users.json       panel accounts (scrypt password hashes)',
    '  sites/           your websites (one folder per site)',
    '  logs/            panel, access and service logs',
    '  backups/         scheduled + manual backups (zip)',
    '  certs/           local CA and per-site TLS certificates',
    '  conf/            generated my.ini / redis.conf / php.ini / frpc.toml',
    '  trash/           deleted files (restorable from the file manager)',
    '  integrity.json   SHA-256 baseline of the bundled binaries',
    '',
    'You can back up the whole data folder — that is your entire install.',
    '',
  ].join('\n'));
}

async function main() {
  if (!process.version || Number(process.versions.node.split('.')[0]) < 18) {
    say(`${C.y}Node.js 18+ is required to build.${C.r}`);
    return 1;
  }

  const started = Date.now();
  say(`\n${C.o}MSweb-Lite${C.r} ${C.d}package ${VERSION}${C.r}\n`);

  rmrf(STAGE);
  fs.mkdirSync(STAGE, { recursive: true });

  // 1. Application code. Lite ships the plugin engine but no bundled plugins
  //    (it can still install plugins from a zip); Standard ships both plugins.
  const codeDirs = ['app', 'web', 'docs', 'build'];
  if (EDITION === 'standard') codeDirs.push('plugins');
  for (const dir of codeDirs) {
    const src = path.join(ROOT, dir);
    if (!fs.existsSync(src)) continue;
    const filter = dir === 'build'
      ? (s, item) => !['dist', '.cache', '.stage', '.iexpress', 'desktop_pub', '_node'].includes(item.name)
        && !item.name.endsWith('.zip')
        && !item.name.startsWith('_')      // local probes / logs
      : () => true;
    const n = copyTree(src, path.join(STAGE, dir), filter);
    say(`  ${C.g}✔${C.r} ${dir.padEnd(12)} ${C.d}${n} files${C.r}`);
  }

  // 2. Root files.
  for (const file of ['start.bat', 'MSweb.vbs', 'package.json', 'README.md', 'LICENSE', 'CHANGELOG.md', 'MSweb.exe', 'install.bat', 'stop.bat']) {
    const src = path.join(ROOT, file);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(STAGE, file)); say(`  ${C.g}✔${C.r} ${file}`); }
    else if (['README.md', 'LICENSE', 'CHANGELOG.md'].includes(file)) say(`  ${C.y}!${C.r} missing ${file} ${C.d}(run the docs step first)${C.r}`);
  }

  const fixed = normalizeScripts(STAGE);
  if (fixed.length) say(`  ${C.g}\u2714${C.r} scripts      ${C.d}CRLF-normalised ${fixed.join(', ')}${C.r}`);

  // 3. Components.
  if (withComponents) {
    const src = path.join(ROOT, 'components');
    if (fs.existsSync(src)) {
      const n = copyTree(src, path.join(STAGE, 'components'), (s, item) => item.name !== 'manifest.json');
      say(`  ${C.g}✔${C.r} ${'components'.padEnd(12)} ${C.d}${n} files (bundled via --with-components)${C.r}`);
    } else {
      say(`  ${C.y}!${C.r} components/ not found ${C.d}(the panel will report every service as missing)${C.r}`);
    }
  } else {
    // Lite: code only. Everything else is downloaded by the panel itself.
    fs.mkdirSync(path.join(STAGE, 'components'), { recursive: true });
    const readme = path.join(ROOT, 'components', 'README.md');
    if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(STAGE, 'components', 'README.md'));
    say(`  ${C.g}✔${C.r} components   ${C.d}empty by design — installed on demand${C.r}`);
  }

  // 4. Optional portable runtime.
  if (withRuntime) {
    const runtime = path.join(ROOT, 'runtime');
    if (fs.existsSync(path.join(runtime, 'node.exe'))) {
      const n = copyTree(runtime, path.join(STAGE, 'runtime'));
      say(`  ${C.g}✔${C.r} runtime      ${C.d}${n} files${C.r}`);
    } else {
      say(`  ${C.y}!${C.r} --with-runtime given but runtime/node.exe is missing`);
    }
  }

  // 5. Baselines + markers.
  const tracked = buildIntegrity(STAGE);
  const bundled = withComponents ? writeComponentManifest(STAGE) : [];
  writeDataReadme(STAGE);
  say(`  ${C.g}✔${C.r} integrity    ${C.d}${tracked} tracked files${C.r}`);
  say(`  ${C.g}✔${C.r} components   ${C.d}${bundled.length ? bundled.join(', ') : 'none bundled (Lite downloads them)'}${C.r}`);

  // 6. Zip it.
  fs.mkdirSync(DIST, { recursive: true });
  const zipPath = path.join(DIST, `${STAGE_NAME}.zip`);
  rmrf(zipPath);
  // data/ is normally user state, but the shipped copy must keep its integrity
  // baseline and the little README that explains the folder.
  const ALLOWED_DATA = new Set(['data/README.txt', 'data/integrity.json']);
  const entries = collectEntries(STAGE, {
    skip: rel => {
      const top = rel.split(/[\\/]/)[0];
      if (top === 'data') return rel !== 'data' && !ALLOWED_DATA.has(rel);
      if (top === 'runtime') return false;
      if (SKIP_TOP.has(top)) return true;
      return SKIP_FILES.has(path.basename(rel));
    },
    prefix: STAGE_NAME,
  });
  writeZip(zipPath, entries);
  const size = fs.statSync(zipPath).size;
  const digest = sha256File(zipPath);
  fs.writeFileSync(`${zipPath}.sha256`, `${digest}  ${path.basename(zipPath)}\n`);

  const mb = (size / 1024 / 1024).toFixed(1);
  say('');
  say(`  ${C.b}release${C.r}   build/dist/${path.basename(zipPath)}`);
  say(`  ${C.d}size    ${mb} MB · ${entries.length} entries${C.r}`);
  say(`  ${C.d}sha256  ${digest}${C.r}`);
  say(`  ${C.d}staged  build/dist/${STAGE_NAME}/${C.r}`);
  say(`  ${C.d}done in ${((Date.now() - started) / 1000).toFixed(1)}s${C.r}\n`);
  return 0;
}

main().then(code => process.exit(code)).catch(err => {
  console.error(`\n  ${C.y}package failed:${C.r} ${err.stack || err.message}\n`);
  process.exit(1);
});
