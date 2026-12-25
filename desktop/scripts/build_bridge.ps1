$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Src = Join-Path $Root 'native\win_bridge.cs'
$OutDir = Join-Path $Root 'native\bin'
$OutExe = Join-Path $OutDir 'win_bridge.exe'

$csc = @(
  'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
  'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe'
) | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $csc) {
  throw '未找到 Windows .NET Framework 4.x csc.exe 编译器。'
}

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
& $csc /nologo /optimize+ /target:exe /platform:anycpu /utf8output `
  /r:System.dll `
  /r:System.Core.dll `
  /r:System.Drawing.dll `
  /r:System.Web.Extensions.dll `
  /r:System.Windows.Forms.dll `
  /out:$OutExe `
  $Src

if ($LASTEXITCODE -ne 0) {
  throw "win_bridge.cs 编译失败 (exit=$LASTEXITCODE)"
}
$sizeKb = [Math]::Round((Get-Item $OutExe).Length / 1024, 1)
Write-Host "Built native Win32 JSON-RPC bridge -> $OutExe ($sizeKb KB)"
