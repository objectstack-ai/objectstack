/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The serializer spike for the `markdown` field's visual editor
 * (objectstack#40474, card item 11), measured over the corpus in `./corpus`:
 * the starter template's sample articles (the `body` of each record in
 * `examples/app-starter/src/data/articles.ts`, which the blank template in
 * create-objectstack carries byte for byte), 23 English and 23 Chinese
 * documents inside the visual subset (card item 6), and 15 documents that
 * must open as source (card item 7).
 *
 * Each candidate codec is measured only when its packages resolve; neither is
 * a dependency of `@object-ui/fields` yet, so on a checkout without them every
 * codec case here is SKIPPED, not passed; only the corpus and reference pins
 * run. Install them in a worktree to run it:
 *
 *   pnpm --filter @object-ui/fields add @tiptap/markdown@3.35.1 @tiptap/extension-table@3.35.1
 *   pnpm --filter @object-ui/fields add prosemirror-markdown@1.14.1 markdown-it@14.3.3
 *
 * Set `OS_MARKDOWN_SPIKE_DUMP=<path prefix>` to write every reading to
 * `<prefix>-<codec>.json`.
 *
 * What is pinned:
 *   - the pre-check sends every fallback document to source, and no document
 *     inside the subset;
 *   - every document that would open in the visual editor (pre-check clear
 *     and drawn the same after a round trip) survives a one-character edit
 *     in every block kind it has: the rest draws the same, heading count and
 *     levels unchanged, all headings ATX;
 *   - the documents and visual-editor cases each codec does NOT carry today,
 *     as exact lists, so a fix in the build round turns a case green here and
 *     the list shrinks in the same change.
 */

import { describe, expect, it } from 'vitest';
import { loadTiptapMarkdownCodec, nodeApi, type MarkdownCodec } from './markdownSpike';
import { drawnSignature } from './markdownSpike';
import { MARK_TAGS, markTypes, measureDocument, measureVisualCase, readCorpus, VISUAL_CASES, type DocumentReading } from './markdownSpikeMeasure';
import { loadProsemirrorMarkdownCodec } from './prosemirrorMarkdownCodec';

interface Expectation {
  key: string;
  codec: MarkdownCodec | null;
  /** In-subset documents whose round trip draws differently, so the pre-check opens them as source. */
  sourceAfterRoundTrip: readonly string[];
  /** Visual-editor cases whose serialized Markdown draws something other than the hand-written Markdown. */
  visualMisdrawn: readonly string[];
  /** Visual-editor cases whose serialized Markdown draws a Setext heading. */
  visualSetext: readonly string[];
  /** In-subset documents whose parsed JSON the editor's schema refuses (`Node.check`). */
  schemaRefused: readonly string[];
}

const EXPECTATIONS: Expectation[] = [
  {
    key: 'tiptap-markdown',
    codec: await loadTiptapMarkdownCodec(),
    sourceAfterRoundTrip: [
      'en-05-code-blocks', 'en-11-style-variants', 'en-16-escapes', 'en-17-loose-list', 'en-18-list-with-code',
      'en-21-ordered-variants', 'en-22-emphasis-edges', 'zh-22-ordered-start', 'zh-23-escapes',
    ],
    visualMisdrawn: [
      'v03-cjk-bold-around-quotes-then-cjk', 'v04-cjk-bold-ending-in-colon-then-cjk', 'v06-paragraph-starting-with-hash',
      'v07-paragraph-starting-with-number-dot', 'v08-paragraph-starting-with-dash', 'v10-hard-break-then-dashes',
      'v11-hard-break-then-equals', 'v13-code-block-holding-a-fence', 'v15-heading-ending-in-hash',
      'v18-two-adjacent-bullet-lists', 'v22-paragraph-starting-with-plus', 'v23-paragraph-with-leading-spaces',
      'v25-pipe-rows-in-a-paragraph',
    ],
    visualSetext: ['v10-hard-break-then-dashes', 'v11-hard-break-then-equals'],
    // Bold around inline code: TipTap's code mark excludes every other mark,
    // and this codec hands the editor the pair anyway.
    schemaRefused: ['en-02-inline-marks'],
  },
  {
    key: 'prosemirror-markdown',
    codec: await loadProsemirrorMarkdownCodec(),
    // en-02: bold around inline code, which the schema cannot hold (the parser
    // drops the bold); en-17: a loose list, which the list nodes cannot mark.
    sourceAfterRoundTrip: ['en-02-inline-marks', 'en-17-loose-list'],
    visualMisdrawn: [],
    visualSetext: [],
    schemaRefused: [],
  },
];

