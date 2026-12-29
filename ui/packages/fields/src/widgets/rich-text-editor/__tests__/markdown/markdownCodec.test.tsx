/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The `markdown` field's codec (objectstack#40474), over the corpus in
 * `./corpus` and the visual-editor cases, judged by the markdown face's own
 * pipeline (`./markdownReadings.ts`), never by the codec:
 *
 *   - acceptance 3, the pre-check: every fallback document opens as source,
 *     for its class's reason; no in-subset document is refused except the
 *     exact list below;
 *   - acceptance 1's precondition: every document the pre-check opens
 *     visually draws the same after a round trip (an unedited save writes the
 *     stored bytes; `MarkdownEditor.test.tsx` holds that half);
 *   - acceptance 2, a one-character edit in every block kind: the rest draws
 *     the same, heading count and levels unchanged;
 *   - acceptance 4 / card item 9, ATX only: no output draws a Setext heading;
 *   - the CJK emphasis cases, and every visual-editor case draws what the
 *     hand-written Markdown draws.
 */

import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/react';
import { outOfSubset, parseMarkdown, pastedMarkdown, readMarkdownValue, serializeMarkdown, serializeMarkdownJSON } from '../../markdownCodec';
import {
  drawnHeadings,
  drawnSignature,
  EDIT_CHARACTER,
  editSites,
  insertCharacter,
  isOneInsertion,
  MARK_TAGS,
  markTypes,
  readCorpus,
  VISUAL_CASES,
} from './markdownReadings';

const corpus = await readCorpus();
const inSubset = corpus.filter((d) => d.group !== 'fallback');

/**
 * In-subset documents that open in source mode, each for a reason the editor
 * cannot hold. `en-02`: bold around inline code; the editor's code mark takes
 * no other mark (shared with `richtext`), so the parse would drop the bold.
 */
const IN_SUBSET_SOURCE = ['en-02-inline-marks'];

/** The fallback class a fallback document's name starts with, and the reasons that class may give. */
const FALLBACK_REASONS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['image-', ['an image', 'a link reference definition']],
  ['task-list-', ['a task list']],
  ['html-', ['raw HTML']],
  ['footnote-', ['a footnote']],
  ['frontmatter-', ['frontmatter']],
  ['math-', ['math']],
];

const levels = (value: string) => drawnHeadings(value).map((h) => h.level).join(',');
const atxOnly = (value: string) => drawnHeadings(value).every((h) => h.style === 'atx');

