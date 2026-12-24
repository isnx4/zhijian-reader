import type { FontRecord } from './types';

export interface BuiltinFont {
  key: string;
  name: string;
  family: string;
  detail: string;
  preview: string;
}

export const BUILTIN_FONTS: BuiltinFont[] = [
  {
    key: 'serif',
    name: '思源宋体',
    family: '"Noto Serif SC Variable", "Songti SC", "STSong", SimSun, serif',
    detail: '内置 · 适合长篇阅读',
    preview: '山川异域，风月同天。',
  },
  {
    key: 'sans',
    name: '思源黑体',
    family: '"Noto Sans SC Variable", "Microsoft YaHei", "PingFang SC", sans-serif',
    detail: '内置 · 清晰现代',
    preview: '字里行间，自有天地。',
  },
  {
    key: 'kai',
    name: '楷体',
    family: 'KaiTi, STKaiti, "Kaiti SC", "Noto Serif SC Variable", serif',
    detail: '系统字体 · 手写书卷气',
    preview: '纸上得来终觉浅。',
  },
  {
    key: 'georgia',
    name: 'Georgia',
    family: 'Georgia, "Noto Serif SC Variable", serif',
    detail: '西文衬线 · 适合双语',
    preview: 'A room without books is a body without a soul.',
  },
];

const loadedFamilies = new Set<string>();

export function customFontFamily(font: Pick<FontRecord, 'id'>): string {
  return `ZJFont_${font.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
}

export function fontKeyFor(font: FontRecord): string {
  return `custom:${font.id}`;
}

export function getFontStack(fontKey: string, fonts: FontRecord[]): string {
  if (fontKey.startsWith('custom:')) {
    const id = fontKey.slice('custom:'.length);
    const font = fonts.find((item) => item.id === id);
    if (font) return `"${customFontFamily(font)}", "Noto Serif SC Variable", serif`;
  }
  return (BUILTIN_FONTS.find((font) => font.key === fontKey) || BUILTIN_FONTS[0]).family;
}

export function getFontLabel(fontKey: string, fonts: FontRecord[]): string {
  if (fontKey.startsWith('custom:')) {
    const id = fontKey.slice('custom:'.length);
    return fonts.find((item) => item.id === id)?.name || '自定义字体';
  }
  return BUILTIN_FONTS.find((font) => font.key === fontKey)?.name || '思源宋体';
}

export async function registerCustomFont(font: FontRecord, bytes: Uint8Array): Promise<void> {
  const family = customFontFamily(font);
  if (loadedFamilies.has(family)) return;
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  // FontFace accepts an ArrayBuffer; copy it so the original stays usable.
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const face = new FontFace(family, buffer);
  await face.load();
  document.fonts.add(face);
  loadedFamilies.add(family);
}

export async function loadAllCustomFonts(fonts: FontRecord[]): Promise<{ loaded: string[]; failed: string[] }> {
  const loaded: string[] = [];
  const failed: string[] = [];
  for (const font of fonts) {
    try {
      const bytes = await window.zhijian.readFont(font.storedName);
      await registerCustomFont(font, bytes);
      loaded.push(font.id);
    } catch (error) {
      console.warn('[zhijian] unable to load font', font.name, error);
      failed.push(font.id);
    }
  }
  return { loaded, failed };
}

export function fontFormatFromExt(ext: string): string {
  switch (ext.toLowerCase().replace(/^\./, '')) {
    case 'ttf':
      return 'truetype';
    case 'otf':
      return 'opentype';
    case 'woff':
      return 'woff';
    case 'woff2':
      return 'woff2';
    default:
      return 'truetype';
  }
}

export function prettyFontName(fileName: string): string {
  return fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || '自定义字体';
}
