import {
  DEFAULT_SETTINGS,
  createInitialState,
  type AppState,
  type Book,
  type BookFormat,
  type Bookmark,
  type Excerpt,
  type FontRecord,
  type HighlightColor,
  type ReadingPosition,
  type ReadingThemeId,
  type ReaderSettings,
} from './types';
import { clamp } from './utils';

const FORMATS: BookFormat[] = ['epub', 'txt', 'pdf'];
const THEMES: ReadingThemeId[] = ['paper', 'sepia', 'moss', 'night'];
const COLORS: HighlightColor[] = ['amber', 'rose', 'sage', 'sky'];
const FONT_KEYS = new Set(['serif', 'sans', 'kai', 'georgia']);

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function normalizeSettings(raw: unknown): ReaderSettings {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const fontKeyRaw = str(value.fontKey, DEFAULT_SETTINGS.fontKey);
  const fontKey = FONT_KEYS.has(fontKeyRaw) || /^custom:[a-f0-9-]{36}$/i.test(fontKeyRaw) ? fontKeyRaw : DEFAULT_SETTINGS.fontKey;
  return {
    fontKey,
    fontSize: clamp(Math.round(num(value.fontSize, DEFAULT_SETTINGS.fontSize)), 13, 38),
    lineHeight: clamp(num(value.lineHeight, DEFAULT_SETTINGS.lineHeight), 1.35, 2.5),
    paragraphSpacing: clamp(num(value.paragraphSpacing, DEFAULT_SETTINGS.paragraphSpacing), 0, 2),
    textAlign: value.textAlign === 'left' ? 'left' : 'justify',
    firstLineIndent: typeof value.firstLineIndent === 'boolean' ? value.firstLineIndent : true,
    theme: THEMES.includes(value.theme as ReadingThemeId) ? (value.theme as ReadingThemeId) : 'paper',
    pageAuto: typeof value.pageAuto === 'boolean' ? value.pageAuto : DEFAULT_SETTINGS.pageAuto,
    pageWidth: clamp(Math.round(num(value.pageWidth, DEFAULT_SETTINGS.pageWidth)), 380, 1400),
    pageHeight: clamp(Math.round(num(value.pageHeight, DEFAULT_SETTINGS.pageHeight)), 420, 1400),
    pageMarginX: clamp(Math.round(num(value.pageMarginX, DEFAULT_SETTINGS.pageMarginX)), 0, 160),
    pageMarginY: clamp(Math.round(num(value.pageMarginY, DEFAULT_SETTINGS.pageMarginY)), 0, 120),
    comicScale: clamp(Math.round(num(value.comicScale, DEFAULT_SETTINGS.comicScale)), 20, 300),
    pageBgMode: ['theme', 'solid', 'image'].includes(value.pageBgMode as string)
      ? (value.pageBgMode as ReaderSettings['pageBgMode'])
      : DEFAULT_SETTINGS.pageBgMode,
    pageBgColor:
      typeof value.pageBgColor === 'string' && /^#[0-9a-f]{6}$/i.test(value.pageBgColor)
        ? value.pageBgColor
        : DEFAULT_SETTINGS.pageBgColor,
    pageBgImage:
      typeof value.pageBgImage === 'string' && value.pageBgImage.startsWith('data:image/')
        ? value.pageBgImage
        : '',
    pageBgFit: ['cover', 'contain', 'tile'].includes(value.pageBgFit as string)
      ? (value.pageBgFit as ReaderSettings['pageBgFit'])
      : DEFAULT_SETTINGS.pageBgFit,
    pageBgDim: clamp(Math.round(num(value.pageBgDim, DEFAULT_SETTINGS.pageBgDim)), 0, 80),
    pageBgLuma: clamp(num(value.pageBgLuma, DEFAULT_SETTINGS.pageBgLuma), 0, 1),
    pureWidth: Math.max(0, Math.round(num(value.pureWidth, 0))) || 0,
    pureHeight: Math.max(0, Math.round(num(value.pureHeight, 0))) || 0,
    pureX:
      typeof value.pureX === 'number' && Number.isFinite(value.pureX)
        ? clamp(Math.round(value.pureX), -10000, 10000)
        : -1,
    pureY:
      typeof value.pureY === 'number' && Number.isFinite(value.pureY)
        ? clamp(Math.round(value.pureY), -10000, 10000)
        : -1,
    pageTurn: ['slide', 'vertical', 'fade', 'curl', 'none'].includes(value.pageTurn as string)
      ? (value.pageTurn as ReaderSettings['pageTurn'])
      : DEFAULT_SETTINGS.pageTurn,
    pdfFit: value.pdfFit === 'width' ? 'width' : 'page',
  };
}

function normalizePosition(raw: unknown): ReadingPosition | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const value = raw as Record<string, unknown>;
  const position: ReadingPosition = {
    percent: clamp(num(value.percent, 0), 0, 1),
  };
  if (typeof value.chapter === 'number' && Number.isFinite(value.chapter)) {
    position.chapter = Math.max(0, Math.round(value.chapter));
    position.chapterProgress = clamp(num(value.chapterProgress, 0), 0, 1);
  }
  if (typeof value.pdfPage === 'number' && Number.isFinite(value.pdfPage)) {
    position.pdfPage = Math.max(1, Math.round(value.pdfPage));
  }
  return position;
}

