// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0160 D3, "The body"] The outline reader: which lines and elements are
 * headings, that reading them costs time in proportion to the body, and that
 * the outline it lists is bounded whatever the body holds.
 */

import { describe, expect, it } from 'vitest';
import {
  RECORD_CONTEXT_BODY_MAX_CHARS,
  RECORD_CONTEXT_OUTLINE_MAX_ENTRIES,
  boundedOutline,
  headingsOf,
  sectionOf,
} from '../body-outline.js';

const outline = (text: string, html = false) => headingsOf(text, html).map((h) => [h.level, h.heading, h.anchor]);

describe('[ADR-0160 D3] Markdown headings', () => {
  it('reads ATX headings outside fences, with closing hashes and blanks trimmed', () => {
    const text = ['# Scope', 'intro', '## Terms ##  ', '```', '# not a heading', '```', '###\tExclusions', '#no-space', '####### seven'].join('\n');
    expect(outline(text)).toEqual([
      [1, 'Scope', 'scope'],
      [2, 'Terms', 'terms'],
      [3, 'Exclusions', 'exclusions'],
    ]);
  });

  it('numbers a repeated anchor and reads CRLF lines', () => {
    expect(outline('# Notes\r\nx\r\n# Notes\r\n')).toEqual([
      [1, 'Notes', 'notes'],
      [1, 'Notes', 'notes-2'],
    ]);
  });

  it('a section runs to the next heading of the same or a higher level', () => {
    const text = '# A\none\n## B\ntwo\n# C\nthree';
    expect(sectionOf(text, headingsOf(text, false), 'a')).toBe('# A\none\n## B\ntwo\n');
    expect(sectionOf(text, headingsOf(text, false), 'b')).toBe('## B\ntwo\n');
  });
});

describe('[ADR-0160 D3] HTML headings', () => {
  it('reads h1–h6 elements, any case, with attributes, inner tags and entities', () => {
    const html = '<p>x</p><H2 class="t">Terms &amp; <b>scope</b></H2 ><h7>no</h7><hr><h3>Ex&lt;clusions</h3>';
    expect(outline(html, true)).toEqual([
      [2, 'Terms & scope', 'terms-scope'],
      [3, 'Ex<clusions', 'ex-clusions'],
    ]);
  });

  it('an opener with no closer of its level is skipped, and later headings still read', () => {
    expect(outline('<h2>open<h1>Done</h1>', true)).toEqual([[1, 'Done', 'done']]);
  });

  it('a stray `<` inside a heading is kept as text', () => {
    expect(outline('<h1>a < b</h1>', true)).toEqual([[1, 'a < b', 'a-b']]);
  });
});

describe('[ADR-0160 D3] outline parsing is linear in body length', () => {
  /**
   * Milliseconds per read of the outline of `text`: the reader is run back to
   * back until at least `SAMPLE_MS` have passed, and the elapsed time is split
   * over the reads. One read of a small body takes well under a millisecond,
   * so it is never timed alone; and a sample shorter than a few scheduler
   * slices reads whether the process was descheduled, not how fast it reads.
   */
  const SAMPLE_MS = 10;
  const perRead = (text: string, html: boolean): number => {
    let reads = 0;
    const t0 = performance.now();
    let elapsed = 0;
    do {
      headingsOf(text, html);
      reads++;
      elapsed = performance.now() - t0;
    } while (elapsed < SAMPLE_MS);
    return elapsed / reads;
  };

  /**
   * How much longer a read of `large` takes than a read of `small`, and the
   * fastest read of `large`. Both are read once untimed (warm-up), then in
   * alternating pairs, so whatever else the machine runs falls on both halves
   * of a pair alike; the median pair ratio is the verdict, so a pair that a
   * burst of load lands on one half of moves nothing.
   */
  const ROUNDS = 7;
  const scaling = (small: string, large: string, html: boolean): { ratio: number; large: number } => {
    perRead(small, html);
    perRead(large, html);
    const ratios: number[] = [];
    let fastestLarge = Infinity;
    for (let i = 0; i < ROUNDS; i++) {
      const s = perRead(small, html);
      const l = perRead(large, html);
      ratios.push(l / s);
      fastestLarge = Math.min(fastestLarge, l);
    }
    ratios.sort((a, b) => a - b);
    return { ratio: ratios[ROUNDS >> 1], large: fastestLarge };
  };

  // Shapes that make a backtracking reader super-linear: long blank runs
  // inside a heading line, and many openers that never close. Each is read at
  // two sizes ten times apart: a linear reader takes about ten times as long
  // on the large one, a quadratic one about a hundred, and the bound sits
  // between them. Both sizes are past the size at which the engine allocates a
  // string's lowercased copy apart from small objects: across that line a
  // linear reader read up to twenty-five times slower at ten times the size,
  // too close to the bound. The large one also stays well inside any
  // interactive budget.
  const shapes: Array<[string, (n: number) => string, boolean]> = [
    ['blank run in a heading line', (n) => `# a${' \t'.repeat(n)}x`, false],
    ['many heading lines of blanks', (n) => `# a${' '.repeat(200)}x\n`.repeat(n / 200), false],
    ['unclosed openers', (n) => '<h1>'.repeat(n / 4), true],
    ['openers without a tag end', (n) => '<h1 '.repeat(n / 4), true],
    ['unclosed tags inside a heading', (n) => `<h2>${'<'.repeat(n)}</h2>`, true],
  ];

  for (const [name, make, html] of shapes) {
    it(name, () => {
      const { ratio, large } = scaling(make(200_000), make(2_000_000), html);
      expect(large).toBeLessThan(500);
      expect(ratio).toBeLessThan(40);
    });
  }
});

