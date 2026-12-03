<#
.SYNOPSIS
    MSweb-Lite tray launcher.

.DESCRIPTION
    Starts the panel as a hidden child process, waits until it answers, opens
    the browser, then lives in the notification area with a right-click menu.

    This file is used two ways:
      * directly:   powershell -ExecutionPolicy Bypass -File build\tray.ps1
      * compiled:   build\build_exe.ps1 turns it into MSweb.exe (ps2exe)

    No admin rights, no installer, no registry writes.
#>
[CmdletBinding()]
param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)),
    [switch]$NoBrowser
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Keep the tray alive without a console window.
try {
    Add-Type -Name ConsoleUtils -Namespace Win32 -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
'@
    $hwnd = [Win32.ConsoleUtils]::GetConsoleWindow()
    if ($hwnd -ne [IntPtr]::Zero) { [void][Win32.ConsoleUtils]::ShowWindow($hwnd, 0) }
} catch { }

$script:Root = (Resolve-Path $Root).Path
$script:Child = $null
$script:Url = $null

function Get-Setting {
    param([string]$Path)
    try {
        $json = Get-Content -Raw -Path (Join-Path $script:Root 'data\config.json') -ErrorAction Stop | ConvertFrom-Json
        $node = $json
        foreach ($part in $Path.Split('.')) { $node = $node.$part }
        return $node
    } catch { return $null }
}

function Get-NodePath {
    $bundled = Join-Path $script:Root 'runtime\node.exe'
    if (Test-Path $bundled) { return $bundled }
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

function Get-PanelUrl {
    $port = Get-Setting 'panel.runtimePort'
    if (-not $port) { $port = Get-Setting 'panel.port' }
    if (-not $port) { $port = 8080 }
    return "http://127.0.0.1:$port/"
}

function Test-Panel([string]$Url) {
    try {
        $req = [System.Net.HttpWebRequest]::Create($Url + 'api/health')
        $req.Timeout = 1200
        $req.Method = 'GET'
        $resp = $req.GetResponse()
        $resp.Close()
        return $true
    } catch { return $false }
}

function Start-Panel {
    if ($script:Child -and -not $script:Child.HasExited) { return }
    $node = Get-NodePath
    if (-not $node) {
        [System.Windows.Forms.MessageBox]::Show(
            "Node.js not found.`n`nInstall Node.js 18+ or drop a portable node.exe into the runtime folder.",
            'MSweb-Lite', 'OK', 'Error') | Out-Null
        return
    }
    $main = Join-Path $script:Root 'app\main.mjs'
    $logDir = Join-Path $script:Root 'data\logs'
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $out = Join-Path $logDir 'tray-console.log'

    $script:Child = Start-Process -FilePath $node `
        -ArgumentList @("`"$main`"", '--no-tray', '--no-browser') `
        -WorkingDirectory $script:Root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput $out -RedirectStandardError (Join-Path $logDir 'tray-console.err.log')

    $script:Url = Get-PanelUrl
    for ($i = 0; $i -lt 60; $i++) {
        Start-Sleep -Milliseconds 500
        if (Test-Panel $script:Url) { break }
        if ($script:Child.HasExited) { break }
    }
    if (-not $NoBrowser -and (Test-Panel $script:Url)) { Start-Process $script:Url }
    Update-TrayText
}

function Stop-Panel {
    if ($script:Child -and -not $script:Child.HasExited) {
        try { $script:Child.Kill() } catch { }
        Start-Sleep -Milliseconds 400
    }
    # Also clean up a panel started by start.bat, using its pid file.
    $pidFile = Join-Path $script:Root 'data\run\panel.pid'
    if (Test-Path $pidFile) {
        $panelPid = 0
        [int]::TryParse((Get-Content -Raw $pidFile).Trim(), [ref]$panelPid) | Out-Null
        if ($panelPid -gt 0) {
            try { Stop-Process -Id $panelPid -Force -ErrorAction Stop } catch { }
        }
        Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
    }
}

function Update-TrayText {
    if (-not $script:Tray) { return }
    if ($script:Child -and -not $script:Child.HasExited) {
        $script:Tray.Text = "MSweb-Lite - running"
    } else {
        $script:Tray.Text = "MSweb-Lite - stopped"
    }
}

# ---------------------------------------------------------------- tray icon
$iconPath = Join-Path $script:Root 'build\msweb.ico'
if (Test-Path $iconPath) { $icon = New-Object System.Drawing.Icon($iconPath) }
else { $icon = [System.Drawing.SystemIcons]::Application }

$script:Tray = New-Object System.Windows.Forms.NotifyIcon
$script:Tray.Icon = $icon
$script:Tray.Text = 'MSweb-Lite'
$script:Tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$null = $menu.Items.Add('Open panel', $null, { if (-not (Test-Panel (Get-PanelUrl))) { Start-Panel }; Start-Process (Get-PanelUrl) })
$null = $menu.Items.Add('Start', $null, { Start-Panel })
$null = $menu.Items.Add('Stop', $null, { Stop-Panel })
$null = $menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$null = $menu.Items.Add('Open data folder', $null, { Start-Process explorer.exe (Join-Path $script:Root 'data') })
$null = $menu.Items.Add('Open logs', $null, { Start-Process explorer.exe (Join-Path $script:Root 'data\logs') })
$null = $menu.Items.Add('Open components', $null, { Start-Process explorer.exe (Join-Path $script:Root 'components') })
$null = $menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$null = $menu.Items.Add('Quit MSweb', $null, {
    Stop-Panel
    $script:Tray.Visible = $false
    [System.Windows.Forms.Application]::Exit()
})
$script:Tray.ContextMenuStrip = $menu
$script:Tray.Add_DoubleClick({ Start-Process (Get-PanelUrl) })

Start-Panel
Update-TrayText

[System.Windows.Forms.Application]::Run()
# Reached after Quit — make sure nothing is left behind.
Stop-Panel
$script:Tray.Dispose()

