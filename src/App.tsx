import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, RotateCcw, X } from 'lucide-react';
import Sidebar from './components/Sidebar';
import LibraryView from './components/LibraryView';
import NotesView from './components/NotesView';
import FontsView from './components/FontsView';
import SettingsView from './components/SettingsView';
import ReaderView, { type ReaderInitialState } from './components/ReaderView';
import WindowControls from './components/WindowControls';
import WindowResizeHandles from './components/WindowResizeHandles';
import Toaster from './components/Toaster';
import ConfirmDialog, { type ConfirmRequest } from './components/ConfirmDialog';
import { createInitialState, DEFAULT_SETTINGS, type AppState, type AppView, type Book, type Bookmark, type Excerpt, type FontRecord, type ReaderSettings, type ReadingPosition, type ReaderTab } from './lib/types';
import { normalizeState } from './lib/state';
import { importBooksFromDialog, importBooksFromPaths, importDroppedBookFiles } from './lib/import';
import { loadAllCustomFonts } from './lib/fonts';
import { toast } from './lib/toast';
import { beginWindowDrag } from './lib/window-drag';

interface ReaderJump extends ReaderInitialState {
  nonce: number;
}

function BootScreen({
  label,
  error,
  onRetry,
}: {
  label: string;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="boot-screen">
      <div
        className="library-drag-zone boot-drag"
        onPointerDown={(event) => {
          if (event.button === 0) beginWindowDrag(event);
        }}
        onDoubleClick={() => {
          window.zhijian.toggleMaximize().catch(() => {});
        }}
      />
      <div className="boot-orb boot-orb-a" aria-hidden="true" />
      <div className="boot-orb boot-orb-b" aria-hidden="true" />
      <div className="boot-content">
        <img src="./mark.png" alt="" className="boot-mark" draggable={false} />
        <div className="boot-name">纸间</div>
        <div className="boot-en">BETWEEN PAGES</div>
        {error ? (
          <>
            <p className="boot-error">{error}</p>
            <button type="button" className="btn btn-cream" onClick={onRetry}>
              <RotateCcw size={15} />
              再试一次
            </button>
          </>
        ) : (
          <>
            <div className="boot-line">
              <span />
            </div>
            <div className="boot-label">{label || '正在展开书页…'}</div>
          </>
        )}
      </div>
      <div className="boot-quote">一个人，一本书，一段安静的时间。</div>
      <WindowControls />
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [ready, setReady] = useState(false);
  const [booting, setBooting] = useState(true);
  const [bootLabel, setBootLabel] = useState('正在展开书页…');
  const [bootError, setBootError] = useState<string | null>(null);
  const [view, setView] = useState<AppView>('library');
  const [currentBookId, setCurrentBookId] = useState<string | null>(null);
  const [readerJump, setReaderJump] = useState<ReaderJump | null>(null);
  const [importingBooks, setImportingBooks] = useState(false);
  const [importLabel, setImportLabel] = useState('');
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [fallbackInfo, setFallbackInfo] = useState<{ userData: string } | null>(null);
  const [fallbackDismissed, setFallbackDismissed] = useState(false);

  const latestRef = useRef<AppState | null>(null);
  const importBusyRef = useRef(false);
  const bootStartedRef = useRef(false);

  const book = currentBookId && state ? state.books.find((item) => item.id === currentBookId) || null : null;

  useEffect(() => {
    latestRef.current = state;
  }, [state]);

  const openBook = useCallback((bookId: string) => {
    const current = latestRef.current;
    if (!current) return;
    const target = current.books.find((item) => item.id === bookId);
    if (!target) return;
    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        lastBookId: bookId,
        books: prev.books.map((item) => (item.id === bookId ? { ...item, lastOpenedAt: Date.now() } : item)),
      };
    });
    setReaderJump(null);
    setCurrentBookId(bookId);
  }, []);

  const openAt = useCallback((bookId: string, anchor: ReadingPosition, excerptId?: string) => {
    if (!bookId) return;
    const current = latestRef.current;
    if (!current) return;
    if (!current.books.some((item) => item.id === bookId)) return;
    setState((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        lastBookId: bookId,
        books: prev.books.map((item) => (item.id === bookId ? { ...item, lastOpenedAt: Date.now() } : item)),
      };
    });
    setReaderJump({
      anchor,
      initialTab: excerptId ? 'excerpts' : null,
      focusExcerptId: excerptId || null,
      nonce: Date.now(),
    });
    setCurrentBookId(bookId);
  }, []);

  const handleBookImport = useCallback(async (source: 'picker' | File[]) => {
    if (importBusyRef.current) return;
    const current = latestRef.current;
    if (!current) return;
    importBusyRef.current = true;
    setImportingBooks(true);
    setImportLabel(source === 'picker' ? '正在挑选要放进书架的书…' : '正在把书放进书架…');
    try {
      let outcome;
      if (source === 'picker') {
        outcome = await importBooksFromDialog(current.books);
      } else {
        setImportLabel('正在整理拖入的书页…');
        outcome = await importDroppedBookFiles(source, current.books);
      }
      if (!outcome) return;
      if (outcome.books.length > 0) {
        setState((prev) => {
          if (!prev) return prev;
          return { ...prev, books: [...outcome.books, ...prev.books], seededDemo: true };
        });
        toast(`已收入 ${outcome.books.length} 本书，去书架上看看吧。`, 'success');
      }
      if (outcome.duplicates.length > 0) {
        toast(`${outcome.duplicates.length} 本已在书架中，已为你略过。`, 'info');
      }
      if (outcome.failed.length > 0) {
        const first = outcome.failed[0];
        const suffix = outcome.failed.length > 1 ? `，另有 ${outcome.failed.length - 1} 个未导入` : '';
        toast(`《${first.name}》未能导入：${first.error}${suffix}`, 'error');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '导入书籍时出了点问题。', 'error');
    } finally {
      importBusyRef.current = false;
      setImportingBooks(false);
      setImportLabel('');
    }
  }, []);

  const handleOpenPaths = useCallback(async (paths: string[]) => {
    const current = latestRef.current;
    if (!current || paths.length === 0) return;
    for (const path of paths) {
      const name = path.split(/[\\/]/).pop() || '';
      const existing = current.books.find((item) => item.originalName.toLowerCase() === name.toLowerCase());
      if (existing) {
        openBook(existing.id);
        return;
      }
    }
    try {
      const outcome = await importBooksFromPaths(paths, current.books);
      if (outcome.books.length > 0) {
        setState((prev) => {
          if (!prev) return prev;
          return { ...prev, books: [...outcome.books, ...prev.books], seededDemo: true };
        });
        openBook(outcome.books[0].id);
      } else if (outcome.failed.length > 0) {
        toast(`未能打开文件：${outcome.failed[0].error}`, 'error');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '打开文件失败。', 'error');
    }
  }, [openBook]);

  const seedAndLoad = useCallback(async () => {
    if (bootStartedRef.current) return;
    bootStartedRef.current = true;
    setBooting(true);
    setBootError(null);
    setBootLabel('正在展开书页…');
    try {
      if (!window.zhijian) throw new Error('请通过纸间 Windows 桌面应用打开。');
      const started = Date.now();
      let raw: unknown = null;
      try {
        raw = await window.zhijian.loadState();
      } catch {
        raw = null;
      }
      let next: AppState;
      let launchPaths: string[] = [];

      if (raw) {
        next = normalizeState(raw);
      } else {
        next = createInitialState();
        setBootLabel('正在为你整理第一排书…');
        try {
          const paths = await window.zhijian.getDemoBookPaths();
          if (paths.length > 0) {
            const outcome = await importBooksFromPaths(paths, [], {
              isDemo: true,
              onProgress: (done, total, name) => {
                if (name) setBootLabel(`正在整理第 ${Math.min(total, done + 1)} 本 · ${name}`);
              },
            });
            next.books = outcome.books;
          }
        } catch (error) {
          console.warn('[zhijian] demo seeding failed', error);
        }
        next.seededDemo = true;
      }

      if (next.fonts.length > 0) {
        try {
          await loadAllCustomFonts(next.fonts);
        } catch {
          /* a broken font should never stop the library from opening */
        }
      }

      try {
        launchPaths = await window.zhijian.consumeLaunchFiles();
      } catch {
        launchPaths = [];
      }

      const remaining = 360 - (Date.now() - started);
      if (remaining > 0) await new Promise((resolve) => window.setTimeout(resolve, remaining));

      latestRef.current = next;
      setState(next);
      setReady(true);
      setBooting(false);
      window.zhijian
        .getAppInfo()
        .then((info) => {
          if (info.fallbackData) setFallbackInfo({ userData: info.userData });
        })
        .catch(() => {});
      if (launchPaths.length > 0) window.setTimeout(() => void handleOpenPaths(launchPaths), 80);
    } catch (error) {
      setBootError(error instanceof Error ? error.message : '启动时出了点问题。');
      setBooting(false);
    } finally {
      bootStartedRef.current = false;
    }
  }, [handleOpenPaths]);

  useEffect(() => {
    void seedAndLoad();
  }, [seedAndLoad]);

  // Persist every meaningful change, and flush synchronously when the window closes.
  useEffect(() => {
    if (!ready || !state) return;
    const timer = window.setTimeout(() => {
      window.zhijian.saveState(state).catch((error) => {
        console.warn('[zhijian] state save failed', error);
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [state, ready]);

  useEffect(() => {
    if (!ready) return;
    const flush = () => {
      if (latestRef.current) window.zhijian.saveStateSync(latestRef.current);
    };
    window.addEventListener('beforeunload', flush);
    const off = window.zhijian.onOpenFiles((paths) => {
      void handleOpenPaths(paths);
    });
    return () => {
      window.removeEventListener('beforeunload', flush);
      off();
    };
  }, [ready, handleOpenPaths]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (book) document.title = `${book.title} · 纸间`;
    else document.title = '纸间 · 只留书页';
  }, [book]);

  const updateBook = useCallback((bookId: string, patch: Partial<Book>) => {
    setState((prev) => {
      if (!prev) return prev;
      let changed = false;
      const books = prev.books.map((item) => {
        if (item.id !== bookId) return item;
        changed = true;
        return { ...item, ...patch };
      });
      return changed ? { ...prev, books } : prev;
    });
  }, []);

  const recordReading = useCallback((bookId: string, seconds: number) => {
    if (seconds <= 0) return;
    setState((prev) => {
      if (!prev) return prev;
      const today = new Date();
      const key = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      return {
        ...prev,
        books: prev.books.map((item) =>
          item.id === bookId ? { ...item, readingSeconds: item.readingSeconds + seconds } : item
        ),
        stats: {
          readingSeconds: prev.stats.readingSeconds + seconds,
          daily: { ...prev.stats.daily, [key]: (prev.stats.daily[key] || 0) + seconds },
        },
      };
    });
  }, []);

  const saveBookmark = useCallback((bookmark: Bookmark) => {
    setState((prev) => {
      if (!prev) return prev;
      const exists = prev.bookmarks.some((item) => item.id === bookmark.id);
      return {
        ...prev,
        bookmarks: exists ? prev.bookmarks.map((item) => (item.id === bookmark.id ? bookmark : item)) : [bookmark, ...prev.bookmarks],
      };
    });
    toast('已夹上书签，想回来时随时回来。', 'success');
  }, []);

  const deleteBookmark = useCallback((bookmarkId: string) => {
    setState((prev) => (prev ? { ...prev, bookmarks: prev.bookmarks.filter((item) => item.id !== bookmarkId) } : prev));
    toast('已取下这枚书签。', 'info');
  }, []);

  const saveExcerpt = useCallback((excerpt: Excerpt) => {
    let existed = false;
    setState((prev) => {
      if (!prev) return prev;
      existed = prev.excerpts.some((item) => item.id === excerpt.id);
      return {
        ...prev,
        excerpts: existed
          ? prev.excerpts.map((item) => (item.id === excerpt.id ? excerpt : item))
          : [excerpt, ...prev.excerpts],
      };
    });
    toast(existed ? '想法已保存。' : excerpt.note ? '已留下摘录与想法。' : '已留下这行摘录。', 'success');
  }, []);

  const deleteExcerpt = useCallback((excerptId: string) => {
    setState((prev) => (prev ? { ...prev, excerpts: prev.excerpts.filter((item) => item.id !== excerptId) } : prev));
    toast('已删除这条摘录。', 'info');
  }, []);

  const addFonts = useCallback((records: FontRecord[]) => {
    if (!records.length) return;
    setState((prev) => {
      if (!prev) return prev;
      const existing = new Set(prev.fonts.map((font) => font.id));
      return { ...prev, fonts: [...prev.fonts, ...records.filter((font) => !existing.has(font.id))] };
    });
  }, []);

  const deleteFont = useCallback(async (font: FontRecord) => {
    try {
      await window.zhijian.deleteFont(font.storedName);
      setState((prev) => {
        if (!prev) return prev;
        const wasDefault = prev.settings.fontKey === `custom:${font.id}`;
        return {
          ...prev,
          fonts: prev.fonts.filter((item) => item.id !== font.id),
          settings: wasDefault ? { ...prev.settings, fontKey: 'serif' } : prev.settings,
        };
      });
      toast(`已移除字体「${font.name}」。`, 'info');
    } catch (error) {
      toast(error instanceof Error ? error.message : '移除字体失败。', 'error');
    }
  }, []);

  const setDefaultFont = useCallback((fontKey: string) => {
    setState((prev) => (prev ? { ...prev, settings: { ...prev.settings, fontKey } } : prev));
  }, []);

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    setState((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev));
  }, []);

  const resetSettings = useCallback(() => {
    setState((prev) => (prev ? { ...prev, settings: { ...DEFAULT_SETTINGS } } : prev));
  }, []);

  const requestDeleteBook = useCallback((target: Book) => {
    setConfirm({
      title: `把《${target.title}》移出书架？`,
      message: '这本书的阅读进度、书签与摘录也会一起移除；电脑里的原始文件不会被删除。',
      confirmLabel: '移出书架',
      cancelLabel: '先留着',
      tone: 'danger',
      onConfirm: async () => {
        try {
          await window.zhijian.deleteBook(target.storedName);
        } catch (error) {
          toast(error instanceof Error ? error.message : '移除书籍失败。', 'error');
        }
        setState((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            books: prev.books.filter((item) => item.id !== target.id),
            bookmarks: prev.bookmarks.filter((item) => item.bookId !== target.id),
            excerpts: prev.excerpts.filter((item) => item.bookId !== target.id),
            lastBookId: prev.lastBookId === target.id ? null : prev.lastBookId,
          };
        });
        toast(`《${target.title}》已移出书架。`, 'info');
      },
    });
  }, []);

  const closeReader = useCallback(() => {
    setCurrentBookId(null);
    setReaderJump(null);
  }, []);

  if (booting || bootError) {
    return (
      <div className="app-root">
        <BootScreen label={bootLabel} error={bootError} onRetry={() => window.location.reload()} />
        <Toaster />
      </div>
    );
  }

  if (!state) {
    return (
      <div className="app-root">
        <BootScreen label="" error="没有读到书架数据。" onRetry={() => window.location.reload()} />
        <Toaster />
      </div>
    );
  }

  return (
    <div className={`app-root${book ? ' app-reading' : ''}`}>
      {book ? (
        <ReaderView
          key={`${book.id}:${readerJump?.nonce || 0}`}
          book={book}
          fonts={state.fonts}
          settings={state.settings}
          bookmarks={state.bookmarks.filter((item) => item.bookId === book.id)}
          excerpts={state.excerpts.filter((item) => item.bookId === book.id)}
          initialAnchor={readerJump?.anchor || null}
          initialTab={readerJump?.initialTab || null}
          focusExcerptId={readerJump?.focusExcerptId || null}
          onClose={closeReader}
          onUpdateSettings={updateSettings}
          onUpdateBook={updateBook}
          onSaveBookmark={saveBookmark}
          onDeleteBookmark={deleteBookmark}
          onSaveExcerpt={saveExcerpt}
          onDeleteExcerpt={deleteExcerpt}
          onReadingTime={recordReading}
        />
      ) : (
        <div className="app-shell">
          <Sidebar view={view} state={state} onNavigate={setView} />
          <main className="main-area">
            <WindowControls />
            {fallbackInfo && !fallbackDismissed && (
              <div className="fallback-banner" role="status">
                <Info size={14} />
                <span>默认数据目录不可写，书架与笔记已改存到兼容位置：</span>
                <code title={fallbackInfo.userData}>{fallbackInfo.userData}</code>
                <button
                  type="button"
                  aria-label="关闭兼容模式提示"
                  title="关闭提示"
                  onClick={() => setFallbackDismissed(true)}
                >
                  <X size={13} />
                </button>
              </div>
            )}
            {view === 'library' && (
              <LibraryView
                state={state}
                importing={importingBooks}
                importLabel={importLabel}
                onImport={(source) => void handleBookImport(source)}
                onOpenBook={openBook}
                onRequestDeleteBook={requestDeleteBook}
                onNavigate={setView}
              />
            )}
            {view === 'notes' && (
              <NotesView
                books={state.books}
                bookmarks={state.bookmarks}
                excerpts={state.excerpts}
                onOpenAt={openAt}
                onDeleteExcerpt={deleteExcerpt}
                onDeleteBookmark={deleteBookmark}
              />
            )}
            {view === 'fonts' && (
              <FontsView
                fonts={state.fonts}
                settings={state.settings}
                onAddFonts={addFonts}
                onDeleteFont={(font) => void deleteFont(font)}
                onSetDefaultFont={setDefaultFont}
              />
            )}
            {view === 'settings' && (
              <SettingsView
                state={state}
                onUpdateSettings={updateSettings}
                onResetSettings={resetSettings}
                onNavigate={setView}
              />
            )}
          </main>
        </div>
      )}
      <WindowResizeHandles />
      <Toaster />
      {confirm && <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}
