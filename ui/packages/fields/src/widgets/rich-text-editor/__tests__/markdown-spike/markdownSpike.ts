/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The serializer spike for the `markdown` field's visual editor
 * (objectstack#40474, step 1): can a Markdown codec on the rich text editor's
 * schema carry a stored Markdown value through the editor without changing
 * what a reader sees?
 *
 * Three readings, each answered off the face a reader actually sees — the
 * markdown `document` face's own pipeline (react-markdown + remark-gfm +
 * the sanitizer, `../../../markdownHeadings.ts`) — so the codec is never its
 * own judge:
 *
 *   - {@link drawnSignature}: the drawn tree, reduced to a comparable string;
 *     equal signatures draw the same document.
 *   - {@link drawnHeadings}: the headings drawn, with level and whether the
 *     source spelled each as ATX (`#`) or Setext (an underline).
 *   - {@link outOfSubset}: the pre-check for content the visual editor does
 *     not carry this round (images, task lists, raw HTML, footnotes,
 *     frontmatter, math), read off the codec's own lexer plus three textual
 *     patterns the lexer has no token for.
 *
 * The codec package is NOT a dependency of `@object-ui/fields` yet, so it is
 * loaded by a specifier the bundler does not analyse, and the spike's test is
 * skipped when it cannot be loaded.
 */

import Markdown from 'react-markdown';
import { getSchema, type Extensions, type JSONContent } from '@tiptap/react';
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from '../../../markdownHeadings.js';
import { RICH_TEXT_EXTENSIONS } from '../../extensions.js';

/** The part of a lexer token the pre-check reads. */
export interface LexToken {
  type: string;
  raw?: string;
  text?: string;
  task?: boolean;
  tokens?: LexToken[];
  items?: LexToken[];
  header?: Array<{ tokens?: LexToken[] }>;
  rows?: Array<Array<{ tokens?: LexToken[] }>>;
}

/** A Markdown codec on the editor's schema. */
export interface MarkdownCodec {
  /** Package name and exact version, for the report. */
  label: string;
  parse(markdown: string): JSONContent;
  serialize(doc: JSONContent): string;
  /** The codec's own block + inline lexer. */
  lex(markdown: string): LexToken[];
  /**
   * Why the editor's schema refuses `doc` (ProseMirror's `Node.check`), or
   * `null`. TipTap's `setContent` does not run the check by default, so a
   * refused document still loads and serializes; it is a reading, not a pass.
   */
  schemaRefusal(doc: JSONContent): string | null;
}

/** `Node.check` on the editor's schema, as a reason or `null`. */
export function schemaRefusalOn(schema: { nodeFromJSON(json: unknown): { check(): void } }, doc: JSONContent): string | null {
  try {
    schema.nodeFromJSON(doc).check();
    return null;
  } catch (error) {
    return String(error);
  }
}

interface MarkdownManagerLike {
  parse(markdown: string): JSONContent;
  serialize(doc: JSONContent): string;
  instance: { lexer(markdown: string): LexToken[] };
}

type MarkdownManagerCtor = new (options: { extensions: Extensions }) => MarkdownManagerLike;

