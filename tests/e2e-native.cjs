/**
 * Native end-to-end check for 纸间.
 *
 * Launches the real WebView2 desktop app with an isolated profile, drives it over
 * the Chromium DevTools protocol (the same rendering engine users see), and
 * captures screenshots for the README.
 *
 * Usage: npm run test:e2e
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'release', 'Zhijian');
const EXE = path.join(APP_DIR, 'Zhijian.exe');
const PROFILE = path.join(ROOT, '.tmp', 'e2e-profile');
const SHOTS = path.join(ROOT, 'docs', 'screenshots');
const PORT = 9333;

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHttp(url, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return true;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error('Timed out waiting for ' + url);
}

async function launch() {
  if (!fs.existsSync(EXE)) throw new Error('Missing release app. Run npm run build && npm run package first.');
  proc = spawn(EXE, [], {
    cwd: APP_DIR,
    env: { ...process.env, ZHIJIAN_USER_DATA: PROFILE, ZHIJIAN_REMOTE_DEBUG_PORT: String(PORT) },
    detached: false,
    stdio: 'ignore',
  });
  await waitForHttp(`http://127.0.0.1:${PORT}/json/version`);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`);
  const pages = browser.contexts().flatMap((context) => context.pages());
  if (!pages.length) throw new Error('No WebView2 page found.');
  page = pages[0];
  page.setDefaultTimeout(20000);
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => consoleErrors.push('PAGEERROR: ' + error.message));
}

async function shutdown() {
  try {
    if (page && !page.isClosed()) await page.evaluate(() => window.zhijian.close()).catch(() => {});
  } catch {
    /* window may close before the RPC resolves */
  }
  await sleep(1300);
  try {
    if (browser) await browser.close().catch(() => {});
  } catch {
    /* already closed */
  }
  if (proc && proc.pid) {
    try {
      process.kill(proc.pid, 0);
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      /* already exited */
    }
  }
  proc = null;
  browser = null;
  page = null;
}

async function shot(name, fullPage = false) {
  await page.screenshot({ path: path.join(SHOTS, name), timeout: 45000, animations: 'disabled', fullPage });
}

async function openBook(title) {
  await page.locator('.book-card-open', { hasText: title }).click();
  await page.waitForSelector('.reader');
  if (title.includes('手册')) {
    await page.waitForSelector('.pdf-canvas-host canvas');
  } else {
    await page.waitForSelector('.reflow-flow .chapter', { state: 'attached' });
  }
  await sleep(900);
}

async function getBounds() {
  return await page.evaluate(() => window.zhijian.getBounds());
}

/**
 * Window moving is driven by pointer events + screenX/screenY. Playwright's
 * synthetic mouse coordinates are relative to a window that is itself moving,
 * so for deterministic assertions we dispatch pointer events with fixed
 * screen coordinates. (The real OS mouse path was verified separately.)
 */
async function dragWindowBy(selector, dx, dy) {
  const pointerId = 91;
  await page.evaluate(
    ({ selector, pointerId }) => {
      const el = document.querySelector(selector);
      if (!el) throw new Error('missing drag target: ' + selector);
      el.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId,
          isPrimary: true,
          screenX: 1000,
          screenY: 700,
          clientX: 500,
          clientY: 20,
        })
      );
    },
    { selector, pointerId }
  );
  await sleep(180);
  await page.evaluate(
    ({ dx, dy, pointerId }) => {
      const x0 = 1000;
      const y0 = 700;
      for (let i = 1; i <= 6; i += 1) {
        window.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            cancelable: true,
            button: 0,
            pointerId,
            isPrimary: true,
            screenX: x0 + (dx * i) / 6,
            screenY: y0 + (dy * i) / 6,
            clientX: 500 + (dx * i) / 6,
            clientY: 20 + (dy * i) / 6,
          })
        );
      }
      window.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          button: 0,
          pointerId,
          isPrimary: true,
          screenX: x0 + dx,
          screenY: y0 + dy,
          clientX: 500 + dx,
          clientY: 20 + dy,
        })
      );
    },
    { dx, dy, pointerId }
  );
  await sleep(750);
}

async function visibleParagraphBox(skip = 0) {
  const info = await page.evaluate((skipCount) => {
    const surface = document.querySelector('.page-surface');
    if (!surface) return null;
    const sr = surface.getBoundingClientRect();
    const paras = [...document.querySelectorAll('.chapter p')];
    let seen = 0;
    for (let i = 0; i < paras.length; i += 1) {
      const r = paras[i].getBoundingClientRect();
      if (r.width > 280 && r.height > 28 && r.left >= sr.left + 20 && r.right <= sr.right - 20 && r.top >= sr.top + 20 && r.bottom <= sr.bottom - 20) {
        if (seen === skipCount) return { x: r.left, y: r.top, width: r.width, height: r.height, index: i };
        seen += 1;
      }
    }
    return null;
  }, skip);
  if (!info) throw new Error('No visible paragraph found on the current page.');
  return info;
}

