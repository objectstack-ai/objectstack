/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The second candidate of the serializer spike (objectstack#40474, card item
 * 11): a node / mark mapping from `prosemirror-markdown` (markdown-it parser,
 * CommonMark serializer) onto the rich text editor's schema plus TipTap's
 * table nodes. A sketch: it maps the visual subset (card item 6) and nothing
 * else, and an unknown token makes `parse` throw, which the build round would
 * read as "open in source". Past the library's defaults it carries table
 * column alignment, keeps adjacent lists apart (alternating `-` / `*` and
 * `.` / `)`), escapes what would start a block after a hard break (a Setext
 * underline included) or close a heading, drops leading whitespace that
 * would indent code, and keeps a Chinese delimiter flanking (see
 * `flankingSafeText`).
 *
 * Loaded only when both packages resolve; neither is a dependency of
 * `@object-ui/fields` yet.
 */

import { getSchema, type Extensions, type JSONContent } from '@tiptap/react';
import { RICH_TEXT_EXTENSIONS } from '../../extensions.js';
import { installedVersion, schemaRefusalOn, type LexToken, type MarkdownCodec } from './markdownSpike.js';

/** The part of a ProseMirror node the serializer functions read. */
interface PmMark {
  type: { name: string };
  isInSet(marks: readonly PmMark[]): boolean;
}

interface PmNode {
  type: { name: string };
  marks: readonly PmMark[];
  isText: boolean;
  text?: string;
  attrs: Record<string, unknown>;
  textContent: string;
  childCount: number;
  child(index: number): PmNode;
  forEach(f: (child: PmNode, offset: number, index: number) => void): void;
  toJSON(): JSONContent;
}

/** The part of `MarkdownSerializerState` the serializer functions use. */
interface SerializerState {
  out: string;
  startOfLine: boolean;
  append(text: string): void;
  write(content?: string): void;
  text(text: string, escape?: boolean): void;
  closeBlock(node: PmNode): void;
  renderInline(parent: PmNode, fromBlockStart?: boolean): void;
  renderContent(parent: PmNode): void;
  ensureNewLine(): void;
  esc(text: string, startOfLine?: boolean): string;
  repeat(text: string, n: number): string;
  renderList(node: PmNode, delim: string, firstDelim: (index: number) => string): void;
  inAutolink?: boolean;
}

type NodeSerializer = (state: SerializerState, node: PmNode, parent: PmNode, index: number) => void;

interface MarkdownItToken {
  type: string;
  tag: string;
  info: string;
  nesting: number;
  children: MarkdownItToken[] | null;
  attrGet(name: string): string | null;
}

interface MarkdownIt {
  parse(src: string, env: object): MarkdownItToken[];
  enable(rules: string[]): MarkdownIt;
  core: { ruler: { push(name: string, rule: (state: { tokens: MarkdownItToken[]; Token: new (type: string, tag: string, nesting: number) => MarkdownItToken }) => void): void } };
}

interface PmMarkdownModule {
  MarkdownParser: new (schema: unknown, tokenizer: MarkdownIt, tokens: Record<string, unknown>) => { parse(src: string): PmNode };
  MarkdownSerializer: new (nodes: Record<string, NodeSerializer>, marks: Record<string, unknown>) => { serialize(doc: PmNode, options?: Record<string, unknown>): string };
  defaultMarkdownSerializer: { nodes: Record<string, NodeSerializer>; marks: Record<string, unknown> };
}

