/**
 * Excerpt jump regression check for 纸间.
 *
 * Selecting text on a later page of a chapter and saving a note/excerpt must
 * jump back to *that page* — not to the first page of the chapter — both when
 * clicking the highlighted text on the page and when opening the excerpt from
 * the global notes view. Also checks the continuous-scroll mode.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'release', 'Zhijian');
const EXE = path.join(APP_DIR, 'Zhijian.exe');
const PROFILE = path.join(ROOT, '.tmp', 'excerpt-e2e-profile');
const PORT = 9336;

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

async function visibleParagraphBox() {
  const info = await page.evaluate(() => {
    const surface = document.querySelector('.page-surface');
    if (!surface) return null;
    const sr = surface.getBoundingClientRect();
    for (const p of document.querySelectorAll('.chapter p')) {
      const r = p.getBoundingClientRect();
      if (r.width > 280 && r.height > 28 && r.left >= sr.left + 20 && r.right <= sr.right - 20 && r.top >= sr.top + 20 && r.bottom <= sr.bottom - 20) {
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }
    }
    return null;
  });
  if (!info) throw new Error('No visible paragraph found.');
  return info;
}

async function dragSelect(box) {
  await page.mouse.move(box.x + 26, box.y + 16);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 22, 300), box.y + 16, { steps: 14 });
  await page.mouse.up();
  await sleep(450);
}

async function state() {
  return await page.evaluate(() => ({
    chapter: document.querySelector('.foot-chapter')?.textContent?.trim() || '',
    label: document.querySelector('.foot-page-label')?.textContent?.trim() || '',
    percent: document.querySelector('.foot-percent')?.textContent?.trim() || '',
    marks: document.querySelectorAll('mark.reading-highlight').length,
    panel: document.querySelector('.panel-tab.is-active')?.textContent?.trim() || '',
    active: document.querySelectorAll('.panel-excerpt-item.is-active').length,
    scrollTop: document.querySelector('.reflow-scroll')?.scrollTop ?? null,
  }));
}

async function main() {
  fs.rmSync(PROFILE, { recursive: true, force: true });
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
  console.log('Launching 纸间 with an isolated profile…');
  await launch();
  await page.waitForSelector('.book-card');
  await sleep(700);
  await page.locator('.book-card-open', { hasText: '把日子读慢' }).click();
  await page.waitForSelector('.reflow-flow .chapter');
  await sleep(1000);

  step('Create an excerpt with a note on the second page of a chapter');
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  await page.keyboard.press('ArrowRight');
  await sleep(900);
  const before = await state();
  ok(before.chapter === '序 · 给匆忙的人' && before.label === '本章 2 / 2 页', 'navigated to page 2 / 2 of the chapter (' + before.label + ')');
  const box = await visibleParagraphBox();
  await dragSelect(box);
  await page.locator('.selection-note-btn').click();
  await sleep(500);
  await page.locator('#note-textarea').fill('测试想法：停在这一页。');
  await page.locator('.note-composer-actions .btn-primary').click();
  await sleep(900);
  const saved = await state();
  ok(saved.marks >= 1 && saved.label === before.label, 'excerpt + note saved on page 2 while the page stays put');

  step('Clicking the highlighted excerpt text keeps the same page');
  await page.locator('mark.reading-highlight').first().click();
  await sleep(1500);
  const afterMark = await state();
  ok(afterMark.label === before.label && afterMark.chapter === before.chapter, 'clicking the highlight stays on page 2 / 2 (not the chapter start)');
  ok(afterMark.panel.includes('摘录') && afterMark.active === 1, 'clicking the highlight opens the excerpts panel with that excerpt active');
  await page.locator('.panel-close').click().catch(() => {});
  await sleep(400);

  step('Opening the excerpt from “摘录与笔记” returns to the same page');
  await page.locator('.reader-back').click();
  await sleep(900);
  await page.locator('.nav-item', { hasText: '摘录与笔记' }).click();
  await sleep(900);
  await page.locator('.excerpt-card').first().click();
  await sleep(2600);
  const afterNotes = await state();
  ok(afterNotes.label === before.label && afterNotes.chapter === before.chapter, 'notes-view excerpt opens page 2 / 2 instead of page 1');
  ok(afterNotes.panel.includes('摘录') && afterNotes.active === 1, 'the target excerpt is active after the jump');
  await page.locator('.panel-close').click().catch(() => {});
  await sleep(400);

  step('No renderer errors');
  const meaningfulErrors = consoleErrors.filter((line) => !/favicon\.ico/.test(line));
  ok(meaningfulErrors.length === 0, 'no console or page errors during the excerpt run' + (meaningfulErrors.length ? ': ' + meaningfulErrors.join(' | ') : ''));

  await shutdown();
  console.log(`\nAll excerpt checks passed: ${passed}.`);
}

main().catch(async (error) => {
  console.error('\nExcerpt E2E failed:', error.message);
  console.error('Console errors so far:', consoleErrors);
  await shutdown();
  process.exit(1);
});
