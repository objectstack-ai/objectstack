/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The plain-text face of a rich-content field value (objectstack#40112): what a
 * change line draws for one side of a `markdown`, `html` or `richtext` change,
 * on the record page's activity stream and on the workbench home feed alike.
 *
 * A change line is one line of text drawn as a React text child, so a value
 * whose field stores markup reads here as the words a reader sees on the record
 * page, never as the markup: tags and markdown syntax are taken out, the line
 * breaks the read face draws (a paragraph, a list item, a heading, a `<br>`)
 * are kept as `\n`, and a list item keeps a bullet or its number.
 *
 * This is TEXT EXTRACTION, never rendering. Nothing here builds DOM or calls a
 * parser that runs scripts or loads resources, and the result is drawn as text,
 * so a stored `<script>` or an `onerror` attribute is dropped with its tag and
 * can never execute. A fragment this reading cannot tokenize stays text: the
 * failure direction is a stray character on screen, never markup interpreted.
 *
 * Any other field type keeps its text as served.
 */
export function fieldValuePlainText(text: string, fieldType: unknown): string {
  const reading = typeof fieldType === 'string' ? PLAIN_TEXT_READING_OF_TYPE[fieldType] : undefined;
  if (reading === 'markdown') return markdownToPlainText(text);
  if (reading === 'html') return htmlToPlainText(text);
  return text;
}

/**
 * Which reading each rich-content field type takes: the pipeline the field read
 * face draws it through (`RICH_TEXT_CELL_RENDERERS` in `@object-ui/fields`),
 * where `richtext` reads through the HTML renderer. Spelled here because this
 * module is in `@object-ui/plugin-detail/core`, whose closure may not reach the
 * fields barrel (it registers renderers); `fieldValuePlainText.test.ts` holds
 * this table equal to that one, type for type.
 */
export const PLAIN_TEXT_READING_OF_TYPE: Readonly<Record<string, 'markdown' | 'html' | undefined>> = {
  markdown: 'markdown',
  html: 'html',
  richtext: 'html',
};

/** Elements dropped together with their content: none of it is text a reader sees. */
const DROPPED_WITH_CONTENT: ReadonlySet<string> = new Set([
  'script',
  'style',
  'template',
  'noscript',
  'iframe',
  'object',
  'svg',
  'math',
  'head',
  'title',
]);

/** Elements that start and end a line of their own. */
const BLOCK_ELEMENTS: ReadonlySet<string> = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table',
  'tbody', 'tfoot', 'thead', 'tr', 'ul',
]);

/** One tag, a comment, a doctype or a processing instruction; attribute values may hold `>`. */
const HTML_TOKEN =
  /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<![^>]*>|<\?[^>]*>/g;

/** A tag the value ends inside: the writer cuts a long side mid-text, so its last tag may be open. */
const TRAILING_OPEN_TAG = /<\/?[a-zA-Z][^>]*$/;

const ELLIPSIS = '…';

/** The plain text of an HTML value: tags out, block boundaries as line breaks, entities decoded. */
export function htmlToPlainText(html: string): string {
  let out = '';
  let atLineStart = true;
  let preDepth = 0;
  const lists: Array<{ ordered: boolean; next: number }> = [];

  // The length of `out` before a list item's marker, while nothing follows the
  // marker yet: a block opening inside the item (`<li><p>`) continues its line.
  let bareMarkerAt = -1;
  const breakLine = () => {
    if (bareMarkerAt >= 0) return;
    out = out.replace(/[^\S\n]+$/, '');
    if (out !== '' && !out.endsWith('\n')) out += '\n';
    atLineStart = true;
  };
  const appendText = (raw: string) => {
    let text = preDepth > 0 ? raw : raw.replace(/[\t\n\f\r ]+/g, ' ');
    if (atLineStart && preDepth === 0) text = text.replace(/^ +/, '');
    if (text === '') return;
    bareMarkerAt = -1;
    out += decodeEntities(text);
    atLineStart = text.endsWith('\n');
  };

  let cursor = 0;
  HTML_TOKEN.lastIndex = 0;
  for (let match = HTML_TOKEN.exec(html); match; match = HTML_TOKEN.exec(html)) {
    appendText(html.slice(cursor, match.index));
    cursor = HTML_TOKEN.lastIndex;
    const closing = match[1] === '/';
    const name = match[2]?.toLowerCase();
    if (!name) continue; // a comment, doctype or processing instruction
    const attributes = match[3] ?? '';
    if (DROPPED_WITH_CONTENT.has(name)) {
      if (closing || /\/\s*$/.test(attributes)) continue;
      const end = new RegExp(`</${name}\\s*>`, 'ig');
      end.lastIndex = cursor;
      const found = end.exec(html);
      cursor = found ? end.lastIndex : html.length;
      HTML_TOKEN.lastIndex = cursor;
      continue;
    }
    if (name === 'br') {
      out = out.replace(/[^\S\n]+$/, '');
      out += '\n';
      atLineStart = true;
      continue;
    }
    if (name === 'img' && !closing) {
      const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attributes);
      const words = alt ? (alt[1] ?? alt[2] ?? alt[3] ?? '') : '';
      if (words.trim()) appendText(words);
      continue;
    }
    if (name === 'td' || name === 'th') {
      if (!closing && !atLineStart) appendText(' ');
      continue;
    }
    if (!BLOCK_ELEMENTS.has(name)) continue;
    if (name === 'li' && bareMarkerAt >= 0) {
      // An item with no text of its own (empty, or opening on a nested list)
      // draws no bullet.
      out = out.slice(0, bareMarkerAt);
      bareMarkerAt = -1;
    }
    breakLine();
    if (name === 'pre') preDepth = Math.max(0, preDepth + (closing ? -1 : 1));
    if (name === 'ul' || name === 'ol') {
      if (closing) lists.pop();
      else {
        const start = name === 'ol' ? /\bstart\s*=\s*["']?(\d+)/i.exec(attributes) : null;
        lists.push({ ordered: name === 'ol', next: start ? Number(start[1]) : 1 });
      }
    }
    if (name === 'li' && !closing) {
      const list = lists[lists.length - 1];
      const indent = '  '.repeat(Math.max(0, lists.length - 1));
      bareMarkerAt = out.length;
      out += list?.ordered ? `${indent}${list.next++}. ` : `${indent}• `;
      atLineStart = true;
    }
  }
  let tail = html.slice(cursor);
  const cutInsideTag = TRAILING_OPEN_TAG.test(tail);
  if (cutInsideTag) tail = tail.replace(TRAILING_OPEN_TAG, '');
  appendText(tail);
  const text = tidyLines(out);
  return cutInsideTag && html.endsWith(ELLIPSIS) && !text.endsWith(ELLIPSIS) ? `${text}${ELLIPSIS}` : text;
}

