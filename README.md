# MSweb-Lite

**绿色便携的 Windows 建站面板，程序本体全部在线下载** · *Portable Windows web panel — components downloaded on demand*

Nginx · MySQL · Redis · PHP · frpc · cloudflared —— 压缩包只有面板本身（约 1 MB），
打开面板点一下，就从各家官方地址下载并自动解压到位。不写注册表、不装系统服务、
不用 Docker，整个文件夹就是你的服务器。MIT 许可。

> 双击 `MSweb.exe`：托盘启动，浏览器自动打开面板（缺 Node 会提示自动下载便携版）。
> 双击 `start.bat`：带控制台启动，实时看日志。
> 首次运行只显示一次账号和随机 8 位密码，登录后强制改账密。

---

## 和 Pro / XAMPP 的区别

| | MSweb-Lite | MSweb-Pro / XAMPP |
|---|---|---|
| 压缩包体积 | **约 1 MB**（不含任何第三方二进制） | 200 MB+ |
| 组件 | **面板内一键下载**，装完即用 | 预先塞进包里 |
| 下载源 | 自建镜像 `dawn.mscraft.top`（同一局域网优先走 `192.168.1.59:13141`） | 随包分发 |
| 安装 | 解压即用，零注册表、零系统服务 | 安装器 / 系统服务 |
| 运行依赖 | 有 `MSweb.exe` 时可自动获取便携 Node，也可用系统 Node ≥18 | 需自行装 Node |
| 界面 | 现代深色/浅色面板，中英双语，离线可用 | 老式控制台 |

## 桌面版（免登录 · 内置组件）

- 发布包 `MSweb-Desktop-<版本>-win64.zip`，双击 `Setup.exe` 默认装到 `C:\MSweb-Lite`
- 原生窗口（WebView2）+ 托盘图标，界面和网页版是同一套前端，本机访问**不需要账号密码**
- 包内自带 Nginx / MySQL / Redis / PHP / frpc / cloudflared 与便携版 Node 22，首次启动不联网
- 只监听 `127.0.0.1`；关闭窗口最小化到托盘，退出后删目录即卸载

详见 [docs/DESKTOP.md](docs/DESKTOP.md)。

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

- 全部组件来自**自建镜像** `https://dawn.mscraft.top`（Cloudflare Tunnel 发布）。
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

## 目录结构

```
MSweb-Lite/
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
node build/package.mjs           # build/dist/MSweb-Lite-1.0.1-win64.zip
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
