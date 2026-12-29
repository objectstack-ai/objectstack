/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Readings for the `markdown` field's visual editor tests (objectstack#40474),
 * each taken off the face a reader actually sees: the markdown `document`
 * face's own pipeline (react-markdown + remark-gfm + the sanitizer,
 * `../../../markdownHeadings.ts`). The codec under test renders with
 * markdown-it; judging it with a second parser is what keeps it from grading
 * itself.
 *
 *   - {@link drawnSignature}: the drawn tree as a comparable string; equal
 *     signatures draw the same document.
 *   - {@link drawnHeadings}: the headings drawn, with level and whether the
 *     source spelled each as ATX (`#`) or Setext (an underline).
 *
 * Also the corpus in `./corpus` (the starter template's sample articles,
 * English and Chinese documents inside the visual subset, and documents that
 * must open as source) and {@link VISUAL_CASES}, documents as the visual
 * editor would hold them.
 */

import Markdown from 'react-markdown';
import type { JSONContent } from '@tiptap/react';
import { MARKDOWN_REHYPE_PLUGINS, MARKDOWN_REMARK_PLUGINS } from '../../../markdownHeadings.js';

// ── What a reader sees ──────────────────────────────────────────────

interface TreeNode {
  type: string;
  tagName?: string;
  value?: string;
  depth?: number;
  properties?: Record<string, unknown>;
  children?: TreeNode[];
  position?: { start?: { offset?: number } };
}

/** Run the markdown `document` face's pipeline once and hand back both trees. */
function faceTrees(value: string): { mdast: TreeNode | undefined; hast: TreeNode | undefined } {
  let mdast: TreeNode | undefined;
  let hast: TreeNode | undefined;
  // `Markdown` holds no hooks: called as a function it runs the pipeline once.
  Markdown({
    children: value,
    remarkPlugins: [...MARKDOWN_REMARK_PLUGINS, () => (tree: TreeNode) => void (mdast = structuredClone(tree))],
    rehypePlugins: [...MARKDOWN_REHYPE_PLUGINS, () => (tree: TreeNode) => void (hast = tree)],
  });
  return { mdast, hast };
}

const BLOCK_TAGS = new Set(['p', 'li', 'ul', 'ol', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'hr', 'section', 'div']);

/** Attributes that change what is drawn; the rest (prefixed ids, positions) is noise here. */
const DRAWN_ATTRIBUTES = ['href', 'title', 'start', 'align', 'className', 'src', 'alt', 'checked', 'type'];

function signatureOf(node: TreeNode, inPre: boolean): string {
  if (node.type === 'text') return inPre ? (node.value ?? '') : (node.value ?? '').replace(/\s+/g, ' ');
  if (node.type !== 'element' && node.type !== 'root') return '';
  const tag = node.tagName ?? '';
  const pre = inPre || tag === 'pre';
  const block = node.type === 'root' || BLOCK_TAGS.has(tag);
  const parts: string[] = [];
  for (const child of node.children ?? []) {
    const part = signatureOf(child, pre);
    if (!pre && child.type === 'text' && part.trim() === '' && block) continue;
    parts.push(part);
  }
  const inner = !pre && block ? parts.join('').trim() : parts.join('');
  if (node.type === 'root') return inner;
  const attributes = DRAWN_ATTRIBUTES.flatMap((name) => {
    const value = node.properties?.[name];
    return value === undefined || value === null || value === false ? [] : [`${name}=${JSON.stringify(value)}`];
  });
  return `<${[tag, ...attributes].join(' ')}>${inner}</${tag}>`;
}

/** What `value` draws in the markdown `document` face, as a comparable string. */
export function drawnSignature(value: string): string {
  const { hast } = faceTrees(value);
  return hast ? signatureOf(hast, false) : '';
}

export interface DrawnHeading {
  level: number;
  text: string;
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

// ── The corpus ──────────────────────────────────────────────────────

export const CORPUS_GROUPS = ['template', 'en', 'zh', 'fallback'] as const;

export interface CorpusDocument {
  group: (typeof CORPUS_GROUPS)[number];
  name: string;
  source: string;
}

/**
 * The corpus files' extension. Not `.md`: the documentation link gate
 * (`ui/scripts/check-doc-links.mjs`) reads every `.md` under `packages/*` as
 * documentation, and these are fixtures, Setext headings and raw HTML on
 * purpose.
 */
const CORPUS_EXTENSION = '.markdown';

/** The Node built-ins the corpus is read with, typed here: `@object-ui/fields` carries no Node type definitions. */
interface NodeFs {
  readFileSync(path: string, encoding: 'utf8'): string;
  readdirSync(path: string): string[];
}

/** Every corpus document, byte for byte as committed. */
export async function readCorpus(): Promise<CorpusDocument[]> {
  const load = (specifier: string) => import(/* @vite-ignore */ specifier) as Promise<Record<string, unknown>>;
  const fs = (await load('node:fs')) as unknown as NodeFs;
  const { fileURLToPath } = (await load('node:url')) as { fileURLToPath(url: string): string };
  const { dirname, join } = (await load('node:path')) as { dirname(path: string): string; join(...parts: string[]): string };
  const here = dirname(fileURLToPath(import.meta.url));
  const out: CorpusDocument[] = [];
  for (const group of CORPUS_GROUPS) {
    const dir = join(here, 'corpus', group);
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(CORPUS_EXTENSION)).sort()) {
      out.push({ group, name: file.slice(0, -CORPUS_EXTENSION.length), source: fs.readFileSync(join(dir, file), 'utf8') });
    }
  }
  return out;
}

