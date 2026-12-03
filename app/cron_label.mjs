/**
 * Human-readable cron descriptions for the UI (zh + en).
 *
 * Only the common shapes get a friendly sentence; anything else falls back to
 * "custom" with the raw expression, which is honest and never wrong.
 */
const DAYS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const DAYS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function pad(n) { return String(n).padStart(2, '0'); }

export function cronLabel(expr, lang = 'zh') {
  const zh = lang !== 'en';
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return zh ? '自定义' : 'custom';
  const [min, hour, dom, mon, dow] = parts;

  const isNum = v => /^\d+$/.test(v);
  const at = (h, m) => `${pad(Number(h))}:${pad(Number(m))}`;

  // Every N minutes
  if (/^\*\/\d+$/.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    const n = Number(min.slice(2));
    return zh ? `每 ${n} 分钟` : `Every ${n} min`;
  }
  // Hourly at minute M
  if (isNum(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    return zh ? `每小时第 ${min} 分` : `Hourly at :${pad(min)}`;
  }
  // Daily at H:M
  if (isNum(min) && isNum(hour) && dom === '*' && mon === '*' && dow === '*') {
    return zh ? `每天 ${at(hour, min)}` : `Daily at ${at(hour, min)}`;
  }
  // Weekly on DOW at H:M
  if (isNum(min) && isNum(hour) && dom === '*' && mon === '*' && isNum(dow)) {
    const day = Number(dow) % 7;
    return zh ? `每${DAYS_ZH[day].slice(1)} ${at(hour, min)}` : `Weekly on ${DAYS_EN[day]} at ${at(hour, min)}`;
  }
  // Monthly on DOM at H:M
  if (isNum(min) && isNum(hour) && isNum(dom) && mon === '*' && dow === '*') {
    return zh ? `每月 ${dom} 日 ${at(hour, min)}` : `Monthly on day ${dom} at ${at(hour, min)}`;
  }
  return zh ? `自定义 (${expr})` : `custom (${expr})`;
}

export default { cronLabel };
