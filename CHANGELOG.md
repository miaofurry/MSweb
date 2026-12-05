# 更新日志 / Changelog

所有重要变更都记在这里。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.0.1] — 2026-12-05

修 Linux 版装完之后的几个实际使用问题。版本号从这版起走 `1.0` → `1.0.1` → `1.0.2`，
旧版本一直保留，不再删除。

### 修复
- **Linux 版 PHP 装不上**：脚本把包名写死成 `php8.2-cgi` / `php8.3-cgi`，Ubuntu 26.04
  只有 `php8.5-cgi`，找不到就直接失败。现在先问 apt 有哪些 `phpX.Y-cgi`，取最高版本；
  扩展包改成逐个安装，某个扩展缺了也不拖垮整个 PHP；装完打印 `php-cgi -v` 自证
- **面板里点「安装」只弹一句「请用 .sh 重装」**：现在面板真的会装。安装器写一个
  白名单包装 `/usr/local/sbin/msweb-deps` + `/etc/sudoers.d/msweb-deps`（NOPASSWD，
  只接受 nginx/mysql/redis/php/frp/cloudflared 六个名字），面板以普通用户调它，
  进度照样进任务条
- **一键安装不显示账号密码**：首次安装结束时直接把 `initial-credentials.log` 的内容
  打在屏幕上，不用再去翻文件
- **公网访问提示写死了作者自己的域名**：改成通用说法（用 Cloudflare 隧道 / FRP
  把域名指向 `http://127.0.0.1:<端口>`）

### 改进
- `install.sh` 新增 `--only=php` 这类按组件重装，`msweb deps php` 同样可用
- 局域网镜像先探测再使用，不在同一网段时不再每个文件白等 6 秒超时