function normalizeBook(raw: unknown): Book | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = str(value.id);
  if (!id) return null;
  const format = FORMATS.includes(value.format as BookFormat) ? (value.format as BookFormat) : null;
  if (!format) return null;
  const originalName = str(value.originalName) || str(value.title) || '未命名书籍';
  return {
    id,
    title: str(value.title, '未命名书籍') || '未命名书籍',
    author: str(value.author, '佚名') || '佚名',
    format,
    originalName,
    storedName: str(value.storedName),
    size: Math.max(0, num(value.size, 0)),
    addedAt: num(value.addedAt, Date.now()),
    lastOpenedAt: typeof value.lastOpenedAt === 'number' ? value.lastOpenedAt : undefined,
    cover: typeof value.cover === 'string' && value.cover ? value.cover : undefined,
    description: typeof value.description === 'string' && value.description ? value.description : undefined,
    isDemo: value.isDemo === true ? true : undefined,
    chapterCount: typeof value.chapterCount === 'number' ? value.chapterCount : undefined,
    pageCount: typeof value.pageCount === 'number' ? value.pageCount : undefined,
    progress: clamp(num(value.progress, 0), 0, 1),
    location: normalizePosition(value.location),
    readingSeconds: Math.max(0, num(value.readingSeconds, 0)),
  };
}

function normalizeBookmark(raw: unknown): Bookmark | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const anchor = normalizePosition(value.anchor);
  if (!str(value.id) || !str(value.bookId) || !anchor) return null;
  return {
    id: str(value.id),
    bookId: str(value.bookId),
    bookTitle: str(value.bookTitle, '未命名书籍'),
    label: str(value.label, '书签'),
    chapterTitle: typeof value.chapterTitle === 'string' ? value.chapterTitle : undefined,
    anchor,
    createdAt: num(value.createdAt, Date.now()),
  };
}

function normalizeExcerpt(raw: unknown): Excerpt | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const anchor = normalizePosition(value.anchor);
  if (!str(value.id) || !str(value.bookId) || !anchor || !str(value.text)) return null;
  return {
    id: str(value.id),
    bookId: str(value.bookId),
    bookTitle: str(value.bookTitle, '未命名书籍'),
    text: str(value.text),
    note: str(value.note),
    color: COLORS.includes(value.color as HighlightColor) ? (value.color as HighlightColor) : 'amber',
    anchor,
    chapter: typeof value.chapter === 'number' ? value.chapter : undefined,
    start: typeof value.start === 'number' ? value.start : undefined,
    end: typeof value.end === 'number' ? value.end : undefined,
    pdfPage: typeof value.pdfPage === 'number' ? value.pdfPage : undefined,
    createdAt: num(value.createdAt, Date.now()),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : undefined,
  };
}

function normalizeFont(raw: unknown): FontRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const id = str(value.id);
  if (!id) return null;
  return {
    id,
    name: str(value.name, '自定义字体'),
    originalName: str(value.originalName, 'font.ttf'),
    ext: str(value.ext, 'ttf'),
    size: Math.max(0, num(value.size, 0)),
    storedName: str(value.storedName),
    addedAt: num(value.addedAt, Date.now()),
  };
}

export function normalizeState(raw: unknown): AppState {
  const base = createInitialState();
  if (!raw || typeof raw !== 'object') return base;
  const value = raw as Record<string, unknown>;
  const books = Array.isArray(value.books)
    ? (value.books.map(normalizeBook).filter(Boolean) as Book[])
    : [];
  const bookIds = new Set(books.map((book) => book.id));
  const bookmarks = Array.isArray(value.bookmarks)
    ? (value.bookmarks.map(normalizeBookmark).filter(Boolean) as Bookmark[]).filter((item) => bookIds.has(item.bookId))
    : [];
  const excerpts = Array.isArray(value.excerpts)
    ? (value.excerpts.map(normalizeExcerpt).filter(Boolean) as Excerpt[]).filter((item) => bookIds.has(item.bookId))
    : [];
  const fonts = Array.isArray(value.fonts)
    ? (value.fonts.map(normalizeFont).filter(Boolean) as FontRecord[])
    : [];
  const statsRaw = value.stats && typeof value.stats === 'object' ? (value.stats as Record<string, unknown>) : {};
  const dailyRaw = statsRaw.daily && typeof statsRaw.daily === 'object' ? (statsRaw.daily as Record<string, unknown>) : {};
  const daily: Record<string, number> = {};
  for (const [key, dayValue] of Object.entries(dailyRaw)) {
    if (typeof dayValue === 'number' && Number.isFinite(dayValue) && dayValue > 0) daily[key] = dayValue;
  }
  const lastBookId = typeof value.lastBookId === 'string' && bookIds.has(value.lastBookId) ? value.lastBookId : null;
  return {
    version: 1,
    books,
    bookmarks,
    excerpts,
    fonts,
    settings: normalizeSettings(value.settings),
    stats: {
      readingSeconds: Math.max(0, num(statsRaw.readingSeconds, 0)),
      daily,
    },
    seededDemo: value.seededDemo === true || books.length > 0,
    lastBookId,
  };
}

export function sortBooks(books: Book[], sort: 'recent' | 'added' | 'title' | 'progress'): Book[] {
  const copy = [...books];
  switch (sort) {
    case 'recent':
      return copy.sort((a, b) => (b.lastOpenedAt || b.addedAt) - (a.lastOpenedAt || a.addedAt));
    case 'title':
      return copy.sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
    case 'progress':
      return copy.sort((a, b) => b.progress - a.progress);
    case 'added':
    default:
      return copy.sort((a, b) => b.addedAt - a.addedAt);
  }
}

export function getContinueBook(books: Book[]): Book | null {
  const opened = books.filter((book) => book.lastOpenedAt).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  return opened[0] || null;
}
