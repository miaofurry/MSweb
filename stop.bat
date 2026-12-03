@echo off
setlocal
title MSweb-Lite - stop

rem ---------------------------------------------------------------------------
rem  Stop a background MSweb instance started by MSweb.vbs or MSweb.exe.
rem  Uses data\run\panel.pid, written by the panel itself.
rem  Keep this file CRLF + pure ASCII.
rem ---------------------------------------------------------------------------

cd /d "%~dp0"

set "PIDFILE=%~dp0data\run\panel.pid"
if not exist "%PIDFILE%" goto no_pid

set "PANELPID="
set /p PANELPID=<"%PIDFILE%"
if not defined PANELPID goto no_pid

echo   stopping panel pid %PANELPID% ...
taskkill /PID %PANELPID% /T /F >nul 2>nul
del /q "%PIDFILE%" >nul 2>nul
echo   MSweb stopped.
goto done

:no_pid
echo.
echo   No pid file found - MSweb does not look like it is running in the background.
echo   If you started it with start.bat, close that window or press Ctrl+C.

:done
echo.
timeout /t 3 >nul
exit /b 0
