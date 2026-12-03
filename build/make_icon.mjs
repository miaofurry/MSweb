#!/usr/bin/env node
/**
 * Generate build/msweb.ico + web/assets/img/logo.png with no dependencies.
 *
 * The icon is drawn pixel by pixel (rounded gradient tile + a small "rack"
 * glyph) and encoded as PNG by hand, then wrapped in an ICO container. ICO
 * files may embed PNG data since Windows Vista, which keeps this tiny.
 *
 *   node build/make_icon.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { crc32 } from '../app/zip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');

const SIZE = 256;

const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, k) => a + (b - a) * clamp01(k);
const rgb = (hex) => ({ r: (hex >> 16) & 255, g: (hex >> 8) & 255, b: hex & 255 });

/** Signed distance to a rounded rectangle; negative inside. */
function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(qx, 0);
  const ay = Math.max(qy, 0);
  return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - r;
}

function draw(size) {
  const px = Buffer.alloc(size * size * 4);
  const s = size / 256; // scale factor from the 256px design grid
  const bg = rgb(0x0b0d12);
  const accent = rgb(0xf97316);
  const accent2 = rgb(0xfb923c);
  const white = { r: 255, g: 255, b: 255 };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = x / s;
      const fy = y / s;
      let r = bg.r, g = bg.g, b = bg.b, a = 255;

      // Soft radial glow behind the tile.
      const gd = Math.hypot(fx - 128, fy - 128) / 150;
      const glow = Math.max(0, 1 - gd);
      r = mix(r, 0x1c2230, glow * 0.85);
      g = mix(g, 0x232a3b, glow * 0.85);
      b = mix(b, 0x2b3346, glow * 0.85);

      // Main rounded tile with a diagonal gradient.
      const inner = sdRoundRect(fx, fy, 128, 128, 100, 100, 34);
      if (inner < 0) {
        const k = clamp01((fx + fy) / 512);
        const cr = mix(accent.r, accent2.r, k);
        const cg = mix(accent.g, accent2.g, k);
        const cb = mix(accent.b, accent2.b, k);
        const edge = clamp01(-inner / 2); // anti-alias the border
        r = mix(r, cr, edge);
        g = mix(g, cg, edge);
        b = mix(b, cb, edge);

        // Darker inner panel so the glyph has contrast.
        const panel = sdRoundRect(fx, fy, 128, 128, 80, 80, 26);
        if (panel < 0) {
          const pk = clamp01(-panel / 2) * 0.16;
          r = mix(r, 0x40, pk);
          g = mix(g, 0x18, pk);
          b = mix(b, 0x08, pk);
        }

        // Three stacked "server" bars.
        for (let i = 0; i < 3; i++) {
          const cy = 96 + i * 32;
          const bar = sdRoundRect(fx, fy, 128, cy, 44, 11, 7);
          if (bar < 0) {
            const k = clamp01(-bar / 2);
            r = mix(r, white.r, k);
            g = mix(g, white.g, k);
            b = mix(b, white.b, k);
          }
          // Blinking-style status dot on the left of each bar.
          const dot = Math.hypot(fx - 100, fy - cy) - 4.5;
          if (dot < 0) {
            const k = clamp01(-dot / 1.5);
            r = mix(r, 0x0b0d12, k * 0.9);
            g = mix(g, 0x0d1017, k * 0.9);
            b = mix(b, 0x14, k * 0.9);
          }
        }
      } else {
        // Outside the tile: gentle vignette, fully transparent corners.
        const fade = clamp01((inner - 0) / 4);
        a = Math.round(255 * (1 - fade));
      }

      const o = (y * size + x) * 4;
      px[o] = Math.round(r);
      px[o + 1] = Math.round(g);
      px[o + 2] = Math.round(b);
      px[o + 3] = a;
    }
  }
  return px;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;    // bit depth
  ihdr[9] = 6;    // RGBA
  ihdr[10] = 0;   // deflate
  ihdr[11] = 0;   // filter
  ihdr[12] = 0;   // no interlace

  // Each scanline is prefixed with filter type 0 (None).
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // icon
  header.writeUInt16LE(1, 4); // one image
  const entry = Buffer.alloc(16);
  entry[0] = 0; // 256
  entry[1] = 0;
  entry[2] = 0;
  entry[3] = 0;
  entry.writeUInt16LE(1, 4);   // planes
  entry.writeUInt16LE(32, 6);  // bpp
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(22, 12); // offset
  return Buffer.concat([header, entry, png]);
}

const rgba = draw(SIZE);
const png = encodePng(SIZE, rgba);
const ico = encodeIco(png);

fs.mkdirSync(path.join(ROOT, 'build'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'build', 'msweb.ico'), ico);

const imgDir = path.join(ROOT, 'web', 'assets', 'img');
fs.mkdirSync(imgDir, { recursive: true });
fs.writeFileSync(path.join(imgDir, 'logo.png'), png);

// A 64px copy is handy for the "about" card.
const small = encodePng(64, draw(64));
fs.writeFileSync(path.join(imgDir, 'logo-64.png'), small);

console.log(`  icon  build/msweb.ico        ${ico.length} bytes`);
console.log(`  image web/assets/img/logo.png ${png.length} bytes`);
console.log('  done.');
