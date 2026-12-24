export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes > 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

export function formatMinutes(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 1) return '不足 1 分钟';
  if (minutes < 60) return `${minutes} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} 小时 ${m} 分钟` : `${h} 小时`;
}

export function dayKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const diff = now.getTime() - date.getTime();
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (dayKey(date) === dayKey(now)) {
    return `今天 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(date) === dayKey(yesterday)) {
    return `昨天 ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
  }
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

export function formatDate(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

export function greeting(date = new Date()): string {
  const hour = date.getHours();
  if (hour < 5) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 13) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

export function truncate(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1))}…`;
}

export function percentLabel(progress: number): string {
  const value = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  if (value >= 0.999) return '已读完';
  if (value <= 0.001) return '尚未开始';
  return `${Math.round(value * 100)}%`;
}

export function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export type CoverPalette = {
  bg: string;
  bg2: string;
  ink: string;
  accent: string;
  line: string;
};

export const COVER_PALETTES: CoverPalette[] = [
  { bg: '#1E3A32', bg2: '#152A24', ink: '#F3EBDD', accent: '#D9A15C', line: 'rgba(243,235,221,.28)' },
  { bg: '#A6462B', bg2: '#7D3020', ink: '#F8EFE1', accent: '#F0C98C', line: 'rgba(248,239,225,.28)' },
  { bg: '#243448', bg2: '#162332', ink: '#F1E9D8', accent: '#D6A15E', line: 'rgba(241,233,216,.28)' },
  { bg: '#D8C7A8', bg2: '#C4AE89', ink: '#2A2A23', accent: '#9D3D25', line: 'rgba(42,42,35,.22)' },
  { bg: '#4A314F', bg2: '#322137', ink: '#F6ECDC', accent: '#E4B27A', line: 'rgba(246,236,220,.28)' },
  { bg: '#B88B45', bg2: '#967032', ink: '#211F19', accent: '#F7E9C7', line: 'rgba(33,31,25,.25)' },
  { bg: '#E9E2D5', bg2: '#DAD0BF', ink: '#26322C', accent: '#B65B3A', line: 'rgba(38,50,44,.22)' },
];

export function coverPalette(seed: string): CoverPalette {
  return COVER_PALETTES[hashString(seed) % COVER_PALETTES.length];
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export function uid(prefix = 'id'): string {
  const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Split text into windows around search matches. */
export function safeJsonParse<T>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}
