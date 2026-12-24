/**
 * WebView2 <-> renderer bridge.
 *
 * The Windows shell (native/ZhijianHost.cs) receives small JSON RPC messages
 * through window.chrome.webview and resolves them with `{ id, result | error }`.
 * This keeps the React app platform-agnostic and avoids any Node access.
 */

export type ResizeDirection = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export interface DroppedFilePayload {
  name: string;
  dataBase64: string;
}

interface WebViewMessageEvent extends MessageEvent {
  data: unknown;
}

interface WebView2Bridge {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: WebViewMessageEvent) => void): void;
  removeEventListener(type: 'message', listener: (event: WebViewMessageEvent) => void): void;
}

declare global {
  interface Window {
    chrome?: {
      webview?: WebView2Bridge;
    };
  }
}

type ListenerMap = {
  maximized: Set<(value: boolean) => void>;
  fullscreen: Set<(value: boolean) => void>;
  openFiles: Set<(paths: string[]) => void>;
};

const listeners: ListenerMap = {
  maximized: new Set(),
  fullscreen: new Set(),
  openFiles: new Set(),
};

const pending = new Map<
  number,
  { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: number }
>();
let seq = 0;
let installed = false;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function fileToBase64(file: File): Promise<string> {
  return bytesToBase64(new Uint8Array(await file.arrayBuffer()));
}

function call<T>(method: string, ...args: unknown[]): Promise<T> {
  const webview = window.chrome?.webview;
  if (!webview) return Promise.reject(new Error('此功能仅在 Windows 桌面应用内可用'));
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error('操作超时，请重试'));
    }, 60_000);
    pending.set(id, {
      resolve: (value) => resolve(value as T),
      reject,
      timer,
    });
    webview.postMessage({ id, method, args });
  });
}

function emit(kind: keyof ListenerMap, value: unknown) {
  for (const listener of listeners[kind] as Set<(arg: unknown) => void>) {
    try {
      listener(value);
    } catch (error) {
      console.error('[zhijian bridge] listener failed', error);
    }
  }
}

function install() {
  if (installed) return;
  const webview = window.chrome?.webview;
  if (!webview) return;
  installed = true;

  webview.addEventListener('message', (event) => {
    let message: Record<string, unknown>;
    try {
      message = typeof event.data === 'string' ? JSON.parse(event.data) : (event.data as Record<string, unknown>);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;

    if (typeof message.id === 'number') {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      window.clearTimeout(entry.timer);
      if (typeof message.error === 'string' && message.error) {
        entry.reject(new Error(message.error));
      } else {
        entry.resolve(message.result);
      }
      return;
    }

    if (message.event === 'maximized') emit('maximized', Boolean(message.data));
    else if (message.event === 'fullscreen') emit('fullscreen', Boolean(message.data));
    else if (message.event === 'open-files' && Array.isArray(message.data)) {
      emit('openFiles', message.data.filter((item): item is string => typeof item === 'string'));
    }
  });

  const api: ZhijianApi = {
    platform: 'win32',
    minimize: () => call<void>('minimize'),
    toggleMaximize: () => call<boolean>('toggleMaximize'),
    isMaximized: () => call<boolean>('isMaximized'),
    unmaximize: () => call<void>('unmaximize'),
    close: () => call<void>('close'),
    toggleFullscreen: () => call<boolean>('toggleFullscreen'),
    getFullscreen: () => call<boolean>('getFullscreen'),
    getBounds: () => call<{ x: number; y: number; width: number; height: number }>('getBounds'),
    setBounds: (bounds) => call<{ x: number; y: number; width: number; height: number }>('setBounds', bounds),
    setMinimumSize: (width, height) => call<void>('setMinimumSize', width, height),
    onMaximized: (callback) => {
      listeners.maximized.add(callback);
      return () => listeners.maximized.delete(callback);
    },
    onFullscreen: (callback) => {
      listeners.fullscreen.add(callback);
      return () => listeners.fullscreen.delete(callback);
    },
    pickBooks: () => call<string[]>('pickBooks'),
    pickFonts: () => call<string[]>('pickFonts'),
    importBooks: (paths) => call<ImportResult<ImportedBookFile>>('importBooks', paths),
    importFonts: (paths) => call<ImportResult<ImportedFontFile>>('importFonts', paths),
    importDroppedBooks: (files: DroppedFilePayload[]) =>
      call<ImportResult<ImportedBookFile>>('importDroppedBooks', files),
    importDroppedFonts: (files: DroppedFilePayload[]) =>
      call<ImportResult<ImportedFontFile>>('importDroppedFonts', files),
    readBook: async (storedName: string) => {
      const base64 = await call<string>('readBook', storedName);
      return base64ToBytes(base64);
    },
    readFont: async (storedName: string) => {
      const base64 = await call<string>('readFont', storedName);
      return base64ToBytes(base64);
    },
    deleteBook: (storedName) => call<void>('deleteBook', storedName),
    deleteFont: (storedName) => call<void>('deleteFont', storedName),
    loadState: () => call<unknown | null>('loadState'),
    saveState: (state) => call<void>('saveState', state),
    saveStateSync: (state) => {
      try {
        webview.postMessage({ method: 'saveStateSync', args: [state] });
      } catch {
        /* best effort */
      }
    },
    getDemoBookPaths: () => call<string[]>('getDemoBookPaths'),
    getAppInfo: () =>
      call<{ version: string; userData: string; isPackaged: boolean; platform: string; fallbackData?: boolean }>('getAppInfo'),
    consumeLaunchFiles: () => call<string[]>('consumeLaunchFiles'),
    onOpenFiles: (callback) => {
      listeners.openFiles.add(callback);
      return () => listeners.openFiles.delete(callback);
    },
    startDrag: () => {
      webview.postMessage({ method: 'startDrag', args: [] });
    },
    startResize: (direction) => {
      webview.postMessage({ method: 'startResize', args: [direction] });
    },
    getPathForFile: () => '',
  };

  Object.defineProperty(window, 'zhijian', {
    value: api,
    configurable: false,
    writable: false,
  });
}

/** Call before rendering the app. In a regular browser this is a no-op. */
export function installNativeBridge() {
  install();
}

export function hasNativeBridge(): boolean {
  return Boolean(window.chrome?.webview);
}
