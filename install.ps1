<#
.SYNOPSIS
  一键安装「深夜车站咖啡馆」主题 + 黑猫站长桌宠双插件 + Obsidian Prism 壁纸与视觉预设到 Antigravity 全局配置目录。
.PARAMETER Full
  携带 -Full 时，连同黑猫插件的源码脚本（scripts/）与原画素材（assets/source_sheets/）一并安装，便于在新设备二次开发。
  默认仅安装精简运行版（约 850 KB）。
.PARAMETER SkipPrism
  携带 -SkipPrism 时，跳过写入 Obsidian Prism 壁纸与视觉预设。
.PARAMETER WithDesktop
  携带 -WithDesktop 时，同时安装并登记独立 Windows 桌面黑猫伴侣（StationCafeCat.exe），写入 launcher.json 使其随 Antigravity 自动启动。
  可配合 -DesktopZipPath 指定本地已下载的便携版 .zip，或配合 -Repo "owner/repo" 自动从 GitHub Releases 拉取最新版。
.PARAMETER DesktopZipPath
  可选，指定本地已下载的 StationCafeCat-Portable-v*-win64.zip 路径（启用 -WithDesktop 时优先使用）。
.PARAMETER Repo
  可选，GitHub 仓库名（如 "yourname/station-cafe-suite"），配合 -WithDesktop 从 Releases 自动下载最新便携包。
.PARAMETER DesktopInstallDir
  可选，桌面伴侣解压目录（默认 %LOCALAPPDATA%\StationCafeCat）。
.PARAMETER TargetConfigDir
  可选，指定目标 .gemini\config 目录（默认 %USERPROFILE%\.gemini\config，主要用于本地沙盒验证）。
.PARAMETER WallpaperDir
  可选，指定 Obsidian Prism 壁纸存放目录（默认放到系统「图片」目录 Pictures\StationCafe，避开 Obsidian Prism 禁止读取 .gemini 目录的安全限制）。
#>
param(
  [switch]$Full,
  [switch]$SkipPrism,
  [switch]$WithDesktop,
  [string]$DesktopZipPath = '',
  [string]$Repo = '',
  [string]$DesktopInstallDir = '',
  [string]$TargetConfigDir = '',
  [string]$WallpaperDir = ''
)

$ErrorActionPreference = 'Stop'
$TestedPrismVersion = '1.1.1'
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$IsSandbox = -not [string]::IsNullOrWhiteSpace($TargetConfigDir)
if (-not $IsSandbox) {
  $TargetConfigDir = Join-Path $env:USERPROFILE '.gemini\config'
}
$TargetPlugins = Join-Path $TargetConfigDir 'plugins'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# 0. 运行前提示：避免客户端或 Prism 守护进程在运行时回写覆盖 config.json
if (-not $IsSandbox) {
  $agyProc = Get-Process -Name '*Antigravity*' -ErrorAction SilentlyContinue
  $prismPidFile = Join-Path $TargetPlugins 'obsidian-prism\.daemon.pid'
  if ($agyProc -or (Test-Path $prismPidFile)) {
    Write-Warning '检测到 Antigravity 或 Obsidian Prism 守护进程可能正在运行。为防止 Prism 内存配置回写覆盖刚合并的设置，建议先完全退出 Antigravity 客户端后再运行本脚本（若配置未生效，退出客户端后重跑一次即可）。'
  }
}

New-Item -ItemType Directory -Force -Path $TargetPlugins | Out-Null

# 1. 安装主题插件 station-cafe
$ThemeSrc = Join-Path $RepoRoot 'plugins\station-cafe'
$ThemeDst = Join-Path $TargetPlugins 'station-cafe'
if (Test-Path $ThemeDst) { Remove-Item -Recurse -Force $ThemeDst }
Copy-Item -Path $ThemeSrc -Destination $ThemeDst -Recurse -Force
Write-Host "[1/3] 已安装主题插件 -> $ThemeDst"

# 2. 安装黑猫桌宠插件 station-cafe-cat
$CatSrc = Join-Path $RepoRoot 'plugins\station-cafe-cat'
$CatDst = Join-Path $TargetPlugins 'station-cafe-cat'
if (Test-Path $CatDst) { Remove-Item -Recurse -Force $CatDst }

