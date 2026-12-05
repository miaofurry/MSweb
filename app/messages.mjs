/**
 * Server-side message catalogue (zh / en).
 *
 * The UI has its own dictionary for interface strings; this one covers
 * everything the server itself says: API error codes, console banners and
 * component hints. Errors travel as codes so the SPA can translate them even
 * if the request had no language header.
 */

const zh = {
  'error.bad_request': '请求参数不正确',
  'error.forbidden': '没有权限执行该操作',
  'error.not_found': '对象不存在',
  'error.route_not_found': '接口不存在',
  'error.json': 'JSON 格式错误',
  'error.multipart': '上传格式不正确',
  'error.payload': '请求内容过大',
  'error.rate_limited': '请求过于频繁，请稍后再试',
  'error.csrf': '安全校验失败，请刷新页面重试',
  'error.internal': '服务器内部错误',
  'error.busy': '操作正在进行中，请稍候',
  'error.conflict': '与现有数据冲突：{detail}',
  'error.unsupported': '当前平台不支持该功能',

  'auth.required': '请先登录',
  'auth.invalid': '用户名或密码错误',
  'auth.desktop_local': '桌面版是本机免登录模式，无需修改账号密码',
  'auth.locked': '尝试次数过多，请 {minutes} 分钟后再试',
  'auth.admin_only': '仅管理员可执行',
  'auth.must_change': '首次登录必须先修改用户名和密码',
  'auth.rate_limited': '登录尝试过于频繁，请稍后再试',
  'auth.weak': '密码强度不足：{issues}',
  'auth.pw_len': '至少 10 位',
  'auth.pw_lower': '要有小写字母',
  'auth.pw_upper': '要有大写字母',
  'auth.pw_digit': '要有数字',
  'auth.pw_symbol': '要有特殊符号',
  'auth.pw_repeat': '同一个字符不要连续 4 次以上',
  'auth.pw_common': '不要以 password/123456/admin/msweb 这类常见词开头',
  'auth.pw_username': '不要包含用户名',
  'auth.old_password': '原密码不正确',
  'auth.username_taken': '用户名已存在',
  'auth.username_invalid': '用户名只能包含字母、数字、下划线和短横线（3-32 位）',
  'auth.user_not_found': '用户不存在',
  'auth.last_admin': '至少需要保留一个管理员账号',
  'auth.self_delete': '不能删除当前登录的账号',

  'sys.unknown_component': '未知组件：{name}',
  'sys.binary_missing': '组件未安装：请把 {label} 放到 components/ 目录',
  'sys.not_running': '组件未运行',
  'sys.start_failed': '启动失败：{detail}',
  'sys.stop_failed': '停止失败：{detail}',
  'sys.port_busy': '端口 {port} 已被占用',
  'sys.port_invalid': '端口必须是 1-65535 之间的整数',
  'sys.nginx_test_failed': 'Nginx 配置校验未通过：{detail}',
  'sys.component_disabled': '组件已被禁用',

  'fs.escape': '路径越界，操作被拒绝',
  'fs.not_found': '文件或目录不存在',
  'fs.exists': '同名文件已存在',
  'fs.is_dir': '目标是一个目录',
  'fs.too_large': '文件超过大小限制',
  'fs.binary': '该文件是二进制文件，无法在线编辑',
  'fs.blocked': '该路径受保护，不允许访问',
  'fs.zip_failed': '压缩包处理失败：{detail}',
  'fs.empty': '内容不能为空',

  'site.not_found': '站点不存在',
  'site.name_taken': '站点名称已存在',
  'site.port_taken': '端口 {port} 已被其他站点使用',
  'site.invalid_name': '站点名称只能包含字母、数字、下划线和短横线',
  'site.dir_missing': '站点目录不存在',
  'site.https_no_cert': '开启 HTTPS 前请先生成或上传证书',

  'db.mysql_unavailable': 'MySQL 未安装或未启动',
  'db.bad_ident': '数据库名/用户名只能包含字母、数字、下划线和短横线',
  'db.query_failed': 'SQL 执行失败：{detail}',
  'db.query_blocked': '该 SQL 语句被安全策略拦截：{detail}',
  'db.exists': '已存在：{name}',
  'db.backup_missing': '备份文件不存在',
  'db.redis_unavailable': 'Redis 未安装或未启动',
  'db.redis_key_missing': '键不存在：{key}',

  'frp.no_token': '请先填写服务商 Token',
  'frp.no_tunnels': '还没有启用任何隧道',
  'frp.invalid_config': '配置不合法：{detail}',
  'frp.fetch_failed': '获取隧道失败：{detail}',
  'frp.not_configured': '请先配置 FRPS 服务器地址',
  'cf.no_token': '命名隧道模式需要填写 Token',
  'cf.not_running': 'Cloudflare 隧道未运行',

  'ai.not_configured': '请先在设置里填写 AI 接口地址与 API Key',
  'ai.request_failed': 'AI 请求失败：{detail}',
  'ai.no_pending': '没有待确认的操作',
  'ai.too_large': '会话上下文过长，请新建对话',
  'ai.blocked_by_policy': '操作被权限策略拒绝：{detail}',

  'backup.not_found': '备份不存在',
  'backup.failed': '备份失败：{detail}',
  'backup.running': '已有备份任务在进行',

  'update.check_failed': '检查更新失败：{detail}',
  'terminal.blocked': '该命令被安全策略禁止：{cmd}',
  'terminal.not_found': '终端会话已结束',
};