/** `import()` by a specifier the bundler leaves alone; `null` when it does not resolve. */
async function optionalImport(specifier: string): Promise<Record<string, unknown> | null> {
  try {
    return (await import(/* @vite-ignore */ specifier)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * The Node built-ins the spike reads files and versions with, typed here:
 * `@object-ui/fields` carries no Node type definitions, and the spike runs
 * under vitest, which always has them at run time.
 */
export interface NodeApi {
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
  writeFileSync(path: string, data: string): void;
  createRequire(url: string): { resolve(id: string): string };
  dirname(path: string): string;
  join(...parts: string[]): string;
  fileURLToPath(url: string): string;
  env: Record<string, string | undefined>;
}

export async function nodeApi(): Promise<NodeApi> {
  const load = (specifier: string) => import(/* @vite-ignore */ specifier) as Promise<Record<string, unknown>>;
  const [fs, path, url, mod] = await Promise.all([load('node:fs'), load('node:path'), load('node:url'), load('node:module')]);
  const processLike = (globalThis as { process?: { env: Record<string, string | undefined> } }).process;
  return {
    readFileSync: fs.readFileSync as NodeApi['readFileSync'],
    readdirSync: fs.readdirSync as NodeApi['readdirSync'],
    writeFileSync: fs.writeFileSync as NodeApi['writeFileSync'],
    createRequire: mod.createRequire as NodeApi['createRequire'],
    dirname: path.dirname as NodeApi['dirname'],
    join: path.join as NodeApi['join'],
    fileURLToPath: url.fileURLToPath as NodeApi['fileURLToPath'],
    env: processLike?.env ?? {},
  };
}

/** The version of an installed package, read off its manifest; `unknown` when it cannot be read. */
export async function installedVersion(pkg: string): Promise<string> {
  try {
    const node = await nodeApi();
    let dir = node.dirname(node.createRequire(import.meta.url).resolve(pkg));
    for (let i = 0; i < 5; i++) {
      try {
        const manifest = JSON.parse(node.readFileSync(node.join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string };
        if (manifest.name === pkg && manifest.version) return manifest.version;
      } catch {
        // not this directory
      }
      dir = node.dirname(dir);
    }
  } catch {
    // fall through
  }
  return 'unknown';
}

/**
 * `@tiptap/markdown`'s `MarkdownManager` on the rich text editor's schema
 * (`RICH_TEXT_EXTENSIONS`) plus `@tiptap/extension-table`'s `TableKit`;
 * `null` when either package is not installed.
 */
export async function loadTiptapMarkdownCodec(): Promise<MarkdownCodec | null> {
  const markdown = await optionalImport('@tiptap/markdown');
  const table = await optionalImport('@tiptap/extension-table');
  if (!markdown || !table) return null;
  const Manager = markdown.MarkdownManager as MarkdownManagerCtor | undefined;
  const tableKit = table.TableKit as { configure(options: Record<string, unknown>): Extensions[number] } | undefined;
  if (!Manager || !tableKit) return null;
  const extensions: Extensions = [...RICH_TEXT_EXTENSIONS, tableKit.configure({ table: { resizable: false } })];
  const manager = new Manager({ extensions });
  const schema = getSchema(extensions);
  const versions = await Promise.all([installedVersion('@tiptap/markdown'), installedVersion('@tiptap/extension-table')]);
  return {
    label: `@tiptap/markdown@${versions[0]} + @tiptap/extension-table@${versions[1]}`,
    parse: (md) => manager.parse(md),
    serialize: (doc) => manager.serialize(doc),
    lex: (md) => manager.instance.lexer(md),
    schemaRefusal: (doc) => schemaRefusalOn(schema, doc),
  };
}

// ── What a reader sees ──────────────────────────────────────────────

/** The part of a drawn (hast) or parsed (mdast) node these readings look at. */
interface TreeNode {
  type: string;
  tagName?: string;
  value?: string;
  depth?: number;
  properties?: Record<string, unknown>;
  children?: TreeNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
}

/** Run the markdown `document` face's pipeline once and hand back both trees. */
function faceTrees(value: string): { mdast: TreeNode | undefined; hast: TreeNode | undefined } {
  let mdast: TreeNode | undefined;
  let hast: TreeNode | undefined;
  const readMdast = () => (tree: TreeNode) => {
    mdast = structuredClone(tree);
  };
  const readHast = () => (tree: TreeNode) => {
    hast = tree;
  };
  // `Markdown` holds no hooks: called as a function it runs the pipeline once
  // (the same reading `drawnMarkdownHeadings` makes).
  Markdown({
    children: value,
    remarkPlugins: [...MARKDOWN_REMARK_PLUGINS, readMdast],
    rehypePlugins: [...MARKDOWN_REHYPE_PLUGINS, readHast],
  });
  return { mdast, hast };
}

const BLOCK_TAGS = new Set([
  'p', 'li', 'ul', 'ol', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'section', 'div',
]);

/** Attributes that change what is drawn; everything else (ids the sanitizer prefixes, positions) is noise here. */
const DRAWN_ATTRIBUTES = ['href', 'title', 'start', 'align', 'className', 'src', 'alt', 'checked', 'type'];

export interface SignatureOptions {
  /**
   * Treat a list item's paragraph wrapper as absent, so a loose list and a
   * tight list with the same items read alike. Off by default: they draw
   * with different spacing.
   */
  ignoreListItemParagraphs?: boolean;
}

function signatureOf(node: TreeNode, options: SignatureOptions, parentTag: string | undefined, inPre: boolean): string {
  if (node.type === 'text') {
    const value = node.value ?? '';
    return inPre ? value : value.replace(/\s+/g, ' ');
  }
  if (node.type !== 'element' && node.type !== 'root') return '';
  const tag = node.tagName ?? '';
  const pre = inPre || tag === 'pre';
  const parts: string[] = [];
  for (const child of node.children ?? []) {
    const part = signatureOf(child, options, tag, pre);
    if (!pre && child.type === 'text' && part.trim() === '' && (node.type === 'root' || BLOCK_TAGS.has(tag))) continue;
    parts.push(part);
  }
  let inner = parts.join('');
  if (!pre && (node.type === 'root' || BLOCK_TAGS.has(tag))) inner = inner.trim();
  if (node.type === 'root') return inner;
  if (options.ignoreListItemParagraphs && tag === 'p' && parentTag === 'li') return inner;
  const attributes = DRAWN_ATTRIBUTES.flatMap((name) => {
    const value = node.properties?.[name];
    if (value === undefined || value === null || value === false) return [];
    return [`${name}=${JSON.stringify(value)}`];
  });
  return `<${[tag, ...attributes].join(' ')}>${inner}</${tag}>`;
}

/** What `value` draws in the markdown `document` face, as a comparable string. */
export function drawnSignature(value: string, options: SignatureOptions = {}): string {
  const { hast } = faceTrees(value);
  return hast ? signatureOf(hast, options, undefined, false) : '';
}

export interface DrawnHeading {
  level: number;
  text: string;
  /** How the source spelled it: `atx` (`## x`) or `setext` (an underline). */
  style: 'atx' | 'setext';
}

function textOf(node: TreeNode): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}

/** The headings `value` draws, in order, each with its source spelling. */
export function drawnHeadings(value: string): DrawnHeading[] {
  const { mdast } = faceTrees(value);
  const out: DrawnHeading[] = [];
  const walk = (node: TreeNode): void => {
    if (node.type === 'heading') {
      const start = node.position?.start?.offset ?? 0;
      out.push({ level: node.depth ?? 0, text: textOf(node), style: value.slice(start).trimStart().startsWith('#') ? 'atx' : 'setext' });
      return;
    }
    node.children?.forEach(walk);
  };
  if (mdast) walk(mdast);
  return out;
}

// ── The pre-check ───────────────────────────────────────────────────

/** Lexer token types the visual editor carries (card item 6). Any other type sends the value to source. */
export const SUBSET_TOKEN_TYPES: ReadonlySet<string> = new Set([
  'space', 'paragraph', 'heading', 'text', 'strong', 'em', 'del', 'codespan', 'code',
  'link', 'list', 'list_item', 'blockquote', 'hr', 'table', 'br', 'escape',
]);

const FRONTMATTER = /^(?:---|\+\+\+)[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\+\+\+|\.\.\.)[ \t]*(?:\r?\n|$)/;
const FOOTNOTE = /\[\^[^\]\s]+\]/;
const MATH_BLOCK = /\$\$[\s\S]+?\$\$/;
const MATH_INLINE = /(?:^|[^\\$\w])\$(?=\S)[^$\n]*?\S\$(?![\w$])/m;
const TASK_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t]|$)/m;
const LINK_DEFINITION = /^[ ]{0,3}\[[^\]]+\]:[ \t]*\S/m;

