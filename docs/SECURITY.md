# 安全模型 / Security model

MSweb-Lite 是一个**跑在本机、由浏览器操作**的管理面板。它天然是「高权限」程序：
能写文件、能启动服务、能连数据库。所以安全设计的目标不是「防住所有攻击」，
而是**把攻击面收窄到可以审计的程度**，并且让误操作可回滚。

真实威胁主要来自三处：

1. **局域网 / 反向代理暴露**：`allowLan` 打开后，同网段的人能访问面板。
2. **浏览器侧的代码注入**：XSS 一旦成功，等于拿到面板的全部权限。
3. **被替换的组件二进制**：`nginx.exe` 被换成木马，面板却毫不知情地启动它。

下面逐项说明对抗措施。

---

## 1. 账号与口令

| 项 | 实现 |
|---|---|
| 初始账号 | 固定用户名 `MSweb`，密码为 `crypto.randomBytes` 派生的 **8 位**随机串（大小写字母 + 数字 + 符号） |
| 只打印一次 | 控制台横幅 + `data/logs/initial-credentials.log`；正常重启不再打印 |
| 强制改密 | 首次登录 `mustChange=true`，除 `/api/auth/change-credentials`、`/api/auth/logout`、`/api/auth/me` 外全部返回 **428** |
| 口令哈希 | `scrypt(password, salt, 32, { N: 16384, r: 8, p: 1 })`，存为 `scrypt$<salt hex>$<hash hex>` |
| 比较 | `crypto.timingSafeEqual`，长度不等直接失败 |
| 强度要求 | ≥10 位，含大写、小写、数字、符号，且不含用户名（`crypto.passwordIssues`） |
| 失败锁定 | 同一 IP + 用户名 5 次失败锁定 **15 分钟**（`auth.locked`，带剩余分钟数） |
| 限速 | 通用请求级令牌桶（`httpd.rateLimit`），超限返回 429 |

> 面板**不存在**默认密码、万能密码、后门接口。忘记密码只能重置 `data/users.json`。

---

## 2. 会话与 CSRF

- 会话 ID：`crypto.randomBytes(24).toString('base64url')`，服务端内存表 + 过期时间
- Cookie：`msweb_sid=<id>; Path=/; HttpOnly; SameSite=Strict`
  - `HttpOnly`：JS 读不到，XSS 也无法直接窃取会话
  - `SameSite=Strict`：跨站请求不携带 Cookie，天然挡住大部分 CSRF
- 双保险：**所有**非 GET 请求必须带 `X-CSRF-Token`，值与 `session.csrf` 比对
  （`crypto.randomBytes(18)`），不匹配 → `403 error.csrf`
- 会话超时：默认 12 小时，可在设置里改（`panel.sessionHours`）
- 登出 / 改密：服务端删除会话记录，Cookie 置 `Max-Age=0`

---

## 3. 密钥存储

`data/secrets.enc` 是一个 AES-256-GCM 密文块，存放：

- MySQL `root` 密码
- Redis `requirepass`
- FRP 服务商 token
- AI API key
- Cloudflare Tunnel token

密钥来自 `data/.secret.key`（32 字节随机，权限 `0600`）。加密格式：

```
v1.<iv base64>.<tag base64>.<ciphertext base64>
```

- 每次写入使用新的 12 字节 IV（GCM 的 nonce 绝不复用）
- GCM tag 提供完整性校验，密文被改动会解密失败而不是返回垃圾
- 明文只在内存里短暂存在，不落盘、不进日志
- 日志层另有 `scrub()` 过滤：即使某处误把 token 打进日志，也会被替换成 `sk-***`

**威胁边界**：能读 `data/` 的人也能读 `.secret.key`。这防的是「只拷走
`secrets.enc`」和「误把配置发到群里」，不是磁盘取证。

---

## 4. 认证 Cookie 与面板绑定

- 默认只监听 `127.0.0.1`，外部机器根本连不上
- `allowLan` 打开后监听 `0.0.0.0`，此时**必须**用强密码（面板会在设置页提示）
- `trustProxy` 打开后信任 `X-Forwarded-For` 的第一跳（**只在确实有反代时打开**，
  否则攻击者可以伪造 IP 绕过登录限速）
- 面板本身不做 TLS。要 HTTPS，请在前面放 Nginx / Caddy，或用
  Cloudflare Tunnel（它自带 TLS）

---

## 5. 路径围栏（path jail）

所有文件 API 都经过 `resolveIn(site, rel)`：

```js
const abs = path.resolve(siteRoot(site), rel);
if (abs !== root && !abs.startsWith(root + path.sep)) throw new ApiError(403, 'fs.escape');
```

覆盖：读写、上传、下载、建目录、重命名、复制、移动、删除、打包、解包、搜索、编辑。

额外限制：

