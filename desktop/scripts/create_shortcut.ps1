<#
.SYNOPSIS
  为「深夜车站黑猫站长 · 桌面伴侣」创建桌面快捷方式或 Windows 开机自启项。
.PARAMETER Desktop
  在当前用户桌面创建快捷方式。
.PARAMETER Startup
  加入 Windows 当前用户开机自启目录（Start Menu\Programs\Startup）。
.PARAMETER RemoveStartup
  移除开机自启项。
#>
param(
  [switch]$Desktop,
  [switch]$Startup,
  [switch]$RemoveStartup
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$StandaloneExe = Join-Path $Root 'dist\StationCafeCat\StationCafeCat.exe'
$IconPath = Join-Path $Root 'assets\icon.ico'

if (-not (Test-Path $StandaloneExe)) {
  & powershell -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\build_exe.ps1')
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

$wsh = New-Object -ComObject WScript.Shell
$startupDir = [Environment]::GetFolderPath('Startup')
$startupLnk = Join-Path $startupDir '深夜车站黑猫站长.lnk'

if ($RemoveStartup) {
  if (Test-Path $startupLnk) { Remove-Item $startupLnk -Force }
  Write-Host '已移除开机自启快捷方式。'
  exit 0
}

if (-not $Desktop -and -not $Startup) {
  $Desktop = $true
}

$workDir = Split-Path -Parent $StandaloneExe

if ($Desktop) {
  $deskDir = [Environment]::GetFolderPath('Desktop')
  $lnkPath = Join-Path $deskDir '深夜车站黑猫站长.lnk'
  $lnk = $wsh.CreateShortcut($lnkPath)
  $lnk.TargetPath = $StandaloneExe
  $lnk.WorkingDirectory = $workDir
  if (Test-Path $IconPath) { $lnk.IconLocation = "$IconPath,0" }
  $lnk.Description = '深夜车站黑猫站长 · 独立桌面伴侣'
  $lnk.Save()
  Write-Host "已创建桌面快捷方式 -> $lnkPath"
}

if ($Startup) {
  $lnk = $wsh.CreateShortcut($startupLnk)
  $lnk.TargetPath = $StandaloneExe
  $lnk.WorkingDirectory = $workDir
  if (Test-Path $IconPath) { $lnk.IconLocation = "$IconPath,0" }
  $lnk.Description = '深夜车站黑猫站长 · 独立桌面伴侣（开机自启）'
  $lnk.Save()
  Write-Host "已添加开机自启 -> $startupLnk"
}
