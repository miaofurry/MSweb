# 架构说明 / Architecture

> 9023 行后端 + 3725 行前端，**0 个 npm 依赖**，169 个 HTTP 路由。
> 目标是「一个人一个月后还能看懂」。

---

## 1. 总体形状

```
浏览器 (原生 ES 模块, 无构建)
   │  fetch /api/*   +   EventSource /api/logs/stream
   ▼
node:http  ──►  Router (方法+路径模式)  ──►  Module (routes)
   │                                          │
   │                                          ├── Store (config/sites/users)
   │                                          ├── Service (nginx/mysql/redis/...)
   │                                          └── ProcessManager (spawn/守护)
   ▼
进程内的组件: nginx.exe  mysqld.exe  redis-server.exe  php-cgi.exe  frpc  cloudflared
```

没有框架、没有 ORM、没有打包器。改一行 JS 刷新页面就能看到；后端改完重启即生效。

---

## 2. 启动顺序（`app/main.mjs`）

```
1. ensureDirs()                 建 data/ 下所有目录
2. cfg.load()                   读 config.json / users.json / secrets.enc
3. procs.reapOrphans()          清理上次崩溃遗留的 *.pid 与子进程
4. verifyIntegrity()            组件哈希校验（不一致直接 exit 2）
5. bootstrap()                  首次运行生成 MSweb + 随机 8 位密码
6. pickPanelPort()              端口被占用则 +1 往后找，结果持久化
7. ensureComponentConfigs()     生成 my.ini / redis.conf / php.ini / nginx.conf / frpc.toml
8. 打印横幅                     首次：含账号密码；之后：只有 URL
9. importAllModules()           导入所有 modules，路由自注册
10. createServer().listen()     面板开始服务
11. procs.startEnabled()        400ms 后启动已启用的组件
12. startScheduler()            每分钟 tick（备份 cron / 更新检查）
```

关键设计：**路由是靠 `import` 的副作用注册的**。每个 `modules/*.mjs` 顶层调用
`GET('/api/x', handler)`，`httpd.mjs` 把它推进共享的 routes 数组。所以
`importAllModules()` 必须在 `createServer()` 之前完成。

---

## 3. 请求生命周期（`app/httpd.mjs`）

```
createServer
  ├─ 解析 URL
  ├─ 设置安全响应头
  ├─ /api/*  → handleApi
  │     ├─ 匹配路由（method + 路径模式，支持 :param）
  │     ├─ 静态限速（令牌桶）
  │     ├─ 认证：resolveSession(cookie) → ctx.session
  │     ├─ mustChange 检查 → 428
  │     ├─ 角色检查（role: 'admin'）
  │     ├─ CSRF 检查（非 GET 必须匹配 header）
  │     ├─ 构造 ctx：params / query / json_body() / form() / multipart() / raw()
  │     ├─ 执行 handler → 返回值包成 {ok:true,data}
  │     └─ 抛 ApiError → {ok:false,code,params,message} + 对应状态码
  └─ 其它 → serveStatic（web/ 目录，safeJoin 防穿越）
```

### 响应契约

成功：

```json
{ "ok": true, "data": { ... } }
```

失败：

```json
{ "ok": false, "code": "site.port_taken", "params": { "port": 8080 }, "message": "端口已被占用" }
```

前端 `core.js` 的 `errorText()` 把 `code` 映射到 `i18n` 的 `err.<code>`，
所以**后端只抛错误码，不拼用户可见的句子** —— 这是双语能成立的前提。

### 特殊响应

- `ctx.res.writeHead()` 后 `return undefined`：handler 自己接管响应（下载、zip、SSE）
- SSE：`sseStart(req, res)` 返回 `{ send(event, data) }`，`req.on('close')` 里注销监听
- 流式上传：`parseMultipart` 状态机边读边写 `data/tmp/`，2 GiB 上限，不缓冲整块

---

## 4. 数据模型

### `data/config.json`（`Store`）

```jsonc
{
  "meta": { "initialized": true, "resetCount": 0 },
  "panel": {
    "host": "127.0.0.1", "port": 8080, "runtimePort": 8080,
    "lang": "zh", "theme": "dark", "sessionHours": 12,
    "allowLan": false, "trustProxy": false, "autoOpen": true
  },
  "nginx":    { "port": 80, "sslPort": 443 },
  "mysql":    { "port": 3306, "datadir": "data/mysql" },
  "redis":    { "port": 6379 },
  "php":      { "port": 9000, "version": "8.3" },
  "frp":      { "provider": "sakurafrp", "server": "...", "serverPort": 7000 },
  "cloudflared": { "mode": "quick", "hostname": "", "target": "http://127.0.0.1:8080" },
  "ai":       { "baseUrl": "...", "model": "...", "snapshotKeep": 20 },
  "backup":   { "enabled": true, "cron": "0 3 * * *", "keep": 7, "maxAgeDays": 30,
                "includeDatabases": true, "includeConfig": true, "lastRun": null },
  "general":  { "autoStart": false, "checkUpdate": true, "crashGuard": true },
  "sites":    [ /* 见下 */ ],
  "users":    [ /* 见下 */ ]
}
```

