@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

cd /d "%~dp0"

echo.
echo   My Workbench - starting...
echo.

REM 自动查找外壳目录（目录名是中文，不写死）
set "SHELLDIR="
for /d %%D in ("%~dp0*") do (
  if exist "%%D\node_modules\electron\dist\electron.exe" set "SHELLDIR=%%D"
)

if "!SHELLDIR!"=="" (
  echo   [错误] 找不到 Electron。
  echo   请先进入外壳目录执行: npm install
  echo.
  pause
  exit /b 1
)

REM 用 node 跑 electron 的 cli.js，避开 .bin 垫片和 PATH 问题
node "!SHELLDIR!\node_modules\electron\cli.js" "!SHELLDIR!"
set CODE=%ERRORLEVEL%

if not "%CODE%"=="0" (
  echo.
  echo   [退出码 %CODE%] 启动失败，日志在 外壳\data\shell.log
  pause
)
