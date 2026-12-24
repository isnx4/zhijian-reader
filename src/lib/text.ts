import type { Chapter, TocEntry } from './types';

export interface DecodedText {
  text: string;
  encoding: string;
}

export function decodeTextBuffer(input: Uint8Array | ArrayBuffer): DecodedText {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length === 0) return { text: '', encoding: 'utf-8' };

  const normalise = (value: string) => value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');

  // Byte-order marks take priority.
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { text: normalise(new TextDecoder('utf-8').decode(bytes)), encoding: 'utf-8' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: normalise(new TextDecoder('utf-16le').decode(bytes)), encoding: 'utf-16le' };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: normalise(new TextDecoder('utf-16be').decode(bytes)), encoding: 'utf-16be' };
  }

  // UTF-16 without a BOM tends to have a lot of NUL bytes on one side.
  const sample = Math.min(bytes.length, 4000);
  let evenNull = 0;
  let oddNull = 0;
  for (let i = 0; i < sample; i += 1) {
    if (bytes[i] === 0) {
      if (i % 2 === 0) evenNull += 1;
      else oddNull += 1;
    }
  }
  if (sample > 12 && evenNull / sample > 0.25 && oddNull === 0) {
    return { text: normalise(new TextDecoder('utf-16le').decode(bytes)), encoding: 'utf-16le' };
  }
  if (sample > 12 && oddNull / sample > 0.25 && evenNull === 0) {
    return { text: normalise(new TextDecoder('utf-16be').decode(bytes)), encoding: 'utf-16be' };
  }

  // Strict UTF-8 first; fall back to the most common Chinese encodings.
  for (const encoding of ['utf-8', 'gb18030', 'big5']) {
    try {
      const decoder = new TextDecoder(encoding, { fatal: true });
      const text = normalise(decoder.decode(bytes));
      return { text, encoding };
    } catch {
      /* try next */
    }
  }
  return { text: normalise(new TextDecoder('utf-8').decode(bytes)), encoding: 'utf-8' };
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const CHAPTER_HEADING_RE = new RegExp(
  [
    '^第[零〇一二两三四五六七八九十百千万两\\d]{1,8}[章回节卷部篇集](?:[\\s　:：·、.\\-—]+.{0,32})?$',
    '^(?:序章|序言|自序|前言|楔子|引子|后记|尾声|番外)(?:[\\s　:：·、.\\-—]+.{0,28})?$',
    '^(?:Chapter|CHAPTER|Part|PART)\\s+[\\dIVXivx]+(?:[\\s.:：\\-—]+.{0,48})?$',
    '^[一二三四五六七八九十]{1,3}[、.．]\\s*\\S.{0,30}$',
    '^#{1,3}\\s+\\S.{0,40}$',
  ].join('|')
);

export function isChapterHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 46) return false;
  if (/[。！？；，、：”』」》]$/.test(trimmed) && !trimmed.startsWith('#')) return false;
  return CHAPTER_HEADING_RE.test(trimmed);
}

export function cleanHeading(line: string): string {
  return line
    .trim()
    .replace(/^#{1,3}\s*/, '')
    .replace(/^[「『《【]\s*/, '')
    .replace(/\s*[」』》】]$/, '')
    .trim();
}

function htmlForParagraphLines(lines: string[]): { html: string; text: string } {
  const htmlParts: string[] = [];
  const textParts: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^(?:\*\s*){3,}$|^[-—=*·•]{3,}$/.test(line)) {
      htmlParts.push('<hr class="txt-rule" />');
      continue;
    }
    const escaped = escapeHtml(line);
    htmlParts.push(`<p>${escaped}</p>`);
    textParts.push(line);
  }
  return { html: htmlParts.join(''), text: textParts.join('') };
}

export interface TxtParseResult {
  title: string;
  author: string;
  chapters: Chapter[];
  toc: TocEntry[];
  encoding?: string;
}

function stripBookMarks(value: string): string {
  return value.replace(/^[《「『]/, '').replace(/[》」』]$/, '').trim();
}

/**
 * Parse a plain text book. Chapter headings are detected from common Chinese
 * and English conventions; the result is ready for our CSS multi-column paginator.
 */