- 不能把站点根目录本身删掉 / 重命名（`fs.blocked`）
- zip 解包时逐条校验目标路径（`zip entry escapes target` 直接抛错），防 zip-slip
- 上传的文件名只取 `path.basename`，去掉 `\` 与 `/`
- 上传大小上限 **2 GiB**，multipart 边读边写临时文件，不整块进内存
- JSON 请求体上限 8 MiB
- 在线编辑器只允许文本扩展名（`TEXT_EXT`）且 ≤4 MiB，避免把 exe 当文本读

---

## 6. 组件完整性

首次启动会把组件的 SHA-256 写入 `data/integrity.json`：

```
nginx/nginx.exe, nginx/conf/nginx.conf, nginx/conf/mime.types,
mysql/bin/mysqld.exe, mysql/bin/mysql.exe, mysql/bin/mysqldump.exe,
redis/redis-server.exe, redis/redis-cli.exe,
php/php-cgi.exe, frp/frpc.exe, cloudflared/cloudflared.exe
```

之后每次启动：

- **大小或哈希不一致 → 拒绝启动**（退出码 2），并列出被改动的文件
- **文件缺失 → 只警告**（允许精简安装）

升级组件后需要删掉 `data/integrity.json` 让基线重建 —— 这是刻意设计的摩擦：
「二进制变了」值得你确认一次。

`MSWEB_SKIP_INTEGRITY=1` 可跳过（仅供开发/测试）。

---

## 7. 命令执行

面板**不提供任意 shell**。`/api/terminal/run` 只接受：

1. 白名单程序（`nginx` `mysqld` `mysql` `mysqldump` `redis-server` `redis-cli`
   `php` `php-cgi` `frpc` `cloudflared` `node` …），且必须是
   `components/` 里的可执行文件或已知系统程序
2. 预设 `msweb <component> <action>`，映射到固定的 arg 数组

参数不经过 shell 解析（`execFile` 而非 `exec`），因此 `;` `|` `&&` `$()` 都不是
元字符。所有调用写审计日志（含完整命令行）。

---

## 8. SQL 安全

`app/ai/sqlguard.mjs` 对每条语句做静态检查：

- 拒绝多语句（除非显式 `allowMultiple`）
- 标记危险动词：`DROP` `TRUNCATE` `ALTER` `DELETE`/`UPDATE` 无 `WHERE`、
  `GRANT` `REVOKE`、`INTO OUTFILE`、`LOAD DATA`
- 面板的破坏性操作（删库、恢复备份、重置 root）要求请求体带 `confirm: true`
- AI 工具调用数据库时只允许 `SELECT` / `SHOW` / `DESCRIBE` / `EXPLAIN`

MySQL 密码通过 `MYSQL_PWD` 环境变量传递，**从不**出现在命令行参数里
（否则同机其它用户 `ps` 就能看到）。

---

## 9. AI 助手的权限围栏

| 限制 | 说明 |
|---|---|
| 站点隔离 | 工具上下文固定为当前 `siteId`，路径经同一套 path jail |
| 工具白名单 | 只有 10 个工具：读/写/列目录/建目录/删除/查库/建表/跑 SQL/读日志/生成 Nginx 片段 |
| 变更审批 | 默认 `confirm` 模式，写文件/删除前把 **unified diff** 交给用户批准；可临时切换 `allow_all`（60 分钟自动收回） |
| 快照 | 每轮对话前对将被修改的文件做快照，`/api/ai/rollback` 可整轮回滚 |
| 轮次上限 | 单次对话最多 6 轮工具调用，防止死循环烧 token |
| 审计 | 每次工具调用写 `ai.tool_call` 审计记录（工具名、参数摘要、是否被批准） |
| 不可触达 | AI 不能读 `data/secrets.enc`、不能改面板配置、不能执行系统命令、不能跨站点 |

> AI 的 API Key 只用于你配置的 endpoint。除了你配置的服务商，面板不会把代码发到别处。

---

## 10. 输出编码与 XSS

- 前端所有动态内容经过 `escapeHtml()`（`& < > " '`）
- 不进 `innerHTML` 的用户数据（日志行、diff、文件内容）用 `textContent`
- 无模板引擎、无 `eval`、无 `new Function`
- 前端**零外部依赖**：没有 CDN、没有远程字体、没有分析脚本 —— 断网也能跑，
  也不存在「CDN 被投毒」这条链
- 响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、
  `Referrer-Policy: no-referrer`、`Permissions-Policy: geolocation=(), microphone=(), camera=()`
- API 响应统一 `Cache-Control: no-store`

---

## 11. 静态文件服务

- 只服务 `web/` 目录，路径经 `safeJoin` 归一化，禁止 `..`
- 按扩展名给 MIME，未知扩展名一律 `application/octet-stream`
- 不列目录
- `web/` 里没有用户上传内容（上传只进 `data/sites/<name>/`，由 Nginx 提供）

---

## 12. 日志与审计

- 服务日志：`data/logs/<channel>.log`，内存环形缓冲 + SSE 实时推送
- 审计日志：`data/audit.jsonl`，记录**所有**管理动作
  （登录、改密、建站、删站、签证书、改配置、跑 SQL、AI 工具调用、备份恢复…）
- 审计记录包含：时间、操作者、IP、动作、参数摘要
- 日志写入前经 `scrub()`，密钥/token 被替换为 `***`
- 可由面板导出（`/api/logs/audit/export`），便于事后复盘

---

## 13. 已知限制（请知情使用）

1. **面板不做 TLS**：本机使用没问题；跨机访问请套反代或 Cloudflare Tunnel。
2. **`data/.secret.key` 与密文同目录**：能读文件系统的人能解密。这不是密码管理器。
3. **不防物理访问**：有机器的人可以直接改 `data/users.json`（虽然只能改成自己的哈希）。
4. **组件本身的安全由上游负责**：Nginx/MySQL/Redis/PHP 的漏洞需要你及时升级；
   面板只保证「启动的是你放进去的那个二进制」（完整性校验）。
5. **`allow_all` 模式的 AI 仍受 path jail 限制**，但会在站点目录内自由写入 —— 只在你信任当前模型时开。
6. **没有多租户**：所有账号都是管理员，面板假设「这台机器是我自己的」。
7. **托盘 exe 未签名**：Windows SmartScreen 可能提示，选择「仍要运行」。

---

## 14. 报告安全问题

请不要开 public issue。发邮件到 `security@example.com`（发布前替换成你的邮箱），
或在 GitHub 用 **Security → Report a vulnerability**（私有披露）。

请附：版本、复现步骤、影响范围。48 小时内确认，修复后会在 CHANGELOG 里致谢
（除非你要求匿名）。

