param(
  [switch]$SkipExeBuild,
  [int]$KeepVersions = 2
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pkg = Get-Content (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$ver = $pkg.version

if (-not $SkipExeBuild) {
  & powershell -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\build_exe.ps1')
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$distApp = Join-Path $root 'dist\StationCafeCat'
if (-not (Test-Path (Join-Path $distApp 'StationCafeCat.exe'))) {
  throw "StationCafeCat.exe not found in $distApp"
}

$releaseRoot = Join-Path $root 'release'
$stageDir = Join-Path $releaseRoot "StationCafeCat-Portable-v$ver"
$zipPath = Join-Path $releaseRoot "StationCafeCat-Portable-v$ver-win64.zip"

if (Test-Path $stageDir) { Remove-Item -Recurse -Force $stageDir }
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
New-Item -ItemType Directory -Force -Path $stageDir | Out-Null

Copy-Item -Recurse -Force $distApp (Join-Path $stageDir 'StationCafeCat')

$installBat = @'
@echo off
chcp 65001 >nul
setlocal
set "APP_EXE=%~dp0StationCafeCat\StationCafeCat.exe"
set "APP_DIR=%~dp0StationCafeCat"
if not exist "%APP_EXE%" (
  echo [错误] 未找到 StationCafeCat.exe，请先完整解压压缩包。
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws = New-Object -ComObject WScript.Shell; " ^
  "$desk = [Environment]::GetFolderPath('Desktop'); " ^
  "$sc1 = $ws.CreateShortcut((Join-Path $desk '深夜车站黑猫站长.lnk')); " ^
  "$sc1.TargetPath = '%APP_EXE%'; $sc1.WorkingDirectory = '%APP_DIR%'; $sc1.IconLocation = '%APP_EXE%,0'; $sc1.Save(); " ^
  "$start = [Environment]::GetFolderPath('Startup'); " ^
  "$sc2 = $ws.CreateShortcut((Join-Path $start 'StationCafeCat.lnk')); " ^
  "$sc2.TargetPath = '%APP_EXE%'; $sc2.WorkingDirectory = '%APP_DIR%'; $sc2.IconLocation = '%APP_EXE%,0'; $sc2.Save();"
echo.
echo [完成] 已在桌面创建「深夜车站黑猫站长」快捷方式，并已添加开机自启！
echo 正在启动黑猫站长...
start "" "%APP_EXE%"
timeout /t 2 >nul
'@
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $stageDir '安装快捷方式并开启开机自启.bat'), $installBat, $utf8NoBom)

$uninstallBat = @'
@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$desk = Join-Path ([Environment]::GetFolderPath('Desktop')) '深夜车站黑猫站长.lnk'; " ^
  "$start = Join-Path ([Environment]::GetFolderPath('Startup')) 'StationCafeCat.lnk'; " ^
  "if (Test-Path $desk) { Remove-Item -Force $desk }; " ^
  "if (Test-Path $start) { Remove-Item -Force $start }; " ^
  "Get-Process -Name 'StationCafeCat','win_bridge' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue"
echo.
echo [完成] 已关闭程序并移除桌面快捷方式与开机自启项（直接删除本文件夹即可彻底卸载）。
pause
'@
[System.IO.File]::WriteAllText((Join-Path $stageDir '卸载快捷方式与开机自启.bat'), $uninstallBat, $utf8NoBom)

$quickTxt = @"
深夜车站黑猫站长 · 独立便携版 v$ver
========================================
1. 直接双击 StationCafeCat\StationCafeCat.exe 即可运行（无需安装 Node.js 或其他依赖）。
   运行过一次后即自动登记路径，后续打开 Antigravity 时可随其自动拉起（托盘内可随时开关）。
2. 如需创建桌面快捷方式并开机自启，双击「安装快捷方式并开启开机自启.bat」。
3. 如需取消自启或彻底卸载，双击「卸载快捷方式与开机自启.bat」后删除整个文件夹即可。
4. 常用交互：
   - 左键拎后颈拖到屏幕任意高度松手：固定在隐形木板层（全功能支持，脚下随行齐平暗木踏板）
   - 左键拎后颈拖到屏幕最左/最右边缘松手：贴边探头微占屏
   - 右键猫身：展开 6 槽暗金微轮盘（小鱼干随鼠标左键投喂 / 萤火虫 / 叼当前剪贴板文本或截图 / 原地待命 / 站长报时倒计时 / 小夜灯打盹）+ 底部三段静止朝向条（中键点猫身也可一键翻转朝向）
   - 按住 Alt 键：光标靠近猫身平滑半透明并穿透鼠标，不遮挡底层按钮与文字
   - 拖入任意文件/文件夹到猫身：中心松手默认叼住，上下左右划出展开十字 4 钮微轮盘（动态槽：图片压缩、纯文本抄录、文件打包 .zip / 复制 / 剪切 / 安静复制路径）
   - 悬停在嘴边包裹 0.4 秒：显示文件名与大小；按住可直接向外拖出到任意文件夹/软件；单击可管理多文件口袋或将剪贴板内容写回
   - 任务与等待提醒：Antigravity 任务完成（金信封）、出现选项（橙色 ?）或需要确认/放行（绯红 !）时均会摇铜铃提醒，点击猫身直接拉回窗口，确认后自动恢复待机
   - 右键任务栏托盘图标：临时隐身、音量与软件级免打扰黑名单、随 Antigravity 自启开关、运行日志与诊断状态
"@
[System.IO.File]::WriteAllText((Join-Path $stageDir '使用说明.txt'), $quickTxt, $utf8NoBom)

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($stageDir, $zipPath, [System.IO.Compression.CompressionLevel]::Optimal, $true)
$sizeMb = [Math]::Round((Get-Item $zipPath).Length / 1MB, 1)
$hash = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLowerInvariant()
$zipFileName = [System.IO.Path]::GetFileName($zipPath)
$shaPath = "$zipPath.sha256"
[System.IO.File]::WriteAllText($shaPath, "$hash  $zipFileName`n", $utf8NoBom)
Write-Host "Built portable package -> $zipPath ($sizeMb MB, sha256=$hash)"

# Clean up uncompressed staging directory immediately to avoid duplicating ~250 MB per release
if (Test-Path $stageDir) {
  Remove-Item -Recurse -Force $stageDir
}

# Remove any legacy uncompressed staging folders and prune old .zip backups beyond $KeepVersions
if ($KeepVersions -lt 1) { $KeepVersions = 1 }
Get-ChildItem -LiteralPath $releaseRoot -Directory -Filter 'StationCafeCat-Portable-v*' -ErrorAction SilentlyContinue | ForEach-Object {
  Remove-Item -Recurse -Force $_.FullName
}
$allZips = @(
  Get-ChildItem -LiteralPath $releaseRoot -File -Filter 'StationCafeCat-Portable-v*-win64.zip' -ErrorAction SilentlyContinue |
    Sort-Object {
      if ($_.Name -match 'v(\d+)\.(\d+)\.(\d+)') {
        [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])"
      } else {
        [version]'0.0.0'
      }
    }, LastWriteTime -Descending
)
if ($allZips.Count -gt $KeepVersions) {
  foreach ($oldZip in ($allZips | Select-Object -Skip $KeepVersions)) {
    Remove-Item -Force $oldZip.FullName
    $oldSha = "$($oldZip.FullName).sha256"
    if (Test-Path $oldSha) { Remove-Item -Force $oldSha }
    Write-Host "Pruned old release archive -> $($oldZip.Name)"
  }
}
