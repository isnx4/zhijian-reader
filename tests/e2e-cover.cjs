/**
 * Cover-page regression check for 纸间.
 *
 * Real z-library / Sigil / EasyPub EPUBs often hide the cover in one of two ways:
 *  1. cover.xhtml wraps the image in inline <svg><image xlink:href="…">;
 *  2. the cover XHTML is marked linear="no" in the spine (named via <guide>).
 * In both cases the cover must be the first readable page and show its image.
 *
 * Uses two tiny synthetic fixtures; run with `npm run test:cover`.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'release', 'Zhijian');
const EXE = path.join(APP_DIR, 'Zhijian.exe');
const PROFILE = path.join(ROOT, '.tmp', 'cover-e2e-profile');
const PORT = 9335;
const FIXTURES = path.join(ROOT, 'tests', 'fixtures');
const BOOKS = [
  { file: 'cover-svg.epub', title: '封面测试 · SVG 封面' },
  { file: 'cover-linear-no.epub', title: '封面测试 · linear=no 封面' },
];

let proc = null;
let browser = null;
let page = null;
let passed = 0;
const consoleErrors = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function ok(condition, message) {
  if (!condition) throw new Error('ASSERT FAILED: ' + message);
  passed += 1;
  console.log('  ✓ ' + message);
}

function step(name) {
  console.log('\n• ' + name);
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
  page = browser.contexts().flatMap((context) => context.pages())[0];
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
  if (proc && proc.pid) spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  proc = null;
  browser = null;
  page = null;
}

async function coverState() {
  return await page.evaluate(() => {
    const chapter = document.querySelector('.chapter');
    const img = chapter?.querySelector('img');
    const rect = img?.getBoundingClientRect();
    const surface = document.querySelector('.page-surface')?.getBoundingClientRect();
    return {
      chapterTitle: document.querySelector('.foot-chapter')?.textContent?.trim() || '',
      label: document.querySelector('.foot-page-label')?.textContent?.trim() || '',
      isCover: Boolean(chapter?.classList.contains('is-cover-chapter')),
      imgCount: chapter?.querySelectorAll('img').length || 0,
      natural: img ? [img.naturalWidth, img.naturalHeight] : null,
      rendered: rect ? [Math.round(rect.width), Math.round(rect.height)] : null,
      maxHeight: img ? getComputedStyle(img).maxHeight : '',
      surface: surface ? [Math.round(surface.width), Math.round(surface.height)] : null,
      text: (chapter?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    };
  });
}

async function importBook(file, title) {
  const b64 = fs.readFileSync(file).toString('base64');
  await page.evaluate(
    ({ b64, name }) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const f = new File([bytes], name, { type: 'application/epub+zip' });
      const dt = new DataTransfer();
      dt.items.add(f);
      const el = document.querySelector('.library-view');
      for (const type of ['dragenter', 'dragover', 'drop']) {
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      }
    },
    { b64, name: path.basename(file) }
  );
  await page.waitForFunction(
    (t) => Array.from(document.querySelectorAll('.book-card-title')).some((el) => el.textContent.includes(t)),
    title,
    { timeout: 60000 }
  );
  await sleep(900);
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
  console.log('Launching 纸间 with an isolated profile…');
  await launch();
  await page.waitForSelector('.book-card');
  await sleep(700);

  step('Import the two cover fixtures and check shelf covers');
  const before = await page.locator('.book-card').count();
  for (const book of BOOKS) await importBook(path.join(FIXTURES, book.file), book.title);
  ok((await page.locator('.book-card').count()) === before + BOOKS.length, 'both cover fixtures are imported');
  const shelfCovers = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.book-card'))
      .filter((card) => /封面测试/.test(card.querySelector('.book-card-title')?.textContent || ''))
      .map((card) => {
        const img = card.querySelector('img');
        return { title: card.querySelector('.book-card-title')?.textContent || '', loaded: Boolean(img && img.naturalWidth > 0) };
      })
  );
  ok(shelfCovers.length === 2 && shelfCovers.every((item) => item.loaded), 'both cover images are rendered on the library shelf');

  step('Cover wrapped in inline SVG (like 蛊真人)');
  await page.locator('.book-card-open', { hasText: 'SVG 封面' }).click();
  await page.waitForSelector('.reflow-flow .chapter', { state: 'attached' });
  await sleep(1200);
  let state = await coverState();
  ok(state.chapterTitle === '封面' && state.isCover, 'SVG-cover book opens on the cover chapter');
  ok(state.imgCount === 1 && state.natural && state.natural[0] === 600 && state.natural[1] === 800, 'inline SVG <image> is lifted into a real <img> (600×800)');
  ok(state.rendered && state.rendered[1] >= 500 && state.rendered[0] <= (state.surface?.[0] || 0), 'cover image is visible and large instead of a blank page (' + state.rendered.join('×') + ')');
  await page.keyboard.press('ArrowRight');
  await sleep(1000);
  const next = await page.evaluate(() => ({
    chapter: document.querySelector('.foot-chapter')?.textContent?.trim() || '',
    cover: document.querySelectorAll('.chapter.is-cover-chapter').length,
    text: (document.querySelector('.chapter')?.textContent || '').replace(/\s+/g, ' ').trim(),
  }));
  ok(next.chapter === '第 1 章' && next.cover === 0 && next.text.includes('第 1 章'), 'next page after the SVG cover is chapter 1');
  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(500);
  ok((await page.locator('.toc-item').count()) === 3 && (await page.locator('.toc-item').first().innerText()).includes('封面'), 'TOC still lists 封面 + chapters and maps correctly');
  await page.locator('.toc-item').first().click();
  await sleep(1000);
  state = await coverState();
  ok(state.isCover && state.imgCount === 1, 'TOC entry 封面 returns to the visible cover page');
  await page.locator('.panel-close').click();
  await sleep(300);
  await page.locator('.reader-back').click();
  await sleep(900);

  step('Cover XHTML marked linear="no" (like 捞尸人)');
  await page.locator('.book-card-open', { hasText: 'linear=no 封面' }).click();
  await page.waitForSelector('.reflow-flow .chapter', { state: 'attached' });
  await sleep(1200);
  state = await coverState();
  ok(state.chapterTitle === '封面' && state.isCover, 'linear="no" cover is kept as the first readable page');
  ok(state.imgCount === 1 && state.natural && state.natural[0] === 600 && state.natural[1] === 800 && state.rendered[1] >= 500, 'linear="no" cover image is visible (' + state.rendered.join('×') + ')');
  await page.keyboard.press('ArrowRight');
  await sleep(1000);
  const nextLinear = await page.evaluate(() => ({
    chapter: document.querySelector('.foot-chapter')?.textContent?.trim() || '',
    cover: document.querySelectorAll('.chapter.is-cover-chapter').length,
    text: (document.querySelector('.chapter')?.textContent || '').replace(/\s+/g, ' ').trim(),
  }));
  ok(nextLinear.chapter === '第 1 章' && nextLinear.cover === 0 && nextLinear.text.includes('第 1 章'), 'after the non-linear cover the first chapter follows');
  await page.locator('.reader-header-right .reader-tool').nth(0).click();
  await sleep(500);
  ok((await page.locator('.toc-item').count()) === 3 && (await page.locator('.toc-item').first().innerText()).includes('封面'), 'the included cover also appears in the TOC');
  await page.locator('.toc-item').nth(1).click();
  await sleep(1000);
  ok((await page.locator('.foot-chapter').innerText()).trim() === '第 1 章', 'TOC jump past the cover lands on chapter 1');
  await page.locator('.panel-close').click();
  await sleep(300);

  step('No renderer errors');
  const meaningfulErrors = consoleErrors.filter((line) => !/favicon\.ico/.test(line));
  ok(meaningfulErrors.length === 0, 'no console or page errors during the cover run' + (meaningfulErrors.length ? ': ' + meaningfulErrors.join(' | ') : ''));

  await shutdown();
  console.log(`\nAll cover checks passed: ${passed}. Fixtures: tests/fixtures/cover-svg.epub, cover-linear-no.epub`);
}

main().catch(async (error) => {
  console.error('\nCover E2E failed:', error.message);
  console.error('Console errors so far:', consoleErrors);
  await shutdown();
  process.exit(1);
});
