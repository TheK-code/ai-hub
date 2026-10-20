@echo off
chcp 65001 >nul 2>&1
title AI Hub

cd /d "%~dp0"

:: ── 设置 Electron 淘宝镜像加速下载 ──
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/

:: ── 检查 Node.js ──
where node >nul 2>&1
if %errorlevel% neq 0 (
    :: 尝试常见安装路径
    if exist "C:\Program Files\nodejs\node.exe" (
        set "PATH=C:\Program Files\nodejs;%PATH%"
    ) else (
        echo [错误] 未检测到 Node.js，请先安装 Node.js LTS
        echo 下载地址: https://nodejs.org/
        echo 或运行: winget install OpenJS.NodeJS.LTS
        echo.
        pause
        exit /b 1
    )
)

echo   Node.js: & node --version

:: ── 检查并安装依赖 ──
if not exist "node_modules" (
    echo.
    echo ============================================
    echo   首次运行，正在安装 Electron 依赖...
    echo   (使用淘宝镜像加速，请稍候...)
    echo ============================================
    echo.
    call npm install --registry=https://registry.npmmirror.com
    if %errorlevel% neq 0 (
        echo.
        echo [错误] 依赖安装失败，尝试使用默认源...
        call npm install
        if %errorlevel% neq 0 (
            echo [错误] 安装失败，请检查网络连接
            pause
            exit /b 1
        )
    )
    echo.
    echo   安装完成!
    echo.
)

:: ── 启动应用 ──
echo   AI Hub 正在启动...
call npx electron .
