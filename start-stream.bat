@echo off
echo ========================================
echo   TikTok Live Stream Bridge
echo ========================================
echo.

:: Username: pass as argument or get prompted
set "USERNAME=%~1"
if "%USERNAME%"=="" (
  set /p "USERNAME=Enter TikTok username: "
)
if "%USERNAME%"=="" (
  echo No username provided. Exiting.
  pause
  exit /b 1
)

title %USERNAME% - TikTok Bridge

echo Killing old bridge if running...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8765 " ^| findstr "LISTENING"') do taskkill /PID %%a /F >nul 2>&1
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8766 " ^| findstr "LISTENING"') do taskkill /PID %%a /F >nul 2>&1
echo.
echo Starting bridge for @%USERNAME%...
echo Test panel: http://localhost:8766/test-panel.html
echo Press Ctrl+C to stop.
echo.
cd /d "%~dp0tiktok-bridge"
:loop
node bridge.js %USERNAME%
echo.
echo Bridge stopped. Restarting in 10 seconds...
echo Press Ctrl+C to exit.
timeout /t 10 /nobreak
goto loop