describe('[ADR-0160 D3] the outline is bounded whatever the body holds', () => {
  const md = (lines: string[]) => headingsOf(lines.join('\nbody text\n'), false);
  /** The outline bound's two constants hold for `outline`. */
  const assertBounded = (outline: unknown[]) => {
    expect(outline.length).toBeLessThanOrEqual(RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    expect(JSON.stringify(outline).length).toBeLessThanOrEqual(RECORD_CONTEXT_BODY_MAX_CHARS);
  };

  it('an outline within the cap lists every heading and leaves none out', () => {
    const headings = md(['# Scope', '## Terms', '# Claims']);
    expect(boundedOutline(headings)).toEqual({
      outline: [
        { anchor: 'scope', heading: 'Scope', level: 1 },
        { anchor: 'terms', heading: 'Terms', level: 2 },
        { anchor: 'claims', heading: 'Claims', level: 1 },
      ],
      omitted: 0,
    });
  });

  it('a body of many short headings is cut at the entry cap, in body order, and counts what it left out', () => {
    const headings = md(Array.from({ length: 300 }, (_, i) => `## Clause ${i + 1}`));
    const { outline, omitted } = boundedOutline(headings);
    expect(outline).toHaveLength(RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    expect(omitted).toBe(300 - RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    expect(outline.map((h) => h.anchor)).toEqual(headings.slice(0, RECORD_CONTEXT_OUTLINE_MAX_ENTRIES).map((h) => h.anchor));
    assertBounded(outline);
  });

  it('a cut leaves out the deepest headings first, and lists what it keeps in body order', () => {
    const lines: string[] = [];
    for (let a = 1; a <= 10; a++) {
      lines.push(`# Part ${a}`);
      for (let b = 1; b <= 20; b++) lines.push(`## Part ${a} clause ${b}`);
    }
    const headings = md(lines);
    const { outline, omitted } = boundedOutline(headings);
    expect(outline).toHaveLength(RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    expect(omitted).toBe(210 - RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    // Every top-level part is listed; the level-2 slots go to the first clauses in body order.
    expect(outline.filter((h) => h.level === 1)).toHaveLength(10);
    const keptClauses = headings.filter((h) => h.level === 2).slice(0, RECORD_CONTEXT_OUTLINE_MAX_ENTRIES - 10);
    const expected = headings.filter((h) => h.level === 1 || keptClauses.includes(h));
    expect(outline.map((h) => h.anchor)).toEqual(expected.map((h) => h.anchor));
    assertBounded(outline);
  });

  it('long headings are held to the character bound before the entry cap', () => {
    const headings = md(Array.from({ length: 40 }, (_, i) => `# ${'Long heading '.repeat(25)}${i}`));
    const { outline, omitted } = boundedOutline(headings);
    expect(outline.length).toBeGreaterThan(0);
    expect(outline.length).toBeLessThan(40);
    expect(omitted).toBe(40 - outline.length);
    assertBounded(outline);
  });

  it('a heading too long to list within the bound is left out, never carried past it', () => {
    const headings = md([`# ${'x'.repeat(RECORD_CONTEXT_BODY_MAX_CHARS)}`]);
    expect(boundedOutline(headings)).toEqual({ outline: [], omitted: 1, unlistable: 1 });
  });

  it('a listed anchor is the one the reader gave, cut or not', () => {
    const headings = md(Array.from({ length: 100 }, () => '## Notes'));
    const { outline } = boundedOutline(headings);
    expect(outline.map((h) => h.anchor)).toEqual(['notes', ...Array.from({ length: 79 }, (_, i) => `notes-${i + 2}`)]);
  });
});

describe('[ADR-0160 D3] the outline comes in pages that list every heading', () => {
  const md = (lines: string[]) => headingsOf(lines.join('\nbody text\n'), false);
  /** Every page from the first, following `next`, each held to both bounds. */
  const pagesOf = (headings: ReturnType<typeof md>) => {
    const pages: Array<ReturnType<typeof boundedOutline>['outline']> = [];
    let from: number | undefined = 0;
    // Bounded, so pages that never advance fail here rather than loop.
    while (from !== undefined && pages.length <= headings.length) {
      const page = boundedOutline(headings, from);
      expect(page.outline.length).toBeGreaterThan(0);
      expect(page.outline.length).toBeLessThanOrEqual(RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
      expect(JSON.stringify(page.outline).length).toBeLessThanOrEqual(RECORD_CONTEXT_BODY_MAX_CHARS);
      expect(page.omitted).toBe(headings.length - page.outline.length);
      pages.push(page.outline);
      from = page.next;
    }
    return pages;
  };

  it('a flat body\'s pages are runs of it in body order, and together list every heading once', () => {
    const headings = md(Array.from({ length: 300 }, (_, i) => `## Clause ${i + 1}`));
    const pages = pagesOf(headings);
    expect(pages.map((p) => p.length)).toEqual([80, 80, 80, 60]);
    expect(pages.flat().map((h) => h.anchor)).toEqual(headings.map((h) => h.anchor));
    expect(boundedOutline(headings, 80).next).toBe(160);
    expect(boundedOutline(headings, 240)).not.toHaveProperty('next');
  });

  it('a nested body\'s first page is its top levels, and later pages list the deeper headings left out', () => {
    const lines: string[] = [];
    for (let a = 1; a <= 10; a++) {
      lines.push(`# Part ${a}`);
      for (let b = 1; b <= 20; b++) lines.push(`## Part ${a} clause ${b}`);
    }
    const headings = md(lines);
    const pages = pagesOf(headings);
    expect(pages[0].filter((h) => h.level === 1)).toHaveLength(10);
    expect(pages.slice(1).flat().every((h) => h.level === 2)).toBe(true);
    const listed = pages.flat().map((h) => h.anchor);
    expect(new Set(listed).size).toBe(headings.length);
    expect([...listed].sort()).toEqual(headings.map((h) => h.anchor).sort());
    // Each page lists its headings in body order.
    for (const page of pages) {
      const at = page.map((h) => headings.findIndex((x) => x.anchor === h.anchor));
      expect(at).toEqual([...at].sort((x, y) => x - y));
    }
  });

  it('a page is held to the character bound before the entry cap, and the next page starts where it stopped', () => {
    const headings = md(Array.from({ length: 40 }, (_, i) => `# ${'Long heading '.repeat(25)}${i}`));
    const first = boundedOutline(headings);
    expect(first.next).toBe(first.outline.length);
    expect(pagesOf(headings).flat().map((h) => h.anchor)).toEqual(headings.map((h) => h.anchor));
  });

  it('a heading too long to list by itself is on no page, counted, and never empties a page the others fit on', () => {
    // The shallowest heading, first in the order the pages run in, is the one too long to list.
    const headings = md([`# ${'x'.repeat(RECORD_CONTEXT_BODY_MAX_CHARS)}`, ...Array.from({ length: 100 }, (_, i) => `## Clause ${i + 1}`)]);
    const first = boundedOutline(headings);
    expect(first.outline).toHaveLength(RECORD_CONTEXT_OUTLINE_MAX_ENTRIES);
    expect(first.outline[0]).toEqual({ anchor: 'clause-1', heading: 'Clause 1', level: 2 });
    expect(first).toMatchObject({ omitted: 101 - RECORD_CONTEXT_OUTLINE_MAX_ENTRIES, next: 81, unlistable: 1 });
    const last = boundedOutline(headings, 81);
    expect(last.outline.map((h) => h.anchor)).toEqual(headings.slice(81).map((h) => h.anchor));
    expect(last).not.toHaveProperty('next');
    expect(last.unlistable).toBe(1);
  });
});
