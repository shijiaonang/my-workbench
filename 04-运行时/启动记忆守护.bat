@echo off
REM ============================================================
REM  DSH 自动记忆守护 · 常驻启动器
REM
REM  为什么用 bat 而不是直接 Start-Process：
REM    直接用 Start-Process 起的 node 是子进程，父进程（PowerShell）退出后
REM    会被连带杀掉。用一个 bat 做「壳」，node 变成 bat 的子进程，
REM    而 bat 自身独立存活，node 就能一直跑。
REM
REM  守护自身也做了容错：单次扫描失败不影响下一轮。
REM ============================================================

setlocal
set NODE=D:\Software\Node\node.exe
set SCRIPT=D:\WorkSpaces\my-workbench\04-运行时\自动记忆守护.mjs
set LOG=D:\WorkSpaces\my-workbench\07-网页外壳\data\记忆守护.log
cd /d D:\WorkSpaces\my-workbench

:loop
echo [%date% %time%] 启动守护 >> "%LOG%"
"%NODE%" "%SCRIPT%" --watch >> "%LOG%" 2>&1
echo [%date% %time%] 守护退出（code=%errorlevel%），10 秒后重启 >> "%LOG%"
timeout /t 10 /nobreak >nul
goto loop
