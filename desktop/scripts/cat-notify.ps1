<#
.SYNOPSIS
  向运行中的「深夜车站黑猫站长」桌面伴侣发送统一长任务通知（摇铃 / 撒星 / 喂鱼干），或包裹任意耗时命令并在完成后自动提醒。
.EXAMPLE
  # 直接发任务完成摇铃提醒
  .\cat-notify.ps1 -Title "构建完成"

  # 包裹任意长命令，跑完自动让黑猫摇铃
  .\cat-notify.ps1 -Title "模型训练结束" -Wrap { python train.py }

  # 发审批/警告提醒或扔一条小鱼干
  .\cat-notify.ps1 -Kind approval -Title "需要确认"
  .\cat-notify.ps1 -Kind fish
#>
param(
  [ValidateSet('done', 'approval', 'celebrate', 'fish', 'react')]
  [string]$Kind = 'done',
  [string]$Title = '后台任务完成',
  [string]$Source = 'cat-notify-cli',
  [scriptblock]$Wrap = $null
)

$ErrorActionPreference = 'Stop'

$exitCode = 0
if ($null -ne $Wrap) {
  & $Wrap
  if ($LASTEXITCODE -ne $null) { $exitCode = $LASTEXITCODE }
  if ($exitCode -ne 0 -and $Kind -eq 'done') {
    $Kind = 'approval'
    $Title = "$Title (退出码 $exitCode)"
  }
}

$bridgePath = Join-Path $env:USERPROFILE '.gemini\station-cafe-desktop\bridge.json'
if (-not (Test-Path $bridgePath)) {
  Write-Warning '未检测到正在运行的深夜车站黑猫桌面端（bridge.json 不存在）。'
  exit $exitCode
}

$b = Get-Content -Raw -Encoding UTF8 $bridgePath | ConvertFrom-Json
$payload = switch ($Kind) {
  'fish'      { @{ type = 'spawn_fish'; source = $Source } }
  'celebrate' { @{ type = 'celebrate'; kind = 'external'; badge = 'fish_star'; source = $Source } }
  'react'     { @{ type = 'react'; mood = 'happy'; source = $Source } }
  'approval'  { @{ type = 'notify'; kind = 'approval'; badge = 'alert'; title = $Title; source = $Source } }
  default     { @{ type = 'notify'; kind = 'done'; badge = 'envelope'; title = $Title; source = $Source } }
}

$json = $payload | ConvertTo-Json -Compress
try {
  $res = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($b.port)/api/event" `
    -Headers @{ Authorization = "Bearer $($b.token)" } `
    -ContentType 'application/json; charset=utf-8' `
    -Body ([System.Text.Encoding]::UTF8.GetBytes($json)) `
    -TimeoutSec 3
  Write-Host "已通知黑猫站长 ($Kind): $($res.accepted)"
} catch {
  Write-Warning "通知黑猫失败: $($_.Exception.Message)"
}

exit $exitCode
