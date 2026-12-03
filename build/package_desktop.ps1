# Assemble MSweb Desktop: installer + payload with every component and Node.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$ver = (Select-String -Path 'app\version.mjs' -Pattern "VERSION = '([^']+)'").Matches[0].Groups[1].Value
$name = "MSweb-Desktop-$ver-win64"
$dist = Join-Path $root 'build\dist'
$stage = Join-Path $dist $name
$payload = Join-Path $stage 'payload'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $payload | Out-Null

function Copy-Dir($from, $to) {
  New-Item -ItemType Directory -Force $to | Out-Null
  & robocopy $from $to /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $from" }
}

foreach ($dir in 'app', 'web', 'components', 'runtime', 'docs') {
  Copy-Dir (Join-Path $root $dir) (Join-Path $payload $dir)
}
foreach ($file in 'README.md', 'LICENSE', 'CHANGELOG.md', 'package.json') {
  Copy-Item (Join-Path $root $file) $payload -Force
}
foreach ($file in 'MSwebDesktop.exe', 'Microsoft.Web.WebView2.Core.dll', 'Microsoft.Web.WebView2.WinForms.dll', 'WebView2Loader.dll') {
  Copy-Item (Join-Path $root "build\desktop\$file") $payload -Force
}
Copy-Item (Join-Path $root 'build\desktop\Setup.exe') $stage -Force

$bat = @'
@echo off
cd /d "%~dp0payload"
start "" "MSwebDesktop.exe"
'@
$bat | Set-Content -Path (Join-Path $stage '启动桌面版.bat') -Encoding ascii -NoNewline

$readme = @'
MSweb-Lite 桌面版
=================

这是一个「双击就用、不用登录」的桌面客户端：界面和网页版完全一致，
但服务只监听 127.0.0.1，本机访问不需要账号密码。

安装
----
1. 双击 Setup.exe
2. 安装位置默认 C:\MSweb-Lite，可以改成别的盘
3. 装完自动创建桌面和开始菜单快捷方式，并直接启动

已内置
------
Nginx 1.28.0 / MySQL 8.0.28 / Redis 5.0.14.1 / PHP 8.3.14 /
frpc 0.61.0 / cloudflared 2026.11.2，以及便携版 Node 22，
首次启动不需要联网下载任何组件。

使用
----
- 关闭窗口 = 最小化到托盘，服务继续运行
- 托盘菜单可以重启服务、打开数据目录、退出
- 数据都在安装目录的 data\ 里，整个文件夹拷走就能迁移

卸载
----
退出程序后直接删除安装目录即可，不写注册表、不装系统服务。
'@
Set-Content -Path (Join-Path $stage '使用说明.txt') -Value $readme -Encoding UTF8

$zip = Join-Path $dist "$name.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
& 'C:\Program Files\7-Zip\7z.exe' a -tzip -mx=1 -mmt=8 $zip $stage | Out-Null
if ($LASTEXITCODE -ne 0) { throw "7z failed ($LASTEXITCODE)" }

$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
"$hash  $name.zip" | Set-Content -Path "$zip.sha256" -Encoding ASCII

$size = (Get-Item $zip).Length / 1MB
"release : build\dist\$name.zip"
"size    : {0:N1} MB" -f $size
"sha256  : $hash"
