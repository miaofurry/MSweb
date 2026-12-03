# 使用手册 / User guide

> 面向第一次使用的人。全程不需要命令行：双击 exe，组件在面板里点一下就装好。

## 1. 安装

1. 解压 `MSweb-Lite-1.0.1-win64.zip` 到任意目录（支持中文路径）。
   - 不要放进 `C:\Program Files`，那里需要管理员权限，就不是「绿色版」了。
   - 推荐 `D:\MSweb-Lite` 或 U 盘根目录。
2. 双击 `MSweb.exe`。它优先用 `runtime\node.exe`，其次用系统 Node 18+，
   都没有时会询问是否自动下载便携版 Node（约 34 MB，装到 `runtime\`）。
3. 组件不用提前放：面板起来后进「设置 → 组件下载」，点「一键安装推荐组件」。
   Nginx / PHP / Redis / frpc / cloudflared 会自动下载解压；MySQL 体积大，按需单独装。
   下载有进度、速度、取消，失败会自动换备用源。

## 2. 第一次启动

双击 `MSweb.exe`（托盘）或 `start.bat`（控制台）。控制台会打印 ASCII 横幅，然后是：

```
  ✔ 首次初始化完成 / First-time setup finished

  面板地址  Panel URL : http://127.0.0.1:8080/
  初始用户名 Username  : MSweb
  初始密码  Password  : aB3xK9pQ
```

- 密码是随机 8 位，**只打印这一次**，同时写进 `data\logs\initial-credentials.log`。
- 浏览器会自动打开面板（`--no-browser` 可关闭）。
- 8080 被占用时端口会自动 +1 往后找，并记住结果。

登录后强制进入「修改账号密码」页：用户名和密码都必须换掉，新密码至少 10 位且包含
大小写字母、数字和符号。改完 `initial-credentials.log` 可以删掉。

## 3. 认识界面

左侧导航：

| 页面 | 用途 |
|---|---|
| 概览 Dashboard | 服务状态、资源占用、一键启停、流量摘要 |
| 网站 Sites | 建站、证书、hosts、防火墙、备份、复制 |
| 文件 Files | 站点文件浏览 / 编辑 / 上传 / 回收站 |
| 数据库 MySQL | 库表浏览、SQL 控制台、用户、导入导出 |
| 缓存 Redis | 键浏览、编辑、慢日志、命令行 |
| 内网穿透 FRP | SakuraFrp / MeFrp / 自定义 FRPS |
| Cloudflare | 快速隧道 / 命名隧道 |
| AI 助手 | 提示词模板 + 对话建站 |
| 日志 Logs | 实时日志（SSE）+ 审计日志 |
| 备份 Backup | 定时策略、手动备份、恢复 |
| 统计 Stats | 访问量、流量、Top URL / IP |
| 控制台 Console | 白名单命令与组件预设 |
| 设置 Settings | 面板、端口、通用、数据管理 |

右上角：主题切换、语言切换（中/英）、命令面板 `Ctrl+K`、账号菜单。

## 4. 建第一个站

1. 「网站」→「新建站点」。
2. 填：
   - **名称**：`blog`（只允许字母数字 `_` `-`，同时是目录名）
   - **端口**：`8081`（不能和面板、其它站点冲突）
   - **域名**：`blog.test`（可多个，逗号分隔；留空则用 `localhost`）
   - **首页**：`index.html`；PHP 站点填 `index.php index.html`
   - **HTTPS**：打开后会自动用本地 CA 签发证书
   - **SPA 回退**：Vue/React 这类前端路由需要打开
   - **HTTP 认证**：给站点加 Basic 认证（apr1 哈希，和 Apache 兼容）
3. 保存。MSweb 会：
   - 创建 `data\sites\blog\` 与欢迎页
   - 生成 `components\nginx\conf\sites-available\blog.conf` 并软链到 `sites-enabled`
   - 执行 `nginx -t`，通过后 reload；不通过则回滚并报错
4. 想用域名访问：站点卡片菜单 →「写入 hosts」（Windows 需要管理员，会提示）。
   或者直接访问 `http://127.0.0.1:8081/`。

## 5. HTTPS 与本地 CA

「网站」页右上角「本地 CA」可以下载/安装根证书。

- 安装到「当前用户」证书库**不需要管理员**，Chrome / Edge 立即信任。
- 之后为站点签发的证书都是这个 CA 签的，浏览器不会再报警告。
- 证书在 `data\certs\<siteId>.crt|.key`，有效期 3 年，含 `localhost`、`127.0.0.1`、`::1` 与站点域名。
- 也可以「上传证书」用自己的商业证书：面板会先校验私钥和证书是否配对，不匹配直接拒绝。

## 6. 文件管理

