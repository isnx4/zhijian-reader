import { LibraryBig, NotebookPen, Settings2, Type } from 'lucide-react';
import type { AppState, AppView } from '../lib/types';
import { dayKey, formatMinutes } from '../lib/utils';

interface SidebarProps {
  view: AppView;
  state: AppState;
  onNavigate: (view: AppView) => void;
}

const NAV_ITEMS: Array<{ key: AppView; label: string; icon: typeof LibraryBig }> = [
  { key: 'library', label: '书架', icon: LibraryBig },
  { key: 'notes', label: '摘录与笔记', icon: NotebookPen },
  { key: 'fonts', label: '字体', icon: Type },
  { key: 'settings', label: '设置', icon: Settings2 },
];

export default function Sidebar({ view, state, onNavigate }: SidebarProps) {
  const todaySeconds = state.stats.daily[dayKey()] || 0;
  const goalSeconds = 30 * 60;
  const ratio = Math.min(1, todaySeconds / goalSeconds);
  const remaining = Math.max(0, Math.ceil((goalSeconds - todaySeconds) / 60));

  const counts: Partial<Record<AppView, number>> = {
    library: state.books.length,
    notes: state.excerpts.length + state.bookmarks.length,
    fonts: state.fonts.length,
  };

  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <img src="./mark.png" alt="" className="brand-mark" draggable={false} />
        <div>
          <div className="brand-name">纸间</div>
          <div className="brand-sub">BETWEEN PAGES</div>
        </div>
      </div>

      <div className="sidebar-tagline">
        只留书页，
        <br />
        把世界调成静音。
      </div>

      <nav className="sidebar-nav" aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = view === item.key;
          const count = counts[item.key];
          return (
            <button
              key={item.key}
              type="button"
              className={`nav-item${active ? ' is-active' : ''}`}
              onClick={() => onNavigate(item.key)}
              aria-current={active ? 'page' : undefined}
            >
              <span className="nav-icon">
                <Icon size={18} strokeWidth={1.65} />
              </span>
              <span className="nav-copy">
                <span className="nav-label">{item.label}</span>
              </span>
              {typeof count === 'number' && count > 0 && <span className="nav-count">{count}</span>}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-spacer" />

      <div className="sidebar-today">
        <div className="today-top">
          <span className="eyebrow eyebrow-light">今日阅读</span>
          <span className="today-ring" style={{ ['--ring-progress' as string]: `${Math.round(ratio * 360)}deg` }}>
            <span>{Math.round(ratio * 100)}%</span>
          </span>
        </div>
        <div className="today-minutes">
          {todaySeconds > 0 ? formatMinutes(todaySeconds) : '还没有翻开书'}
        </div>
        <div className="today-track">
          <span style={{ width: `${Math.max(4, ratio * 100)}%` }} />
        </div>
        <p className="today-note">
          {todaySeconds <= 0
            ? '今天想从哪一页开始？'
            : remaining > 0
              ? `再读 ${remaining} 分钟，就完成今天的小目标。`
              : '今天的小目标已经完成，慢慢读。'}
        </p>
      </div>

      <div className="sidebar-foot">
        <span className="foot-dot" />
        本地书库 · 离线可用
        <span className="foot-version">v1.0</span>
      </div>
    </aside>
  );
}
