// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The plain-text face of a rich-content field value (objectstack#40112): what a
 * change line draws for one side of a `markdown`, `html` or `richtext` change,
 * on the record page's activity stream and on the workbench home feed alike,
 * and (objectstack#40138) the text plugin-audit's writer stores for that side
 * in `sys_activity.summary` and its stored code, so an API reader, a notice or
 * an AI answer reading the summary reads words, never markup.
 *
 * Why it lives in `spec`: two consumers ask the same question, the audit
 * writer at write time and objectui's change line at read time (which re-reads
 * a side by its field type, so a row written before #40138 still draws plain).
 * One reading in one home keeps the stored text and the drawn text equal; same
 * reason and same home as `resolveFieldHistory`. Pure, no imports: safe
 * for every bundle `@objectstack/spec/data` reaches.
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
 * where `richtext` reads through the HTML renderer. Spelled here because spec
 * cannot import a UI package; objectui's `fieldValuePlainText-40112.test.ts`
 * holds this table equal to that one, type for type.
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

const ELLIPSIS = '…';

/*
 * Every reading below takes time linear in the value's length (objectstack#40112
 * review): a change side is drawn as served, and the audit rows and the field
 * history card pass a side uncut, so a reading may meet a long value or one
 * written to be slow. A regular expression that searches from each opener to a
 * closer that is not there scans to the end once per opener; here each such
 * search is a table lookup (`nextIndexTable`) or a chain whose every link is
 * resolved once (`chainEndReader`), and the text is built from parts, never
 * re-read whole per block. `fieldValuePlainText-40112.test.ts` holds each
 * hostile shape to a time bound.
 */

/** For each position of `text`, the index of the first character at or after it that `isWanted`; `-1` when none. */
function nextIndexTable(text: string, isWanted: (ch: string) => boolean): Int32Array {
  const table = new Int32Array(text.length + 1);
  let next = -1;
  table[text.length] = -1;
  for (let i = text.length - 1; i >= 0; i--) {
    if (isWanted(text[i])) next = i;
    table[i] = next;
  }
  return table;
}

function lookUp(table: Int32Array, at: number): number {
  return at >= 0 && at < table.length ? table[at] : -1;
}

/**
 * The end of a run read as `(?:[^TO]|O[^C]*C)*T` from a position: the index of
 * the terminal `T`, or `-1` when the run never ends, where `pairs` maps each
 * opener `O` to its closer `C`. A tag's attributes are the run `>` ends with
 * quoted values inside; a link's destination is the run `)` ends with one
 * parenthesised group inside. Each opener's resolution is kept, so every read
 * of one text together takes time linear in its length.
 */
function chainEndReader(text: string, terminal: string, pairs: Readonly<Record<string, string>>): (from: number) => number {
  const nextSpecial = nextIndexTable(text, (ch) => ch === terminal || Object.prototype.hasOwnProperty.call(pairs, ch));
  const nextCloser: Record<string, Int32Array> = {};
  for (const opener of Object.keys(pairs)) {
    const closer = pairs[opener];
    nextCloser[opener] = nextIndexTable(text, (ch) => ch === closer);
  }
  // 0: not read yet; otherwise the run's end + 2 (so -1, never ends, is 1).
  const resolved = new Int32Array(text.length);
  return (from) => {
    const pending: number[] = [];
    let end: number;
    for (let at = from; ; ) {
      const special = lookUp(nextSpecial, at);
      if (special < 0) {
        end = -1;
        break;
      }
      if (text[special] === terminal) {
        end = special;
        break;
      }
      if (resolved[special] !== 0) {
        end = resolved[special] - 2;
        break;
      }
      pending.push(special);
      const close = lookUp(nextCloser[text[special]], special + 1);
      if (close < 0) {
        end = -1;
        break;
      }
      at = close + 1;
    }
    for (const opener of pending) resolved[opener] = end + 2;
    return end;
  };
}

const QUOTE_PAIRS: Readonly<Record<string, string>> = { '"': '"', "'": "'" };
/** The length of the tag name at `at` (`<NAME` or `</NAME`), or 0 when none starts there. */
function tagNameLengthAt(text: string, at: number): number {
  // A sticky expression carries `lastIndex`, so it is built per call, never held
  // at module scope where every caller would write the same shared state.
  const tagName = /[a-zA-Z][a-zA-Z0-9:-]*/y;
  tagName.lastIndex = at;
  const name = tagName.exec(text);
  return name ? name[0].length : 0;
}

interface HtmlToken {
  start: number;
  end: number;
  closing: boolean;
  /** Absent for a comment, a doctype or a processing instruction. */
  name?: string;
  attributes: string;
}

/**
 * The tokens of an HTML value, in order: one tag, a comment, a doctype or a
 * processing instruction; an attribute value may hold `>`. A `<` that starts
 * none of them is text. Read as
 * `<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<![^>]*>|<\?[^>]*>`
 * reads, in time linear in the value's length.
 */
function htmlTokenReader(html: string): (from: number) => HtmlToken | null {
  const tagEnd = chainEndReader(html, '>', QUOTE_PAIRS);
  let nextGt: Int32Array | undefined;
  return (from) => {
    for (let at = html.indexOf('<', from); at >= 0; at = html.indexOf('<', at + 1)) {
      if (html.startsWith('<!--', at)) {
        const close = html.indexOf('-->', at + 4);
        return { start: at, end: close < 0 ? html.length : close + 3, closing: false, attributes: '' };
      }
      const after = html[at + 1];
      if (after === '!' || after === '?') {
        nextGt ??= nextIndexTable(html, (ch) => ch === '>');
        const gt = lookUp(nextGt, at + 2);
        if (gt >= 0) return { start: at, end: gt + 1, closing: false, attributes: '' };
        continue;
      }
      const closing = after === '/' && tagNameLengthAt(html, at + 2) > 0;
      const nameAt = closing ? at + 2 : at + 1;
      const nameLength = tagNameLengthAt(html, nameAt);
      if (nameLength === 0) continue;
      const gt = tagEnd(nameAt + nameLength);
      if (gt < 0) continue;
      return {
        start: at,
        end: gt + 1,
        closing,
        name: html.slice(nameAt, nameAt + nameLength),
        attributes: html.slice(nameAt + nameLength, gt),
      };
    }
    return null;
  };
}

/** Where the tag a value ends inside starts (`<NAME` with no `>` after it), or -1: the writer cuts a long side mid-text. */
function trailingOpenTagAt(tail: string): number {
  for (let at = tail.indexOf('<', tail.lastIndexOf('>') + 1); at >= 0; at = tail.indexOf('<', at + 1)) {
    if (tagNameLengthAt(tail, tail[at + 1] === '/' ? at + 2 : at + 1) > 0) return at;
  }
  return -1;
}

/** The deepest level a nested list's items are indented to; a deeper item keeps this indent. */
const MAX_LIST_INDENT_LEVELS = 16;

/** Whitespace that is not a line break. */
const INLINE_SPACE = /[^\S\n]/;

/** The plain text of an HTML value: tags out, block boundaries as line breaks, entities decoded. */
export function htmlToPlainText(html: string): string {
  // The text so far, in parts: a block boundary trims the last part's trailing
  // space, never the whole text again.
  const parts: string[] = [];
  let atLineStart = true;
  let preDepth = 0;
  const lists: Array<{ ordered: boolean; next: number }> = [];

  const trimLineEnd = () => {
    while (parts.length > 0) {
      const last = parts[parts.length - 1];
      let keep = last.length;
      while (keep > 0 && INLINE_SPACE.test(last[keep - 1])) keep--;
      if (keep === last.length) return;
      if (keep > 0) {
        parts[parts.length - 1] = last.slice(0, keep);
        return;
      }
      parts.pop();
    }
  };
  // The number of parts before a list item's marker, while nothing follows the
  // marker yet: a block opening inside the item (`<li><p>`) continues its line.
  let bareMarkerAt = -1;
  const breakLine = () => {
    if (bareMarkerAt >= 0) return;
    trimLineEnd();
    if (parts.length > 0 && !parts[parts.length - 1].endsWith('\n')) parts.push('\n');
    atLineStart = true;
  };
  const appendText = (raw: string) => {
    let text = preDepth > 0 ? raw : raw.replace(/[\t\n\f\r ]+/g, ' ');
    if (atLineStart && preDepth === 0) text = text.replace(/^ +/, '');
    if (text === '') return;
    bareMarkerAt = -1;
    parts.push(decodeEntities(text));
    atLineStart = text.endsWith('\n');
  };

  const nextToken = htmlTokenReader(html);
  let cursor = 0;
  for (let token = nextToken(0); token; token = nextToken(cursor)) {
    appendText(html.slice(cursor, token.start));
    cursor = token.end;
    const { closing, attributes } = token;
    const name = token.name?.toLowerCase();
    if (!name) continue; // a comment, doctype or processing instruction
    if (DROPPED_WITH_CONTENT.has(name)) {
      if (closing || /\/\s*$/.test(attributes)) continue;
      const end = new RegExp(`</${name}\\s*>`, 'ig');
      end.lastIndex = cursor;
      const found = end.exec(html);
      cursor = found ? end.lastIndex : html.length;
      continue;
    }
    if (name === 'br') {
      trimLineEnd();
      parts.push('\n');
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
      parts.length = bareMarkerAt;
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
      const indent = '  '.repeat(Math.min(MAX_LIST_INDENT_LEVELS, Math.max(0, lists.length - 1)));
      bareMarkerAt = parts.length;
      parts.push(list?.ordered ? `${indent}${list.next++}. ` : `${indent}• `);
      atLineStart = true;
    }
  }
  let tail = html.slice(cursor);
  const openTagAt = trailingOpenTagAt(tail);
  if (openTagAt >= 0) tail = tail.slice(0, openTagAt);
  appendText(tail);
  const text = tidyLines(parts.join(''));
  return openTagAt >= 0 && html.endsWith(ELLIPSIS) && !text.endsWith(ELLIPSIS) ? `${text}${ELLIPSIS}` : text;
}

/**
 * A fenced code block's opening or closing fence. A line that holds a backtick
 * after its run of backticks is no fence but text that starts with a code span
 * (CommonMark: the info string of a backtick fence holds no backtick).
 */
const FENCE = /^\s{0,3}(`{3,}(?=[^`]*$)|~{3,})/;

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