/** The fallback class a fallback document's name starts with, and the pre-check reason that class must give. */
const FALLBACK_REASONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['image-', ['an image', 'a link reference definition']],
  ['task-list-', ['a task list']],
  ['html-', ['raw HTML']],
  ['footnote-', ['a footnote']],
  ['frontmatter-', ['frontmatter']],
  ['math-', ['math']],
];

const node = await nodeApi();
const corpus = await readCorpus();

describe('markdown serializer spike: the corpus and the references, no codec needed (objectstack#40474)', () => {
  it('the corpus holds the template articles, at least 20 English and 20 Chinese documents, and every fallback class', () => {
    const count = (group: string) => corpus.filter((d) => d.group === group).length;
    expect(count('template')).toBeGreaterThan(0);
    expect(count('en')).toBeGreaterThanOrEqual(20);
    expect(count('zh')).toBeGreaterThanOrEqual(20);
    for (const [prefix] of FALLBACK_REASONS) {
      expect(corpus.some((d) => d.group === 'fallback' && d.name.startsWith(prefix)), prefix).toBe(true);
    }
  });

  // A reference the face does not draw as intended (raw HTML, which the face
  // drops; a delimiter CommonMark does not let flank) would grade a correct
  // serializer as wrong and a mark-dropping one as right.
  it('each hand-written reference draws every mark its document holds', () => {
    for (const visual of VISUAL_CASES) {
      const drawn = drawnSignature(visual.handWritten);
      for (const mark of markTypes(visual.doc)) expect(drawn, `${visual.name}: ${mark}`).toContain(`<${MARK_TAGS[mark]}`);
      expect(drawn, visual.name).not.toMatch(/\*\*|~~/);
    }
  });
});

const opensVisually = (r: DocumentReading) => r.group !== 'fallback' && r.fallbackReason === null && r.error === null && r.drawnEqual;

for (const expectation of EXPECTATIONS) {
  const { codec } = expectation;
  describe.skipIf(!codec)(`markdown serializer spike: ${expectation.key} (objectstack#40474)`, () => {
    if (!codec) return;
    const readings = corpus.map((doc) => measureDocument(doc, codec));
    const visual = VISUAL_CASES.map((v) => measureVisualCase(v, codec));
    const dump = node.env.OS_MARKDOWN_SPIKE_DUMP;
    if (dump) node.writeFileSync(`${dump}-${expectation.key}.json`, JSON.stringify({ codec: codec.label, readings, visual }, null, 2));

    it('the pre-check opens every fallback document as source, for the reason its class names', () => {
      for (const r of readings.filter((x) => x.group === 'fallback')) {
        const reasons = FALLBACK_REASONS.find(([prefix]) => r.name.startsWith(prefix))?.[1] ?? [];
        expect(reasons, `${r.name} → ${r.fallbackReason}`).toContain(r.fallbackReason);
      }
    });

    it('the pre-check refuses no document inside the visual subset, and the codec parses all of them', () => {
      for (const r of readings.filter((x) => x.group !== 'fallback')) {
        expect(r.fallbackReason, r.name).toBeNull();
        expect(r.error, r.name).toBeNull();
      }
    });

    it('every round trip writes ATX headings only', () => {
      for (const r of readings.filter((x) => x.group !== 'fallback')) expect(r.atxOnly, r.name).toBe(true);
    });

    it('the in-subset documents whose round trip draws differently are exactly the known list', () => {
      const misdrawn = readings.filter((r) => r.group !== 'fallback' && !r.drawnEqual).map((r) => r.name);
      expect(misdrawn).toEqual([...expectation.sourceAfterRoundTrip]);
    });

    it('a document that opens in the visual editor survives a one-character edit in every block kind it has', () => {
      const open = readings.filter(opensVisually);
      expect(open.length).toBeGreaterThan(0);
      for (const r of open) {
        expect(r.edits.length, r.name).toBeGreaterThan(0);
        for (const edit of r.edits) {
          const label = `${r.name} @ ${edit.block}`;
          expect(edit.restEquivalent, label).toBe(true);
          expect(edit.headingsUnchanged, label).toBe(true);
          expect(edit.atxOnly, label).toBe(true);
        }
      }
    });

    it('the in-subset documents the editor\'s schema refuses once parsed are exactly the known list', () => {
      const refused = readings.filter((r) => r.group !== 'fallback' && r.schemaRefusal !== null).map((r) => r.name);
      expect(refused).toEqual([...expectation.schemaRefused]);
    });

    it('the visual-editor cases the serializer does not carry are exactly the known list', () => {
      expect(visual.filter((v) => !v.drawnEqual).map((v) => v.name)).toEqual([...expectation.visualMisdrawn]);
      expect(visual.filter((v) => !v.atxOnly).map((v) => v.name)).toEqual([...expectation.visualSetext]);
    });
  });
}
