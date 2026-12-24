import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  ChevronDown,
  Expand,
  HardDrive,
  Info,
  Keyboard,
  MoveDiagonal2,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Type,
} from 'lucide-react';
import type { AppState, AppView, ReadingThemeId, ReaderSettings } from '../lib/types';
import { BUILTIN_FONTS, fontKeyFor } from '../lib/fonts';
import { toast } from '../lib/toast';
import { cx, formatMinutes } from '../lib/utils';
import { beginWindowDrag } from '../lib/window-drag';

interface SettingsViewProps {
  state: AppState;
  onUpdateSettings: (patch: Partial<ReaderSettings>) => void;
  onResetSettings: () => void;
  onNavigate: (view: AppView) => void;
}

const THEMES: Array<{ id: ReadingThemeId; name: string; note: string; bg: string; ink: string; accent: string }> = [
  { id: 'paper', name: '素纸', note: '温润米白', bg: '#F7F2E8', ink: '#2B2A25', accent: '#C25E3B' },
  { id: 'sepia', name: '暖棕', note: '旧书余温', bg: '#EFE2CA', ink: '#433422', accent: '#A8602F' },
  { id: 'moss', name: '松间', note: '清透浅绿', bg: '#E3EADF', ink: '#24362C', accent: '#4F7059' },
  { id: 'night', name: '夜墨', note: '低光护眼', bg: '#1C1F21', ink: '#D3CCBE', accent: '#D28A68' },
];

