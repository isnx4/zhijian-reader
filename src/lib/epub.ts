import JSZip from 'jszip';
import type { Chapter, ChapterImage, ReflowChapterMeta, ReflowContent, TocEntry } from './types';
import { escapeHtml, stripMarkup } from './text';

interface ManifestItem {
  id: string;
  href: string;
  path: string;
  mediaType: string;
  properties: string;
}

interface PackageInfo {
  zip: JSZip;
  files: Map<string, JSZip.JSZipObject>;
  lowerFiles: Map<string, string>;
  opfPath: string;
  opfDir: string;
  title: string;
  author: string;
  description: string;
  language: string;
  bookType: string;
  layout: string;
  fixedLayout: boolean;
  pageProgression: 'ltr' | 'rtl';
  manifest: Map<string, ManifestItem>;
  spine: ManifestItem[];
  coverItem?: ManifestItem;
  /** XHTML cover pages (including a guide cover marked linear="no"). */
  coverPagePaths: Set<string>;
  navItem?: ManifestItem;
  ncxItem?: ManifestItem;
}

const MIME_BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

const BLOCKED_TAGS = new Set([
  'script',
  'style',
  'head',
  'title',
  'meta',
  'link',
  'noscript',
  'template',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'select',
  'textarea',
  'option',
  'optgroup',
  'video',
  'audio',
  'canvas',
  'map',
  'area',
  'base',
  'dialog',
  'menu',
  'nav',
  'svg',
  'math',
]);

const ALLOWED_TAGS = new Set([
  'p', 'div', 'span', 'section', 'article', 'main', 'header', 'footer', 'aside',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'code', 'kbd', 'samp',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'em', 'strong', 'b', 'i', 'u', 's', 'del',
  'ins', 'small', 'big', 'sub', 'sup', 'mark', 'br', 'hr', 'img', 'a', 'figure',
  'figcaption', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
  'colgroup', 'col', 'ruby', 'rt', 'rp', 'cite', 'q', 'abbr', 'time', 'center',
  'font', 'tt', 'strike',
]);

function byTag(root: Document | Element, local: string): Element[] {
  const name = local.toLowerCase();
  const all = root.getElementsByTagName('*');
  const result: Element[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if ((el.localName || el.nodeName || '').toLowerCase().split(':').pop() === name) result.push(el);
  }
  return result;
}

function firstByTag(root: Document | Element, local: string): Element | null {
  return byTag(root, local)[0] || null;
}

function parseMarkup(text: string, type: 'xml' | 'html' = 'xml'): Document {
  if (type === 'xml') {
    const xml = new DOMParser().parseFromString(text, 'application/xml');
    if (!xml.getElementsByTagName('parsererror').length) return xml;
    // A few real-world EPUBs contain HTML entities that are invalid in XML.
    return new DOMParser().parseFromString(text, 'text/html');
  }
  return new DOMParser().parseFromString(text, 'text/html');
}

function dirnameOf(filePath: string): string {
  const idx = filePath.lastIndexOf('/');
  return idx >= 0 ? filePath.slice(0, idx + 1) : '';
}

