# MSweb

**一个仓库，四种形态的建站面板** · *One repo, four editions*

Nginx · MySQL · Redis · PHP · frpc · cloudflared —— 不写注册表、不装系统服务、不用 Docker，
整个文件夹就是你的服务器；Linux 上一条命令装成 systemd 服务。MIT 许可。

| | **Lite** | **标准版** | **桌面版** | **Linux 版** |
|---|---|---|---|---|
| 压缩包 | `MSweb-Lite-<版本>-win64.zip`（约 1 MB） | `MSweb-<版本>-win64.zip`（约 235 MB） | `MSweb-Desktop-<版本>-win64.zip`（约 300 MB） | `MSweb-Linux-<版本>-x64.tar.gz`（约 0.3 MB） |
| 组件 | 面板内一键下载 | **全部内置**，开箱即用 | **全部内置** | 由 `install.sh` 从系统包安装 |
| 入口 | 双击 `MSweb.exe`，浏览器开面板 | 解压后 `MSweb.exe` / `start.bat` | 解压后双击 `MSwebDesktop.exe` | `curl -fsSL https://raw.githubusercontent.com/miaofurry/msweb-linux/main/install.sh \| sudo bash` |
| 登录 | 首次显示账号 + 随机密码，强制改密 | 同左 | **本机免登录**，直接进面板 | 同左（首启密码在 `data/logs/initial-credentials.log`） |
| 外壳 | 浏览器 | 浏览器 | .NET 10 / WPF 原生窗口 + 托盘（无 WebView2） | 浏览器 |
| 监听 | 可开局域网 | 可开局域网 | 固定 `127.0.0.1` | `0.0.0.0:11451`，systemd 托管 |