### 调整
- **Linux 版迁移到独立仓库** [miaofurry/msweb-linux](https://github.com/miaofurry/msweb-linux)：
  安装脚本、安装包（v1.0 / v1.0.1）、版本记录整体搬过去，主仓库只保留 Lite / 标准 / 桌面三版。
  主仓 Releases 里的 Linux 资产已移除，下载走 Linux 仓的 Releases；`install.sh` 的包下载地址
  也已指向 Linux 仓。国内镜像 `https://dawn.jmjmc.icu` 不受影响。

## [1.0] — 2026-12-04

新增 **Linux 版**，一条命令就能把面板和整套组件装到服务器上；四个版本同版本号（自 1.0.1 起
Linux 版迁至独立仓库 [miaofurry/msweb-linux](https://github.com/miaofurry/msweb-linux)，主仓库保留三版）。

### 新增
- **Linux 版（x86_64，Debian 12 / Ubuntu 22.04+）**：`linux/install.sh` 负责装 Node 运行时、
  解开面板、按系统包方式装 nginx / MySQL / Redis / PHP、探测空闲端口、写配置，
  最后注册成 systemd 服务（开机自启）。重复执行等于升级，`data/` 不会被覆盖
- **一键部署**：`curl -fsSL https://raw.githubusercontent.com/miaofurry/msweb-linux/main/install.sh | sudo bash`，
  国内可用镜像 `https://dawn.jmjmc.icu/install.sh`
- **`msweb` 命令**：`start` / `stop` / `restart` / `status` / `logs` / `follow` / `deps` / `service`
- 面板的组件目录在 Linux 下改为「系统包托管」（`systemManaged`）：安装/卸载按钮只给提示，
  真正安装走 `sudo msweb deps`，避免面板和 apt 抢同一份 nginx / MariaDB

### 改进
- 启动横幅不再写死 Windows
- 生成的 `my.ini` / `php.ini` 统一收紧到 0644 —— MySQL 8 会直接忽略「所有人可写」的配置文件，
  部分 NAS 的 umask 正好会踩这个坑
- 进程托管补上 Linux 分支：`ss -ltnp` 查监听、负 pid 杀进程组、`mariadbd` / `mariadb-admin` 兼容、
  MariaDB 用 `mariadb-install-db` 初始化数据目录

## [1.0.7] — 2026-12-04

给三个版本统一加上「插件」能力，并把网页面板整体换成液态玻璃（liquid glass）风格。

### 新增
- **插件引擎**：插件跑在后端 Node + 网页面板，三版共用；插件页可启停、配置、从 zip 安装、卸载。
  Lite 不预装插件但仍可安装，标准版 / 桌面版内置插件
- **动态背景插件**：上传视频 / GIF / 图片，或导入 Wallpaper Engine 壁纸项目
  （支持 `project.json` 的 video/web 类型，以及 `scene.pkg` 里的视频抽离；纯 `.tex` 场景
  壁纸回退显示预览图）。支持背景暗度、模糊、透明度、播放速度、填充方式
- **音乐播放器插件**：上传本地音乐，右下角玻璃小播放器，播放列表、循环、音量记忆、
  切页不断播；音频走带 Range 的流式接口，可拖动进度
- **液态玻璃主题**：卡片 / 侧栏 / 顶栏 / 弹窗 / 播放器全部半透明 + 毛玻璃模糊 + 顶部高光，
  保留橙白猫爪配色，并带浏览器降级与动效减弱

### 修复
- 桌面版点 ✕ 会弹「是否退出」对话框，容易让人以为关不掉；现在 ✕ 直接收进托盘不再弹窗
- 桌面版托盘图标平时不显示（要等关窗后才有）；现在启动即创建托盘图标，首次收起有气泡提示

## [1.0.6] — 2026-12-04

桌面版整个换掉：从「WebView2 套一层网页」改成 .NET 10 + WPF 的原生客户端，
不再需要 WebView2 运行时，也不再是网页的壳子。Lite / 标准版 / 桌面版仍是同一个
仓库、同一个版本号一起发。

### 变更
- **桌面版改为原生 WPF 客户端**（`net10.0-windows`，self-contained，免装 .NET 运行时）：
  仪表盘、站点、组件、内网穿透、日志、设置六个页面都是原生控件，橙白猫爪配色和网页版一致
- **桌面版不再有 `Setup.exe` 与 WebView2 dll**：解压到纯英文路径双击 `MSwebDesktop.exe` 即用，
  附「创建桌面快捷方式.bat」；关窗默认最小化到托盘，托盘菜单可退出并停掉全部服务
- 桌面版仍是「客户端 + 本机后端」：业务逻辑只有 Node 那一套 REST API，
  客户端带 `MSWEB_LOCAL_TRUST=1` 起后端，所以本机打开免登录，命令终端仍要密码
- 组件下载源、隧道地址与 1.0.5 一致（局域网镜像 `http://192.168.1.59:13141`，公网 `dawn.jmjmc.icu`）

### 修复
- 站点页表头遮住标题的问题（表头卡片没放到自己的行里）
- 下拉框、复选框在深色主题下仍是系统白底，改成同色系模板
- 组件状态里的 `binary missing: C:\...` 这类英文原文改成「这台的组件还没装，去「组件」页安装」

## [1.0.5] — 2026-12-03

修一个会让人以为「组件全坏了」的启动问题：安装路径里有中文（比如用户名是中文，
解压到 `C:\Users\张三\Downloads\...`）时，nginx / mysqld / redis-server / frpc 全都启动失败。

### 修复
- **组件不能放在中文路径下**：这些都是 ANSI 程序，打不开非 ASCII 路径，报
  `No mapping for the Unicode character exists in the target multi-byte code page`。
  现在检测到安装路径含非 ASCII 字符时，组件与数据自动改放到 `C:\MSwebData`
  （可用 `MSWEB_RUNTIME_ROOT` 指定别处），首次启动把旧的 `data/` 账号、站点、证书迁过去，
  已下载的 `components/` 整个搬过去，不用重新下 200 MB
- **MySQL 从未初始化过数据目录**：`mysqld` 直接报 `Failed to find valid data directory`
  然后进入崩溃重启循环。现在启动前会先 `--initialize-insecure`，并清掉上次失败留下的
  `auto.cnf` 之类的残渣
- **端口被占用只说 `exited (code 1)`**：现在启动前先探测端口，直接告诉你
  `port 80 already in use: nginx.exe (pid 7268)`
- **frpc 无限崩溃重启**：服务器连不上或没配隧道时，不再 crash loop，只报告一次
  「无法连接 FRP 服务器」/「未配置隧道」，等你去改配置
- **完整性校验把自动生成的配置也算进去**：`nginx.conf` / `php.ini` 每次启动都会被重写，
  以前会把正常启动判成「组件被篡改」并拒绝启动，现在只校验二进制

### 新增
- 仪表盘在路径被迁移时显示一条提示，写明运行时目录位置
- `/api/system/overview` 增加 `paths.runtimeRoot` / `paths.relocated` / `paths.note`
- 自测增加到 121 项

## [1.0.4] — 2026-12-03

双击 exe 免密进入，命令行启动仍然要密码。

### 新增
- `MSweb.exe` 启动时会给子进程设置 `MSWEB_LOCAL_TRUST=1`：来自本机（127.0.0.1）的请求
  直接用管理员会话，不再弹登录页；`/api/auth/me` 返回 `localTrust: true`
- 用 `start.bat` / `node app\main.mjs` 从命令行启动**不带**这个变量，照旧打印初始账号密码并强制改密
- 局域网其它机器访问仍然需要密码（免密只对 loopback 生效）

### 修复
- 标准版双击 exe 打开面板时看不到初始账号密码（无控制台窗口）导致无法登录的问题

## [1.0.3] — 2026-12-03

组件镜像换域名：`dawn.mscraft.top` → `dawn.jmjmc.icu`。

### 变更
- `app/components.mjs` 的 `MSWEB_MIRROR` 默认值改为 `https://dawn.jmjmc.icu`，
  局域网 `http://192.168.1.59:13141` 仍然优先
- 旧域名随隧道 ingress 变更已失效（根目录返回 530），只有边缘缓存里的老文件还能下
- Lite / 标准版 / 桌面版一起重打，版本号统一 1.0.3
- 自测新增断言：组件地址里不允许再出现旧域名

## [1.0.2] — 2026-12-03

三版合一：Lite / 标准版 / 桌面版同仓库、同版本号，发布时三个包一起出。

### 变更
- 仓库合并为 `miaofurry/MSweb`，删除历史版本与旧 tag，只保留一个 Release
- 包名统一为 `MSweb-Lite-*` / `MSweb-*` / `MSweb-Desktop-*`，产品名统一为 MSweb
- `build/package.mjs` 新增 `--edition=standard`，标准版 = 代码 + 6 个组件 + 便携 Node
- 桌面版默认安装目录改为 `C:\MSweb`，窗口标题、开始菜单、快捷方式统一为「MSweb 桌面版」
- 面板「关于」中的仓库地址、用户代理统一指向 MSweb

## [1.0.1-desktop] — 2026-12-03

新增「纯桌面版」：WebView2 原生窗口，本机免登录，组件全部内置。

### 新增
- `--desktop` 启动模式：固定绑定 `127.0.0.1`，用本机管理员会话跳过登录与改密，
  `/api/auth/me` 返回 `desktop: true`，前端隐藏退出登录和改密入口
- `MSwebDesktop.exe`（C# WinForms + WebView2）：单实例、托盘菜单（打开 / 重启 / 目录 / 退出）、
  关窗最小化到托盘、退出时结束 Node 子进程
- `Setup.exe`：图形安装器，默认装到 `C:\MSweb-Lite`，可改路径，创建桌面与开始菜单快捷方式，
  支持 `Setup.exe /S /D=<目录>` 静默安装
- 桌面版发布包：内置 6 个组件 + 便携版 Node 22，`build/package_desktop.ps1` 一键打包
- 文档 `docs/DESKTOP.md`

## [1.0.1-lite] — 2026-12-03

组件下载全部改为自建镜像，安装包依旧零第三方二进制。

### 变更
- 6 个组件的下载地址全部指向自建镜像 `https://dawn.jmjmc.icu`（NAS + Cloudflare Tunnel 发布），
  同一局域网内优先走 `http://192.168.1.59:13141`，公网地址作为兜底
- 每个组件新增 **SHA-256 校验**：下载后先核对哈希，不一致立即删除缓存并换下一个地址
- MySQL 在镜像上拆成 3 个 90 MB 分片（避开 CDN 单次响应体积上限），装的时候自动拼接再校验整体哈希

### 修复
- 镜像地址不可用时不再留下半截缓存文件

## [1.0.0-lite] — 2026-12-03

Lite 版：压缩包里**不带任何第三方二进制**，组件改由面板在线下载安装。

### 新增
- 组件在线安装：`app/components.mjs` 组件目录（nginx / mysql / redis / php / frpc / cloudflared），
  多下载源自动回退、下载进度与速度、取消、磁盘空间预检、解压到临时目录通过校验后再替换，
  失败不留半装状态；装完重建 `data/integrity.json` 基线
- `/api/components` 系列接口：列表、单装、取消、卸载、一键安装推荐组件
- 设置页新增「组件下载」标签：状态、版本、下载大小、占用、进度条、重装 / 卸载
- 仪表盘缺组件横幅 + 一键安装入口，下载中显示实时进度
- 原生 `MSweb.exe` 托盘启动器（`build/launcher.cs`，csc 编译，无需 ps2exe）：
  自动找 Node（`runtime\node.exe` → PATH → Program Files），找不到时提示下载便携版
  Node v22（npmmirror 优先、nodejs.org 兜底），托盘菜单含打开面板 / 停止 / 组件目录 / 日志 / 退出
- `build/package.mjs` 默认零组件打包，产物 `MSweb-Lite-1.0.0-win64.zip`；`--with-components` 可退回整包

### 修复
- 站点「复制」不复制文件：Windows 上 `fs.cpSync(src, 已存在目录)` 会抛
  `EIO: Access is denied`，而旧代码先用 `ensureSiteDir()` 建好目标目录，导致复制永远失败、
  只剩空站点。现在先删目标再复制，失败回退到逐文件递归复制
- 控制台 `ver` / `vol` / `chcp` 被白名单拒绝：它们是 cmd 内建命令，没有独立 exe，
  `execFile('ver')` 必然 ENOENT。白名单认识内建命令并用 `cmd /c` 执行
- 品牌/版本统一为 MSweb-Lite 1.0.0（`lite-2026.12`），打包与脚本标题同步

### 自检
- `tests/smoke_test.mjs` 增加到 **114 项**，新增组件目录与接口断言；全绿

---

## [1.0.0] — 2026-02-14

首个公开版本。目标：做一个**真的能跑**的绿色面板，而不是又一个 UI 演示。

### 修复
- `start.bat` / `stop.bat` 改为 **CRLF + 纯 ASCII**，并去掉会被 cmd.exe 误解析的括号块
  （此前在 Windows 上双击会报「'----' 不是内部或外部命令」）
- 打包脚本强制把 `.bat` `.cmd` `.vbs` `.ps1` 规范成 CRLF 并去掉 BOM
- `nginx.conf` 只在真的放了 Nginx 时才生成，不再凭空创建空组件目录
- 站点 `duplicate` 改为真正复制站点（含文件、证书、新端口），不再只是返回建议
- zip 打包修正顶层目录前缀（此前生成 `MSweb-Pro-1.0.0-win64app/...` 这类错误路径）
- multipart 上传修复写入竞态（小文件字段偶发 `ENOENT`）
- IPv6 地址在证书 SAN 中按 `iPAddress` 编码（此前误写成 `DNS:::1`）

### 新增

**运行时**
- 零 npm 依赖的后端（`node:http` + 内置模块），解压即用
- 自研路由器：方法 + 路径模式（`:param`）、中间件、统一 `{ok,data}` / `{ok,code,params}` 契约
- 流式 multipart 上传（2 GiB 上限，边读边落盘，不占内存）
- Server-Sent Events 实时日志
- 进程守护：启动顺序、崩溃退避（120 s / 5 次）、孤儿清理、pid 文件

**账号与安全**
- 首次运行生成固定账号 `MSweb` + 随机 8 位密码，**只打印一次**
- 首次登录强制同时修改用户名与密码（未改前所有业务 API 返回 428）
- scrypt 口令哈希（N=16384, r=8, p=1）+ `timingSafeEqual`
- AES-256-GCM 加密存放 MySQL root / Redis / FRP token / AI key
- 会话 Cookie `HttpOnly` + `SameSite=Strict`，全站 CSRF token 校验
- 登录失败 5 次锁定 15 分钟，通用请求限速
- 组件 SHA-256 完整性基线，被替换的二进制直接拒绝启动
- 全量审计日志（`data/audit.jsonl`），日志自动脱敏

**站点**
- 图形化建站：端口、域名、根目录、首页、PHP、SPA 回退、HTTP Basic 认证
- 自动生成 Nginx 配置，`nginx -t` 通过才 reload，失败回滚
- 纯 JS 本地 CA：为站点签发受信任证书（含 `localhost` / `127.0.0.1` / `::1` / 自定义域名）
- 一键把 CA 装进「当前用户」证书库（无需管理员）
- 上传自有证书时校验私钥与证书是否配对
- 站点健康检查、hosts 写入、防火墙放行、整站复制、整站备份

**文件管理**
- 浏览 / 上传 / 下载 / 新建 / 重命名 / 复制 / 移动 / 删除
- 在线编辑（Ctrl+S），文本白名单 + 4 MiB 上限，二进制拒绝
- 删除进回收站，可还原、可清空
- zip 打包 / 解包（纯 JS，支持 zip-slip 防护）
- 全文搜索、路径围栏（path jail）覆盖所有入口

**数据库**
- MySQL：库/表/结构、SQL 控制台（危险语句拦截）、用户与授权、进程、变量、导出/导入/备份/恢复
- Redis：SCAN 键浏览、类型化编辑、TTL、慢日志、命令控制台（动词白名单）
- 不需要 phpMyAdmin

**内网穿透**
- SakuraFrp / MeFrp / 自定义 FRPS：token 拉取隧道、可视化开关、配置校验、连通性预检、导入导出
- Cloudflare Tunnel：快速隧道（临时域名）与命名隧道（token），实时显示公网地址

**AI 建站助手**
- OpenAI Chat Completions 兼容（DeepSeek / OpenAI / Moonshot / Ollama）
- 12 个提示词模板
- 10 个工具，全部限制在站点目录内
- 写操作前展示 diff 供批准，权限可临时放开（60 分钟自动收回）
- 每轮对话自动快照，支持整轮回滚
- 工具调用写审计日志

**运维**
- 服务看板（CPU / 内存 / 磁盘 / 端口 / 运行时长），10 秒自动刷新
- 日志中心：按通道筛选、导出、审计日志
- 定时备份：5 字段 cron、保留份数与天数、整站恢复与内容查看
- 访问统计：请求量、流量、独立 IP、状态码、Top URL/IP、按小时/按天
- 命令控制台：白名单程序 + `msweb <组件> <动作>` 预设，不提供任意 shell
- 配置导出/导入、两种重置（保留站点 / 恢复出厂）、GitHub 更新检查
- 中英双语、深/浅色主题、`Ctrl+K` 命令面板、完全离线可用

**工程**
- 106 项端到端自检（`node tests/smoke_test.mjs`），约 6 秒跑完
- 纯 JS 生成图标（`build/make_icon.mjs`，PNG 编码器 + ICO 封装）
- 组件下载脚本（`build/fetch_components.mjs`，支持 `--only` / `--force` / `--list`）
- 打包脚本（`build/package.mjs`）：暂存目录、重建完整性基线、zip、SHA-256
- 托盘启动器（`build/tray.ps1`）与可选 exe 编译（`build/build_exe.ps1`）
- `start.bat`（看日志）、`MSweb.vbs`（静默）、`stop.bat`（停止）

### 已知限制
- 只提供 Windows 组件包；面板本身跨平台
- 面板不带 TLS，跨机访问需自备反代
- 托盘 exe 未签名，部分杀毒软件可能提示
- 所有账号均为管理员，不面向多租户

---

## 版本规划

### [1.1.0] — 计划中
- 站点级 PHP 版本切换（同一面板跑 7.4 / 8.1 / 8.3）
- 定时任务管理（面板里直接编辑 crontab）
- 备份增量上传到 S3 / WebDAV
- 站点访问日志的 IP 归属地（可选，离线库）

### [1.2.0] — 计划中
- 多用户与只读角色
- 面板自身的 HTTPS（自动用本地 CA 签发）
- AI 支持流式输出与多模态（截图 → 页面）

---

## 说明

- `1.0.0` 之前没有对外发布过版本。
- 破坏性变更一律在大版本号里说明迁移方式。
- 每个 Release 都附带 `*.zip.sha256`，请校验后使用。
