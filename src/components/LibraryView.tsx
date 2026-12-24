import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  Clock,
  LoaderCircle,
  MoreHorizontal,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AppState, Book, BookFormat, AppView } from '../lib/types';
import { dayKey, formatMinutes, greeting, percentLabel } from '../lib/utils';
import { getContinueBook, sortBooks } from '../lib/state';
import { beginWindowDrag } from '../lib/window-drag';
import BookCover from './BookCover';

type FilterKey = 'all' | BookFormat;
type SortKey = 'recent' | 'added' | 'title' | 'progress';

interface LibraryViewProps {
  state: AppState;
  importing: boolean;
  importLabel: string;
  onImport: (source: 'picker' | File[]) => void;
  onOpenBook: (bookId: string) => void;
  onRequestDeleteBook: (book: Book) => void;
  onNavigate: (view: AppView) => void;
}

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: 'all', label: '全部藏书' },
  { key: 'epub', label: 'EPUB' },
  { key: 'txt', label: 'TXT' },
  { key: 'pdf', label: 'PDF' },
];

const SORTS: Array<{ key: SortKey; label: string }> = [
  { key: 'recent', label: '最近阅读' },
  { key: 'added', label: '最近加入' },
  { key: 'title', label: '按书名' },
  { key: 'progress', label: '按进度' },
];

function WeeklyBars({ daily }: { daily: Record<string, number> }) {
  const today = new Date();
  const values: Array<{ key: string; label: string; seconds: number; isToday: boolean }> = [];
  for (let i = 6; i >= 0; i -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - i);
    values.push({
      key: dayKey(date),
      label: ['日', '一', '二', '三', '四', '五', '六'][date.getDay()],
      seconds: daily[dayKey(date)] || 0,
      isToday: i === 0,
    });
  }
  const max = Math.max(60, ...values.map((item) => item.seconds));
  return (
    <div className="weekly-bars">
      {values.map((item) => {
        const height = item.seconds > 0 ? 10 + Math.max(6, (item.seconds / max) * 36) : 6;
        return (
          <div className="weekly-bar-col" key={item.key} title={`${item.label} · ${formatMinutes(item.seconds)}`}>
            <div className="weekly-bar-track">
              <span
                className={`weekly-bar${item.isToday ? ' is-today' : ''}`}
                style={{ height: `${height}px`, opacity: item.seconds > 0 ? 1 : 0.35 }}
              />
            </div>
            <span className={`weekly-bar-label${item.isToday ? ' is-today' : ''}`}>{item.label}</span>
          </div>
        );
      })}
    </div>
  );
}

