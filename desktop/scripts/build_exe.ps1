$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ElectronDist = Join-Path $Root 'node_modules\electron\dist'
$OutDir = Join-Path $Root 'dist\StationCafeCat'
$ExePath = Join-Path $OutDir 'StationCafeCat.exe'
$AppDir = Join-Path $OutDir 'resources\app'
$IconPath = Join-Path $Root 'assets\icon.ico'

if (-not (Test-Path (Join-Path $ElectronDist 'electron.exe'))) {
  throw "未找到 $ElectronDist\electron.exe，请先安装 Electron。"
}

# 1. Ensure native Win32 bridge is freshly built
& powershell -ExecutionPolicy Bypass -File (Join-Path $Root 'scripts\build_bridge.ps1')
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 2. Clean previous output directory
if (Test-Path $OutDir) {
  Remove-Item -LiteralPath $OutDir -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# 3. Copy Electron runtime & rename executable (prune unused locales to save ~40 MB!)
Copy-Item -Path (Join-Path $ElectronDist '*') -Destination $OutDir -Recurse -Force
Rename-Item -Path (Join-Path $OutDir 'electron.exe') -NewName 'StationCafeCat.exe'

$localesDir = Join-Path $OutDir 'locales'
if (Test-Path $localesDir) {
  Get-ChildItem -LiteralPath $localesDir -File | Where-Object { $_.Name -notin @('zh-CN.pak', 'en-US.pak') } | Remove-Item -Force
}

$defaultAsar = Join-Path $OutDir 'resources\default_app.asar'
if (Test-Path $defaultAsar) { Remove-Item -LiteralPath $defaultAsar -Force }

# 4. Stage minimal clean runtime app files into resources/app
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
$pkg = Get-Content (Join-Path $Root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$runtimePkg = [ordered]@{
  name = $pkg.name
  version = $pkg.version
  description = $pkg.description
  main = $pkg.main
}
$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText((Join-Path $AppDir 'package.json'), ($runtimePkg | ConvertTo-Json -Depth 4) + "`n", $utf8NoBom)

Copy-Item -Path (Join-Path $Root 'src') -Destination (Join-Path $AppDir 'src') -Recurse -Force

New-Item -ItemType Directory -Force -Path (Join-Path $AppDir 'assets') | Out-Null
foreach ($asset in @('desktop_sprites_bundle.json', 'icon.ico', 'tray_icon.png')) {
  $srcA = Join-Path $Root "assets\$asset"
  if (Test-Path $srcA) {
    Copy-Item -Path $srcA -Destination (Join-Path $AppDir "assets\$asset") -Force
  }
}
$srcDragIcons = Join-Path $Root 'assets\drag_icons'
if (Test-Path $srcDragIcons) {
  Copy-Item -Path $srcDragIcons -Destination (Join-Path $AppDir 'assets\drag_icons') -Recurse -Force
}

New-Item -ItemType Directory -Force -Path (Join-Path $AppDir 'native\bin') | Out-Null
Copy-Item -Path (Join-Path $Root 'native\bin\win_bridge.exe') -Destination (Join-Path $AppDir 'native\bin\win_bridge.exe') -Force

# 5. Embed black cat icon & Windows version metadata directly into StationCafeCat.exe via rcedit (with retry for AV lock)
if (Test-Path $IconPath) {
  Push-Location $Root
  try {
    node -e "
    const { rcedit } = require('rcedit');
    const exe = process.argv[1];
    const ico = process.argv[2];
    const ver = process.argv[3];
    const opts = {
      icon: ico,
      'file-version': ver,
      'product-version': ver,
      'version-string': {
        ProductName: '深夜车站黑猫站长',
        FileDescription: '深夜车站黑猫站长 · 独立桌面伴侣',
        CompanyName: 'Station Cafe',
        OriginalFilename: 'StationCafeCat.exe',
      },
    };
    (async () => {
      for (let attempt = 1; attempt <= 4; attempt++) {
        try {
          await rcedit(exe, opts);
          console.log('Embedded cat icon & metadata into StationCafeCat.exe');
          return;
        } catch (e) {
          if (attempt === 4) { console.error(e); process.exit(1); }
          await new Promise((r) => setTimeout(r, 900 * attempt));
        }
      }
    })();
  " $ExePath $IconPath $pkg.version
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }
}

Write-Host "Built standalone Windows app -> $ExePath"