写入用 `scheduleSave()`（合并 200ms 内的多次修改）避免频繁落盘，同时保留
`config.json.bak`。

### Site

```jsonc
{
  "id": "c054e0c7c6",          // 10 位短 id
  "name": "blog",              // 同时是目录名 sites/blog
  "domains": ["blog.test"],
  "port": 8081, "sslPort": 443,
  "dir": "sites/blog",
  "php": false, "phpVersion": "8.3",
  "https": true, "spa": false, "enabled": true,
  "index": "index.html",
  "extra": "",                 // 用户自定义 Nginx 片段
  "auth": { "enabled": false, "user": "site", "hash": "$apr1$..." },
  "createdAt": "...", "updatedAt": "..."
}
```

`publicSite()` 在返回前补上运行时信息（`root`、`url`、`cert.exists`、`dirExists`、`state`），
存储层不冗余保存派生字段。

### User

```jsonc
{
  "id": "10f9f4c4d094",
  "username": "demo-admin",
  "password": "scrypt$<salt>$<hash>",
  "role": "admin",
  "mustChange": false,
  "createdAt": "...", "lastLogin": "..."
}
```

### `data/secrets.enc`

AES-256-GCM 密文（`v1.iv.tag.ciphertext`），存放 mysqlRoot / redisPassword /
frpToken / aiKey / cfToken。密钥在 `data/.secret.key`。

---

## 5. 模块地图

| 文件 | 职责 |
|---|---|
| `paths.mjs` | 所有路径常量、`ensureDirs`、`findExecutable`、`safeJoin` |
| `crypto.mjs` | AES-GCM、scrypt、随机口令、`mask`、`scrub`、`sha256` |
| `store.mjs` | 配置/站点/用户读写、迁移、导入导出、重置 |
| `httpd.mjs` | 路由、中间件、multipart、SSE、静态文件、`ApiError` |
| `session.mjs` | 内存会话表、cookie、CSRF |
| `audit.mjs` | `audit.jsonl` 追加与查询 |
| `logbus.mjs` | 多通道日志、环形缓冲、事件总线、落盘 |
| `procman.mjs` | 组件进程管理：启动顺序、崩溃退避、孤儿清理、health |
| `ports.mjs` | 端口探测（`net.connect` 短超时） |
| `sysinfo.mjs` | CPU / 内存 / 磁盘 / 主机信息（Linux `/proc`，Windows PowerShell） |
| `pki.mjs` | 纯 JS X.509：生成 CA、签发站点证书、SAN、PEM/DER |
| `zip.mjs` | 纯 JS zip：`writeZip` / `readZip` / `collectEntries` / `crc32` |
| `cron.mjs` | 5 字段 cron 解析与 `nextRun` |
| `cron_label.mjs` | cron → 人话（中/英） |
| `bootstrap_conf.mjs` | 生成各组件的配置文件 |
| `scheduler.mjs` | 每分钟 tick：备份、更新检查 |
| `welcome.mjs` | 新站欢迎页 HTML |
| `integrity.mjs` | 组件 SHA-256 基线校验 |

### modules（HTTP 层，只管参数与状态码）

`auth` `system` `sites` `files` `db_mysql` `db_redis` `frp` `cloudflared`
`ai` `logs` `backup` `stats` `terminal` `settings` `update` `welcome`

### services（业务层，被 modules 和 ai 复用）

`nginx_svc` `mysql_svc` `redis_svc` `php_svc` `frp_svc` `backup_svc` `stats_svc` `dns`

### ai

| 文件 | 职责 |
|---|---|
| `prompts.mjs` | 系统提示、10 个工具定义、12 个提示词模板 |
| `tools.mjs` | 工具实现（全部经 path jail）、快照、回滚、diff、审计 |
| `agent.mjs` | 对话存储、OpenAI 兼容调用、工具循环、审批状态机 |
| `sqlguard.mjs` | SQL 静态检查（危险动词、多语句） |

---

## 6. 关键流程

### 6.1 修改站点配置

```
PUT /api/sites/:id
  → normalize()    校验名称/域名/端口
  → cfg.save()
  → writeSiteConf()        渲染 Nginx server 块
  → rewriteAll()           重写 nginx.conf（include sites-enabled/*.conf）
  → testConfig()           nginx -t
       ├─ 失败 → 抛 409 sys.nginx_test_failed（前端展示 stderr，配置已回滚）
       └─ 成功 → reload()   nginx -s reload（仅当 nginx 在跑）
  → audit('site.updated')
```

「先测再 reload」是关键：任何一次生成错误都不会把线上 Nginx 弄挂。

### 6.2 签发证书

```
generateCert(site, {useCa:true})
  → ensureLocalCA()        没有就生成 CA（RSA 2048, 10 年, CA:TRUE）
  → 生成站点密钥对
  → 构造 TBSCertificate：serial, validity(3 年), subject, SAN(localhost/127.0.0.1/::1/domains)
  → CA 私钥签名 → PEM 写入 data/certs/<id>.crt|.key
```

