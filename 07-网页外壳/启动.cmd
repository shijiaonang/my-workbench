@echo off
chcp 65001 >nul
setlocal

set "ROOT=%~dp0"
cd /d "%ROOT%"

REM ---- 找 node：本地 node\ 子目录 > D:\Software\Node > DSH 自带运行时 > PATH ----
set "NODE="
if exist "%ROOT%node\node.exe" set "NODE=%ROOT%node\node.exe"
if not defined NODE if exist "D:\Software\Node\node.exe" set "NODE=D:\Software\Node\node.exe"
if not defined NODE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE if exist "D:\DSH-Home\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE=D:\DSH-Home\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE set "NODE=%%i"

if not defined NODE (
  echo [错误] 找不到 node.exe
  echo   试过:
  echo     %ROOT%node\node.exe
  echo     D:\Software\Node\node.exe
  echo     %%USERPROFILE%%\.dsh\dsh-runtimes\...\node.exe
  echo     D:\DSH-Home\dsh-runtimes\...\node.exe
  echo     以及 PATH
  echo.
  echo 把 node.exe 放进本目录的 node\ 子目录也行。
  pause
  exit /b 1
)

echo.
echo ========================================
echo   我的工作台 · 网页外壳
echo ========================================
echo   node: %NODE%
echo.

"%NODE%" "%ROOT%server.mjs" %*

echo.
echo 服务已停止。
pause
endlocal
