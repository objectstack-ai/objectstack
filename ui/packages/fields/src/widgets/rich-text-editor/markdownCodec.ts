/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Markdown in and out of the `markdown` field's visual editor
 * (objectstack#40474): a markdown-it parser and a CommonMark serializer
 * (`prosemirror-markdown`) mapped onto `MARKDOWN_EDITOR_EXTENSIONS`.
 *
 * LAZY, like the rest of this directory: only `MarkdownEditor.tsx` imports
 * it, and that module is reached through `RichTextField`'s `import()`.
 *
 * {@link readMarkdownValue} decides where a stored value opens. It opens in
 * the visual editor only when (1) nothing in it is outside the visual subset
 * ({@link outOfSubset}: images, task lists, raw HTML, footnotes, frontmatter,
 * math and the rest), and (2) the editor's own parse-and-write reads the
 * same: `serialize(parse(src))` renders the same HTML as `src`. Anything
 * else opens in source mode, so opening never drops content.
 *
 * The serializer writes one canonical style (card item 5): ATX headings
 * only, `-` bullets, fenced code, no hard wraps. Past the library's defaults
 * it escapes what would start a block at a line start (a Setext underline
 * after a hard break included), a closing `#` run in a heading, a `<` and an
 * entity-shaped `&`, keeps adjacent lists apart, carries column alignment and
 * list looseness, and keeps a CJK emphasis delimiter flanking
 * ({@link flankingSafeText}).
 */

import MarkdownIt, { type StateCore, type Token } from 'markdown-it';
import { MarkdownParser, MarkdownSerializer, defaultMarkdownSerializer, type MarkdownSerializerState } from 'prosemirror-markdown';
import { getSchema, type JSONContent } from '@tiptap/react';
import { MARKDOWN_EDITOR_EXTENSIONS } from './markdownExtensions.js';

/** A ProseMirror node, as the serializer takes it. */
export type MarkdownDocument = Parameters<MarkdownSerializer['serialize']>[0];
type NodeSerializer = MarkdownSerializer['nodes'][string];

const schema = getSchema(MARKDOWN_EDITOR_EXTENSIONS);

// ── Parsing ─────────────────────────────────────────────────────────

/** markdown-it gives a table cell inline content; TipTap's cell holds paragraphs. Wrap each cell's inline token in one. */
function cellParagraphs(state: StateCore): void {
  const out: Token[] = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const token = state.tokens[i];
    out.push(token);
    if ((token.type === 'th_open' || token.type === 'td_open') && state.tokens[i + 1]?.type === 'inline') {
      out.push(new state.Token('paragraph_open', 'p', 1), state.tokens[i + 1], new state.Token('paragraph_close', 'p', -1));
      i++;
    }
  }
  state.tokens = out;
}

/** A soft line break is a space to a reader; holding it as one is what writes the paragraph back unwrapped. */
function softBreaksAsSpaces(state: StateCore): void {
  for (const token of state.tokens) {
    for (const child of token.children ?? []) {
      if (child.type === 'softbreak') {
        child.type = 'text';
        child.content = ' ';
      }
    }
  }
}

function markdownIt(html: boolean): MarkdownIt {
  return new MarkdownIt('commonmark', { html }).enable(['table', 'strikethrough']);
}

// `html: false` keeps raw HTML as text; the pre-check, which lexes with
// `html: true`, refuses it first.
const tokenizer = markdownIt(false);
tokenizer.core.ruler.push('cell_paragraphs', cellParagraphs);
tokenizer.core.ruler.push('soft_breaks_as_spaces', softBreaksAsSpaces);
const lexer = markdownIt(true);

/** markdown-it's own looseness reading: a tight list hides its paragraphs. */
function listIsTight(tokens: Token[], index: number): boolean {
  for (let i = index + 1; i < tokens.length; i++) if (tokens[i].type !== 'list_item_open') return tokens[i].hidden;
  return false;
}

function cellAlign(token: Token): { align: string | null } {
  const match = /text-align:\s*(left|right|center)/.exec(token.attrGet('style') ?? '');
  return { align: match ? match[1] : null };
}

