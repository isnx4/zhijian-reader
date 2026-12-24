import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  BookMarked,
  ChevronDown,
  Highlighter,
  NotebookPen,
  Quote,
  Trash2,
} from 'lucide-react';
import type { Book, Bookmark as BookmarkType, Excerpt, ReadingPosition } from '../lib/types';
import { formatTime, truncate } from '../lib/utils';
import { beginWindowDrag } from '../lib/window-drag';

interface NotesViewProps {
  books: Book[];
  bookmarks: BookmarkType[];
  excerpts: Excerpt[];
  onOpenAt: (bookId: string, anchor: ReadingPosition, excerptId?: string) => void;
  onDeleteExcerpt: (id: string) => void;
  onDeleteBookmark: (id: string) => void;
}

type NotesTab = 'excerpts' | 'bookmarks';

export default function NotesView({
  books,
  bookmarks,
  excerpts,
  onOpenAt,
  onDeleteExcerpt,
  onDeleteBookmark,
}: NotesViewProps) {
  const [tab, setTab] = useState<NotesTab>('excerpts');
  const [bookFilter, setBookFilter] = useState('all');

  const bookMap = useMemo(() => new Map(books.map((book) => [book.id, book])), [books]);

  const filteredExcerpts = useMemo(
    () =>
      [...excerpts]
        .filter((item) => bookFilter === 'all' || item.bookId === bookFilter)
        .sort((a, b) => b.createdAt - a.createdAt),
    [excerpts, bookFilter]
  );
  const filteredBookmarks = useMemo(
    () =>
      [...bookmarks]
        .filter((item) => bookFilter === 'all' || item.bookId === bookFilter)
        .sort((a, b) => b.createdAt - a.createdAt),
    [bookmarks, bookFilter]
  );

  const items = tab === 'excerpts' ? filteredExcerpts : filteredBookmarks;
  const booksWithNotes = books.filter(
    (book) => excerpts.some((item) => item.bookId === book.id) || bookmarks.some((item) => item.bookId === book.id)
  );

  return (
    <div className="page-view notes-view">
      <div
        className="library-drag-zone"
        onPointerDown={(event) => {
          if (event.button === 0) beginWindowDrag(event);
        }}
        onDoubleClick={() => {
          window.zhijian.toggleMaximize().catch(() => {});
        }}
      />
      <header className="page-header">
        <div>
          <div className="eyebrow">READING TRACES</div>
          <h1>摘录与笔记</h1>
          <p className="library-sub">那些让你停了一停的句子，都收在这里。</p>
        </div>
        <div className="notes-header-meta">
          <div className="metric-pill">
            <Highlighter size={15} />
            <strong>{excerpts.length}</strong>
            <span>条摘录</span>
          </div>
          <div className="metric-pill">
            <Bookmark size={15} />
            <strong>{bookmarks.length}</strong>
            <span>个书签</span>
          </div>
        </div>
      </header>

      <div className="notes-toolbar">
        <div className="segmented-tabs" role="tablist" aria-label="笔记类型">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'excerpts'}
            className={tab === 'excerpts' ? 'is-active' : ''}
            onClick={() => setTab('excerpts')}
          >
            <Quote size={15} />
            摘录与想法
            <span>{excerpts.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bookmarks'}
            className={tab === 'bookmarks' ? 'is-active' : ''}
            onClick={() => setTab('bookmarks')}
          >
            <Bookmark size={15} />
            书签
            <span>{bookmarks.length}</span>
          </button>
        </div>
        <div className="sort-control notes-filter">
          <select value={bookFilter} onChange={(event) => setBookFilter(event.target.value)} aria-label="按书籍筛选">
            <option value="all">全部书籍</option>
            {booksWithNotes.map((book) => (
              <option key={book.id} value={book.id}>
                {book.title}
              </option>
            ))}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>

      {items.length === 0 ? (
        <div className="empty-notes">
          <div className="empty-notes-icon">
            {tab === 'excerpts' ? <NotebookPen size={30} strokeWidth={1.35} /> : <BookMarked size={30} strokeWidth={1.35} />}
          </div>
          <div className="eyebrow">{tab === 'excerpts' ? 'KEEP A LINE OR TWO' : 'A PLACE TO RETURN'}</div>
          <h2>{tab === 'excerpts' ? '还没有留下摘录' : '还没有夹上书签'}</h2>
          <p>
            {tab === 'excerpts'
              ? '阅读时选中一段喜欢的文字，留下高亮，或者写两句当时的想法。'
              : '在阅读时点一下页脚的书签，把此刻想回来的那一页标出来。'}
          </p>
          <button type="button" className="btn btn-ghost" onClick={() => onOpenAt(books[0]?.id || '', { percent: 0 })} disabled={!books.length}>
            <ArrowUpRight size={15} />
            去书架上翻开一本
          </button>
        </div>
      ) : (
        <div className={`notes-list${tab === 'excerpts' ? ' excerpts-list' : ' bookmarks-list'}`}>
          {tab === 'excerpts'
            ? filteredExcerpts.map((excerpt) => {
                const book = bookMap.get(excerpt.bookId);
                return (
                  <article
                    key={excerpt.id}
                    className={`excerpt-card hl-border-${excerpt.color}`}
                    onClick={() => onOpenAt(excerpt.bookId, excerpt.anchor, excerpt.id)}
                  >
                    <div className="excerpt-top">
                      <span className={`excerpt-color-dot hl-dot-${excerpt.color}`} />
                      <div className="excerpt-source">
                        <span className="excerpt-book">{excerpt.bookTitle}</span>
                        {book && <span className="excerpt-format">{book.format.toUpperCase()}</span>}
                      </div>
                      <span className="note-time">{formatTime(excerpt.createdAt)}</span>
                    </div>
                    <blockquote className="excerpt-quote">
                      <Quote size={16} className="quote-mark" aria-hidden="true" />
                      <p>{excerpt.text}</p>
                    </blockquote>
                    {excerpt.note && (
                      <div className="excerpt-note">
                        <span className="excerpt-note-label">想法</span>
                        <p>{excerpt.note}</p>
                      </div>
                    )}
                    <div className="excerpt-foot">
                      <span className="excerpt-jump">
                        回到原文
                        <ArrowUpRight size={14} />
                      </span>
                      <button
                        type="button"
                        className="icon-btn danger-hover"
                        aria-label="删除这条摘录"
                        title="删除摘录"
                        onClick={(event) => {
                          event.stopPropagation();
                          onDeleteExcerpt(excerpt.id);
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </article>
                );
              })
            : filteredBookmarks.map((bookmark) => {
                const book = bookMap.get(bookmark.bookId);
                return (
                  <article
                    key={bookmark.id}
                    className="bookmark-card"
                    onClick={() => onOpenAt(bookmark.bookId, bookmark.anchor)}
                  >
                    <div className="bookmark-ribbon">
                      <Bookmark size={17} strokeWidth={1.7} />
                    </div>
                    <div className="bookmark-body">
                      <div className="bookmark-book">
                        {bookmark.bookTitle}
                        {book && <span className="excerpt-format">{book.format.toUpperCase()}</span>}
                      </div>
                      <div className="bookmark-label">{bookmark.label}</div>
                      {bookmark.chapterTitle && <div className="bookmark-chapter">{truncate(bookmark.chapterTitle, 40)}</div>}
                      <div className="bookmark-meta">
                        <span>{formatTime(bookmark.createdAt)}</span>
                        <span className="bookmark-open">
                          翻到这一页
                          <ArrowUpRight size={14} />
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      aria-label="删除这个书签"
                      title="删除书签"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteBookmark(bookmark.id);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </article>
                );
              })}
        </div>
      )}
    </div>
  );
}
