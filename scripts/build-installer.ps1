# Build a per-user NSIS installer for 纸间.
# Prerequisites: the portable app has been assembled (npm run package).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-installer.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$app = Join-Path $root 'release\Zhijian'
if (-not (Test-Path (Join-Path $app 'Zhijian.exe'))) { throw 'Missing release\Zhijian. Run npm run build and npm run package first.' }

# A fallback data folder can appear next to the exe when the app is run from a
# restricted environment. It contains books/state and must never be bundled
# into the installer or copied to a user's install directory.
$portableData = Join-Path $app 'data'
if (Test-Path $portableData) {
  Remove-Item $portableData -Recurse -Force
  Write-Output 'Removed release\Zhijian\data before compiling the installer.'
}

$nsisDir = Join-Path $root '.cache\nsis\nsis-3.10'
$makensis = Join-Path $nsisDir 'makensis.exe'
if (-not (Test-Path $makensis)) {
  node (Join-Path $PSScriptRoot 'fetch-nsis.cjs')
  if ($LASTEXITCODE -ne 0) { throw 'Unable to download NSIS.' }
  $nsisDir = Join-Path $root '.cache\nsis\nsis-3.10'
  if (-not (Test-Path $makensis)) { throw 'NSIS extraction failed.' }
}

$icon = Join-Path $root 'build\icon.ico'
$out = Join-Path $root 'release\Zhijian-Reader-Setup-1.3.1.exe'
if (Test-Path $out) { Remove-Item $out -Force }
$nsi = Join-Path $PSScriptRoot 'installer.nsi'
$nsisTemp = Join-Path $root '.cache\nsis\tmp'
New-Item -ItemType Directory -Force -Path $nsisTemp | Out-Null
$env:TEMP = $nsisTemp
$env:TMP = $nsisTemp

Push-Location $nsisDir
try {
  & $makensis "/INPUTCHARSET" "UTF8" "/DVERSION=1.3.1" "/DSOURCE=$app" "/DOUTFILE=$out" "/DICON=$icon" $nsi
  if ($LASTEXITCODE -ne 0) { throw 'makensis failed.' }
} finally {
  Pop-Location
}
$size = [math]::Round((Get-Item $out).Length / 1MB, 1)
Write-Output "Installer written: $out ($size MB)"