export default function SettingsView({ state, onUpdateSettings, onResetSettings, onNavigate }: SettingsViewProps) {
  const [appInfo, setAppInfo] = useState<{ version: string; userData: string; isPackaged: boolean } | null>(null);

  useEffect(() => {
    window.zhijian
      .getAppInfo()
      .then(setAppInfo)
      .catch(() => {});
  }, []);

  const settings = state.settings;
  const fontOptions = [
    ...BUILTIN_FONTS.map((font) => ({ key: font.key, label: font.name })),
    ...state.fonts.map((font) => ({ key: fontKeyFor(font), label: `${font.name}（自定义）` })),
  ];

  return (
    <div className="page-view settings-view">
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
          <div className="eyebrow">MAKE IT YOURS</div>
          <h1>设置</h1>
          <p className="library-sub">把阅读调成你舒服的样子。</p>
        </div>
      </header>

      <div className="settings-grid">
        <div className="settings-main">
          <section className="settings-card">
            <div className="settings-card-head">
              <div className="settings-card-icon"><Palette size={18} /></div>
              <div>
                <h2>阅读偏好</h2>
                <p>新打开的书会沿用这里的排版；在阅读时也可以随时调整。</p>
              </div>
            </div>
            <div className="settings-row settings-theme-row">
              <div className="settings-label">
                <span>阅读主题</span>
                <small>纸张的颜色与光线</small>
              </div>
              <div className="theme-options">
                {THEMES.map((theme) => (
                  <button
                    key={theme.id}
                    type="button"
                    className={cx('theme-option', settings.theme === theme.id && 'is-active')}
                    onClick={() => onUpdateSettings({ theme: theme.id })}
                    aria-pressed={settings.theme === theme.id}
                  >
                    <span className="theme-swatch" style={{ background: theme.bg, color: theme.ink }}>
                      <span style={{ color: theme.accent }}>字</span>
                      <i style={{ background: theme.ink }} />
                      <i style={{ background: theme.ink, width: '62%' }} />
                    </span>
                    <span className="theme-name">{theme.name}</span>
                    <small>{theme.note}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                <span>默认字体</span>
                <small>正文呈现的字形</small>
              </div>
              <div className="settings-controls">
                <div className="select-wrap settings-select">
                  <select
                    value={settings.fontKey}
                    onChange={(event) => onUpdateSettings({ fontKey: event.target.value })}
                    aria-label="默认阅读字体"
                  >
                    {fontOptions.map((font) => (
                      <option key={font.key} value={font.key}>
                        {font.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </div>
                <button type="button" className="text-btn" onClick={() => onNavigate('fonts')}>
                  管理字体 <ArrowRight size={13} />
                </button>
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                <span>默认字号</span>
                <small>阅读时 Ctrl + 加减也可调整</small>
              </div>
              <div className="settings-controls">
                <input
                  type="range"
                  min={13}
                  max={38}
                  step={1}
                  value={settings.fontSize}
                  onChange={(event) => onUpdateSettings({ fontSize: Number(event.target.value) })}
                  className="slider"
                  aria-label="默认字号"
                />
                <span className="value-chip">{settings.fontSize} px</span>
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-label">
                <span>默认行距</span>
                <small>行与行之间的呼吸</small>
              </div>
              <div className="settings-controls">
                <input
                  type="range"
                  min={1.35}
                  max={2.5}
                  step={0.05}
                  value={settings.lineHeight}
                  onChange={(event) => onUpdateSettings({ lineHeight: Number(event.target.value) })}
                  className="slider"
                  aria-label="默认行距"
                />
                <span className="value-chip">{settings.lineHeight.toFixed(2)}</span>
              </div>
            </div>
            <div className="settings-row settings-row-last">
              <div className="settings-label">
                <span>正文对齐</span>
                <small>中文长篇通常适合两端对齐</small>
              </div>
              <div className="segmented-mini">
                <button
                  type="button"
                  className={settings.textAlign === 'justify' ? 'is-active' : ''}
                  onClick={() => onUpdateSettings({ textAlign: 'justify' })}
                >
                  两端对齐
                </button>
                <button
                  type="button"
                  className={settings.textAlign === 'left' ? 'is-active' : ''}
                  onClick={() => onUpdateSettings({ textAlign: 'left' })}
                >
                  左对齐
                </button>
              </div>
            </div>
          </section>

          <section className="settings-card pure-guide-card">
            <div className="settings-card-head">
              <div className="settings-card-icon settings-card-icon-accent"><Expand size={18} /></div>
              <div>
                <h2>只留书页 · 纯净阅读</h2>
                <p>这是纸间最想留给你的一种阅读方式：没有标题栏、没有按钮、没有边框。</p>
              </div>
            </div>
            <div className="pure-guide-steps">
              <div className="pure-step">
                <span className="step-no">01</span>
                <div className="step-icon"><BookOpen size={19} /></div>
                <h3>打开任意一本书</h3>
                <p>在阅读页右上角点击「只留书页」，或按 <kbd>P</kbd>。</p>
              </div>
              <div className="pure-step">
                <span className="step-no">02</span>
                <div className="step-icon"><MoveDiagonal2 size={19} /></div>
                <h3>拖动窗口任意边缘</h3>
                <p>书页会跟随窗口自由伸缩，宽窄、高矮都由你决定；没有边框，只有纸面与文字。</p>
              </div>
              <div className="pure-step">
                <span className="step-no">03</span>
                <div className="step-icon"><Sparkles size={19} /></div>
                <h3>把书读完，再回来</h3>
                <p>左右键、空格或轻点页面两侧空白翻页；按 <kbd>Esc</kbd> 或 <kbd>P</kbd> 回到完整界面。</p>
              </div>
            </div>
            <div className="pure-guide-foot">
              <span className="pure-guide-tip">
                <ShieldCheck size={14} />
                窗口可以缩到很小，也可以拉得很大；退出后会恢复原来的窗口尺寸。
              </span>
              <button type="button" className="text-btn" onClick={() => onNavigate('library')}>
                去书架上挑一本 <ArrowRight size={13} />
              </button>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-head">
              <div className="settings-card-icon"><Keyboard size={18} /></div>
              <div>
                <h2>快捷键</h2>
                <p>阅读时不用找按钮，指头记得就好。</p>
              </div>
            </div>
            <div className="shortcut-grid">
              <div className="shortcut"><span>上一页 / 下一页</span><span><kbd>←</kbd><kbd>→</kbd> 或 <kbd>空格</kbd></span></div>
              <div className="shortcut"><span>退出纯净阅读</span><span><kbd>Esc</kbd></span></div>
              <div className="shortcut"><span>切换纯净阅读</span><span><kbd>P</kbd></span></div>
              <div className="shortcut"><span>添加 / 移除书签</span><span><kbd>B</kbd></span></div>
              <div className="shortcut"><span>全书搜索</span><span><kbd>Ctrl</kbd> + <kbd>F</kbd></span></div>
              <div className="shortcut"><span>放大 / 缩小文字</span><span><kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>-</kbd></span></div>
              <div className="shortcut"><span>全屏切换</span><span><kbd>F11</kbd></span></div>
              <div className="shortcut"><span>回到首页 / 末页</span><span><kbd>Home</kbd> / <kbd>End</kbd></span></div>
            </div>
          </section>
        </div>

        <aside className="settings-side">
          <section className="settings-card data-card">
            <div className="settings-card-head">
              <div className="settings-card-icon"><HardDrive size={18} /></div>
              <div>
                <h2>本地书库</h2>
                <p>你的书、字体、进度与笔记，都只留在这台电脑上。</p>
              </div>
            </div>
            <div className="data-stats">
              <div><strong>{state.books.length}</strong><span>本书</span></div>
              <div><strong>{state.fonts.length}</strong><span>款字体</span></div>
              <div><strong>{state.excerpts.length}</strong><span>条摘录</span></div>
              <div><strong>{formatMinutes(state.stats.readingSeconds).replace('不足 ', '<')}</strong><span>累计阅读</span></div>
            </div>
            <div className="data-path">
              <span>数据位置</span>
              <code title={appInfo?.userData}>{appInfo?.userData || '读取中…'}</code>
            </div>
            <div className="data-note">
              <ShieldCheck size={14} />
              不需要登录，不上传云端，也不需要联网。
            </div>
          </section>

          <section className="settings-card about-card">
            <div className="about-brand">
              <img src="./mark.png" alt="" className="about-mark" draggable={false} />
              <div>
                <div className="about-name">纸间</div>
                <div className="about-en">BETWEEN PAGES</div>
              </div>
            </div>
            <p className="about-quote">“阅读本来是很简单的事——一个人，一本书，一段安静的时间。”</p>
            <div className="about-meta">
              <span>版本 {appInfo?.version || '1.0.0'}</span>
              <span>Windows · 本地阅读器</span>
            </div>
            <div className="about-line" />
            <div className="about-foot">
              <Info size={13} />
              <span>只留书页，把世界调成静音。</span>
            </div>
          </section>

          <section className="settings-card reset-card">
            <div>
              <h2>恢复默认阅读偏好</h2>
              <p>主题、字号、行距与书页尺寸会回到初始值，书籍与笔记不会受影响。</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onResetSettings();
                toast('阅读偏好已恢复为初始设置。', 'success');
              }}
            >
              <RotateCcw size={14} />
              恢复默认
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