// ── Edits ───────────────────────────────────────────────────────────

/** The character a one-character edit inserts: a letter no corpus document holds, never Markdown syntax. */
export const EDIT_CHARACTER = 'Ж';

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

// ── Documents produced in the visual editor ─────────────────────────

const t = (text: string, ...marks: string[]): JSONContent => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const link = (text: string, href: string): JSONContent => ({ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] });
const p = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content });
const h = (level: number, ...content: JSONContent[]): JSONContent => ({ type: 'heading', attrs: { level }, content });
const br: JSONContent = { type: 'hardBreak' };
const li = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
const ul = (...items: JSONContent[]): JSONContent => ({ type: 'bulletList', content: items });
const ol = (start: number, ...items: JSONContent[]): JSONContent => ({ type: 'orderedList', attrs: { start }, content: items });
const code = (language: string | null, text: string): JSONContent => ({ type: 'codeBlock', attrs: { language }, content: [t(text)] });
const cell = (type: 'tableHeader' | 'tableCell', ...content: JSONContent[]): JSONContent => ({ type, content: [p(...content)] });
const row = (...cells: JSONContent[]): JSONContent => ({ type: 'tableRow', content: cells });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

/** The tag the markdown face draws for each mark the visual cases use. */
export const MARK_TAGS: Readonly<Record<string, string>> = { bold: 'strong', italic: 'em', strike: 'del', code: 'code', link: 'a' };

/** Every mark type `node` holds. */
export function markTypes(node: JSONContent): Set<string> {
  const out = new Set<string>();
  const walk = (n: JSONContent): void => {
    for (const mark of n.marks ?? []) out.add(mark.type);
    n.content?.forEach(walk);
  };
  walk(node);
  return out;
}

/**
 * A document as the visual editor would hold it, and the Markdown a person
 * would write by hand for the same content. The serializer passes a case when
 * its output draws what the hand-written Markdown draws, all headings ATX.
 */
export interface VisualCase {
  name: string;
  doc: JSONContent;
  handWritten: string;
}

