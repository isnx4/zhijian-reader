import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import {
  AlignJustify,
  AlignLeft,
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Expand,
  Highlighter,
  ListTree,
  LoaderCircle,
  Pencil,
  Quote,
  RotateCcw,
  Ruler,
  Search,
  StickyNote,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import WindowControls from './WindowControls';
import NoteComposer, { HIGHLIGHT_COLORS, type NoteDraft } from './NoteComposer';
import type {
  Book,
  BookContent,
  Bookmark as BookmarkType,
  Chapter,
  Excerpt,
  FontRecord,
  HighlightColor,
  LayoutInfo,
  PageTurnMode,
  PdfContent,
  PdfOutlineEntry,
  ReaderSettings,
  ReaderTab,
  ReadingPosition,
  ReadingThemeId,
  ReflowContent,
  SearchHit,
} from '../lib/types';
import { DEFAULT_SETTINGS } from '../lib/types';
import { decodeTextBuffer, parseTxtBook } from '../lib/text';
import { loadEpub } from '../lib/epub';
import { getPdfOutline, openPdf, renderPdfPage, searchPdf, type PdfDocument } from '../lib/pdf';
import { BUILTIN_FONTS, customFontFamily, getFontLabel, getFontStack } from '../lib/fonts';
import { clamp, cx, isEditableTarget, percentLabel, truncate, uid } from '../lib/utils';
import { toast as emitToast } from '../lib/toast';
import { beginWindowDrag } from '../lib/window-drag';
import {
  applyReadingHighlights,
  computeReflowMetrics,
  highlightOverlaps,
  pageForCharOffset,
  readSelection,
  scrollTopForCharOffset,
} from '../lib/reading';

export interface ReaderInitialState {
  anchor: ReadingPosition | null;
  initialTab?: ReaderTab | null;
  focusExcerptId?: string | null;
}

interface ReaderViewProps {
  book: Book;
  fonts: FontRecord[];
  settings: ReaderSettings;
  bookmarks: BookmarkType[];
  excerpts: Excerpt[];
  initialAnchor: ReadingPosition | null;
  initialTab: ReaderTab | null;
  focusExcerptId: string | null;
  onClose: () => void;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  onUpdateBook: (bookId: string, patch: Partial<Book>) => void;
  onSaveBookmark: (bookmark: BookmarkType) => void;
  onDeleteBookmark: (id: string) => void;
  onSaveExcerpt: (excerpt: Excerpt) => void;
  onDeleteExcerpt: (id: string) => void;
  onReadingTime: (bookId: string, seconds: number) => void;
}

interface SelectionState {
  chapterIndex: number;
  start: number;
  end: number;
  text: string;
  rect: DOMRect;
}

const THEMES: Array<{ id: ReadingThemeId; name: string; bg: string; ink: string; accent: string }> = [
  { id: 'paper', name: '素纸', bg: '#F7F2E8', ink: '#2B2A25', accent: '#C25E3B' },
  { id: 'sepia', name: '暖棕', bg: '#EFE2CA', ink: '#433422', accent: '#A8602F' },
  { id: 'moss', name: '松间', bg: '#E3EADF', ink: '#24362C', accent: '#4F7059' },
  { id: 'night', name: '夜墨', bg: '#1C1F21', ink: '#D3CCBE', accent: '#D28A68' },
];

const PAGE_TURN_OPTIONS: Array<{ id: PageTurnMode; label: string; hint: string }> = [
  { id: 'slide', label: '平移', hint: '左右滑动翻页' },
  { id: 'vertical', label: '上下', hint: '上下滚动：滚轮或 ↑ / ↓ 键连续移动（EPUB / TXT）' },
  { id: 'fade', label: '淡入', hint: '旧页淡出，新页淡入' },
  { id: 'curl', label: '仿真', hint: '纸页翻动的 3D 效果' },
  { id: 'none', label: '直接', hint: '不播放翻页动画' },
];

const PDF_OUTLINE_LIMIT = 160;

function hexToRgb(hex: string): [number, number, number] {
  const clean = /^#[0-9a-f]{6}$/i.test(hex) ? hex.slice(1) : 'f7f2e8';
  return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function rgbLuminance(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

const PAGE_INK_LIGHT: CSSProperties = {
  '--rd-ink': '#F0E9DB',
  '--rd-ink-soft': '#CFC6B7',
  '--rd-muted': '#9C9486',
  '--rd-accent': '#E2A184',
  '--rd-line': 'rgba(240, 233, 219, 0.16)',
  '--rd-line-soft': 'rgba(240, 233, 219, 0.08)',
  '--rd-hover': 'rgba(240, 233, 219, 0.07)',
  '--rd-active': 'rgba(226, 161, 132, 0.14)',
  '--rd-selection': 'rgba(226, 161, 132, 0.3)',
} as CSSProperties;

const PAGE_INK_DARK: CSSProperties = {
  '--rd-ink': '#2B2A25',
  '--rd-ink-soft': '#5B564D',
  '--rd-muted': '#8B8172',
  '--rd-accent': '#B65A3A',
  '--rd-line': 'rgba(43, 42, 37, 0.13)',
  '--rd-line-soft': 'rgba(43, 42, 37, 0.07)',
  '--rd-hover': 'rgba(43, 42, 37, 0.06)',
  '--rd-active': 'rgba(182, 90, 58, 0.1)',
  '--rd-selection': 'rgba(182, 90, 58, 0.22)',
} as CSSProperties;

/**
 * Page background is independent of the theme's stage/panels. The text ink is
 * picked from the effective background brightness (after the soft theme-paper
 * veil), so a dark custom colour or image stays readable under any theme.
 */
function pageBackgroundStyle(settings: ReaderSettings): CSSProperties {
  if (settings.pageBgMode === 'theme') return {};
  const theme = THEMES.find((item) => item.id === settings.theme) || THEMES[0];
  const [paperR, paperG, paperB] = hexToRgb(theme.bg);
  const alpha = clamp(settings.pageBgDim / 100, 0, 0.8);
  const veil = `rgba(${paperR}, ${paperG}, ${paperB}, ${alpha})`;
  let ink: CSSProperties;
  let style: CSSProperties;

  if (settings.pageBgMode === 'image' && settings.pageBgImage) {
    const fit = settings.pageBgFit;
    style = {
      backgroundColor: theme.bg,
      backgroundImage: `linear-gradient(${veil}, ${veil}), url("${settings.pageBgImage}")`,
      backgroundSize: fit === 'cover' ? 'auto, cover' : fit === 'contain' ? 'auto, contain' : 'auto, auto',
      backgroundPosition: fit === 'tile' ? 'center, 0 0' : 'center, center',
      backgroundRepeat: fit === 'tile' ? 'no-repeat, repeat' : 'no-repeat, no-repeat',
    };
    const paperLuma = rgbLuminance(paperR, paperG, paperB);
    const effectiveLuma = settings.pageBgLuma * (1 - alpha) + paperLuma * alpha;
    ink = effectiveLuma < 0.47 ? PAGE_INK_LIGHT : PAGE_INK_DARK;
  } else if (settings.pageBgMode === 'solid') {
    const [r, g, b] = hexToRgb(settings.pageBgColor);
    const er = r * (1 - alpha) + paperR * alpha;
    const eg = g * (1 - alpha) + paperG * alpha;
    const eb = b * (1 - alpha) + paperB * alpha;
    style = {
      backgroundColor: settings.pageBgColor,
      backgroundImage: `linear-gradient(${veil}, ${veil})`,
    };
    ink = rgbLuminance(er, eg, eb) < 0.47 ? PAGE_INK_LIGHT : PAGE_INK_DARK;
  } else {
    return {};
  }
  return { ...style, ...ink };
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

/** Shrink a user-picked background to a sane state size and measure its brightness. */
async function preparePageBackground(file: File): Promise<{ dataUrl: string; luma: number }> {
  const raw = await readFileAsDataUrl(file);
  const image = new Image();
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('decode failed'));
    image.src = raw;
  });
  const probe = document.createElement('canvas');
  probe.width = 16;
  probe.height = 16;
  const probeCtx = probe.getContext('2d', { willReadFrequently: true });
  let luma = 0.5;
  if (probeCtx) {
    probeCtx.drawImage(image, 0, 0, 16, 16);
    const pixels = probeCtx.getImageData(0, 0, 16, 16).data;
    let sum = 0;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 16) continue;
      sum += rgbLuminance(pixels[i], pixels[i + 1], pixels[i + 2]);
      count += 1;
    }
    if (count > 0) luma = sum / count;
  }
  const maxSide = 1920;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
  if (scale >= 1 && raw.length <= 900_000) return { dataUrl: raw, luma };
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
  canvas.height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: raw, luma };
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const webp = canvas.toDataURL('image/webp', 0.82);
  const dataUrl = webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.84);
  return { dataUrl, luma };
}

function buildSearchResultLabel(content: BookContent, hit: SearchHit): string {
  if (content.kind === 'pdf') return `第 ${hit.page || 1} 页`;
  return content.chapters[hit.chapterIndex ?? 0]?.title || `第 ${(hit.chapterIndex ?? 0) + 1} 章`;
}

type PendingAnchor =
  | { type: 'first' }
  | { type: 'last' }
  | { type: 'progress'; value: number }
  | { type: 'offset'; offset: number };

/** Work out the chapter and page target for a freshly opened reflowable book. */
function computeStartTarget(
  chapterCount: number,
  anchor: ReadingPosition | null,
  excerpts: Excerpt[],
  focusExcerptId: string | null,
  fallbackPercent: number
): { chapter: number; pending: PendingAnchor } {
  const safeCount = Math.max(1, chapterCount);
  if (focusExcerptId) {
    const excerpt = excerpts.find((item) => item.id === focusExcerptId);
    if (excerpt) {
      const chapter = clamp(excerpt.chapter ?? excerpt.anchor.chapter ?? 0, 0, safeCount - 1);
      if (typeof excerpt.start === 'number') return { chapter, pending: { type: 'offset', offset: excerpt.start } };
      return { chapter, pending: { type: 'progress', value: clamp(excerpt.anchor.chapterProgress ?? 0, 0, 1) } };
    }
  }
  const base = anchor || { percent: clamp(fallbackPercent || 0, 0, 1) };
  if (typeof base.chapter === 'number') {
    return {
      chapter: clamp(base.chapter, 0, safeCount - 1),
      pending: { type: 'progress', value: clamp(base.chapterProgress ?? 0, 0, 1) },
    };
  }
  const pct = clamp(base.percent || 0, 0, 1);
  if (pct >= 0.999) return { chapter: safeCount - 1, pending: { type: 'last' } };
  const raw = pct * safeCount;
  const chapter = Math.min(safeCount - 1, Math.max(0, Math.floor(raw)));
  return { chapter, pending: { type: 'progress', value: clamp(raw - chapter, 0, 1) } };
}

/** Overall progress across a lazy book, weighted by chapter count (not pagination). */
function overallProgressFor(chapterIndex: number, chapterPage: number, chapterPages: number, chapterCount: number): number {
  if (chapterCount <= 0) return 0;
  const within = chapterPages > 1 ? clamp(chapterPage / (chapterPages - 1), 0, 1) : 0;
  if (chapterIndex >= chapterCount - 1 && (chapterPages <= 1 || chapterPage >= chapterPages - 1)) return 1;
  return clamp((chapterIndex + within) / chapterCount, 0, 1);
}

/** Overall progress while a chapter is being read as one vertically scrolled column. */
function overallProgressForScroll(chapterIndex: number, within: number, atBottom: boolean, chapterCount: number): number {
  if (chapterCount <= 0) return 0;
  if (chapterIndex >= chapterCount - 1 && atBottom) return 1;
  return clamp((chapterIndex + clamp(within, 0, 1)) / chapterCount, 0, 1);
}

function comicProgressFor(chapterIndex: number, chapterCount: number): number {
  if (chapterCount <= 1) return 1;
  return clamp(chapterIndex / (chapterCount - 1), 0, 1);
}

