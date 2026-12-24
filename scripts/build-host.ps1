# Build the native WebView2 shell (纸间 / Zhijian.exe).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/build-host.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$sdkVersion = '1.0.4402.50'
$cache = Join-Path $root '.cache\webview2'
$nupkg = Join-Path $cache "webview2-$sdkVersion.nupkg"
if (-not (Test-Path $nupkg)) {
  node (Join-Path $PSScriptRoot 'fetch-webview2.cjs') $sdkVersion
  if ($LASTEXITCODE -ne 0) { throw 'Unable to download the WebView2 SDK.' }
}

$sdk = Join-Path $cache 'sdk'
if (-not (Test-Path (Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.Core.dll'))) {
  if (Test-Path $sdk) { Remove-Item $sdk -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $sdk | Out-Null
  $zip = Join-Path $cache 'sdk.zip'
  Copy-Item $nupkg $zip -Force
  tar -xf $zip -C $sdk
  if ($LASTEXITCODE -ne 0) { throw 'Unable to extract the WebView2 SDK.' }
}

$csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { throw 'The .NET Framework 4.x C# compiler was not found.' }

$outDir = Join-Path $root 'release\Zhijian'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$icon = Join-Path $root 'build\icon.ico'
$outExe = Join-Path $outDir 'Zhijian.exe'
$args = @(
  '/nologo', '/target:winexe', '/platform:x64', '/optimize+', "/out:$outExe",
  "/r:$sdk\lib\net462\Microsoft.Web.WebView2.Core.dll",
  "/r:$sdk\lib\net462\Microsoft.Web.WebView2.WinForms.dll",
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', '/r:System.Core.dll'
)
if (Test-Path $icon) { $args += "/win32icon:$icon" }
$args += (Join-Path $root 'native\ZhijianHost.cs')

& $csc @args
if ($LASTEXITCODE -ne 0) { throw 'csc failed.' }
Copy-Item (Join-Path $sdk 'build\native\x64\WebView2Loader.dll') $outDir -Force
Copy-Item (Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.Core.dll') $outDir -Force
Copy-Item (Join-Path $sdk 'lib\net462\Microsoft.Web.WebView2.WinForms.dll') $outDir -Force
if (Test-Path $icon) { Copy-Item $icon (Join-Path $outDir 'icon.ico') -Force }
Write-Output "Native host built: $outExe"