function resolvePath(baseFile: string, href: string): string | null {
  if (!href) return null;
  let cleanHref = href.trim();
  if (/^(?:https?:|mailto:|tel:|data:|javascript:)/i.test(cleanHref)) return null;
  cleanHref = cleanHref.split('#')[0].split('?')[0];
  try {
    cleanHref = decodeURIComponent(cleanHref);
  } catch {
    /* keep raw */
  }
  if (!cleanHref) return null;
  const baseDir = dirnameOf(baseFile);
  const joined = cleanHref.startsWith('/') ? cleanHref.slice(1) : baseDir + cleanHref;
  const parts: string[] = [];
  for (const part of joined.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function resolveZipPath(baseFile: string, href: string): string | null {
  const path = resolvePath(baseFile, href);
  return path;
}

function findZipFile(info: { files: Map<string, JSZip.JSZipObject>; lowerFiles: Map<string, string> }, path: string | null): { name: string; file: JSZip.JSZipObject } | null {
  if (!path) return null;
  const direct = info.files.get(path) || info.files.get(decodeURIComponent(path));
  if (direct) return { name: path, file: direct };
  const lower = info.lowerFiles.get(path.toLowerCase());
  if (lower) {
    const file = info.files.get(lower);
    if (file) return { name: lower, file };
  }
  return null;
}

function stripXml(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function attr(el: Element, name: string): string {
  return el.getAttribute(name) || '';
}

function readText(root: Document | Element, local: string): string {
  const el = firstByTag(root, local);
  return el ? stripXml(el.textContent || '') : '';
}

async function readZipText(info: { files: Map<string, JSZip.JSZipObject>; lowerFiles: Map<string, string> }, path: string | null): Promise<string> {
  const found = findZipFile(info, path);
  if (!found) return '';
  return await found.file.async('text');
}

async function loadPackage(bytes: Uint8Array): Promise<PackageInfo> {
  const zip = await JSZip.loadAsync(bytes);
  const files = new Map<string, JSZip.JSZipObject>();
  const lowerFiles = new Map<string, string>();
  zip.forEach((relativePath, file) => {
    if (file.dir) return;
    files.set(relativePath, file);
    lowerFiles.set(relativePath.toLowerCase(), relativePath);
  });
  const info = { zip, files, lowerFiles };

  const containerText = await readZipText(info, 'META-INF/container.xml');
  if (!containerText) throw new Error('不是有效的 EPUB：缺少 META-INF/container.xml');
  const container = parseMarkup(containerText);
  const rootfile = firstByTag(container, 'rootfile');
  const opfPathRaw = rootfile ? attr(rootfile, 'full-path') : '';
  if (!opfPathRaw) throw new Error('不是有效的 EPUB：找不到内容清单');
  let opfPath = resolvePath('', opfPathRaw) || opfPathRaw;
  if (!files.has(opfPath)) {
    const alt = findZipFile(info, opfPath) || findZipFile(info, `${opfPathRaw}`);
    if (alt) opfPath = alt.name;
  }
  const opfText = await readZipText(info, opfPath);
  if (!opfText) throw new Error('EPUB 内容清单损坏');
  const opf = parseMarkup(opfText);
  const opfDir = dirnameOf(opfPath);

  const metadata = firstByTag(opf, 'metadata') || opf.documentElement;
  const title = readText(metadata, 'title') || readText(opf, 'title');
  const author = readText(metadata, 'creator') || readText(metadata, 'author');
  const descriptionRaw = readText(metadata, 'description');
  const description = descriptionRaw ? stripMarkup(descriptionRaw) : '';
  const language = readText(metadata, 'language');
  let bookType = '';
  let layout = '';
  let fixedLayout = false;
  for (const meta of byTag(opf, 'meta')) {
    const name = attr(meta, 'name').toLowerCase();
    const property = attr(meta, 'property').toLowerCase();
    const content = attr(meta, 'content');
    if (name === 'book-type') bookType = content;
    if (name === 'fixed-layout' && /^(true|yes)$/i.test(content)) fixedLayout = true;
    if (property === 'rendition:layout') layout = (meta.textContent || '').trim();
  }
  const spineEl = firstByTag(opf, 'spine');
  const pageProgression: 'ltr' | 'rtl' =
    spineEl && attr(spineEl, 'page-progression-direction') === 'rtl' ? 'rtl' : 'ltr';

  const manifest = new Map<string, ManifestItem>();
  for (const item of byTag(opf, 'item')) {
    const id = attr(item, 'id');
    const href = attr(item, 'href');
    if (!id || !href) continue;
    const path = resolveZipPath(opfPath, href) || href;
    manifest.set(id, {
      id,
      href,
      path,
      mediaType: attr(item, 'media-type'),
      properties: attr(item, 'properties'),
    });
  }

  // The cover is often marked linear="no" so that linear reading starts at
  // chapter 1. Readers still expect it as the first page, so keep cover pages
  // even when they are non-linear (other non-linear items stay skipped).
  const coverPagePaths = new Set<string>();
  const guideCover = byTag(opf, 'reference').find((ref) => attr(ref, 'type').toLowerCase() === 'cover');
  const guideCoverHref = guideCover ? attr(guideCover, 'href') : '';
  const guideCoverPath = guideCoverHref ? resolveZipPath(opfPath, guideCoverHref) : null;
  if (guideCoverPath) coverPagePaths.add(guideCoverPath.toLowerCase());
  for (const item of manifest.values()) {
    if (
      /html|xml/i.test(item.mediaType || item.path) &&
      /cover/i.test(`${item.id} ${item.path.split('/').pop() || ''}`)
    ) {
      coverPagePaths.add(item.path.toLowerCase());
    }
  }

  const spine: ManifestItem[] = [];
  for (const itemref of byTag(opf, 'itemref')) {
    const idref = attr(itemref, 'idref');
    const item = manifest.get(idref);
    if (!item) continue;
    const linear = attr(itemref, 'linear').toLowerCase();
    const isCoverPage = coverPagePaths.has(item.path.toLowerCase());
    if (linear === 'no' && !isCoverPage) continue;
    if (/html|xml/i.test(item.mediaType || item.path)) spine.push(item);
  }
  if (spine.length === 0) {
    for (const item of manifest.values()) {
      if (/\.(?:xhtml|html|htm)$/i.test(item.path)) spine.push(item);
    }
  }
  if (spine.length === 0) throw new Error('EPUB 中没有可阅读的章节');

  let coverItem: ManifestItem | undefined;
  for (const item of manifest.values()) {
    if (item.properties.split(/\s+/).includes('cover-image')) {
      coverItem = item;
      break;
    }
  }
  if (!coverItem) {
    const metaCover = byTag(opf, 'meta').find((m) => attr(m, 'name') === 'cover');
    if (metaCover) coverItem = manifest.get(attr(metaCover, 'content'));
  }
  if (!coverItem) {
    const candidates = [...manifest.values()].filter(
      (item) => /^image\//i.test(item.mediaType) && /cover/i.test(`${item.id} ${item.href}`)
    );
    coverItem = candidates[0];
  }
  if (!coverItem) {
    coverItem = [...manifest.values()].find((item) => /^image\//i.test(item.mediaType));
  }

  const navItem =
    [...manifest.values()].find((item) => item.properties.split(/\s+/).includes('nav')) ||
    [...manifest.values()].find((item) => /nav/i.test(item.id) && /html|xml/i.test(item.mediaType || item.path));
  const ncxItem =
    [...manifest.values()].find((item) => /dtbncx/i.test(item.mediaType)) ||
    [...manifest.values()].find((item) => /\.ncx$/i.test(item.path));

  return {
    ...info,
    opfPath,
    opfDir,
    title: title || '',
    author: author || '',
    description,
    language,
    bookType,
    layout,
    fixedLayout,
    pageProgression,
    manifest,
    spine,
    coverItem,
    coverPagePaths,
    navItem,
    ncxItem,
  };
}

export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

export async function shrinkCoverDataUrl(dataUrl: string, maxWidth = 520, maxHeight = 780): Promise<string> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return dataUrl;
  if (/^data:image\/svg/i.test(dataUrl)) return dataUrl;
  return await new Promise<string>((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / Math.max(1, image.naturalWidth), maxHeight / Math.max(1, image.naturalHeight));
        if (scale >= 0.98 && dataUrl.length < 500_000) {
          resolve(dataUrl);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.fillStyle = '#f4efe6';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/webp', 0.86));
      } catch {
        resolve(dataUrl);
      }
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

export interface EpubMetadata {
  title: string;
  author: string;
  description?: string;
  cover?: string;
  chapterCount: number;
  language?: string;
}

export async function extractEpubMeta(bytes: Uint8Array, fallbackTitle = '未命名电子书'): Promise<EpubMetadata> {
  const info = await loadPackage(bytes);
  let cover: string | undefined;
  if (info.coverItem) {
    const found = findZipFile(info, info.coverItem.path);
    if (found) {
      try {
        const buf = await found.file.async('uint8array');
        const ext = (info.coverItem.path.split('.').pop() || '').toLowerCase();
        const mime = info.coverItem.mediaType || MIME_BY_EXT[ext] || 'image/jpeg';
        if (buf.length < 8 * 1024 * 1024) {
          cover = await shrinkCoverDataUrl(bytesToDataUrl(buf, mime));
        }
      } catch {
        /* cover is optional */
      }
    }
  }
  const cleanTitle = info.title || fallbackTitle.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || '未命名电子书';
  return {
    title: cleanTitle,
    author: info.author || '佚名',
    description: info.description || undefined,
    cover,
    chapterCount: info.spine.length,
    language: info.language || undefined,
  };
}

function parseTocFromNav(navDoc: Document, navItem: ManifestItem, spine: ManifestItem[]): TocEntry[] {
  const spines = new Map<string, number>();
  spine.forEach((item, index) => {
    spines.set(item.path.toLowerCase(), index);
  });
  const navs = byTag(navDoc, 'nav');
  let tocNav: Element | null = null;
  for (const nav of navs) {
    let type = '';
    for (const a of Array.from(nav.attributes)) {
      if (a.name.toLowerCase().endsWith('type')) type += ` ${a.value}`;
    }
    if (/toc/i.test(type)) {
      tocNav = nav;
      break;
    }
  }
  if (!tocNav) {
    const bodyNav = navs.find((nav) => !/landmarks|page-list/i.test(nav.outerHTML.slice(0, 160)));
    tocNav = bodyNav || navs[0] || null;
  }
  if (!tocNav) return [];
  const entries: TocEntry[] = [];
  const anchors = byTag(tocNav, 'a');
  for (const anchor of anchors) {
    const title = stripMarkup(anchor.textContent || '');
    if (!title) continue;
    const href = anchor.getAttribute('href') || '';
    if (!href || /^https?:/i.test(href)) continue;
    const path = resolvePath(navItem.path, href);
    if (!path) continue;
    const index = spines.get(path.toLowerCase());
    if (index === undefined) continue;
    const depth = (() => {
      let count = 0;
      let node: Element | null = anchor.parentElement;
      while (node && node !== tocNav) {
        if ((node.localName || '').toLowerCase() === 'ol') count += 1;
        node = node.parentElement;
      }
      return Math.max(0, count - 1);
    })();
    entries.push({ title, chapterIndex: index, depth });
  }
  return entries;
}

function parseTocFromNcx(ncxDoc: Document, ncxItem: ManifestItem, spine: ManifestItem[]): TocEntry[] {
  const spines = new Map<string, number>();
  spine.forEach((item, index) => spines.set(item.path.toLowerCase(), index));
  const entries: TocEntry[] = [];
  const walk = (parent: Element, depth: number) => {
    for (const child of Array.from(parent.children)) {
      const name = (child.localName || '').toLowerCase();
      if (name !== 'navpoint') continue;
      const labelEl = firstByTag(child, 'text');
      const contentEl = firstByTag(child, 'content');
      const title = labelEl ? stripXml(labelEl.textContent || '') : '';
      const src = contentEl ? attr(contentEl, 'src') : '';
      if (title && src) {
        const path = resolvePath(ncxItem.path, src);
        const index = path ? spines.get(path.toLowerCase()) : undefined;
        if (index !== undefined) entries.push({ title, chapterIndex: index, depth });
      }
      walk(child, depth + 1);
    }
  };
  const navMap = firstByTag(ncxDoc, 'navmap');
  if (navMap) walk(navMap, 0);
  return entries;
}

function chapterTitleFromDom(doc: Document, fallback: string): string {
  for (const tag of ['h1', 'h2', 'h3', 'h4']) {
    const heading = firstByTag(doc, tag);
    if (heading) {
      const text = stripMarkup(heading.textContent || '');
      if (text && text.length <= 70) return text;
    }
  }
  return fallback;
}

function textOfHtml(html: string): string {
  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]*>/g, '');
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return doc.body.textContent || '';
}

/** Natural pixel dimensions of a comic page (0×0 when the browser can't decode it). */
function measureImage(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || 0, height: image.naturalHeight || 0 });
    image.onerror = () => resolve({ width: 0, height: 0 });
    image.src = url;
  });
}