describe('markdown codec: the corpus (objectstack#40474)', () => {
  it('holds the template articles, at least 20 English and 20 Chinese documents, and every fallback class', () => {
    const count = (group: string) => corpus.filter((d) => d.group === group).length;
    expect(count('template')).toBeGreaterThan(0);
    expect(count('en')).toBeGreaterThanOrEqual(20);
    expect(count('zh')).toBeGreaterThanOrEqual(20);
    for (const [prefix] of FALLBACK_REASONS) expect(corpus.some((d) => d.group === 'fallback' && d.name.startsWith(prefix)), prefix).toBe(true);
  });

  it('the pre-check opens every fallback document as source, for the reason its class names', () => {
    for (const d of corpus.filter((x) => x.group === 'fallback')) {
      const reading = readMarkdownValue(d.source);
      const reasons = FALLBACK_REASONS.find(([prefix]) => d.name.startsWith(prefix))?.[1] ?? [];
      expect(reading.mode, d.name).toBe('source');
      expect(reasons, `${d.name} → ${outOfSubset(d.source)}`).toContain(outOfSubset(d.source));
    }
  });

  it('the in-subset documents that open as source are exactly the known list', () => {
    expect(inSubset.filter((d) => readMarkdownValue(d.source).mode === 'source').map((d) => d.name)).toEqual(IN_SUBSET_SOURCE);
  });

  it('every document that opens visually draws the same after a round trip, with ATX headings only', () => {
    for (const d of inSubset) {
      const reading = readMarkdownValue(d.source);
      if (reading.mode !== 'visual') continue;
      const written = serializeMarkdown(reading.doc);
      expect(drawnSignature(written), d.name).toBe(drawnSignature(d.source));
      expect(atxOnly(written), d.name).toBe(true);
    }
  });

  it('a one-character edit in every block kind changes only that spot: headings unchanged, ATX only', () => {
    let edits = 0;
    for (const d of inSubset) {
      const reading = readMarkdownValue(d.source);
      if (reading.mode !== 'visual') continue;
      const json = reading.doc.toJSON() as JSONContent;
      const before = drawnSignature(d.source);
      for (const site of editSites(json)) {
        const edited = serializeMarkdownJSON(insertCharacter(json, site, EDIT_CHARACTER));
        const label = `${d.name} @ ${site.block}`;
        expect(isOneInsertion(before, drawnSignature(edited), EDIT_CHARACTER), label).toBe(true);
        expect(levels(edited), label).toBe(levels(d.source));
        expect(atxOnly(edited), label).toBe(true);
        edits++;
      }
    }
    expect(edits).toBeGreaterThan(inSubset.length);
  });

  it('a Setext source is written back as ATX on its first edit, its sections kept', () => {
    const setext = corpus.find((d) => d.name === 'en-12-setext-headings')!;
    expect(drawnHeadings(setext.source).some((h) => h.style === 'setext')).toBe(true);
    const written = serializeMarkdown(parseMarkdown(setext.source));
    expect(atxOnly(written)).toBe(true);
    expect(written).toMatch(/^# /m);
    expect(levels(written)).toBe(levels(setext.source));
  });
});

describe('markdown codec: documents written in the visual editor (objectstack#40474)', () => {
  // A reference the face does not draw as intended would grade a correct
  // serializer as wrong and a mark-dropping one as right.
  it('each hand-written reference draws every mark its document holds', () => {
    for (const visual of VISUAL_CASES) {
      const drawn = drawnSignature(visual.handWritten);
      for (const mark of markTypes(visual.doc)) expect(drawn, `${visual.name}: ${mark}`).toContain(`<${MARK_TAGS[mark]}`);
      expect(drawn, visual.name).not.toMatch(/\*\*|~~/);
    }
  });

  it.each(VISUAL_CASES.map((v) => [v.name, v] as const))('%s draws what the hand-written Markdown draws, ATX only', (_name, visual) => {
    const written = serializeMarkdownJSON(visual.doc);
    expect(drawnSignature(written)).toBe(drawnSignature(visual.handWritten));
    expect(drawnHeadings(written).map((h) => [h.level, h.text])).toEqual(drawnHeadings(visual.handWritten).map((h) => [h.level, h.text]));
    expect(atxOnly(written)).toBe(true);
  });

  it('a hard break before an underline writes no Setext heading (card item 9)', () => {
    for (const name of ['v10-hard-break-then-dashes', 'v11-hard-break-then-equals']) {
      const written = serializeMarkdownJSON(VISUAL_CASES.find((v) => v.name === name)!.doc);
      expect(drawnHeadings(written), name).toEqual([]);
    }
  });

  it('Chinese bold before a full-width colon or quote is written with a character reference, not drawn asterisks', () => {
    const written = serializeMarkdownJSON(VISUAL_CASES.find((v) => v.name === 'v04-cjk-bold-ending-in-colon-then-cjk')!.doc);
    expect(written).toBe('**注意：**&#x63D0;交前请核对。');
    expect(serializeMarkdownJSON(VISUAL_CASES.find((v) => v.name === 'v02-cjk-bold-before-fullwidth-comma')!.doc)).toBe('请阅读**中文**，再继续。');
  });

  it('writes the canonical style: ATX, `-` bullets, fenced code, an unwrapped paragraph', () => {
    const written = serializeMarkdown(parseMarkdown('Title\n=====\n\n* one\n* two\n\nwrapped\nline\n\n    code'));
    expect(written).toBe('# Title\n\n- one\n- two\n\nwrapped line\n\n```\ncode\n```');
  });
});

describe('markdown codec: pasted plain text (objectstack#40474)', () => {
  it('text that reads as Markdown parses as Markdown', () => {
    const json = pastedMarkdown('## Steps\n\n- **one**\n- two\n\n| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(json?.content?.map((node) => node.type)).toEqual(['heading', 'bulletList', 'table']);
  });

  it.each([
    ['prose', 'Just a sentence, with 2 * 3 in it.'],
    ['out of the subset', '- [ ] a task'],
  ])('%s is left to the plain paste', (_label, text) => {
    expect(pastedMarkdown(text)).toBeNull();
  });
});