export function parseTxtBook(rawText: string, fallbackTitle = '未命名文本'): TxtParseResult {
  const text = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = text.split('\n');
  const headingIndexes: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (isChapterHeading(lines[i])) headingIndexes.push(i);
  }

  let title = fallbackTitle.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名文本';
  let author = '佚名';
  let preambleChapter: Chapter | null = null;
  const chapters: Chapter[] = [];

  if (headingIndexes.length === 0) {
    // Some text files have a title line followed by paragraphs and no headings.
    const firstNonEmpty = lines.findIndex((line) => line.trim());
    const firstLine = firstNonEmpty >= 0 ? lines[firstNonEmpty].trim() : '';
    if (firstLine && firstLine.length <= 28 && !/[。！？；，]/.test(firstLine)) {
      title = stripBookMarks(firstLine);
      const secondLine = lines.slice(firstNonEmpty + 1).find((line) => line.trim())?.trim() || '';
      const authorMatch = secondLine.match(/^(?:作者[:：]\s*)?(.{1,20}?)(?:\s*[著作品编]|$)/);
      if (secondLine.length <= 24 && /著|作者|编|作品/.test(secondLine) && authorMatch) {
        author = authorMatch[1].trim();
      }
    }
    const built = htmlForParagraphLines(lines);
    const html = `<h2 class="chapter-title">${escapeHtml(title)}</h2>${built.html}`;
    chapters.push({
      id: 'txt-ch-0',
      title,
      html,
      text: title + built.text,
    });
    return { title, author, chapters, toc: [{ title, chapterIndex: 0 }] };
  }

  const preambleLines = lines.slice(0, headingIndexes[0]).map((l) => l.trim()).filter(Boolean);
  if (preambleLines.length > 0) {
    if (preambleLines.length <= 3) {
      const first = stripBookMarks(preambleLines[0]);
      if (first.length <= 30 && !/[。！？；]/.test(first)) title = first;
      const authorLine = preambleLines.slice(1).join(' ');
      const m = authorLine.match(/(?:作者[:：]\s*)?([^\s著作者]{1,20}?)(?:\s*著|\s*作|\s*编|\s*$)/);
      if (m && authorLine.length <= 28) {
        const candidate = m[1].trim();
        if (candidate) author = candidate;
      }
    } else {
      const built = htmlForParagraphLines(preambleLines);
      const preTitle = '卷首';
      preambleChapter = {
        id: 'txt-ch-pre',
        title: preTitle,
        html: `<h2 class="chapter-title">${preTitle}</h2>${built.html}`,
        text: preTitle + built.text,
      };
    }
  }

  for (let h = 0; h < headingIndexes.length; h += 1) {
    const start = headingIndexes[h];
    const end = h + 1 < headingIndexes.length ? headingIndexes[h + 1] : lines.length;
    const heading = cleanHeading(lines[start]);
    if (!heading) continue;
    const bodyLines = lines.slice(start + 1, end);
    const built = htmlForParagraphLines(bodyLines);
    const html = `<h2 class="chapter-title">${escapeHtml(heading)}</h2>${built.html}`;
    const chapter: Chapter = {
      id: `txt-ch-${chapters.length}`,
      title: heading,
      html,
      text: heading + built.text,
    };
    chapters.push(chapter);
  }

  if (preambleChapter) chapters.unshift(preambleChapter);
  if (chapters.length === 0) {
    const built = htmlForParagraphLines(lines);
    chapters.push({
      id: 'txt-ch-0',
      title,
      html: `<h2 class="chapter-title">${escapeHtml(title)}</h2>${built.html}`,
      text: title + built.text,
    });
  }
  return {
    title,
    author,
    chapters,
    toc: chapters.map((chapter, index) => ({ title: chapter.title, chapterIndex: index })),
  };
}

/** Plain text of an HTML fragment, consistent with DOM textContent in Chromium. */
export function htmlToText(html: string): string {
  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    return doc.body.textContent || '';
  }
  return html.replace(/<[^>]*>/g, '');
}

export function stripMarkup(value: string): string {
  return htmlToText(value).replace(/\s+/g, ' ').trim();
}
