/**
 * Windows helper operations: hosts entries, firewall rules, CA trust.
 *
 * These need elevation, so we never pretend they succeeded: each helper either
 * runs the elevated command (UAC prompt) or returns the exact command the user
 * can paste. On non-Windows hosts they degrade to instructions.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { CERTS } from '../paths.mjs';

const exec = promisify(execFile);
const IS_WIN = process.platform === 'win32';

const hostsPath = () => (IS_WIN
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
  : '/etc/hosts');

export async function listHosts() {
  try {
    const text = fs.readFileSync(hostsPath(), 'utf8');
    return { path: hostsPath(), entries: text.split(/\r?\n/).filter(l => l.trim() && !l.trim().startsWith('#')).slice(0, 200) };
  } catch (err) {
    return { path: hostsPath(), entries: [], error: err.message };
  }
}

/** Append `127.0.0.1 domain` entries; needs elevation on Windows. */
export async function addHosts(domains) {
  const clean = domains.map(d => String(d).trim()).filter(d => /^[a-z0-9.-]+$/i.test(d));
  if (!clean.length) return { ok: false, reason: 'no valid domains' };
  const lines = clean.map(d => `127.0.0.1 ${d}`);
  const file = hostsPath();

  if (!IS_WIN) {
    try {
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      const missing = lines.filter(l => !current.includes(l));
      if (!missing.length) return { ok: true, added: [], note: 'already present' };
      fs.appendFileSync(file, `\n# MSweb\n${missing.join('\n')}\n`);
      return { ok: true, added: missing };
    } catch (err) {
      return { ok: false, reason: err.message, command: `sudo sh -c 'printf "\\n${lines.join('\\n')}\\n" >> ${file}'` };
    }
  }

  // Windows: write a temp script and run it elevated via PowerShell.
  const script = [
    `$p = "${file}"`,
    `$c = Get-Content -LiteralPath $p -Raw -ErrorAction SilentlyContinue`,
    'if (-not $c) { $c = "" }',
    ...lines.map(l => `if ($c -notmatch [regex]::Escape("${l}")) { Add-Content -LiteralPath $p -Value "${l}" }`),
    'Write-Output "done"',
  ].join('; ');
  const tmp = path.join(os.tmpdir(), `msweb-hosts-${Date.now()}.ps1`);
  fs.writeFileSync(tmp, script, 'utf8');
  try {
    await exec('powershell', ['-NoProfile', '-Command', `Start-Process powershell -Verb RunAs -Wait -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${tmp}'`], { timeout: 60000, windowsHide: true });
    return { ok: true, added: lines, elevated: true };
  } catch (err) {
    return { ok: false, reason: err.message, command: `powershell -Command "Start-Process powershell -Verb RunAs -ArgumentList '-Command','Add-Content ${file} \\"${lines.join('`n')}\\"'"` };
  }
}

/** Allow a port through Windows Firewall (for LAN access / tunnels). */
export async function allowPort(port, name = 'MSweb') {
  const rule = `${name} port ${port}`;
  const cmd = `netsh advfirewall firewall add rule name="${rule}" dir=in action=allow protocol=TCP localport=${port}`;
  if (!IS_WIN) return { ok: false, command: cmd, reason: 'Windows only' };
  try {
    await exec('netsh', ['advfirewall', 'firewall', 'add', 'rule', `name=${rule}`, 'dir=in', 'action=allow', 'protocol=TCP', `localport=${port}`], { windowsHide: true, timeout: 15000 });
    return { ok: true, rule };
  } catch (err) {
    return { ok: false, reason: err.message, command: cmd };
  }
}

/** Trust the generated local CA for the current Windows user (no admin needed). */
export async function installCACurrentUser() {
  const caPath = path.join(CERTS, 'msweb-ca.crt');
  if (!fs.existsSync(caPath)) return { ok: false, reason: 'CA not generated yet' };
  if (!IS_WIN) return { ok: false, reason: 'Windows only', command: `sudo cp "${caPath}" /usr/local/share/ca-certificates/msweb-ca.crt && sudo update-ca-certificates` };
  try {
    await exec('certutil', ['-addstore', '-user', 'Root', caPath], { windowsHide: true, timeout: 30000 });
    return { ok: true, store: 'CurrentUser\\Root', caPath };
  } catch (err) {
    const out = String(err.stderr || err.stdout || err.message);
    if (/already exists|已存在/i.test(out)) return { ok: true, store: 'CurrentUser\\Root', caPath, note: 'already trusted' };
    return { ok: false, reason: out.trim().slice(0, 400), command: `certutil -addstore -user Root "${caPath}"` };
  }
}

export async function openInExplorer(target) {
  if (!IS_WIN) return { ok: false, reason: 'Windows only' };
  try {
    await exec('explorer', [target], { windowsHide: true, timeout: 5000 });
    return { ok: true };
  } catch (err) {
    // explorer returns exit code 1 even on success
    return { ok: true, note: err.message };
  }
}

export default { listHosts, addHosts, allowPort, installCACurrentUser, openInExplorer };
