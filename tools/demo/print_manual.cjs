const { chromium } = require('playwright-core');
const path = require('node:path');
const fs = require('node:fs');

(async () => {
  const root = path.resolve(__dirname, '..', '..');
  const htmlPath = path.join(root, 'tools', 'demo', 'manual.html');
  const outPath = path.join(root, 'resources', 'demo', 'zhijian-manual.pdf');
  const previewDir = path.join(root, 'tools', 'demo', 'preview');
  fs.mkdirSync(previewDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true,
    args: ['--no-sandbox', '--allow-file-access-from-files', '--disable-web-security'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 }, deviceScaleFactor: 1 });
    await page.goto('file:///' + htmlPath.replace(/\\/g, '/'), { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(700);
    const pages = await page.locator('.page').count();
    console.log('pages:', pages);
    await page.pdf({ path: outPath, format: 'A4', printBackground: true, preferCSSPageSize: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
    const stat = fs.statSync(outPath);
    console.log('pdf written', outPath, stat.size);
    // Screen previews for fast layout inspection.
    for (let i = 0; i < pages; i += 1) {
      await page.locator('.page').nth(i).screenshot({ path: path.join(previewDir, `manual-page-${String(i + 1).padStart(2, '0')}.png`) });
    }
    console.log('previews:', pages);
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