if ($Full) {
  Copy-Item -Path $CatSrc -Destination $CatDst -Recurse -Force
  Write-Host "[2/3] 已安装黑猫桌宠插件（完整开发版） -> $CatDst"
} else {
  $runtimeFiles = @(
    'plugin.json',
    'README.md',
    'assets\logo.svg',
    'sidecars\cat_daemon\sidecar.json',
    'sidecars\cat_daemon\daemon.mjs',
    'sidecars\cat_daemon\native_telemetry.mjs',
    'sidecars\cat_daemon\antigravity_step_parser.cjs',
    'sidecars\cat_daemon\cat_widget.js'
  )
  foreach ($rel in $runtimeFiles) {
    $srcFile = Join-Path $CatSrc $rel
    $dstFile = Join-Path $CatDst $rel
    $dstDir = Split-Path -Parent $dstFile
    New-Item -ItemType Directory -Force -Path $dstDir | Out-Null
    Copy-Item -Path $srcFile -Destination $dstFile -Force
  }
  Write-Host "[2/3] 已安装黑猫桌宠插件（精简运行版） -> $CatDst"
}

# 3. 还原 Obsidian Prism 壁纸与视觉预设（将壁纸复制到非敏感目录 Pictures\StationCafe，避开 Prism 对 .gemini 目录的安全拦截）
$PrismApplied = $false
$PrismInstalled = $false
if (-not $SkipPrism) {
  $PresetDir = Join-Path $RepoRoot 'presets\obsidian-prism'
  $WpTemplate = Join-Path $PresetDir 'wallpaper.template.json'
  $CfgOverrides = Join-Path $PresetDir 'config.overrides.json'
  $SourceWallpaper = [System.IO.Path]::GetFullPath((Join-Path $ThemeDst 'assets\station-cafe.jpg'))

  if ([string]::IsNullOrWhiteSpace($WallpaperDir)) {
    if ($IsSandbox) {
      $WallpaperDir = Join-Path (Split-Path -Parent $TargetConfigDir) 'station-cafe-wallpapers'
    } else {
      $pics = [Environment]::GetFolderPath('MyPictures')
      if ([string]::IsNullOrWhiteSpace($pics)) { $pics = Join-Path $env:USERPROFILE 'Pictures' }
      $WallpaperDir = Join-Path $pics 'StationCafe'
    }
  }
  New-Item -ItemType Directory -Force -Path $WallpaperDir | Out-Null
  $InstalledWallpaper = [System.IO.Path]::GetFullPath((Join-Path $WallpaperDir 'station-cafe.jpg'))
  Copy-Item -Path $SourceWallpaper -Destination $InstalledWallpaper -Force

  if (Test-Path $WpTemplate) {
    $TargetWp = Join-Path $TargetConfigDir 'obsidian-prism-wallpaper.json'
    if (Test-Path $TargetWp) {
      Copy-Item -Path $TargetWp -Destination "$TargetWp.bak" -Force
    }
    $rawWp = [System.IO.File]::ReadAllText($WpTemplate, $Utf8NoBom)
    # 使用 JSON 转义后的绝对路径替换占位符（位于安全目录，不含 .gemini / AppData 等敏感段）
    $escapedPath = ($InstalledWallpaper | ConvertTo-Json).Trim('"')
    $renderedWp = $rawWp.Replace('{{WALLPAPER_PATH}}', $escapedPath)
    [System.IO.File]::WriteAllText($TargetWp, $renderedWp, $Utf8NoBom)
    $PrismApplied = $true
    Write-Host "[3/3] 已还原 Obsidian Prism 壁纸配置 -> $TargetWp"
    Write-Host "      壁纸已复制到安全目录并自动绑定 -> $InstalledWallpaper"
  }

  $PrismDir = Join-Path $TargetPlugins 'obsidian-prism'
  if ((Test-Path $PrismDir) -and (Test-Path $CfgOverrides)) {
    $PrismInstalled = $true
    $PrismMetaPath = Join-Path $PrismDir 'plugin.json'
    if (Test-Path $PrismMetaPath) {
      try {
        $prismMeta = Get-Content -Raw -Encoding UTF8 $PrismMetaPath | ConvertFrom-Json
        if ($prismMeta.version -and ($prismMeta.version -ne $TestedPrismVersion)) {
          Write-Host "      提示：检测到本机 Obsidian Prism 版本为 $($prismMeta.version)（本套装实测版本为 $TestedPrismVersion）。若后续接口变更导致信号灯未读取到百分比，会自动回退且不会报错。" -ForegroundColor Yellow
        }
      } catch {}
    }
    $PrismCfgPath = Join-Path $PrismDir 'config.json'
    $PrismBasePath = if (Test-Path $PrismCfgPath) { $PrismCfgPath } else { Join-Path $PrismDir 'config.example.json' }
    if (Test-Path $PrismCfgPath) {
      Copy-Item -Path $PrismCfgPath -Destination "$PrismCfgPath.bak" -Force
    }
    $nodeCmdForMerge = Get-Command node -ErrorAction SilentlyContinue
    if ($nodeCmdForMerge) {
      $mergeScript = @'
const fs = require('fs');
const [basePath, overPath, outPath] = process.argv.slice(1);
const base = basePath && fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, 'utf8')) : {};
const over = JSON.parse(fs.readFileSync(overPath, 'utf8'));
for (const [k, v] of Object.entries(over)) {
  if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
    base[k] = { ...base[k], ...v };
  } else {
    base[k] = v;
  }
}
fs.writeFileSync(outPath, JSON.stringify(base, null, 2) + '\n', 'utf8');
'@
      & $nodeCmdForMerge.Source -e $mergeScript $PrismBasePath $CfgOverrides $PrismCfgPath
      if ($LASTEXITCODE -ne 0) { throw "合并 Obsidian Prism config.json 失败 (exit=$LASTEXITCODE)" }
    } else {
      $baseObj = if ($PrismBasePath -and (Test-Path $PrismBasePath)) {
        Get-Content -Raw -Encoding UTF8 $PrismBasePath | ConvertFrom-Json
      } else {
        New-Object PSObject
      }
      $overObj = Get-Content -Raw -Encoding UTF8 $CfgOverrides | ConvertFrom-Json
      foreach ($prop in $overObj.PSObject.Properties) {
        $baseObj | Add-Member -NotePropertyName $prop.Name -NotePropertyValue $prop.Value -Force
      }
      [System.IO.File]::WriteAllText($PrismCfgPath, (($baseObj | ConvertTo-Json -Depth 10) + "`n"), $Utf8NoBom)
    }
    Write-Host "      已合并 Obsidian Prism 视觉配置（palette=host / themeOverride=dark / mascot=off） -> $PrismCfgPath"
  } elseif ($PrismApplied) {
    Write-Host "      提示：当前尚未安装 Obsidian Prism 插件。请先通过 AGY Market 或 https://github.com/RMvdesi/obsidian-prism 安装它，再重新运行本脚本即可自动同步其视觉选项。" -ForegroundColor Yellow
  }
} else {
  Write-Host "[3/3] 已跳过 Obsidian Prism 预设（-SkipPrism）"
}