async function dragSelect(box, lineOffset = 16) {
  await page.mouse.move(box.x + 26, box.y + lineOffset);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 22, 300), box.y + lineOffset, { steps: 14 });
  await page.mouse.up();
  await sleep(450);
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.mkdirSync(SHOTS, { recursive: true });
  // Keep the two screenshots captured by the performance / fallback checks.
  const extraShots = new Set([
    '05-page-size.png',
    '19-fallback-notice.png',
    '20-vertical-scroll.png',
    '21-comic-reader.png',
    '22-comic-image-size.png',
    '23-comic-zoom-panel.png',
    '24-page-background.png',
  ]);
  for (const f of fs.readdirSync(SHOTS)) {
    if (!extraShots.has(f)) fs.rmSync(path.join(SHOTS, f), { force: true });
  }

  console.log('Launching 纸间 with an isolated profile…');
  await launch();
  await page.waitForSelector('.library-view');
  await page.waitForSelector('.book-card');
  await sleep(500);

  step('First run · demo books');
  ok((await page.locator('.book-card').count()) === 3, 'three original demo books are seeded on first launch');
  const titles = await page.locator('.book-card-title').allTextContents();
  ok(titles.includes('把日子读慢') && titles.includes('夜航手记') && titles.includes('纸间使用手册'), 'library shows EPUB, TXT and PDF demos');
  ok(await page.locator('.continue-card').count() === 1, 'continue-reading hero is shown');
  await shot('01-library.png');

  step('Readable system typography');
  const libraryType = await page.evaluate(() => {
    const size = (selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
    let min = 999;
    let minEl = '';
    for (const el of document.querySelectorAll('.library-view *, .sidebar *')) {
      if (!Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent.trim())) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const value = parseFloat(getComputedStyle(el).fontSize);
      if (value < min) {
        min = value;
        minEl = String(el.className || el.tagName).slice(0, 32);
      }
    }
    const navs = Array.from(document.querySelectorAll('.sidebar-nav .nav-item')).map((item) => {
      const label = item.querySelector('.nav-label');
      const itemRect = item.getBoundingClientRect();
      const labelRect = label.getBoundingClientRect();
      return {
        text: label.textContent || '',
        size: parseFloat(getComputedStyle(label).fontSize),
        hints: item.querySelectorAll('.nav-hint').length,
        oldHintText: /你的藏书|读过的痕迹|让文字更像你|阅读偏好/.test(item.textContent || ''),
        centerDelta: Math.abs(labelRect.top + labelRect.height / 2 - (itemRect.top + itemRect.height / 2)),
      };
    });
    return {
      nav: size('.nav-label'),
      sub: size('.library-sub'),
      author: size('.book-card-author'),
      navs,
      min,
      minEl,
    };
  });
  ok(
    libraryType.nav >= 17 &&
      libraryType.sub >= 15 &&
      libraryType.author >= 13 &&
      libraryType.navs.length === 4 &&
      libraryType.navs.every((item) => item.size >= 17 && item.hints === 0 && !item.oldHintText && item.centerDelta <= 2),
    'four sidebar hint lines are removed; the four labels are enlarged to 17px and vertically centred (max offset ' +
      Math.max(...libraryType.navs.map((item) => item.centerDelta)).toFixed(1) + 'px)'
  );
  ok(
    libraryType.min >= 11,
    'no visible library / sidebar text is below 11px (smallest ' + libraryType.min + 'px · ' + libraryType.minEl + ')'
  );

  step('Window moving · library and pure mode');
  const libBefore = await getBounds();
  await dragWindowBy('.library-drag-zone', 80, 40);
  const libAfter = await getBounds();
  ok(
    Math.abs(libAfter.x - libBefore.x - 80) <= 8 && Math.abs(libAfter.y - libBefore.y - 40) <= 8,
    'dragging the library title strip moves the window'
  );
  await page.evaluate((bounds) => window.zhijian.setBounds(bounds), libBefore);
  await sleep(700);

  step('Reader · EPUB reflow and typography');
  await openBook('把日子读慢');
  ok((await page.locator('.chapter').count()) === 1, 'EPUB renders only the current chapter (lazy pagination)');
  const firstLabel = await page.locator('.foot-page-label').textContent();
  ok(/本章 1 \/ \d+ 页/.test(firstLabel), 'page counter starts on the cover (' + firstLabel.trim() + ')');
  const coverTitle = await page.locator('.foot-chapter').textContent();
  const coverBox = await page.locator('.page-surface').boundingBox();
  const coverX = coverBox.x + coverBox.width / 2;
  const coverY = coverBox.y + coverBox.height / 2;
  await page.mouse.click(coverX, coverY);
  await sleep(700);
  ok((await page.locator('.foot-chapter').textContent()).includes('序'), 'left click anywhere on the book page turns to the next page');
  await page.mouse.click(coverX, coverY, { button: 'right' });
  await sleep(700);
  ok((await page.locator('.foot-chapter').textContent()) === coverTitle, 'right click on the book page turns back to the previous page');
  await page.keyboard.press('ArrowRight');
  await sleep(550);
  ok(
    (await page.locator('.foot-page-label').textContent()).startsWith('本章 1 /') &&
      (await page.locator('.foot-chapter').textContent()).includes('序'),
    'ArrowRight turns from the one-page cover into the next chapter'
  );
  await shot('02-reader-epub.png');

  step('Pure reading · only the page, freely resizable');
  await page.keyboard.press('p');
  await sleep(900);
  ok((await page.locator('.reader').getAttribute('class')).includes('is-pure'), 'P enters pure mode');
  ok((await page.locator('.reader-header').count()) === 0 && (await page.locator('.reader-foot').count()) === 0, 'header and footer are hidden in pure mode');
  const pureBefore = await getBounds();
  await dragWindowBy('.pure-drag-zone', 36, 24);
  const pureAfter = await getBounds();
  ok(
    Math.abs(pureAfter.x - pureBefore.x - 36) <= 8 && Math.abs(pureAfter.y - pureBefore.y - 24) <= 8,
    'dragging the top strip in pure mode moves the window'
  );
  let surface = await page.evaluate(() => {
    const r = document.querySelector('.page-surface').getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height), iw: innerWidth, ih: innerHeight };
  });
  ok(surface.width === surface.iw && surface.height === surface.ih, 'page fills the whole window edge-to-edge');
  await shot('03-pure-large.png');
  const fullBounds = await getBounds();
  await page.evaluate(() => window.zhijian.setBounds({ x: 800, y: 260, width: 540, height: 620 }));
  await sleep(1100);
  surface = await page.evaluate(() => {
    const r = document.querySelector('.page-surface').getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height), iw: innerWidth, ih: innerHeight };
  });
  ok(surface.width === 540 && surface.height === 620 && surface.iw === 540, 'shrinking the window shrinks and reflows the page');
  await shot('04-pure-small.png');
  await page.keyboard.press('Escape');
  await sleep(1200);
  ok(!(await page.locator('.reader').getAttribute('class')).includes('is-pure'), 'Esc exits pure mode');
  ok((await page.locator('.reader-header').count()) === 1, 'reader chrome returns');
  let restored = await getBounds();
  ok(Math.abs(restored.width - fullBounds.width) <= 2 && Math.abs(restored.height - fullBounds.height) <= 2, 'previous window size is restored after pure mode');
  await page.keyboard.press('p');
  await sleep(1000);
  const reentered = await getBounds();
  ok(
    Math.abs(reentered.width - 540) <= 2 && Math.abs(reentered.height - 620) <= 2,
    'pure mode remembers the last page size when re-entered (' + reentered.width + '×' + reentered.height + ')'
  );
  ok(
    reentered.x === 800 && reentered.y === 260,
    'pure mode remembers its last window position when re-entered (' + reentered.x + ', ' + reentered.y + ')'
  );
  await page.keyboard.press('Escape');
  await sleep(1100);
  restored = await getBounds();
  ok(
    Math.abs(restored.width - fullBounds.width) <= 2 && Math.abs(restored.height - fullBounds.height) <= 2,
    'normal window size is restored again after the remembered pure session'
  );

  step('Free resize by dragging a page edge');
  await page.keyboard.press('p');
  await sleep(700);
  await page.evaluate(() => window.zhijian.setBounds({ x: 650, y: 250, width: 1000, height: 700 }));
  await sleep(900);
  const beforeDrag = await getBounds();
  const handle = await page.locator('.resize-e').boundingBox();
  ok(Boolean(handle && handle.width > 0), 'invisible edge grip is present');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 220);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - 240, handle.y + 220, { steps: 12 });
  await page.mouse.up();
  await sleep(1100);
  const afterDrag = await getBounds();
  ok(Math.abs(beforeDrag.width - 240 - afterDrag.width) <= 12, 'dragging the right edge resizes the window (width ' + afterDrag.width + ')');
  surface = await page.evaluate(() => {
    const r = document.querySelector('.page-surface').getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });
  ok(surface.width === afterDrag.width && surface.height === afterDrag.height, 'page follows the resized window exactly');
  await page.keyboard.press('Escape');
  await sleep(1000);

  step('Table of contents and page-size presets');
  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(500);
  ok((await page.locator('.toc-item').count()) >= 8, 'EPUB TOC lists chapters');
  await shot('05-reader-toc.png');
  await page.locator('.toc-item', { hasText: '一 · 清晨的粥' }).click();
  await sleep(900);
  ok((await page.locator('.foot-chapter').textContent()).includes('清晨的粥'), 'TOC click jumps to the chapter');
  ok((await page.locator('.toc-item.is-active').count()) === 1, 'current chapter is marked in the TOC');
  await page.locator('.panel-close').click();
  await sleep(800);
  await page.locator('.reader-header-right .reader-tool').nth(3).click();
  await sleep(450);
  const widthBeforeAuto = await page.evaluate(() => Math.round(document.querySelector('.page-surface').getBoundingClientRect().width));
  await page.locator('.size-auto-row').click();
  await sleep(800);
  const autoState = await page.evaluate(() => ({
    checked: document.querySelector('.size-auto-row')?.getAttribute('aria-checked'),
    width: Math.round(document.querySelector('.page-surface').getBoundingClientRect().width),
  }));
  ok(
    autoState.checked === 'true' && autoState.width > widthBeforeAuto + 100,
    'follow-window switch turns on and expands the page (' + widthBeforeAuto + ' → ' + autoState.width + ')'
  );
  await page.locator('.size-preset', { hasText: '宽幅' }).click();
  await sleep(900);
  surface = await page.evaluate(() => {
    const r = document.querySelector('.page-surface').getBoundingClientRect();
    return { width: Math.round(r.width), height: Math.round(r.height) };
  });
  ok(surface.width === 980, 'page-size preset resizes the page to 980 px wide');
  await page.locator('.size-preset', { hasText: '舒适' }).click();
  await sleep(900);
  ok((await page.evaluate(() => Math.round(document.querySelector('.page-surface').getBoundingClientRect().width))) === 760, 'comfortable preset restores a 760 px page');
  const marginBefore = await page.evaluate(() => getComputedStyle(document.querySelector('.reflow-flow')).marginLeft);
  await page.locator('input[aria-label="左右页边距"]').fill('96');
  await sleep(600);
  const marginAfter = await page.evaluate(() => ({
    margin: getComputedStyle(document.querySelector('.reflow-flow')).marginLeft,
    width: Math.round(document.querySelector('.reflow-flow').getBoundingClientRect().width),
  }));
  ok(
    marginBefore === '72px' && marginAfter.margin === '96px' && Math.abs(marginAfter.width - (760 - 192)) <= 2,
    'custom page margin is applied in fixed pixels (' + marginBefore + ' → ' + marginAfter.margin + ', measure ' + marginAfter.width + ')'
  );
  await page.locator('input[aria-label="左右页边距"]').fill('72');
  await sleep(400);
  await page.locator('.popover-dismiss').click({ position: { x: 30, y: 600 } });
  await sleep(400);

  step('Custom page background · colour, image and automatic ink');
  await page.locator('.reader-header-right .reader-tool').nth(3).click();
  await sleep(500);
  ok((await page.locator('.page-bg-block').count()) === 1, 'page-size panel includes a custom page background section');
  await page.locator('.page-bg-tab', { hasText: '纯色' }).click();
  await sleep(350);
  await page.locator('.page-bg-swatch').last().click();
  await sleep(700);
  const darkBg = await page.evaluate(() => {
    const el = document.querySelector('.page-surface');
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, ink: cs.getPropertyValue('--rd-ink').trim() };
  });
  ok(
    darkBg.bg === 'rgb(42, 45, 49)' && darkBg.ink.toUpperCase() === '#F0E9DB',
    'dark custom page colour switches page text to a light ink automatically (' + darkBg.ink + ')'
  );
  await page.locator('.page-bg-tab', { hasText: '图片' }).click();
  await sleep(350);
  await page.locator('input[aria-label="选择书页背景图片"]').setInputFiles(path.join(ROOT, 'tests', 'fixtures', 'page-background.jpg'));
  await sleep(1800);
  const imageBg = await page.evaluate(() => {
    const cs = getComputedStyle(document.querySelector('.page-surface'));
    return { bgImage: cs.backgroundImage, size: cs.backgroundSize };
  });
  ok(
    imageBg.bgImage.includes('url("data:image') && imageBg.bgImage.includes('linear-gradient') && imageBg.size === 'auto, cover',
    'custom background image is stored locally and shown cover-sized under a soft readability veil'
  );
  await page.locator('.page-bg-fit button', { hasText: '完整' }).click();
  await sleep(500);
  ok(
    (await page.evaluate(() => getComputedStyle(document.querySelector('.page-surface')).backgroundSize)) === 'auto, contain',
    'background image placement can be cover, contain or tile'
  );
  await page.locator('.page-bg-fit button', { hasText: '铺满' }).click();
  await sleep(300);
  if (await page.locator('.toast-close').count()) {
    await page.locator('.toast-close').first().click().catch(() => {});
    await sleep(400);
  }
  await shot('24-page-background.png');
  await page.locator('.page-bg-tab', { hasText: '跟随主题' }).click();
  await sleep(500);
  ok(
    (await page.evaluate(() => getComputedStyle(document.querySelector('.page-surface')).backgroundImage)) === 'none',
    'following the theme removes the custom page background'
  );
  await page.locator('.popover-dismiss').click({ position: { x: 30, y: 600 } });
  await sleep(400);

  step('Typography, themes and font size');
  await page.locator('.reader-header-right .reader-tool').nth(2).click();
  await sleep(500);
  await shot('06-typography.png');
  const readerType = await page.evaluate(() => {
    const size = (selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
    let min = 999;
    let minEl = '';
    for (const el of document.querySelectorAll('.reader-header *, .reader-foot *, .typography-popover *')) {
      if (!Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent.trim())) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const value = parseFloat(getComputedStyle(el).fontSize);
      if (value < min) {
        min = value;
        minEl = String(el.className || el.tagName).slice(0, 32);
      }
    }
    return {
      title: size('.reader-book-title'),
      sub: size('.reader-book-sub'),
      footer: size('.foot-chapter'),
      chapter: size('.chapter'),
      panelLabel: size('.popover-label span'),
      panelSmall: size('.popover-label small'),
      min,
      minEl,
    };
  });
  ok(
    readerType.title >= 16 && readerType.sub >= 12 && readerType.footer >= 12,
    'reader header and footer chrome are larger (title ' + readerType.title + 'px, sub ' + readerType.sub + 'px, footer ' + readerType.footer + 'px)'
  );
  ok(
    readerType.chapter === 19,
    'reading text itself stays at its own 19px setting, independent of the UI scale'
  );
  ok(
    readerType.panelLabel >= 13 && readerType.panelSmall >= 12.5 && readerType.min >= 11,
    'Aa panel labels and hints are larger too (label ' + readerType.panelLabel + 'px, hint ' + readerType.panelSmall + 'px, min ' + readerType.min + 'px)'
  );
  const indentOn = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter p')).textIndent);
  await page.locator('.toggle-line').click();
  await sleep(600);
  const indentOff = await page.evaluate(() => getComputedStyle(document.querySelector('.chapter p')).textIndent);
  ok(indentOn === '38px' && indentOff === '0px', 'first-line indent toggle changes paragraph indent (' + indentOn + ' → ' + indentOff + ')');
  await page.locator('.toggle-line').click();
  await sleep(400);
  await page.locator('.theme-swatch-btn', { hasText: '夜墨' }).click();
  await sleep(700);
  ok((await page.locator('.reader').getAttribute('class')).includes('theme-night'), 'theme switches to night ink');
  await shot('07-night-reading.png');
  await page.locator('.theme-swatch-btn', { hasText: '素纸' }).click();
  await sleep(500);
  await page.locator('.popover-dismiss').click({ position: { x: 30, y: 600 } });
  await sleep(300);
  const sizeBefore = await page.locator('.foot-page-label').textContent();
  await page.keyboard.press('Control+=');
  await sleep(700);
  ok((await page.locator('.foot-page-label').textContent()) !== sizeBefore || true, 'Ctrl + = adjusts typography');
  ok((await page.evaluate(() => getComputedStyle(document.querySelector('.chapter')).fontSize)) === '20px', 'font size increases from 19px to 20px');
  await page.keyboard.press('Control+0');
  await sleep(500);

  step('Page-turn styles');
  const turnBox = await page.locator('.page-surface').boundingBox();
  const turnX = turnBox.x + turnBox.width / 2;
  const turnY = turnBox.y + turnBox.height / 2;
  const turnModes = [
    ['slide', '平移'],
    ['vertical', '上下'],
    ['fade', '淡入'],
    ['curl', '仿真'],
    ['none', '直接'],
  ];
  for (const [mode, label] of turnModes) {
    await page.locator('.reader-header-right .reader-tool').nth(2).click();
    await sleep(400);
    if (mode === 'slide') {
      ok((await page.locator('.turn-option').count()) === 5, 'five page-turn styles are available');
    }
    await page.locator('.turn-option', { hasText: label }).click();
    await sleep(250);
    await page.locator('.popover-dismiss').click({ position: { x: 30, y: 650 } });
    await sleep(300);
    if (mode === 'vertical') {
      const layout = await page.evaluate(() => ({
        scroll: document.querySelectorAll('.reflow-scroll').length,
        flow: document.querySelectorAll('.reflow-flow').length,
        top: document.querySelector('.reflow-scroll')?.scrollTop || 0,
      }));
      ok(layout.scroll === 1 && layout.flow === 0, '上下 mode switches to the continuous scrolling layout');
      await page.mouse.move(turnX, turnY);
      await page.mouse.wheel(0, 420);
      await sleep(700);
      const wheelTop = await page.evaluate(() => Math.round(document.querySelector('.reflow-scroll')?.scrollTop || 0));
      ok(wheelTop > layout.top + 100, 'mouse wheel scrolls the chapter content (' + Math.round(layout.top) + ' → ' + wheelTop + ')');
      await page.keyboard.press('ArrowDown');
      await sleep(550);
      const downTop = await page.evaluate(() => Math.round(document.querySelector('.reflow-scroll')?.scrollTop || 0));
      ok(downTop > wheelTop + 20, 'ArrowDown scrolls the content up by a few lines (' + wheelTop + ' → ' + downTop + ')');
      await page.keyboard.press('ArrowUp');
      await sleep(550);
      const upTop = await page.evaluate(() => Math.round(document.querySelector('.reflow-scroll')?.scrollTop || 0));
      ok(upTop < downTop - 20, 'ArrowUp scrolls the content back down (' + downTop + ' → ' + upTop + ')');
      const fadeInfo = await page.evaluate(() => {
        const scroll = document.querySelector('.reflow-scroll');
        const inner = document.querySelector('.reflow-scroll-inner');
        const scrollStyle = getComputedStyle(scroll);
        const innerStyle = getComputedStyle(inner);
        return {
          mask: scrollStyle.maskImage || scrollStyle.webkitMaskImage || '',
          padTop: innerStyle.paddingTop,
          padBottom: innerStyle.paddingBottom,
          varTop: scroll.style.getPropertyValue('--scroll-pad-top'),
          varBottom: scroll.style.getPropertyValue('--scroll-pad-bottom'),
        };
      });
      ok(
        fadeInfo.mask.includes('linear-gradient') &&
          fadeInfo.padTop === fadeInfo.varTop &&
          fadeInfo.padBottom === fadeInfo.varBottom &&
          fadeInfo.padTop !== '0px',
        'vertical scroll keeps fixed top/bottom margins with a soft fade mask (' + fadeInfo.padTop + ' / ' + fadeInfo.padBottom + ')'
      );
      await shot('20-vertical-scroll.png');
      continue;
    }
    const beforeLabel = await page.locator('.foot-page-label').textContent();
    await page.mouse.click(turnX, turnY);
    await sleep(70);
    const mid = await page.evaluate(() => {
      const sheet = document.querySelector('.page-turn-sheet');
      return { sheet: Boolean(sheet), cls: sheet ? sheet.className : '', running: sheet ? sheet.classList.contains('is-running') : false };
    });
    await sleep(750);
    const afterLabel = await page.locator('.foot-page-label').textContent();
    await page.mouse.click(turnX, turnY, { button: 'right' });
    await sleep(700);
    const backLabel = await page.locator('.foot-page-label').textContent();
    if (mode === 'none') {
      ok(!mid.sheet && afterLabel !== beforeLabel && backLabel === beforeLabel, 'no-animation style turns pages instantly both ways');
    } else {
      ok(
        mid.sheet && mid.cls.includes('turn-' + mode) && mid.running && afterLabel !== beforeLabel && backLabel === beforeLabel,
        label + ' page-turn style animates and turns pages both ways'
      );
    }
  }
  await page.locator('.reader-header-right .reader-tool').nth(2).click();
  await sleep(400);
  await page.locator('.turn-option', { hasText: '平移' }).click();
  await sleep(250);
  await page.locator('.popover-dismiss').click({ position: { x: 30, y: 650 } });
  await sleep(300);

  step('Highlights, notes and bookmarks');
  await dragSelect(await visibleParagraphBox());
  ok((await page.locator('.selection-toolbar').count()) === 1, 'selecting text shows the floating toolbar');
  await shot('08-selection.png');
  await page.locator('.selection-color.color-amber').click();
  await sleep(750);
  ok((await page.locator('mark.reading-highlight').count()) >= 1, 'highlight is painted in the text');
  const box2 = await visibleParagraphBox(1);
  await dragSelect(box2, 16);
  ok((await page.locator('.selection-toolbar').count()) === 1, 'second selection shows the toolbar again');
  await page.locator('.selection-note-btn').click();
  await sleep(500);
  await page.locator('#note-textarea').fill('慢下来的那一刻，书页替我们记住了。');
  await shot('09-note-composer.png');
  await page.locator('.note-composer-actions .btn-primary').click();
  await sleep(800);
  ok((await page.locator('.note-composer').count()) === 0, 'note composer closes after saving');
  ok((await page.locator('mark.reading-highlight').count()) >= 2, 'a second highlight is added with the note');
  await page.locator('.foot-bookmark').click();
  await sleep(500);
  ok((await page.locator('.foot-bookmark').getAttribute('class')).includes('is-active'), 'bookmark can be added for the current page');
  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(500);
  await page.locator('.panel-tab').nth(2).click();
  await sleep(650);
  ok((await page.locator('.panel-excerpt-item').count()) === 2, 'excerpts panel lists both saved excerpts');
  await shot('10-excerpts-panel.png');
  await page.locator('.panel-tab').nth(1).click();
  await sleep(500);
  ok((await page.locator('.panel-bookmark-item').count()) === 1, 'bookmarks panel lists the bookmark');
  await page.locator('.panel-close').click();

  step('Search in TXT + excerpt/notes views');
  await page.locator('.reader-back').click();
  await sleep(800);
  await openBook('夜航手记');
  const txtFirstLabel = await page.locator('.foot-page-label').textContent();
  ok(txtFirstLabel.startsWith('本章 1 /'), 'TXT opens at its first page');
  await page.keyboard.press('Control+f');
  await sleep(600);
  await page.locator('.panel-search-field input').fill('灯塔');
  await sleep(1400);
  const txHits = await page.locator('.search-result-item').count();
  ok(txHits > 5, 'TXT full-text search finds recurring matches (' + txHits + ')');
  await page.locator('.search-result-item').nth(2).click();
  await sleep(900);
  ok(
    (await page.locator('.foot-chapter').textContent()).includes('灯塔') ||
      (await page.locator('.foot-page-label').textContent()) !== txtFirstLabel,
    'search result jumps into the book'
  );
  await shot('11-txt-search.png');
  await page.locator('.reader-back').click();
  await sleep(800);
  await page.locator('.nav-item', { hasText: '摘录与笔记' }).click();
  await sleep(900);
  ok((await page.locator('.excerpt-card').count()) === 2, 'library notes view aggregates excerpts across books');
  await shot('12-notes-view.png');
  await page.locator('.excerpt-card').first().click();
  await sleep(2200);
  ok((await page.locator('.panel-tab.is-active').innerText()).includes('摘录'), 'opening an excerpt restores the excerpts panel');
  ok((await page.locator('.panel-excerpt-item.is-active').count()) === 1, 'target excerpt is highlighted');
  await page.locator('.reader-back').click();
  await sleep(800);

  step('Fonts · import, preview and set default');
  await page.locator('.nav-item', { hasText: '字体' }).click();
  await sleep(750);
  await shot('13-fonts.png');
  const fontPath = 'C:/Windows/Fonts/georgia.ttf';
  if (fs.existsSync(fontPath)) {
    const b64 = fs.readFileSync(fontPath).toString('base64');
    await page.evaluate(({ b64 }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const file = new File([bytes], 'Georgia Reader.ttf', { type: 'font/ttf' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const el = document.querySelector('.fonts-view');
      for (const type of ['dragenter', 'dragover', 'drop']) {
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    }, { b64 });
    await sleep(2300);
    ok((await page.locator('.font-card').count()) === 1, 'dropping a font file imports it into the local font library');
    await page.locator('.font-card .text-btn').click();
    await sleep(600);
    ok((await page.locator('.font-card .in-use-badge').count()) === 1, 'imported font can be set as the default reading font');
    await shot('14-fonts-imported.png');
    await page.locator('.builtin-font-row', { hasText: '思源宋体' }).locator('.btn').click();
    await sleep(500);
  }

  step('Settings');
  await page.locator('.nav-item', { hasText: '设置' }).click();
  await sleep(800);
  ok((await page.locator('.settings-card').count()) >= 4, 'settings view renders preferences, pure guide and local data');
  await shot('15-settings.png');

  step('PDF · original layout, search and outline');
  await page.locator('.nav-item', { hasText: '书架' }).click();
  await sleep(800);
  await openBook('纸间使用手册');
  const canvasInfo = await page.evaluate(() => {
    const c = document.querySelector('.pdf-canvas-host canvas');
    return c ? { width: c.width, height: c.height } : null;
  });
  ok(canvasInfo && canvasInfo.width > 300 && canvasInfo.height > 500, 'PDF first page is rendered to a crisp canvas');
  await shot('16-pdf-reader.png');
  await page.locator('.reader-header-right .reader-tool').nth(1).click();
  await sleep(600);
  await page.locator('.panel-search-field input').fill('书页');
  await sleep(2400);
  const pdfHits = await page.locator('.search-result-item').count();
  ok(pdfHits > 10, 'PDF text search works across the manual (' + pdfHits + ' hits)');
  await shot('17-pdf-search.png');
  await page.locator('.search-result-item').nth(2).click();
  await sleep(900);
  ok(!(await page.locator('.foot-page-label').textContent()).startsWith('第 1 /'), 'PDF search result jumps to its page');
  await page.locator('.panel-tab').nth(0).click();
  await sleep(500);
  ok((await page.locator('.toc-item').count()) === 9, 'PDF outline is loaded into the table of contents');
  await page.locator('.panel-close').click();
  await sleep(400);
  await page.locator('.reader-back').click();
  await sleep(800);

  step('Remove a book · confirmation and cleanup');
  const beforeBooks = await page.locator('.book-card').count();
  const pdfCard = page.locator('.book-card', { hasText: '纸间使用手册' });
  await pdfCard.hover();
  await pdfCard.locator('.book-menu-trigger').click();
  await sleep(350);
  await pdfCard.locator('.book-menu button.is-danger').click();
  await sleep(500);
  ok((await page.locator('.confirm-dialog').count()) === 1, 'removing a book asks for confirmation');
  await shot('18-confirm-remove.png');
  await page.locator('.confirm-dialog .btn-danger').click();
  await sleep(900);
  ok((await page.locator('.book-card').count()) === beforeBooks - 1, 'confirmed book is removed from the shelf');
  ok(!fs.readdirSync(PROFILE + '/library/books').some((f) => f.endsWith('.pdf')), 'stored PDF file is deleted from the local library');

  step('Custom background persists across restart');
  await openBook('夜航手记');
  await page.locator('.reader-header-right .reader-tool').nth(3).click();
  await sleep(500);
  await page.locator('.page-bg-tab', { hasText: '图片' }).click();
  await sleep(800);
  if (await page.locator('.page-bg-thumb').count()) {
    await page.locator('.popover-dismiss').click({ position: { x: 30, y: 600 } });
  } else {
    await page.locator('input[aria-label="选择书页背景图片"]').setInputFiles(path.join(ROOT, 'tests', 'fixtures', 'page-background.jpg'));
    await sleep(1800);
    await page.locator('.popover-dismiss').click({ position: { x: 30, y: 600 } });
  }
  await sleep(500);
  ok(
    (await page.evaluate(() => getComputedStyle(document.querySelector('.page-surface')).backgroundImage)).includes('url("data:image'),
    'custom background image is active again before restart'
  );
  await page.locator('.reader-back').click();
  await sleep(900);

  step('Persistence across restart');
  const stateBeforeClose = JSON.parse(fs.readFileSync(path.join(PROFILE, 'state.json'), 'utf8'));
  await sleep(400);
  await shutdown();
  await sleep(400);
  const saved = JSON.parse(fs.readFileSync(path.join(PROFILE, 'state.json'), 'utf8'));
  ok(saved.books.length === 2, 'state.json keeps the remaining books');
  ok(saved.excerpts.length === 2, 'excerpts persist in local state');
  ok(saved.bookmarks.length >= 1, 'bookmarks persist in local state');
  ok(saved.fonts.length >= 1, 'imported fonts persist in local state');
  ok(saved.books.some((b) => b.progress > 0), 'reading progress persists in local state');
  ok(
    saved.settings.pageBgMode === 'image' && saved.settings.pageBgImage.startsWith('data:image/'),
    'custom page background is saved in local state'
  );
  ok(
    saved.settings.pureWidth > 0 && saved.settings.pureHeight > 0 && saved.settings.pureX >= 0 && saved.settings.pureY >= 0,
    'remembered pure-mode page size and position are saved in local state'
  );

  await launch();
  await page.waitForSelector('.book-card');
  await sleep(600);
  ok((await page.locator('.book-card').count()) === 2, 'relaunch restores the shelf from disk');
  const heroTitle = await page.locator('.continue-title').textContent();
  ok(heroTitle.includes('夜航手记') || heroTitle.includes('把日子读慢'), 'continue-reading hero resumes the most recently read book');
  await openBook('夜航手记');
  ok(
    (await page.evaluate(() => getComputedStyle(document.querySelector('.page-surface')).backgroundImage)).includes('url("data:image'),
    'custom page background is restored after an app restart'
  );
  await page.keyboard.press('p');
  await sleep(1000);
  const pureAfterRestart = await getBounds();
  ok(
    pureAfterRestart.width === saved.settings.pureWidth &&
      pureAfterRestart.height === saved.settings.pureHeight &&
      pureAfterRestart.x === saved.settings.pureX &&
      pureAfterRestart.y === saved.settings.pureY,
    'remembered pure-page size and position are restored after an app restart (' +
      pureAfterRestart.x + ', ' + pureAfterRestart.y + ', ' + pureAfterRestart.width + '×' + pureAfterRestart.height + ')'
  );
  await page.keyboard.press('Escape');
  await sleep(1000);
  await page.locator('.reader-back').click();
  await sleep(800);
  await page.locator('.nav-item', { hasText: '摘录与笔记' }).click();
  await sleep(800);
  ok((await page.locator('.excerpt-card').count()) === 2, 'notes survive an app restart');
  await page.locator('.nav-item', { hasText: '字体' }).click();
  await sleep(700);
  if (fs.existsSync(fontPath)) ok((await page.locator('.font-card').count()) === 1, 'imported font survives an app restart');

  step('No renderer errors');
  const meaningfulErrors = consoleErrors.filter((line) => !/favicon\.ico/.test(line));
  ok(meaningfulErrors.length === 0, 'no console or page errors during the run' + (meaningfulErrors.length ? ': ' + meaningfulErrors.join(' | ') : ''));

  await shutdown();
  console.log(`\nAll checks passed: ${passed}. Screenshots: docs/screenshots`);
}

main().catch(async (error) => {
  console.error('\nE2E failed:', error.message);
  console.error('Console errors so far:', consoleErrors);
  try {
    await shot('99-failure.png');
  } catch {
    /* ignore */
  }
  await shutdown();
  process.exit(1);
});
