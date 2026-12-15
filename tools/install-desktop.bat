@echo off
setlocal
chcp 65001 >nul
set "ACTION=@DEFAULT_ACTION@"
set "TARGET=@DEFAULT_TARGET@"
if /I "%~1"=="install" (
  set "ACTION=install"
  set "TARGET=desktop"
) else if /I "%~1"=="remove" (
  set "ACTION=remove"
  set "TARGET=desktop"
) else if /I "%~1"=="web" (
  set "ACTION=install"
  set "TARGET=web"
) else if /I "%~1"=="remove-web" (
  set "ACTION=remove"
  set "TARGET=web"
) else if not "%~1"=="" (
  echo Invalid argument: %~1. Use install, remove, web, or remove-web. 1>&2
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install-desktop.ps1" -Action "%ACTION%" -Target "%TARGET%"
set "EXITCODE=%ERRORLEVEL%"
echo %CMDCMDLINE% | find /I "/c" >nul
if not errorlevel 1 (
  echo.
  pause
)
exit /b %EXITCODE%