export const VISUAL_CASES: readonly VisualCase[] = [
  {
    name: 'v01-article',
    doc: doc(
      h(1, t('Leave policy')),
      p(t('How to ask for '), t('time off', 'bold'), t('. See the '), link('calendar', 'https://example.com/cal'), t('.')),
      h(2, t('Annual leave')),
      ul(li(p(t('25 days a year'))), li(p(t('Carry over up to 5')))),
      h(3, t('Booking')),
      ol(1, li(p(t('Open the portal'))), li(p(t('Pick the dates')))),
      h(2, t('Limits')),
      { type: 'table', content: [row(cell('tableHeader', t('Type')), cell('tableHeader', t('Days'))), row(cell('tableCell', t('Sick')), cell('tableCell', t('10')))] },
      { type: 'blockquote', content: [p(t('Ask early.'))] },
      { type: 'horizontalRule' },
      code('sh', 'leave --days 3'),
    ),
    handWritten:
      '# Leave policy\n\nHow to ask for **time off**. See the [calendar](https://example.com/cal).\n\n## Annual leave\n\n- 25 days a year\n- Carry over up to 5\n\n### Booking\n\n1. Open the portal\n2. Pick the dates\n\n## Limits\n\n| Type | Days |\n| --- | --- |\n| Sick | 10 |\n\n> Ask early.\n\n---\n\n```sh\nleave --days 3\n```',
  },
  { name: 'v02-cjk-bold-before-fullwidth-comma', doc: doc(p(t('请阅读'), t('中文', 'bold'), t('，再继续。'))), handWritten: '请阅读**中文**，再继续。' },
  // CommonMark cannot close `**` between 」 / ： and a Chinese character, and
  // the face draws no raw HTML, so the hand-written form spells the character
  // after the delimiter as a character reference.
  { name: 'v03-cjk-bold-around-quotes-then-cjk', doc: doc(p(t('“引用”', 'bold'), t('后面紧跟文字。'))), handWritten: '**“引用”**&#x540E;面紧跟文字。' },
  { name: 'v04-cjk-bold-ending-in-colon-then-cjk', doc: doc(p(t('注意：', 'bold'), t('提交前请核对。'))), handWritten: '**注意：**&#x63D0;交前请核对。' },
  { name: 'v05-cjk-italic-mid-word', doc: doc(p(t('这是'), t('强调', 'italic'), t('内容'))), handWritten: '这是*强调*内容' },
  { name: 'v06-paragraph-starting-with-hash', doc: doc(p(t('# not a heading'))), handWritten: '\\# not a heading' },
  { name: 'v07-paragraph-starting-with-number-dot', doc: doc(p(t('1. not a list'))), handWritten: '1\\. not a list' },
  { name: 'v08-paragraph-starting-with-dash', doc: doc(p(t('- not a list'))), handWritten: '\\- not a list' },
  { name: 'v09-paragraph-starting-with-quote-mark', doc: doc(p(t('> not a quote'))), handWritten: '\\> not a quote' },
  { name: 'v10-hard-break-then-dashes', doc: doc(p(t('Title'), br, t('---'))), handWritten: 'Title\\\n\\---' },
  { name: 'v11-hard-break-then-equals', doc: doc(p(t('Title'), br, t('==='))), handWritten: 'Title\\\n\\===' },
  { name: 'v12-literal-asterisks-underscores', doc: doc(p(t('2*3*4 and snake_case_name'))), handWritten: '2\\*3\\*4 and snake\\_case\\_name' },
  { name: 'v13-code-block-holding-a-fence', doc: doc(code('md', '```js\nx();\n```')), handWritten: '````md\n```js\nx();\n```\n````' },
  { name: 'v14-inline-code-with-backtick', doc: doc(p(t('Use '), t('a`b', 'code'), t(' here.'))), handWritten: 'Use ``a`b`` here.' },
  { name: 'v15-heading-ending-in-hash', doc: doc(h(2, t('C #')), p(t('Text.'))), handWritten: '## C \\#\n\nText.' },
  {
    name: 'v16-table-cell-with-pipe',
    doc: doc({ type: 'table', content: [row(cell('tableHeader', t('Expr')), cell('tableHeader', t('Means'))), row(cell('tableCell', t('a|b')), cell('tableCell', t('either')))] }),
    handWritten: '| Expr | Means |\n| --- | --- |\n| a\\|b | either |',
  },
  { name: 'v17-empty-paragraph-between', doc: doc(p(t('One.')), p(), p(t('Two.'))), handWritten: 'One.\n\nTwo.' },
  { name: 'v18-two-adjacent-bullet-lists', doc: doc(ul(li(p(t('a')))), ul(li(p(t('b'))))), handWritten: '- a\n\n* b' },
  { name: 'v19-link-with-parentheses', doc: doc(p(link('维基', 'https://example.com/a_(b)'))), handWritten: '[维基](https://example.com/a_\\(b\\))' },
  { name: 'v20-heading-with-bold', doc: doc(h(2, t('重要', 'bold'), t('通知')), p(t('正文。'))), handWritten: '## **重要**通知\n\n正文。' },
  { name: 'v21-ordered-list-from-three', doc: doc(ol(3, li(p(t('三'))), li(p(t('四'))))), handWritten: '3. 三\n4. 四' },
  { name: 'v22-paragraph-starting-with-plus', doc: doc(p(t('+ not a list'))), handWritten: '\\+ not a list' },
  { name: 'v23-paragraph-with-leading-spaces', doc: doc(p(t('    indented words'))), handWritten: 'indented words' },
  { name: 'v24-bold-with-inner-spaces', doc: doc(p(t('前'), t(' 粗体 ', 'bold'), t('后'))), handWritten: '前 **粗体** 后' },
  { name: 'v25-pipe-rows-in-a-paragraph', doc: doc(p(t('| a | b |'), br, t('| --- | --- |'))), handWritten: '\\| a | b |\\\n\\| --- | --- |' },
  { name: 'v26-heading-text-starting-with-hash', doc: doc(h(2, t('#hashtag'))), handWritten: '## #hashtag' },
  // Typed text that reads as markup: a tag the face would drop, a character reference it would decode.
  { name: 'v27-typed-angle-brackets', doc: doc(p(t('Wrap it in <b> tags.'))), handWritten: 'Wrap it in &lt;b&gt; tags.' },
  { name: 'v28-typed-character-reference', doc: doc(p(t('Write &copy; for the sign.'))), handWritten: 'Write &amp;copy; for the sign.' },
  { name: 'v29-loose-list-stays-loose', doc: doc({ type: 'bulletList', attrs: { tight: false }, content: [li(p(t('a'))), li(p(t('b')))] }), handWritten: '- a\n\n- b' },
];