/**
 * Plain text used by full-book search. It is extracted without rendering or
 * keeping a chapter's HTML in memory; blocked elements are removed so offsets
 * line up with the sanitised chapter that is eventually displayed.
 */
function extractSearchText(raw: string): string {
  if (!raw) return '';
  const doc = parseMarkup(raw);
  const body = firstByTag(doc, 'body') || doc.documentElement;
  if (!body) return '';
  for (const tag of BLOCKED_TAGS) {
    const nodes = byTag(body, tag);
    for (const el of nodes) {
      if (el.parentNode) el.parentNode.removeChild(el);
    }
  }
  return body.textContent || '';
}

/**
 * Open an EPUB for reading. Only package metadata, the TOC and the cover are
 * parsed up front. Chapter markup, images and search text are produced on
 * demand, so a 700+ chapter novel no longer needs hundreds of MB of DOM and
 * layout to open or resize.
 */
export async function loadEpub(bytes: Uint8Array, fileName = 'book.epub'): Promise<{ meta: EpubMetadata; content: ReflowContent }> {
  const info = await loadPackage(bytes);
  let comic = /comic|manga/i.test(info.bookType);
  if (!comic && (info.fixedLayout || /pre-paginated/i.test(info.layout))) {
    // Some comic converters don't write book-type=comic; inspect the first
    // few fixed-layout pages: an image with almost no text means image pages.
    let imageOnly = 0;
    let textPages = 0;
    const sample = Math.min(4, info.spine.length);
    for (let i = 0; i < sample; i += 1) {
      const raw = await readZipText(info, info.spine[i].path);
      if (!raw) continue;
      const bodyRaw = raw
        .replace(/<head[\s\S]*?<\/head>/i, '')
        .replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, '');
      const hasImage = /<(?:img|image)\b/i.test(bodyRaw);
      const text = bodyRaw
        .replace(/<[^>]*>/g, ' ')
        .replace(/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (hasImage && text.length < 60) imageOnly += 1;
      if (text.length > 300) textPages += 1;
    }
    comic = imageOnly >= Math.min(2, sample) && textPages === 0;
  }
  const objectUrls: string[] = [];
  const imageCache = new Map<string, string>();
  const spineIndex = new Map<string, number>();
  info.spine.forEach((item, index) => spineIndex.set(item.path.toLowerCase(), index));

  const loadImage = async (chapterPath: string, src: string): Promise<string | null> => {
    if (!src) return null;
    const trimmed = src.trim();
    if (/^data:image\//i.test(trimmed)) return trimmed;
    // Remote images would make reading depend on the network (and leak page
    // views); only embedded / data images are shown.
    if (/^https?:\/\//i.test(trimmed)) return null;
    const path = resolveZipPath(chapterPath, trimmed);
    const found = findZipFile(info, path);
    if (!found) return null;
    if (imageCache.has(found.name)) return imageCache.get(found.name)!;
    try {
      const buf = await found.file.async('uint8array');
      if (buf.length > 20 * 1024 * 1024) return null;
      const ext = (found.name.split('.').pop() || '').toLowerCase();
      const mime = MIME_BY_EXT[ext] || 'image/jpeg';
      const copy = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      const blob = new Blob([copy], { type: mime });
      const url = URL.createObjectURL(blob);
      objectUrls.push(url);
      imageCache.set(found.name, url);
      return url;
    } catch {
      return null;
    }
  };

  const renderNode = (node: Node, chapterPath: string): string => {
    if (node.nodeType === Node.TEXT_NODE) return escapeHtml(node.nodeValue || '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as Element;
    const tag = (el.localName || el.nodeName || '').toLowerCase().split(':').pop() || '';
    // Many EPUB tools wrap a cover (or illustration) in inline SVG with a
    // single <image xlink:href="…">. SVG itself stays blocked, but lift its
    // image(s) out as ordinary <img> so the cover is visible instead of blank.
    if (tag === 'svg') {
      const images = Array.from(el.querySelectorAll('image'));
      if (images.length === 0) return '';
      const alt = el.getAttribute('aria-label') || el.getAttribute('title') || '';
      return images
        .map((imageEl) => {
          const src =
            imageEl.getAttribute('xlink:href') ||
            imageEl.getAttribute('href') ||
            imageEl.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
            '';
          if (!src) return '';
          const imageAlt = imageEl.getAttribute('aria-label') || alt;
          return `<img data-zjsrc="${escapeHtml(src)}" data-zalt="${escapeHtml(imageAlt)}" alt="${escapeHtml(imageAlt)}" />`;
        })
        .join('');
    }
    if (BLOCKED_TAGS.has(tag)) return '';
    if (tag === 'br') return '<br />';
    if (tag === 'hr') return '<hr />';
    if (tag === 'img') {
      const src = el.getAttribute('src') || el.getAttribute('data-src') || '';
      const alt = el.getAttribute('alt') || '';
      // Image resolution is async, so local images are marked and substituted after serialisation.
      return `<img data-zjsrc="${escapeHtml(src)}" data-zalt="${escapeHtml(alt)}" alt="${escapeHtml(alt)}" />`;
    }
    if (tag === 'image') {
      const src =
        el.getAttribute('xlink:href') ||
        el.getAttribute('href') ||
        el.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
        '';
      return `<img data-zjsrc="${escapeHtml(src)}" alt="" />`;
    }
    if (tag === 'a') {
      const href = (el.getAttribute('href') || '').trim();
      const inner = Array.from(el.childNodes).map((child) => renderNode(child, chapterPath)).join('');
      if (!href) return inner;
      if (/^(?:https?:)?\/\//i.test(href)) {
        return `<a class="book-link external" href="${escapeHtml(href.startsWith('//') ? `https:${href}` : href)}" target="_blank" rel="noopener noreferrer">${inner || escapeHtml(href)}</a>`;
      }
      if (/^(?:mailto:|tel:)/i.test(href)) return inner;
      const targetPath = resolveZipPath(chapterPath, href);
      const index = targetPath ? spineIndex.get(targetPath.toLowerCase()) : undefined;
      if (index !== undefined) {
        return `<a class="book-link" href="#" data-chapter="${index}">${inner || escapeHtml(href)}</a>`;
      }
      return inner;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      return Array.from(el.childNodes).map((child) => renderNode(child, chapterPath)).join('');
    }
    let attributes = '';
    if (tag === 'td' || tag === 'th') {
      const colspan = el.getAttribute('colspan');
      const rowspan = el.getAttribute('rowspan');
      if (colspan && /^\d{1,2}$/.test(colspan)) attributes += ` colspan="${colspan}"`;
      if (rowspan && /^\d{1,2}$/.test(rowspan)) attributes += ` rowspan="${rowspan}"`;
    }
    if (tag === 'ol') {
      const start = el.getAttribute('start');
      if (start && /^\d{1,4}$/.test(start)) attributes += ` start="${start}"`;
    }
    if (tag === 'abbr' || tag === 'time') {
      const title = el.getAttribute('title');
      if (title) attributes += ` title="${escapeHtml(title)}"`;
    }
    const inner = Array.from(el.childNodes).map((child) => renderNode(child, chapterPath)).join('');
    return `<${tag}${attributes}>${inner}</${tag}>`;
  };

  let toc: TocEntry[] = [];
  if (info.navItem) {
    try {
      const navText = await readZipText(info, info.navItem.path);
      if (navText) toc = parseTocFromNav(parseMarkup(navText), info.navItem, info.spine);
    } catch {
      /* fall through to NCX */
    }
  }
  if (toc.length === 0 && info.ncxItem) {
    try {
      const ncxText = await readZipText(info, info.ncxItem.path);
      if (ncxText) toc = parseTocFromNcx(parseMarkup(ncxText), info.ncxItem, info.spine);
    } catch {
      /* fall through */
    }
  }
  const tocTitleByChapter = new Map<number, string>();
  for (const entry of toc) {
    if (!tocTitleByChapter.has(entry.chapterIndex)) tocTitleByChapter.set(entry.chapterIndex, entry.title);
  }

  const chapterMetas: ReflowChapterMeta[] = info.spine.map((item, index) => {
    const cover = /cover/i.test(item.path);
    const fallback = cover ? '封面' : `第 ${index + 1} 章`;
    return {
      id: `epub-ch-${index}`,
      title: tocTitleByChapter.get(index) || fallback,
      href: item.path,
    };
  });

  if (toc.length === 0) {
    toc = chapterMetas.map((chapter, index) => ({ title: chapter.title, chapterIndex: index }));
  }
  toc = toc
    .filter((entry) => entry.chapterIndex >= 0 && entry.chapterIndex < chapterMetas.length)
    .map((entry) => ({ ...entry, depth: Math.min(3, Math.max(0, entry.depth || 0)) }));

  // Small LRU of parsed chapters (current + prefetched neighbours). Search
  // uses a separate text cache and never keeps chapter HTML around.
  const CHAPTER_CACHE_LIMIT = 8;
  const chapterCache = new Map<number, Chapter>();
  const textCache = new Map<number, string>();
  let disposed = false;

  const loadChapter = async (index: number): Promise<Chapter> => {
    if (disposed) throw new Error('这本书已经关闭');
    const cached = chapterCache.get(index);
    if (cached) {
      chapterCache.delete(index);
      chapterCache.set(index, cached);
      return cached;
    }
    const item = info.spine[index];
    if (!item) throw new Error('章节不存在');
    const rawText = await readZipText(info, item.path);
    let chapterHtml = '';
    let domTitle = '';
    let firstImage: ChapterImage | undefined;
    if (rawText) {
      const doc = parseMarkup(rawText);
      const body = firstByTag(doc, 'body') || doc.documentElement;
      if (body) {
        domTitle = chapterTitleFromDom(doc, '');
        const raw = Array.from(body.childNodes).map((node) => renderNode(node, item.path)).join('');
        // Resolve embedded images sequentially, turning local archive entries into blob URLs.
        const imgRegex = /<img data-zjsrc="([^"]*)"(?: data-zalt="([^"]*)")? alt="([^"]*)" \/>/g;
        const tokens: Array<{ index: number; token: string; src: string; alt: string }> = [];
        let match: RegExpExecArray | null;
        while ((match = imgRegex.exec(raw))) {
          tokens.push({ index: match.index, token: match[0], src: match[1], alt: match[2] || match[3] || '' });
        }
        let output = '';
        let cursor = 0;
        for (const entry of tokens) {
          output += raw.slice(cursor, entry.index);
          const url = await loadImage(item.path, entry.src);
          if (url) {
            output += `<img class="epub-image" src="${escapeHtml(url)}" alt="${entry.alt}" loading="lazy" />`;
            if (comic && !firstImage) {
              const dimensions = await measureImage(url);
              firstImage = { src: url, width: dimensions.width, height: dimensions.height, alt: entry.alt };
            }
          }
          cursor = entry.index + entry.token.length;
        }
        output += raw.slice(cursor);
        chapterHtml = output;
      }
    }
    if (disposed) throw new Error('这本书已经关闭');
    const html = chapterHtml.trim() || '<p class="empty-chapter">这一章没有可显示的内容。</p>';
    const title = tocTitleByChapter.get(index) || domTitle || chapterMetas[index].title;
    if (!tocTitleByChapter.has(index) && domTitle && chapterMetas[index]) {
      chapterMetas[index].title = domTitle;
    }
    const chapter: Chapter = {
      id: chapterMetas[index].id,
      title,
      html,
      text: comic ? '' : textOfHtml(html),
      href: item.path,
      image: firstImage,
      cover: info.coverPagePaths.has(item.path.toLowerCase()),
    };
    chapterCache.set(index, chapter);
    if (chapterCache.size > CHAPTER_CACHE_LIMIT) {
      const oldest = chapterCache.keys().next().value as number | undefined;
      if (oldest !== undefined) chapterCache.delete(oldest);
    }
    return chapter;
  };

  const loadChapterText = async (index: number): Promise<string> => {
    if (disposed) return '';
    if (comic) return '';
    const cachedText = textCache.get(index);
    if (cachedText !== undefined) return cachedText;
    const cachedChapter = chapterCache.get(index);
    if (cachedChapter) {
      textCache.set(index, cachedChapter.text);
      return cachedChapter.text;
    }
    const item = info.spine[index];
    if (!item) return '';
    const rawText = await readZipText(info, item.path);
    const text = extractSearchText(rawText);
    if (!disposed) textCache.set(index, text);
    return text;
  };

  const prefetchChapter = (index: number) => {
    if (disposed || index < 0 || index >= info.spine.length || chapterCache.has(index)) return;
    void loadChapter(index).catch(() => {});
  };

  const dispose = () => {
    disposed = true;
    chapterCache.clear();
    textCache.clear();
    imageCache.clear();
    for (const url of objectUrls) URL.revokeObjectURL(url);
    objectUrls.length = 0;
  };

  let cover: string | undefined;
  if (info.coverItem) {
    const found = findZipFile(info, info.coverItem.path);
    if (found) {
      try {
        const buf = await found.file.async('uint8array');
        const ext = (info.coverItem.path.split('.').pop() || '').toLowerCase();
        const mime = info.coverItem.mediaType || MIME_BY_EXT[ext] || 'image/jpeg';
        if (buf.length < 8 * 1024 * 1024) cover = await shrinkCoverDataUrl(bytesToDataUrl(buf, mime));
      } catch {
        /* ignore */
      }
    }
  }

  const meta: EpubMetadata = {
    title: info.title || fileName.replace(/\.epub$/i, '') || '未命名电子书',
    author: info.author || '佚名',
    description: info.description || undefined,
    cover,
    chapterCount: chapterMetas.length,
    language: info.language || undefined,
  };
  const content: ReflowContent = {
    kind: 'reflow',
    chapters: chapterMetas,
    toc,
    loadChapter,
    loadChapterText,
    prefetchChapter,
    dispose,
    comic: comic || undefined,
    comicDirection: info.pageProgression,
  };
  return { meta, content };
}