async function optionalImport(specifier: string): Promise<Record<string, unknown> | null> {
  try {
    return (await import(/* @vite-ignore */ specifier)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** markdown-it gives a table cell inline content; TipTap's cell holds paragraphs. Wrap each cell's inline token in one. */
function cellParagraphs(state: { tokens: MarkdownItToken[]; Token: new (type: string, tag: string, nesting: number) => MarkdownItToken }): void {
  const out: MarkdownItToken[] = [];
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

/** markdown-it tokens flattened into the lexer vocabulary the pre-check reads. */
const TOKEN_TYPES: Readonly<Record<string, string>> = {
  paragraph_open: 'paragraph', heading_open: 'heading', bullet_list_open: 'list', ordered_list_open: 'list',
  list_item_open: 'list_item', blockquote_open: 'blockquote', fence: 'code', code_block: 'code', hr: 'hr',
  table_open: 'table', text: 'text', softbreak: 'text', hardbreak: 'br', strong_open: 'strong', em_open: 'em',
  s_open: 'del', code_inline: 'codespan', link_open: 'link', html_block: 'html', html_inline: 'html', image: 'image',
};
const STRUCTURAL = /_close$|^(?:thead|tbody|tr|th|td)_open$/;

function lexTokens(tokens: readonly MarkdownItToken[]): LexToken[] {
  const out: LexToken[] = [];
  for (const token of tokens) {
    if (token.type === 'inline') {
      out.push(...lexTokens(token.children ?? []));
      continue;
    }
    if (STRUCTURAL.test(token.type)) continue;
    out.push({ type: TOKEN_TYPES[token.type] ?? token.type });
  }
  return out;
}

/** `node` seen with other attrs: the default list serializers read `bullet` / `order`, TipTap's nodes carry `start`. */
function withAttrs(node: PmNode, attrs: Record<string, unknown>): PmNode {
  return Object.assign(Object.create(node) as PmNode, { attrs });
}

/** markdown-it writes a column's alignment as `style="text-align:…"` on each cell; TipTap's cells carry it as `align`. */
function cellAlign(tok: MarkdownItToken): { align: string | null } {
  const match = /text-align:\s*(left|right|center)/.exec(tok.attrGet('style') ?? '');
  return { align: match ? match[1] : null };
}

/** The separator-row cell for a column alignment. */
function alignRule(align: unknown): string {
  return align === 'center' ? ':---:' : align === 'right' ? '---:' : align === 'left' ? ':---' : '---';
}

/**
 * Escapes for text standing at the start of a line, past what
 * `MarkdownSerializerState.esc(…, true)` covers: a `1)` list marker, a
 * Setext underline (`===` / `---`, after a hard break), and leading
 * whitespace, which four spaces would turn into an indented code block and
 * which a reader never sees anyway.
 */
function escapeLineStart(state: SerializerState, text: string): string {
  return state
    .esc(text.replace(/^[ \t]+/, ''), true)
    .replace(/^=/, '\\=')
    .replace(/^(\d+)\)(\s|$)/, '$1\\)$2');
}

const FLANKING_MARKS = new Set(['bold', 'italic', 'strike']);
const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD_CHARACTER = /[^\s\p{P}\p{S}]/u;

/** `ch` as a numeric character reference, which the parser reads back as `ch` and which counts as punctuation for delimiter flanking. */
function characterReference(ch: string): string {
  return `&#x${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase()};`;
}

/** Whether `a` carries a bold / italic / strike mark that `b` does not: a delimiter falls between them. */
function delimiterBetween(a: PmNode | null, b: PmNode | null): boolean {
  if (!a || !b) return false;
  return a.marks.some((m) => FLANKING_MARKS.has(m.type.name) && !m.isInSet(b.marks));
}

/**
 * CommonMark's flanking rule: a closing `**` after punctuation needs
 * whitespace or punctuation after it, and an opening `**` before punctuation
 * needs it before. Chinese puts neither beside 「“引用”」 or 「注意：」, so
 * `**注意：**提交` draws the asterisks. Write the neighbouring character as a
 * character reference instead: the delimiter then flanks, the text reads back
 * unchanged, and nothing is added a reader sees.
 */
function flankingSafeText(node: PmNode, parent: PmNode, index: number): { lead: string; body: string; tail: string } {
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

/** How many lists of `type` stand directly before `index` in `parent`: adjacent lists alternate their marker so they stay two lists. */
function adjacentListsBefore(parent: PmNode, index: number, type: string): number {
  let n = 0;
  for (let i = index - 1; i >= 0 && parent.child(i).type.name === type; i--) n++;
  return n;
}

export async function loadProsemirrorMarkdownCodec(): Promise<MarkdownCodec | null> {
  const pm = (await optionalImport('prosemirror-markdown')) as PmMarkdownModule | null;
  const markdownItModule = await optionalImport('markdown-it');
  const table = await optionalImport('@tiptap/extension-table');
  if (!pm?.MarkdownParser || !markdownItModule || !table) return null;
  const createMarkdownIt = markdownItModule.default as (preset: string, options: Record<string, unknown>) => MarkdownIt;
  const tableKit = table.TableKit as { configure(options: Record<string, unknown>): Extensions[number] };
  const schema = getSchema([...RICH_TEXT_EXTENSIONS, tableKit.configure({ table: { resizable: false } })]);

  // `html: false` keeps raw HTML as text; the pre-check (which lexes with `html: true`) refuses it first.
  const tokenizer = createMarkdownIt('commonmark', { html: false }).enable(['table', 'strikethrough']);
  tokenizer.core.ruler.push('cell_paragraphs', cellParagraphs);
  const lexer = createMarkdownIt('commonmark', { html: true }).enable(['table', 'strikethrough']);

  const parser = new pm.MarkdownParser(schema, tokenizer, {
    blockquote: { block: 'blockquote' },
    paragraph: { block: 'paragraph' },
    list_item: { block: 'listItem' },
    bullet_list: { block: 'bulletList' },
    ordered_list: { block: 'orderedList', getAttrs: (tok: MarkdownItToken) => ({ start: Number(tok.attrGet('start') ?? 1) }) },
    heading: { block: 'heading', getAttrs: (tok: MarkdownItToken) => ({ level: Number(tok.tag.slice(1)) }) },
    code_block: { block: 'codeBlock', noCloseToken: true },
    fence: { block: 'codeBlock', getAttrs: (tok: MarkdownItToken) => ({ language: tok.info.trim() || null }), noCloseToken: true },
    hr: { node: 'horizontalRule' },
    hardbreak: { node: 'hardBreak' },
    table: { block: 'table' },
    thead: { ignore: true },
    tbody: { ignore: true },
    tr: { block: 'tableRow' },
    th: { block: 'tableHeader', getAttrs: cellAlign },
    td: { block: 'tableCell', getAttrs: cellAlign },
    em: { mark: 'italic' },
    strong: { mark: 'bold' },
    s: { mark: 'strike' },
    link: { mark: 'link', getAttrs: (tok: MarkdownItToken) => ({ href: tok.attrGet('href'), title: tok.attrGet('title') }) },
    code_inline: { mark: 'code', noCloseToken: true },
  });

  const d = pm.defaultMarkdownSerializer;
  /** One table cell's inline Markdown, rendered on the live state and taken back off it. */
  const cellMarkdown = (state: SerializerState, cell: PmNode): string => {
    const saved = { out: state.out, startOfLine: state.startOfLine };
    const parts: string[] = [];
    cell.forEach((paragraph) => {
      state.out = '';
      state.startOfLine = false;
      state.renderInline(paragraph, false);
      parts.push(state.out);
    });
    state.out = saved.out;
    state.startOfLine = saved.startOfLine;
    return parts.join(' ').replace(/\n/g, ' ').replace(/\|/g, '\\|').trim();
  };
  const serializer = new pm.MarkdownSerializer(
    {
      blockquote: d.nodes.blockquote,
      // A trailing `#` run after a space would read as the closing sequence and vanish.
      heading: (state, node) => {
        state.write(`${state.repeat('#', Number(node.attrs.level))} `);
        state.renderInline(node, false);
        state.out = state.out.replace(/(^|[ \t])(#+)$/, '$1\\$2');
        state.closeBlock(node);
      },
      horizontalRule: (state, node) => {
        state.write('---');
        state.closeBlock(node);
      },
      bulletList: (state, node, parent, index) =>
        d.nodes.bullet_list(state, withAttrs(node, { bullet: adjacentListsBefore(parent, index, 'bulletList') % 2 ? '*' : '-' }), parent, index),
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
      // Flush the previous block's close before the inline buffer opens: a
      // hard break inside the paragraph would otherwise flush it into the buffer.
      paragraph: (state, node, parent, index) => {
        state.write();
        d.nodes.paragraph(state, node, parent, index);
      },
      hardBreak: d.nodes.hard_break,
      text: (state, node, parent, index) => {
        const { lead, body, tail } = flankingSafeText(node, parent, index);
        const atLineStart = index === 0 || parent.child(index - 1).type.name === 'hardBreak';
        if (state.inAutolink) {
          state.text(node.text ?? '', false);
          return;
        }
        state.text(lead + (atLineStart && !lead ? escapeLineStart(state, body) : state.esc(body)) + tail, false);
      },
      codeBlock: (state, node) => {
        const backticks = node.textContent.match(/`{3,}/gm);
        const fence = backticks ? `${backticks.sort().slice(-1)[0]}\`` : '```';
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
          row.forEach((cell) => cells.push(cellMarkdown(state, cell)));
          rows.push(cells);
        });
        const width = Math.max(...rows.map((r) => r.length));
        const aligns: unknown[] = [];
        if (node.childCount > 0) node.child(0).forEach((cell) => aligns.push(cell.attrs.align));
        const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
        [line(rows[0] ?? []), line(Array.from({ length: width }, (_, i) => alignRule(aligns[i]))), ...rows.slice(1).map(line)].forEach((text, i) => {
          if (i > 0) state.append('\n');
          state.write(text);
        });
        state.closeBlock(node);
      },
    },
    {
      italic: d.marks.em,
      bold: d.marks.strong,
      strike: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
      link: d.marks.link,
      code: d.marks.code,
    },
  );

  const versions = await Promise.all([installedVersion('prosemirror-markdown'), installedVersion('markdown-it'), installedVersion('@tiptap/extension-table')]);

  return {
    label: `prosemirror-markdown@${versions[0]} + markdown-it@${versions[1]} + @tiptap/extension-table@${versions[2]} (sketch mapping)`,
    parse: (md) => parser.parse(md).toJSON(),
    serialize: (doc) => serializer.serialize(schema.nodeFromJSON(doc) as unknown as PmNode, { tightLists: true, hardBreakNodeName: 'hardBreak' }),
    lex: (md) => lexTokens(lexer.parse(md, {})),
    schemaRefusal: (doc) => schemaRefusalOn(schema, doc),
  };
}
