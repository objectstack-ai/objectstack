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
 * read as "open in source".
 *
 * Loaded only when both packages resolve; neither is a dependency of
 * `@object-ui/fields` yet.
 */

import { getSchema, type Extensions, type JSONContent } from '@tiptap/react';
import { RICH_TEXT_EXTENSIONS } from '../../extensions.js';
import { installedVersion, type LexToken, type MarkdownCodec } from './markdownSpike.js';

/** The part of a ProseMirror node the serializer functions read. */
interface PmNode {
  type: { name: string };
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
    th: { block: 'tableHeader' },
    td: { block: 'tableCell' },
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
      heading: d.nodes.heading,
      horizontalRule: (state, node) => {
        state.write('---');
        state.closeBlock(node);
      },
      bulletList: (state, node, parent, index) => d.nodes.bullet_list(state, withAttrs(node, { bullet: '-' }), parent, index),
      orderedList: (state, node, parent, index) => d.nodes.ordered_list(state, withAttrs(node, { order: node.attrs.start }), parent, index),
      listItem: d.nodes.list_item,
      // Flush the previous block's close before the inline buffer opens: a
      // hard break inside the paragraph would otherwise flush it into the buffer.
      paragraph: (state, node, parent, index) => {
        state.write();
        d.nodes.paragraph(state, node, parent, index);
      },
      hardBreak: d.nodes.hard_break,
      text: d.nodes.text,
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
        const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
        [line(rows[0] ?? []), line(Array.from({ length: width }, () => '---')), ...rows.slice(1).map(line)].forEach((text, i) => {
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
  };
}
