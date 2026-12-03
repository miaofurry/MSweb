/**
 * Self-signed TLS certificates in pure JavaScript.
 *
 * We do not bundle openssl: generating a key + X.509 certificate is a few
 * hundred lines of DER assembly, and doing it here means HTTPS works on a fresh
 * Windows box with zero external tools.
 *
 * Two modes:
 *   • leaf    — a self-signed certificate per site (browser warning, but works)
 *   • ca      — one local CA (installable into "Trusted Root" for the current
 *               user with a single click) that signs every site, so all your
 *               *.localhost / *.test sites show as secure.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CERTS } from './paths.mjs';

/* ------------------------------------------------------------------ ASN.1 */

const encLen = n => {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
};

const tlv = (tag, content) => Buffer.concat([Buffer.from([tag]), encLen(content.length), content]);
const seq = (...items) => tlv(0x30, Buffer.concat(items));
const setOf = (...items) => tlv(0x31, Buffer.concat(items));
const explicit = (n, content) => tlv(0xa0 | n, content);
const octstr = buf => tlv(0x04, buf);
const nullv = () => tlv(0x05, Buffer.alloc(0));
const bitstr = (buf, unused = 0) => tlv(0x03, Buffer.concat([Buffer.from([unused]), buf]));
const utf8 = s => tlv(0x0c, Buffer.from(s, 'utf8'));
const ia5 = s => tlv(0x16, Buffer.from(s, 'ascii'));
const bool = value => tlv(0x01, Buffer.from([value ? 0xff : 0x00]));

const intFromNumber = num => {
  let hex = num.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  let buf = Buffer.from(hex, 'hex');
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return tlv(0x02, buf);
};

const oid = dotted => {
  const parts = dotted.split('.').map(Number);
  const out = [40 * parts[0] + parts[1]];
  for (const part of parts.slice(2)) {
    const bytes = [];
    let v = part;
    do { bytes.unshift(v & 0x7f); v >>= 7; } while (v > 0);
    for (let i = 0; i < bytes.length - 1; i++) bytes[i] |= 0x80;
    out.push(...bytes);
  }
  return tlv(0x06, Buffer.from(out));
};

const utcTime = date => {
  const iso = date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z';
  return tlv(0x17, Buffer.from(iso, 'ascii'));
};

/* Names & extensions */

const CN = '2.5.4.3';
const O = '2.5.4.10';
const SHA256_RSA = '1.2.840.113549.1.1.11';
const EKU_SERVER = '1.3.6.1.5.5.7.3.1';
const EKU_CLIENT = '1.3.6.1.5.5.7.3.2';
const BASIC_CONSTRAINTS = '2.5.29.19';
const KEY_USAGE = '2.5.29.15';
const EXT_KEY_USAGE = '2.5.29.37';
const SAN = '2.5.29.17';
const SKI = '2.5.29.14';

const name = cn => seq(setOf(seq(oid(CN), utf8(cn))));
const rdnFull = (cn, org) => seq(setOf(seq(oid(CN), utf8(cn))), setOf(seq(oid(O), utf8(org))));

const extension = (id, critical, value) => seq(oid(id), ...(critical ? [bool(true)] : []), octstr(value));

function ipv6ToBytes(addr) {
  // Supports compressed forms like "::1" and "2001:db8::5".
  const parts = String(addr).split('::');
  const head = parts[0] ? parts[0].split(':') : [];
  const tail = parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (head.length + tail.length);
  const groups = [...head, ...Array(Math.max(0, missing)).fill('0'), ...tail];
  const bytes = Buffer.alloc(16);
  groups.forEach((g, i) => { const v = parseInt(g || '0', 16); bytes.writeUInt16BE(v, i * 2); });
  return bytes;
}

function sanExtension(hosts) {
  const items = [];
  for (const host of hosts) {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      items.push(tlv(0x87, Buffer.from(host.split('.').map(Number))));
    } else if (host.includes(':')) {
      items.push(tlv(0x87, ipv6ToBytes(host)));
    } else {
      items.push(tlv(0x82, Buffer.from(host, 'ascii')));
    }
  }
  return seq(...items);
}

function keyUsageExtension(isCa) {
  // digitalSignature + keyEncipherment (+ keyCertSign for a CA)
  const bits = isCa ? 0x86 : 0xa0;
  return tlv(0x03, Buffer.from([isCa ? 1 : 5, bits]));
}

function skiOf(publicKeyDer) {
  return octstr(crypto.createHash('sha1').update(publicKeyDer).digest());
}

/* -------------------------------------------------------------- certificate */

