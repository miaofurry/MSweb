#!/usr/bin/env node
/**
 * Build the Linux release tarball.
 *
 *   node build/package_linux.mjs
 *
 * Output:
 *   build/dist/MSweb-Linux-<version>-x64.tar.gz
 *   build/dist/MSweb-Linux-<version>-x64.tar.gz.sha256
 *
 * The bundle carries code + the `linux/` installer, no binaries: install.sh
 * pulls nginx/mysql/redis/php/frpc/cloudflared from the distro and the user's
 * mirror at install time.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../app/version.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DIST = path.join(HERE, 'dist');
const STAGE_NAME = `MSweb-Linux-${VERSION}-x64`;
const STAGE = path.join(DIST, STAGE_NAME);

const C = process.stdout.isTTY
  ? { r: '\x1b[0m', b: '\x1b[1m', g: '\x1b[38;5;114m', d: '\x1b[2m', o: '\x1b[38;5;209m', y: '\x1b[38;5;221m' }
  : { r: '', b: '', g: '', d: '', o: '', y: '' };
const say = (...a) => console.log(...a);

const DIRS = ['app', 'web', 'plugins', 'docs', 'linux'];
const FILES = ['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md'];

function copyTree(from, to) {
  let n = 0;
  for (const item of fs.readdirSync(from, { withFileTypes: true })) {
    const s = path.join(from, item.name);
    const d = path.join(to, item.name);
    if (item.isDirectory()) {
      fs.mkdirSync(d, { recursive: true });
      n += copyTree(s, d);
    } else if (item.isFile()) {
      fs.mkdirSync(path.dirname(d), { recursive: true });
      fs.copyFileSync(s, d);
      n++;
    }
  }
  return n;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function main() {
  const started = Date.now();
  say(`\n${C.o}MSweb-Linux${C.r} ${C.d}package ${VERSION}${C.r}\n`);

  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });

  for (const dir of DIRS) {
    const src = path.join(ROOT, dir);
    if (!fs.existsSync(src)) { say(`  ${C.y}!${C.r} ${dir} missing`); continue; }
    const n = copyTree(src, path.join(STAGE, dir));
    say(`  ${C.g}✔${C.r} ${dir.padEnd(10)} ${C.d}${n} files${C.r}`);
  }
  for (const file of FILES) {
    const src = path.join(ROOT, file);
    if (fs.existsSync(src)) { fs.copyFileSync(src, path.join(STAGE, file)); say(`  ${C.g}✔${C.r} ${file}`); }
  }

  // Shell scripts must keep LF and be executable inside the tar.
  for (const file of ['linux/install.sh', 'linux/msweb.sh']) {
    const full = path.join(STAGE, file);
    if (!fs.existsSync(full)) continue;
    const text = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(full, text, 'utf8');
    fs.chmodSync(full, 0o755);
  }

  fs.mkdirSync(path.join(STAGE, 'components'), { recursive: true });
  const compReadme = path.join(ROOT, 'components', 'README.md');
  if (fs.existsSync(compReadme)) fs.copyFileSync(compReadme, path.join(STAGE, 'components', 'README.md'));
  fs.mkdirSync(path.join(STAGE, 'data'), { recursive: true });

  fs.mkdirSync(DIST, { recursive: true });
  const out = path.join(DIST, `${STAGE_NAME}.tar.gz`);
  fs.rmSync(out, { force: true });
  execFileSync('tar', ['-czf', out, '-C', DIST, STAGE_NAME], { stdio: 'inherit' });
  const digest = sha256(out);
  fs.writeFileSync(`${out}.sha256`, `${digest}  ${path.basename(out)}\n`);

  const mb = (fs.statSync(out).size / 1024 / 1024).toFixed(2);
  say('');
  say(`  ${C.b}release${C.r}   build/dist/${path.basename(out)}`);
  say(`  ${C.d}size    ${mb} MB${C.r}`);
  say(`  ${C.d}sha256  ${digest}${C.r}`);
  say(`  ${C.d}done in ${((Date.now() - started) / 1000).toFixed(1)}s${C.r}\n`);
}

try { main(); } catch (err) {
  console.error(`\n  ${C.y}package failed:${C.r} ${err.stack || err.message}\n`);
  process.exit(1);
}
