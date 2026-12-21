@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [MiniGIS] Node.js was not found.
  echo Install Node.js 20.19 or newer from https://nodejs.org/ and retry.
  echo pnpm 9 will be installed through Corepack/npx if dependencies are missing.
  if /i not "%MINIGIS_NO_PAUSE%"=="1" pause
  exit /b 1
)

node "%~dp0start-all.cjs" %*
set "MINIGIS_EXIT_CODE=%ERRORLEVEL%"

if not "%MINIGIS_EXIT_CODE%"=="0" (
  echo.
  echo [MiniGIS] Startup failed. Read the messages above.
) else (
  echo.
  echo [MiniGIS] Launcher exited.
)
if /i not "%MINIGIS_NO_PAUSE%"=="1" pause
exit /b %MINIGIS_EXIT_CODE%
