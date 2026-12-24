/**
 * Comic / manga EPUB end-to-end check for 纸间.
 *
 * Defaults to the tiny synthetic fixture tests/fixtures/comic-sample.epub.
 * Pass an EPUB path (and an optional title fragment) to run the same checks
 * against a real manga file:
 *
 *   node tests/e2e-comic.cjs
 *   node tests/e2e-comic.cjs "C:\Books\some-manga.epub" "為美好"
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'release', 'Zhijian');
const EXE = path.join(APP_DIR, 'Zhijian.exe');
const PROFILE = path.join(ROOT, '.tmp', 'comic-e2e-profile');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const PORT = 9334;
const CUSTOM_BOOK = process.argv[2] ? path.resolve(process.argv[2]) : null;
const BOOK = CUSTOM_BOOK || path.join(ROOT, 'tests', 'fixtures', 'comic-sample.epub');
const TITLE = process.argv[3] || (CUSTOM_BOOK ? '為美好' : '星与海');
const WRITE_SHOTS = !CUSTOM_BOOK;

let proc = null;
let browser = null;
let page = null;
let passed = 0;
const consoleErrors = [];

function ok(condition, message) {
  if (!condition) throw new Error('ASSERT FAILED: ' + message);
  passed += 1;
  console.log('  ✓ ' + message);
}

function step(name) {
  console.log('\n• ' + name);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function shot(name, fullPage = false) {
  if (!WRITE_SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, name), timeout: 45000, animations: 'disabled', fullPage });
}

async function launch() {
  proc = spawn(EXE, [], {
    cwd: APP_DIR,
    env: { ...process.env, ZHIJIAN_USER_DATA: PROFILE, ZHIJIAN_REMOTE_DEBUG_PORT: String(PORT) },
    stdio: 'ignore',
  });
  const started = Date.now();
  while (Date.now() - started < 20000) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const pages = browser.contexts().flatMap((context) => context.pages());
  page = pages[0];
  page.setDefaultTimeout(25000);
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push('PAGEERROR: ' + error.message));
}

async function shutdown() {
  try {
    if (page && !page.isClosed()) await page.evaluate(() => window.zhijian.close()).catch(() => {});
  } catch {
    /* ignore */
  }
  await sleep(900);
  try {
    if (browser) await browser.close().catch(() => {});
  } catch {
    /* ignore */
  }
  if (proc && proc.pid) {
    try {
      process.kill(proc.pid, 0);
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* already gone */
    }
  }
  proc = null;
  browser = null;
  page = null;
}

async function snapshot() {
  return await page.evaluate(() => {
    const surface = document.querySelector('.page-surface');
    const sr = surface?.getBoundingClientRect();
    const img = document.querySelector('.comic-page-image');
    const ir = img?.getBoundingClientRect();
    const viewport = document.querySelector('.comic-viewport');
    return {
      surface: sr ? { w: Math.round(sr.width), h: Math.round(sr.height), x: Math.round(sr.x), y: Math.round(sr.y) } : null,
      image: ir
        ? {
            w: Math.round(ir.width),
            h: Math.round(ir.height),
            x: Math.round(ir.x),
            y: Math.round(ir.y),
            naturalW: img.naturalWidth,
            naturalH: img.naturalHeight,
          }
        : null,
      viewport: viewport
        ? {
            cw: viewport.clientWidth,
            ch: viewport.clientHeight,
            sw: viewport.scrollWidth,
            sh: viewport.scrollHeight,
            top: Math.round(viewport.scrollTop),
            left: Math.round(viewport.scrollLeft),
          }
        : null,
      label: document.querySelector('.foot-page-label')?.textContent?.trim() || '',
      chapter: document.querySelector('.foot-chapter')?.textContent?.trim() || '',
      percent: document.querySelector('.foot-percent')?.textContent?.trim() || '',
      viewportCount: document.querySelectorAll('.comic-viewport').length,
      flowCount: document.querySelectorAll('.reflow-flow').length,
      scrollCount: document.querySelectorAll('.reflow-scroll').length,
      auto: document.querySelector('.size-auto-row')?.getAttribute('aria-checked') || null,
      innerW: innerWidth,
      innerH: innerHeight,
    };
  });
}

async function openSizePanel() {
  await page.locator('.reader-header-right .reader-tool').nth(3).click();
  await sleep(500);
}

async function openZoomPanel() {
  await page.locator('.reader-header-right .reader-tool').nth(2).click();
  await sleep(500);
}

