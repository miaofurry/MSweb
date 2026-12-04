# Assemble MSweb Desktop: .NET 10 native client (WPF, no WebView2) + full payload.
# Usage:  pwsh -File build\package_desktop.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$ver = (Select-String -Path 'app\version.mjs' -Pattern "VERSION = '([^']+)'").Matches[0].Groups[1].Value
$name = "MSweb-Desktop-$ver-win64"
$dist = Join-Path $root 'build\dist'
$stage = Join-Path $dist $name

Write-Host "1/4 publishing native client ($ver)…"
$pub = Join-Path $root 'build\desktop_pub'
if (Test-Path $pub) { Remove-Item $pub -Recurse -Force }
& dotnet publish 'desktop\MSweb.Desktop\MSweb.Desktop.csproj' -c Release -r win-x64 --self-contained true `
    -p:PublishReadyToRun=false -p:Version=$ver -v q --nologo -o $pub
if ($LASTEXITCODE -ne 0) { throw "dotnet publish failed ($LASTEXITCODE)" }

Write-Host "2/4 staging $name…"
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Force $stage | Out-Null

function Copy-Dir($from, $to) {
  New-Item -ItemType Directory -Force $to | Out-Null
  & robocopy $from $to /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy failed for $from" }
}

Copy-Dir $pub $stage
foreach ($dir in 'app', 'web', 'components', 'runtime', 'docs', 'plugins') {
  if (Test-Path (Join-Path $root $dir)) { Copy-Dir (Join-Path $root $dir) (Join-Path $stage $dir) }
}
foreach ($file in 'README.md', 'LICENSE', 'CHANGELOG.md', 'package.json') {
  Copy-Item (Join-Path $root $file) $stage -Force
}

$bat = @'
@echo off
setlocal
set "EXE=%~dp0MSwebDesktop.exe"
set "DIR=%~dp0"
powershell -NoProfile -Command "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\MSweb 桌面版.lnk'); $s.TargetPath=$env:EXE; $s.WorkingDirectory=$env:DIR; $s.IconLocation=$env:EXE; $s.Save()"
echo 已创建桌面快捷方式：MSweb 桌面版
pause
'@
Set-Content -Path (Join-Path $stage '创建桌面快捷方式.bat') -Value $bat -Encoding ascii

$readme = @'
MSweb 桌面版（原生客户端）
==========================

界面是用 .NET 10 / WPF 原生写的，没有 WebView2 套壳，也不用另装 .NET 运行时。
后端仍是和网页版同一套（Nginx / MySQL / Redis / PHP / frp / cloudflared、站点、
备份），所以两个版本的行为完全一致。

怎么用
------
1. 把整个文件夹放到一个纯英文路径下，推荐 C:\MSweb
   （不要放在「下载」这类带中文用户名的路径里，nginx 和 MySQL 认不了中文路径）
2. 双击 MSwebDesktop.exe
3. 想放桌面图标就双击「创建桌面快捷方式.bat」

本机打开不需要账号密码（桌面版用本机信任免登录）；要站点真的跑起来仍然需要
组件，本包已经内置全部 6 个组件和便携 Node，首次启动不用联网下载任何东西。

数据在哪
--------
英文路径：安装目录下的 data\（站点、证书、备份、日志都在里面）
中文路径：自动改用 C:\MSwebData\data\，界面仪表盘上会有提示卡片
整个文件夹 + data 拷走就是完整迁移。

关窗口
------
点 × 默认是最小化到托盘，服务继续跑；托盘右键可以退出。
退出时会顺带把 nginx / MySQL / Redis / PHP / frpc 停掉。

不需要的时候
------------
先退出程序，再删掉这个文件夹即可。不写注册表、不装系统服务、不装驱动。
'@
Set-Content -Path (Join-Path $stage '使用说明.txt') -Value $readme -Encoding UTF8

Write-Host "3/4 zipping…"
$zip = Join-Path $dist "$name.zip"
if (Test-Path $zip) { Remove-Item $zip -Force }
& 'C:\Program Files\7-Zip\7z.exe' a -tzip -mx=1 -mmt=8 $zip $stage | Out-Null
if ($LASTEXITCODE -ne 0) { throw "7z failed ($LASTEXITCODE)" }

Write-Host "4/4 hashing…"
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()
"$hash  $name.zip" | Set-Content -Path "$zip.sha256" -Encoding ASCII

"release : build\dist\$name.zip"
"size    : {0:N1} MB" -f ((Get-Item $zip).Length / 1MB)
"sha256  : $hash"