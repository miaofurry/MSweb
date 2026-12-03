# 桌面版 / Desktop build

一句话：双击 `Setup.exe` 装到 C 盘，打开就是一个窗口，**不用登录**，组件全都已经装好。

## 和网页版的区别

| | 桌面版 | 网页版（Lite） |
|---|---|---|
| 启动方式 | `MSwebDesktop.exe`（WebView2 窗口 + 托盘） | 浏览器打开 `http://127.0.0.1:8080` |
| 登录 | **本机免登录**，直接进面板 | 首次登录 + 强制改账密 |
| 监听地址 | 固定 `127.0.0.1`，只给本机用 | 可开放局域网 |
| 组件 | 安装包里自带 6 个组件 + Node 22 | 面板里按需下载 |
| 安装位置 | `Setup.exe` 默认 `C:\MSweb-Lite`，可改 | 解压即用 |

界面是同一套前端资源，只是桌面版把浏览器外层换成了原生窗口（WebView2），
侧边栏、配色、组件管理页和网页版完全一致。

## 目录结构

```
C:\MSweb-Lite\
├─ MSwebDesktop.exe          桌面主程序（窗口 + 托盘）
├─ WebView2Loader.dll        WebView2 加载器
├─ Microsoft.Web.WebView2.*  托管封装
├─ app\  web\                面板本体（和网页版同一份代码）
├─ components\               nginx / mysql / redis / php / frp / cloudflared
├─ runtime\node.exe          便携版 Node 22
└─ data\                     站点、数据库、日志、配置（首次启动生成）
```

## 安装 / 卸载

安装：解压发布包 → 双击 `Setup.exe` → 选路径（默认 `C:\MSweb-Lite`）→ 安装完成后自动启动，
并在桌面和开始菜单创建快捷方式。

静默安装：`Setup.exe /S /D=C:\MSweb-Lite`

卸载：退出程序（托盘 → 退出）后删除安装目录即可。不写注册表、不装系统服务，
快捷方式在桌面和 `%APPDATA%\Microsoft\Windows\Start Menu\Programs\MSweb-Lite`。

## 免登录是怎么做的

`--desktop` 启动时设置 `MSWEB_DESKTOP=1`：

- `app/httpd.mjs` 给每个请求挂一个固定的本机管理员会话，跳过登录与 CSRF 之外的鉴权
- `GET /api/auth/me` 返回 `desktop: true`，前端据此隐藏「退出登录」和改密码入口
- 服务只绑定 `127.0.0.1`，外网访问不到

## 已知限制

- 依赖系统的 **Microsoft Edge WebView2 运行时**（Win10/11 一般自带；没有时装机会提示）
- 桌面版不做多用户，也没有远程登录；需要多人和局域网访问请用网页版
