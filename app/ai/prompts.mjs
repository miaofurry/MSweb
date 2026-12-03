/**
 * Prompt engineering for the site-building assistant: the system prompt that
 * carries site context, plus the ready-made task templates shown in the UI.
 */

export const TOOL_SPECS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and folders inside the current site. Paths are relative to the site root.',
      parameters: { type: 'object', properties: { path: { type: 'string', description: 'Relative directory, empty for root' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a text file from the current site.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: 'Create or overwrite a file inside the current site. Requires user approval.',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_file',
      description: 'Move a file to the recycle bin. Requires user approval.',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search file names (and optionally contents) inside the current site.',
      parameters: { type: 'object', properties: { query: { type: 'string' }, content: { type: 'boolean' } }, required: ['query'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_sql',
      description: 'Run a MySQL statement. SELECT is executed directly; anything else needs approval.',
      parameters: { type: 'object', properties: { sql: { type: 'string' }, database: { type: 'string' } }, required: ['sql'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'tail_logs',
      description: 'Read the most recent lines of a component log (nginx, mysql, redis, frpc, cloudflared, app).',
      parameters: { type: 'object', properties: { channel: { type: 'string' }, lines: { type: 'number' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'http_probe',
      description: 'Request a path from the current site and return status, headers and the first part of the body.',
      parameters: { type: 'object', properties: { path: { type: 'string' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'nginx_directives',
      description: 'Replace the custom Nginx directives block of the current site (inside its server block). Requires approval.',
      parameters: { type: 'object', properties: { directives: { type: 'string' } }, required: ['directives'] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'renew_certificate',
      description: 'Issue a fresh local certificate for the current site (useful after adding domains). Requires approval.',
      parameters: { type: 'object', properties: {} },
    },
  },
];

export function buildSystemPrompt({ site, nginxConf, databases, logs, lang }) {
  const lines = [];
  lines.push(`You are the built-in site assistant of MSweb Pro, a portable Windows web hosting panel.`);
  lines.push(lang === 'en'
    ? 'Answer in English unless the user writes in Chinese.'
    : '用中文回答，除非用户使用英文提问。');
  lines.push('');
  lines.push('## Current site');
  lines.push(`- name: ${site.name}`);
  lines.push(`- root: ${site.root}`);
  lines.push(`- url: ${site.url}`);
  lines.push(`- port: ${site.port}${site.https ? ` (https on ${site.sslPort})` : ''}`);
  lines.push(`- php: ${site.php ? `enabled (${site.phpVersion})` : 'disabled'}`);
  lines.push(`- spa mode: ${site.spa ? 'on' : 'off'}`);
  lines.push(`- index: ${site.index}`);
  if (site.domains?.length) lines.push(`- domains: ${site.domains.join(', ')}`);
  lines.push('');
  lines.push('## Rules');
  lines.push('1. You may only touch files inside the site root. Never propose absolute paths outside it.');
  lines.push('2. Prefer small, complete files over diffs. When you change an existing file, read it first.');
  lines.push('3. Every write is snapshotted automatically; mention that the user can roll back.');
  lines.push('4. For MySQL, use utf8mb4 and prefix tables of this site consistently.');
  lines.push('5. When generating an Nginx snippet, output valid directives for a server block (no server { }).');
  lines.push('6. Keep answers short. Explain what you changed in 1-3 bullets.');
  lines.push('');
  if (databases?.length) {
    lines.push('## Databases');
    for (const db of databases.slice(0, 12)) lines.push(`- ${db.name} (${db.tables} tables)`);
    lines.push('');
  }
  if (nginxConf) {
    lines.push('## Current Nginx config (truncated)');
    lines.push('```nginx');
    lines.push(nginxConf.slice(0, 1800));
    lines.push('```');
    lines.push('');
  }
  if (logs) {
    lines.push('## Recent log lines');
    lines.push('```');
    lines.push(logs.slice(0, 1200));
    lines.push('```');
  }
  return lines.join('\n');
}

export const TEMPLATES = [
  {
    id: 'landing',
    icon: 'layout',
    title: { zh: '生成一个落地页', en: 'Build a landing page' },
    prompt: {
      zh: '在站点根目录生成一个现代、响应式的产品落地页：index.html + styles.css，深色主题、清晰的排版、包含 Hero、特性三栏、价格表、页脚。不要引用外部 CDN。',
      en: 'Create a modern responsive product landing page in the site root: index.html + styles.css, dark theme, clean typography, hero, three feature cards, pricing, footer. No external CDN.',
    },
  },
  {
    id: 'bugfix',
    icon: 'bug',
    title: { zh: '修复页面报错', en: 'Fix a broken page' },
    prompt: {
      zh: '这个页面打开有报错/样式错乱。请先读取相关文件，定位问题，然后最小化修改修复它，并说明原因。',
      en: 'This page is broken. Read the relevant files, find the cause, fix it with the smallest possible change, and explain why.',
    },
  },
  {
    id: 'api',
    icon: 'plug',
    title: { zh: '新增一个接口', en: 'Add an API endpoint' },
    prompt: {
      zh: '在站点里新增一个 PHP 接口 api/contact.php：接收 JSON POST（name/email/message），校验后写入 MySQL 表，返回 JSON。顺便生成建表 SQL 并执行。',
      en: 'Add a PHP endpoint api/contact.php that accepts JSON POST (name/email/message), validates, stores into MySQL, and returns JSON. Also generate and run the CREATE TABLE statement.',
    },
  },
  {
    id: 'nginx',
    icon: 'server',
    title: { zh: '优化 Nginx 配置', en: 'Tune Nginx config' },
    prompt: {
      zh: '检查当前站点的 Nginx 配置，给出更合理的缓存、压缩、安全响应头设置，并用 nginx_directives 应用。',
      en: 'Review the current Nginx config and apply better caching, compression and security headers via nginx_directives.',
    },
  },
  {
    id: 'schema',
    icon: 'database',
    title: { zh: '设计数据库表', en: 'Design database schema' },
    prompt: {
      zh: '为这个站点设计数据库结构（用户、文章、评论），使用 utf8mb4，写出建表 SQL 并执行，然后说明字段含义。',
      en: 'Design a schema for this site (users, posts, comments) with utf8mb4, run the SQL, then explain the fields.',
    },
  },
  {
    id: 'spa',
    icon: 'route',
    title: { zh: '配置 SPA 路由', en: 'SPA routing' },
    prompt: {
      zh: '把站点设置为单页应用：写入 index.html 的简单 router，并让我开启 SPA 模式所需的 Nginx 配置。',
      en: 'Turn the site into a single page app: write a small router into index.html and apply the Nginx configuration SPA mode needs.',
    },
  },
  {
    id: 'auth',
    icon: 'lock',
    title: { zh: '加访问密码', en: 'Password-protect the site' },
    prompt: {
      zh: '这个站点需要简单密码保护。请告诉我如何在面板里开启站点访问密码，并检查现在的配置是否生效。',
      en: 'This site needs simple password protection. Explain how to enable it in the panel and verify the current config.',
    },
  },
  {
    id: 'diagnose',
    icon: 'stethoscope',
    title: { zh: '排查 500 / 502', en: 'Diagnose 500 / 502' },
    prompt: {
      zh: '站点访问返回 500 或 502。请读取 Nginx 与 PHP 日志，定位原因并修复。',
      en: 'The site returns 500 or 502. Read the Nginx and PHP logs, find the cause, and fix it.',
    },
  },
  {
    id: 'seo',
    icon: 'search',
    title: { zh: '生成 SEO 文件', en: 'SEO files' },
    prompt: {
      zh: '为站点生成 robots.txt 和 sitemap.xml（根据现有页面），并在首页补上 title/description/og 标签。',
      en: 'Generate robots.txt and sitemap.xml from the existing pages, and add title/description/og tags to the home page.',
    },
  },
  {
    id: 'backup-plan',
    icon: 'archive',
    title: { zh: '制定备份方案', en: 'Backup plan' },
    prompt: {
      zh: '检查当前的备份设置，给出一个适合这个小站点的备份频率与保留策略，并说明如何验证备份可用。',
      en: 'Review the current backup settings, suggest a schedule and retention policy for a small site, and explain how to verify restores.',
    },
  },
  {
    id: 'stats-page',
    icon: 'chart',
    title: { zh: '做一个访问统计页', en: 'Traffic stats page' },
    prompt: {
      zh: '基于 Nginx access.log 生成一个纯静态的访问统计页面 stats.html（读取站点日志的汇总数据，用 canvas 画图，不依赖外部库）。',
      en: 'Generate a static stats.html that visualises the site access log summary with canvas, no external libraries.',
    },
  },
  {
    id: 'form-backend',
    icon: 'mail',
    title: { zh: '留言板后端', en: 'Guestbook backend' },
    prompt: {
      zh: '做一个留言板：前端表单 + PHP 后端（保存到 MySQL）+ 简单的列表展示，带输入校验与 XSS 转义。',
      en: 'Build a guestbook: form + PHP backend storing to MySQL + list view, with validation and XSS escaping.',
    },
  },
];

export function templateFor(id, lang = 'zh') {
  const found = TEMPLATES.find(t => t.id === id);
  if (!found) return null;
  return { id: found.id, title: found.title[lang] || found.title.zh, prompt: found.prompt[lang] || found.prompt.zh };
}

export default { TOOL_SPECS, buildSystemPrompt, TEMPLATES, templateFor };