const en = {
  'error.bad_request': 'Invalid request parameters',
  'error.forbidden': 'You are not allowed to do that',
  'error.not_found': 'Not found',
  'error.route_not_found': 'Unknown API endpoint',
  'error.json': 'Malformed JSON body',
  'error.multipart': 'Unsupported upload format',
  'error.payload': 'Request body too large',
  'error.rate_limited': 'Too many requests, please slow down',
  'error.csrf': 'Security check failed, reload the page and retry',
  'error.internal': 'Internal server error',
  'error.busy': 'Another operation is already running',
  'error.conflict': 'Conflicts with existing data: {detail}',
  'error.unsupported': 'Not supported on this platform',

  'auth.required': 'Please sign in first',
  'auth.invalid': 'Wrong username or password',
  'auth.desktop_local': 'The desktop build signs in locally; accounts and passwords do not apply',
  'auth.locked': 'Too many attempts, try again in {minutes} minutes',
  'auth.admin_only': 'Administrators only',
  'auth.must_change': 'Change your username and password before continuing',
  'auth.rate_limited': 'Too many sign-in attempts, try again later',
  'auth.weak': 'Password is too weak: {issues}',
  'auth.pw_len': 'at least 10 characters',
  'auth.pw_lower': 'needs a lowercase letter',
  'auth.pw_upper': 'needs an uppercase letter',
  'auth.pw_digit': 'needs a digit',
  'auth.pw_symbol': 'needs a symbol',
  'auth.pw_repeat': 'no character repeated 4 times in a row',
  'auth.pw_common': 'must not start with password/123456/admin/msweb',
  'auth.pw_username': 'must not contain the username',
  'auth.old_password': 'Current password is incorrect',
  'auth.username_taken': 'Username already exists',
  'auth.username_invalid': 'Username must be 3-32 chars: letters, digits, _ or -',
  'auth.user_not_found': 'User not found',
  'auth.last_admin': 'At least one administrator must remain',
  'auth.self_delete': 'You cannot delete the account you are signed in with',

  'sys.unknown_component': 'Unknown component: {name}',
  'sys.binary_missing': '{label} is not installed — drop it into components/',
  'sys.not_running': 'Component is not running',
  'sys.start_failed': 'Failed to start: {detail}',
  'sys.stop_failed': 'Failed to stop: {detail}',
  'sys.port_busy': 'Port {port} is already in use',
  'sys.port_invalid': 'Port must be an integer between 1 and 65535',
  'sys.nginx_test_failed': 'Nginx rejected the configuration: {detail}',
  'sys.component_disabled': 'Component is disabled',

  'fs.escape': 'Path escapes the site root — refused',
  'fs.not_found': 'File or folder not found',
  'fs.exists': 'A file with that name already exists',
  'fs.is_dir': 'Target is a directory',
  'fs.too_large': 'File exceeds the size limit',
  'fs.binary': 'Binary file — edit it locally or use the terminal',
  'fs.blocked': 'That path is protected',
  'fs.zip_failed': 'Archive operation failed: {detail}',
  'fs.empty': 'Content must not be empty',

  'site.not_found': 'Site not found',
  'site.name_taken': 'Site name already exists',
  'site.port_taken': 'Port {port} is used by another site',
  'site.invalid_name': 'Site name may only contain letters, digits, _ and -',
  'site.dir_missing': 'Site directory is missing',
  'site.https_no_cert': 'Generate or upload a certificate before enabling HTTPS',

  'db.mysql_unavailable': 'MySQL is not installed or not running',
  'db.bad_ident': 'Names may only contain letters, digits and underscores',
  'db.query_failed': 'SQL failed: {detail}',
  'db.query_blocked': 'Statement blocked by the safety policy: {detail}',
  'db.exists': 'Already exists: {name}',
  'db.backup_missing': 'Backup file not found',
  'db.redis_unavailable': 'Redis is not installed or not running',
  'db.redis_key_missing': 'Key not found: {key}',

  'frp.no_token': 'Fill in the provider token first',
  'frp.no_tunnels': 'No tunnel is enabled yet',
  'frp.invalid_config': 'Invalid configuration: {detail}',
  'frp.fetch_failed': 'Could not fetch tunnels: {detail}',
  'frp.not_configured': 'Set the FRPS server address first',
  'cf.no_token': 'Named tunnels need a token',
  'cf.not_running': 'Cloudflare tunnel is not running',

  'ai.not_configured': 'Set the AI endpoint and API key in Settings first',
  'ai.request_failed': 'AI request failed: {detail}',
  'ai.no_pending': 'No operation is waiting for approval',
  'ai.too_large': 'Conversation is too long — start a new chat',
  'ai.blocked_by_policy': 'Blocked by the permission policy: {detail}',

  'backup.not_found': 'Backup not found',
  'backup.failed': 'Backup failed: {detail}',
  'backup.running': 'A backup is already running',

  'update.check_failed': 'Update check failed: {detail}',
  'terminal.blocked': 'Command blocked by the safety policy: {cmd}',
  'terminal.not_found': 'Terminal session has ended',
};

