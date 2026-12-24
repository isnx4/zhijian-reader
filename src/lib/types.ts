export type BookFormat = 'epub' | 'txt' | 'pdf';

export type AppView = 'library' | 'notes' | 'fonts' | 'settings';

export type ReadingThemeId = 'paper' | 'sepia' | 'moss' | 'night';

export type HighlightColor = 'amber' | 'rose' | 'sage' | 'sky';

export type ReaderTab = 'toc' | 'bookmarks' | 'excerpts' | 'search';

export interface ReadingPosition {
  /** Reflowable books: chapter index (0-based). */
  chapter?: number;
  /** Position inside the chapter, 0..1. */
  chapterProgress?: number;
  /** PDF: physical page number (1-based). */
  pdfPage?: number;
  percent: number;
}

export interface Book {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  originalName: string;
  storedName: string;
  size: number;
  addedAt: number;
  lastOpenedAt?: number;
  cover?: string;
  description?: string;
  isDemo?: boolean;
  chapterCount?: number;
  pageCount?: number;
  progress: number;
  location?: ReadingPosition;
  readingSeconds: number;
}

export interface FontRecord {
  id: string;
  name: string;
  originalName: string;
  ext: string;
  size: number;
  storedName: string;
  addedAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  bookTitle: string;
  label: string;
  chapterTitle?: string;
  anchor: ReadingPosition;
  createdAt: number;
}

export interface Excerpt {
  id: string;
  bookId: string;
  bookTitle: string;
  text: string;
  note: string;
  color: HighlightColor;
  anchor: ReadingPosition;
  /** Reflowable texts: character range inside chapter plain text. */
  chapter?: number;
  start?: number;
  end?: number;
  pdfPage?: number;
  createdAt: number;
  updatedAt?: number;
}

export interface ReaderSettings {
  fontKey: string;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  textAlign: 'justify' | 'left';
  firstLineIndent: boolean;
  theme: ReadingThemeId;
  pageAuto: boolean;
  pageWidth: number;
  pageHeight: number;
  /** Fixed page margins in CSS pixels (left/right and top/bottom). */
  pageMarginX: number;
  pageMarginY: number;
  /** Manga image size, in percent of the original image pixels. */
  comicScale: number;
  /** Custom page (paper) background: theme default, solid colour or image. */
  pageBgMode: PageBgMode;
  pageBgColor: string;
  pageBgImage: string;
  pageBgFit: PageBgFit;
  pageBgDim: number;
  /** Average brightness (0–1) of the chosen background image, used to pick readable ink. */
  pageBgLuma: number;
  /** Last window (= page) size used in pure reading; 0 means not set yet. */
  pureWidth: number;
  pureHeight: number;
  /** Last window position in pure reading; -1 means not set yet. */
  pureX: number;
  pureY: number;
  pageTurn: PageTurnMode;
  pdfFit: 'page' | 'width';
}

export type PageTurnMode = 'slide' | 'vertical' | 'fade' | 'curl' | 'none';
export type PageBgMode = 'theme' | 'solid' | 'image';
export type PageBgFit = 'cover' | 'contain' | 'tile';

export interface ReadingStats {
  readingSeconds: number;
  daily: Record<string, number>;
}

export interface AppState {
  version: 1;
  books: Book[];
  bookmarks: Bookmark[];
  excerpts: Excerpt[];
  fonts: FontRecord[];
  settings: ReaderSettings;
  stats: ReadingStats;
  seededDemo: boolean;
  lastBookId: string | null;
}

export interface PersistedExport {
  data: AppState;
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  fontKey: 'serif',
  fontSize: 19,
  lineHeight: 1.95,
  paragraphSpacing: 0.75,
  textAlign: 'justify',
  firstLineIndent: true,
  theme: 'paper',
  pageAuto: false,
  pageWidth: 760,
  pageHeight: 760,
  pageMarginX: 72,
  pageMarginY: 52,
  comicScale: 70,
  pageBgMode: 'theme',
  pageBgColor: '#EFE5D2',
  pageBgImage: '',
  pageBgFit: 'cover',
  pageBgDim: 25,
  pageBgLuma: 0.5,
  pureWidth: 0,
  pureHeight: 0,
  pureX: -1,
  pureY: -1,
  pageTurn: 'slide',
  pdfFit: 'page',
};

export function createInitialState(): AppState {
  return {
    version: 1,
    books: [],
    bookmarks: [],
    excerpts: [],
    fonts: [],
    settings: { ...DEFAULT_SETTINGS },
    stats: { readingSeconds: 0, daily: {} },
    seededDemo: false,
    lastBookId: null,
  };
}

export interface Chapter {
  id: string;
  title: string;
  html: string;
  text: string;
  /** Original relative href for EPUB internal links. */
  href?: string;
  /** Full-page comic image (set for manga / comic EPUBs). */
  image?: ChapterImage;
  /** XHTML cover page (possibly marked linear="no" in the spine). */
  cover?: boolean;
}

export interface ChapterImage {
  src: string;
  width: number;
  height: number;
  alt?: string;
}

/** Lightweight chapter descriptor available before a chapter is parsed. */
export interface ReflowChapterMeta {
  id: string;
  title: string;
  href?: string;
}

export interface TocEntry {
  title: string;
  chapterIndex: number;
  depth?: number;
}

export interface ReflowContent {
  kind: 'reflow';
  chapters: ReflowChapterMeta[];
  toc: TocEntry[];
  /** Load and sanitise one chapter on demand. */
  loadChapter: (index: number) => Promise<Chapter>;
  /** Extract plain text for search without keeping a chapter's HTML. */
  loadChapterText: (index: number) => Promise<string>;
  /** Optionally warm the next chapter in the background. */
  prefetchChapter?: (index: number) => void;
  /** Revoke object URLs and release caches. */
  dispose?: () => void;
  /** Comic / manga EPUB: each spine item is a page image. */
  comic?: boolean;
  comicDirection?: 'ltr' | 'rtl';
}

export interface PdfOutlineEntry {
  title: string;
  page: number;
  depth: number;
}

export interface PdfContent {
  kind: 'pdf';
  numPages: number;
  title?: string;
  outline: PdfOutlineEntry[];
}

export type BookContent = ReflowContent | PdfContent;

export interface LayoutInfo {
  page: number;
  pageCount: number;
  chapterStarts: number[];
  chapterEnds: number[];
  chapter: number;
  width: number;
  height: number;
  measure: number;
  gap: number;
  stride: number;
}

export interface SearchHit {
  id: string;
  chapterIndex?: number;
  page?: number;
  offset?: number;
  snippetBefore: string;
  match: string;
  snippetAfter: string;
}
