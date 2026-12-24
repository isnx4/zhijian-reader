import { extractEpubMeta, shrinkCoverDataUrl } from './epub';
import { extractPdfMeta } from './pdf';
import { decodeTextBuffer, parseTxtBook } from './text';
import type { Book, BookFormat } from './types';
import { prettyFontName } from './fonts';
import type { FontRecord } from './types';

export interface ImportOutcome {
  books: Book[];
  failed: Array<{ name: string; error: string }>;
  duplicates: string[];
}

function formatFromExt(ext: string): BookFormat {
  if (ext === 'epub' || ext === 'pdf' || ext === 'txt') return ext;
  throw new Error('不支持的书籍格式');
}

function cleanTitle(raw: string, fallback: string): string {
  const value = raw.replace(/\s+/g, ' ').replace(/^[《「『]|[》」』]$/g, '').trim();
  return value || fallback;
}

export async function extractBookFromBytes(
  bytes: Uint8Array,
  opts: { format: BookFormat; originalName: string; size?: number }
): Promise<Pick<Book, 'title' | 'author' | 'cover' | 'description' | 'chapterCount' | 'pageCount'>> {
  const fallbackTitle = opts.originalName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名书籍';
  if (opts.format === 'epub') {
    const meta = await extractEpubMeta(bytes, fallbackTitle);
    return {
      title: cleanTitle(meta.title, fallbackTitle),
      author: meta.author || '佚名',
      cover: meta.cover,
      description: meta.description,
      chapterCount: meta.chapterCount,
    };
  }
  if (opts.format === 'pdf') {
    const meta = await extractPdfMeta(bytes, fallbackTitle);
    return {
      title: cleanTitle(meta.title, fallbackTitle),
      author: meta.author || '佚名',
      cover: meta.cover ? await shrinkCoverDataUrl(meta.cover, 520, 760) : undefined,
      pageCount: meta.pageCount,
    };
  }
  const decoded = decodeTextBuffer(bytes);
  if (!decoded.text.trim()) throw new Error('文本内容为空');
  const parsed = parseTxtBook(decoded.text, fallbackTitle);
  return {
    title: cleanTitle(parsed.title, fallbackTitle),
    author: parsed.author || '佚名',
    chapterCount: parsed.chapters.length,
  };
}

interface ImportedStoredFile {
  id: string;
  originalName: string;
  ext: string;
  size: number;
  storedName: string;
}

async function processImportedBooks(
  imported: ImportedStoredFile[],
  existing: Book[],
  opts: { isDemo?: boolean; onProgress?: (done: number, total: number, name: string) => void } = {}
): Promise<ImportOutcome> {
  const result: ImportOutcome = { books: [], failed: [], duplicates: [] };
  const seen = new Set(existing.map((book) => `${book.originalName.toLowerCase()}|${book.size}`));
  for (let i = 0; i < imported.length; i += 1) {
    const file = imported[i];
    opts.onProgress?.(i, imported.length, file.originalName);
    const format = formatFromExt(file.ext);
    const key = `${file.originalName.toLowerCase()}|${file.size}`;
    if (seen.has(key)) {
      result.duplicates.push(file.originalName);
      try {
        await window.zhijian.deleteBook(file.storedName);
      } catch {
        /* ignore */
      }
      continue;
    }
    try {
      const bytes = await window.zhijian.readBook(file.storedName);
      const extracted = await extractBookFromBytes(bytes, {
        format,
        originalName: file.originalName,
        size: file.size,
      });
      const now = Date.now();
      const book: Book = {
        id: file.id,
        ...extracted,
        format,
        originalName: file.originalName,
        storedName: file.storedName,
        size: file.size,
        addedAt: now,
        isDemo: opts.isDemo || undefined,
        progress: 0,
        readingSeconds: 0,
      };
      seen.add(key);
      result.books.push(book);
    } catch (error) {
      try {
        await window.zhijian.deleteBook(file.storedName);
      } catch {
        /* ignore */
      }
      result.failed.push({
        name: file.originalName,
        error: error instanceof Error ? error.message : '无法读取这本书',
      });
    }
  }
  opts.onProgress?.(imported.length, imported.length, '');
  return result;
}

export async function importBooksFromDialog(existing: Book[]): Promise<ImportOutcome | null> {
  const paths = await window.zhijian.pickBooks();
  if (!paths.length) return null;
  const response = await window.zhijian.importBooks(paths);
  const outcome = await processImportedBooks(response.imported, existing);
  outcome.failed.push(...response.failed);
  return outcome;
}

export async function importBooksFromPaths(
  paths: string[],
  existing: Book[],
  opts: { isDemo?: boolean; onProgress?: (done: number, total: number, name: string) => void } = {}
): Promise<ImportOutcome> {
  const response = await window.zhijian.importBooks(paths);
  const outcome = await processImportedBooks(response.imported, existing, opts);
  outcome.failed.push(...response.failed);
  return outcome;
}

export async function importDroppedBookFiles(files: File[], existing: Book[]): Promise<ImportOutcome> {
  const accepted = files.filter((file) => /\.(epub|txt|pdf)$/i.test(file.name));
  const rejected = files
    .filter((file) => !/\.(epub|txt|pdf)$/i.test(file.name))
    .map((file) => ({ name: file.name, error: '仅支持 EPUB、TXT、PDF 格式' }));
  if (!accepted.length) return { books: [], failed: rejected, duplicates: [] };
  const { fileToBase64 } = await import('./native-bridge');
  const payloads = [];
  for (const file of accepted) {
    payloads.push({ name: file.name, dataBase64: await fileToBase64(file) });
  }
  const response = await window.zhijian.importDroppedBooks(payloads);
  const outcome = await processImportedBooks(response.imported, existing);
  outcome.failed.push(...response.failed, ...rejected);
  return outcome;
}

export async function importFontsFromDialog(): Promise<{
  imported: FontRecord[];
  failed: Array<{ name: string; error: string }>;
} | null> {
  const paths = await window.zhijian.pickFonts();
  if (!paths.length) return null;
  const response = await window.zhijian.importFonts(paths);
  const imported: FontRecord[] = response.imported.map((file) => ({
    id: file.id,
    name: prettyFontName(file.originalName),
    originalName: file.originalName,
    ext: file.ext,
    size: file.size,
    storedName: file.storedName,
    addedAt: Date.now(),
  }));
  return { imported, failed: response.failed };
}

export async function importDroppedFontFiles(files: File[]): Promise<{
  imported: FontRecord[];
  failed: Array<{ name: string; error: string }>;
}> {
  const accepted = files.filter((file) => /\.(ttf|otf|woff2?)$/i.test(file.name));
  const failed = files
    .filter((file) => !/\.(ttf|otf|woff2?)$/i.test(file.name))
    .map((file) => ({ name: file.name, error: '仅支持 TTF、OTF、WOFF、WOFF2 字体' }));
  if (!accepted.length) return { imported: [], failed };
  const { fileToBase64 } = await import('./native-bridge');
  const payloads = [];
  for (const file of accepted) payloads.push({ name: file.name, dataBase64: await fileToBase64(file) });
  const response = await window.zhijian.importDroppedFonts(payloads);
  const imported: FontRecord[] = response.imported.map((file) => ({
    id: file.id,
    name: prettyFontName(file.originalName),
    originalName: file.originalName,
    ext: file.ext,
    size: file.size,
    storedName: file.storedName,
    addedAt: Date.now(),
  }));
  return { imported, failed: [...response.failed, ...failed] };
}
