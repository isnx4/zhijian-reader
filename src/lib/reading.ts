import type { Chapter, Excerpt, LayoutInfo, ReadingPosition } from './types';
import { clamp } from './utils';

export interface ReflowMetrics {
  measure: number;
  inset: number;
  gap: number;
  stride: number;
  padY: number;
}

export function computeReflowMetrics(
  width: number,
  height: number,
  margins?: { x: number; y: number }
): ReflowMetrics {
  // With explicit page margins the values are literal CSS pixels: resizing the
  // window changes the text measure, not the whitespace around the text.
  const insetLimit = Math.max(0, Math.floor((width - 240) / 2));
  const preferredInset = margins ? clamp(margins.x, 0, 160) : clamp(width * 0.09, 28, 84);
  const inset = Math.min(Math.floor(preferredInset), insetLimit);
  const measure = Math.max(240, Math.floor(width - inset * 2));
  const padYLimit = Math.max(0, Math.floor((height - 160) / 2));
  const preferredY = margins ? clamp(margins.y, 0, 120) : clamp(height * 0.068, 24, 64);
  const padY = Math.round(Math.min(preferredY, padYLimit));
  const gap = 64;
  return { measure, inset, gap, stride: measure + gap, padY };
}

export function buildChaptersHtml(chapters: Chapter[]): string {
  return chapters
    .map(
      (chapter, index) =>
        `<section class="chapter" data-chapter-index="${index}" data-chapter-id="${chapter.id}">${chapter.html}</section>`
    )
    .join('');
}

export function chapterForPage(page: number, layout: Pick<LayoutInfo, 'chapterStarts' | 'pageCount'>): number {
  let chapter = 0;
  for (let i = 0; i < layout.chapterStarts.length; i += 1) {
    if (layout.chapterStarts[i] <= page) chapter = i;
    else break;
  }
  return chapter;
}

export function anchorForPage(page: number, layout: LayoutInfo): ReadingPosition {
  const chapter = chapterForPage(page, layout);
  const start = layout.chapterStarts[chapter] ?? 0;
  const end = layout.chapterEnds[chapter] ?? layout.pageCount;
  const pages = Math.max(1, end - start);
  const inChapter = clamp(page - start, 0, Math.max(0, pages - 1));
  const chapterProgress = pages > 1 ? inChapter / (pages - 1) : 0;
  const percent = layout.pageCount > 1 ? clamp(page / (layout.pageCount - 1), 0, 1) : 0;
  return { chapter, chapterProgress, percent };
}

export function resolveAnchorPage(anchor: ReadingPosition | null | undefined, layout: LayoutInfo): number {
  if (!anchor) return 0;
  if (typeof anchor.chapter === 'number' && anchor.chapter >= 0 && anchor.chapter < layout.chapterStarts.length) {
    const chapter = anchor.chapter;
    const start = layout.chapterStarts[chapter] ?? 0;
    const end = layout.chapterEnds[chapter] ?? layout.pageCount;
    const pages = Math.max(1, end - start);
    const progress = clamp(anchor.chapterProgress ?? 0, 0, 1);
    const target = start + Math.round(progress * Math.max(0, pages - 1));
    return clamp(target, 0, layout.pageCount - 1);
  }
  return clamp(Math.round((anchor.percent || 0) * Math.max(0, layout.pageCount - 1)), 0, layout.pageCount - 1);
}

export interface SearchHitDraft {
  id: string;
  chapterIndex: number;
  offset: number;
  snippetBefore: string;
  match: string;
  snippetAfter: string;
}

export function searchChapters(chapters: Chapter[], query: string, limit = 120): SearchHitDraft[] {
  const normalized = query.trim();
  if (!normalized) return [];
  const needle = normalized.toLocaleLowerCase();
  const hits: SearchHitDraft[] = [];
  for (let chapterIndex = 0; chapterIndex < chapters.length && hits.length < limit; chapterIndex += 1) {
    const raw = chapters[chapterIndex].text || '';
    const lower = raw.toLocaleLowerCase();
    let cursor = 0;
    while (hits.length < limit) {
      const found = lower.indexOf(needle, cursor);
      if (found < 0) break;
      hits.push({
        id: `hit-${chapterIndex}-${found}`,
        chapterIndex,
        offset: found,
        snippetBefore: raw.slice(Math.max(0, found - 36), found).replace(/\s+/g, ' '),
        match: raw.slice(found, found + normalized.length),
        snippetAfter: raw.slice(found + normalized.length, found + normalized.length + 46).replace(/\s+/g, ' '),
      });
      cursor = found + Math.max(1, normalized.length);
    }
  }
  return hits;
}