const parser = new MarkdownParser(schema, tokenizer, {
  blockquote: { block: 'blockquote' },
  paragraph: { block: 'paragraph' },
  list_item: { block: 'listItem' },
  bullet_list: { block: 'bulletList', getAttrs: (_token, tokens, i) => ({ tight: listIsTight(tokens, i) }) },
  ordered_list: {
    block: 'orderedList',
    getAttrs: (token, tokens, i) => ({ start: Number(token.attrGet('start') ?? 1), tight: listIsTight(tokens, i) }),
  },
  heading: { block: 'heading', getAttrs: (token) => ({ level: Number(token.tag.slice(1)) }) },
  code_block: { block: 'codeBlock', noCloseToken: true },
  fence: { block: 'codeBlock', getAttrs: (token) => ({ language: token.info.trim() || null }), noCloseToken: true },
  hr: { node: 'horizontalRule' },
  hardbreak: { node: 'hardBreak' },
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'tableRow' },
  th: { block: 'tableHeader', getAttrs: cellAlign },
  td: { block: 'tableCell', getAttrs: cellAlign },
  // Only reached when a person forces a value the pre-check refused into
  // the visual editor, after confirming that its formatting is rewritten.
  image: { ignore: true, noCloseToken: true },
  em: { mark: 'italic' },
  strong: { mark: 'bold' },
  s: { mark: 'strike' },
  link: { mark: 'link', getAttrs: (token) => ({ href: token.attrGet('href'), title: token.attrGet('title') || null }) },
  code_inline: { mark: 'code', noCloseToken: true },
});

/** `markdown` as a document in the visual editor's schema. Throws on content the mapping does not know. */
export function parseMarkdown(markdown: string): MarkdownDocument {
  return parser.parse(markdown);
}

// ── Serializing ─────────────────────────────────────────────────────

/** The separator-row cell for a column alignment. */
function alignRule(align: unknown): string {
  return align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
}

