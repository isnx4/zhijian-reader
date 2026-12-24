const DIRECTIONS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
type Direction = (typeof DIRECTIONS)[number];

interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

const CURSORS: Record<Direction, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

/**
 * Invisible resize grips around the borderless window. Dragging updates the
 * native window bounds frame-by-frame, so the book page reflows live while
 * resizing — in normal reading and in pure ("只留书页") mode alike.
 */
export default function WindowResizeHandles() {
  const beginResize = (event: React.PointerEvent<HTMLDivElement>, direction: Direction) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* pointer capture is best-effort */
    }
    const startX = event.screenX;
    const startY = event.screenY;
    const pure = Boolean(document.querySelector('.reader.is-pure'));
    const minWidth = pure ? 380 : 1040;
    const minHeight = pure ? 320 : 700;
    let startBounds: Bounds | null = null;
    let pending: Bounds | null = null;
    let frame = 0;
    let finished = false;
    const cursor = CURSORS[direction];
    const startClientX = event.clientX;
    const startClientY = event.clientY;
    document.documentElement.style.cursor = cursor;
    document.body.classList.add('is-window-resizing');

    const compute = (clientX: number, clientY: number, screenX: number, screenY: number): Bounds | null => {
      if (!startBounds) return null;
      // PointerEvent.screenX is the most reliable delta across a moving
      // window. When an embedder doesn't populate screen coordinates, fall
      // back to client deltas for the non-moving (east / south) edges.
      let dx = screenX - startX;
      let dy = screenY - startY;
      if (screenX === 0 && screenY === 0) {
        dx = clientX - startClientX;
        dy = clientY - startClientY;
      }
      let x = startBounds.x;
      let y = startBounds.y;
      let width = startBounds.width;
      let height = startBounds.height;
      if (direction.includes('e')) width = Math.max(minWidth, startBounds.width + dx);
      if (direction.includes('w')) {
        width = Math.max(minWidth, startBounds.width - dx);
        x = startBounds.x + (startBounds.width - width);
      }
      if (direction.includes('s')) height = Math.max(minHeight, startBounds.height + dy);
      if (direction.includes('n')) {
        height = Math.max(minHeight, startBounds.height - dy);
        y = startBounds.y + (startBounds.height - height);
      }
      return {
        x: Math.round(x),
        y: Math.round(y),
        width: Math.round(width),
        height: Math.round(height),
      };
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
      const next = compute(moveEvent.clientX, moveEvent.clientY, moveEvent.screenX, moveEvent.screenY);
      if (!next) return;
      pending = next;
      if (!frame) frame = window.requestAnimationFrame(flush);
    };

    const finish = (upEvent: PointerEvent) => {
      if (finished) return;
      finished = true;
      if (frame) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      if (upEvent.type !== 'pointercancel') {
        const final = compute(upEvent.clientX, upEvent.clientY, upEvent.screenX, upEvent.screenY);
        if (final) pending = final;
      }
      if (pending) {
        const last = pending;
        pending = null;
        window.zhijian.setBounds(last).catch(() => {});
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      document.documentElement.style.cursor = '';
      document.body.classList.remove('is-window-resizing');
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);

    window.zhijian
      .getBounds()
      .then((bounds) => {
        if (finished) return;
        startBounds = {
          x: Math.round(bounds.x),
          y: Math.round(bounds.y),
          width: Math.round(bounds.width),
          height: Math.round(bounds.height),
        };
      })
      .catch(() => {
        finish(new PointerEvent('pointercancel'));
      });
  };

  return (
    <div className="resize-handles" aria-hidden="true">
      {DIRECTIONS.map((direction) => (
        <div
          key={direction}
          className={`resize-handle resize-${direction}`}
          data-direction={direction}
          onPointerDown={(event) => beginResize(event, direction)}
        />
      ))}
    </div>
  );
}
