import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { TOAST_EVENT, type ToastPayload, type ToastTone } from '../lib/toast';

interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
  leaving?: boolean;
}

export default function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<string, { hide: number; remove: number }>());

  useEffect(() => {
    const timersMap = timers.current;
    const dismiss = (id: string) => {
      setItems((current) => current.map((item) => (item.id === id ? { ...item, leaving: true } : item)));
      const removeTimer = window.setTimeout(() => {
        setItems((current) => current.filter((item) => item.id !== id));
        timersMap.delete(id);
      }, 240);
      const existing = timersMap.get(id);
      if (existing) {
        window.clearTimeout(existing.hide);
        timersMap.set(id, { hide: 0, remove: removeTimer });
      }
    };

    const onToast = (event: Event) => {
      const payload = (event as CustomEvent<ToastPayload>).detail;
      if (!payload?.message) return;
      setItems((current) => [...current.filter((item) => item.id !== payload.id).slice(-3), { ...payload }]);
      const hide = window.setTimeout(() => dismiss(payload.id), payload.tone === 'error' ? 5200 : 3000);
      timersMap.set(payload.id, { hide, remove: 0 });
    };
    window.addEventListener(TOAST_EVENT, onToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      for (const timer of timersMap.values()) {
        window.clearTimeout(timer.hide);
        window.clearTimeout(timer.remove);
      }
      timersMap.clear();
    };
  }, []);

  if (items.length === 0) return null;

  const iconFor = (tone: ToastTone) => {
    if (tone === 'error') return <CircleAlert size={16} strokeWidth={1.8} />;
    if (tone === 'success') return <CircleCheck size={16} strokeWidth={1.8} />;
    return <Info size={16} strokeWidth={1.8} />;
  };

  return (
    <div className="toaster" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast toast-${item.tone}${item.leaving ? ' is-leaving' : ''}`}>
          <span className="toast-icon">{iconFor(item.tone)}</span>
          <span className="toast-message">{item.message}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="关闭提示"
            onClick={() => {
              setItems((current) => current.filter((entry) => entry.id !== item.id));
            }}
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