/** A table rule (`|---|:--:|`), read on a trimmed line. */
const TABLE_RULE = /^\|?\s*:?-{3,}:?(?:\s*\|\s*:?-{3,}:?)*\s*\|?$/;

/** One markdown line with its block syntax read, or `null` when the line draws nothing. */
function markdownBlockLine(line: string): string | null {
  // A thematic break, a setext underline, a link reference definition, a table rule.
  if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line) || /^\s{0,3}=+\s*$/.test(line)) return null;
  if (/^\s{0,3}\[[^\]]+\]:\s*\S/.test(line)) return null;
  if (TABLE_RULE.test(line.trim())) return null;
  let rest = line.replace(/^\s{0,3}(?:>\s?)+/, '');
  const heading = /^\s{0,3}#{1,6}(?:\s+|$)/.exec(rest);
  if (heading) rest = withoutClosingHashes(rest.slice(heading[0].length));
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
  rest = withoutHardBreak(rest);
  return `${marker}${markdownInline(rest)}`;
}

/** A heading's text without its closing hashes, read as `.replace(/\s+#+\s*$/, '')` reads it. */
function withoutClosingHashes(text: string): string {
  const trimmed = text.trimEnd();
  let hashesAt = trimmed.length;
  while (hashesAt > 0 && trimmed[hashesAt - 1] === '#') hashesAt--;
  if (hashesAt === trimmed.length || hashesAt === 0 || !/\s/.test(trimmed[hashesAt - 1])) return text;
  return trimmed.slice(0, hashesAt).trimEnd();
}