async function closePopover() {
  await page.locator('.popover-dismiss').click({ position: { x: 30, y: 660 } });
  await sleep(350);
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });

  console.log('Launching 纸间 with an isolated profile…');
  await launch();
  await page.waitForSelector('.book-card');
  await sleep(700);
  const before = await page.locator('.book-card').count();

  step('Import comic EPUB');
  const b64 = fs.readFileSync(BOOK).toString('base64');
  await page.evaluate(
    ({ b64, name }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], name, { type: 'application/epub+zip' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const el = document.querySelector('.library-view');
      for (const type of ['dragenter', 'dragover', 'drop']) {
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    },
    { b64, name: path.basename(BOOK) }
  );
  await page.waitForFunction(
    ({ title }) => Array.from(document.querySelectorAll('.book-card-title')).some((el) => el.textContent.includes(title)),
    { title: TITLE },
    { timeout: 180000 }
  );
  await sleep(900);
  ok((await page.locator('.book-card').count()) === before + 1, 'comic EPUB is imported into the library');

  step('Comic pages fill the page area; default image is 70% of original pixels');
  await page.locator('.book-card-open', { hasText: TITLE }).click();
  await page.waitForSelector('.comic-page-image', { state: 'attached', timeout: 60000 });
  await sleep(1000);
  if (await page.locator('.toast-close').count()) {
    await page.locator('.toast-close').first().click().catch(() => {});
    await sleep(300);
  }
  let snap = await snapshot();
  const firstLabel = snap.label;
  const totalPages = Number((firstLabel.match(/第 1 \/ (\d+) 页/) || [])[1] || 0);
  ok(snap.viewportCount === 1 && snap.flowCount === 0 && snap.scrollCount === 0, 'comic opens in the full-page image viewer (no reflow columns)');
  ok(totalPages > 0, 'comic footer shows the page number (' + firstLabel + ')');
  ok(
    snap.image && Math.abs(snap.image.w - Math.round(snap.image.naturalW * 0.7)) <= 2 &&
      Math.abs(snap.image.h - Math.round(snap.image.naturalH * 0.7)) <= 2,
    'default comic image size is 70% of its original pixels (' + snap.image.naturalW + '×' + snap.image.naturalH + ' → ' + snap.image.w + '×' + snap.image.h + ')'
  );
  ok(snap.viewport.sw <= snap.viewport.cw && snap.viewport.sh <= snap.viewport.ch, '70% image fits inside the default page');
  await shot('21-comic-reader.png');

  step('Page size and comic image size are independent');
  await openSizePanel();
  ok((await page.locator('.size-margin-block').count()) === 0, 'text page-margin controls are hidden for comic pages');
  await page.locator('.size-preset', { hasText: '宽幅' }).click();
  await sleep(800);
  const wideSnap = await snapshot();
  ok(
    wideSnap.surface.w === 980 && wideSnap.image.w === snap.image.w && wideSnap.image.h === snap.image.h,
    'page-size preset 980 px changes the page card only; comic image stays ' + snap.image.w + '×' + snap.image.h
  );
  await page.locator('.size-preset', { hasText: '大页' }).click();
  await sleep(800);
  const bigSnap = await snapshot();
  ok(
    bigSnap.surface.w === 1160 && bigSnap.image.w === snap.image.w && bigSnap.image.h === snap.image.h,
    'page-size preset 1160 px changes the page card only; comic image still unchanged'
  );
  await closePopover();

  await openZoomPanel();
  ok(
    (await page.locator('.comic-popover h3').innerText()) === '漫画画面大小' &&
      (await page.locator('input[aria-label="漫画画面大小"]').inputValue()) === '70',
    'zoom button opens the comic image-size panel (70%)'
  );
  await shot('23-comic-zoom-panel.png');
  await page.locator('.comic-chip', { hasText: '100%' }).click();
  await sleep(700);
  const fullSnap = await snapshot();
  ok(
    fullSnap.image.w === fullSnap.image.naturalW && fullSnap.image.h === fullSnap.image.naturalH && fullSnap.surface.w === 1160,
    'image at 100% becomes its original pixel size while the page card stays 1160 px'
  );
  ok(fullSnap.viewport.sh > fullSnap.viewport.ch, 'a taller 100% image scrolls inside the page instead of shrinking the page');
  await closePopover();
  await shot('22-comic-image-size.png');

  await openSizePanel();
  await page.locator('.size-preset', { hasText: '舒适' }).click();
  await sleep(800);
  await closePopover();
  const stillFull = await snapshot();
  ok(
    stillFull.surface.w === 760 && stillFull.image.w === stillFull.image.naturalW && stillFull.image.h === stillFull.image.naturalH,
    'changing the page back to 760 px leaves the 100% image size untouched'
  );

  await openZoomPanel();
  await page.locator('.comic-chip', { hasText: '适合当前书页' }).click();
  await sleep(700);
  const fitScale = Number(await page.locator('input[aria-label="漫画画面大小"]').inputValue());
  const fitSnap = await snapshot();
  ok(
    fitScale > 20 && fitScale < 150 &&
      fitSnap.image.w <= fitSnap.surface.w && fitSnap.image.h <= fitSnap.surface.h,
    '“fit current page” stores an absolute image size that fits the 760 px page (' + fitScale + '%)'
  );
  await closePopover();
  await openSizePanel();
  await page.locator('.size-preset', { hasText: '宽幅' }).click();
  await sleep(800);
  const afterPreset = await snapshot();
  ok(
    afterPreset.surface.w === 980 && afterPreset.image.w === fitSnap.image.w && afterPreset.image.h === fitSnap.image.h,
    'changing page size after fitting does not re-fit the image'
  );
  // Follow-window switch: only the page card follows the window.
  await page.locator('.size-auto-row').click();
  await sleep(800);
  const autoSnap = await snapshot();
  ok(
    autoSnap.auto === 'true' && autoSnap.surface.w > 1000 && autoSnap.image.w === fitSnap.image.w && autoSnap.image.h === fitSnap.image.h,
    'follow-window switch resizes the page card (' + autoSnap.surface.w + ' px) without resizing the image'
  );
  await page.locator('.size-preset', { hasText: '舒适' }).click();
  await sleep(800);
  await closePopover();

  step('Custom page background sits behind the comic page');
  const beforeBg = await snapshot();
  await openSizePanel();
  await page.locator('.page-bg-tab', { hasText: '纯色' }).click();
  await sleep(350);
  await page.locator('.page-bg-swatch').nth(4).click();
  await sleep(650);
  const solidBg = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.page-surface'));
    const img = document.querySelector('.comic-page-image')?.getBoundingClientRect();
    return { bg: cs.backgroundColor, imageW: Math.round(img?.width || 0), imageH: Math.round(img?.height || 0) };
  });
  ok(
    solidBg.bg === 'rgb(220, 229, 239)' && solidBg.imageW === beforeBg.image.w && solidBg.imageH === beforeBg.image.h,
    'custom page colour shows around the comic image without changing its size'
  );
  await page.locator('.page-bg-tab', { hasText: '图片' }).click();
  await sleep(350);
  await page.locator('input[aria-label="选择书页背景图片"]').setInputFiles(path.join(ROOT, 'tests', 'fixtures', 'page-background.jpg'));
  await sleep(1600);
  const imageBg = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.page-surface'));
    const img = document.querySelector('.comic-page-image')?.getBoundingClientRect();
    return {
      bgImage: cs.backgroundImage,
      imageW: Math.round(img?.width || 0),
      imageH: Math.round(img?.height || 0),
      viewportBg: getComputedStyle(document.querySelector('.comic-viewport')).backgroundColor,
    };
  });
  ok(
    imageBg.bgImage.includes('url("data:image') && imageBg.imageW === beforeBg.image.w && imageBg.imageH === beforeBg.image.h,
    'custom background image also sits behind the comic without resizing it'
  );
  ok(imageBg.viewportBg === 'rgba(0, 0, 0, 0)', 'comic viewport is transparent so the page background remains visible');
  await page.locator('.page-bg-tab', { hasText: '跟随主题' }).click();
  await sleep(500);
  await closePopover();

  step('Turn pages · mouse, keyboard, TOC and bookmarks');
  const box = await page.locator('.page-surface').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const beforeClick = await snapshot();
  await page.mouse.click(cx, cy);
  await sleep(900);
  const afterClick = await snapshot();
  ok(afterClick.label === '第 2 / ' + totalPages + ' 页', 'left click on a comic page turns to the next page (' + afterClick.label + ')');
  ok(
    Math.abs(afterClick.image.w / afterClick.image.naturalW - beforeClick.image.w / beforeClick.image.naturalW) < 0.01 &&
      Math.abs(afterClick.image.h / afterClick.image.naturalH - beforeClick.image.h / beforeClick.image.naturalH) < 0.01,
    'turning a page keeps the chosen image scale (the next scan may have different pixel dimensions)'
  );
  await page.mouse.click(cx, cy, { button: 'right' });
  await sleep(900);
  ok((await snapshot()).label === '第 1 / ' + totalPages + ' 页', 'right click returns to the previous comic page');

  await page.keyboard.press('End');
  await sleep(1300);
  ok((await snapshot()).label === '第 ' + totalPages + ' / ' + totalPages + ' 页', 'End jumps to the last comic page');
  await page.keyboard.press('Home');
  await sleep(1300);
  ok((await snapshot()).label === '第 1 / ' + totalPages + ' 页', 'Home returns to the first comic page');

  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(600);
  const tocCount = await page.locator('.toc-item').count();
  const tocIntro = await page.locator('.toc-panel .panel-intro-row').innerText();
  ok(tocCount >= Math.min(4, totalPages) && tocIntro.includes('共 ' + totalPages + ' 页'), 'TOC counts comic pages instead of chapters (' + tocCount + ' entries / ' + totalPages + ' pages)');
  await page.locator('.toc-item').nth(Math.min(2, tocCount - 1)).click();
  await sleep(1000);
  const tocSnap = await snapshot();
  ok(tocSnap.label !== '第 1 / ' + totalPages + ' 页' && tocSnap.image !== null, 'TOC jump loads the selected comic page (' + tocSnap.label + ')');
  await page.locator('.panel-close').click();
  await sleep(400);

  await page.locator('.foot-bookmark').click();
  await sleep(500);
  const bookmarkedLabel = tocSnap.label;
  await page.keyboard.press('Home');
  await sleep(1100);
  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(500);
  await page.locator('.panel-tab').nth(1).click();
  await sleep(500);
  const bookmarkText = await page.locator('.panel-bookmark-item').first().innerText();
  ok((await page.locator('.panel-bookmark-item').count()) >= 1 && bookmarkText.includes(bookmarkedLabel), 'comic bookmark is labelled with its page (' + bookmarkText.replace(/\n/g, ' | ') + ')');
  await page.locator('.panel-bookmark-main').first().click();
  await sleep(1100);
  ok((await snapshot()).label === bookmarkedLabel, 'clicking the bookmark returns to the same comic page');
  await page.locator('.panel-close').click();
  await sleep(300);

  step('Search is explicitly unavailable for image pages');
  await page.keyboard.press('Control+f');
  await sleep(500);
  ok(
    (await page.locator('.panel-search-field input').isDisabled()) &&
      (await page.locator('.search-status').innerText()).includes('漫画页只有图片'),
    'comic search input is disabled with an image-page hint'
  );
  await page.locator('.panel-close').click();
  await sleep(300);

  step('Pure mode fills the window while the comic image keeps its size');
  const beforePure = await snapshot();
  await page.keyboard.press('p');
  await sleep(900);
  const pure = await snapshot();
  ok(
    pure.surface.w === pure.innerW && pure.surface.h === pure.innerH && pure.image.w === beforePure.image.w && pure.image.h === beforePure.image.h,
    'pure mode makes the page fill the window; the comic image stays ' + pure.image.w + '×' + pure.image.h
  );
  await page.evaluate(() => window.zhijian.setBounds({ x: 300, y: 160, width: 1080, height: 760 }));
  await sleep(1000);
  const pureResized = await snapshot();
  ok(
    pureResized.surface.w === 1080 && pureResized.surface.h === 760 && pureResized.image.w === pure.image.w && pureResized.image.h === pure.image.h,
    'resizing the window in pure mode resizes only the page; the comic image size is unchanged'
  );
  await page.keyboard.press('Escape');
  await sleep(1000);

  step('No renderer errors');
  const meaningfulErrors = consoleErrors.filter((line) => !/favicon\.ico/.test(line));
  ok(meaningfulErrors.length === 0, 'no console or page errors during the comic run' + (meaningfulErrors.length ? ': ' + meaningfulErrors.join(' | ') : ''));

  await shutdown();
  console.log(
    `\nAll comic checks passed: ${passed}. ` +
      (CUSTOM_BOOK ? 'Custom book: ' + path.basename(BOOK) : 'Fixture: tests/fixtures/comic-sample.epub')
  );
}

main().catch(async (error) => {
  console.error('\nComic E2E failed:', error.message);
  console.error('Console errors so far:', consoleErrors);
  try {
    await shot('98-comic-failure.png');
  } catch {
    /* ignore */
  }
  await shutdown();
  process.exit(1);
});
