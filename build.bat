@echo off
title TikTok OBS Overlay — Build Installer
echo.
echo  ========================================
echo   TikTok OBS Overlay — Build Installer
echo  ========================================
echo.

where cargo >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Rust/Cargo not found. Install from https://rustup.rs
    pause
    exit /b 1
)

where node >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Node.js not found. Install from https://nodejs.org
    pause
    exit /b 1
)

echo [1/5] Checking Tauri CLI...
call npx tauri --version >nul 2>&1
if %errorlevel% neq 0 (
    echo        Installing @tauri-apps/cli...
    call npm install -g @tauri-apps/cli@2
)

echo [2/5] Installing bridge dependencies...
cd /d "%~dp0tiktok-bridge"
call npm install --silent 2>nul
cd /d "%~dp0"

echo [3/5] Packaging bridge archive...
tar -czf src-tauri\bridge-pkg.tar.gz tiktok-bridge

echo [4/5] Copying Node.js sidecar...
if not exist "src-tauri\binaries" mkdir "src-tauri\binaries"
where node >nul 2>&1 && for /f "tokens=*" %%i in ('where node') do copy /Y "%%i" "src-tauri\binaries\node-x86_64-pc-windows-msvc.exe" >nul

echo [5/5] Building release installer (this takes a few minutes)...
echo.
call npx tauri build

if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Build failed. Check the output above.
    pause
    exit /b 1
)

echo.
echo  ========================================
echo   BUILD COMPLETE
echo  ========================================
echo.
echo  Installer:  src-tauri\target\release\bundle\nsis\
echo  Standalone: src-tauri\target\release\app.exe
echo.
explorer "src-tauri\target\release\bundle\nsis"
pause