/** A line without its hard break (two or more trailing spaces, or a trailing backslash). */
function withoutHardBreak(text: string): string {
  if (text.endsWith('\\')) return text.slice(0, -1);
  if (!text.endsWith('  ')) return text;
  let keep = text.length;
  while (keep > 0 && text[keep - 1] === ' ') keep--;
  return text.slice(0, keep);
}

/** Characters a backslash escapes in markdown, parked in the private use area while emphasis is read. */
const ESCAPABLE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
const PARKED = /[-]/g;
const WORD_CHAR = '[\\p{L}\\p{N}_]';

/** One line's inline markdown read: code, images, links, emphasis and tags taken out. */
function markdownInline(line: string): string {
  // Code spans keep their content verbatim; only the text between them is read.
  const parts: string[] = [];
  let at = 0;
  for (const span of codeSpans(line)) {
    parts.push(markdownProse(line.slice(at, span.start)));
    const code = line.slice(span.start + span.ticks, span.end - span.ticks);
    parts.push(code.trim() === '' ? code : code.replace(/^ (.*) $/, '$1'));
    at = span.end;
  }
  parts.push(markdownProse(line.slice(at)));
  return parts.join('');
}

interface CodeSpan {
  start: number;
  end: number;
  /** The length of its opening run of backticks, and of its closing one. */
  ticks: number;
}