/** Past `esc`: a `<` (a tag a reader would never see) and an `&` that would read as a character reference. */
function escapeMarkup(text: string): string {
  return text.replace(/</g, '\\<').replace(/&(?=#?[\da-z]+;)/gi, '\\&');
}

function escapeInline(state: MarkdownSerializerState, text: string): string {
  return escapeMarkup(state.esc(text));
}

/**
 * Escapes for text standing at the start of a line, past `esc(…, true)`: a
 * `1)` list marker, a Setext underline (`===` / `---` after a hard break)
 * and leading whitespace, which four spaces would turn into an indented code
 * block and which a reader never sees.
 */
function escapeLineStart(state: MarkdownSerializerState, text: string): string {
  return escapeMarkup(state.esc(text.replace(/^[ \t]+/, ''), true))
    .replace(/^=/, '\\=')
    .replace(/^(\d+)\)(\s|$)/, '$1\\)$2');
}

const FLANKING_MARKS = new Set(['bold', 'italic', 'strike']);
const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD_CHARACTER = /[^\s\p{P}\p{S}]/u;

function characterReference(ch: string): string {
  return `&#x${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()};`;
}

/** Whether `a` carries a bold / italic / strike mark `b` does not: a delimiter falls between them. */
function delimiterBetween(a: MarkdownDocument | null, b: MarkdownDocument): boolean {
  return !!a && a.marks.some((m) => FLANKING_MARKS.has(m.type.name) && !m.isInSet(b.marks));
}

/**
 * CommonMark's flanking rule: a closing `**` after punctuation needs
 * whitespace or punctuation after it, and an opening one before punctuation
 * needs it before. Chinese puts neither beside 「“引用”」 or 「注意：」, so
 * `**注意：**提交` draws the asterisks. The neighbouring character is written
 * as a character reference instead: the delimiter then flanks, the text
 * reads back unchanged, and a reader sees nothing added.
 */
function flankingSafeText(node: MarkdownDocument, parent: MarkdownDocument, index: number): { lead: string; body: string; tail: string } {
  let body = node.text ?? '';
  let lead = '';
  let tail = '';
  const prev = index > 0 ? parent.child(index - 1) : null;
  const next = index + 1 < parent.childCount ? parent.child(index + 1) : null;
  const first = [...body][0] ?? '';
  if (prev?.isText && delimiterBetween(prev, node) && PUNCTUATION.test([...(prev.text ?? '')].pop() ?? '') && WORD_CHARACTER.test(first)) {
    lead = characterReference(first);
    body = body.slice(first.length);
  }
  const last = [...body].pop() ?? '';
  if (next?.isText && delimiterBetween(next, node) && PUNCTUATION.test([...(next.text ?? '')][0] ?? '') && WORD_CHARACTER.test(last)) {
    tail = characterReference(last);
    body = body.slice(0, body.length - last.length);
  }
  return { lead, body, tail };
}

/** How many lists of `type` stand directly before `index`: adjacent lists alternate their marker so they stay two lists. */
function adjacentListsBefore(parent: MarkdownDocument, index: number, type: string): number {
  let n = 0;
  for (let i = index - 1; i >= 0 && parent.child(i).type.name === type; i--) n++;
  return n;
}

const d = defaultMarkdownSerializer;

/** One table cell's content on one line: a hard break and a paragraph break become a space, a pipe is escaped. */
function cellMarkdown(cell: MarkdownDocument): string {
  return serializer
    .serialize(cell)
    .replace(/\\\n/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

const nodes: Record<string, NodeSerializer> = {
  blockquote: d.nodes.blockquote,
  heading: (state, node) => {
    state.write(`${state.repeat('#', Number(node.attrs.level))} `);
    state.renderInline(node, false);
    state.closeBlock(node);
  },
  horizontalRule: (state, node) => {
    state.write('---');
    state.closeBlock(node);
  },
  bulletList: (state, node, parent, index) => {
    const bullet = adjacentListsBefore(parent, index, 'bulletList') % 2 ? '* ' : '- ';
    state.renderList(node, '  ', () => bullet);
  },
  orderedList: (state, node, parent, index) => {
    const start = Number(node.attrs.start ?? 1);
    const delimiter = adjacentListsBefore(parent, index, 'orderedList') % 2 ? ') ' : '. ';
    const width = String(start + node.childCount - 1).length;
    state.renderList(node, state.repeat(' ', width + 2), (i) => {
      const n = String(start + i);
      return state.repeat(' ', width - n.length) + n + delimiter;
    });
  },
  listItem: d.nodes.list_item,
  // Flush the previous block's close before the inline buffer opens: a hard
  // break inside the paragraph would otherwise flush it into the buffer.
  paragraph: (state, node, parent, index) => {
    state.write();
    d.nodes.paragraph(state, node, parent, index);
  },
  hardBreak: d.nodes.hard_break,
  text: (state, node, parent, index) => {
    const { lead, body, tail } = flankingSafeText(node, parent, index);
    const atLineStart = index === 0 || parent.child(index - 1).type.name === 'hardBreak';
    let text = lead + (atLineStart && !lead ? escapeLineStart(state, body) : escapeInline(state, body)) + tail;
    // A trailing `#` run after a space would read as the heading's closing sequence and vanish.
    if (parent.type.name === 'heading' && index === parent.childCount - 1) text = text.replace(/(^|[ \t])(#+)$/, '$1\\$2');
    state.text(text, false);
  },
  codeBlock: (state, node) => {
    const runs = node.textContent.match(/`{3,}/g);
    const fence = runs ? `${runs.sort((a, b) => a.length - b.length).slice(-1)[0]}\`` : '```';
    state.write(`${fence}${typeof node.attrs.language === 'string' ? node.attrs.language : ''}\n`);
    state.text(node.textContent, false);
    state.write('\n');
    state.write(fence);
    state.closeBlock(node);
  },
  table: (state, node) => {
    state.write();
    const rows: string[][] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => cells.push(cellMarkdown(cell)));
      rows.push(cells);
    });
    const width = Math.max(1, ...rows.map((r) => r.length));
    const aligns: unknown[] = [];
    if (node.childCount > 0) node.child(0).forEach((cell) => aligns.push(cell.attrs.align));
    const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
    const lines = [line(rows[0] ?? []), line(Array.from({ length: width }, (_, i) => alignRule(aligns[i]))), ...rows.slice(1).map(line)];
    state.text(lines.join('\n'), false);
    state.closeBlock(node);
  },
};

const serializer: MarkdownSerializer = new MarkdownSerializer(
  nodes,
  {
    italic: d.marks.em,
    bold: d.marks.strong,
    strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
    // Always the inline form: an autolink would take its text unescaped.
    link: {
      open: '[',
      close: (_state, mark) =>
        `](${String(mark.attrs.href).replace(/[()"\s]/g, (c) => (c.trim() ? `\\${c}` : encodeURIComponent(c)))}${
          mark.attrs.title ? ` "${String(mark.attrs.title).replace(/"/g, '\\"')}"` : ''
        })`,
      mixable: true,
    },
    code: d.marks.code,
  },
  { hardBreakNodeName: 'hardBreak' },
);

/** A visual-editor document as Markdown, in the canonical style. */
export function serializeMarkdown(doc: MarkdownDocument): string {
  return serializer.serialize(doc, { tightLists: true });
}

/** A visual-editor document given as JSON (the editor's `getJSON()`), as Markdown. */
export function serializeMarkdownJSON(json: JSONContent): string {
  return serializeMarkdown(schema.nodeFromJSON(json));
}

// ── Where a value opens ─────────────────────────────────────────────

/** Inline token types the visual editor carries (card item 6). */
const SUBSET_INLINE = new Set(['text', 'softbreak', 'hardbreak', 'code_inline', 'strong_open', 'strong_close', 'em_open', 'em_close', 's_open', 's_close', 'link_open', 'link_close']);
/** Block token types the visual editor carries. */
const SUBSET_BLOCK = /^(?:inline|fence|code_block|hr|(?:paragraph|heading|bullet_list|ordered_list|list_item|blockquote|table|thead|tbody|tr|th|td)_(?:open|close))$/;

/** Textual readings for what markdown-it has no token for (they lex as a thematic break, link-ish text or plain text); each errs towards source. */
const TEXTUAL_REFUSALS: ReadonlyArray<readonly [string, RegExp]> = [
  ['frontmatter', /^(?:---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\+\+\+|\.\.\.)[ \t]*(?:\r?\n|$)/],
  ['a footnote', /\[\^[^\]\s]+\]/],
  ['math', /\$\$[\s\S]+?\$\$|(?:^|[^\\$\w])\$(?=\S)[^$\n]*?\S\$(?![\w$])/m],
  ['a task list', /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t]|$)/m],
  // Both are inlined by the parser, so a first edit would rewrite them.
  ['a link reference definition', /^[ ]{0,3}\[[^\]]+\]:[ \t]*\S/m],
  // The read face (remark-gfm) draws `~one~` struck through; markdown-it reads it as text.
  ['single-tilde strikethrough', /(?<![~\\])~(?!~)(?=\S)[^~\n]*?\S~(?!~)/],
];

function firstOutOfSubsetToken(tokens: readonly Token[]): string | null {
  for (const token of tokens) {
    if (token.type === 'html_block' || token.type === 'html_inline') return 'raw HTML';
    if (token.type === 'image') return 'an image';
    if (token.type === 'inline') {
      const inner = firstOutOfSubsetToken(token.children ?? []);
      if (inner) return inner;
      continue;
    }
    if (!SUBSET_INLINE.has(token.type) && !SUBSET_BLOCK.test(token.type)) return `a "${token.type}" token`;
  }
  return null;
}

/** Why `markdown` holds content the visual editor does not carry (card item 7), or `null`. */
export function outOfSubset(markdown: string): string | null {
  for (const [reason, pattern] of TEXTUAL_REFUSALS) if (pattern.test(markdown)) return reason;
  return firstOutOfSubsetToken(lexer.parse(markdown, {}));
}

const BLOCK_TAG = /\s*(<\/?(?:p|h[1-6]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|th|td|hr)\b[^>]*>)\s*/g;

/** HTML with insignificant whitespace removed: runs collapsed and none around a block tag, `<pre>` untouched. */
function normalizedHtml(html: string): string {
  return html
    .split(/(<pre>[\s\S]*?<\/pre>)/)
    .map((part) => (part.startsWith('<pre>') ? part : part.replace(/\s+/g, ' ').replace(BLOCK_TAG, '$1')))
    .join('')
    .trim();
}

/** Whether two Markdown values render the same HTML. */
export function rendersSame(a: string, b: string): boolean {
  return normalizedHtml(lexer.render(a)) === normalizedHtml(lexer.render(b));
}

export type MarkdownValueReading =
  | { mode: 'visual'; doc: MarkdownDocument }
  | { mode: 'source'; reason: string };

/** Where a stored Markdown value opens: in the visual editor (with its document), or in source mode (with why). */
export function readMarkdownValue(markdown: string): MarkdownValueReading {
  const reason = outOfSubset(markdown);
  if (reason) return { mode: 'source', reason };
  let doc: MarkdownDocument;
  let written: string;
  try {
    doc = parseMarkdown(markdown);
    doc.check();
    written = serializeMarkdown(doc);
  } catch (error) {
    return { mode: 'source', reason: `the editor cannot read it (${String(error)})` };
  }
  if (!rendersSame(markdown, written)) return { mode: 'source', reason: 'the editor would change how it reads' };
  return { mode: 'visual', doc };
}

/** Pasted plain text that reads as Markdown: a block marker at a line start, or emphasis, code or a link inline. */
const MARKDOWN_SHAPED = /^(?: {0,3}(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>|```|\|.*\|))|\*\*\S|__\S|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)/m;

/** `text` parsed as Markdown when it reads as Markdown and stays inside the subset, as JSON; otherwise `null`. */
export function pastedMarkdown(text: string): JSONContent | null {
  if (!MARKDOWN_SHAPED.test(text) || outOfSubset(text)) return null;
  try {
    return parseMarkdown(text).toJSON() as JSONContent;
  } catch {
    return null;
  }
}