function buildCertificate({ subjectCn, issuerCn, org, publicKeyDer, notBefore, notAfter, serial, isCa, hosts, signerKey, signerIsSelf }) {
  const sigAlg = seq(oid(SHA256_RSA), nullv());
  const extensions = [
    extension(BASIC_CONSTRAINTS, true, isCa ? seq(bool(true)) : seq()),
    extension(KEY_USAGE, true, keyUsageExtension(isCa)),
    extension(SKI, false, skiOf(publicKeyDer)),
  ];
  if (!isCa) {
    extensions.push(extension(EXT_KEY_USAGE, false, seq(oid(EKU_SERVER), oid(EKU_CLIENT))));
    if (hosts && hosts.length) extensions.push(extension(SAN, false, sanExtension(hosts)));
  }

  const tbs = seq(
    explicit(0, intFromNumber(2)),
    intFromNumber(serial),
    sigAlg,
    signerIsSelf ? rdnFull(subjectCn, org) : rdnFull(issuerCn, org),
    seq(utcTime(notBefore), utcTime(notAfter)),
    signerIsSelf ? rdnFull(subjectCn, org) : name(subjectCn),
    publicKeyDer,
    explicit(3, seq(...extensions)),
  );

  const signature = crypto.sign('sha256', tbs, signerKey);
  const der = seq(tbs, sigAlg, bitstr(signature));
  return der;
}

const toPem = (der, label) => {
  const b64 = der.toString('base64').match(/.{1,64}/g).join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
};

/* --------------------------------------------------------------- public API */

/** @returns {{certPem, keyPem, certPath, keyPath, hosts:string[]}} */
export function issueCertificate({ cn, hosts = [], days = 825, isCa = false, ca = null, org = 'MSweb' }) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: isCa ? 3072 : 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const serial = crypto.randomBytes(12).readUIntBE(0, 6) + 1;
  const notBefore = new Date(Date.now() - 60_000);
  const notAfter = new Date(Date.now() + days * 86400_000);

  const der = buildCertificate({
    subjectCn: cn,
    issuerCn: ca ? ca.cn : cn,
    org,
    publicKeyDer: publicKey,
    notBefore,
    notAfter,
    serial,
    isCa,
    hosts,
    signerKey: ca ? ca.keyObject : crypto.createPrivateKey(privateKey),
    signerIsSelf: !ca,
  });

  const certPem = toPem(der, 'CERTIFICATE');
  return {
    certPem,
    keyPem: privateKey,
    certDer: der,
    keyObject: crypto.createPrivateKey(privateKey),
    cn,
    hosts,
    notAfter,
  };
}

/* ------------------------------------------------------------- persistence */

/**
 * Local CA used to sign site certificates so that one trusted root makes every
 * local site green. Stored under data/certs/.
 */
export function ensureLocalCA() {
  const certPath = path.join(CERTS, 'msweb-ca.crt');
  const keyPath = path.join(CERTS, 'msweb-ca.key');
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    try {
      return {
        cn: 'MSweb Local CA',
        certPem: fs.readFileSync(certPath, 'utf8'),
        keyPem: fs.readFileSync(keyPath, 'utf8'),
        keyObject: crypto.createPrivateKey(fs.readFileSync(keyPath, 'utf8')),
        certPath,
        keyPath,
        existing: true,
      };
    } catch { /* regenerate below */ }
  }
  const ca = issueCertificate({ cn: 'MSweb Local CA', hosts: [], days: 3650, isCa: true });
  fs.mkdirSync(CERTS, { recursive: true });
  fs.writeFileSync(certPath, ca.certPem, 'utf8');
  fs.writeFileSync(keyPath, ca.keyPem, { encoding: 'utf8', mode: 0o600 });
  return { ...ca, certPath, keyPath, existing: false };
}

export function issueForSite(site, { useCa = true, days = 825 } = {}) {
  const hosts = new Set(['localhost', '127.0.0.1', '::1']);
  for (const domain of site.domains || []) {
    const clean = String(domain).trim().toLowerCase();
    if (clean) hosts.add(clean);
  }
  if (site.domain) hosts.add(String(site.domain).toLowerCase());

  const ca = useCa ? ensureLocalCA() : null;
  const issued = issueCertificate({
    cn: [...hosts][0] || 'localhost',
    hosts: [...hosts],
    days,
    isCa: false,
    ca: ca ? { cn: ca.cn, keyObject: ca.keyObject } : null,
  });

  const base = path.join(CERTS, site.id);
  fs.mkdirSync(CERTS, { recursive: true });
  fs.writeFileSync(`${base}.crt`, issued.certPem, 'utf8');
  fs.writeFileSync(`${base}.key`, issued.keyPem, { encoding: 'utf8', mode: 0o600 });
  if (ca) {
    // Full chain helps clients that want the intermediate/root.
    fs.writeFileSync(`${base}.chain.crt`, issued.certPem + ca.certPem, 'utf8');
  }
  return {
    certPath: `${base}.crt`,
    keyPath: `${base}.key`,
    chainPath: ca ? `${base}.chain.crt` : `${base}.crt`,
    hosts: [...hosts],
    notAfter: issued.notAfter.toISOString(),
    ca: Boolean(ca),
  };
}

/** Install the local CA into the current user's Trusted Root (Windows). */
export function caInstallCommand() {
  const caPath = path.join(CERTS, 'msweb-ca.crt');
  return { platform: process.platform, caPath, command: `certutil -addstore -user Root "${caPath}"` };
}

export function caInfo() {
  const certPath = path.join(CERTS, 'msweb-ca.crt');
  return {
    exists: fs.existsSync(certPath),
    path: certPath,
    url: '/api/sites/ca/download',
  };
}