/** Find the text node and local offset at a character index within a chapter. */
export function findTextPoint(root: Node, offset: number): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let total = 0;
  let last: Text | null = null;
  let node = walker.nextNode() as Text | null;
  const target = Math.max(0, offset);
  while (node) {
    const length = node.nodeValue?.length || 0;
    // Strictly inside this node: an offset at the boundary belongs to the
    // *start* of the next node. Using <= here used to land on the trailing
    // newline text node, whose collapsed range has a zero-size rect, making
    // excerpt/search jumps fall back to the first page of the chapter.
    if (target < total + length) {
      return { node, offset: Math.max(0, Math.min(length, target - total)) };
    }
    total += length;
    last = node;
    node = walker.nextNode() as Text | null;
  }
  return last ? { node: last, offset: last.nodeValue?.length || 0 } : null;
}

function rectForTextPoint(point: { node: Text; offset: number }): DOMRect | null {
  try {
    const range = document.createRange();
    range.setStart(point.node, point.offset);
    range.collapse(true);
    const rect = range.getBoundingClientRect();
    if (rect && (rect.width > 0 || rect.height > 0)) return rect;
  } catch {
    /* ignore */
  }
  return null;
}

/**
 * Find the nearest visible character at/after an offset. Text nodes often
 * consist only of paragraph whitespace ("\n"); a collapsed range there has no
 * geometry and is useless for locating a page or scroll position.
 */
function visibleTextPoint(root: Node, offset: number): { point: { node: Text; offset: number }; rect: DOMRect } | null {
  const target = Math.max(0, offset);
  const direct = findTextPoint(root, target);
  const directRect = direct ? rectForTextPoint(direct) : null;
  if (direct && directRect) return { point: direct, rect: directRect };
  for (let delta = 1; delta <= 200; delta += 1) {
    const point = findTextPoint(root, target + delta);
    if (!point) break;
    const rect = rectForTextPoint(point);
    if (rect) return { point, rect };
  }
  for (let delta = 1; delta <= 200; delta += 1) {
    const point = findTextPoint(root, Math.max(0, target - delta));
    if (!point) break;
    const rect = rectForTextPoint(point);
    if (rect) return { point, rect };
  }
  return null;
}

export function getChapterElement(flow: HTMLElement, chapterIndex: number): HTMLElement | null {
  return flow.querySelector<HTMLElement>(`[data-chapter-index="${chapterIndex}"]`);
}

/**
 * Determine the visual page that contains a character offset in a chapter.
 * Works while the flow is transformed: both flow and range move together.
 */
export function pageForCharOffset(
  flow: HTMLElement,
  layout: Pick<LayoutInfo, 'stride' | 'pageCount' | 'chapterStarts' | 'chapterEnds'>,
  chapterIndex: number,
  offset: number
): number | null {
  const chapterEl = getChapterElement(flow, chapterIndex);
  if (!chapterEl) return null;
  const start = layout.chapterStarts[chapterIndex] ?? 0;
  const end = layout.chapterEnds[chapterIndex] ?? layout.pageCount;
  if (end <= start) return start;
  const found = visibleTextPoint(chapterEl, Math.max(0, offset));
  const left = found ? found.rect.left : chapterEl.getBoundingClientRect().left;
  const flowLeft = flow.getBoundingClientRect().left;
  const page = Math.floor((left - flowLeft + 3) / layout.stride);
  return clamp(page, start, Math.max(start, end - 1));
}

/** Vertical-scroll counterpart of pageForCharOffset: where to put scrollTop. */
export function scrollTopForCharOffset(
  flow: HTMLElement,
  chapterIndex: number,
  offset: number,
  container: HTMLElement
): number | null {
  const chapterEl = getChapterElement(flow, chapterIndex);
  if (!chapterEl) return null;
  const found = visibleTextPoint(chapterEl, Math.max(0, offset));
  const top = found ? found.rect.top : chapterEl.getBoundingClientRect().top;
  return Math.max(0, container.scrollTop + top - container.getBoundingClientRect().top - 24);
}

export interface SelectionChunk {
  chapterIndex: number;
  start: number;
  end: number;
  text: string;
  rect: DOMRect;
}

function boundaryOffset(root: HTMLElement, container: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  try {
    range.setEnd(container, offset);
  } catch {
    return 0;
  }
  return range.cloneContents().textContent?.length || 0;
}

