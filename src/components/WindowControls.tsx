import { useEffect, useState } from 'react';

export default function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let alive = true;
    window.zhijian
      .isMaximized()
      .then((value) => {
        if (alive) setMaximized(value);
      })
      .catch(() => {});
    const off = window.zhijian.onMaximized((value) => setMaximized(value));
    return () => {
      alive = false;
      off();
    };
  }, []);

  const stop = (event: React.MouseEvent) => {
    event.stopPropagation();
  };

  return (
    <div className="window-controls" onMouseDown={stop} onDoubleClick={stop} data-no-drag>
      <button
        type="button"
        className="window-control"
        aria-label="最小化"
        title="最小化"
        onClick={() => window.zhijian.minimize().catch(() => {})}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2 7h10" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
        </svg>
      </button>
      <button
        type="button"
        className="window-control"
        aria-label={maximized ? '还原' : '最大化'}
        title={maximized ? '还原' : '最大化'}
        onClick={() => window.zhijian.toggleMaximize().catch(() => {})}
      >
        {maximized ? (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <rect x="2.2" y="4.2" width="7.5" height="7.5" rx="0.7" fill="none" stroke="currentColor" strokeWidth="1.1" />
            <path d="M4.4 4.1V2.8c0-.35.28-.63.63-.63h6.1c.35 0 .63.28.63.63v6.1c0 .35-.28.63-.63.63H9.8" fill="none" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <rect x="2.3" y="2.3" width="9.4" height="9.4" rx="0.8" fill="none" stroke="currentColor" strokeWidth="1.1" />
          </svg>
        )}
      </button>
      <button
        type="button"
        className="window-control window-control-close"
        aria-label="关闭"
        title="关闭"
        onClick={() => window.zhijian.close().catch(() => {})}
      >
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <path d="M2.6 2.6l8.8 8.8M11.4 2.6l-8.8 8.8" stroke="currentColor" strokeWidth="1.15" strokeLinecap="round" />
        </svg>
      </button>
    </div>
  );
}