- 双击文件夹进入，双击文本文件打开编辑器，`Ctrl+S` 保存。
- 上传支持多选与拖拽（单文件上限 2 GiB，流式写入不占内存）。
- 删除是移动到回收站，右上角「回收站」可还原或清空。
- 「打包」把选中的文件/目录压成 zip；「解包」把 zip 解到当前目录。
- 二进制文件（图片、exe…）不允许在线编辑，只能下载。

## 7. MySQL

第一次点「数据库」时，如果 MySQL 已放入 `components\mysql`，面板会：

1. 初始化数据目录（`data\mysql`）
2. 生成 `data\conf\my.ini`
3. 设置 root 密码（随机生成，AES 加密存进 `secrets.enc`）
4. 启动 mysqld

界面上可以做：建库/删库、看表与表结构、跑 SQL（`SELECT` 直接执行，`DROP`/`TRUNCATE`
之类需要二次确认）、建用户与授权、看进程和变量、导出 SQL、备份/恢复。

> 面板不使用 phpMyAdmin。所有操作走面板自带的轻量客户端。

## 8. Redis

填入/自动生成密码后即可连接。支持 SCAN 模糊查询键、按类型查看与编辑
（string / list / set / hash）、设置 TTL、删除、清空当前库、看慢日志、
以及一个只允许安全动词的命令行（`GET` `SET` `SCAN` `INFO` …）。

## 9. 内网穿透

### SakuraFrp / MeFrp

1. 选服务商，粘贴访问密钥（token）。
2. 「保存」→「拉取隧道」：面板调用服务商 API 拿到你的隧道列表。
3. 打开隧道开关，`frpc.toml` 自动生成，点「启动」。
4. 「预检」会检查 token、本地端口、frpc 是否存在、远端可达性。

### Cloudflare Tunnel

- **快速隧道**：不需要账号，点启动后几十秒内拿到 `https://xxx.trycloudflare.com`，
  适合临时演示（每次重启域名会变）。
- **命名隧道**：在 Cloudflare Zero Trust 里建隧道，把 token 粘进来，填自己的域名。

## 10. AI 建站助手

1. 「AI 助手」→ 右上角齿轮 → 选预设（DeepSeek / OpenAI / Moonshot / Ollama）或手填
   Base URL 与模型名 → 填 API Key →「测试」。
2. 选站点，点一个模板（例如「落地页」），或直接描述需求。
3. AI 会调用工具读写站点文件。默认「每次确认」模式：写文件前弹 diff，你点批准才落盘。
4. 每一轮对话都会生成快照，出问题可以「快照」→「回滚」。
5. 权限可以临时放开为「全部允许」，60 分钟后自动收回。

> 所有工具调用被限制在当前站点目录内，且写入审计日志。AI 不能碰面板配置、
> 不能执行系统命令、不能访问其它站点。

## 11. 备份与恢复

- 「备份」页设置 cron（5 字段：分 时 日 月 周），例如 `0 3 * * *` 每天 3 点。
- 可选包含数据库（mysqldump）、组件配置。
- 保留策略：最多 N 份 + 最长 M 天，超出自动清理。
- 备份是标准 zip，放在 `data\backups\`，可以直接拷走。
- 恢复支持「整站恢复」或只看内容（inspect）。

## 12. 统计

统计基于 Nginx access log 解析，不依赖外部服务。展示请求数、流量、独立 IP、
错误率、状态码分布、Top URL / IP、按小时与按天曲线、各站点请求量。

## 13. 控制台

不是任意 shell。只允许：

- 白名单程序：`nginx` `mysql` `mysqldump` `redis-cli` `php` `frpc` `cloudflared` `node` 等
- 预设：`msweb nginx reload`、`msweb mysql status` 之类

其它命令（`rm` `del` `format` `curl` …）一律拒绝。这是故意的：面板暴露在浏览器里，
一个任意 shell 等于把机器交出去。

## 14. 设置

- **面板**：绑定地址（`127.0.0.1` / `0.0.0.0`）、端口、语言、主题、会话时长、
  允许局域网访问、信任反向代理、启动后自动开浏览器。
- **组件**：Nginx / MySQL / Redis / PHP 端口。
- **通用**：开机自启（写当前用户启动项）、启动时检查更新、崩溃守护、完整性自检。
- **数据**：导出/导入配置、重置（保留站点）、恢复出厂（清空一切，重新打印初始账密）。

## 15. 停止

- `start.bat` 窗口：`Ctrl+C`
- 后台实例：双击 `stop.bat`，或托盘图标右键 → Quit
- 面板里也可以「全部停止」，只停组件，不停面板

## 16. 迁移

整个文件夹拷走即可。要带走网站和数据，只需保留 `data\` 目录；
换机器后把 `data\` 放回新解压的目录，账号、站点、证书、备份全在。

## 17. 卸载

删掉文件夹。没有服务、没有注册表、没有开机项（如果你开过「开机自启」，
先在设置里关掉，或删除 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\MSweb.lnk`）。