function firstOutOfSubsetToken(tokens: readonly LexToken[] | undefined): string | null {
  for (const token of tokens ?? []) {
    if (token.type === 'html') return 'raw HTML';
    if (token.type === 'image') return 'an image';
    if (token.type === 'list_item' && token.task) return 'a task list';
    if (token.type === 'checkbox') return 'a task list';
    if (!SUBSET_TOKEN_TYPES.has(token.type)) return `a "${token.type}" token`;
    const inner =
      firstOutOfSubsetToken(token.tokens) ??
      firstOutOfSubsetToken(token.items) ??
      firstOutOfSubsetToken(token.header?.flatMap((cell) => cell.tokens ?? [])) ??
      firstOutOfSubsetToken(token.rows?.flat().flatMap((cell) => cell.tokens ?? []));
    if (inner) return inner;
  }
  return null;
}

/**
 * Why `value` cannot open in the visual editor (card item 7), or `null` when
 * nothing out of the subset was found. Frontmatter, footnotes and math have no
 * token in either codec's lexer (they read as a thematic break, link-ish text
 * and plain text), and markdown-it has no task-list token, so those are read
 * off the text, erring towards source; a link reference definition is refused
 * too, since both codecs inline it.
 */
export function outOfSubset(value: string, codec: MarkdownCodec): string | null {
  if (FRONTMATTER.test(value)) return 'frontmatter';
  if (FOOTNOTE.test(value)) return 'a footnote';
  if (MATH_BLOCK.test(value) || MATH_INLINE.test(value)) return 'math';
  if (TASK_ITEM.test(value)) return 'a task list';
  if (LINK_DEFINITION.test(value)) return 'a link reference definition';
  return firstOutOfSubsetToken(codec.lex(value));
}

