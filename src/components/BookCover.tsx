import { useEffect, useState, type CSSProperties } from 'react';
import type { Book } from '../lib/types';
import { coverPalette, cx } from '../lib/utils';

interface BookCoverProps {
  book: Pick<Book, 'title' | 'author' | 'cover' | 'format' | 'id'>;
  className?: string;
  showFormat?: boolean;
}

export default function BookCover({ book, className, showFormat = false }: BookCoverProps) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [book.cover]);

  const palette = coverPalette(book.title + book.id);
  const style = {
    '--cv-bg': palette.bg,
    '--cv-bg2': palette.bg2,
    '--cv-ink': palette.ink,
    '--cv-accent': palette.accent,
    '--cv-line': palette.line,
  } as CSSProperties;

  const useImage = Boolean(book.cover) && !failed;

  return (
    <div className={cx('book-cover', useImage && 'book-cover-image', className)} style={useImage ? undefined : style}>
      {useImage ? (
        <img
          src={book.cover}
          alt={`${book.title} 封面`}
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="generated-cover">
          <div className="gc-orbit" aria-hidden="true" />
          <div className="gc-arc" aria-hidden="true" />
          <div className="gc-rule" aria-hidden="true" />
          <div className="gc-brand">
            <span className="gc-brand-dot" />
            纸间
          </div>
          <div className="gc-title">{book.title}</div>
          <div className="gc-author">{book.author}</div>
        </div>
      )}
      {showFormat && <span className={`cover-format cover-format-${book.format}`}>{book.format.toUpperCase()}</span>}
    </div>
  );
}
