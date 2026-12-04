# 桌面版 / Desktop build

一句话：解压到 `C:\MSweb`，双击 `MSwebDesktop.exe`，打开就是一个原生窗口，
**本机不用登录**，组件全都已经装好。

## 和网页版的区别

| | 桌面版 | 网页版（Lite） |
|---|---|---|
| 界面 | .NET 10 + WPF 原生控件（无 WebView2） | 浏览器打开 `http://127.0.0.1:8080` |
| 启动方式 | `MSwebDesktop.exe`（窗口 + 托盘） | `MSweb.exe` 起后端，自己开浏览器 |
| 登录 | **本机免登录**，直接进面板 | 首次登录 + 强制改账密 |
| 监听地址 | 固定 `127.0.0.1`，只给本机用 | 可开放局域网 |
| 组件 | 安装包里自带 6 个组件 + Node 22 | 面板里按需下载 |

两个版本共用同一份 Node 后端与同一套 REST API，客户端只负责画界面。
所以修 bug、加功能只需要改一处，桌面版不会和网页版跑偏。

## 目录结构

```
C:\MSweb\
├─ MSwebDesktop.exe          .NET 10 原生客户端（WPF，self-contained）
├─ *.dll / *.json            .NET 运行时（自带，不用另装 .NET）
├─ app\  web\                面板本体（和网页版同一份代码）
├─ components\               nginx / mysql / redis / php / frp / cloudflared
├─ runtime\node.exe          便携版 Node 22
├─ data\                     站点、数据库、日志、配置（首次启动生成）
└─ 创建桌面快捷方式.bat       可选，建个桌面图标
```

## 安装 / 卸载

安装：解压发布包到**纯英文路径**（推荐 `C:\MSweb`）→ 双击 `MSwebDesktop.exe`。
想放桌面图标就双击 `创建桌面快捷方式.bat`。

路径里有中文（比如解压到 `C:\Users\张三\Downloads`）也能启动，但 nginx / mysqld /
redis / frpc 是 ANSI 程序，打不开中文路径，这时组件与数据会自动改放到 `C:\MSwebData`，
仪表盘上会显示一张提示卡片。

卸载：退出程序（托盘 → 退出）后删除安装目录即可。不写注册表、不装系统服务。

## 免登录是怎么做的

客户端启动后端时带两个环境变量：`MSWEB_DESKTOP=1` + `MSWEB_LOCAL_TRUST=1`，
HTTP 客户端再附一个 `x-csrf-token: local-trust` 头：

- 后端给这类请求挂上固定的本机管理员身份，跳过登录与改密流程
- 只有从 `127.0.0.1` 发起、且带这个头的请求算「本机信任」，外部浏览器拿不到
- 服务只绑定 `127.0.0.1`，外网访问不到

注意：**只有面板免登录**。站点、命令终端、数据库这些仍然走原有鉴权，
终端类的操作还是需要密码。

## 构建

```powershell
pwsh -File build\package_desktop.ps1
```

脚本会 `dotnet publish` 一次（`win-x64`、self-contained、single-exe 关闭），
再拼上 `app/ web/ components/ runtime/` 打成 `build\dist\MSweb-Desktop-<ver>-win64.zip`。
需要 .NET SDK 10（`dotnet --list-sdks` 里应有 `10.0.x`）和 7-Zip。

## 已知限制

- 只支持 Windows 10 1809 及以上 / Windows 11（WPF + .NET 10 的要求）
- 桌面版不做多用户，也没有远程登录；需要多人和局域网访问请用网页版
- 客户端只覆盖常用操作（启停、站点、组件安装、日志），隧道和高级配置仍引导去网页面板