// ── Edits ───────────────────────────────────────────────────────────

/** A spot in a parsed document where a one-character edit is made: the path of a text node and the block kind around it. */
export interface EditSite {
  block: string;
  path: number[];
}

/** One edit site per block kind present (paragraph, heading, list item, table cell, quote, code block), first occurrence each. */
export function editSites(doc: JSONContent): EditSite[] {
  const sites = new Map<string, EditSite>();
  const kinds = new Set(['paragraph', 'heading', 'listItem', 'tableCell', 'tableHeader', 'blockquote', 'codeBlock']);
  const walk = (node: JSONContent, path: number[], block: string): void => {
    const kind = node.type && kinds.has(node.type) && !(node.type === 'paragraph' && block !== 'paragraph') ? node.type : block;
    if (node.type === 'text' && (node.text ?? '').length > 0 && !sites.has(kind)) {
      sites.set(kind, { block: kind, path });
      return;
    }
    (node.content ?? []).forEach((child, index) => walk(child, [...path, index], kind));
  };
  walk(doc, [], 'paragraph');
  return [...sites.values()];
}

/** `doc` with `char` inserted in the middle of the text node at `site`. */
export function insertCharacter(doc: JSONContent, site: EditSite, char: string): JSONContent {
  const copy = structuredClone(doc);
  let node: JSONContent = copy;
  for (const index of site.path) node = (node.content ?? [])[index];
  const text = node.text ?? '';
  const at = Math.floor(text.length / 2);
  node.text = text.slice(0, at) + char + text.slice(at);
  return copy;
}

/** Whether `after` is `before` with exactly one `char` inserted somewhere. */
export function isOneInsertion(before: string, after: string, char: string): boolean {
  if (after.length !== before.length + char.length) return false;
  let i = 0;
  while (i < before.length && before[i] === after[i]) i++;
  return after.slice(i, i + char.length) === char && after.slice(i + char.length) === before.slice(i);
}
