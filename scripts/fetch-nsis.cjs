/**
 * Fetch and extract NSIS 3.10 (the installer compiler) for scripts/build-installer.ps1.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const dir = path.join(root, '.cache', 'nsis');
const zip = path.join(dir, 'nsis-3.10.zip');
const target = path.join(dir, 'nsis-3.10');
fs.mkdirSync(dir, { recursive: true });

(async () => {
  if (!fs.existsSync(zip) || fs.statSync(zip).size < 1_000_000) {
    const url = 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.10/nsis-3.10.zip';
    console.log('downloading', url);
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    fs.writeFileSync(zip, Buffer.from(await response.arrayBuffer()));
  }
  if (!fs.existsSync(path.join(target, 'makensis.exe'))) {
    fs.rmSync(target, { recursive: true, force: true });
    const result = spawnSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${dir}' -Force`], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('NSIS extraction failed.');
  }
  console.log('NSIS ready:', target);
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