function BookCard({
  book,
  menuOpen,
  onOpenMenu,
  onCloseMenu,
  onOpen,
  onDelete,
}: {
  book: Book;
  menuOpen: boolean;
  onOpenMenu: () => void;
  onCloseMenu: () => void;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const started = book.progress > 0 || Boolean(book.lastOpenedAt);
  return (
    <article className={`book-card${menuOpen ? ' is-menu-open' : ''}`}>
      <button type="button" className="book-card-open" onClick={onOpen} aria-label={`阅读《${book.title}》`}>
        <div className="book-cover-wrap">
          <BookCover book={book} showFormat className="book-card-cover" />
          <span className="book-card-hover">
            <span className="book-card-hover-cta">
              {started ? '继续阅读' : '翻开阅读'}
              <ArrowRight size={14} />
            </span>
          </span>
        </div>
        <div className="book-card-meta">
          <div className="book-card-title">{book.title}</div>
          <div className="book-card-author">
            {book.author}
            {book.isDemo && <span className="demo-tag">示例</span>}
          </div>
          <div className="book-card-progress">
            <span className="book-progress-track">
              <span style={{ width: `${Math.round(Math.min(1, book.progress) * 100)}%` }} />
            </span>
            <span className={`book-progress-label${book.progress >= 0.999 ? ' is-done' : ''}`}>
              {percentLabel(book.progress)}
            </span>
          </div>
        </div>
      </button>
      <div className="book-menu-wrap">
        <button
          type="button"
          className="book-menu-trigger"
          aria-label={`《${book.title}》的更多操作`}
          title="更多操作"
          onClick={(event) => {
            event.stopPropagation();
            if (menuOpen) onCloseMenu();
            else onOpenMenu();
          }}
        >
          <MoreHorizontal size={18} />
        </button>
        {menuOpen && (
          <div className="book-menu" role="menu">
            <button type="button" role="menuitem" onClick={onOpen}>
              <BookOpen size={15} />
              {started ? '继续阅读' : '开始阅读'}
            </button>
            <button type="button" role="menuitem" className="is-danger" onClick={onDelete}>
              <Trash2 size={15} />
              从书架移除
            </button>
          </div>
        )}
      </div>
    </article>
  );
}

export default function LibraryView({
  state,
  importing,
  importLabel,
  onImport,
  onOpenBook,
  onRequestDeleteBook,
  onNavigate,
}: LibraryViewProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [sort, setSort] = useState<SortKey>('recent');
  const [query, setQuery] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [menuBookId, setMenuBookId] = useState<string | null>(null);
  const dragDepth = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const books = state.books;
  const continueBook = useMemo(() => getContinueBook(books), [books]);
  const featured = useMemo(
    () => continueBook || books.find((book) => book.isDemo && book.format === 'epub') || books[0] || null,
    [books, continueBook]
  );

  const visibleBooks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = books.filter((book) => {
      if (filter !== 'all' && book.format !== filter) return false;
      if (!q) return true;
      return `${book.title} ${book.author} ${book.originalName}`.toLowerCase().includes(q);
    });
    return sortBooks(filtered, sort);
  }, [books, filter, sort, query]);

  const todaySeconds = state.stats.daily[dayKey()] || 0;
  const weekSeconds = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < 7; i += 1) {
      const date = new Date();
      date.setDate(date.getDate() - i);
      sum += state.stats.daily[dayKey(date)] || 0;
    }
    return sum;
  }, [state.stats.daily]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setMenuBookId(null);
  }, [filter, sort, query]);

  const handleDragEnter = (event: React.DragEvent) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  };
  const handleDragOver = (event: React.DragEvent) => {
    if (!Array.from(event.dataTransfer.types).includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const handleDragLeave = (event: React.DragEvent) => {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  };
  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) onImport(files);
  };

  const hasFilters = query.trim().length > 0 || filter !== 'all';
  const started = featured ? featured.progress > 0 || Boolean(featured.lastOpenedAt) : false;

  return (
    <div
      className="library-view"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div
        className="library-drag-zone"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          beginWindowDrag(event);
        }}
        onDoubleClick={() => {
          window.zhijian.toggleMaximize().catch(() => {});
        }}
      />

      <header className="library-header">
        <div className="library-heading">
          <div className="eyebrow">{greeting()} · YOUR PRIVATE LIBRARY</div>
          <h1>我的书架</h1>
          <p className="library-sub">
            {books.length > 0 ? `手边有 ${books.length} 本书，慢慢读。` : '把想读的书放在手边，慢慢读。'}
          </p>
        </div>
        <div className="library-actions">
          <label className="search-box library-search">
            <Search size={17} strokeWidth={1.7} />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索书名、作者"
              aria-label="搜索书架"
            />
            {query && (
              <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}>
                <X size={14} />
              </button>
            )}
            <kbd>Ctrl F</kbd>
          </label>
          <div className="sort-control">
            <select
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
              aria-label="排序方式"
            >
              {SORTS.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
            <ChevronDown size={14} />
          </div>
          <button
            type="button"
            className="btn btn-primary import-button"
            onClick={() => onImport('picker')}
            disabled={importing}
          >
            {importing ? <LoaderCircle size={16} className="spin" /> : <Plus size={17} />}
            {importing ? '正在放入…' : '导入书籍'}
          </button>
        </div>
      </header>

      {importing && importLabel && (
        <div className="import-progress" role="status">
          <LoaderCircle size={15} className="spin" />
          <span>{importLabel}</span>
        </div>
      )}

      {books.length === 0 ? (
        <div className="empty-library">
          <div className="empty-illustration" aria-hidden="true">
            <div className="empty-page empty-page-back" />
            <div className="empty-page empty-page-front">
              <span />
              <span />
              <span />
              <span className="short" />
            </div>
            <div className="empty-sun" />
          </div>
          <div className="eyebrow">A QUIET PLACE FOR BOOKS</div>
          <h2>书架还空着</h2>
          <p>
            把 EPUB、TXT 或 PDF 放到这里。它们会安静地留在本机，
            <br />
            等你翻开，也只留书页。
          </p>
          <div className="empty-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={() => onImport('picker')}>
              <Upload size={17} />
              导入第一本书
            </button>
            <span className="empty-hint">也可以直接把书拖进窗口</span>
          </div>
          <div className="empty-formats">
            <span>EPUB</span>
            <i />
            <span>TXT</span>
            <i />
            <span>PDF</span>
          </div>
        </div>
      ) : (
        <>
          {!hasFilters && featured && (
            <section className="library-top-grid">
              <div className="continue-card">
                <div className="continue-glow" aria-hidden="true" />
                <div className="continue-seal" aria-hidden="true">
                  <span>纸</span>
                  <span>间</span>
                </div>
                <div className="continue-cover">
                  <BookCover book={featured} className="continue-book-cover" />
                </div>
                <div className="continue-copy">
                  <div className="continue-eyebrow">
                    <span className="pulse-dot" />
                    {started ? '继续上次的阅读' : '从这一本开始'}
                  </div>
                  <h2 className="continue-title">{featured.title}</h2>
                  <div className="continue-author">{featured.author}</div>
                  <p className="continue-desc">
                    {featured.description ||
                      (featured.format === 'txt'
                        ? '一册安静的文字，适合在夜里慢慢读。'
                        : featured.format === 'pdf'
                          ? '原版版式，原样呈现。'
                          : '纸页有一种很老的耐心——你翻到哪一页，它就亮在哪一页。')}
                  </p>
                  <div className="continue-progress-row">
                    <div className="continue-track">
                      <span style={{ width: `${Math.max(2, Math.round(featured.progress * 100))}%` }} />
                    </div>
                    <span>{percentLabel(featured.progress)}</span>
                    <span className="continue-format">{featured.format.toUpperCase()}</span>
                  </div>
                  <div className="continue-actions">
                    <button
                      type="button"
                      className="btn btn-cream"
                      onClick={() => onOpenBook(featured.id)}
                    >
                      {started ? '继续阅读' : '翻开这本书'}
                      <ArrowRight size={16} />
                    </button>
                    <button type="button" className="continue-link" onClick={() => onNavigate('notes')}>
                      翻翻读过的摘录
                      <ArrowUpRight size={14} />
                    </button>
                  </div>
                </div>
              </div>

              <aside className="reading-stats-card">
                <div className="stats-head">
                  <span className="eyebrow">READING RHYTHM</span>
                  <span className="stats-leaf">
                    <Sparkles size={15} />
                  </span>
                </div>
                <div className="stats-title">这一周，你读了</div>
                <div className="stats-big">
                  {weekSeconds > 0 ? formatMinutes(weekSeconds) : '0 分钟'}
                </div>
                <WeeklyBars daily={state.stats.daily} />
                <div className="stats-meta">
                  <span>
                    <Clock size={13} /> 今日 {todaySeconds > 0 ? formatMinutes(todaySeconds) : '还没开始'}
                  </span>
                  <span>{state.excerpts.length} 条摘录</span>
                </div>
                <div className="stats-quote">“书页会替你记得：你曾在这里，停过。”</div>
              </aside>
            </section>
          )}

          <section className="shelf-section">
            <div className="shelf-head">
              <div className="shelf-tabs" role="tablist" aria-label="按格式筛选">
                {FILTERS.map((item) => {
                  const count =
                    item.key === 'all' ? books.length : books.filter((book) => book.format === item.key).length;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={filter === item.key}
                      className={`shelf-tab${filter === item.key ? ' is-active' : ''}`}
                      onClick={() => setFilter(item.key)}
                    >
                      {item.label}
                      <span>{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="shelf-note">
                {hasFilters ? `找到 ${visibleBooks.length} 本` : '每一本，都等你翻到那一页'}
              </div>
            </div>

            {visibleBooks.length === 0 ? (
              <div className="no-results">
                <Search size={26} strokeWidth={1.4} />
                <h3>没有找到这本书</h3>
                <p>换一个关键词，或者把筛选放宽一点。</p>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setQuery('');
                    setFilter('all');
                  }}
                >
                  清空筛选
                </button>
              </div>
            ) : (
              <div className="book-grid">
                {visibleBooks.map((book) => (
                  <BookCard
                    key={book.id}
                    book={book}
                    menuOpen={menuBookId === book.id}
                    onOpenMenu={() => setMenuBookId(book.id)}
                    onCloseMenu={() => setMenuBookId(null)}
                    onOpen={() => {
                      setMenuBookId(null);
                      onOpenBook(book.id);
                    }}
                    onDelete={() => {
                      setMenuBookId(null);
                      onRequestDeleteBook(book);
                    }}
                  />
                ))}
                <button type="button" className="add-book-tile" onClick={() => onImport('picker')}>
                  <span className="add-book-icon">
                    <Plus size={22} strokeWidth={1.6} />
                  </span>
                  <span className="add-book-title">再放一本书</span>
                  <span className="add-book-sub">EPUB · TXT · PDF</span>
                </button>
              </div>
            )}
          </section>
        </>
      )}

      {menuBookId && <div className="menu-dismiss" onClick={() => setMenuBookId(null)} />}

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <div className="drop-overlay-icon">
              <Upload size={28} strokeWidth={1.5} />
            </div>
            <h3>把书放在这里</h3>
            <p>松开鼠标，纸间会替你收好。支持 EPUB、TXT、PDF。</p>
          </div>
        </div>
      )}
    </div>
  );
}
