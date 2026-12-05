# 常见问题 / FAQ

## 启动

**Q：双击 `start.bat` 一闪而过。**
A：说明 Node.js 没找到或报错了。在文件夹里按住 `Shift` 右键 →「在此处打开 PowerShell」，
运行 `node app\main.mjs --console`，就能看到完整报错。

**Q：提示 `找不到 Node.js / Node.js was not found`。**
A：装 Node.js 18+，或把便携版 `node.exe` 放到 `runtime\` 目录（`start.bat` 优先用它）。

**Q：8080 端口被占用？**
A：面板会自动往后找空端口（最多 60 个）并记住。也可以 `start.bat --port 9000` 指定。

**Q：提示 `内置组件被篡改，拒绝启动`。**
A：`data\integrity.json` 记录的 SHA-256 和实际文件不一致。如果你刚升级/替换过组件，
这是预期行为：确认文件来源可信后删掉 `data\integrity.json`，再启动即可重建基线。
如果没换过组件，请检查 `components\` 里的 exe 是否被人替换。

**Q：能不能不装组件就用？**
A：能。面板、文件管理、AI 助手、备份、设置都能用；Nginx/MySQL/Redis 会显示「未安装」。

## 账号

**Q：初始密码没记下来。**
A：密码只打印一次，但会写进 `data\logs\initial-credentials.log`。如果文件也没了，
用「恢复出厂」：删除 `data\config.json`、`data\users.json`、`data\secrets.enc`
（会丢失站点配置，网站文件还在 `data\sites`），重启后会重新生成并打印。

**Q：忘记了自己改的密码。**
A：同上，删 `data\users.json` 后重启会重新引导初始账号。

**Q：新密码总说「强度不足」。**
A：至少 10 位，同时包含大写、小写、数字、符号，且不能包含用户名。

## 网站

**Q：站点建好了，浏览器打不开。**
A：按顺序查：
1. Nginx 是否在运行（概览页有状态，能一键启动）
2. 端口是否被防火墙拦（站点菜单 →「防火墙放行」）
3. 域名是否解析（站点菜单 →「写入 hosts」，需要管理员）
4. 站点是否被停用（卡片上的开关）
5. 「健康检查」会逐项告诉你哪一步没过

**Q：改了 Nginx 配置没生效？**
A：面板每次改动都会 `nginx -t` 然后 reload。如果你手改了
`components\nginx\conf\sites-available\*.conf`，下次面板重新生成会覆盖它 —— 想保留自定义
内容请写在站点的「额外配置」框里。

**Q：HTTPS 打开还是不安全提示。**
A：因为证书是本地 CA 签的，需要先安装根证书：「网站」右上角「本地 CA」→「安装到当前用户」。
装完重启浏览器。装到「当前用户」不需要管理员权限。

**Q：能让局域网其它设备访问吗？**
A：设置 → 面板 → 打开「允许局域网访问」，面板会绑定 `0.0.0.0`，用
`http://你的内网IP:8080/` 访问。注意这会暴露面板，务必用强密码。

**Q：站点能跑 PHP 吗？**
A：能，把 PHP 放进 `components\php`，建站时勾选「PHP」。面板用 `php-cgi` + FastCGI。
不支持 Apache 的 `.htaccess`，需要的话把规则翻译成 Nginx 的「额外配置」。

## 文件

**Q：上传大文件失败。**
A：单文件上限 2 GiB。检查磁盘空间；反向代理（如果你套了）也要放开 `client_max_body_size`。

**Q：编辑器中中文乱码。**
A：编辑器按 UTF-8 读写。GBK 文件请先在本地转码，或用「下载 → 改 → 上传」。

**Q：删错文件了。**
A：删除是进回收站（「文件」页右上角），可以还原。清空回收站才是真删。

## 数据库

**Q：MySQL 显示「未安装」。**
A：把 Windows 版 MySQL 的 `bin\` 放进 `components\mysql\bin\`，`share\` 放进
`components\mysql\share\`。然后刷新页面。首次启动会自动初始化数据目录，需要一两分钟。

**Q：MySQL 起不来，日志里是 `Access denied` 或 `data directory` 相关。**
A：删掉 `data\mysql\` 让它重新初始化（**会丢失数据库**，先备份），或者检查
`data\conf\my.ini` 里的路径是否存在。

**Q：SQL 控制台提示「被安全策略拦截」。**
A：`DROP DATABASE`、`TRUNCATE`、无 `WHERE` 的 `DELETE`/`UPDATE` 等需要显式确认。
在确认弹窗里点「确认执行」即可，或在请求里带 `confirm: true`。

**Q：Redis 连不上。**
A：确认 `components\redis\redis-server.exe` 存在，且 `data\conf\redis.conf` 里的密码与
面板保存的一致（面板首次启动会自动生成并写入两边）。

## 内网穿透

**Q：SakuraFrp 拉取隧道失败。**
A：token 要在 SakuraFrp 面板的「用户信息 → 访问密钥」里拿，不是登录密码。
国内节点有时需要重新生成 token。

**Q：frpc 启动了但域名打不开。**
A：点「预检」。常见原因：隧道类型与本地端口不匹配（TCP 隧道要填远端端口，HTTP 隧道要绑域名）、
本地站点没启动、服务商侧隧道被停用。

**Q：Cloudflare 快速隧道的域名每次都不一样。**
A：快速隧道（TryCloudflare）本来就是临时的。要固定域名用「命名隧道」（需要 Cloudflare 账号）。

## AI 助手

**Q：提示「未配置 API Key」。**
A：右上角齿轮 → 选预设或填 Base URL / 模型 → 填 Key →「测试」。Key 会 AES 加密保存。

**Q：AI 改坏了文件。**
A：「快照」→ 选那一轮 →「回滚」。每一轮对话都会自动快照。

**Q：为什么 AI 不能改 Nginx 配置 / 不能执行命令？**
A：故意的。AI 的工具被限制在站点目录内读写文件、建表、查库。权限越大，出错代价越大。

**Q：能用本地模型吗？**
A：能。Base URL 填 `http://127.0.0.1:11434/v1`（Ollama），模型填 `qwen2.5-coder` 之类，
Key 随便填。

## 备份与恢复

**Q：备份文件在哪？**
A：`data\backups\msweb-backup-YYYYMMDD-HHMMSS.zip`，标准 zip，可以直接拷走。

**Q：恢复会覆盖现有文件吗？**
A：会覆盖同名文件。恢复前建议先手动备份一次当前状态。

**Q：定时备份没跑。**
A：确认「启用」开关是开的，cron 是 5 字段（分 时 日 月 周），且面板进程在运行
（面板关掉就不会跑）。

## 其它

**Q：支持 Linux / macOS 吗？**
A：有专门的 **Linux 版**（Debian 12 / Ubuntu 22.04+，x86_64），托管在独立仓库
[miaofurry/msweb-linux](https://github.com/miaofurry/msweb-linux)，一条命令装成 systemd 服务：
`curl -fsSL https://raw.githubusercontent.com/miaofurry/msweb-linux/main/install.sh | sudo bash`。
macOS 无官方支持；后端本身是跨平台的，可以 `node app/main.mjs --console` 跑起来管理本机的 Nginx/MySQL。

**Q：数据存在哪？会上传吗？**
A：全部在 `data\` 目录，不发往任何服务器。唯一的外网请求是：AI API（你配置的）、
FRP 服务商 API（你填的 token）、Cloudflare（你启动隧道时）、GitHub 更新检查（可关闭）。

**Q：怎么彻底卸载？**
A：删文件夹。如果开过开机自启，先在设置里关掉。

