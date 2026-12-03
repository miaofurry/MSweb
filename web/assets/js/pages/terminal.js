/** Console: guarded command runner with presets. */
import { api, toast, errorText, icon, escapeHtml, fmtTime } from '../core.js';
import { t } from '../i18n.js';

export async function render(root, ctx) {
  root.innerHTML = `<div class="page-head"><div><h1>${t('term.title')}</h1><p>${t('term.subtitle')}</p></div><div class="spacer"></div>
    <div class="page-actions"><button class="btn btn-sm" id="tm-clear">${icon('trash')}<span>${t('term.clear')}</span></button></div></div>
    <div class="card card-pad" style="margin-bottom:16px">
      <div class="section-title">${icon('bolt')}<span>${t('term.presets')}</span></div>
      <div class="pill-row" id="tm-presets"></div>
      <div class="muted" style="font-size:12px;margin-top:12px">${t('term.note')}</div>
    </div>
    <div class="card">
      <div id="tm-output" class="code" style="height:calc(100vh - 360px);overflow:auto;border-radius:var(--radius) 0 0 0"></div>
      <form id="tm-form" class="ai-inputbar" style="border-top:1px solid var(--border)">
        <span class="mono muted" style="padding-left:6px">$</span>
        <input id="tm-input" class="ai-input mono" placeholder="${t('term.placeholder')}" style="background:transparent;border:none">
        <button class="btn btn-primary" type="submit">${t('term.run')}</button>
      </form>
    </div>`;

  const out = root.querySelector('#tm-output');
  const input = root.querySelector('#tm-input');
  let presets = [];
  try { presets = (await api.get('/api/terminal/presets')).presets || []; } catch { /* ignore */ }
  root.querySelector('#tm-presets').innerHTML = presets.map(p => `<button class="btn btn-sm" data-preset="${p.id}">${escapeHtml(p.label)}</button>`).join('');
  root.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', () => run(btn.dataset.preset, true)));

  function write(text, cls = '') {
    const div = document.createElement('div');
    div.style.color = cls === 'err' ? '#fca5a5' : cls === 'cmd' ? '#a5b4fc' : '#c9d1e0';
    div.textContent = text;
    out.appendChild(div);
    out.scrollTop = out.scrollHeight;
  }

  async function run(command, isPreset = false) {
    if (!command) return;
    write(`$ ${command}`, 'cmd');
    input.value = '';
    try {
      const r = await api.post('/api/terminal/run', { command, preset: isPreset });
      if (r.stdout) write(r.stdout.trimEnd());
      if (r.stderr) write(r.stderr.trimEnd(), 'err');
      if (r.truncated) write('… (truncated)', 'err');
      if (!r.stdout && !r.stderr) write(`(exit ${r.exitCode})`);
    } catch (err) { write(errorText(err), 'err'); }
  }

  root.querySelector('#tm-form').addEventListener('submit', e => { e.preventDefault(); run(input.value.trim()); });
  root.querySelector('#tm-clear').addEventListener('click', () => { out.innerHTML = ''; });

  try {
    const h = await api.get('/api/terminal/history');
    (h.history || []).slice(0, 20).reverse().forEach(entry => {
      const div = document.createElement('div');
      div.className = 'muted';
      div.style.fontSize = '11.5px';
      div.textContent = `${fmtTime(entry.at)}  ${entry.input}  ${entry.ok ? '✓' : '✗'}`;
      out.appendChild(div);
    });
    if (out.childNodes.length) write('— ' + t('term.history') + ' —', 'cmd');
  } catch { /* ignore */ }

  write(t('term.note'), 'cmd');
  input.focus();
}