# 4. 可选：一键安装独立 Windows 桌面黑猫伴侣（-WithDesktop）
$DesktopInstalledExe = ''
if ($WithDesktop) {
  $resolvedZip = $DesktopZipPath
  $tmpDownloadedZip = ''
  if ([string]::IsNullOrWhiteSpace($resolvedZip)) {
    # 优先检查仓库同级或 desktop\release 下是否已有现成便携包
    $localCandidates = @(
      (Join-Path $RepoRoot 'desktop\release'),
      $RepoRoot
    ) | Where-Object { Test-Path $_ } | ForEach-Object {
      Get-ChildItem -LiteralPath $_ -File -Filter 'StationCafeCat-Portable-v*-win64.zip' -ErrorAction SilentlyContinue
    } | Sort-Object LastWriteTime -Descending
    if ($localCandidates -and $localCandidates.Count -gt 0) {
      $resolvedZip = $localCandidates[0].FullName
    }
  }

  if ([string]::IsNullOrWhiteSpace($resolvedZip) -and (-not [string]::IsNullOrWhiteSpace($Repo))) {
    Write-Host "[4/4] 正在从 GitHub Releases ($Repo) 查询最新桌面伴侣便携包..."
    $relInfo = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ 'User-Agent' = 'StationCafeSuiteInstaller/1.0' }
    $asset = $relInfo.assets | Where-Object { $_.name -like 'StationCafeCat-Portable-*-win64.zip' } | Select-Object -First 1
    if (-not $asset) { throw "未在 $Repo 的最新 Release 中找到 StationCafeCat-Portable-*-win64.zip" }
    $tmpDownloadedZip = Join-Path $env:TEMP $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $tmpDownloadedZip
    $resolvedZip = $tmpDownloadedZip
  }

  if ([string]::IsNullOrWhiteSpace($resolvedZip) -or (-not (Test-Path $resolvedZip))) {
    Write-Warning '启用了 -WithDesktop，但未找到本地便携包且未指定 -Repo "owner/repo"。请传入 -DesktopZipPath "路径\StationCafeCat-Portable-vX.Y.Z-win64.zip" 或 -Repo "owner/repo"。'
  } else {
    if ([string]::IsNullOrWhiteSpace($DesktopInstallDir)) {
      $DesktopInstallDir = if ($IsSandbox) {
        Join-Path (Split-Path -Parent $TargetConfigDir) 'StationCafeCat'
      } else {
        Join-Path $env:LOCALAPPDATA 'StationCafeCat'
      }
    }
    if (-not $IsSandbox) {
      Get-Process -Name 'StationCafeCat','win_bridge' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 300
    }
    $extractTmp = Join-Path $env:TEMP ("scc-desktop-extract-" + [Guid]::NewGuid().ToString('N'))
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($resolvedZip, $extractTmp)
    $exeFound = Get-ChildItem -LiteralPath $extractTmp -Recurse -File -Filter 'StationCafeCat.exe' | Select-Object -First 1
    if (-not $exeFound) {
      Remove-Item -Recurse -Force $extractTmp -ErrorAction SilentlyContinue
      throw "便携包中未找到 StationCafeCat.exe: $resolvedZip"
    }
    $appSrcDir = $exeFound.Directory.FullName
    if (Test-Path $DesktopInstallDir) { Remove-Item -Recurse -Force $DesktopInstallDir }
    New-Item -ItemType Directory -Force -Path $DesktopInstallDir | Out-Null
    Copy-Item -Path (Join-Path $appSrcDir '*') -Destination $DesktopInstallDir -Recurse -Force
    Remove-Item -Recurse -Force $extractTmp -ErrorAction SilentlyContinue
    if ($tmpDownloadedZip -and (Test-Path $tmpDownloadedZip)) { Remove-Item -Force $tmpDownloadedZip -ErrorAction SilentlyContinue }

    $DesktopInstalledExe = Join-Path $DesktopInstallDir 'StationCafeCat.exe'
    $desktopMetaDir = if ($IsSandbox) {
      Join-Path (Split-Path -Parent $TargetConfigDir) 'station-cafe-desktop'
    } else {
      Join-Path $env:USERPROFILE '.gemini\station-cafe-desktop'
    }
    New-Item -ItemType Directory -Force -Path $desktopMetaDir | Out-Null
    $launcherJson = (@{
      exePath = $DesktopInstalledExe
      launchWithAntigravity = $true
      updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    } | ConvertTo-Json) + "`n"
    [System.IO.File]::WriteAllText((Join-Path $desktopMetaDir 'launcher.json'), $launcherJson, $Utf8NoBom)
    Write-Host "[4/4] 已安装桌面黑猫伴侣并开启随 Antigravity 自动启动 -> $DesktopInstalledExe"
    if (-not $IsSandbox) {
      Start-Process explorer.exe -ArgumentList $DesktopInstalledExe
    }
  }
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Warning '未检测到 Node.js，黑猫桌宠守护进程依赖 Node.js 运行，请先安装 Node.js (https://nodejs.org/)。'
}

Write-Host ''
Write-Host '安装完成！接下来请按以下步骤启用：' -ForegroundColor Green
Write-Host '  1. 完全重启 Antigravity 客户端'
Write-Host '  2. 打开 Customizations / Plugins 页面，启用 station-cafe、station-cafe-cat 与 obsidian-prism'
Write-Host '  3. 在主题设置中切换为「深夜车站咖啡馆」'
if ((-not $SkipPrism) -and (-not $PrismInstalled)) {
  Write-Host '  4. 安装 Obsidian Prism 后，再运行一次本脚本，自动应用 palette=host / 深色锁定 / 关闭自带螃蟹桌宠' -ForegroundColor Yellow
}