/** A fenced code block's opening or closing fence. */
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** The plain text of a markdown value: one line per block, inline syntax out, entities decoded. */
export function markdownToPlainText(markdown: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const fenceMatch = FENCE.exec(line);
    if (fence !== null) {
      if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
      else lines.push(line);
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1];
      continue;
    }
    const block = markdownBlockLine(line);
    if (block !== null) lines.push(block);
  }
  return tidyLines(lines.join('\n'));
}

/** One markdown line with its block syntax read, or `null` when the line draws nothing. */
function markdownBlockLine(line: string): string | null {
  // A thematic break, a setext underline, a link reference definition, a table rule.
  if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line) || /^\s{0,3}=+\s*$/.test(line)) return null;
  if (/^\s{0,3}\[[^\]]+\]:\s*\S/.test(line)) return null;
  if (/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line) && line.includes('-')) return null;
  let rest = line.replace(/^\s{0,3}(?:>\s?)+/, '');
  const heading = /^\s{0,3}#{1,6}(?:\s+|$)/.exec(rest);
  if (heading) rest = rest.slice(heading[0].length).replace(/\s+#+\s*$/, '');
  let marker = '';
  const bullet = /^(\s*)[-*+]\s+(?:\[[ xX]\]\s+)?/.exec(rest);
  const ordered = bullet ? null : /^(\s*)(\d{1,9})[.)]\s+/.exec(rest);
  if (bullet) {
    marker = `${bullet[1]}• `;
    rest = rest.slice(bullet[0].length);
  } else if (ordered) {
    marker = `${ordered[1]}${ordered[2]}. `;
    rest = rest.slice(ordered[0].length);
  } else {
    rest = rest.replace(/^\s+/, '');
  }
  if (/^\s*\|.*\|\s*$/.test(rest)) {
    rest = rest
      .trim()
      .replace(/^\||\|$/g, '')
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim())
      .join(' · ');
  }
  rest = rest.replace(/(?: {2,}|\\)$/, '');
  return `${marker}${markdownInline(rest)}`;
}

/** Characters a backslash escapes in markdown, parked in the private use area while emphasis is read. */
const ESCAPABLE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
const PARKED = /[-]/g;
const WORD_CHAR = '[\\p{L}\\p{N}_]';

/** One line's inline markdown read: code, images, links, emphasis and tags taken out. */
function markdownInline(line: string): string {
  // Code spans keep their content verbatim; only the text between them is read.
  return line
    .split(/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/)
    .map((part, index) => {
      const slot = index % 3;
      if (slot === 1) return '';
      if (slot === 2) return part.trim() === '' ? part : part.replace(/^ (.*) $/, '$1');
      return markdownProse(part);
    })
    .join('');
}

function markdownProse(text: string): string {
  let s = text.replace(ESCAPABLE, (_m, ch: string) => String.fromCharCode(0xe000 + ch.charCodeAt(0)));
  s = s
    .replace(/!\[([^\]]*)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/\[([^\]]+)\]\((?:[^()]|\([^)]*\))*\)/g, '$1')
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/<((?:https?|mailto|ftp):[^>\s]+)>/gi, '$1')
    .replace(/<([^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)>/g, '$1')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:[^>"']|"[^"]*"|'[^']*')*>/g, '')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
    .replace(/\*\*(?=\S)([\s\S]*?\S)\*\*/g, '$1')
    .replace(new RegExp(`(^|[^\\p{L}\\p{N}_])__(?=\\S)([\\s\\S]*?\\S)__(?!${WORD_CHAR})`, 'gu'), '$1$2')
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '$1')
    .replace(/\*(?=[^\s*])([^*])\*/g, '$1')
    .replace(new RegExp(`(^|[^\\p{L}\\p{N}_])_(?=[^\\s_])([^_]*?[^\\s_]|[^\\s_])_(?!${WORD_CHAR})`, 'gu'), '$1$2');
  s = decodeEntities(s);
  return s.replace(PARKED, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xe000));
}

/** Each line's trailing space dropped and the empty lines dropped; a line's indent is kept. */
function tidyLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim() !== '')
    .join('\n');
}

/** The named character references a stored value is written with; any other name stays as written. */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  times: '×',
  divide: '÷',
  deg: '°',
};

/** `text` with its character references decoded; the result is text, drawn as text. */
function decodeEntities(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([a-zA-Z][a-zA-Z0-9]{1,31}));/g, (whole, dec, hex, name) => {
    if (name !== undefined) return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name] : whole;
    const code = dec !== undefined ? Number(dec) : parseInt(hex, 16);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�';
    return String.fromCodePoint(code);
  });
}