/**
 * The code spans of a line, in order, as
 * ``/(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g`` matches them: a run of backticks
 * closes at the next run of its own length; when there is none, its longest
 * tail that has one opens instead, and the backticks before the tail are text.
 * Each run is resolved once, from the last to the first, in time linear in the
 * line's length.
 */
function codeSpans(line: string): CodeSpan[] {
  const runs = Array.from(line.matchAll(/`+/g), (run) => ({ start: run.index, length: run[0].length }));
  // For each run, the span it opens; `nextOfLength` holds the nearest later run of each length.
  const opened: Array<CodeSpan | undefined> = new Array(runs.length);
  const nextOfLength = new Map<number, number>();
  for (let i = runs.length - 1; i >= 0; i--) {
    const { start, length } = runs[i];
    for (let ticks = length; ticks > 0; ticks--) {
      const closer = nextOfLength.get(ticks);
      if (closer === undefined) continue;
      opened[i] = { start: start + length - ticks, end: closer + ticks, ticks };
      break;
    }
    nextOfLength.set(length, start);
  }
  const spans: CodeSpan[] = [];
  let at = 0;
  runs.forEach((run, i) => {
    const span = opened[i];
    if (!span || run.start < at) return;
    spans.push(span);
    at = span.end;
  });
  return spans;
}

function markdownProse(text: string): string {
  let s = text.replace(ESCAPABLE, (_m, ch: string) => String.fromCharCode(0xe000 + ch.charCodeAt(0)));
  s = replaceEach(s, bracketFinder(s, '![', 'inline'));
  s = replaceEach(s, bracketFinder(s, '![', 'reference'));
  s = replaceEach(s, bracketFinder(s, '[', 'inline'));
  s = replaceEach(s, bracketFinder(s, '[', 'reference'));
  s = replaceEach(s, autolinkFinder(s));
  s = replaceEach(s, emailFinder(s));
  s = replaceEach(s, commentFinder(s));
  s = replaceEach(s, tagFinder(s));
  s = replaceEach(s, delimitedFinder(s, '~~', false));
  s = replaceEach(s, delimitedFinder(s, '**', false));
  s = replaceEach(s, delimitedFinder(s, '__', true));
  // Single emphasis: each search stops at the next delimiter, so these stay linear as written.
  s = s
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '$1')
    .replace(/\*(?=[^\s*])([^*])\*/g, '$1')
    .replace(new RegExp(`(^|[^\\p{L}\\p{N}_])_(?=[^\\s_])([^_]*?[^\\s_]|[^\\s_])_(?!${WORD_CHAR})`, 'gu'), '$1$2');
  s = decodeEntities(s);
  return s.replace(PARKED, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xe000));
}

/** One match of an inline construct: the span it covers and the text it reads as. */
type InlineMatch = { start: number; end: number; text: string } | null;

/** `text` with each match `find` returns, leftmost first and from where the last one ended, read as its words. */
function replaceEach(text: string, find: (from: number) => InlineMatch): string {
  const parts: string[] = [];
  let at = 0;
  for (let match = find(0); match; match = find(at)) {
    parts.push(text.slice(at, match.start), match.text);
    at = match.end;
  }
  if (at === 0) return text;
  parts.push(text.slice(at));
  return parts.join('');
}

const isSpace = (ch: string | undefined) => ch !== undefined && /\s/.test(ch);

/**
 * Images and links: `![alt](dest)` and `![alt][ref]` read as their alt text,
 * `[text](dest)` and `[text][ref]` as their text, where `dest` may hold one
 * parenthesised group (`(?:[^()]|\([^)]*\))*`); an image's alt may be empty,
 * a link's text may not.
 */
function bracketFinder(text: string, opener: '![' | '[', form: 'inline' | 'reference'): (from: number) => InlineMatch {
  const nextBracket = nextIndexTable(text, (ch) => ch === ']');
  const destinationEnd = form === 'inline' ? chainEndReader(text, ')', { '(': ')' }) : undefined;
  return (from) => {
    for (let at = text.indexOf(opener, from); at >= 0; at = text.indexOf(opener, at + 1)) {
      const wordsAt = at + opener.length;
      const close = lookUp(nextBracket, wordsAt);
      if (close < 0) return null;
      if (opener === '[' && close === wordsAt) continue;
      let end: number;
      if (destinationEnd) {
        if (text[close + 1] !== '(') continue;
        end = destinationEnd(close + 2);
      } else {
        if (text[close + 1] !== '[') continue;
        end = lookUp(nextBracket, close + 2);
      }
      if (end < 0) continue;
      return { start: at, end: end + 1, text: text.slice(wordsAt, close) };
    }
    return null;
  };
}

/** `<scheme:…>` reads as its address. */
function autolinkFinder(text: string): (from: number) => InlineMatch {
  // Sticky, so one per finder (one text), never shared at module scope.
  const autolinkScheme = /(?:https?|mailto|ftp):/iy;
  const nextStop = nextIndexTable(text, (ch) => ch === '>' || /\s/.test(ch));
  return (from) => {
    for (let at = text.indexOf('<', from); at >= 0; at = text.indexOf('<', at + 1)) {
      autolinkScheme.lastIndex = at + 1;
      const scheme = autolinkScheme.exec(text);
      if (!scheme) continue;
      const runAt = at + 1 + scheme[0].length;
      const stop = lookUp(nextStop, runAt);
      if (stop <= runAt || text[stop] !== '>') continue;
      return { start: at, end: stop + 1, text: text.slice(at + 1, stop) };
    }
    return null;
  };
}

/** `<local@domain.tld>` reads as its address. */
function emailFinder(text: string): (from: number) => InlineMatch {
  const nextStop = nextIndexTable(text, (ch) => ch === '@' || ch === '<' || ch === '>' || /\s/.test(ch));
  const nextDot = nextIndexTable(text, (ch) => ch === '.');
  return (from) => {
    for (let at = text.indexOf('<', from); at >= 0; at = text.indexOf('<', at + 1)) {
      const sign = lookUp(nextStop, at + 1);
      if (sign <= at + 1 || text[sign] !== '@') continue;
      const close = lookUp(nextStop, sign + 1);
      if (close < 0 || text[close] !== '>') continue;
      const dot = lookUp(nextDot, sign + 2);
      if (dot < 0 || dot >= close - 1) continue;
      return { start: at, end: close + 1, text: text.slice(at + 1, close) };
    }
    return null;
  };
}

/** An HTML comment draws nothing. */
function commentFinder(text: string): (from: number) => InlineMatch {
  return (from) => {
    const at = text.indexOf('<!--', from);
    if (at < 0) return null;
    const close = text.indexOf('-->', at + 4);
    return close < 0 ? null : { start: at, end: close + 3, text: '' };
  };
}

/** An inline HTML tag draws nothing; the markdown read face does not draw raw HTML. */
function tagFinder(text: string): (from: number) => InlineMatch {
  const tagEnd = chainEndReader(text, '>', QUOTE_PAIRS);
  return (from) => {
    for (let at = text.indexOf('<', from); at >= 0; at = text.indexOf('<', at + 1)) {
      const nameAt = text[at + 1] === '/' && tagNameLengthAt(text, at + 2) > 0 ? at + 2 : at + 1;
      const nameLength = tagNameLengthAt(text, nameAt);
      if (nameLength === 0) continue;
      const gt = tagEnd(nameAt + nameLength);
      if (gt < 0) continue;
      return { start: at, end: gt + 1, text: '' };
    }
    return null;
  };
}

const WORD_CHAR_TEST = new RegExp(`^${WORD_CHAR}$`, 'u');

/** Whether the code point that ends just before `at` (or starts at `at`) is a word character. */
function isWordCharBefore(text: string, at: number): boolean {
  const low = text.charCodeAt(at - 1);
  const pair = low >= 0xdc00 && low <= 0xdfff && at >= 2;
  return WORD_CHAR_TEST.test(text.slice(pair ? at - 2 : at - 1, at));
}
function isWordCharAt(text: string, at: number): boolean {
  const code = text.codePointAt(at);
  return code !== undefined && WORD_CHAR_TEST.test(String.fromCodePoint(code));
}

/**
 * `~~words~~`, `**words**` and `__words__` read as their words: the opener is
 * followed by a non-space, the closer is the first one after it preceded by a
 * non-space, as `D(?=\S)([\s\S]*?\S)D` reads. `__` also takes no word
 * character just outside either end. A closer that qualifies does not depend on
 * its opener, so when none follows an opener, none follows a later one either.
 */
function delimitedFinder(text: string, delimiter: '~~' | '**' | '__', wordBounded: boolean): (from: number) => InlineMatch {
  const closerFrom = (from: number): number => {
    for (let at = text.indexOf(delimiter, from); at >= 0; at = text.indexOf(delimiter, at + 1)) {
      if (isSpace(text[at - 1])) continue;
      if (wordBounded && isWordCharAt(text, at + 2)) continue;
      return at;
    }
    return -1;
  };
  return (from) => {
    for (let at = text.indexOf(delimiter, from); at >= 0; at = text.indexOf(delimiter, at + 1)) {
      if (at + 2 >= text.length || isSpace(text[at + 2])) continue;
      if (wordBounded && at > 0) {
        const low = text.charCodeAt(at - 1);
        const before = low >= 0xdc00 && low <= 0xdfff && at >= 2 ? at - 2 : at - 1;
        if (before < from || isWordCharBefore(text, at)) continue;
      }
      const close = closerFrom(at + 3);
      if (close < 0) return null;
      return { start: at, end: close + 2, text: text.slice(at + 2, close) };
    }
    return null;
  };
}

/** Each line's trailing space dropped and the empty lines dropped; a line's indent is kept. */
function tidyLines(text: string): string {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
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