/**
 * Inspect the current DOM selection and return a normalised chunk if it lies
 * inside a single chapter of this book.
 */
export function readSelection(flow: HTMLElement): SelectionChunk | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const startEl = (range.startContainer.nodeType === Node.ELEMENT_NODE
    ? (range.startContainer as Element)
    : range.startContainer.parentElement)?.closest<HTMLElement>('.chapter');
  const endEl = (range.endContainer.nodeType === Node.ELEMENT_NODE
    ? (range.endContainer as Element)
    : range.endContainer.parentElement)?.closest<HTMLElement>('.chapter');
  if (!startEl || !endEl || startEl !== endEl || !flow.contains(startEl)) return null;
  const chapterIndex = Number(startEl.dataset.chapterIndex);
  if (!Number.isFinite(chapterIndex)) return null;
  let start = boundaryOffset(startEl, range.startContainer, range.startOffset);
  let end = boundaryOffset(startEl, range.endContainer, range.endOffset);
  if (end < start) [start, end] = [end, start];
  const raw = (startEl.textContent || '').slice(start, end);
  const leading = raw.length - raw.replace(/^\s+/, '').length;
  const trailing = raw.length - raw.replace(/\s+$/, '').length;
  start += leading;
  end -= trailing;
  if (end <= start) return null;
  const text = (startEl.textContent || '').slice(start, end).replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const rect = range.getBoundingClientRect();
  return { chapterIndex, start, end, text, rect };
}

export function highlightOverlaps(
  excerpts: Excerpt[],
  chapterIndex: number,
  start: number,
  end: number,
  ignoreId?: string
): boolean {
  return excerpts.some(
    (item) =>
      item.id !== ignoreId &&
      item.chapter === chapterIndex &&
      typeof item.start === 'number' &&
      typeof item.end === 'number' &&
      start < item.end &&
      end > item.start
  );
}

export function removeReadingHighlights(flow: HTMLElement) {
  const marks = Array.from(flow.querySelectorAll('mark.reading-highlight'));
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) continue;
    parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
    parent.normalize();
  }
}

/**
 * Re-render saved excerpts as inline highlights using character ranges. Marks add
 * no padding or border, so applying them never changes pagination.
 */
export function applyReadingHighlights(flow: HTMLElement, excerpts: Excerpt[]) {
  removeReadingHighlights(flow);
  const sorted = excerpts
    .filter(
      (item) =>
        typeof item.chapter === 'number' &&
        typeof item.start === 'number' &&
        typeof item.end === 'number' &&
        item.end > item.start
    )
    .sort((a, b) => (a.start || 0) - (b.start || 0));
  for (const chapterEl of Array.from(flow.querySelectorAll<HTMLElement>('.chapter'))) {
    const chapterIndex = Number(chapterEl.dataset.chapterIndex);
    const ranges = sorted
      .filter((item) => item.chapter === chapterIndex)
      .map((item) => ({ id: item.id, color: item.color, start: item.start as number, end: item.end as number }));
    if (ranges.length === 0) continue;
    const walker = document.createTreeWalker(chapterEl, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let node = walker.nextNode() as Text | null;
    while (node) {
      nodes.push(node);
      node = walker.nextNode() as Text | null;
    }
    let position = 0;
    for (const textNode of nodes) {
      const value = textNode.nodeValue || '';
      const nodeStart = position;
      const nodeEnd = position + value.length;
      position = nodeEnd;
      const overlaps = ranges.filter((range) => range.start < nodeEnd && range.end > nodeStart);
      if (overlaps.length === 0) continue;
      const fragment = document.createDocumentFragment();
      let cursor = nodeStart;
      for (const range of overlaps) {
        const a = Math.max(nodeStart, range.start);
        const b = Math.min(nodeEnd, range.end);
        if (a > cursor) {
          fragment.appendChild(document.createTextNode(value.slice(cursor - nodeStart, a - nodeStart)));
        }
        if (b > a) {
          const mark = document.createElement('mark');
          mark.className = `reading-highlight hl-${range.color}`;
          mark.dataset.hlId = range.id;
          mark.textContent = value.slice(a - nodeStart, b - nodeStart);
          fragment.appendChild(mark);
        }
        cursor = Math.max(cursor, b);
      }
      if (cursor < nodeEnd) {
        fragment.appendChild(document.createTextNode(value.slice(cursor - nodeStart)));
      }
      if (textNode.parentNode) textNode.parentNode.replaceChild(fragment, textNode);
    }
  }
}
