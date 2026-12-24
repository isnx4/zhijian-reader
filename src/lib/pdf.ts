import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PdfOutlineEntry } from './types';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export type PdfDocument = Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> & {
  /** Release the worker and document resources. */
  destroy: () => Promise<void>;
};

export interface PdfMetadata {
  title: string;
  author: string;
  pageCount: number;
  cover?: string;
  description?: string;
}

export async function openPdf(bytes: Uint8Array): Promise<PdfDocument> {
  // pdf.js transfers the buffer to its worker, so always hand it a copy.
  const data = bytes.slice();
  const loadingTask = pdfjsLib.getDocument({ data, useSystemFonts: true });
  const doc = await loadingTask.promise;
  return Object.assign(doc, { destroy: () => loadingTask.destroy() }) as PdfDocument;
}

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
}

async function renderPageToCanvas(
  page: Awaited<ReturnType<PdfDocument['getPage']>>,
  targetWidth: number,
  targetHeight: number,
  dpr: number,
  mode: 'page' | 'width' = 'page'
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const base = page.getViewport({ scale: 1 });
  const scale =
    mode === 'width'
      ? targetWidth / Math.max(1, base.width)
      : Math.min(targetWidth / Math.max(1, base.width), targetHeight / Math.max(1, base.height));
  const viewport = page.getViewport({ scale });
  const cssWidth = Math.max(1, Math.floor(viewport.width));
  const cssHeight = Math.max(1, Math.floor(viewport.height));
  const outputScale = Math.max(1, Math.min(3, dpr || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(cssWidth * outputScale));
  canvas.height = Math.max(1, Math.floor(cssHeight * outputScale));
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('当前环境无法绘制 PDF 页面');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvas,
    canvasContext: ctx,
    viewport,
    transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
    intent: 'display',
  }).promise;
  return { canvas, width: cssWidth, height: cssHeight };
}

export async function extractPdfMeta(bytes: Uint8Array, fallbackTitle = '未命名文档'): Promise<PdfMetadata> {
  const doc = await openPdf(bytes);
  try {
    let info: Record<string, unknown> = {};
    try {
      const metadata = await doc.getMetadata();
      info = (metadata.info || {}) as Record<string, unknown>;
    } catch {
      /* metadata is optional */
    }
    const title = clean(info.Title) || fallbackTitle.replace(/\.pdf$/i, '').trim() || '未命名文档';
    const author = clean(info.Author) || '佚名';
    let cover: string | undefined;
    try {
      const page = await doc.getPage(1);
      const base = page.getViewport({ scale: 1 });
      const width = 440;
      const height = Math.round((width * base.height) / Math.max(1, base.width));
      const { canvas } = await renderPageToCanvas(page, width, height, 1, 'page');
      cover = canvas.toDataURL('image/jpeg', 0.84);
      page.cleanup();
    } catch {
      /* cover is optional */
    }
    return {
      title,
      author,
      pageCount: doc.numPages,
      cover,
    };
  } finally {
    await doc.destroy().catch(() => {});
  }
}

export async function getPdfOutline(doc: PdfDocument): Promise<PdfOutlineEntry[]> {
  let raw: unknown;
  try {
    raw = await doc.getOutline();
  } catch {
    return [];
  }
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const result: PdfOutlineEntry[] = [];

  const resolvePage = async (dest: unknown): Promise<number | null> => {
    let target = dest;
    if (typeof target === 'string') {
      try {
        target = await doc.getDestination(target);
      } catch {
        return null;
      }
    }
    if (!Array.isArray(target) || target.length === 0) return null;
    const first = target[0];
    if (typeof first === 'number') return Math.max(1, Math.min(doc.numPages, first + 1));
    try {
      const index = await doc.getPageIndex(first as never);
      return Math.max(1, Math.min(doc.numPages, index + 1));
    } catch {
      return null;
    }
  };

  const walk = async (items: Array<Record<string, unknown>>, depth: number): Promise<void> => {
    for (const item of items) {
      const title = clean(item.title);
      const page = await resolvePage(item.dest);
      if (title && page !== null) result.push({ title, page, depth: Math.min(4, depth) });
      if (Array.isArray(item.items) && item.items.length) {
        await walk(item.items as Array<Record<string, unknown>>, depth + 1);
      }
    }
  };
  await walk(raw as Array<Record<string, unknown>>, 0);
  return result;
}

export async function renderPdfPage(
  doc: PdfDocument,
  pageNumber: number,
  targetWidth: number,
  targetHeight: number,
  mode: 'page' | 'width' = 'page'
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const page = await doc.getPage(pageNumber);
  try {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return await renderPageToCanvas(page, targetWidth, targetHeight, dpr, mode);
  } finally {
    page.cleanup();
  }
}

export interface PdfTextPage {
  page: number;
  text: string;
}

/**
 * Embedded Chinese fonts sometimes map glyphs to compatibility radicals in
 * PDF text extraction (e.g. U+2EDA instead of 页). Normalise the common ones so
 * full-text search and snippets show the characters readers expect.
 */
function normalizePdfText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/⻚/g, '页')
    .replace(/⻅/g, '见')
    .replace(/⻔/g, '门')
    .replace(/⻓/g, '长')
    .replace(/⻢/g, '马')
    .replace(/⻛/g, '风')
    .replace(/⻥/g, '鱼')
    .replace(/⻦/g, '鸟')
    .replace(/⻩/g, '黄')
    .replace(/⻬/g, '齐')
    .replace(/⻮/g, '齿')
    .replace(/⻰/g, '龙')
    .replace(/\u00a0/g, ' ');
}

export async function getPdfPageText(doc: PdfDocument, pageNumber: number): Promise<string> {
  const page = await doc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    let text = '';
    for (const item of content.items) {
      const record = item as { str?: string; hasEOL?: boolean };
      if (typeof record.str === 'string') text += record.str;
      if (record.hasEOL) text += '\n';
    }
    return normalizePdfText(text).replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
  } finally {
    page.cleanup();
  }
}

export async function searchPdf(
  doc: PdfDocument,
  query: string,
  onProgress?: (done: number, total: number) => void
): Promise<Array<{ page: number; snippetBefore: string; match: string; snippetAfter: string; offset: number }>> {
  const normalized = normalizePdfText(query.trim()).toLowerCase();
  if (!normalized) return [];
  const result: Array<{ page: number; snippetBefore: string; match: string; snippetAfter: string; offset: number }> = [];
  const maxHits = 160;
  for (let page = 1; page <= doc.numPages && result.length < maxHits; page += 1) {
    let text = '';
    try {
      text = await getPdfPageText(doc, page);
    } catch {
      onProgress?.(page, doc.numPages);
      continue;
    }
    const flat = normalizePdfText(text).replace(/\s+/g, ' ');
    const lower = flat.toLowerCase();
    let cursor = 0;
    while (result.length < maxHits) {
      const found = lower.indexOf(normalized, cursor);
      if (found < 0) break;
      result.push({
        page,
        offset: found,
        snippetBefore: flat.slice(Math.max(0, found - 34), found),
        match: flat.slice(found, found + query.trim().length),
        snippetAfter: flat.slice(found + query.trim().length, found + query.trim().length + 48),
      });
      cursor = found + Math.max(1, normalized.length);
    }
    onProgress?.(page, doc.numPages);
  }
  return result;
}
