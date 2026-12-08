@echo off
chcp 65001 >nul
setlocal

title DSH 切换到 D 盘家目录

echo ============================================
echo   DSH 家目录切换：C 盘 到 D 盘
echo ============================================
echo.

echo [1/4] 检查当前配置...
reg query "HKCU\Environment" /v DSH_HOME >nul 2>&1
if %errorlevel% neq 0 (
    echo   [错误] 环境变量 DSH_HOME 未设置，请先运行迁移
    pause
    exit /b 1
)
for /f "tokens=2*" %%a in ('reg query "HKCU\Environment" /v DSH_HOME ^| findstr DSH_HOME') do set "CUR=%%b"
echo   DSH_HOME = %CUR%
if not exist "D:\DSH-Home" (
    echo   [错误] D:\DSH-Home 不存在
    pause
    exit /b 1
)
echo   D:\DSH-Home 存在 OK
echo.

echo [2/4] 关闭正在运行的 DSH...
tasklist /fi "imagename eq DeepSeek Harness.exe" 2>nul | find /i "DeepSeek" >nul
if %errorlevel% equ 0 (
    taskkill /f /im "DeepSeek Harness.exe" >nul 2>&1
    echo   已关闭
    timeout /t 3 /nobreak >nul
) else (
    echo   本来就没在运行
)
echo.

echo [3/4] 启动 DSH（将使用 D:\DSH-Home）...
start "" "D:\Software\DSH\DeepSeek Harness.exe"
echo   已启动，等待 20 秒...
timeout /t 20 /nobreak >nul
echo.

echo [4/4] 验证...
tasklist /fi "imagename eq DeepSeek Harness.exe" 2>nul | find /i "DeepSeek" >nul
if %errorlevel% equ 0 (
    echo   [OK] DSH 进程已运行
) else (
    echo   [警告] 没检测到进程，可能启动失败
)

echo.
echo ============================================
echo   完成。请检查：
echo     1. 左侧工作区是否是 default-workspace
echo     2. 历史会话是否都在
echo     3. 是否需要重新登录（应该不需要）
echo.
echo   如果有问题，回滚命令：
echo     setx DSH_HOME "" 
echo     （然后重启 DSH）
echo ============================================
echo.
pause
