/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The spike's measurement over the corpus (objectstack#40474, step 1): one
 * reading per document, taken by `markdownSpike.spike.test.tsx` and, when
 * `OS_MARKDOWN_SPIKE_DUMP` names a file, written there for the splitter
 * comparison and the card report.
 */

import type { JSONContent } from '@tiptap/react';
import {
  drawnHeadings,
  drawnSignature,
  editSites,
  insertCharacter,
  isOneInsertion,
  nodeApi,
  outOfSubset,
  type DrawnHeading,
  type MarkdownCodec,
} from './markdownSpike.js';

/** The corpus groups: the template articles, the written English and Chinese documents, and the fallback cases. */
export const CORPUS_GROUPS = ['template', 'en', 'zh', 'fallback'] as const;
export type CorpusGroup = (typeof CORPUS_GROUPS)[number];

export interface CorpusDocument {
  group: CorpusGroup;
  name: string;
  source: string;
}

/**
 * The corpus files' extension. Not `.md`: the documentation link gate
 * (`ui/scripts/check-doc-links.mjs`) reads every `.md` under `packages/*` as
 * documentation, and these are fixtures, Setext headings and raw HTML on
 * purpose.
 */
export const CORPUS_EXTENSION = '.markdown';

/** Every corpus document, byte for byte as committed. */
export async function readCorpus(): Promise<CorpusDocument[]> {
  const node = await nodeApi();
  const here = node.dirname(node.fileURLToPath(import.meta.url));
  const out: CorpusDocument[] = [];
  for (const group of CORPUS_GROUPS) {
    const dir = node.join(here, 'corpus', group);
    for (const file of node.readdirSync(dir).filter((name) => name.endsWith(CORPUS_EXTENSION)).sort()) {
      out.push({ group, name: file.slice(0, -CORPUS_EXTENSION.length), source: node.readFileSync(node.join(dir, file), 'utf8') });
    }
  }
  return out;
}

/** The character a one-character edit inserts: a letter no corpus document holds, never Markdown syntax. */
export const EDIT_CHARACTER = 'Ж';

export interface EditReading {
  block: string;
  output: string;
  /** The re-parsed document draws the original plus exactly the inserted character. */
  restEquivalent: boolean;
  /** Heading count and levels unchanged. */
  headingsUnchanged: boolean;
  /** No Setext heading in the output. */
  atxOnly: boolean;
}

export interface DocumentReading {
  group: CorpusGroup;
  name: string;
  source: string;
  /** Why the pre-check sends it to source, or `null`. */
  fallbackReason: string | null;
  /** The codec threw on parse or serialize. */
  error: string | null;
  /** Why the editor's schema refuses the parsed document, or `null` (a reading: TipTap loads it anyway). */
  schemaRefusal: string | null;
  output: string;
  byteIdentical: boolean;
  /** Byte-identical after trimming trailing whitespace at the end of the document only. */
  identicalButFinalNewline: boolean;
  /** Draws the same document (strict: tight and loose lists differ). */
  drawnEqual: boolean;
  /** Draws the same document once list-item paragraph wrappers are ignored. */
  drawnEqualIgnoringLooseness: boolean;
  /** `parse(serialize(parse(src)))` equals `parse(src)`: the codec is stable on its own output. */
  modelStable: boolean;
  headingsBefore: DrawnHeading[];
  headingsAfter: DrawnHeading[];
  atxOnly: boolean;
  edits: EditReading[];
}

function headingKey(headings: readonly DrawnHeading[]): string {
  return headings.map((h) => h.level).join(',');
}

/** Read one document through the codec. */
export function measureDocument(doc: CorpusDocument, codec: MarkdownCodec): DocumentReading {
  const fallbackReason = outOfSubset(doc.source, codec);
  const headingsBefore = drawnHeadings(doc.source);
  const base: DocumentReading = {
    group: doc.group,
    name: doc.name,
    source: doc.source,
    fallbackReason,
    error: null,
    schemaRefusal: null,
    output: '',
    byteIdentical: false,
    identicalButFinalNewline: false,
    drawnEqual: false,
    drawnEqualIgnoringLooseness: false,
    modelStable: false,
    headingsBefore,
    headingsAfter: [],
    atxOnly: false,
    edits: [],
  };
  let parsed: JSONContent;
  try {
    parsed = codec.parse(doc.source);
    base.output = codec.serialize(parsed);
  } catch (error) {
    return { ...base, error: String(error) };
  }
  const output = base.output;
  const before = drawnSignature(doc.source);
  const headingsAfter = drawnHeadings(output);
  const reading: DocumentReading = {
    ...base,
    schemaRefusal: codec.schemaRefusal(parsed),
    byteIdentical: output === doc.source,
    identicalButFinalNewline: output.replace(/\s+$/, '') === doc.source.replace(/\s+$/, ''),
    drawnEqual: drawnSignature(output) === before,
    drawnEqualIgnoringLooseness:
      drawnSignature(output, { ignoreListItemParagraphs: true }) === drawnSignature(doc.source, { ignoreListItemParagraphs: true }),
    modelStable: JSON.stringify(codec.parse(output)) === JSON.stringify(parsed),
    headingsAfter,
    atxOnly: headingsAfter.every((h) => h.style === 'atx'),
  };
  for (const site of editSites(parsed)) {
    const edited = codec.serialize(insertCharacter(parsed, site, EDIT_CHARACTER));
    const editedHeadings = drawnHeadings(edited);
    reading.edits.push({
      block: site.block,
      output: edited,
      restEquivalent: isOneInsertion(before, drawnSignature(edited), EDIT_CHARACTER),
      headingsUnchanged: headingKey(editedHeadings) === headingKey(headingsBefore),
      atxOnly: editedHeadings.every((h) => h.style === 'atx'),
    });
  }
  return reading;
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
 * its output draws what the hand-written Markdown draws, with the same
 * headings, all ATX.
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
];

export interface VisualReading {
  name: string;
  output: string;
  handWritten: string;
  drawnEqual: boolean;
  headingsEqual: boolean;
  atxOnly: boolean;
}

/** Serialize one visual case and judge it against its hand-written Markdown. */
export function measureVisualCase(visual: VisualCase, codec: MarkdownCodec): VisualReading {
  const output = codec.serialize(visual.doc);
  const headings = drawnHeadings(output);
  const expected = drawnHeadings(visual.handWritten);
  return {
    name: visual.name,
    output,
    handWritten: visual.handWritten,
    drawnEqual: drawnSignature(output) === drawnSignature(visual.handWritten),
    headingsEqual: JSON.stringify(headings.map((x) => [x.level, x.text])) === JSON.stringify(expected.map((x) => [x.level, x.text])),
    atxOnly: headings.every((x) => x.style === 'atx'),
  };
}
