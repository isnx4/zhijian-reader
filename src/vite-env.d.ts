/// <reference types="vite/client" />

interface ImportedBookFile {
  id: string;
  originalName: string;
  ext: 'epub' | 'txt' | 'pdf';
  size: number;
  storedName: string;
}

interface ImportedFontFile {
  id: string;
  originalName: string;
  ext: 'ttf' | 'otf' | 'woff' | 'woff2';
  size: number;
  storedName: string;
}

interface ImportFailure {
  name: string;
  error: string;
}

interface ImportResult<T> {
  imported: T[];
  failed: ImportFailure[];
}

interface ZhijianApi {
  platform: string;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<boolean>;
  isMaximized(): Promise<boolean>;
  unmaximize(): Promise<void>;
  close(): Promise<void>;
  toggleFullscreen(): Promise<boolean>;
  getFullscreen(): Promise<boolean>;
  getBounds(): Promise<{ x: number; y: number; width: number; height: number }>;
  setBounds(bounds: { x: number; y: number; width: number; height: number }): Promise<{ x: number; y: number; width: number; height: number }>;
  setMinimumSize(width: number, height: number): Promise<void>;
  onMaximized(cb: (maximized: boolean) => void): () => void;
  onFullscreen(cb: (fullscreen: boolean) => void): () => void;
  pickBooks(): Promise<string[]>;
  pickFonts(): Promise<string[]>;
  importBooks(paths: string[]): Promise<ImportResult<ImportedBookFile>>;
  importFonts(paths: string[]): Promise<ImportResult<ImportedFontFile>>;
  importDroppedBooks(files: { name: string; dataBase64: string }[]): Promise<ImportResult<ImportedBookFile>>;
  importDroppedFonts(files: { name: string; dataBase64: string }[]): Promise<ImportResult<ImportedFontFile>>;
  readBook(storedName: string): Promise<Uint8Array>;
  readFont(storedName: string): Promise<Uint8Array>;
  deleteBook(storedName: string): Promise<void>;
  deleteFont(storedName: string): Promise<void>;
  loadState(): Promise<unknown | null>;
  saveState(state: unknown): Promise<void>;
  saveStateSync(state: unknown): void;
  getDemoBookPaths(): Promise<string[]>;
  getAppInfo(): Promise<{ version: string; userData: string; isPackaged: boolean; platform: string; fallbackData?: boolean }>;
  consumeLaunchFiles(): Promise<string[]>;
  onOpenFiles(cb: (paths: string[]) => void): () => void;
  getPathForFile(file: File): string;
  startDrag(): void;
  startResize(direction: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'): void;
}

interface Window {
  zhijian: ZhijianApi;
}
