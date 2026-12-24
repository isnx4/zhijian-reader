import { useRef, useState } from 'react';
import {
  Check,
  FileType2,
  LoaderCircle,
  Plus,
  ShieldCheck,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import type { FontRecord, ReaderSettings } from '../lib/types';
import { BUILTIN_FONTS, customFontFamily, fontKeyFor, registerCustomFont } from '../lib/fonts';
import { importDroppedFontFiles, importFontsFromDialog } from '../lib/import';
import { toast } from '../lib/toast';
import { beginWindowDrag } from '../lib/window-drag';
import { formatBytes } from '../lib/utils';

interface FontsViewProps {
  fonts: FontRecord[];
  settings: ReaderSettings;
  onAddFonts: (fonts: FontRecord[]) => void;
  onDeleteFont: (font: FontRecord) => void;
  onSetDefaultFont: (fontKey: string) => void;
}

export default function FontsView({ fonts, settings, onAddFonts, onDeleteFont, onSetDefaultFont }: FontsViewProps) {
  const [importing, setImporting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);

  const applyImport = async (source: 'picker' | File[]) => {
    if (importing) return;
    setImporting(true);
    try {
      const result = source === 'picker' ? await importFontsFromDialog() : await importDroppedFontFiles(source);
      if (!result) return;
      const accepted: FontRecord[] = [];
      const failures = [...result.failed];
      for (const font of result.imported) {
        try {
          const bytes = await window.zhijian.readFont(font.storedName);
          await registerCustomFont(font, bytes);
          accepted.push(font);
        } catch {
          failures.push({ name: font.originalName, error: '无法解析这个字体文件' });
          try {
            await window.zhijian.deleteFont(font.storedName);
          } catch {
            /* ignore */
          }
        }
      }
      if (accepted.length) {
        onAddFonts(accepted);
        toast(`已导入 ${accepted.length} 款字体，可以设为默认阅读字体了。`, 'success');
      }
      if (failures.length) {
        toast(`${failures.length} 个字体未能导入：${failures[0].name} · ${failures[0].error}`, 'error');
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : '导入字体失败', 'error');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    const files = Array.from(event.dataTransfer.files || []);
    if (files.length) void applyImport(files);
  };

  return (
    <div
      className="page-view fonts-view"
      onDragEnter={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return;
        event.preventDefault();
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={(event) => {
        event.preventDefault();
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragActive(false);
      }}
      onDrop={handleDrop}
    >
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
          <div className="eyebrow">TYPE &amp; VOICE</div>
          <h1>字体</h1>
          <p className="library-sub">换一款字，换一种读进去的心情。</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void applyImport('picker')}
          disabled={importing}
        >
          {importing ? <LoaderCircle size={16} className="spin" /> : <Plus size={17} />}
          {importing ? '正在载入…' : '导入字体'}
        </button>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept=".ttf,.otf,.woff,.woff2"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files || []);
          if (files.length) void applyImport(files);
        }}
      />

      <section className="font-drop-card">
        <div className="font-drop-visual" aria-hidden="true">
          <span className="font-glyph">字</span>
          <span className="font-glyph font-glyph-alt">Aa</span>
        </div>
        <div className="font-drop-copy">
          <div className="eyebrow">BRING YOUR OWN TYPE</div>
          <h2>让每一页，长成你喜欢的模样</h2>
          <p>支持 TTF、OTF、WOFF、WOFF2。字体文件只会保存在这台电脑上，随读随用。</p>
          <div className="font-drop-actions">
            <button type="button" className="btn btn-ghost" onClick={() => void applyImport('picker')} disabled={importing}>
              <Upload size={15} />
              选择字体文件
            </button>
            <span className="font-drop-hint">或拖拽字体到此处</span>
          </div>
        </div>
        <div className="font-drop-security">
          <ShieldCheck size={15} />
          仅本机保存
        </div>
      </section>

      {fonts.length > 0 && (
        <section className="fonts-section">
          <div className="section-heading-row">
            <div>
              <div className="eyebrow">YOUR FONTS</div>
              <h2>我导入的字体 <span>{fonts.length}</span></h2>
            </div>
            <span className="section-hint">在阅读设置的「字体」里随时切换</span>
          </div>
          <div className="custom-font-grid">
            {fonts.map((font) => {
              const key = fontKeyFor(font);
              const active = settings.fontKey === key;
              return (
                <article key={font.id} className={`font-card${active ? ' is-active' : ''}`}>
                  <div className="font-card-top">
                    <div className="font-card-name">
                      <Type size={15} />
                      {font.name}
                    </div>
                    {active ? (
                      <span className="in-use-badge">
                        <Check size={12} />
                        默认阅读字体
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => {
                          onSetDefaultFont(key);
                          toast(`已将「${font.name}」设为默认阅读字体。`, 'success');
                        }}
                      >
                        设为默认
                      </button>
                    )}
                  </div>
                  <div className="font-preview" style={{ fontFamily: `"${customFontFamily(font)}", serif` }}>
                    山川异域，风月同天。
                    <span>字里行间，自有天地。</span>
                  </div>
                  <div className="font-card-foot">
                    <span>
                      {font.ext.toUpperCase()} · {formatBytes(font.size)}
                    </span>
                    <button
                      type="button"
                      className="icon-btn danger-hover"
                      title="移除字体"
                      aria-label={`移除字体 ${font.name}`}
                      onClick={() => onDeleteFont(font)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className="fonts-section">
        <div className="section-heading-row">
          <div>
            <div className="eyebrow">BUILT IN</div>
            <h2>随书自带</h2>
          </div>
          <span className="section-hint">无需导入，开箱即可阅读</span>
        </div>
        <div className="builtin-font-list">
          {BUILTIN_FONTS.map((font) => {
            const active = settings.fontKey === font.key;
            return (
              <div key={font.key} className={`builtin-font-row${active ? ' is-active' : ''}`}>
                <div className="builtin-font-info">
                  <div className="builtin-font-name">
                    {font.name}
                    {active && (
                      <span className="in-use-badge">
                        <Check size={12} />
                        正在使用
                      </span>
                    )}
                  </div>
                  <div className="builtin-font-detail">{font.detail}</div>
                </div>
                <div className="builtin-font-preview" style={{ fontFamily: font.family }}>
                  {font.preview}
                </div>
                <div className="builtin-font-action">
                  {!active && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        onSetDefaultFont(font.key);
                        toast(`已切换为「${font.name}」。`, 'success');
                      }}
                    >
                      设为默认
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <div className="fonts-footer-note">
        <FileType2 size={14} />
        <span>如果字体显示异常，请确认文件完整，或换一款字体再试。</span>
      </div>

      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-card">
            <div className="drop-overlay-icon">
              <Type size={28} strokeWidth={1.5} />
            </div>
            <h3>松开鼠标，导入字体</h3>
            <p>支持 TTF、OTF、WOFF、WOFF2，最多一次 100 个文件。</p>
          </div>
        </div>
      )}
    </div>
  );
}