export default function ReaderView({
  book,
  fonts,
  settings,
  bookmarks,
  excerpts,
  initialAnchor,
  initialTab,
  focusExcerptId,
  onClose,
  onUpdateSettings,
  onUpdateBook,
  onSaveBookmark,
  onDeleteBookmark,
  onSaveExcerpt,
  onDeleteExcerpt,
  onReadingTime,
}: ReaderViewProps) {
  const [content, setContent] = useState<BookContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [pdfOutline, setPdfOutline] = useState<PdfOutlineEntry[]>([]);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapterPage, setChapterPage] = useState(0);
  const [chapterPages, setChapterPages] = useState(0);
  const [loadedChapter, setLoadedChapter] = useState<{ index: number; chapter: Chapter } | null>(null);
  const [chapterLoading, setChapterLoading] = useState(false);
  const [chapterError, setChapterError] = useState<string | null>(null);
  const [chapterLoadTick, setChapterLoadTick] = useState(0);
  const [sliderPreview, setSliderPreview] = useState<number | null>(null);
  const [turnSheet, setTurnSheet] = useState<{ html: string; dir: 1 | -1; mode: PageTurnMode; nonce: number } | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [scrollEdge, setScrollEdge] = useState({ top: true, bottom: false });
  const [pdfPage, setPdfPage] = useState(1);
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  const [surfaceReady, setSurfaceReady] = useState(false);
  const [contentTick, setContentTick] = useState(0);
  const [fontsTick, setFontsTick] = useState(0);

  const [pure, setPure] = useState(false);
  const [pureHint, setPureHint] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [panelTab, setPanelTab] = useState<ReaderTab | null>(initialTab || null);
  const [typographyOpen, setTypographyOpen] = useState(false);
  const [sizeOpen, setSizeOpen] = useState(false);

  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [noteDraft, setNoteDraft] = useState<NoteDraft | null>(null);
  const [focusedExcerptId, setFocusedExcerptId] = useState<string | null>(focusExcerptId || null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const [searchBusy, setSearchBusy] = useState(false);
  const [searchProgress, setSearchProgress] = useState<{ done: number; total: number } | null>(null);
  const [searchFocusTick, setSearchFocusTick] = useState(0);
  const [activeSearchId, setActiveSearchId] = useState<string | null>(null);
  const [pdfJump, setPdfJump] = useState('');

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const pdfHostRef = useRef<HTMLDivElement>(null);
  const pdfScrollRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const pdfDocRef = useRef<PdfDocument | null>(null);
  const chapterPageRef = useRef(0);
  const chapterPagesRef = useRef(0);
  const chapterProgressRef = useRef(0);
  const chapterIndexRef = useRef(0);
  const loadedChapterIndexRef = useRef(-1);
  const pendingAnchorRef = useRef<PendingAnchor | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const turnSheetRef = useRef<{ html: string; dir: 1 | -1; mode: PageTurnMode; nonce: number } | null>(null);
  const pendingTurnRef = useRef<{ dir: 1 | -1; mode: PageTurnMode; useSheet: boolean; chapterChanged: boolean } | null>(null);
  const settingsRef = useRef(settings);
  const chapterReadyRef = useRef(false);
  const selectionAtMouseDownRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrollProgressRef = useRef(0);
  const scrollProgressUiRef = useRef(0);
  const scrollAtTopRef = useRef(true);
  const scrollAtBottomRef = useRef(false);
  const wheelLockRef = useRef(0);
  const verticalReadingRef = useRef(false);
  const comicViewportRef = useRef<HTMLDivElement>(null);
  const comicWheelLockRef = useRef(0);
  const pdfPageRef = useRef(1);
  const pdfNumPagesRef = useRef(0);
  const layoutRef = useRef<LayoutInfo | null>(null);
  const contentRef = useRef<BookContent | null>(null);
  const excerptsRef = useRef<Excerpt[]>(excerpts);
  const bookmarksRef = useRef<BookmarkType[]>(bookmarks);
  const pureRef = useRef(false);
  const prePureRef = useRef<{ bounds: { x: number; y: number; width: number; height: number } | null; wasMax: boolean } | null>(null);
  const hintTimerRef = useRef<number | null>(null);
  const pdfTokenRef = useRef(0);

  contentRef.current = content;
  excerptsRef.current = excerpts;
  bookmarksRef.current = bookmarks;
  pureRef.current = pure;
  settingsRef.current = settings;
  turnSheetRef.current = turnSheet;

  const fontStack = getFontStack(settings.fontKey, fonts);
  const fontLabel = getFontLabel(settings.fontKey, fonts);
  const isPdf = content?.kind === 'pdf';
  const reflowContent = content?.kind === 'reflow' ? (content as ReflowContent) : null;
  const pdfContent = content?.kind === 'pdf' ? (content as PdfContent) : null;
  const comicMode = Boolean(reflowContent?.comic);
  const comicDirection = reflowContent?.comicDirection || 'ltr';
  const chapterCount = reflowContent?.chapters.length || 0;
  const currentChapterMeta = reflowContent?.chapters[chapterIndex];
  const chapterReady = Boolean(
    reflowContent && loadedChapter && loadedChapter.index === chapterIndex && !chapterLoading && !chapterError
  );
  chapterReadyRef.current = chapterReady;
  const verticalMode = settings.pageTurn === 'vertical' && Boolean(reflowContent) && !comicMode;
  verticalReadingRef.current = verticalMode;
  const listedTurnMode: PageTurnMode = pdfContent && settings.pageTurn === 'vertical' ? 'slide' : settings.pageTurn;
  const reflowMetrics = useMemo(
    () =>
      computeReflowMetrics(
        Math.max(260, surfaceSize.width || 760),
        Math.max(240, surfaceSize.height || 760),
        { x: settings.pageMarginX, y: settings.pageMarginY }
      ),
    [surfaceSize.width, surfaceSize.height, settings.pageMarginX, settings.pageMarginY]
  );
  const currentChapterIndex = reflowContent ? chapterIndex : -1;
  const currentChapterTitle = loadedChapter?.chapter.title || currentChapterMeta?.title || '';
  const comicImage = loadedChapter?.chapter.image;
  const comicOriginalW = comicImage?.width || 0;
  const comicOriginalH = comicImage?.height || 0;
  const comicDisplayW = comicOriginalW > 0 ? Math.round((comicOriginalW * settings.comicScale) / 100) : 0;
  const comicDisplayH = comicOriginalH > 0 ? Math.round((comicOriginalH * settings.comicScale) / 100) : 0;

  const activeOutlineIndex = useMemo(() => {
    if (!pdfContent || pdfContent.outline.length === 0) return -1;
    let best = -1;
    let bestPage = -1;
    for (let i = 0; i < pdfContent.outline.length; i += 1) {
      const item = pdfContent.outline[i];
      if (item.page <= pdfPage && item.page >= bestPage) {
        best = i;
        bestPage = item.page;
      }
    }
    return best;
  }, [pdfContent, pdfPage]);

  const currentChapterLabel = pdfContent
    ? activeOutlineIndex >= 0 && pdfContent.outline[activeOutlineIndex]
      ? pdfContent.outline[activeOutlineIndex].title
      : `PDF · 第 ${pdfPage} 页`
    : currentChapterTitle || (loading ? '正在翻开…' : '');

  const progress = pdfContent
    ? pdfContent.numPages > 1
      ? (pdfPage - 1) / (pdfContent.numPages - 1)
      : 0
    : reflowContent
      ? comicMode
        ? comicProgressFor(chapterIndex, chapterCount)
        : verticalMode
          ? overallProgressForScroll(chapterIndex, scrollProgress, scrollEdge.bottom, chapterCount)
          : overallProgressFor(chapterIndex, chapterPage, chapterPages, chapterCount)
      : 0;

  const currentBookmark = useMemo(() => {
    if (!content) return null;
    if (content.kind === 'pdf') {
      return bookmarks.find((item) => (item.anchor.pdfPage || 1) === pdfPage) || null;
    }
    if (comicMode) {
      return bookmarks.find((item) => item.anchor.chapter === chapterIndex) || null;
    }
    if (verticalMode) {
      return (
        bookmarks.find(
          (item) =>
            item.anchor.chapter === chapterIndex &&
            Math.abs((item.anchor.chapterProgress || 0) - scrollProgress) <= 0.015
        ) || null
      );
    }
    if (chapterPages <= 0) return null;
    return (
      bookmarks.find(
        (item) =>
          item.anchor.chapter === chapterIndex &&
          Math.round((item.anchor.chapterProgress || 0) * Math.max(0, chapterPages - 1)) === chapterPage
      ) || null
    );
  }, [bookmarks, content, chapterIndex, chapterPage, chapterPages, pdfPage, verticalMode, scrollProgress, comicMode]);

  /* ------------------------------------------------------------------ */
  /* Loading a book                                                      */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    let cancelled = false;
    let openedContent: ReflowContent | null = null;
    setLoading(true);
    setLoadError(null);
    setContent(null);
    setPdfError(null);
    setPdfBusy(false);
    setPdfOutline([]);
    layoutRef.current = null;
    pendingAnchorRef.current = null;
    pendingTurnRef.current = null;
    setTurnSheet(null);
    chapterIndexRef.current = 0;
    loadedChapterIndexRef.current = -1;
    chapterPageRef.current = 0;
    chapterPagesRef.current = 0;
    chapterProgressRef.current = 0;
    setChapterIndex(0);
    setChapterPage(0);
    setChapterPages(0);
    setLoadedChapter(null);
    setChapterLoading(false);
    setChapterError(null);
    setSliderPreview(null);

    const startReflow = (next: ReflowContent) => {
      openedContent = next;
      const start = computeStartTarget(
        next.chapters.length,
        initialAnchor || book.location || null,
        excerptsRef.current,
        focusExcerptId,
        book.progress
      );
      pendingAnchorRef.current = start.pending;
      chapterIndexRef.current = start.chapter;
      loadedChapterIndexRef.current = -1;
      setChapterIndex(start.chapter);
      setContent(next);
      setLoading(false);
    };

    const load = async () => {
      try {
        const bytes = await window.zhijian.readBook(book.storedName);
        if (cancelled) return;

        if (book.format === 'epub') {
          const parsed = await loadEpub(bytes, book.originalName);
          if (cancelled) {
            parsed.content.dispose?.();
            return;
          }
          startReflow(parsed.content);
          return;
        }

        if (book.format === 'txt') {
          const decoded = decodeTextBuffer(bytes);
          const parsed = parseTxtBook(decoded.text, book.originalName);
          const fullChapters = parsed.chapters;
          const next: ReflowContent = {
            kind: 'reflow',
            chapters: fullChapters.map(({ id, title, href }) => ({ id, title, href })),
            toc: parsed.toc,
            loadChapter: async (index: number) => fullChapters[index],
            loadChapterText: async (index: number) => fullChapters[index]?.text || '',
          };
          if (!cancelled) {
            startReflow(next);
          }
          return;
        }

        const doc = await openPdf(bytes);
        if (cancelled) {
          await doc.destroy().catch(() => {});
          return;
        }
        pdfDocRef.current = doc;
        pdfNumPagesRef.current = doc.numPages;
        const outline = await getPdfOutline(doc);
        if (cancelled) return;
        const startPos: ReadingPosition | null = initialAnchor || book.location || null;
        let target = 1;
        if (startPos && typeof startPos.pdfPage === 'number' && startPos.pdfPage > 0) {
          target = clamp(Math.round(startPos.pdfPage), 1, doc.numPages);
        } else {
          const pct = startPos?.percent ?? book.progress ?? 0;
          target = clamp(1 + Math.round(pct * Math.max(0, doc.numPages - 1)), 1, doc.numPages);
        }
        pdfPageRef.current = target;
        setPdfPage(target);
        setPdfOutline(outline);
        setContent({ kind: 'pdf', numPages: doc.numPages, outline, title: book.title });
        setLoading(false);
      } catch (error) {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : '无法打开这本书。');
        setLoading(false);
      }
    };
    void load();

    return () => {
      cancelled = true;
      openedContent?.dispose?.();
      if (pdfDocRef.current) {
        pdfDocRef.current.destroy().catch(() => {});
        pdfDocRef.current = null;
      }
      pdfNumPagesRef.current = 0;
    };
    // initialAnchor / book.location are intentionally read only when loading a book.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book.id, book.storedName, book.originalName, book.format, reloadTick]);

  /* ------------------------------------------------------------------ */
  /* Load only the current chapter (EPUB / TXT)                          */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    if (!reflowContent) return;
    let cancelled = false;
    let prefetchTimer = 0;
    loadedChapterIndexRef.current = -1;
    chapterPagesRef.current = 0;
    setChapterLoading(true);
    setChapterError(null);
    reflowContent
      .loadChapter(chapterIndex)
      .then((chapter) => {
        if (cancelled) return;
        loadedChapterIndexRef.current = chapterIndex;
        setLoadedChapter({ index: chapterIndex, chapter });
        setChapterLoading(false);
        if (chapterIndex + 1 < reflowContent.chapters.length) {
          prefetchTimer = window.setTimeout(() => {
            if (!cancelled) reflowContent.prefetchChapter?.(chapterIndex + 1);
          }, 100);
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setChapterError(error instanceof Error ? error.message : '这一章没能加载。');
        setChapterLoading(false);
      });
    return () => {
      cancelled = true;
      if (prefetchTimer) window.clearTimeout(prefetchTimer);
    };
  }, [reflowContent, chapterIndex, chapterLoadTick]);

  /**
   * Read the scroll position of the continuous ("上下") layout. Called from
   * the scroll event and after programmatic jumps; the React state is only
   * updated when the percentage actually moves so scrolling stays light.
   */
  const updateScrollMetrics = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const top = el.scrollTop <= 2;
    const bottom = max <= 2 || el.scrollTop >= max - 2;
    const within = max <= 0 ? 0 : bottom ? 1 : clamp(el.scrollTop / max, 0, 1);
    scrollProgressRef.current = within;
    chapterProgressRef.current = within;
    scrollAtTopRef.current = top;
    scrollAtBottomRef.current = bottom;
    setScrollEdge((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
    if (Math.abs(within - scrollProgressUiRef.current) > 0.003) {
      scrollProgressUiRef.current = within;
      setScrollProgress(within);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Page surface measurement                                            */
  /* ------------------------------------------------------------------ */
  const computeSurface = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    if (cw <= 0 || ch <= 0) return;
    let width: number;
    let height: number;
    if (pureRef.current) {
      width = cw;
      height = ch;
    } else {
      const availW = Math.max(260, cw - 56);
      const availH = Math.max(240, ch - 40);
      if (settings.pageAuto) {
        width = availW;
        height = availH;
      } else {
        width = Math.min(settings.pageWidth, availW);
        height = Math.min(settings.pageHeight, availH);
      }
    }
    width = Math.max(260, Math.floor(width));
    height = Math.max(240, Math.floor(height));
    setSurfaceSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    setSurfaceReady(true);
  }, [settings.pageAuto, settings.pageWidth, settings.pageHeight]);

  useEffect(() => {
    computeSurface();
    const stage = stageRef.current;
    if (!stage) return;
    const observer = new ResizeObserver(() => computeSurface());
    observer.observe(stage);
    window.addEventListener('resize', computeSurface);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', computeSurface);
    };
  }, [computeSurface, pure]);

  useEffect(() => {
    let alive = true;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready
        .then(() => {
          if (alive) setFontsTick((value) => value + 1);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [settings.fontKey, fonts]);

  /* ------------------------------------------------------------------ */
  /* Reflow pagination — only the current chapter is laid out            */
  /* ------------------------------------------------------------------ */
  useLayoutEffect(() => {
    if (
      loading ||
      loadError ||
      !reflowContent ||
      verticalMode ||
      !surfaceReady ||
      chapterLoading ||
      chapterError ||
      !loadedChapter ||
      loadedChapter.index !== chapterIndex ||
      surfaceSize.width <= 0
    ) return;
    const flow = flowRef.current;
    if (!flow) return;
    const { width, height } = surfaceSize;
    const metrics = computeReflowMetrics(width, height, { x: settings.pageMarginX, y: settings.pageMarginY });
    const scrollWidth = flow.scrollWidth;
    const pageCount = Math.max(1, Math.ceil((scrollWidth + metrics.gap - 2) / metrics.stride));
    const nextLayout: LayoutInfo = {
      page: 0,
      pageCount,
      chapterStarts: [0],
      chapterEnds: [pageCount],
      chapter: 0,
      width,
      height,
      measure: metrics.measure,
      gap: metrics.gap,
      stride: metrics.stride,
    };

    const pending = pendingAnchorRef.current;
    let target = Math.round(clamp(chapterProgressRef.current, 0, 1) * Math.max(0, pageCount - 1));
    if (pending) {
      if (pending.type === 'first') target = 0;
      else if (pending.type === 'last') target = pageCount - 1;
      else if (pending.type === 'progress') {
        target = Math.round(clamp(pending.value, 0, 1) * Math.max(0, pageCount - 1));
      } else {
        const found = pageForCharOffset(flow, nextLayout, chapterIndex, pending.offset);
        if (found !== null) target = found;
      }
      pendingAnchorRef.current = null;
    }
    target = clamp(target, 0, pageCount - 1);
    nextLayout.page = target;
    layoutRef.current = nextLayout;
    chapterPagesRef.current = pageCount;
    chapterPageRef.current = target;
    chapterProgressRef.current = pageCount > 1 ? target / (pageCount - 1) : 0;
    setChapterPages(pageCount);
    setChapterPage(target);
  }, [
    reflowContent,
    loading,
    loadError,
    loadedChapter,
    chapterIndex,
    chapterLoading,
    chapterError,
    surfaceReady,
    surfaceSize.width,
    surfaceSize.height,
    settings.fontSize,
    settings.lineHeight,
    settings.paragraphSpacing,
    settings.textAlign,
    settings.firstLineIndent,
    settings.fontKey,
    settings.pageMarginX,
    settings.pageMarginY,
    settings.pageTurn,
    contentTick,
    fontsTick,
  ]);

  /* ------------------------------------------------------------------ */
  /* Vertical (continuous) reading — "上下" mode                         */
  /* ------------------------------------------------------------------ */
  useLayoutEffect(() => {
    if (
      !verticalMode ||
      !reflowContent ||
      loading ||
      loadError ||
      !chapterReady ||
      !loadedChapter ||
      loadedChapter.index !== chapterIndex
    ) return;
    const el = scrollRef.current;
    const inner = flowRef.current;
    if (!el || !inner) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const pending = pendingAnchorRef.current;
    let target = clamp(chapterProgressRef.current, 0, 1) * max;
    if (pending) {
      if (pending.type === 'offset') {
        const found = scrollTopForCharOffset(inner, chapterIndex, pending.offset, el);
        if (found !== null) target = found;
      } else if (pending.type === 'last') {
        target = max;
      } else if (pending.type === 'first') {
        target = 0;
      } else {
        target = clamp(pending.value, 0, 1) * max;
      }
      pendingAnchorRef.current = null;
    }
    el.scrollTop = clamp(target, 0, max);
    updateScrollMetrics();
  }, [
    verticalMode,
    reflowContent,
    loading,
    loadError,
    chapterReady,
    loadedChapter,
    chapterIndex,
    surfaceSize.width,
    surfaceSize.height,
    settings.fontSize,
    settings.lineHeight,
    settings.paragraphSpacing,
    settings.textAlign,
    settings.firstLineIndent,
    settings.fontKey,
    settings.pageMarginX,
    settings.pageMarginY,
    contentTick,
    fontsTick,
  ]);

  /* ------------------------------------------------------------------ */
  /* Comic pages — start each new image from the top (right edge for RTL) */
  /* ------------------------------------------------------------------ */
  useLayoutEffect(() => {
    if (!comicMode || !chapterReady || !reflowContent) return;
    const viewport = comicViewportRef.current;
    if (!viewport) return;
    viewport.scrollTop = 0;
    viewport.scrollLeft = comicDirection === 'rtl' ? Math.max(0, viewport.scrollWidth - viewport.clientWidth) : 0;
  }, [comicMode, chapterReady, loadedChapter, chapterIndex, comicDirection]);

  /* ------------------------------------------------------------------ */
  /* Page-turn transitions (slide / vertical / fade / 3D curl)           */
  /* ------------------------------------------------------------------ */
  useLayoutEffect(() => {
    const pending = pendingTurnRef.current;
    if (!pending) return;
    if (!(pdfContent || chapterReady)) return;
    pendingTurnRef.current = null;
    if (pending.mode === 'none') {
      setTurnSheet(null);
      return;
    }
    if (pending.useSheet) {
      const sheet = sheetRef.current;
      if (sheet) {
        const nonce = turnSheetRef.current?.nonce ?? 0;
        sheet.classList.remove('is-running');
        void sheet.offsetWidth;
        sheet.classList.add('is-running');
        window.setTimeout(() => {
          setTurnSheet((current) => (current && current.nonce === nonce ? null : current));
        }, 640);
        return;
      }
    }
    const surface = surfaceRef.current;
    if (!surface) return;
    const modes: PageTurnMode[] = ['slide', 'vertical', 'fade', 'curl'];
    for (const m of modes) {
      surface.classList.remove(`page-fallback-turn-${m}-next`, `page-fallback-turn-${m}-prev`);
    }
    const cls = `page-fallback-turn-${pending.mode}-${pending.dir > 0 ? 'next' : 'prev'}`;
    void surface.offsetWidth;
    surface.classList.add(cls);
    window.setTimeout(() => surface.classList.remove(cls), 560);
  }, [pdfContent, chapterReady, chapterIndex, chapterPage, pdfPage]);

  useEffect(() => {
    if (chapterError) {
      pendingTurnRef.current = null;
      setTurnSheet(null);
    }
  }, [chapterError]);

  /* ------------------------------------------------------------------ */
  /* PDF rendering                                                       */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    if (loading || loadError || !pdfContent || !surfaceReady || surfaceSize.width <= 0) return;
    const doc = pdfDocRef.current;
    const host = pdfHostRef.current;
    if (!doc || !host) return;
    const token = ++pdfTokenRef.current;
    let cancelled = false;
    setPdfBusy(true);
    setPdfError(null);
    renderPdfPage(doc, pdfPage, surfaceSize.width, surfaceSize.height, settings.pdfFit)
      .then(({ canvas }) => {
        if (cancelled || token !== pdfTokenRef.current) return;
        host.replaceChildren(canvas);
        setPdfBusy(false);
        if (pdfScrollRef.current) pdfScrollRef.current.scrollTop = 0;
      })
      .catch((error) => {
        if (cancelled || token !== pdfTokenRef.current) return;
        setPdfBusy(false);
        setPdfError(error instanceof Error ? error.message : 'PDF 页面渲染失败');
      });
    return () => {
      cancelled = true;
    };
  }, [pdfContent, loading, loadError, pdfPage, surfaceSize.width, surfaceSize.height, settings.pdfFit, surfaceReady, reloadTick]);

  /* ------------------------------------------------------------------ */
  /* Save reading position                                               */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    if (loading || loadError || !content) return;
    if (content.kind === 'reflow') {
      if (verticalMode) return;
      if (comicMode) {
        if (!chapterReady) return;
        const percent = comicProgressFor(chapterIndex, chapterCount);
        onUpdateBook(book.id, {
          progress: percent,
          location: { chapter: chapterIndex, chapterProgress: 0, percent },
          lastOpenedAt: Date.now(),
        });
        return;
      }
      if (!loadedChapter || loadedChapter.index !== chapterIndex || chapterPages <= 0) return;
      const within = chapterPages > 1 ? chapterPage / (chapterPages - 1) : 0;
      const percent = overallProgressFor(chapterIndex, chapterPage, chapterPages, chapterCount);
      const anchor: ReadingPosition = { chapter: chapterIndex, chapterProgress: within, percent };
      chapterProgressRef.current = within;
      onUpdateBook(book.id, { progress: anchor.percent, location: anchor, lastOpenedAt: Date.now() });
    } else {
      const percent = content.numPages > 1 ? (pdfPage - 1) / (content.numPages - 1) : 0;
      onUpdateBook(book.id, {
        progress: percent,
        location: { pdfPage, percent },
        lastOpenedAt: Date.now(),
      });
    }
  }, [
    content,
    loading,
    loadError,
    loadedChapter,
    chapterIndex,
    chapterPage,
    chapterPages,
    chapterCount,
    pdfPage,
    verticalMode,
    comicMode,
    book.id,
    onUpdateBook,
  ]);

  // Scrolling produces many intermediate positions; flush the reading
  // position once the reader pauses instead of writing state every frame.
  useEffect(() => {
    if (!verticalMode || !reflowContent || loading || loadError || !chapterReady) return;
    const timer = window.setTimeout(() => {
      const within = clamp(scrollProgressRef.current, 0, 1);
      const percent = overallProgressForScroll(chapterIndex, within, scrollAtBottomRef.current, chapterCount);
      onUpdateBook(book.id, {
        progress: percent,
        location: { chapter: chapterIndex, chapterProgress: within, percent },
        lastOpenedAt: Date.now(),
      });
    }, 380);
    return () => window.clearTimeout(timer);
  }, [
    verticalMode,
    reflowContent,
    loading,
    loadError,
    chapterReady,
    chapterIndex,
    chapterCount,
    scrollProgress,
    scrollEdge.bottom,
    book.id,
    onUpdateBook,
  ]);

  /* ------------------------------------------------------------------ */
  /* Reading time                                                        */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    let start = Date.now();
    const flush = () => {
      const now = Date.now();
      const seconds = Math.round((now - start) / 1000);
      start = now;
      if (seconds > 0) onReadingTime(book.id, seconds);
    };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') flush();
      else start = Date.now();
    }, 15_000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
      else start = Date.now();
    };
    const onUnload = () => flush();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onUnload);
      flush();
      if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    };
  }, [book.id, onReadingTime]);

  /* ------------------------------------------------------------------ */
  /* Fullscreen events                                                   */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    let alive = true;
    window.zhijian
      .getFullscreen()
      .then((value) => {
        if (alive) setIsFullscreen(value);
      })
      .catch(() => {});
    const off = window.zhijian.onFullscreen((value) => setIsFullscreen(value));
    return () => {
      alive = false;
      off();
    };
  }, []);

  /* ------------------------------------------------------------------ */
  /* Selection + excerpts                                                */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    setSelection(null);
    setActiveSearchId(null);
  }, [chapterPage, chapterIndex, pdfPage, panelTab, pure, settings.pageTurn]);

  useEffect(() => {
    setSliderPreview(null);
  }, [chapterIndex, chapterPage, pdfPage]);

  useEffect(() => {
    if (!reflowContent || loading || !loadedChapter || loadedChapter.index !== chapterIndex || !flowRef.current) return;
    applyReadingHighlights(flowRef.current, excerpts);
  }, [reflowContent, loading, loadedChapter, chapterIndex, excerpts, contentTick, verticalMode]);

  useEffect(() => {
    if (!focusedExcerptId || panelTab !== 'excerpts') return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`excerpt-${focusedExcerptId}`);
      el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusedExcerptId, panelTab]);

  const clearNativeSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      /* ignore */
    }
  };

  /* ------------------------------------------------------------------ */
  /* Search                                                              */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    if (panelTab !== 'search') return;
    if (comicMode) {
      setSearchHits([]);
      setSearchBusy(false);
      setSearchProgress(null);
      return;
    }
    const query = searchQuery.trim();
    if (!query) {
      setSearchHits([]);
      setSearchBusy(false);
      setSearchProgress(null);
      return;
    }
    let cancelled = false;
    setSearchBusy(true);
    setSearchProgress(null);
    const timer = window.setTimeout(async () => {
      try {
        if (reflowContent) {
          const needle = query.toLocaleLowerCase();
          const total = reflowContent.chapters.length;
          const hits: SearchHit[] = [];
          for (let index = 0; index < total && hits.length < 120; index += 1) {
            if (cancelled) return;
            let text = '';
            try {
              text = await reflowContent.loadChapterText(index);
            } catch {
              text = '';
            }
            if (cancelled) return;
            const lower = text.toLocaleLowerCase();
            let cursor = 0;
            while (hits.length < 120) {
              const found = lower.indexOf(needle, cursor);
              if (found < 0) break;
              hits.push({
                id: `reflow-${index}-${found}`,
                chapterIndex: index,
                offset: found,
                snippetBefore: text.slice(Math.max(0, found - 32), found).replace(/\s+/g, ' '),
                match: text.slice(found, found + needle.length),
                snippetAfter: text
                  .slice(found + needle.length, found + needle.length + 44)
                  .replace(/\s+/g, ' '),
              });
              cursor = found + Math.max(1, needle.length);
            }
            if (index % 6 === 5 || index === total - 1 || hits.length >= 120) {
              if (!cancelled) setSearchProgress({ done: index + 1, total });
              await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
            }
          }
          if (!cancelled) {
            setSearchHits(hits);
            setSearchBusy(false);
            setSearchProgress(null);
          }
        } else if (pdfContent && pdfDocRef.current) {
          const hits = await searchPdf(pdfDocRef.current, query, (done, total) => {
            if (!cancelled) setSearchProgress({ done, total });
          });
          if (!cancelled) {
            setSearchHits(
              hits.map((hit, index) => ({
                id: `pdf-${hit.page}-${index}`,
                page: hit.page,
                offset: hit.offset,
                snippetBefore: hit.snippetBefore,
                match: hit.match,
                snippetAfter: hit.snippetAfter,
              }))
            );
            setSearchBusy(false);
          }
        }
      } catch (error) {
        if (!cancelled) {
          setSearchBusy(false);
          emitToast(error instanceof Error ? error.message : '搜索时出了点问题。', 'error');
        }
      }
    }, 240);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchQuery, panelTab, reflowContent, pdfContent, comicMode]);

  useEffect(() => {
    if (panelTab !== 'search') return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 70);
    return () => window.clearTimeout(timer);
  }, [panelTab, searchFocusTick]);

  /* ------------------------------------------------------------------ */
  /* Navigation                                                          */
  /* ------------------------------------------------------------------ */
  const captureTurnSnapshot = (dir: 1 | -1, mode: PageTurnMode): boolean => {
    const surface = surfaceRef.current;
    if (!surface) return false;
    const clone = surface.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll('.pure-hint, .page-turn-sheet, .chapter-loading, .reader-error, .selection-toolbar')
      .forEach((el) => el.remove());
    const html = clone.innerHTML;
    if (!html.trim()) return false;
    setTurnSheet({ html, dir, mode, nonce: Date.now() });
    return true;
  };

  /**
   * Queue a page-turn transition. For reflowable pages the current page is
   * snapshotted before the page state changes, then animated away over the
   * newly rendered page. PDF uses a light entrance animation instead.
   */
  const queueTurn = (dir: 1 | -1) => {
    const rawMode = settingsRef.current.pageTurn;
    // "vertical" is a continuous scrolling layout for EPUB/TXT, not a page
    // animation. For PDF (which keeps its original page layout) it falls back
    // to a gentle horizontal page animation.
    const mode: PageTurnMode =
      rawMode === 'vertical' ? (contentRef.current?.kind === 'pdf' ? 'slide' : 'none') : rawMode;
    if (mode === 'none') {
      pendingTurnRef.current = null;
      setTurnSheet(null);
      return;
    }
    const useSheet =
      contentRef.current?.kind === 'reflow' && chapterReadyRef.current
        ? captureTurnSnapshot(dir, mode)
        : false;
    pendingTurnRef.current = { dir, mode, useSheet, chapterChanged: false };
  };

  const goToPdfPage = useCallback((next: number) => {
    const count = pdfNumPagesRef.current;
    if (!count) return;
    const target = clamp(Math.round(next), 1, count);
    const previous = pdfPageRef.current;
    if (target === previous) return;
    queueTurn(target > previous ? 1 : -1);
    pdfPageRef.current = target;
    setPdfPage(target);
    setSelection(null);
  }, []);

  const goToChapterPage = useCallback((next: number) => {
    const pages = chapterPagesRef.current;
    if (pages <= 0) return;
    const target = clamp(Math.round(next), 0, pages - 1);
    const previous = chapterPageRef.current;
    if (target === previous) return;
    queueTurn(target > previous ? 1 : -1);
    chapterPageRef.current = target;
    chapterProgressRef.current = pages > 1 ? target / (pages - 1) : 0;
    setChapterPage(target);
    setSelection(null);
  }, []);

  const goToChapter = useCallback(
    (index: number, pending: PendingAnchor = { type: 'first' }) => {
      const current = contentRef.current;
      if (!current || current.kind !== 'reflow') return;
      const count = current.chapters.length;
      if (count <= 0) return;
      const targetChapter = clamp(Math.round(index), 0, count - 1);
      const sameChapter = targetChapter === chapterIndexRef.current;
      if (current.comic) {
        if (sameChapter && loadedChapterIndexRef.current === targetChapter) return;
        pendingAnchorRef.current = null;
        chapterIndexRef.current = targetChapter;
        loadedChapterIndexRef.current = -1;
        chapterPagesRef.current = 0;
        chapterPageRef.current = 0;
        chapterProgressRef.current = 0;
        setChapterPages(0);
        setChapterPage(0);
        setSelection(null);
        if (sameChapter) setChapterLoadTick((value) => value + 1);
        else setChapterIndex(targetChapter);
        return;
      }
      const isVertical = settingsRef.current.pageTurn === 'vertical';
      if (sameChapter && loadedChapterIndexRef.current === targetChapter && (chapterPagesRef.current > 0 || isVertical)) {
        if (isVertical) {
          const el = scrollRef.current;
          if (!el) {
            pendingAnchorRef.current = pending;
            setChapterLoadTick((value) => value + 1);
            return;
          }
          const max = Math.max(0, el.scrollHeight - el.clientHeight);
          let target = clamp(scrollProgressRef.current, 0, 1) * max;
          if (pending.type === 'last') target = max;
          else if (pending.type === 'first') target = 0;
          else if (pending.type === 'progress') target = clamp(pending.value, 0, 1) * max;
          else if (pending.type === 'offset') {
            const inner = flowRef.current;
            if (inner) {
              const found = scrollTopForCharOffset(inner, targetChapter, pending.offset, el);
              if (found !== null) target = found;
            }
          }
          el.scrollTop = clamp(target, 0, max);
          updateScrollMetrics();
          return;
        }
        const pages = chapterPagesRef.current;
        let target = 0;
        if (pending.type === 'last') target = pages - 1;
        else if (pending.type === 'progress') {
          target = Math.round(clamp(pending.value, 0, 1) * Math.max(0, pages - 1));
        } else if (pending.type === 'offset') {
          const flow = flowRef.current;
          const currentLayout = layoutRef.current;
          if (flow && currentLayout) {
            const found = pageForCharOffset(flow, currentLayout, targetChapter, pending.offset);
            if (found !== null) target = found;
          }
        }
        goToChapterPage(target);
        return;
      }
      queueTurn(targetChapter > chapterIndexRef.current ? 1 : -1);
      pendingAnchorRef.current = pending;
      chapterIndexRef.current = targetChapter;
      loadedChapterIndexRef.current = -1;
      chapterPagesRef.current = 0;
      chapterPageRef.current = 0;
      chapterProgressRef.current = 0;
      setChapterPages(0);
      setChapterPage(0);
      setSelection(null);
      if (sameChapter) setChapterLoadTick((value) => value + 1);
      else setChapterIndex(targetChapter);
    },
    [goToChapterPage]
  );

  const scrollScreen = (direction: 1 | -1) => {
    const current = contentRef.current;
    if (!current || current.kind !== 'reflow') return;
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const atTop = el.scrollTop <= 2;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 3;
    if (direction > 0) {
      if (atBottom) {
        if (chapterIndexRef.current < current.chapters.length - 1) {
          goToChapter(chapterIndexRef.current + 1, { type: 'first' });
        }
        return;
      }
      el.scrollBy({ top: Math.max(120, Math.round(el.clientHeight * 0.86)), behavior: 'smooth' });
    } else {
      if (atTop) {
        if (chapterIndexRef.current > 0) {
          goToChapter(chapterIndexRef.current - 1, { type: 'last' });
        }
        return;
      }
      el.scrollBy({ top: -Math.max(120, Math.round(el.clientHeight * 0.86)), behavior: 'smooth' });
    }
  };

  const scrollLines = (direction: 1 | -1) => {
    const current = contentRef.current;
    if (!current || current.kind !== 'reflow') return;
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const atTop = el.scrollTop <= 2;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 3;
    if (direction > 0 && atBottom) {
      if (chapterIndexRef.current < current.chapters.length - 1) {
        goToChapter(chapterIndexRef.current + 1, { type: 'first' });
      }
      return;
    }
    if (direction < 0 && atTop) {
      if (chapterIndexRef.current > 0) {
        goToChapter(chapterIndexRef.current - 1, { type: 'last' });
      }
      return;
    }
    const step = Math.max(40, Math.round(settingsRef.current.fontSize * settingsRef.current.lineHeight * 2));
    el.scrollBy({ top: direction * step, behavior: 'smooth' });
  };

  const nextPage = useCallback(() => {
    const current = contentRef.current;
    if (!current) return;
    if (current.kind === 'pdf') {
      goToPdfPage(pdfPageRef.current + 1);
      return;
    }
    if (settingsRef.current.pageTurn === 'vertical') {
      scrollScreen(1);
      return;
    }
    if (current.comic) {
      if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
      if (chapterIndexRef.current < current.chapters.length - 1) {
        goToChapter(chapterIndexRef.current + 1, { type: 'first' });
      }
      return;
    }
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const pages = chapterPagesRef.current;
    if (pages <= 0) return;
    if (chapterPageRef.current < pages - 1) {
      goToChapterPage(chapterPageRef.current + 1);
      return;
    }
    if (chapterIndexRef.current < current.chapters.length - 1) {
      goToChapter(chapterIndexRef.current + 1, { type: 'first' });
    }
  }, [goToChapter, goToChapterPage, goToPdfPage]);

  const prevPage = useCallback(() => {
    const current = contentRef.current;
    if (!current) return;
    if (current.kind === 'pdf') {
      goToPdfPage(pdfPageRef.current - 1);
      return;
    }
    if (settingsRef.current.pageTurn === 'vertical') {
      scrollScreen(-1);
      return;
    }
    if (current.comic) {
      if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
      if (chapterIndexRef.current > 0) {
        goToChapter(chapterIndexRef.current - 1, { type: 'first' });
      }
      return;
    }
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const pages = chapterPagesRef.current;
    if (pages <= 0) return;
    if (chapterPageRef.current > 0) {
      goToChapterPage(chapterPageRef.current - 1);
      return;
    }
    if (chapterIndexRef.current > 0) {
      goToChapter(chapterIndexRef.current - 1, { type: 'last' });
    }
  }, [goToChapter, goToChapterPage, goToPdfPage]);

  const jumpToAnchor = useCallback((anchor: ReadingPosition) => {
    const current = contentRef.current;
    if (!current) return;
    if (current.kind === 'pdf') {
      const count = pdfNumPagesRef.current || current.numPages;
      let target = 1;
      if (anchor.pdfPage) target = anchor.pdfPage;
      else target = 1 + Math.round((anchor.percent || 0) * Math.max(0, count - 1));
      goToPdfPage(target);
    } else {
      const count = current.chapters.length;
      if (count <= 0) return;
      if (current.comic) {
        const target =
          typeof anchor.chapter === 'number'
            ? clamp(anchor.chapter, 0, count - 1)
            : clamp(Math.round(clamp(anchor.percent || 0, 0, 1) * (count - 1)), 0, count - 1);
        goToChapter(target, { type: 'first' });
        return;
      }
      if (typeof anchor.chapter === 'number') {
        goToChapter(clamp(anchor.chapter, 0, count - 1), {
          type: 'progress',
          value: clamp(anchor.chapterProgress ?? 0, 0, 1),
        });
        return;
      }
      const pct = clamp(anchor.percent || 0, 0, 1);
      if (pct >= 0.999) {
        goToChapter(count - 1, { type: 'last' });
        return;
      }
      const raw = pct * count;
      const chapter = clamp(Math.floor(raw), 0, count - 1);
      goToChapter(chapter, { type: 'progress', value: clamp(raw - chapter, 0, 1) });
    }
  }, [goToChapter, goToPdfPage]);

  const jumpToExcerpt = useCallback((excerpt: Excerpt) => {
    setFocusedExcerptId(excerpt.id);
    const current = contentRef.current;
    if (current?.kind === 'reflow' && typeof excerpt.chapter === 'number') {
      if (typeof excerpt.start === 'number') {
        goToChapter(excerpt.chapter, { type: 'offset', offset: excerpt.start });
      } else {
        goToChapter(excerpt.chapter, { type: 'progress', value: clamp(excerpt.anchor.chapterProgress ?? 0, 0, 1) });
      }
      return;
    }
    jumpToAnchor(excerpt.anchor);
  }, [goToChapter, jumpToAnchor]);

  const jumpToProgress = useCallback((value: number) => {
    const current = contentRef.current;
    if (!current || current.kind !== 'reflow') return;
    const count = current.chapters.length;
    if (count <= 0) return;
    const pct = clamp(value, 0, 1);
    if (current.comic) {
      goToChapter(clamp(Math.round(pct * (count - 1)), 0, count - 1), { type: 'first' });
      return;
    }
    if (pct >= 0.999) {
      goToChapter(count - 1, { type: 'last' });
      return;
    }
    const raw = pct * count;
    const chapter = clamp(Math.floor(raw), 0, count - 1);
    goToChapter(chapter, { type: 'progress', value: clamp(raw - chapter, 0, 1) });
  }, [goToChapter]);

  const handleReflowWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!verticalReadingRef.current || noteDraft) return;
    const current = contentRef.current;
    if (!current || current.kind !== 'reflow') return;
    const el = scrollRef.current;
    if (!el || loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 420) return;
    const atTop = el.scrollTop <= 2;
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 3;
    if (event.deltaY > 0 && atBottom && chapterIndexRef.current < current.chapters.length - 1) {
      wheelLockRef.current = now;
      goToChapter(chapterIndexRef.current + 1, { type: 'first' });
    } else if (event.deltaY < 0 && atTop && chapterIndexRef.current > 0) {
      wheelLockRef.current = now;
      goToChapter(chapterIndexRef.current - 1, { type: 'last' });
    }
  };

  const scrollComicLines = (direction: 1 | -1) => {
    const current = contentRef.current;
    const viewport = comicViewportRef.current;
    if (!current || current.kind !== 'reflow' || !current.comic || !viewport) return;
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const atTop = viewport.scrollTop <= 2;
    const atBottom = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 3;
    if (direction > 0 && atBottom) {
      if (chapterIndexRef.current < current.chapters.length - 1) {
        goToChapter(chapterIndexRef.current + 1, { type: 'first' });
      }
      return;
    }
    if (direction < 0 && atTop) {
      if (chapterIndexRef.current > 0) {
        goToChapter(chapterIndexRef.current - 1, { type: 'first' });
      }
      return;
    }
    viewport.scrollBy({ top: direction * Math.max(80, Math.round(viewport.clientHeight * 0.16)), behavior: 'smooth' });
  };

  const handleComicWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (!comicMode || noteDraft) return;
    const current = contentRef.current;
    const viewport = comicViewportRef.current;
    if (!current || current.kind !== 'reflow' || !current.comic || !viewport) return;
    if (loadedChapterIndexRef.current !== chapterIndexRef.current) return;
    const now = Date.now();
    if (now - comicWheelLockRef.current < 380) return;
    const atTop = viewport.scrollTop <= 2;
    const atBottom = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 3;
    if (event.deltaY > 0 && atBottom && chapterIndexRef.current < current.chapters.length - 1) {
      comicWheelLockRef.current = now;
      goToChapter(chapterIndexRef.current + 1, { type: 'first' });
    } else if (event.deltaY < 0 && atTop && chapterIndexRef.current > 0) {
      comicWheelLockRef.current = now;
      goToChapter(chapterIndexRef.current - 1, { type: 'first' });
    }
  };

  /* ------------------------------------------------------------------ */
  /* Bookmarks                                                           */
  /* ------------------------------------------------------------------ */
  const currentReflowAnchor = (): ReadingPosition => {
    const ci = chapterIndexRef.current;
    const count = contentRef.current?.kind === 'reflow' ? contentRef.current.chapters.length : 0;
    if (contentRef.current?.kind === 'reflow' && contentRef.current.comic) {
      return { chapter: ci, chapterProgress: 0, percent: comicProgressFor(ci, count) };
    }
    if (settingsRef.current.pageTurn === 'vertical' && contentRef.current?.kind === 'reflow') {
      const within = clamp(scrollProgressRef.current, 0, 1);
      return {
        chapter: ci,
        chapterProgress: within,
        percent: overallProgressForScroll(ci, within, scrollAtBottomRef.current, count),
      };
    }
    const pages = chapterPagesRef.current;
    const within = pages > 1 ? chapterPageRef.current / (pages - 1) : 0;
    return {
      chapter: ci,
      chapterProgress: within,
      percent: overallProgressFor(ci, chapterPageRef.current, pages, count),
    };
  };

  const toggleBookmark = useCallback(() => {
    const current = contentRef.current;
    if (!current) return;
    if (currentBookmark) {
      onDeleteBookmark(currentBookmark.id);
      return;
    }
    if (current.kind === 'pdf') {
      const percent = current.numPages > 1 ? (pdfPageRef.current - 1) / (current.numPages - 1) : 0;
      const outline = current.outline;
      let title = '';
      let bestPage = -1;
      for (const item of outline) {
        if (item.page <= pdfPageRef.current && item.page >= bestPage) {
          bestPage = item.page;
          title = item.title;
        }
      }
      onSaveBookmark({
        id: uid('bm'),
        bookId: book.id,
        bookTitle: book.title,
        label: `第 ${pdfPageRef.current} 页`,
        chapterTitle: title || `PDF · 共 ${current.numPages} 页`,
        anchor: { pdfPage: pdfPageRef.current, percent },
        createdAt: Date.now(),
      });
      return;
    }
    if (current.comic) {
      if (!chapterReadyRef.current) return;
      const chapter = chapterIndexRef.current;
      onSaveBookmark({
        id: uid('bm'),
        bookId: book.id,
        bookTitle: book.title,
        label: `第 ${chapter + 1} / ${current.chapters.length} 页`,
        chapterTitle: current.chapters[chapter]?.title || `第 ${chapter + 1} 页`,
        anchor: currentReflowAnchor(),
        createdAt: Date.now(),
      });
      return;
    }
    if (settingsRef.current.pageTurn === 'vertical') {
      if (!chapterReadyRef.current) return;
      const chapter = chapterIndexRef.current;
      const within = clamp(scrollProgressRef.current, 0, 1);
      onSaveBookmark({
        id: uid('bm'),
        bookId: book.id,
        bookTitle: book.title,
        label: `本章 ${Math.round(within * 100)}%`,
        chapterTitle: current.chapters[chapter]?.title || `第 ${chapter + 1} 章`,
        anchor: currentReflowAnchor(),
        createdAt: Date.now(),
      });
      return;
    }
    const pages = chapterPagesRef.current;
    if (pages <= 0) return;
    const chapter = chapterIndexRef.current;
    const anchor = currentReflowAnchor();
    onSaveBookmark({
      id: uid('bm'),
      bookId: book.id,
      bookTitle: book.title,
      label: pages > 1 ? `第 ${chapterPageRef.current + 1} 页 / 共 ${pages} 页` : '本章',
      chapterTitle: current.chapters[chapter]?.title || `第 ${chapter + 1} 章`,
      anchor,
      createdAt: Date.now(),
    });
  }, [book.id, book.title, currentBookmark, onDeleteBookmark, onSaveBookmark]);

  const jumpToBookmark = useCallback((bookmark: BookmarkType) => {
    jumpToAnchor(bookmark.anchor);
  }, [jumpToAnchor]);

  /* ------------------------------------------------------------------ */
  /* Text selection → highlight or note                                  */
  /* ------------------------------------------------------------------ */
  const handleSelectionMouseUp = () => {
    if (noteDraft) return;
    window.setTimeout(() => {
      const flow = flowRef.current;
      if (!flow) return;
      const chunk = readSelection(flow);
      setSelection(chunk);
    }, 10);
  };

  const closeComposer = () => {
    setNoteDraft(null);
    clearNativeSelection();
    setSelection(null);
  };

  const createExcerpt = (draft: NoteDraft) => {
    if (draft.mode === 'edit' && draft.excerptId) {
      const existing = excerptsRef.current.find((item) => item.id === draft.excerptId);
      if (!existing) return;
      onSaveExcerpt({
        ...existing,
        note: draft.note,
        color: draft.color,
        updatedAt: Date.now(),
      });
      return;
    }
    if (typeof draft.chapter !== 'number' || typeof draft.start !== 'number' || typeof draft.end !== 'number') return;
    if (highlightOverlaps(excerptsRef.current, draft.chapter, draft.start, draft.end)) {
      emitToast('这段文字已经留下过摘录了，可以在摘录面板里修改原来那一条。', 'info');
      return;
    }
    const chapter = draft.chapter;
    const anchor = draft.anchor || currentReflowAnchor();
    const excerpt: Excerpt = {
      id: uid('ex'),
      bookId: book.id,
      bookTitle: book.title,
      text: draft.text,
      note: draft.note,
      color: draft.color,
      anchor,
      chapter,
      start: draft.start,
      end: draft.end,
      createdAt: Date.now(),
    };
    onSaveExcerpt(excerpt);
    setFocusedExcerptId(excerpt.id);
  };

  const saveNoteDraft = (note: string, color: HighlightColor) => {
    if (!noteDraft) return;
    const draft: NoteDraft = { ...noteDraft, note, color };
    createExcerpt(draft);
    setNoteDraft(null);
    clearNativeSelection();
    setSelection(null);
    if (panelTab && panelTab !== 'excerpts' && draft.mode === 'new' && draft.note.trim()) {
      /* keep the current panel: the reader is still looking at the passage */
    }
  };

  const beginNoteFromSelection = () => {
    if (!selection) return;
    const anchor = currentReflowAnchor();
    setNoteDraft({
      mode: 'new',
      text: selection.text,
      note: '',
      color: 'amber',
      chapter: selection.chapterIndex,
      start: selection.start,
      end: selection.end,
      anchor,
    });
    setSelection(null);
  };

  const editExcerpt = (excerpt: Excerpt) => {
    setNoteDraft({
      mode: 'edit',
      excerptId: excerpt.id,
      text: excerpt.text,
      note: excerpt.note,
      color: excerpt.color,
      chapter: excerpt.chapter,
      start: excerpt.start,
      end: excerpt.end,
      anchor: excerpt.anchor,
    });
  };

  const quickHighlight = (color: HighlightColor) => {
    if (!selection) return;
    const anchor = currentReflowAnchor();
    const draft: NoteDraft = {
      mode: 'new',
      text: selection.text,
      note: '',
      color,
      chapter: selection.chapterIndex,
      start: selection.start,
      end: selection.end,
      anchor,
    };
    clearNativeSelection();
    setSelection(null);
    createExcerpt(draft);
  };

  /* ------------------------------------------------------------------ */
  /* Surface clicks: links, highlights, click-to-turn                    */
  /* ------------------------------------------------------------------ */
  const handleSurfaceMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const selection = window.getSelection();
    selectionAtMouseDownRef.current = Boolean(selection && !selection.isCollapsed);
  };

  const handleSurfaceContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (noteDraft) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, .selection-toolbar, .note-composer')) return;
    event.preventDefault();
    if (reflowContent && !chapterReady) return;
    prevPage();
  };

  const handleSurfaceClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    const mark = target.closest<HTMLElement>('mark[data-hl-id]');
    if (mark) {
      const id = mark.dataset.hlId;
      if (id && !pureRef.current) {
        setPanelTab('excerpts');
        setFocusedExcerptId(id);
        window.setTimeout(() => jumpToExcerptById(id), 320);
      }
      return;
    }
    const link = target.closest<HTMLAnchorElement>('a.book-link[data-chapter]');
    if (link) {
      event.preventDefault();
      const linkedChapter = Number(link.dataset.chapter);
      if (Number.isFinite(linkedChapter)) {
        goToChapter(linkedChapter, { type: 'first' });
        if (pureRef.current) setPureHint(false);
      }
      return;
    }
    if (noteDraft) return;
    if (target.closest('.page-turn-sheet, a, button, input, textarea, select, label, .selection-toolbar')) return;
    const nativeSelection = window.getSelection();
    if (nativeSelection && !nativeSelection.isCollapsed) return;
    if (selectionAtMouseDownRef.current) {
      // This click only dismissed an existing selection; do not turn a page.
      selectionAtMouseDownRef.current = false;
      return;
    }
    if (mark) return;
    if (reflowContent && !chapterReady) return;
    // Left click anywhere on the book page turns to the next page; right
    // click (handled by onContextMenu) returns to the previous page.
    nextPage();
  };

  const jumpToExcerptById = (id: string) => {
    const excerpt = excerptsRef.current.find((item) => item.id === id);
    if (excerpt) {
      jumpToExcerpt(excerpt);
    }
  };

  /* ------------------------------------------------------------------ */
  /* Pure reading mode                                                   */
  /* ------------------------------------------------------------------ */
  const showPureHint = () => {
    setPureHint(true);
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    hintTimerRef.current = window.setTimeout(() => setPureHint(false), 4800);
  };

  const handlePageBackgroundFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//i.test(file.type)) {
      emitToast('请选择图片文件（JPG、PNG 或 WebP）。', 'error');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      emitToast('这张图片太大了，请选择 25 MB 以内的图片。', 'error');
      return;
    }
    try {
      const prepared = await preparePageBackground(file);
      onUpdateSettings({
        pageBgMode: 'image',
        pageBgImage: prepared.dataUrl,
        pageBgLuma: Math.round(prepared.luma * 1000) / 1000,
      });
      emitToast('书页背景已更新。', 'success');
    } catch {
      emitToast('这张图片读不出来，换一张试试。', 'error');
    }
  };

  const enterPure = async () => {
    if (pureRef.current) return;
    setTypographyOpen(false);
    setSizeOpen(false);
    setPanelTab(null);
    setSelection(null);
    setPureHint(false);
    try {
      const fullscreenNow = await window.zhijian.getFullscreen();
      const wasMaximized = await window.zhijian.isMaximized();
      let bounds: { x: number; y: number; width: number; height: number } | null = null;
      if (!fullscreenNow) {
        if (wasMaximized) await window.zhijian.unmaximize();
        bounds = await window.zhijian.getBounds();
      }
      prePureRef.current = { bounds, wasMax: wasMaximized && !fullscreenNow };
      await window.zhijian.setMinimumSize(380, 320);
      // Re-enter at the size and position last used in pure reading. The normal
      // window bounds saved in prePureRef are still restored when leaving.
      if (!fullscreenNow && settingsRef.current.pureWidth > 0 && settingsRef.current.pureHeight > 0) {
        const current = await window.zhijian.getBounds();
        const screenInfo = window.screen as Screen & { availLeft?: number; availTop?: number };
        const workX = Number.isFinite(screenInfo?.availLeft) ? Number(screenInfo.availLeft) : 0;
        const workY = Number.isFinite(screenInfo?.availTop) ? Number(screenInfo.availTop) : 0;
        const availW = Math.max(380, screenInfo?.availWidth || current.width);
        const availH = Math.max(320, screenInfo?.availHeight || current.height);
        const width = clamp(Math.round(settingsRef.current.pureWidth), 380, availW);
        const height = clamp(Math.round(settingsRef.current.pureHeight), 320, availH);
        // Older settings only remembered the size (pureX/pureY are -1): fall
        // back to the normal window position. Otherwise keep the saved pure
        // position as long as a useful part of the window would still be on
        // screen; only pull it back if the saved spot is no longer visible.
        let x =
          settingsRef.current.pureX === -1 || settingsRef.current.pureY === -1
            ? current.x
            : Math.round(settingsRef.current.pureX);
        let y =
          settingsRef.current.pureX === -1 || settingsRef.current.pureY === -1
            ? current.y
            : Math.round(settingsRef.current.pureY);
        const overlapW = Math.min(x + width, workX + availW) - Math.max(x, workX);
        const overlapH = Math.min(y + height, workY + availH) - Math.max(y, workY);
        if (overlapW < 120 || overlapH < 60) {
          x = clamp(x, workX, Math.max(workX, workX + availW - width));
          y = clamp(y, workY, Math.max(workY, workY + availH - height));
        }
        if (x !== current.x || y !== current.y || width !== current.width || height !== current.height) {
          await window.zhijian.setBounds({ x, y, width, height });
        }
      }
    } catch {
      prePureRef.current = { bounds: null, wasMax: false };
    }
    pureRef.current = true;
    setPure(true);
    showPureHint();
    window.setTimeout(() => computeSurface(), 0);
  };

  const exitPure = async () => {
    if (!pureRef.current) return;
    if (hintTimerRef.current) window.clearTimeout(hintTimerRef.current);
    setPureHint(false);
    pureRef.current = false;
    setPure(false);
    const previous = prePureRef.current;
    prePureRef.current = null;
    try {
      // Remember the pure-page size and position separately from the normal
      // window bounds, so re-entering pure mode returns to the same spot.
      const fullscreenBefore = await window.zhijian.getFullscreen();
      if (!fullscreenBefore) {
        const maximizedBefore = await window.zhijian.isMaximized();
        if (!maximizedBefore) {
          const current = await window.zhijian.getBounds();
          onUpdateSettings({
            pureX: Math.round(current.x),
            pureY: Math.round(current.y),
            pureWidth: Math.round(current.width),
            pureHeight: Math.round(current.height),
          });
        }
      }
      await window.zhijian.setMinimumSize(1040, 700);
      const fullscreenNow = await window.zhijian.getFullscreen();
      if (fullscreenNow) await window.zhijian.toggleFullscreen();
      if (previous?.wasMax && previous.bounds) {
        await window.zhijian.setBounds(previous.bounds);
        const isMax = await window.zhijian.isMaximized();
        if (!isMax) await window.zhijian.toggleMaximize();
      } else if (previous?.bounds) {
        await window.zhijian.setBounds(previous.bounds);
      }
    } catch {
      /* window restoration is best-effort */
    }
    window.setTimeout(() => computeSurface(), 40);
  };

  const toggleFullscreen = async () => {
    try {
      const value = await window.zhijian.toggleFullscreen();
      setIsFullscreen(value);
    } catch {
      /* ignore */
    }
  };

  /* ------------------------------------------------------------------ */
  /* Keyboard shortcuts                                                  */
  /* ------------------------------------------------------------------ */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (noteDraft) return;
      if (isEditableTarget(event.target)) {
        if (event.key === 'Escape') {
          (event.target as HTMLElement).blur();
        }
        return;
      }
      if (event.key === 'F11') {
        event.preventDefault();
        void toggleFullscreen();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        if (pureRef.current) return;
        setTypographyOpen(false);
        setSizeOpen(false);
        setPanelTab('search');
        setSearchFocusTick((value) => value + 1);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && (event.key === '=' || event.key === '+')) {
        event.preventDefault();
        onUpdateSettings({ fontSize: clamp(settings.fontSize + 1, 13, 38) });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '-') {
        event.preventDefault();
        onUpdateSettings({ fontSize: clamp(settings.fontSize - 1, 13, 38) });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key === '0') {
        event.preventDefault();
        onUpdateSettings({ fontSize: DEFAULT_SETTINGS.fontSize });
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        if (typographyOpen || sizeOpen) {
          setTypographyOpen(false);
          setSizeOpen(false);
        } else if (pureRef.current) {
          void exitPure();
        } else if (panelTab) {
          setPanelTab(null);
        } else {
          onClose();
        }
        return;
      }

      if (typographyOpen || sizeOpen) {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          setTypographyOpen(false);
          setSizeOpen(false);
        } else return;
      }

      if (pureRef.current) {
        if (comicMode && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          scrollComicLines(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (verticalReadingRef.current && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
          event.preventDefault();
          scrollLines(event.key === 'ArrowDown' ? 1 : -1);
          return;
        }
        if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
          event.preventDefault();
          prevPage();
          return;
        }
        if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
          event.preventDefault();
          if (event.key === ' ' && event.shiftKey) prevPage();
          else nextPage();
          return;
        }
        if (event.key === 'Home' || event.key === 'End') {
          event.preventDefault();
          const current = contentRef.current;
          if (current?.kind === 'pdf') goToPdfPage(event.key === 'Home' ? 1 : current.numPages);
          else if (current?.kind === 'reflow' && current.chapters.length > 0) {
            goToChapter(event.key === 'Home' ? 0 : current.chapters.length - 1, {
              type: event.key === 'Home' ? 'first' : 'last',
            });
          }
          return;
        }
        if (event.key.toLowerCase() === 'p') {
          event.preventDefault();
          void exitPure();
          return;
        }
        if (event.key.toLowerCase() === 'b') {
          event.preventDefault();
          toggleBookmark();
          return;
        }
      }

      switch (event.key) {
        case 'ArrowUp':
          if (verticalReadingRef.current) {
            event.preventDefault();
            scrollLines(-1);
          } else if (comicMode) {
            event.preventDefault();
            scrollComicLines(-1);
          }
          break;
        case 'ArrowDown':
          if (verticalReadingRef.current) {
            event.preventDefault();
            scrollLines(1);
          } else if (comicMode) {
            event.preventDefault();
            scrollComicLines(1);
          }
          break;
        case 'ArrowLeft':
        case 'PageUp':
          event.preventDefault();
          prevPage();
          break;
        case 'ArrowRight':
        case 'PageDown':
          event.preventDefault();
          nextPage();
          break;
        case ' ':
          event.preventDefault();
          if (event.shiftKey) prevPage();
          else nextPage();
          break;
        case 'Home':
          event.preventDefault();
          if (contentRef.current?.kind === 'pdf') goToPdfPage(1);
          else if (contentRef.current?.kind === 'reflow' && contentRef.current.chapters.length > 0) {
            goToChapter(0, { type: 'first' });
          }
          break;
        case 'End':
          event.preventDefault();
          if (contentRef.current?.kind === 'pdf') goToPdfPage(contentRef.current.numPages);
          else if (contentRef.current?.kind === 'reflow' && contentRef.current.chapters.length > 0) {
            goToChapter(contentRef.current.chapters.length - 1, { type: 'last' });
          }
          break;
        default:
          if (event.key.toLowerCase() === 'p') {
            event.preventDefault();
            void enterPure();
          } else if (event.key.toLowerCase() === 'b') {
            event.preventDefault();
            toggleBookmark();
          } else if (event.key.toLowerCase() === 't' && !pureRef.current) {
            event.preventDefault();
            setPanelTab((value) => (value === 'toc' ? null : 'toc'));
          }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  /* ------------------------------------------------------------------ */
  /* Search / TOC handlers                                               */
  /* ------------------------------------------------------------------ */
  const openSearch = () => {
    setTypographyOpen(false);
    setSizeOpen(false);
    setPanelTab('search');
    setSearchFocusTick((value) => value + 1);
  };

  const jumpToSearchHit = (hit: SearchHit) => {
    setActiveSearchId(hit.id);
    if (pdfContent) {
      goToPdfPage(hit.page || 1);
      return;
    }
    if (hit.chapterIndex === undefined || hit.offset === undefined) return;
    goToChapter(hit.chapterIndex, { type: 'offset', offset: hit.offset });
  };

  const jumpToToc = (chapterIndex?: number, pageNumber?: number) => {
    if (pdfContent) {
      if (pageNumber) goToPdfPage(pageNumber);
      return;
    }
    if (typeof chapterIndex === 'number') {
      goToChapter(chapterIndex, { type: 'first' });
    }
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      setPanelTab(null);
    } else if (event.key === 'Enter' && searchHits.length > 0) {
      event.preventDefault();
      jumpToSearchHit(searchHits[0]);
    }
  };

  const updatePageSizeAndExitAuto = (patch: Partial<ReaderSettings>) => {
    onUpdateSettings({ ...patch, pageAuto: false });
  };

  const resetTypography = () => {
    onUpdateSettings({
      fontKey: DEFAULT_SETTINGS.fontKey,
      fontSize: DEFAULT_SETTINGS.fontSize,
      lineHeight: DEFAULT_SETTINGS.lineHeight,
      paragraphSpacing: DEFAULT_SETTINGS.paragraphSpacing,
      textAlign: DEFAULT_SETTINGS.textAlign,
      firstLineIndent: DEFAULT_SETTINGS.firstLineIndent,
      theme: DEFAULT_SETTINGS.theme,
    });
  };

  /* ------------------------------------------------------------------ */
  /* Render helpers                                                      */
  /* ------------------------------------------------------------------ */
  const rootStyle = {
    '--reader-font': fontStack,
    '--reader-font-size': `${settings.fontSize}px`,
    '--reader-line-height': settings.lineHeight,
    '--reader-paragraph': `${settings.paragraphSpacing}em`,
    '--reader-indent': settings.firstLineIndent ? '2em' : '0',
    '--reader-align': settings.textAlign,
  } as CSSProperties;

  const flowStyle: CSSProperties = {
    width: `${reflowMetrics.measure}px`,
    height: `${surfaceSize.height || 600}px`,
    marginLeft: `${reflowMetrics.inset}px`,
    paddingTop: `${reflowMetrics.padY}px`,
    paddingBottom: `${reflowMetrics.padY}px`,
    columnWidth: `${reflowMetrics.measure}px`,
    columnGap: `${reflowMetrics.gap}px`,
    columnFill: 'auto',
    transform: `translate3d(-${chapterPage * reflowMetrics.stride}px, 0, 0)`,
  };

  const pageSizeStyle: CSSProperties = {
    width: `${surfaceSize.width || 600}px`,
    height: `${surfaceSize.height || 600}px`,
  };
  const pageBgStyle = pageBackgroundStyle(settings);
  const pageSurfaceStyle: CSSProperties = { ...pageSizeStyle, ...pageBgStyle };

  const searchResultLabel = (hit: SearchHit) => buildSearchResultLabel(content as BookContent, hit);

  const fontsForPanel = [
    ...BUILTIN_FONTS.map((font) => ({ key: font.key, name: font.name, family: font.family, custom: false })),
    ...fonts.map((font) => ({
      key: `custom:${font.id}`,
      name: font.name,
      family: `"${customFontFamily(font)}", "Noto Serif SC Variable", serif`,
      custom: true,
    })),
  ];

  const bookmarkList = useMemo(() => [...bookmarks].sort((a, b) => b.createdAt - a.createdAt), [bookmarks]);
  const excerptList = useMemo(() => [...excerpts].sort((a, b) => b.createdAt - a.createdAt), [excerpts]);
  const canPrev = !loading && !loadError && (
    pdfContent
      ? pdfPage > 1
      : comicMode
        ? chapterReady && chapterIndex > 0
        : verticalMode
          ? chapterReady && (chapterIndex > 0 || !scrollEdge.top)
          : chapterReady && chapterPages > 0 && (chapterPage > 0 || chapterIndex > 0)
  );
  const canNext = !loading && !loadError && (
    pdfContent
      ? pdfPage < pdfContent.numPages
      : comicMode
        ? chapterReady && chapterIndex < chapterCount - 1
        : verticalMode
          ? chapterReady && (chapterIndex < chapterCount - 1 || !scrollEdge.bottom)
          : chapterReady && chapterPages > 0 && (chapterPage < chapterPages - 1 || chapterIndex < chapterCount - 1)
  );

  const renderToc = (): ReactNode => {
    if (pdfContent) {
      const outline = pdfContent.outline;
      return (
        <div className="panel-section toc-panel">
          <div className="panel-intro-row">
            <span>PDF 文档 · 共 {pdfContent.numPages} 页</span>
            <span>原版版式</span>
          </div>
          {outline.length > 0 ? (
            <div className="toc-list">
              {outline.slice(0, PDF_OUTLINE_LIMIT).map((item, index) => (
                <button
                  key={`${item.title}-${item.page}-${index}`}
                  type="button"
                  className={cx('toc-item', index === activeOutlineIndex && 'is-active')}
                  style={{ paddingLeft: `${18 + Math.min(3, item.depth) * 14}px` }}
                  onClick={() => jumpToToc(undefined, item.page)}
                >
                  <span className="toc-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="toc-title">{item.title}</span>
                  <span className="toc-page">{item.page}</span>
                </button>
              ))}
            </div>
          ) : (
            <div className="toc-empty">
              <ListTree size={24} strokeWidth={1.4} />
              <p>这份 PDF 没有内嵌目录。</p>
              <span>可以直接按页查看，或在下面输入页码。</span>
              <div className="pdf-page-grid">
                {Array.from({ length: Math.min(pdfContent.numPages, 80) }, (_, index) => index + 1).map((number) => (
                  <button
                    key={number}
                    type="button"
                    className={cx('pdf-page-chip', number === pdfPage && 'is-active')}
                    onClick={() => goToPdfPage(number)}
                  >
                    {number}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="pdf-jump-row">
            <span>跳到页码</span>
            <input
              value={pdfJump}
              onChange={(event) => setPdfJump(event.target.value.replace(/[^\d]/g, ''))}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  const value = Number(pdfJump);
                  if (value >= 1 && value <= pdfContent.numPages) {
                    goToPdfPage(value);
                    setPdfJump('');
                  }
                }
              }}
              inputMode="numeric"
              placeholder={`1–${pdfContent.numPages}`}
              aria-label="跳转页码"
            />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={!pdfJump || Number(pdfJump) < 1 || Number(pdfJump) > pdfContent.numPages}
              onClick={() => {
                goToPdfPage(Number(pdfJump));
                setPdfJump('');
              }}
            >
              前往
            </button>
          </div>
        </div>
      );
    }
    if (!reflowContent) return null;
    const toc = reflowContent.toc;
    const firstActive = toc.findIndex((entry) => entry.chapterIndex === currentChapterIndex);
    return (
      <div className="panel-section toc-panel">
        <div className="panel-intro-row">
            <span>共 {reflowContent.chapters.length} {comicMode ? '页' : '章'}</span>
          <span>{percentLabel(progress)}</span>
        </div>
        <div className="toc-list">
          {toc.map((entry, index) => (
            <button
              key={`${entry.chapterIndex}-${entry.title}-${index}`}
              type="button"
              className={cx('toc-item', index === firstActive && 'is-active')}
              style={{ paddingLeft: `${18 + Math.min(3, entry.depth || 0) * 15}px` }}
              onClick={() => jumpToToc(entry.chapterIndex)}
            >
              <span className="toc-index">{String(index + 1).padStart(2, '0')}</span>
              <span className="toc-title">{entry.title}</span>
            </button>
          ))}
        </div>
      </div>
    );
  };

  const renderBookmarks = (): ReactNode => (
    <div className="panel-section">
      <button
        type="button"
        className={cx('btn panel-primary-btn', currentBookmark ? 'btn-ghost' : 'btn-ink')}
        onClick={toggleBookmark}
        disabled={loading}
      >
        {currentBookmark ? <BookmarkCheck size={16} /> : <Bookmark size={16} />}
        {currentBookmark ? '取下当前页书签' : '为当前页夹上书签'}
      </button>
      {bookmarkList.length === 0 ? (
        <div className="panel-empty">
          <div className="panel-empty-icon"><Bookmark size={24} strokeWidth={1.35} /></div>
          <h3>还没有书签</h3>
          <p>看到想再回来的地方，就按一下书签，或者按键盘上的 <kbd>B</kbd>。</p>
        </div>
      ) : (
        <div className="bookmark-panel-list">
          {bookmarkList.map((bookmark) => {
            const active = currentBookmark?.id === bookmark.id;
            return (
              <div key={bookmark.id} className={cx('panel-bookmark-item', active && 'is-active')}>
                <button type="button" className="panel-bookmark-main" onClick={() => jumpToBookmark(bookmark)}>
                  <span className="panel-bookmark-ribbon"><Bookmark size={14} /></span>
                  <span className="panel-bookmark-copy">
                    <span className="panel-bookmark-label">{bookmark.label}</span>
                    <span className="panel-bookmark-chapter">{truncate(bookmark.chapterTitle || book.title, 30)}</span>
                  </span>
                  <ArrowUpRight size={14} className="panel-item-arrow" />
                </button>
                <button
                  type="button"
                  className="icon-btn danger-hover panel-item-delete"
                  aria-label="删除书签"
                  title="删除书签"
                  onClick={() => onDeleteBookmark(bookmark.id)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  const renderExcerpts = (): ReactNode => {
    if (pdfContent) {
      return (
        <div className="panel-empty panel-empty-tall">
          <div className="panel-empty-icon"><Quote size={25} strokeWidth={1.35} /></div>
          <h3>摘录留给文字书</h3>
          <p>PDF 保留原版版式，暂时无法选中文字做摘录；书签和搜索仍可使用。</p>
        </div>
      );
    }
    return (
      <div className="panel-section">
        <div className="panel-intro-row">
          <span>本书 {excerptList.length} 条摘录</span>
          <span>选中文字即可留下</span>
        </div>
        {excerptList.length === 0 ? (
          <div className="panel-empty">
            <div className="panel-empty-icon"><Highlighter size={24} strokeWidth={1.35} /></div>
            <h3>还没有摘录</h3>
            <p>在正文里选中一句喜欢的话，涂上颜色，或者写两句当时的想法。</p>
          </div>
        ) : (
          <div className="panel-excerpt-list">
            {excerptList.map((excerpt) => (
              <article
                key={excerpt.id}
                id={`excerpt-${excerpt.id}`}
                className={cx('panel-excerpt-item', `hl-border-${excerpt.color}`, focusedExcerptId === excerpt.id && 'is-active')}
              >
                <button
                  type="button"
                  className="panel-excerpt-main"
                  onClick={() => {
                    setFocusedExcerptId(excerpt.id);
                    jumpToExcerpt(excerpt);
                  }}
                >
                  <span className="panel-excerpt-text">{truncate(excerpt.text, 120)}</span>
                  {excerpt.note && <span className="panel-excerpt-note">{truncate(excerpt.note, 90)}</span>}
                </button>
                <div className="panel-excerpt-actions">
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => editExcerpt(excerpt)}
                  >
                    <Pencil size={12} />
                    {excerpt.note ? '编辑想法' : '写想法'}
                  </button>
                  <button
                    type="button"
                    className="icon-btn danger-hover"
                    aria-label="删除摘录"
                    title="删除摘录"
                    onClick={() => {
                      onDeleteExcerpt(excerpt.id);
                      if (focusedExcerptId === excerpt.id) setFocusedExcerptId(null);
                    }}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  };

  const renderSearch = (): ReactNode => (
    <div className="panel-section search-panel">
      <div className="panel-search-field">
        <Search size={16} />
        <input
          ref={searchInputRef}
          value={searchQuery}
          onChange={(event) => {
            setSearchQuery(event.target.value);
            setActiveSearchId(null);
          }}
          onKeyDown={handleSearchKeyDown}
          placeholder={comicMode ? '漫画页没有文字可搜索' : '在整本书里找一句话…'}
          disabled={comicMode}
          aria-label="全书搜索"
          spellCheck={false}
        />
        {searchQuery && (
          <button
            type="button"
            className="panel-search-clear"
            aria-label="清空搜索"
            onClick={() => {
              setSearchQuery('');
              setActiveSearchId(null);
              searchInputRef.current?.focus();
            }}
          >
            <X size={14} />
          </button>
        )}
      </div>
      <div className="search-status">
        {comicMode ? (
          <span>漫画页只有图片，可按目录或页码跳转</span>
        ) : searchBusy ? (
          <span>
            <LoaderCircle size={13} className="spin" /> 正在书页间寻找
            {searchProgress ? ` ${searchProgress.done} / ${searchProgress.total}` : '…'}
          </span>
        ) : searchQuery.trim() ? (
          <span>找到 <strong>{searchHits.length}</strong> 处{searchHits.length >= 120 ? '（仅显示前 120 处）' : ''}</span>
        ) : (
          <span>输入关键词，去找书里的某句话</span>
        )}
      </div>
      {!comicMode && searchQuery.trim() && !searchBusy && searchHits.length === 0 ? (
        <div className="panel-empty search-empty">
          <div className="panel-empty-icon"><Search size={24} strokeWidth={1.35} /></div>
          <h3>没有找到这句话</h3>
          <p>换一个更短的词，或者试试不同的写法。</p>
        </div>
      ) : (
        <div className="search-result-list">
          {searchHits.map((hit) => (
            <button
              key={hit.id}
              type="button"
              className={cx('search-result-item', activeSearchId === hit.id && 'is-active')}
              onClick={() => jumpToSearchHit(hit)}
            >
              <span className="search-result-source">
                <span>{searchResultLabel(hit)}</span>
                <ArrowUpRight size={13} />
              </span>
              <span className="search-result-snippet">
                {hit.snippetBefore}
                <mark>{hit.match}</mark>
                {hit.snippetAfter}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const tabItems: Array<{ key: ReaderTab; label: string; icon: ReactNode }> = [
    { key: 'toc', label: '目录', icon: <ListTree size={15} /> },
    { key: 'bookmarks', label: '书签', icon: <Bookmark size={15} /> },
    { key: 'excerpts', label: '摘录', icon: <Highlighter size={15} /> },
    { key: 'search', label: '搜索', icon: <Search size={15} /> },
  ];

  const stageClassName = cx(
    'page-surface',
    pure && 'is-pure-surface',
    pdfContent && 'pdf-page-surface',
    comicMode && 'comic-page-surface'
  );
  const selectionToolbarStyle: CSSProperties | undefined = selection
    ? {
        left: `${clamp(selection.rect.left + selection.rect.width / 2, 196, window.innerWidth - 196)}px`,
        top: `${selection.rect.top > 96 ? selection.rect.top - 12 : selection.rect.bottom + 14}px`,
        transform: selection.rect.top > 96 ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }
    : undefined;

  return (
    <div
      ref={rootRef}
      className={cx('reader', `theme-${settings.theme}`, pure && 'is-pure', isFullscreen && 'is-fullscreen')}
      style={rootStyle}
    >
      {pure && (
        <div
          className="pure-drag-zone"
          aria-hidden="true"
          title="按住拖动可移动窗口"
          onPointerDown={(event) => {
            if (event.button === 0) beginWindowDrag(event);
          }}
          onDoubleClick={() => {
            window.zhijian.toggleMaximize().catch(() => {});
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            prevPage();
          }}
        />
      )}
      {!pure && (
        <header
          className="reader-header"
          onPointerDown={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest('button, a, input, label, select, textarea, .window-controls, .reader-popover')) return;
            if (event.button !== 0) return;
            beginWindowDrag(event);
          }}
          onDoubleClick={(event) => {
            const target = event.target as HTMLElement;
            if (target.closest('button, a, input, label, select, textarea, .window-controls, .reader-popover')) return;
            window.zhijian.toggleMaximize().catch(() => {});
          }}
        >
          <div className="reader-header-left">
            <button type="button" className="reader-back" onClick={onClose} title="回到书架 (Esc)" aria-label="回到书架">
              <ArrowLeft size={19} strokeWidth={1.7} />
            </button>
            <div className="reader-book-meta">
              <div className="reader-book-title" title={book.title}>{book.title}</div>
              <div className="reader-book-sub">
                {book.author}
                <span className="meta-dot" />
                {book.format.toUpperCase()}
              </div>
            </div>
          </div>
          <div className="reader-header-right">
            <button
              type="button"
              className={cx('reader-tool', panelTab && 'is-active')}
              title={panelTab ? '收起阅读面板' : '目录与笔记'}
              aria-label="目录与笔记"
              aria-pressed={Boolean(panelTab)}
              onClick={() => {
                setTypographyOpen(false);
                setSizeOpen(false);
                setPanelTab((current) => (current ? null : 'toc'));
              }}
            >
              <ListTree size={18} strokeWidth={1.65} />
            </button>
            <button
              type="button"
              className={cx('reader-tool', panelTab === 'search' && 'is-active')}
              title="全书搜索 (Ctrl+F)"
              aria-label="全书搜索"
              onClick={openSearch}
            >
              <Search size={18} strokeWidth={1.65} />
            </button>
            <span className="tool-divider" />
            <div className="tool-wrap">
              <button
                type="button"
                className={cx('reader-tool reader-tool-type', typographyOpen && 'is-active')}
                title={comicMode ? '漫画画面大小' : '排版与主题'}
                aria-label={comicMode ? '漫画画面大小' : '排版与主题'}
                aria-expanded={typographyOpen}
                onClick={() => {
                  setSizeOpen(false);
                  setTypographyOpen((value) => !value);
                }}
              >
                {comicMode ? <ZoomIn size={18} strokeWidth={1.65} /> : <span className="aa-icon">Aa</span>}
              </button>
              {comicMode && typographyOpen && (
                <div className="reader-popover typography-popover comic-popover" role="dialog" aria-label="漫画画面大小">
                  <div className="popover-head">
                    <div>
                      <div className="eyebrow">COMIC IMAGE</div>
                      <h3>漫画画面大小</h3>
                    </div>
                    <button type="button" className="icon-btn" aria-label="关闭" onClick={() => setTypographyOpen(false)}>
                      <X size={16} />
                    </button>
                  </div>
                  <p className="size-intro">这里只改变漫画画面本身的大小；书页大小请在「尺子」面板单独调整，两者互不影响。</p>
                  <div className="popover-block">
                    <div className="popover-label">
                      <span>画面大小</span>
                      <small>
                        {settings.comicScale}% · {comicDisplayW || '—'} × {comicDisplayH || '—'} px
                      </small>
                    </div>
                    <div className="stepper-row">
                      <button
                        type="button"
                        className="step-btn"
                        onClick={() => onUpdateSettings({ comicScale: clamp(settings.comicScale - 5, 20, 300) })}
                        aria-label="缩小漫画画面"
                      >
                        −
                      </button>
                      <input
                        type="range"
                        min={20}
                        max={300}
                        step={5}
                        value={settings.comicScale}
                        onChange={(event) => onUpdateSettings({ comicScale: Number(event.target.value) })}
                        aria-label="漫画画面大小"
                      />
                      <button
                        type="button"
                        className="step-btn"
                        onClick={() => onUpdateSettings({ comicScale: clamp(settings.comicScale + 5, 20, 300) })}
                        aria-label="放大漫画画面"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <div className="comic-scale-presets">
                    {[50, 70, 100].map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={cx('comic-chip', settings.comicScale === value && 'is-active')}
                        onClick={() => onUpdateSettings({ comicScale: value })}
                      >
                        {value}%
                      </button>
                    ))}
                    <button
                      type="button"
                      className="comic-chip"
                      disabled={!comicOriginalW || !comicOriginalH || surfaceSize.width <= 0}
                      onClick={() => {
                        if (!comicOriginalW || !comicOriginalH || surfaceSize.width <= 0) return;
                        const fit = Math.floor(
                          Math.min(surfaceSize.width / comicOriginalW, surfaceSize.height / comicOriginalH) * 100
                        );
                        onUpdateSettings({ comicScale: clamp(fit, 20, 300) });
                      }}
                      title="只按当前书页计算一次百分比；之后调整书页大小不会改变画面大小"
                    >
                      适合当前书页
                    </button>
                  </div>
                  <div className="comic-scale-meta">
                    <span>原图 {comicOriginalW || '—'} × {comicOriginalH || '—'} px</span>
                    <span>当前书页 {surfaceSize.width || '—'} × {surfaceSize.height || '—'} px</span>
                    <p>画面大小按原图像素的百分比保存；改变书页大小时，它保持不变。</p>
                  </div>
                  <div className="popover-foot">
                    <button type="button" className="text-btn" onClick={() => onUpdateSettings({ comicScale: 100 })}>
                      <RotateCcw size={13} />
                      原始大小 (100%)
                    </button>
                    <span className="popover-foot-hint">书页大小在尺子面板调整</span>
                  </div>
                </div>
              )}
              {!comicMode && typographyOpen && (
                <div className="reader-popover typography-popover" role="dialog" aria-label="排版与主题">
                  <div className="popover-head">
                    <div>
                      <div className="eyebrow">TYPOGRAPHY</div>
                      <h3>排版与主题</h3>
                    </div>
                    <button type="button" className="icon-btn" aria-label="关闭" onClick={() => setTypographyOpen(false)}>
                      <X size={16} />
                    </button>
                  </div>

                  <div className="popover-block">
                    <div className="popover-label">
                      <span>字体</span>
                      <small>{fontLabel}</small>
                    </div>
                    <div className="font-picker-list">
                      {fontsForPanel.map((font) => (
                        <button
                          key={font.key}
                          type="button"
                          className={cx('font-pick', settings.fontKey === font.key && 'is-active')}
                          style={{ fontFamily: font.family }}
                          onClick={() => onUpdateSettings({ fontKey: font.key })}
                        >
                          <span>{font.name}</span>
                          <span className="font-pick-sample">字里行间</span>
                          {settings.fontKey === font.key && <Check size={13} />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="popover-block">
                    <div className="popover-label">
                      <span>字号</span>
                      <small>{settings.fontSize} px</small>
                    </div>
                    <div className="stepper-row">
                      <button
                        type="button"
                        className="step-btn"
                        onClick={() => onUpdateSettings({ fontSize: clamp(settings.fontSize - 1, 13, 38) })}
                        aria-label="减小字号"
                      >
                        A−
                      </button>
                      <input
                        type="range"
                        min={13}
                        max={38}
                        step={1}
                        value={settings.fontSize}
                        onChange={(event) => onUpdateSettings({ fontSize: Number(event.target.value) })}
                        aria-label="字号"
                      />
                      <button
                        type="button"
                        className="step-btn"
                        onClick={() => onUpdateSettings({ fontSize: clamp(settings.fontSize + 1, 13, 38) })}
                        aria-label="增大字号"
                      >
                        A+
                      </button>
                    </div>
                  </div>

                  <div className="popover-row-two">
                    <div className="popover-block">
                      <div className="popover-label">
                        <span>行距</span>
                        <small>{settings.lineHeight.toFixed(2)}</small>
                      </div>
                      <input
                        type="range"
                        min={1.35}
                        max={2.5}
                        step={0.05}
                        value={settings.lineHeight}
                        onChange={(event) => onUpdateSettings({ lineHeight: Number(event.target.value) })}
                        aria-label="行距"
                      />
                    </div>
                    <div className="popover-block">
                      <div className="popover-label">
                        <span>段距</span>
                        <small>{settings.paragraphSpacing.toFixed(1)} 字</small>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={settings.paragraphSpacing}
                        onChange={(event) => onUpdateSettings({ paragraphSpacing: Number(event.target.value) })}
                        aria-label="段落间距"
                      />
                    </div>
                  </div>

                  <div className="popover-block">
                    <div className="popover-label">
                      <span>阅读主题</span>
                      <small>{THEMES.find((item) => item.id === settings.theme)?.name}</small>
                    </div>
                    <div className="theme-swatches">
                      {THEMES.map((theme) => (
                        <button
                          key={theme.id}
                          type="button"
                          className={cx('theme-swatch-btn', settings.theme === theme.id && 'is-active')}
                          onClick={() => onUpdateSettings({ theme: theme.id })}
                          aria-label={theme.name}
                          title={theme.name}
                          aria-pressed={settings.theme === theme.id}
                        >
                          <span className="theme-swatch-mini" style={{ background: theme.bg, color: theme.ink }}>
                            <span style={{ color: theme.accent }}>文</span>
                            <i style={{ background: theme.ink }} />
                          </span>
                          <span>{theme.name}</span>
                          {settings.theme === theme.id && <span className="theme-check"><Check size={11} /></span>}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="popover-block popover-align-row">
                    <div className="align-buttons">
                      <button
                        type="button"
                        className={settings.textAlign === 'justify' ? 'is-active' : ''}
                        onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                        title="两端对齐"
                      >
                        <AlignJustify size={15} />
                        两端对齐
                      </button>
                      <button
                        type="button"
                        className={settings.textAlign === 'left' ? 'is-active' : ''}
                        onClick={() => onUpdateSettings({ textAlign: 'left' })}
                        title="左对齐"
                      >
                        <AlignLeft size={15} />
                        左对齐
                      </button>
                    </div>
                    <label className="toggle-line">
                      <input
                        type="checkbox"
                        checked={settings.firstLineIndent}
                        onChange={(event) => onUpdateSettings({ firstLineIndent: event.target.checked })}
                      />
                      <span className="mini-toggle" />
                      首行缩进
                    </label>
                  </div>

                  <div className="popover-block turn-block">
                    <div className="popover-label">
                      <span>翻页 / 滚动</span>
                      <small>{PAGE_TURN_OPTIONS.find((item) => item.id === listedTurnMode)?.label || '平移'}</small>
                    </div>
                    <div className="turn-options" role="group" aria-label="翻页或滚动方式">
                      {PAGE_TURN_OPTIONS.map((option) => (
                        <button
                          key={option.id}
                          type="button"
                          className={cx(
                            'turn-option',
                            listedTurnMode === option.id && 'is-active',
                            pdfContent && option.id === 'vertical' && 'is-unavailable'
                          )}
                          disabled={Boolean(pdfContent) && option.id === 'vertical'}
                          title={
                            pdfContent && option.id === 'vertical'
                              ? 'PDF 保留原版分页；上下滚动适用于 EPUB / TXT'
                              : option.hint
                          }
                          aria-pressed={listedTurnMode === option.id}
                          onClick={() => onUpdateSettings({ pageTurn: option.id })}
                        >
                          {option.label}
                        </button>
                      ))}
                    </div>
                    <p className="turn-hint">
                      「上下」是连续滚动：滚轮或 ↑ / ↓ 键移动内容，← / →、PageUp / PageDown 翻一屏；PDF 保留原版分页。
                    </p>
                  </div>

                  <div className="popover-foot">
                    <button type="button" className="text-btn" onClick={resetTypography}>
                      <RotateCcw size={13} />
                      恢复默认排版
                    </button>
                    <span className="popover-foot-hint">设置会同步到之后打开的书</span>
                  </div>
                </div>
              )}
            </div>
            <div className="tool-wrap">
              <button
                type="button"
                className={cx('reader-tool', sizeOpen && 'is-active')}
                title="书页大小"
                aria-label="书页大小"
                aria-expanded={sizeOpen}
                onClick={() => {
                  setTypographyOpen(false);
                  setSizeOpen((value) => !value);
                }}
              >
                <Ruler size={18} strokeWidth={1.65} />
              </button>
              {sizeOpen && (
                <div className="reader-popover size-popover" role="dialog" aria-label="书页大小">
                  <div className="popover-head">
                    <div>
                      <div className="eyebrow">PAGE SIZE</div>
                      <h3>书页大小</h3>
                    </div>
                    <button type="button" className="icon-btn" aria-label="关闭" onClick={() => setSizeOpen(false)}>
                      <X size={16} />
                    </button>
                  </div>
                  <p className="size-intro">
                    {comicMode
                      ? '这里只改变书页的大小；漫画画面本身的大小请在顶部的「画面大小」里单独调整，二者互不影响。'
                      : '在「只留书页」中，书页会铺满窗口；拖动窗口任意一条边或一个角，就能随意改变它的大小。'}
                  </p>
                  <button
                    type="button"
                    className={cx('size-auto-row', settings.pageAuto && 'is-on')}
                    role="switch"
                    aria-checked={settings.pageAuto}
                    aria-label="跟随窗口可用空间"
                    title="开启后，书页会随窗口和侧栏自动伸缩；页边距仍保持固定"
                    onClick={() => onUpdateSettings({ pageAuto: !settings.pageAuto })}
                  >
                    <span>
                      <strong>跟随窗口可用空间</strong>
                      <small>书页随窗口和侧栏自动伸缩</small>
                    </span>
                    <span className="switch-ui" />
                  </button>
                  <div className={cx('size-controls', settings.pageAuto && 'is-disabled')}>
                    <div className="size-control-row">
                      <label htmlFor="page-width-range">宽度</label>
                      <input
                        id="page-width-range"
                        type="range"
                        min={380}
                        max={1400}
                        step={10}
                        value={settings.pageWidth}
                        disabled={settings.pageAuto}
                        onChange={(event) => updatePageSizeAndExitAuto({ pageWidth: Number(event.target.value) })}
                      />
                      <div className="size-number-wrap">
                        <input
                          type="number"
                          min={380}
                          max={1400}
                          step={10}
                          value={settings.pageWidth}
                          disabled={settings.pageAuto}
                          onChange={(event) =>
                            updatePageSizeAndExitAuto({
                              pageWidth: clamp(Number(event.target.value) || 760, 380, 1400),
                            })
                          }
                          aria-label="书页宽度"
                        />
                        <span>px</span>
                      </div>
                    </div>
                    <div className="size-control-row">
                      <label htmlFor="page-height-range">高度</label>
                      <input
                        id="page-height-range"
                        type="range"
                        min={420}
                        max={1400}
                        step={10}
                        value={settings.pageHeight}
                        disabled={settings.pageAuto}
                        onChange={(event) => updatePageSizeAndExitAuto({ pageHeight: Number(event.target.value) })}
                      />
                      <div className="size-number-wrap">
                        <input
                          type="number"
                          min={420}
                          max={1400}
                          step={10}
                          value={settings.pageHeight}
                          disabled={settings.pageAuto}
                          onChange={(event) =>
                            updatePageSizeAndExitAuto({
                              pageHeight: clamp(Number(event.target.value) || 760, 420, 1400),
                            })
                          }
                          aria-label="书页高度"
                        />
                        <span>px</span>
                      </div>
                    </div>
                  </div>
                  {!pdfContent && !comicMode && (
                    <div className="size-margin-block">
                      <div className="popover-label">
                        <span>页边距（固定）</span>
                        <small>改变窗口大小时保持不变</small>
                      </div>
                      <div className="size-control-row">
                        <label htmlFor="page-margin-x">左右</label>
                        <input
                          id="page-margin-x"
                          type="range"
                          min={0}
                          max={160}
                          step={2}
                          value={settings.pageMarginX}
                          onChange={(event) => onUpdateSettings({ pageMarginX: Number(event.target.value) })}
                        />
                        <div className="size-number-wrap">
                          <input
                            type="number"
                            min={0}
                            max={160}
                            step={2}
                            value={settings.pageMarginX}
                            onChange={(event) =>
                              onUpdateSettings({
                                pageMarginX: clamp(Number(event.target.value) || 0, 0, 160),
                              })
                            }
                            aria-label="左右页边距"
                          />
                          <span>px</span>
                        </div>
                      </div>
                      <div className="size-control-row">
                        <label htmlFor="page-margin-y">上下</label>
                        <input
                          id="page-margin-y"
                          type="range"
                          min={0}
                          max={120}
                          step={2}
                          value={settings.pageMarginY}
                          onChange={(event) => onUpdateSettings({ pageMarginY: Number(event.target.value) })}
                        />
                        <div className="size-number-wrap">
                          <input
                            type="number"
                            min={0}
                            max={120}
                            step={2}
                            value={settings.pageMarginY}
                            onChange={(event) =>
                              onUpdateSettings({
                                pageMarginY: clamp(Number(event.target.value) || 0, 0, 120),
                              })
                            }
                            aria-label="上下页边距"
                          />
                          <span>px</span>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="page-bg-block">
                    <div className="popover-label">
                      <span>书页背景</span>
                      <small>
                        {settings.pageBgMode === 'theme'
                          ? '跟随主题纸色'
                          : settings.pageBgMode === 'solid'
                            ? '纯色'
                            : settings.pageBgImage
                              ? '自定义图片'
                              : '自定义图片 · 未选择'}
                      </small>
                    </div>
                    <div className="page-bg-tabs" role="group" aria-label="书页背景类型">
                      {([
                        { id: 'theme', label: '跟随主题' },
                        { id: 'solid', label: '纯色' },
                        { id: 'image', label: '图片' },
                      ] as const).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          className={cx('page-bg-tab', settings.pageBgMode === tab.id && 'is-active')}
                          aria-pressed={settings.pageBgMode === tab.id}
                          onClick={() => {
                            if (tab.id === 'theme') {
                              onUpdateSettings({ pageBgMode: 'theme' });
                            } else if (tab.id === 'solid') {
                              onUpdateSettings({
                                pageBgMode: 'solid',
                                pageBgDim: settings.pageBgMode === 'solid' ? settings.pageBgDim : 0,
                              });
                            } else {
                              onUpdateSettings({
                                pageBgMode: 'image',
                                pageBgDim:
                                  settings.pageBgMode === 'image'
                                    ? settings.pageBgDim
                                    : settings.pageBgImage
                                      ? settings.pageBgDim
                                      : 30,
                              });
                            }
                          }}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>
                    {settings.pageBgMode === 'solid' && (
                      <div className="page-bg-color-row">
                        <input
                          type="color"
                          value={settings.pageBgColor}
                          aria-label="书页背景颜色"
                          onChange={(event) => onUpdateSettings({ pageBgColor: event.target.value })}
                        />
                        <span className="page-bg-hex">{settings.pageBgColor.toUpperCase()}</span>
                        <div className="page-bg-swatches">
                          {[
                            ['#F7F2E8', '素纸'],
                            ['#FFFFFF', '纯白'],
                            ['#EFE2CA', '暖棕'],
                            ['#E3EADF', '松绿'],
                            ['#DCE5EF', '雾蓝'],
                            ['#2A2D31', '墨黑'],
                          ].map(([color, name]) => (
                            <button
                              key={color}
                              type="button"
                              className={cx(
                                'page-bg-swatch',
                                settings.pageBgColor.toLowerCase() === color.toLowerCase() && 'is-active'
                              )}
                              style={{ background: color }}
                              title={name}
                              aria-label={`书页背景色：${name}`}
                              onClick={() => onUpdateSettings({ pageBgColor: color })}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                    {settings.pageBgMode === 'image' && (
                      <>
                        <div className="page-bg-image-row">
                          {settings.pageBgImage ? (
                            <img className="page-bg-thumb" src={settings.pageBgImage} alt="当前书页背景" />
                          ) : (
                            <div className="page-bg-empty">未选择</div>
                          )}
                          <div className="page-bg-image-actions">
                            <button
                              type="button"
                              className="btn btn-ghost page-bg-pick"
                              onClick={() => bgInputRef.current?.click()}
                            >
                              {settings.pageBgImage ? '更换图片' : '选择图片'}
                            </button>
                            {settings.pageBgImage && (
                              <button
                                type="button"
                                className="text-btn"
                                onClick={() => onUpdateSettings({ pageBgImage: '', pageBgLuma: 0.5 })}
                              >
                                移除图片
                              </button>
                            )}
                          </div>
                          <input
                            ref={bgInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/gif"
                            aria-label="选择书页背景图片"
                            style={{ display: 'none' }}
                            onChange={(event) => void handlePageBackgroundFile(event)}
                          />
                        </div>
                        <div className="page-bg-fit-row">
                          <span>铺放方式</span>
                          <div className="page-bg-fit" role="group" aria-label="背景图片铺放方式">
                            {([
                              { id: 'cover', label: '铺满' },
                              { id: 'contain', label: '完整' },
                              { id: 'tile', label: '平铺' },
                            ] as const).map((fit) => (
                              <button
                                key={fit.id}
                                type="button"
                                className={settings.pageBgFit === fit.id ? 'is-active' : ''}
                                aria-pressed={settings.pageBgFit === fit.id}
                                onClick={() => onUpdateSettings({ pageBgFit: fit.id })}
                              >
                                {fit.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                    {settings.pageBgMode !== 'theme' && (
                      <>
                        <div className="size-control-row page-bg-dim-row">
                          <label htmlFor="page-bg-dim">背景遮罩</label>
                          <input
                            id="page-bg-dim"
                            type="range"
                            min={0}
                            max={80}
                            step={5}
                            value={settings.pageBgDim}
                            onChange={(event) => onUpdateSettings({ pageBgDim: Number(event.target.value) })}
                          />
                          <span className="page-bg-dim-val">{settings.pageBgDim}%</span>
                        </div>
                        <p className="page-bg-hint">
                          遮罩把背景轻轻罩向当前主题的纸色，让文字更清楚；设为 0 可看原色或原图。文字颜色会自动按背景明暗调整。
                        </p>
                      </>
                    )}
                  </div>
                  <div className="size-presets">
                    {[
                      { label: '小巧', w: 560, h: 680 },
                      { label: '舒适', w: 760, h: 760 },
                      { label: '宽幅', w: 980, h: 760 },
                      { label: '大页', w: 1160, h: 960 },
                    ].map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={cx(
                          'size-preset',
                          !settings.pageAuto && settings.pageWidth === preset.w && settings.pageHeight === preset.h && 'is-active'
                        )}
                        onClick={() => onUpdateSettings({ pageAuto: false, pageWidth: preset.w, pageHeight: preset.h })}
                      >
                        <strong>{preset.label}</strong>
                        <small>{preset.w} × {preset.h}</small>
                      </button>
                    ))}
                  </div>
                  <div className="size-current">
                    <span>{comicMode ? '当前书页' : '当前显示'}</span>
                    <strong>{surfaceSize.width || '—'} × {surfaceSize.height || '—'} px</strong>
                    {pdfContent && <small>PDF 按原比例缩放显示</small>}
                  </div>
                  <div className="size-foot">
                    {pdfContent && (
                      <div className="pdf-fit-switch">
                        <span>PDF 适配</span>
                        <div className="segmented-mini">
                          <button
                            type="button"
                            className={settings.pdfFit === 'page' ? 'is-active' : ''}
                            onClick={() => onUpdateSettings({ pdfFit: 'page' })}
                          >
                            整页
                          </button>
                          <button
                            type="button"
                            className={settings.pdfFit === 'width' ? 'is-active' : ''}
                            onClick={() => onUpdateSettings({ pdfFit: 'width' })}
                          >
                            适合宽度
                          </button>
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      className="btn btn-ink size-pure-btn"
                      onClick={() => {
                        setSizeOpen(false);
                        void enterPure();
                      }}
                    >
                      <Expand size={15} />
                      进入只留书页
                    </button>
                  </div>
                </div>
              )}
            </div>
            <button
              type="button"
              className="pure-mode-button"
              title="只留书页 · 进入纯净阅读 (P)"
              onClick={() => void enterPure()}
            >
              <Expand size={15} />
              <span>只留书页</span>
            </button>
            <WindowControls />
          </div>
        </header>
      )}

      <div className="reader-body">
        {!pure && panelTab && (
          <aside className="reader-panel" aria-label="阅读面板">
            <div className="panel-tabs" role="tablist">
              {tabItems.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={panelTab === item.key}
                  className={cx('panel-tab', panelTab === item.key && 'is-active')}
                  onClick={() => {
                    setPanelTab(item.key);
                    if (item.key === 'search') setSearchFocusTick((value) => value + 1);
                  }}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
              <button
                type="button"
                className="panel-close"
                aria-label="收起面板"
                title="收起面板"
                onClick={() => setPanelTab(null)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="panel-body">
              {panelTab === 'toc' && renderToc()}
              {panelTab === 'bookmarks' && renderBookmarks()}
              {panelTab === 'excerpts' && renderExcerpts()}
              {panelTab === 'search' && renderSearch()}
            </div>
            <div className="panel-foot-note">
              <span>{book.title}</span>
              <span>{book.format.toUpperCase()}</span>
            </div>
          </aside>
        )}

        <div className="reader-stage" ref={stageRef}>
          {loading ? (
            <div className="reader-loading">
              <div className="reader-loading-mark">
                <img src="./mark.png" alt="" draggable={false} />
              </div>
              <div className="reader-loading-text">正在翻开《{book.title}》…</div>
              <div className="reader-loading-bar"><span /></div>
            </div>
          ) : loadError ? (
            <div className="reader-error">
              <div className="reader-error-icon"><Bookmark size={24} /></div>
              <h2>这本书没能翻开</h2>
              <p>{loadError}</p>
              <div className="reader-error-actions">
                <button type="button" className="btn btn-ghost" onClick={onClose}>回到书架</button>
                <button type="button" className="btn btn-primary" onClick={() => setReloadTick((value) => value + 1)}>
                  <RotateCcw size={15} />
                  再试一次
                </button>
              </div>
            </div>
          ) : (
            <div
              ref={surfaceRef}
              className={cx(stageClassName, turnSheet && 'has-turn-sheet')}
        style={pageSurfaceStyle}
              onClick={handleSurfaceClick}
              onMouseDown={handleSurfaceMouseDown}
              onMouseUp={handleSelectionMouseUp}
              onContextMenu={handleSurfaceContextMenu}
            >
              {reflowContent && chapterError ? (
                <div className="reader-error chapter-error">
                  <div className="reader-error-icon"><Bookmark size={24} /></div>
                  <h2>这一章没能展开</h2>
                  <p>{chapterError}</p>
                  <div className="reader-error-actions">
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setChapterError(null);
                        setChapterLoadTick((value) => value + 1);
                      }}
                    >
                      <RotateCcw size={15} />
                      再试一次
                    </button>
                  </div>
                </div>
              ) : reflowContent && !chapterReady ? (
                <div className="chapter-loading" role="status">
                  <LoaderCircle size={17} className="spin" />
                  <span>正在展开这一章…</span>
                </div>
              ) : reflowContent && comicMode ? (
                <div className="comic-viewport" ref={comicViewportRef} onWheel={handleComicWheel}>
                  {comicImage && comicDisplayW > 0 ? (
                    <img
                      className="comic-page-image"
                      src={comicImage.src}
                      alt={comicImage.alt || `第 ${chapterIndex + 1} 页`}
                      draggable={false}
                      style={{ width: `${comicDisplayW}px`, height: `${comicDisplayH}px` }}
                    />
                  ) : (
                    <div className="comic-page-missing">这一页没有可显示的图片</div>
                  )}
                </div>
              ) : reflowContent && verticalMode ? (
                <div
                  className="reflow-scroll"
                  ref={scrollRef}
                  onScroll={updateScrollMetrics}
                  onWheel={handleReflowWheel}
                  style={
                    {
                      '--scroll-pad-top': `${reflowMetrics.padY}px`,
                      '--scroll-pad-bottom': `${reflowMetrics.padY}px`,
                      '--scroll-fade-a': `${Math.round(reflowMetrics.padY * 0.35)}px`,
                      '--scroll-fade-b': `${Math.round(reflowMetrics.padY * 0.75)}px`,
                    } as CSSProperties
                  }
                >
                  <div
                    ref={flowRef}
                    className="reflow-scroll-inner"
                    style={{
                      width: `${reflowMetrics.measure}px`,
                      marginLeft: `${reflowMetrics.inset}px`,
                      paddingTop: `${reflowMetrics.padY}px`,
                      paddingBottom: `${reflowMetrics.padY}px`,
                    }}
                    onLoadCapture={() => setContentTick((value) => value + 1)}
                  >
                    {loadedChapter && loadedChapter.index === chapterIndex && (
                      <section
                        key={`${book.id}-${chapterIndex}-${chapterLoadTick}`}
                        className={cx('chapter', loadedChapter.chapter.cover && 'is-cover-chapter')}
                        data-chapter-index={chapterIndex}
                        data-chapter-id={loadedChapter.chapter.id}
                        dangerouslySetInnerHTML={{ __html: loadedChapter.chapter.html }}
                      />
                    )}
                  </div>
                </div>
              ) : reflowContent ? (
                <div
                  className="reflow-viewport"
                  style={{ clipPath: `inset(0 ${Math.max(0, reflowMetrics.inset - 1)}px)` }}
                >
                  <div
                    key={`${book.id}-${chapterIndex}-${chapterLoadTick}`}
                    ref={flowRef}
                    className="reflow-flow"
                    style={flowStyle}
                    onLoadCapture={() => setContentTick((value) => value + 1)}
                  >
                    {loadedChapter && loadedChapter.index === chapterIndex && (
                      <section
                        className={cx('chapter', loadedChapter.chapter.cover && 'is-cover-chapter')}
                        data-chapter-index={chapterIndex}
                        data-chapter-id={loadedChapter.chapter.id}
                        dangerouslySetInnerHTML={{ __html: loadedChapter.chapter.html }}
                      />
                    )}
                  </div>
                </div>
              ) : pdfContent ? (
                <>
                  <div
                    ref={pdfScrollRef}
                    className={cx('pdf-page-scroll', settings.pdfFit === 'width' && 'is-fit-width')}
                  >
                    <div ref={pdfHostRef} className="pdf-canvas-host" />
                  </div>
                  {pdfBusy && (
                    <div className="pdf-busy">
                      <LoaderCircle size={17} className="spin" />
                      <span>正在铺开这一页…</span>
                    </div>
                  )}
                  {pdfError && (
                    <div className="pdf-render-error">
                      <p>{pdfError}</p>
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReloadTick((value) => value + 1)}>
                        重新载入
                      </button>
                    </div>
                  )}
                </>
              ) : null}

              {turnSheet && !verticalMode && !comicMode && (
                <div
                  key={turnSheet.nonce}
                  ref={sheetRef}
                  className={cx(
                    'page-turn-sheet',
                    `turn-${turnSheet.mode}`,
                    turnSheet.dir > 0 ? 'is-next' : 'is-prev'
                  )}
          aria-hidden="true"
          style={pageBgStyle}
          onAnimationEnd={() => setTurnSheet(null)}
                  dangerouslySetInnerHTML={{ __html: turnSheet.html }}
                />
              )}

              {pure && pureHint && (
                <div className="pure-hint" role="status">
                  <span className="pure-hint-dot" />
                  只留书页
                  <i />
                  拖顶部移动窗口
                  <i />
                  拖边缘缩放
                  <i />
                  {verticalMode ? '滚轮 / ↑↓ 滚动' : '左键下一页 · 右键上一页'}
                  <i />
                  <kbd>Esc</kbd> 退出
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!pure && (
        <footer className="reader-foot">
          <div className="foot-left">
            <span className="foot-chapter" title={currentChapterLabel}>{currentChapterLabel || '—'}</span>
          </div>
          <div className="foot-center">
            <button
              type="button"
              className="foot-nav-btn"
              onClick={prevPage}
              disabled={!canPrev}
              aria-label={verticalMode ? '向上滚动' : '上一页'}
              title={verticalMode ? '向上滚动 (← / PageUp)' : '上一页 (← / PageUp)'}
            >
              <ChevronLeft size={18} />
            </button>
            <span className="foot-page-label">
              {loading || loadError
                ? '— / —'
                : pdfContent
                  ? `第 ${pdfPage} / ${pdfContent.numPages} 页`
                  : chapterError
                    ? '加载失败'
                    : !chapterReady
                      ? '正在载入…'
                      : comicMode
                        ? `第 ${chapterIndex + 1} / ${chapterCount} 页`
                        : verticalMode
                          ? `滚动 ${Math.round(scrollProgress * 100)}%`
                          : `本章 ${chapterPage + 1} / ${chapterPages} 页`}
            </span>
            {pdfContent ? (
              <input
                type="range"
                className="foot-slider"
                min={0}
                max={Math.max(0, pdfContent.numPages - 1)}
                step={1}
                value={Math.max(0, pdfPage - 1)}
                disabled={loading || pdfContent.numPages <= 1}
                onChange={(event) => goToPdfPage(Number(event.target.value) + 1)}
                aria-label="阅读进度"
              />
            ) : (
              <input
                type="range"
                className="foot-slider"
                min={0}
                max={1000}
                step={1}
                value={sliderPreview ?? Math.round(progress * 1000)}
                disabled={!chapterReady}
                onChange={(event) => setSliderPreview(Number(event.target.value))}
                onPointerUp={(event) => {
                  const value = Number(event.currentTarget.value);
                  setSliderPreview(null);
                  if (Math.abs(value / 1000 - progress) > 0.001) jumpToProgress(value / 1000);
                }}
                onKeyUp={(event) => {
                  if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
                    const value = Number(event.currentTarget.value);
                    setSliderPreview(null);
                    if (Math.abs(value / 1000 - progress) > 0.001) jumpToProgress(value / 1000);
                  }
                }}
                aria-label="阅读进度"
              />
            )}
            <button
              type="button"
              className="foot-nav-btn"
              onClick={nextPage}
              disabled={!canNext}
              aria-label={verticalMode ? '向下滚动' : '下一页'}
              title={verticalMode ? '向下滚动 (→ / Space)' : '下一页 (→ / Space)'}
            >
              <ChevronRight size={18} />
            </button>
          </div>
          <div className="foot-right">
            <button
              type="button"
              className={cx('foot-bookmark', currentBookmark && 'is-active')}
              onClick={toggleBookmark}
              disabled={loading || Boolean(loadError) || Boolean(reflowContent && !chapterReady)}
              title={
                verticalMode
                  ? currentBookmark
                    ? '取下当前位置的书签 (B)'
                    : '为当前位置夹上书签 (B)'
                  : currentBookmark
                    ? '取下当前页书签 (B)'
                    : '为当前页夹上书签 (B)'
              }
              aria-pressed={Boolean(currentBookmark)}
            >
              <Bookmark size={16} fill={currentBookmark ? 'currentColor' : 'none'} />
              <span>{currentBookmark ? '已加书签' : '书签'}</span>
            </button>
            <span className="foot-percent">{Math.round(progress * 100)}%</span>
          </div>
        </footer>
      )}

      {(typographyOpen || sizeOpen) && (
        <div
          className="popover-dismiss"
          onClick={() => {
            setTypographyOpen(false);
            setSizeOpen(false);
          }}
        />
      )}

      {selection && !noteDraft && !loading && (
        <div className="selection-toolbar" style={selectionToolbarStyle} onMouseDown={(event) => event.preventDefault()}>
          <div className="selection-colors">
            {HIGHLIGHT_COLORS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`selection-color color-${item.key}`}
                title={`${item.label}高亮`}
                aria-label={`${item.label}高亮`}
                onClick={() => quickHighlight(item.key)}
              />
            ))}
          </div>
          <span className="selection-divider" />
          <button type="button" className="selection-note-btn" onClick={beginNoteFromSelection}>
            <StickyNote size={14} />
            写想法
          </button>
        </div>
      )}

      {noteDraft && (
        <NoteComposer
          key={noteDraft.excerptId || `${noteDraft.chapter}-${noteDraft.start}`}
          draft={noteDraft}
          onClose={closeComposer}
          onSave={saveNoteDraft}
        />
      )}

      <div className="reader-corner-hint" aria-hidden="true">
        {pure ? null : (
          <>
            <CornerDownLeft size={12} />
            <span>按 <kbd>P</kbd> 只留书页 · <kbd>Esc</kbd> 返回</span>
          </>
        )}
      </div>
    </div>
  );
}