纯 JS 实现（`pki.mjs`），不依赖 OpenSSL。产物经过 `openssl verify` 验证：
`data/.../x.crt: OK`。IPv6 SAN 按 16 字节 `iPAddress` 编码（不是 DNS 名）。

### 6.3 AI 一轮对话

```
POST /api/ai/chat {siteId, message}
  → agent.runTurn()
      → 拼 system prompt（含站点信息、工具说明、权限模式）
      → POST {baseUrl}/chat/completions
      → 若返回 tool_calls：
           ├─ 只读工具 → 直接执行
           ├─ 写操作 → 生成 preview（diff/sql/nginx）→ 存 pending，返回 awaiting_approval
           └─ 循环上限 6 轮
  → 用户批准 → POST /api/ai/approve {turnId, decisions}
      → tools.executeTool()（path jail + 快照 + 审计）
      → 继续下一轮，直到模型给出最终文本
```

快照在**执行工具之前**创建：把将要被修改的文件复制到
`data/snapshots/<siteId>/<turnId>/`，回滚就是把它们拷回去。

### 6.4 组件进程守护

```
procs.start(name)
  → findExecutable(COMPONENT_PATHS[name], [...])
  → spawn(exe, args, { cwd, windowsHide: true })
  → 写 data/run/<name>.pid
  → 监听 exit：更新状态、写日志
  → 崩溃退避：120 秒内 5 次崩溃 → 标记 failed，不再自动重启
```

`START_ORDER = ['mysql','redis','php','nginx','frpc','cloudflared']` ——
依赖在前（Nginx 要连 PHP/MySQL，frpc 要连 Nginx）。

---

## 7. 前端结构

```
web/index.html            启动遮罩 / 登录 / 强制改密 / 应用外壳 / 命令面板 / toast / modal 容器
web/assets/css/app.css    design tokens（深/浅色）+ 组件系统
web/assets/js/
  icons.js                ~70 个内联 SVG symbol + mountIcons()
  i18n.js                 zh/en 词典（≈430 键）+ t() + setLang()
  core.js                 api / toast / modal / confirmDialog / 格式化 / escapeHtml
  app.js                  路由表、登录流程、主题、轮询、命令面板
  pages/*.js              14 个页面模块，每个导出 render(root, ctx)
```

约定：

- 页面模块只导出 `export async function render(root, ctx)`；`ctx.query` 来自
  `#/route?key=value`，`ctx.setCleanup(fn)` 注册离开时的清理（SSE、定时器）
- `core.js` 的 `api.get/post/put/del/upload` 自动处理 CSRF、cookie、语言头、
  401 → 回登录页
- 所有用户可见文本走 `t('key')`；所有动态 HTML 走 `escapeHtml()`
- 无构建步骤：浏览器直接跑 ES 模块，`app.css` 里没有预处理器

---

## 8. 为什么不用框架

| 顾虑 | 结论 |
|---|---|
| 依赖体积 | Express + ws + 若干中间件 ≈ 300+ 包；零依赖 = 解压即用，审计成本极低 |
| 供应链风险 | 没有 npm 包就没有投毒风险；面板本身是高权限程序，这点尤其重要 |
| 离线可用 | 前端不用 CDN，`file://` 之外完全可离线 |
| 可读性 | 169 个路由用 200 行路由器就能表达，读代码的人不需要先学框架 |
| 性能 | 面板是单用户低频场景，`node:http` 完全够用 |

代价是自己实现了 multipart、SSE、zip、X.509、cron —— 这四块都有测试覆盖，
代码量合计约 1200 行，可控。

---

## 9. 测试策略

`tests/smoke_test.mjs` 启动一个**真实实例**（独立 `MSWEB_DATA` + 随机端口），
走完整 HTTP 流程：首次引导 → 强制改密 → CSRF → 建站 → 证书 → 文件 → 备份 →
数据库 → AI 错误路径 → 命令白名单 → 清理。114 项断言，约 6 秒。

这一层能抓住绝大多数回归（路由改了、契约变了、path jail 破了）。
单元级（crypto / cron / pki / zip）通过 API 间接覆盖。

---

## 10. 扩展点

- **加一个页面**：`modules/foo.mjs` 里注册路由 → `web/assets/js/pages/foo.js` 导出
  `render` → 在 `app.js` 的 `ROUTES` 里加一项 → i18n 补键
- **加一个组件**：`paths.mjs` 的 `COMPONENT_NAMES` / `COMPONENT_PATHS` → `procman` 的
  启动定义 → `bootstrap_conf` 的配置生成 → `system.mjs` 的状态接口
- **加一个 AI 工具**：`ai/prompts.mjs` 的 `TOOL_SPECS` 加 schema →
  `ai/tools.mjs` 的 `executeTool` 加分支 → 若是写操作，加进 `MUTATING` 并写
  `preview` 生成逻辑

