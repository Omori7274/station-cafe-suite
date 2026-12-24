<#
.SYNOPSIS
  一键安装「深夜车站咖啡馆」主题 + 黑猫站长桌宠双插件到 Antigravity 全局插件目录。
.PARAMETER Full
  携带 -Full 时，连同黑猫插件的源码脚本（scripts/）与原画素材（assets/source_sheets/）一并安装，便于在新设备二次开发。
  默认仅安装精简运行版（约 850 KB）。
#>
param(
  [switch]$Full
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$TargetPlugins = Join-Path $env:USERPROFILE '.gemini\config\plugins'

New-Item -ItemType Directory -Force -Path $TargetPlugins | Out-Null

# 1. 安装主题插件 station-cafe
$ThemeSrc = Join-Path $RepoRoot 'plugins\station-cafe'
$ThemeDst = Join-Path $TargetPlugins 'station-cafe'
if (Test-Path $ThemeDst) { Remove-Item -Recurse -Force $ThemeDst }
Copy-Item -Path $ThemeSrc -Destination $ThemeDst -Recurse -Force
Write-Host "[1/2] 已安装主题插件 -> $ThemeDst"

# 2. 安装黑猫桌宠插件 station-cafe-cat
$CatSrc = Join-Path $RepoRoot 'plugins\station-cafe-cat'
$CatDst = Join-Path $TargetPlugins 'station-cafe-cat'
if (Test-Path $CatDst) { Remove-Item -Recurse -Force $CatDst }

if ($Full) {
  Copy-Item -Path $CatSrc -Destination $CatDst -Recurse -Force
  Write-Host "[2/2] 已安装黑猫桌宠插件（完整开发版） -> $CatDst"
} else {
  $runtimeFiles = @(
    'plugin.json',
    'README.md',
    'assets\logo.svg',
    'sidecars\cat_daemon\sidecar.json',
    'sidecars\cat_daemon\daemon.mjs',
    'sidecars\cat_daemon\cat_widget.js'
  )
  foreach ($rel in $runtimeFiles) {
    $srcFile = Join-Path $CatSrc $rel
    $dstFile = Join-Path $CatDst $rel
    $dstDir = Split-Path -Parent $dstFile
    New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
    Copy-Item -Path $srcFile -Destination $dstFile -Force
  }
  Write-Host "[2/2] 已安装黑猫桌宠插件（精简运行版） -> $CatDst"
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Warning '未检测到 Node.js，黑猫桌宠守护进程依赖 Node.js 运行，请先安装 Node.js (https://nodejs.org/)。'
}

Write-Host ''
Write-Host '安装完成！接下来请按以下 3 步启用：' -ForegroundColor Green
Write-Host '  1. 完全重启 Antigravity 客户端'
Write-Host '  2. 打开 Customizations / Plugins 页面，启用 station-cafe 与 station-cafe-cat'
Write-Host '  3. 在主题设置中切换为「深夜车站咖啡馆」（如需信号灯上下文联动，可同时安装 agy-beautify）'
