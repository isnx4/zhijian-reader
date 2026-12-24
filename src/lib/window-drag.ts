import type { PointerEvent as ReactPointerEvent } from 'react';

interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Drag the borderless window by updating its native bounds frame-by-frame.
 *
 * The old implementation asked Windows to start a native HTCAPTION move loop
 * through WM_NCLBUTTONDOWN. That does not reliably run inside a WebView2 host,
 * so neither the library nor pure mode could actually be moved. Driving
 * setBounds from pointer deltas is the same approach the edge-resize grips
 * use and works in every view, including "只留书页".
 */
export function beginWindowDrag(event: ReactPointerEvent<HTMLElement> | PointerEvent): void {
  if (event.button !== 0) return;
  if (event.isPrimary === false) return;
  event.preventDefault();
  event.stopPropagation();

  const startScreenX = event.screenX;
  const startScreenY = event.screenY;
  const startClientX = event.clientX;
  const startClientY = event.clientY;
  const pointerId = event.pointerId;
  const captureTarget = (event.currentTarget as HTMLElement | null) || (event.target as HTMLElement | null);

  let startBounds: WindowBounds | null = null;
  let pending: WindowBounds | null = null;
  let frame = 0;
  let finished = false;
  let moved = false;

  try {
    captureTarget?.setPointerCapture?.(pointerId);
  } catch {
    /* pointer capture is best-effort */
  }

  document.body.classList.add('is-window-dragging');
  document.documentElement.style.cursor = 'grabbing';

  const delta = (e: PointerEvent) => {
    let dx = e.screenX - startScreenX;
    let dy = e.screenY - startScreenY;
    if (e.screenX === 0 && e.screenY === 0) {
      dx = e.clientX - startClientX;
      dy = e.clientY - startClientY;
    }
    return { dx, dy };
  };

  const flush = () => {
    frame = 0;
    if (!pending) return;
    const next = pending;
    pending = null;
    window.zhijian.setBounds(next).catch(() => {});
  };

  const onMove = (moveEvent: PointerEvent) => {
    if (finished) return;
    const { dx, dy } = delta(moveEvent);
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    if (!startBounds) return;
    pending = {
      x: Math.round(startBounds.x + dx),
      y: Math.round(startBounds.y + dy),
      width: startBounds.width,
      height: startBounds.height,
    };
    if (!frame) frame = window.requestAnimationFrame(flush);
  };

  const cleanup = () => {
    if (frame) {
      window.cancelAnimationFrame(frame);
      frame = 0;
    }
    window.removeEventListener('pointermove', onMove, true);
    window.removeEventListener('pointerup', finish, true);
    window.removeEventListener('pointercancel', finish, true);
    document.body.classList.remove('is-window-dragging');
    document.documentElement.style.cursor = '';
    try {
      captureTarget?.releasePointerCapture?.(pointerId);
    } catch {
      /* ignore */
    }
  };

  const finish = (upEvent: PointerEvent) => {
    if (finished) return;
    finished = true;
    if (upEvent.type !== 'pointercancel' && moved && startBounds) {
      const { dx, dy } = delta(upEvent);
      pending = {
        x: Math.round(startBounds.x + dx),
        y: Math.round(startBounds.y + dy),
        width: startBounds.width,
        height: startBounds.height,
      };
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
    }
    if (pending) {
      const last = pending;
      pending = null;
      window.zhijian.setBounds(last).catch(() => {});
    }
    cleanup();
  };

  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', finish, true);
  window.addEventListener('pointercancel', finish, true);

  Promise.all([
    window.zhijian.getBounds(),
    window.zhijian.isMaximized().catch(() => false),
    window.zhijian.getFullscreen().catch(() => false),
  ])
    .then(([bounds, maximized, fullscreen]) => {
      if (finished) return;
      if (maximized || fullscreen) {
        // A maximized window has no meaningful position to drag; use the
        // titlebar double-click or the restore button first.
        finish(new PointerEvent('pointercancel'));
        return;
      }
      startBounds = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      };
    })
    .catch(() => finish(new PointerEvent('pointercancel')));
}
