/**
 * Fetch the Microsoft WebView2 SDK NuGet package used to build the native shell.
 * Usage: node scripts/fetch-webview2.cjs [version]
 */
const fs = require('node:fs');
const path = require('node:path');

const version = process.argv[2] || '1.0.4402.50';
const root = path.resolve(__dirname, '..');
const cache = path.join(root, '.cache', 'webview2');
fs.mkdirSync(cache, { recursive: true });
const out = path.join(cache, `webview2-${version}.nupkg`);

(async () => {
  if (fs.existsSync(out) && fs.statSync(out).size > 1_000_000) {
    console.log('already cached:', out);
    return;
  }
  const url = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${version}/microsoft.web.webview2.${version}.nupkg`;
  console.log('downloading', url);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  console.log('saved:', out, fs.statSync(out).size);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
