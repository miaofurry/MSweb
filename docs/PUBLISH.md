# 发布流程 / Publishing

一个仓库三个包，同一版本号，一起发。以下是实际在用的流程。

## 0. 版本

`app/version.mjs` 是唯一事实来源：

```js
export const APP_NAME = 'MSweb';
export const VERSION = '1.0.2';
export const BUILD = 'unified-2026.12';
export const GITHUB_URL = 'https://github.com/miaofurry/MSweb';
```

`package.json` 的 `version` 跟着改。三个安装包名都从 `VERSION` 生成。

## 1. 准备依赖（一次性）

- Node 18+（本机打调用）
- 7-Zip：`C:\Program Files\7-Zip\7z.exe`
- WebView2 托管控件：`build\desktop\Microsoft.Web.WebView2.*.dll` + `WebView2Loader.dll`

## 2. 取组件与运行时

```bat
node build\_stage_components.mjs
```

从局域网镜像（`192.168.1.59:13141`，公网 `dawn.mscraft.top` 兜底）装 6 个组件到
`components\`，约 757 MB。

便携 Node：

```bat
curl -L -o build\_node.zip https://npmmirror.com/mirrors/node/v22.23.2/node-v22.23.2-win-x64.zip
7z x -y -obuild\_node build\_node.zip node-v22.23.2-win-x64/node.exe
copy build\_node\node-v22.23.2-win-x64\node.exe runtime\node.exe
```

## 3. 编译 exe

```powershell
# 根目录原生启动器（Lite 用）
powershell -ExecutionPolicy Bypass -File build\build_exe.ps1 -Root "$PWD" -Force

# 桌面客户端 + 安装器
$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:winexe /platform:x64 /langversion:5 /out:build\desktop\MSwebDesktop.exe `
  /r:build\desktop\Microsoft.Web.WebView2.Core.dll /r:build\desktop\Microsoft.Web.WebView2.WinForms.dll `
  build\desktop_launcher.cs
& $csc /nologo /target:winexe /platform:x64 /langversion:5 /out:build\desktop\Setup.exe build\desktop_setup.cs
```

## 4. 打包

```bat
node tests\smoke_test.mjs
node build\package.mjs
node build\package.mjs --edition=standard --with-components --with-runtime
```

桌面版必须用 **pwsh 7**（不是 Windows PowerShell 5.1）：

```powershell
& '.\build\package_desktop.ps1'
```

产物：

```
build\dist\MSweb-Lite-1.0.2-win64.zip        约 1 MB
build\dist\MSweb-1.0.2-win64.zip             约 235 MB
build\dist\MSweb-Desktop-1.0.2-win64.zip     约 235 MB
（各带一个 .sha256）
```

## 5. 发版

```bat
git add -A
git commit -m "chore: release 1.0.2"
git tag v1.0.2
git push origin main
git push origin v1.0.2
```

在 `miaofurry/MSweb` 建 **一个** Release，附上三个 zip 和三个 `.sha256`：

```bat
gh release create v1.0.2 ^
  build\dist\MSweb-Lite-1.0.2-win64.zip build\dist\MSweb-Lite-1.0.2-win64.zip.sha256 ^
  build\dist\MSweb-1.0.2-win64.zip build\dist\MSweb-1.0.2-win64.zip.sha256 ^
  build\dist\MSweb-Desktop-1.0.2-win64.zip build\dist\MSweb-Desktop-1.0.2-win64.zip.sha256 ^
  --title "MSweb 1.0.2" --notes-file CHANGELOG.md
```

> 历史版本只保留最新的一个：发完新版本就把旧 Release 删掉，避免下载到过期包。

## 6. CI

`.github/workflows/release.yml` 只在 `workflow_dispatch` 手动触发，跑自测 + 打 Lite 包 +
上传 artifact。**不自动发 Release**：标准版和桌面版要 235 MB 的组件，CI 上从公网拉太慢，
统一在本机打好一起传。

## 7. 发布后检查

- [ ] 三个 zip 都能下载，大小对得上
- [ ] Lite：解压 → `MSweb.exe` → 浏览器出面板 → 组件页能装 nginx
- [ ] 标准版：解压 → `MSweb.exe` → 服务页 nginx 直接「运行中」
- [ ] 桌面版：`Setup.exe` → 装上 → 免登录进面板
- [ ] 面板「关于」里的版本号与 tag 一致

## 8. 第三方许可

标准版与桌面版随包分发第三方二进制，保留各自目录下的 `LICENSE`；MySQL 为 GPLv2，
作为独立进程分发。面板自身 MIT。
