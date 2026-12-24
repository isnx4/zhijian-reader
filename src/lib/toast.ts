export type ToastTone = 'info' | 'success' | 'error';

export interface ToastPayload {
  id: string;
  message: string;
  tone: ToastTone;
}

export const TOAST_EVENT = 'zhijian:toast';

export function toast(message: string, tone: ToastTone = 'info') {
  const detail: ToastPayload = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    tone,
  };
  window.dispatchEvent(new CustomEvent<ToastPayload>(TOAST_EVENT, { detail }));
}
