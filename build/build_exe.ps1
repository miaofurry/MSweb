<#
.SYNOPSIS
    Compile build\launcher.cs into MSweb.exe — a native tray launcher.

.DESCRIPTION
    Strategy, in order:

      1. csc.exe from .NET Framework 4.x (always present on Windows)
         → real native MSweb.exe, no console flash, no PowerShell at runtime,
           no extra modules to install.
      2. ps2exe (if someone already has it) — legacy fallback that wraps
         build\tray.ps1.
      3. IExpress — last resort, briefly flashes a console window.

    The launcher itself: finds/downloads a portable Node runtime, starts the
    panel hidden, opens the browser, lives in the tray (start/stop/folders/quit).

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File build\build_exe.ps1 -Force
#>
[CmdletBinding()]
param(
    [string]$Root = (Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)),
    [string]$IconPath,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$Root = (Resolve-Path $Root).Path
$source = Join-Path $Root 'build\launcher.cs'
$out = Join-Path $Root 'MSweb.exe'
if (-not $IconPath) { $IconPath = Join-Path $Root 'build\msweb.ico' }

Write-Host ''
Write-Host '  MSweb-Lite - build MSweb.exe' -ForegroundColor Yellow
Write-Host "  root: $Root"
Write-Host ''

if (-not (Test-Path $source)) { throw "launcher.cs not found at $source" }
if ((Test-Path $out) -and -not $Force) {
    Write-Host "  $out already exists (use -Force to rebuild)." -ForegroundColor DarkGray
    exit 0
}

# ------------------------------------------------------------- 1. native csc
$cscCandidates = @(
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
    (Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)
$csc = $cscCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if ($csc) {
    Write-Host "  compiling with $csc ..." -ForegroundColor DarkGray
    $cscArgs = @(
        '/nologo',
        '/target:winexe',
        '/platform:anycpu',
        '/optimize+',
        ('/out:' + $out),
        '/reference:System.dll',
        '/reference:System.Core.dll',
        '/reference:System.Drawing.dll',
        '/reference:System.Windows.Forms.dll',
        '/reference:System.Web.Extensions.dll',
        '/reference:System.IO.Compression.dll',
        '/reference:System.IO.Compression.FileSystem.dll'
    )
    if (Test-Path $IconPath) { $cscArgs += '/win32icon:' + $IconPath }
    $cscArgs += $source

    & $csc @cscArgs
    if ($LASTEXITCODE -eq 0 -and (Test-Path $out)) {
        $size = [math]::Round((Get-Item $out).Length / 1KB, 1)
        Write-Host "  OK -> $out ($size KB, native launcher)" -ForegroundColor Green
        exit 0
    }
    Write-Host '  csc failed, falling back ...' -ForegroundColor DarkYellow
}

# ---------------------------------------------------------------- 2. ps2exe
$tray = Join-Path $Root 'build\tray.ps1'
$ps2exe = Get-Module -ListAvailable -Name ps2exe | Select-Object -First 1
if (-not $ps2exe) {
    Write-Host '  ps2exe is not installed; skipping it (csc is the primary path).' -ForegroundColor DarkGray
}

if ($ps2exe -and (Test-Path $tray)) {
    Import-Module ps2exe -Force
    Write-Host '  compiling with ps2exe ...' -ForegroundColor DarkGray
    $params = @{
        InputFile    = $tray
        OutputFile   = $out
        NoConsole    = $true
        Title        = 'MSweb-Lite'
        Description  = 'Portable Windows web stack manager (components on demand)'
        Product      = 'MSweb-Lite'
        Company      = 'MSweb'
        Version      = '1.0.1.0'
        Copyright    = 'MIT licensed'
        RequireAdmin = $false
    }
    if (Test-Path $IconPath) { $params.IconFile = $IconPath }
    Invoke-PS2EXE @params
    if (Test-Path $out) {
        Write-Host "  OK -> $out (ps2exe)" -ForegroundColor Green
        exit 0
    }
}

# ------------------------------------------------------------- 3. IExpress
Write-Host '  falling back to IExpress ...' -ForegroundColor DarkGray
$work = Join-Path $Root 'build\.iexpress'
New-Item -ItemType Directory -Force -Path $work | Out-Null
$launcher = Join-Path $work 'launch.cmd'
$inner = Join-Path $work 'tray.cmd'
Set-Content -Path $inner -Encoding ASCII -Value @"
@echo off
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0build\tray.ps1"
"@
Set-Content -Path $launcher -Encoding ASCII -Value @"
@echo off
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0build\tray.ps1"
"@

$sed = Join-Path $work 'msweb.sed'
$lines = @(
    '[Version]',
    'Class=IEXPRESS',
    'SEDVersion=3',
    '[Options]',
    'PackagePurpose=InstallApp',
    'ShowInstallProgramWindow=0',
    'HideExtractAnimation=1',
    'UseLongFileName=1',
    'InsideCompressed=0',
    'CAB_FixedSize=0',
    'CAB_ResvCodeSigning=0',
    'RebootMode=N',
    'InstallPrompt=',
    'DisplayLicense=',
    'FinishMessage=',
    "TargetName=$out",
    "FriendlyName=MSweb-Lite",
    'AppLaunched=launch.cmd',
    'PostInstallCmd=<None>',
    'AdminQuietInstCmd=',
    'UserQuietInstCmd=',
    'SourceFiles=SourceFiles',
    '[Strings]',
    "FILE0=`"launch.cmd`"",
    '[SourceFiles]',
    "SourceFiles0=$work\",
    '[SourceFiles0]',
    '%FILE0%='
)
Set-Content -Path $sed -Encoding ASCII -Value $lines

$iexpress = Join-Path $env:SystemRoot 'System32\iexpress.exe'
if (-not (Test-Path $iexpress)) {
    Write-Host '  IExpress not available either.' -ForegroundColor Red
    Write-Host '  Ship MSweb.vbs instead: double-clicking it starts the panel silently.' -ForegroundColor Yellow
    exit 1
}
Start-Process -FilePath $iexpress -ArgumentList "/N /Q $sed" -Wait -NoNewWindow
if (Test-Path $out) {
    Write-Host "  OK -> $out (IExpress wrapper)" -ForegroundColor Green
    exit 0
}
Write-Host '  build failed.' -ForegroundColor Red
exit 1

