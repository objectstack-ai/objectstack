// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The one reading of a comment's text (`sys_comment.body`): the marks the
 * comment box's toolbar writes (`**bold**`, `*italic*`, `` `code` ``, a block
 * between two lines of three backticks, `- ` list lines). Every other
 * character is text, as it was typed: a tag, a link, an image, a quote mark, a
 * heading mark. A mark that opens and never closes stays text too.
 *
 * Two consumers ask the same question: the Console draws a comment from it
 * (`CommentText` in `@object-ui/plugin-detail`), and plugin-audit's mention and
 * reply notices carry its words ({@link commentPlainText}). One reading in one
 * home keeps the notice's words and the comment's equal. A `markdown` FIELD is
 * read by `./field-plain-text`, whose grammar is wider; ⛔ not for a comment.
 *
 * It answers pieces of text and never builds HTML. Pure, no imports: served on
 * `./browser-safe` too.
 */

/** A piece of a comment's running text. */
export type CommentInlineNode =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; children: CommentInlineNode[] }
  | { kind: 'italic'; children: CommentInlineNode[] };

/** A block of a comment, top to bottom. */
export type CommentBlock =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'list'; items: string[] };

const FENCE = '```';
const LIST_LINE = /^- (.+)$/;

const isSpace = (ch: string | undefined): boolean => ch === undefined || /\s/.test(ch);

function pushText(blocks: CommentBlock[], text: string): void {
  let lines: string[] = [];
  let items: string[] = [];
  const endText = () => {
    if (lines.length > 0) blocks.push({ kind: 'text', text: lines.join('\n') });
    lines = [];
  };
  const endList = () => {
    if (items.length > 0) blocks.push({ kind: 'list', items });
    items = [];
  };
  for (const line of text.split('\n')) {
    const item = LIST_LINE.exec(line);
    if (item) {
      endText();
      items.push(item[1]);
    } else {
      endList();
      lines.push(line);
    }
  }
  endText();
  endList();
}

/** The comment cut into its fenced blocks, its lists, and the text between them. */
export function readCommentBlocks(source: string): CommentBlock[] {
  const text = source.replace(/\r\n?/g, '\n');
  const blocks: CommentBlock[] = [];
  let at = 0;
  for (;;) {
    const open = text.indexOf(FENCE, at);
    const close = open < 0 ? -1 : text.indexOf(FENCE, open + FENCE.length);
    if (close < 0) break;
    // A block starts and ends its own line, so the line breaks that touch it
    // are the fence's, not blank lines to draw.
    if (open > at) pushText(blocks, text.slice(at, open).replace(/\n$/, ''));
    blocks.push({ kind: 'code', text: text.slice(open + FENCE.length, close).replace(/^\n|\n$/g, '') });
    at = close + FENCE.length;
    if (text[at] === '\n') at += 1;
  }
  if (at < text.length) pushText(blocks, text.slice(at));
  return blocks;
}

/**
 * Where a mark of `size` stars opened before `from` closes on its line, or -1,
 * and `end`, how far the text was read to answer that.
 * Stars inside a code span are the code's. A single star closes only right
 * after a character (`2 * 3 * 4` is no mark), and never as half of a `**`.
 */
function closingStars(text: string, from: number, size: 1 | 2, lastTick: number): { close: number; end: number } {
  let i = from;
  for (; i < text.length && text[i] !== '\n'; i++) {
    if (text[i] === '`' && i < lastTick) {
      i = text.indexOf('`', i + 1);
      continue;
    }
    if (text[i] !== '*') continue;
    let end = i;
    while (text[end] === '*') end += 1;
    const run = end - i;
    if (size === 2 ? run >= 2 : run !== 2 && !isSpace(text[i - 1])) {
      // `***both***`: the outer mark takes the run's last stars.
      const close = end - size;
      if (text.slice(from, close).trim() !== '') return { close, end };
    }
    i = end - 1;
  }
  return { close: -1, end: i };
}

/**
 * How many bold and italic marks may sit inside one another. Within the
 * innermost one a star is text, so a line reads in time linear in its length
 * and what is drawn from it is never deeper than this.
 */
const MAX_MARK_DEPTH = 10;

/** Running text cut into plain, code, bold and italic pieces. */
export function readCommentInline(text: string): CommentInlineNode[] {
  return readInline(text, 0);
}

/** {@link readCommentInline} of a text that sits inside `depth` marks. */
function readInline(text: string, depth: number): CommentInlineNode[] {
  const nodes: CommentInlineNode[] = [];
  const lastTick = text.lastIndexOf('`');
  let plain = 0;
  // The line end up to which a mark of 1 or 2 stars is known not to close.
  const openUntil = { 1: -1, 2: -1 };
  // How far a failed search for each mark's close has read, by whether the
  // backticks before its start are even or odd in number. Two searches that
  // start alike skip the same code spans, so one that starts within what
  // another has read ends where that one did.
  const readTo = { 1: [-1, -1], 2: [-1, -1] };
  let ticksBefore: 0 | 1 = 0;
  const take = (upTo: number, node: CommentInlineNode, next: number) => {
    if (upTo > plain) nodes.push({ kind: 'text', text: text.slice(plain, upTo) });
    nodes.push(node);
    plain = next;
  };
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`' && i < lastTick) {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        take(i, { kind: 'code', text: text.slice(i + 1, close) }, close + 1);
        i = close + 1;
        continue;
      }
      ticksBefore = ticksBefore === 0 ? 1 : 0;
      i += 1;
      continue;
    }
    if (text[i] !== '*' || depth >= MAX_MARK_DEPTH) {
      i += 1;
      continue;
    }
    let run = 1;
    while (text[i + run] === '*') run += 1;
    const size = run >= 2 ? 2 : 1;
    const from = i + size;
    if (i > openUntil[size] && (size === 2 || !isSpace(text[from]))) {
      const { close, end } = from <= readTo[size][ticksBefore] ? { close: -1, end: -1 } : closingStars(text, from, size, lastTick);
      if (close >= 0) {
        take(i, { kind: size === 2 ? 'bold' : 'italic', children: readInline(text.slice(from, close), depth + 1) }, close + size);
        i = close + size;
        continue;
      }
      readTo[size][ticksBefore] = Math.max(readTo[size][ticksBefore], end);
      const lineEnd = text.indexOf('\n', from);
      openUntil[size] = lineEnd < 0 ? text.length : lineEnd;
    }
    i += run;
  }
  if (plain < text.length) nodes.push({ kind: 'text', text: text.slice(plain) });
  return nodes;
}

function inlineWords(nodes: readonly CommentInlineNode[]): string {
  return nodes
    .map((node) => (node.kind === 'bold' || node.kind === 'italic' ? inlineWords(node.children) : node.text))
    .join('');
}

/** A comment's words without its marks, on the lines the comment shows: a list item is a `•` line. */
export function commentPlainText(source: string): string {
  return readCommentBlocks(source)
    .map((block) => {
      if (block.kind === 'code') return block.text;
      if (block.kind === 'list') return block.items.map((item) => `• ${inlineWords(readCommentInline(item))}`).join('\n');
      return inlineWords(readCommentInline(block.text));
    })
    .join('\n');
}

/** A comment's words on one line, without its marks: a one-line row and its title. */
export function commentLine(source: string): string {
  return commentPlainText(source).replace(/\s+/g, ' ').trim();
}
