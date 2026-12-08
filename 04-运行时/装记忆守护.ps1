# 自动记忆守护 —— 安装 / 卸载脚本
#
# 作用：让「自动记忆守护.mjs」随开机启动，记忆才会真的自己长大。
#
# 用法（管理员 PowerShell）：
#   .\装记忆守护.ps1            安装（开机自启）
#   .\装记忆守护.ps1 -Uninstall 卸载
#   .\装记忆守护.ps1 -Status    看状态
#
param(
  [switch]$Uninstall,
  [switch]$Status
)

$ErrorActionPreference = 'Stop'

$TaskName = 'DSH-自动记忆守护'
$NodeExe  = 'D:\Software\Node\node.exe'
$Script   = 'D:\WorkSpaces\my-workbench\04-运行时\自动记忆守护.mjs'
$WorkDir  = 'D:\WorkSpaces\my-workbench'
$LogFile  = 'D:\WorkSpaces\my-workbench\07-网页外壳\data\记忆守护.log'

function Show-Status {
  Write-Host ''
  Write-Host '  自动记忆守护 · 状态' -ForegroundColor Cyan
  Write-Host '  ' + ('─' * 50)

  $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  if ($task) {
    $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    Write-Host "  计划任务: ✓ 已安装" -ForegroundColor Green
    Write-Host "    状态: $($task.State)"
    if ($info) {
      Write-Host "    上次运行: $($info.LastRunTime)"
      Write-Host "    上次结果: $($info.LastTaskResult)"
    }
  } else {
    Write-Host "  计划任务: ✗ 未安装" -ForegroundColor Yellow
  }

  $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match '自动记忆守护' }
  if ($procs) {
    Write-Host "  运行中的守护进程: $($procs.Count) 个" -ForegroundColor Green
    foreach ($p in $procs) { Write-Host "    PID $($p.ProcessId)" }
  } else {
    Write-Host "  运行中的守护进程: 0 个" -ForegroundColor Yellow
  }

  if (Test-Path $LogFile) {
    $size = [math]::Round((Get-Item $LogFile).Length / 1024, 1)
    Write-Host "  日志: $LogFile ($size KB)"
    Write-Host '  最近 3 行:'
    Get-Content $LogFile -Tail 3 -Encoding UTF8 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" }
  }

  $stateFile = 'D:\WorkSpaces\my-workbench\05-归档\记忆守护状态.json'
  if (Test-Path $stateFile) {
    $st = Get-Content $stateFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $n = @($st.sessions.PSObject.Properties).Count
    Write-Host "  已跟踪会话: $n 个" -ForegroundColor Green
  }

  Write-Host '  ' + ('─' * 50)
  Write-Host ''
}

function Install-Guard {
  Write-Host ''
  Write-Host '  安装自动记忆守护' -ForegroundColor Cyan
  Write-Host '  ' + ('─' * 50)

  if (-not (Test-Path $NodeExe))  { throw "找不到 node: $NodeExe" }
  if (-not (Test-Path $Script))   { throw "找不到脚本: $Script" }

  # 先杀掉已有实例
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match '自动记忆守护' } |
    ForEach-Object {
      Write-Host "  停止旧进程 PID $($_.ProcessId)"
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
    }

  # 用计划任务（登录时启动，带最高权限，死了会自动重启）
  $action = New-ScheduledTaskAction -Execute $NodeExe `
    -Argument "`"$Script`" --watch" `
    -WorkingDirectory $WorkDir

  $trigger = New-ScheduledTaskTrigger -AtLogOn

  $settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

  $principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive -RunLevel Highest

  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

  Register-ScheduledTask -TaskName $TaskName `
    -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'DSH 自动记忆守护：每 60 秒扫描会话日志，自动把新对话写进场景记忆与画像参考' | Out-Null

  Write-Host "  ✓ 计划任务已注册：$TaskName" -ForegroundColor Green

  # 立刻启动一次
  Start-ScheduledTask -TaskName $TaskName
  Start-Sleep -Seconds 3

  Write-Host ''
  Show-Status
}

function Uninstall-Guard {
  Write-Host ''
  Write-Host '  卸载自动记忆守护' -ForegroundColor Yellow
  Write-Host '  ' + ('─' * 50)

  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "  ✓ 计划任务已移除"

  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -match '自动记忆守护' } |
    ForEach-Object {
      Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
      Write-Host "  ✓ 已停止进程 PID $($_.ProcessId)"
    }

  Write-Host ''
  Write-Host '  记忆文件没有被改动，只是不再自动更新了。' -ForegroundColor Gray
  Write-Host ''
}

if ($Uninstall) { Uninstall-Guard }
elseif ($Status) { Show-Status }
else { Install-Guard }
