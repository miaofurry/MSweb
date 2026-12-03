@echo off
setlocal
title MSweb-Lite

rem ---------------------------------------------------------------------------
rem  MSweb-Lite launcher
rem  Runs the panel in this console so you can watch every log line live.
rem  Close the window or press Ctrl+C to stop everything.
rem
rem  NOTE: this file must keep CRLF line endings and stay pure ASCII.
rem  build\package.mjs re-normalises it when packaging.
rem ---------------------------------------------------------------------------

cd /d "%~dp0"

set "NODE="
if exist "%~dp0runtime\node.exe" set "NODE=%~dp0runtime\node.exe"
if defined NODE goto have_node

where node >nul 2>nul
if errorlevel 1 goto no_node
set "NODE=node"

:have_node
if not exist "data" mkdir "data"

echo.
echo   MSweb-Lite - starting ...
echo.

"%NODE%" "app\main.mjs" --console %*

echo.
echo   MSweb exited.
pause
exit /b 0

:no_node
echo.
echo   [x] Node.js was not found.
echo.
echo   Do one of these:
echo     1. Install Node.js 18 or newer from https://nodejs.org
echo     2. Put a portable node.exe into the runtime folder
echo.
pause
exit /b 1
