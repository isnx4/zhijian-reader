# Assemble the portable Windows release and zip it.
# Prerequisites: npm run build:web; npm run build:host.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$app = Join-Path $root 'release\Zhijian'
if (-not (Test-Path (Join-Path $app 'Zhijian.exe'))) { throw 'Build the native host first: npm run build:host' }
if (-not (Test-Path (Join-Path $root 'dist\index.html'))) { throw 'Build the renderer first: npm run build:web' }

$web = Join-Path $app 'web'
if (Test-Path $web) { Remove-Item $web -Recurse -Force }
Copy-Item (Join-Path $root 'dist') $web -Recurse -Force
$demo = Join-Path $app 'demo'
if (Test-Path $demo) { Remove-Item $demo -Recurse -Force }
New-Item -ItemType Directory -Force -Path $demo | Out-Null
Copy-Item (Join-Path $root 'resources\demo\slow-days.epub') $demo -Force
Copy-Item (Join-Path $root 'resources\demo\night-notes.txt') $demo -Force
Copy-Item (Join-Path $root 'resources\demo\zhijian-manual.pdf') $demo -Force
if (Test-Path (Join-Path $root 'README.txt')) { Copy-Item (Join-Path $root 'README.txt') $app -Force }
$portableData = Join-Path $app 'data'
if (Test-Path $portableData) { Remove-Item $portableData -Recurse -Force }

$zip = Join-Path $root 'release\Zhijian-Reader-1.3.1-win-x64.zip'
if (Test-Path $zip) { Remove-Item $zip -Force }
Compress-Archive -Path $app -DestinationPath $zip -CompressionLevel Optimal
$size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Output "Portable app: $app"
Write-Output "Zip written: $zip ($size MB)"