四个包共用同一份 `app/`、`web/` 代码和同一个版本号，发布时一起出、版本永远对齐。
Linux 的安装脚本单独放在 [miaofurry/msweb-linux](https://github.com/miaofurry/msweb-linux)。

## 放在哪个目录（重要）

面板代码放在哪都行，但**组件（nginx / MySQL / Redis / frpc）不能跑在含中文的路径下** ——
它们是 ANSI 程序，遇到 `C:\Users\张三\...` 会直接启动失败。

所以程序发现安装路径含非 ASCII 字符时，会自动把组件和数据放到 `C:\MSwebData`：

- 首次启动把旧 `data/`（账号、站点、证书、配置）迁过去，已下载的 `components/` 整个搬过去
- 想换成别的位置：设置环境变量 `MSWEB_RUNTIME_ROOT=D:\MSwebData` 再启动
- 仪表盘会显示一条提示，告诉你当前用的运行时目录

最省事的做法仍然是解压到纯英文路径，比如 `C:\MSweb` 或 `D:\tools\MSweb`。

## 启动方式与登录

| 怎么启动 | 本机打开面板 | 局域网其它机器 |
|---|---|---|
| 双击 `MSweb.exe` | **免密码**，直接进 | 仍要账号密码 |
| `start.bat` / `node app\main.mjs` | 要账号密码（首次在控制台打印） | 要账号密码 |
| 桌面版 `MSwebDesktop.exe` | **免密码**，只监听 127.0.0.1 | 不对外 |

免密只对 `127.0.0.1` 生效：`MSweb.exe` 会给子进程设置 `MSWEB_LOCAL_TRUST=1`，
来自本机的请求直接拿管理员会话；换成命令行启动就没有这个变量，照旧走登录和强制改密。

- 组件下载源、校验规则见下文「组件与下载源」
- 桌面版安装细节见 [docs/DESKTOP.md](docs/DESKTOP.md)
- 版本变化见 [CHANGELOG.md](CHANGELOG.md)

## 组件与下载源

面板「设置 → 组件下载」列出 6 个组件，逐个或一键安装：

| 组件 | 版本 | 来源 | 下载大小 |
|---|---|---|---|
| Nginx | 1.28.0 | 自建镜像 | ≈ 2 MB |
| MySQL | 8.0.28 | 自建镜像（3 个分片，装前自动合并） | ≈ 212 MB |
| Redis | 5.0.14.1 | 自建镜像 | ≈ 12 MB |
| PHP | 8.3.14 (NTS x64) | 自建镜像 | ≈ 31 MB |
| frpc | 0.61.0 | 自建镜像 | ≈ 12 MB |
| cloudflared | 2026.11.2 | 自建镜像 | ≈ 53 MB |

- 全部组件来自**自建镜像** `https://dawn.jmjmc.icu`（Cloudflare Tunnel 发布）。
  同一局域网内自动改走 `http://192.168.1.59:13141`，速度按内网算；公网地址在域名或隧道
  不可用时才作为兜底。
- 每个组件都带 **SHA-256 校验**，下完先核对哈希，不一致就删缓存、换下一个地址。
- 超过 CDN 单次响应上限的组件（MySQL）在镜像上拆成 3 个分片，装的时候自动拼接再校验。
- 下载 → 解压到临时目录 → 校验关键文件（如 `nginx.exe`、`bin/mysqld.exe`）→ 才替换到
  `components/<id>/`。**解压失败不会留下半装状态**。
- 下载进度实时显示（百分比、已下载 / 总量、速度），可随时取消。
- 组件缺失时面板照常启动，对应服务显示「未安装」，不会抛异常。
- 版本可用环境变量覆盖：`MSWEB_NGINX_VERSION`、`MSWEB_MYSQL_URL`、`MSWEB_PHP_VERSION` 等。

## 快速开始

1. 解压到一个**不含中文也可**的目录（含中文同样支持）。
2. 双击 `MSweb.exe`（推荐）或 `start.bat`。
3. 浏览器打开 `http://127.0.0.1:8080/`，用控制台/`data/logs/initial-credentials.log`
   里的一次性账密登录，并立刻改密。
4. 进入「设置 → 组件下载」，点「一键安装推荐组件」，等进度条走完。
5. 回仪表盘，逐个启动服务；建站、开隧道都在这之后。

> `MSweb.exe` 找不到 Node 时会询问是否下载便携版 Node v22（约 34 MB，解压到 `runtime\`）。
> 也可以自己装 Node 18+，或把 `node.exe` 放进 `runtime\`。

## Linux 一键部署

Debian 12 / Ubuntu 22.04+（x86_64），root 执行：

```bash
curl -fsSL https://raw.githubusercontent.com/miaofurry/msweb-linux/main/install.sh | sudo bash
# 国内镜像
curl -fsSL https://dawn.jmjmc.icu/install.sh | sudo bash
```

脚本会装 Node 运行时、解开面板、按系统包方式装 nginx / MySQL / Redis / PHP、探测空闲端口
（面板 11451，80→8081、3306→3307、6379→6380、9000→9001），最后注册 `msweb.service` 开机自启。

装完屏幕上会直接打出初始账号和密码（同时写进 `/opt/msweb/data/logs/initial-credentials.log`），
第一次登录时按提示改掉用户名和密码即可。

几点实现说明：

- 没有权限监听 80 / 443 时，nginx 会自动落在 8081 / 8443，面板里显示的就是实际端口。
- Ubuntu 24.04 / 26.04 上如果 MySQL 官方精简包跑不起来（缺 libaio），会自动换成发行版 MariaDB，
  并注入 AppArmor 白名单，不用手工改配置。
- 脚本会建一个 `/usr/local/sbin/msweb-deps` 白名单包装和对应的 sudoers 条目，
  这样面板里点「安装 / 重装组件」是真的能装，而不是让你回终端敲命令。
- PHP 版本按系统源里实际有的最高版本走（26.04 上是 `php8.5-cgi`），扩展缺失不会拖垮整条安装。

日常用 `sudo msweb status|restart|logs|deps`，日志在 `/opt/msweb/data/logs/`。
参数：`--port`、`--prefix`、`--no-deps`、`--deps-only`、`--service`/`--no-service`。
脚本仓库：[miaofurry/msweb-linux](https://github.com/miaofurry/msweb-linux)。

## 目录结构

```
MSweb/
├── MSweb.exe              托盘启动器（原生 exe，自动找/装 Node）
├── start.bat              控制台启动（看实时日志）
├── MSweb.vbs              静默启动（无托盘）
├── stop.bat               停止后台实例
├── app/                   后端（纯 ESM，零 npm 依赖）
│   ├── components.mjs     组件目录 + 下载 / 解压 / 校验
│   ├── modules/           auth sites files components mysql redis frp ai ...
│   ├── services/          nginx / mysql / redis / php / frp / stats ...
│   └── ai/                提示词、工具、agent 循环
├── web/                   前端（原生 ES 模块，无构建、无 CDN）
├── components/            空目录 —— 运行期由面板填充
├── data/                  运行时数据（配置、站点、日志、备份、证书）
├── docs/                  使用、FAQ、发布、安全、架构
├── build/                 组件预取、图标、打包、exe 编译（launcher.cs）
└── tests/smoke_test.mjs   114 项端到端自检
```

## 这版修了什么

- **站点复制不复制文件**：`fs.cpSync(src, 已存在的目录)` 在 Windows 上会抛
  `EIO: Access is denied`，而旧代码先用 `ensureSiteDir()` 建好了目标目录，于是复制永远失败、
  只留下空站点。现在先删目标再复制，失败时回退到逐文件递归复制。
- **控制台 `ver` / `vol` / `chcp` 被拒**：这三个是 cmd 内建命令，没有独立 exe，
  `execFile('ver')` 必然 ENOENT。白名单现在认识内建命令，用 `cmd /c` 执行。
- 新增组件在线安装（目录、下载器、进度、取消、校验、多源回退、磁盘空间预检）。
- 新增原生 `MSweb.exe` 托盘启动器（C# / .NET Framework，无需 ps2exe）。
- 品牌与文档全面改为 Lite；打包默认零组件。

## 开发

```bash
node app/main.mjs --console --no-services --no-browser --port 8080
node tests/smoke_test.mjs        # 114 checks, boots a throw-away instance
node build/package.mjs           # build/dist/MSweb-1.0.1-win64.zip
node build/fetch_components.mjs  # 可选：构建期预取组件（正常使用不需要）
powershell -File build/build_exe.ps1 -Force   # 重新编译 MSweb.exe
```

无 `npm install`，无前端构建步骤，改完刷新页面即可。

常用参数：`--console` `--no-tray` `--no-services` `--no-browser`
`--host <ip>` `--port <n>` `--lang zh|en` `--version` `--help`。

## 安全

- 口令 scrypt 加盐哈希；MySQL root / Redis 密码 / FRP token / AI key 用 AES-256-GCM 加密
- 会话 Cookie `HttpOnly` + `SameSite=Strict`，写操作校验 `X-CSRF-Token`
- 面板默认只绑定 `127.0.0.1`；登录限速 + 失败锁定
- 文件操作走 path jail；上传流式落盘
- 组件下载只走 https，解压有路径穿越防护；装完重建完整性基线
- 详见 [docs/SECURITY.md](docs/SECURITY.md)

## 文档

- [使用手册 docs/USAGE.md](docs/USAGE.md) · [FAQ](docs/FAQ.md) · [发布](docs/PUBLISH.md)
- [架构 docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [安全 docs/SECURITY.md](docs/SECURITY.md)
- [更新日志 CHANGELOG.md](CHANGELOG.md)

## 许可

[MIT](LICENSE)。第三方组件遵循各自许可证，详见 [components/README.md](components/README.md)。
