import { useEffect, useRef, useState } from 'react';
import { Check, Quote, X } from 'lucide-react';
import type { HighlightColor, ReadingPosition } from '../lib/types';
import { cx } from '../lib/utils';

export const HIGHLIGHT_COLORS: Array<{ key: HighlightColor; label: string }> = [
  { key: 'amber', label: '暖金' },
  { key: 'rose', label: '绯樱' },
  { key: 'sage', label: '松绿' },
  { key: 'sky', label: '雾蓝' },
];

export interface NoteDraft {
  mode: 'new' | 'edit';
  text: string;
  note: string;
  color: HighlightColor;
  chapter?: number;
  start?: number;
  end?: number;
  anchor?: ReadingPosition;
  excerptId?: string;
}

interface NoteComposerProps {
  draft: NoteDraft;
  onClose: () => void;
  onSave: (note: string, color: HighlightColor) => void;
}

export default function NoteComposer({ draft, onClose, onSave }: NoteComposerProps) {
  const [note, setNote] = useState(draft.note);
  const [color, setColor] = useState<HighlightColor>(draft.color);
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      areaRef.current?.focus();
      const len = areaRef.current?.value.length || 0;
      areaRef.current?.setSelectionRange(len, len);
    }, 80);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      } else if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        onSave(note.trim(), color);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [note, color, onSave, onClose]);

  return (
    <div
      className="modal-layer note-layer"
      data-modal-open
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="note-composer" role="dialog" aria-modal="true" aria-labelledby="note-title">
        <div className="note-composer-head">
          <div>
            <div className="eyebrow">{draft.mode === 'edit' ? 'A THOUGHT REVISITED' : 'A THOUGHT TO KEEP'}</div>
            <h2 id="note-title">{draft.mode === 'edit' ? '修改这段摘录' : '写下此刻的想法'}</h2>
          </div>
          <button type="button" className="modal-x" aria-label="关闭" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <blockquote className="note-composer-quote">
          <Quote size={17} className="quote-mark" aria-hidden="true" />
          <p>{draft.text}</p>
        </blockquote>

        <div className="note-composer-field">
          <label htmlFor="note-textarea">你的想法 <span>可以不写，只留一段高亮也很好</span></label>
          <textarea
            id="note-textarea"
            ref={areaRef}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="这一句让你想起了什么？"
            rows={4}
            maxLength={2000}
          />
          <div className="note-char-count">{note.length} / 2000</div>
        </div>

        <div className="note-composer-colors">
          <span>标记颜色</span>
          <div className="color-options">
            {HIGHLIGHT_COLORS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={cx(`color-option color-${item.key}`, color === item.key && 'is-active')}
                onClick={() => setColor(item.key)}
                aria-label={item.label}
                title={item.label}
                aria-pressed={color === item.key}
              >
                {color === item.key && <Check size={13} />}
              </button>
            ))}
          </div>
        </div>

        <div className="note-composer-foot">
          <span className="note-key-hint"><kbd>Ctrl</kbd> + <kbd>Enter</kbd> 保存 · <kbd>Esc</kbd> 取消</span>
          <div className="note-composer-actions">
            <button type="button" className="btn btn-ghost" onClick={onClose}>先不写了</button>
            <button type="button" className="btn btn-primary" onClick={() => onSave(note.trim(), color)}>
              {draft.mode === 'edit' ? '保存修改' : note.trim() ? '留下摘录与想法' : '留下这段摘录'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