const catalogue = { zh, en };

export function promptOf(code, lang = 'zh', params = {}) {
  const table = catalogue[lang] || catalogue.zh;
  const template = table[code] ?? catalogue.zh[code] ?? code;
  return String(template).replace(/\{(\w+)\}/g, (_, key) => (params[key] ?? `{${key}}`));
}

/** Used by the console banner / server-side messages. */
export function msg(code, lang = 'zh', params = {}) {
  return promptOf(code, lang, params);
}

/** Words that need localising inside generated files (welcome page etc.). */
export const WORDS = {
  zh: { ready: '面板已就绪', stopping: '正在停止所有服务', bye: '已退出，再见', panel: '面板地址', user: '初始用户名', pass: '初始密码', data: '数据目录', comp: '组件目录', once: '该账号密码只显示这一次，请立即保存。', savedTo: '已写入', firstRun: '首次初始化完成', starting: '启动中', normal: '正常启动，不会重复显示初始密码' },
  en: { ready: 'Panel ready', stopping: 'Stopping all services', bye: 'Bye', panel: 'Panel URL', user: 'Initial username', pass: 'Initial password', data: 'Data dir', comp: 'Components', once: 'Shown only once — save it now.', savedTo: 'Saved to', firstRun: 'First-time setup finished', starting: 'Starting', normal: 'Normal start — initial credentials are not printed again' },
};

export default { promptOf, msg, WORDS };
