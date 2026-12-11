// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The splitter (#37098): golden files for the shapes the card names — a
 * Chinese regulation cut by chapter and article, a Markdown table, a long run
 * with no punctuation, mixed Chinese and English, 「3.2 条」 and 「400.50 元」, and
 * a Markdown heading tree — plus a seeded property test that no passage's
 * token estimate is over the budget.
 *
 * A golden file is the splitter's output for one fixture and one resolved
 * split. When the splitter is changed ON PURPOSE, regenerate them with
 * `OS_TEST_UPDATE_SPLIT_GOLDEN=1` and read the diff: every changed passage is
 * a changed passage in every index built after the change.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { estimateTokens } from '@objectstack/spec/shared';
import type { KnowledgeSplit } from '@objectstack/spec/ai';
import {
  DEFAULT_SPLIT_MAX_CHARS,
  DEFAULT_SPLIT_MIN_CHARS,
  resolveSplit,
  splitDocument,
  type ResolvedSplit,
} from '../split/index.js';
import { matchHeading } from '../split/splitter.js';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/split/${name}`, import.meta.url), 'utf8');

function chunksOf(content: string, split: ResolvedSplit) {
  const out = splitDocument({ id: 'doc', content }, split);
  if (!out.ok) throw new Error(`unexpected split failure: ${out.reason}`);
  return out.chunks;
}

const GOLDEN: Array<{ name: string; input: string; split: KnowledgeSplit; maxInputTokens?: number }> = [
  { name: 'regulation-zh.default', input: 'regulation-zh.txt', split: { strategy: 'recursive' } },
  { name: 'regulation-zh.tight', input: 'regulation-zh.txt', split: { strategy: 'recursive', maxChars: 120, minChars: 40 }, maxInputTokens: 100 },
  { name: 'table.recursive', input: 'table.md', split: { strategy: 'recursive', maxChars: 300, minChars: 100 } },
  { name: 'long-run-zh.bge-512', input: 'long-run-zh.txt', split: { strategy: 'recursive' }, maxInputTokens: 512 },
  { name: 'mixed-zh-en.tight', input: 'mixed-zh-en.txt', split: { strategy: 'recursive', maxChars: 120, minChars: 40 } },
  { name: 'headings.markdown', input: 'headings.md', split: { strategy: 'markdown', maxChars: 120, minChars: 40 } },
];

describe('splitter — golden files', () => {
  it.each(GOLDEN)('$name', ({ name, input, split, maxInputTokens }) => {
    const chunks = chunksOf(fixture(input), resolveSplit({ split, maxInputTokens }));
    const goldenUrl = new URL(`./fixtures/split/${name}.golden.json`, import.meta.url);
    if (process.env.OS_TEST_UPDATE_SPLIT_GOLDEN === '1') {
      writeFileSync(goldenUrl, `${JSON.stringify(chunks, null, 2)}\n`);
    }
    expect(chunks).toEqual(JSON.parse(readFileSync(goldenUrl, 'utf8')));
  });
});

describe('splitter — the rules the golden files pin, asserted directly', () => {
  const tight = resolveSplit({ split: { strategy: 'recursive', maxChars: 120, minChars: 40 }, maxInputTokens: 100 });

  it('keeps 「3.2 条」 and 「400.50 元」 whole: an English period ends a sentence only before whitespace', () => {
    const chunks = chunksOf(fixture('regulation-zh.txt'), tight);
    expect(chunks.some((c) => c.content.includes('第3.2 条'))).toBe(true);
    expect(chunks.some((c) => c.content.includes('400.50 元'))).toBe(true);
    for (const c of chunks) {
      expect(c.content.endsWith('3.')).toBe(false);
      expect(c.content.endsWith('400.')).toBe(false);
    }
  });

  it('cuts a regulation by article, and a chapter title leads its own chapter', () => {
    const chunks = chunksOf(fixture('regulation-zh.txt'), tight);
    for (const title of ['第一章　总则', '第二章　交通费', '第三章　住宿费']) {
      const holder = chunks.find((c) => c.content.includes(title));
      expect(holder?.content.startsWith(title)).toBe(true);
    }
    for (const article of ['第二条', '第三条', '第五条', '第六条', '第八条']) {
      expect(chunks.some((c) => c.content.startsWith(article))).toBe(true);
    }
  });

  it('never splits right after a closing quote or bracket, nor after an end mark before one', () => {
    const chunks = chunksOf(fixture('mixed-zh-en.txt'), resolveSplit({ split: { strategy: 'recursive', maxChars: 120, minChars: 40 } }));
    expect(chunks.some((c) => c.content.includes('他说：“这个限制不会截断文档。”然后'))).toBe(true);
    expect(chunks.some((c) => c.content.includes('(see the doc page.) for every adapter.'))).toBe(true);
    expect(chunks.some((c) => c.content.includes('（版本 v3.2）'))).toBe(true);
  });

  it('a table that fits is one unit; one that does not is cut between rows, each piece under the header', () => {
    const md = fixture('table.md');
    const roomy = chunksOf(md, resolveSplit({ split: { strategy: 'recursive', maxChars: 800, minChars: 0 } }));
    expect(roomy.filter((c) => c.content.includes('| City tier |'))).toHaveLength(1);
    const tightTable = chunksOf(md, resolveSplit({ split: { strategy: 'recursive', maxChars: 300, minChars: 100 } }));
    const pieces = tightTable.filter((c) => c.content.includes('| Tier') || c.content.includes('| Overseas'));
    expect(pieces.length).toBeGreaterThan(1);
    for (const p of pieces) expect(p.content.startsWith('| City tier | Lodging per night | Meals per day | Notes |\n| --- |')).toBe(true);
    // No row is cut: every body row appears whole in exactly one piece.
    for (const row of md.split('\n').filter((l) => /^\| (Tier|Overseas)/.test(l))) {
      expect(pieces.filter((p) => p.content.includes(row))).toHaveLength(1);
    }
  });

  it('a list item is never cut at a line break; an item that fits stays whole', () => {
    const text = '- first item line one\n  continues here.\n- second item\n\nAfter the list.';
    const chunks = chunksOf(text, resolveSplit({ split: { strategy: 'recursive', maxChars: 40, minChars: 0 } }));
    expect(chunks.map((c) => c.content)).toEqual([
      '- first item line one\n  continues here.',
      '- second item',
      'After the list.',
    ]);
  });

  it('a long run with no punctuation is cut by characters into even pieces within the budget', () => {
    const run = fixture('long-run-zh.txt').trim();
    const split = resolveSplit({ split: { strategy: 'recursive' }, maxInputTokens: 512 });
    const chunks = chunksOf(run, split);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.map((c) => c.content).join('')).toBe(run);
    const lengths = chunks.map((c) => c.content.length);
    expect(Math.max(...lengths) - Math.min(...lengths)).toBeLessThanOrEqual(chunks.length);
    for (const c of chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(split.maxTokens!);
  });

  it('markdown: each passage carries its heading path, embedded at its start; a fenced # is no heading', () => {
    const chunks = chunksOf(fixture('headings.md'), resolveSplit({ split: { strategy: 'markdown', maxChars: 120, minChars: 40 } }));
    const air = chunks.find((c) => c.content.includes('Economy class'));
    expect(air?.headingPath).toEqual(['Travel policy', 'Transport', 'Air']);
    expect(air?.content.startsWith('Travel policy > Transport > Air\n\n')).toBe(true);
    expect(chunks.some((c) => c.headingPath?.includes('# not a heading inside a code fence'))).toBe(false);
  });

  it("markdown: a heading with no body is named by its descendant's path, or is a passage of its own", () => {
    const chunks = chunksOf(fixture('headings.md'), resolveSplit({ split: { strategy: 'markdown', maxChars: 120, minChars: 40 } }));
    // "## Lodging" has no text, and the section after it ("## Meals") is its
    // sibling: a passage of its own, never a line of the "## Meals" passage.
    expect(chunks.filter((c) => c.headingPath?.join('/') === 'Travel policy/Lodging').map((c) => c.content))
      .toEqual(['Travel policy > Lodging']);
    const meals = chunks.find((c) => c.content.includes('daily allowance'));
    expect(meals?.headingPath).toEqual(['Travel policy', 'Meals']);
    expect(meals?.content).not.toContain('Lodging');
    // "## Transport" has no text of its own, and is its children's ancestor:
    // their paths name it, and it has no passage of its own.
    expect(chunks.filter((c) => c.headingPath?.join('/') === 'Travel policy/Transport')).toEqual([]);
    expect(chunks.some((c) => c.headingPath?.join('/') === 'Travel policy/Transport/Air')).toBe(true);
  });

  it('ids are documentId#index, in order', () => {
    const chunks = chunksOf(fixture('table.md'), resolveSplit({ split: { strategy: 'recursive', maxChars: 300, minChars: 100 } }));
    chunks.forEach((c, i) => {
      expect(c).toMatchObject({ id: `doc#${i}`, documentId: 'doc', index: i });
    });
  });
});

describe('splitter — markdown: backslash escapes in a heading', () => {
  const markdown = resolveSplit({ split: { strategy: 'markdown' } });
  const shape = (content: string) =>
    chunksOf(content, markdown).map((c) => ({ headingPath: c.headingPath, content: c.content }));

  it('a heading ending in an escaped # keeps it: `## C \\#` has the path `C #`, embedded at the passage start', () => {
    expect(shape('# Languages\n\n## C \\#\n\nA language.\n')).toEqual([
      { headingPath: ['Languages', 'C #'], content: 'Languages > C #\n\nA language.' },
    ]);
  });

  it('a run of # closes a heading only after a space or tab: `## C#` has the path `C#`', () => {
    expect(shape('# Languages\n\n## C#\n\nA language.\n\n## F# ##\n\nAnother.\n')).toEqual([
      { headingPath: ['Languages', 'C#'], content: 'Languages > C#\n\nA language.' },
      { headingPath: ['Languages', 'F#'], content: 'Languages > F#\n\nAnother.' },
    ]);
  });

  it('every heading reads its escapes the CommonMark way', () => {
    const readings: Array<[line: string, text: string]> = [
      ['## C \\#', 'C #'],
      ['## C \\# ', 'C #'],
      ['## C \\# ##', 'C #'],
      ['## C \\##', 'C ##'],
      ['# \\#', '#'],
      ['# \\# \\#', '# #'],
      ['# a \\\\#', 'a \\#'],
      ['# a \\\\\\#', 'a \\#'],
      ['# \\*not emphasis\\*', '*not emphasis*'],
      ['# 1\\. Scope', '1. Scope'],
      ['# a\\b c\\', 'a\\b c\\'],
      ['# \\中文', '\\中文'],
      ['# `a\\#` b\\#', '`a\\#` b#'],
      ['# ``a`\\_b`` \\_', '``a`\\_b`` _'],
      ['# \\`a\\_b`', '`a_b`'],
      ['# `a \\_', '`a _'],
    ];
    for (const [line, text] of readings) {
      expect({ line, text: matchHeading(line)?.text }).toEqual({ line, text });
    }
  });
});

describe('splitter — markdown: headings with no body', () => {
  const markdown = resolveSplit({ split: { strategy: 'markdown' } });
  const shape = (content: string, split: ResolvedSplit = markdown) =>
    chunksOf(content, split).map((c) => ({ headingPath: c.headingPath, content: c.content }));

  it('a parent whose children have no body: each child is a passage under its own path, never under the next chapter', () => {
    const text = [
      '## Chapter 1 General', '', '### Article 1 Alpha applies.', '', '### Article 2 Beta applies.', '',
      '## Chapter 2 Duties', '', '### Article 3', '', 'Gamma body text.', '',
    ].join('\n');
    expect(shape(text)).toEqual([
      { headingPath: ['Chapter 1 General', 'Article 1 Alpha applies.'], content: 'Chapter 1 General > Article 1 Alpha applies.' },
      { headingPath: ['Chapter 1 General', 'Article 2 Beta applies.'], content: 'Chapter 1 General > Article 2 Beta applies.' },
      { headingPath: ['Chapter 2 Duties', 'Article 3'], content: 'Chapter 2 Duties > Article 3\n\nGamma body text.' },
    ]);
  });

  it('a trailing run of sibling headings with no body: every one is a passage, not only the last', () => {
    const text = '## Article 1 Alpha applies.\n\n## Article 2 Beta applies.\n\n## Article 3 Gamma applies.\n';
    expect(shape(text)).toEqual([
      { headingPath: ['Article 1 Alpha applies.'], content: 'Article 1 Alpha applies.' },
      { headingPath: ['Article 2 Beta applies.'], content: 'Article 2 Beta applies.' },
      { headingPath: ['Article 3 Gamma applies.'], content: 'Article 3 Gamma applies.' },
    ]);
  });

  it('a heading with no body and too long for the bounds is cut by characters, never dropped', () => {
    const own = 'An article written as one very long heading line';
    const split = resolveSplit({ split: { strategy: 'markdown', maxChars: 20, minChars: 0 } });
    const chunks = chunksOf(`# Part\n\n## ${own}\n`, split);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.headingPath).toEqual(['Part', own]);
      expect(c.content.length).toBeLessThanOrEqual(20);
    }
    expect(chunks.map((c) => c.content).join('').replace(/\s+/g, '')).toBe(own.replace(/\s+/g, ''));
  });
});

describe('splitter — markdown: a section that fits is one passage', () => {
  // A paragraph of exactly `n` characters, ending in a sentence mark, with a
  // tag so the paragraphs of one text are told apart.
  const para = (tag: string, n: number): string => {
    const head = `${tag} `;
    return `${head}${'word '.repeat(Math.ceil(n / 5)).slice(0, n - head.length - 1)}.`;
  };
  const three = [para('P1', 250), para('P2', 250), para('P3', 250)];
  const sectionOf = (paras: string[]) => `## Article 1\n\n${paras.join('\n\n')}\n`;
  const shape = (content: string, split: ResolvedSplit) =>
    chunksOf(content, split).map((c) => ({ headingPath: c.headingPath, content: c.content }));

  it('three paragraphs of 250 characters under one heading, at the default minChars: one passage, prefix first', () => {
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    expect(split.minChars).toBe(DEFAULT_SPLIT_MIN_CHARS);
    expect(shape(sectionOf(three), split)).toEqual([
      { headingPath: ['Article 1'], content: `Article 1\n\n${three.join('\n\n')}` },
    ]);
  });

  it('minChars: 0 is not an opt-out: the fitting section is still one passage', () => {
    const split = resolveSplit({ split: { strategy: 'markdown', minChars: 0 } });
    expect(shape(sectionOf(three), split)).toEqual([
      { headingPath: ['Article 1'], content: `Article 1\n\n${three.join('\n\n')}` },
    ]);
  });

  it('a section that does not fit is cut exactly as before, minChars merging its pieces', () => {
    const four = [...three, para('P4', 250)];
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    expect(shape(sectionOf(four), split)).toEqual(
      four.map((p) => ({ headingPath: ['Article 1'], content: `Article 1\n\n${p}` })),
    );
    // Pieces under minChars still merge in a section that does not fit.
    const short = [para('S1', 60), para('S2', 60), para('L1', 700)];
    expect(shape(sectionOf(short), split)).toEqual([
      { headingPath: ['Article 1'], content: `Article 1\n\n${short[0]}\n\n${short[1]}` },
      { headingPath: ['Article 1'], content: `Article 1\n\n${short[2]}` },
    ]);
  });

  it('"fits" counts the heading-path prefix: exactly maxChars is one passage, one character more is cut', () => {
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    const lead = 'Article 1\n\n';
    const tail = (n: number) => para('P3', n);
    const exact = [three[0], three[1], tail(DEFAULT_SPLIT_MAX_CHARS - lead.length - 2 * 250 - 4)];
    expect(`${lead}${exact.join('\n\n')}`).toHaveLength(DEFAULT_SPLIT_MAX_CHARS);
    expect(chunksOf(sectionOf(exact), split)).toHaveLength(1);
    const over = [three[0], three[1], tail(DEFAULT_SPLIT_MAX_CHARS - lead.length - 2 * 250 - 3)];
    expect(chunksOf(sectionOf(over), split).map((c) => c.content)).toEqual(over.map((p) => `${lead}${p}`));
  });

  it('the prefix is the one withPrefix selects: a path too long falls back to the innermost heading, and that passage fits', () => {
    const long = 'Chapter with a long title '.repeat(18).trim();
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    const text = `# ${long}\n\n## Article 9\n\n${three.join('\n\n')}\n`;
    expect(shape(text, split)).toEqual([
      { headingPath: [long, 'Article 9'], content: `Article 9\n\n${three.join('\n\n')}` },
    ]);
  });

  it('a table and its note inside a fitting section are one passage', () => {
    const table = [
      '| City tier | Lodging per night | Meals per day |',
      '| --- | --- | --- |',
      '| Tier 1 | 600 | 120 |',
      '| Tier 2 | 450 | 100 |',
      '| Tier 3 | 350 | 80 |',
      '| Tier 4 | 300 | 70 |',
      '| Tier 5 | 250 | 60 |',
      '| Overseas | 900 | 200 |',
    ].join('\n');
    // Both over minChars, so before a fitting section was one passage they
    // were two.
    expect(table.length).toBeGreaterThan(DEFAULT_SPLIT_MIN_CHARS);
    const note = para('Note: amounts are per person, tax included, and', 260);
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    expect(shape(`## Lodging\n\n${table}\n\n${note}\n`, split)).toEqual([
      { headingPath: ['Lodging'], content: `Lodging\n\n${table}\n\n${note}` },
    ]);
  });

  it('the token budget counts: a section under maxChars but over the budget is still cut, each piece within it', () => {
    const split = resolveSplit({ split: { strategy: 'markdown' }, maxInputTokens: 200 });
    const whole = `Article 1\n\n${three.join('\n\n')}`;
    expect(whole.length).toBeLessThanOrEqual(split.maxChars);
    expect(estimateTokens(whole)).toBeGreaterThan(split.maxTokens!);
    const chunks = chunksOf(sectionOf(three), split);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.content.startsWith('Article 1\n\n')).toBe(true);
      expect(estimateTokens(c.content)).toBeLessThanOrEqual(split.maxTokens!);
    }
  });

  it('"fits" reads the passage as emitted: a body over the budget left after the prefix only by rounding is one passage', () => {
    // estimateTokens rounds up per text, so the prefix and the body estimate
    // one token more apart than together: body 10 + prefix 2 > budget 11,
    // while the passage they make estimates 11.
    const body = 'abcd abcd abcd abcd\n\nabcd abcd abcd abcd abcd';
    const split = resolveSplit({ split: { strategy: 'markdown' }, maxInputTokens: 14 });
    expect(split.maxTokens).toBe(11);
    expect(estimateTokens('A\n\n') + estimateTokens(body)).toBeGreaterThan(split.maxTokens!);
    expect(estimateTokens(`A\n\n${body}`)).toBe(split.maxTokens);
    expect(shape(`# A\n\n${body}\n`, split)).toEqual([{ headingPath: ['A'], content: `A\n\n${body}` }]);
  });

  it('text before the first heading that fits is one passage with no path', () => {
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    const chunks = chunksOf(`${three.join('\n\n')}\n\n## Article 1\n\nOne line.\n`, split);
    expect(chunks.map((c) => ({ headingPath: c.headingPath, content: c.content }))).toEqual([
      { headingPath: undefined, content: three.join('\n\n') },
      { headingPath: ['Article 1'], content: 'Article 1\n\nOne line.' },
    ]);
  });

  it("a parent's own text before its first child is a section of its own, one passage when it fits", () => {
    const split = resolveSplit({ split: { strategy: 'markdown' } });
    const text = `# Chapter 1\n\n${three.join('\n\n')}\n\n## Article 1\n\nOne line.\n`;
    expect(shape(text, split)).toEqual([
      { headingPath: ['Chapter 1'], content: `Chapter 1\n\n${three.join('\n\n')}` },
      { headingPath: ['Chapter 1', 'Article 1'], content: 'Chapter 1 > Article 1\n\nOne line.' },
    ]);
  });

  it('recursive is unchanged: the same paragraphs, at the default minChars, are three passages', () => {
    const split = resolveSplit({ split: { strategy: 'recursive' } });
    expect(chunksOf(three.join('\n\n'), split).map((c) => c.content)).toEqual(three);
  });
});

describe('splitter — whole', () => {
  it('one passage per document', () => {
    const text = fixture('regulation-zh.txt');
    const chunks = chunksOf(text, resolveSplit({ split: { strategy: 'whole' }, maxInputTokens: 8192 }));
    expect(chunks).toEqual([{ id: 'doc#0', documentId: 'doc', index: 0, content: text.trim() }]);
  });

  it('over the budget: a failure naming the estimate and the budget, never a truncated passage', () => {
    const text = fixture('regulation-zh.txt');
    const out = splitDocument({ id: 'doc', content: text }, resolveSplit({ split: { strategy: 'whole' }, maxInputTokens: 512 }));
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.budget).toBe(409);
    expect(out.estimate).toBe(estimateTokens(text.trim()));
    expect(out.estimate).toBeGreaterThan(409);
  });

  it('with no limit known, nothing is checked', () => {
    const text = fixture('long-run-zh.txt');
    expect(splitDocument({ id: 'doc', content: text }, resolveSplit({ split: { strategy: 'whole' } }))).toMatchObject({ ok: true });
  });

  it('an empty document has no passage, under every strategy', () => {
    for (const strategy of ['whole', 'recursive', 'markdown'] as const) {
      expect(chunksOf(' \n\n ', resolveSplit({ split: { strategy } }))).toEqual([]);
    }
  });
});

describe('resolveSplit', () => {
  it('800 / 200 / recursive when nothing is configured and no limit is known', () => {
    expect(resolveSplit({})).toEqual({ strategy: 'recursive', maxChars: DEFAULT_SPLIT_MAX_CHARS, minChars: DEFAULT_SPLIT_MIN_CHARS });
    expect(DEFAULT_SPLIT_MAX_CHARS).toBe(800);
    expect(DEFAULT_SPLIT_MIN_CHARS).toBe(200);
  });

  it("the source's maxChars wins over the settings page's chunk_target, which wins over 800", () => {
    expect(resolveSplit({ split: { strategy: 'recursive', maxChars: 300 }, chunkTarget: 500 }).maxChars).toBe(300);
    expect(resolveSplit({ split: { strategy: 'markdown' }, chunkTarget: 500 }).maxChars).toBe(500);
    expect(resolveSplit({ chunkTarget: 500 }).maxChars).toBe(500);
  });

  it('the token budget is 80% of the embedder limit, floored', () => {
    expect(resolveSplit({ maxInputTokens: 8192 }).maxTokens).toBe(6553);
    expect(resolveSplit({ maxInputTokens: 512 }).maxTokens).toBe(409);
    expect(resolveSplit({ maxInputTokens: 0 }).maxTokens).toBeUndefined();
  });

  it('a minChars above the effective maxChars reads as maxChars', () => {
    expect(resolveSplit({ split: { strategy: 'recursive', maxChars: 100, minChars: 500 } }).minChars).toBe(100);
    expect(resolveSplit({ split: { strategy: 'recursive', minChars: 900 } }).minChars).toBe(800);
  });
});

// ── Property: no passage is over the budget ───────────────────────────

/** mulberry32: a small seeded PRNG, so a failing case reproduces from its seed. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATOMS = [
  '第七条', '纳税人', '应当', '按照规定', '。', '，', '；', '？', '！', '“', '”', '「3.2 条」', '400.50 元', '（', '）',
  'the', 'embedding', 'limit', 'is', '8192', 'v3.2', 'e.g.', '.', ' ', ' ', ' ', '?', '!', ';', '(', ')', 'a1b2c3d4e5f6',
  '\n', '\n\n', '- ', '| a | b |\n', '| --- | --- |\n', '| 1 | 2 |\n', '## Heading ', '# Top\n', '```\n', 'https://example.com/a?b=c',
  '员工在出差期间应当遵守公司的各项规章制度',
];

function randomDoc(next: () => number): string {
  const n = Math.floor(next() * 400);
  let s = '';
  for (let i = 0; i < n; i++) s += ATOMS[Math.floor(next() * ATOMS.length)];
  // Now and then a long run with no break at all.
  if (next() < 0.2) s += '规章制度'.repeat(Math.floor(next() * 300));
  return s;
}

describe('splitter — property: no passage is over the budget', () => {
  it('500 seeded documents × random bounds, every strategy', () => {
    const next = rng(37098);
    for (let i = 0; i < 500; i++) {
      const content = randomDoc(next);
      const maxInputTokens = 16 + Math.floor(next() * 2000);
      const maxChars = 20 + Math.floor(next() * 900);
      const minChars = Math.floor(next() * maxChars);
      const strategy = (['recursive', 'markdown'] as const)[i % 2];
      const split = resolveSplit({ split: { strategy, maxChars, minChars }, maxInputTokens });
      const out = splitDocument({ id: `d${i}`, content }, split);
      expect(out.ok, `case ${i}`).toBe(true);
      if (!out.ok) continue;
      for (const c of out.chunks) {
        const where = `case ${i} (${strategy}, maxChars ${maxChars}, limit ${maxInputTokens}) chunk ${c.index}`;
        expect(c.content.trim(), where).not.toBe('');
        expect(estimateTokens(c.content), where).toBeLessThanOrEqual(split.maxTokens!);
        expect(estimateTokens(c.content), where).toBeLessThanOrEqual(maxInputTokens);
        expect(c.content.length, where).toBeLessThanOrEqual(maxChars);
      }
      if (strategy === 'recursive' && !content.includes('|')) {
        // Nothing is lost or invented: the passages, read in order, give back the text.
        const squash = (t: string) => t.replace(/\s+/g, '');
        expect(squash(out.chunks.map((c) => c.content).join('')), `case ${i}`).toBe(squash(content));
      }
    }
  });

  it('whole: a document is either one passage within the budget or a failure, never a cut', () => {
    const next = rng(4242);
    for (let i = 0; i < 200; i++) {
      const content = randomDoc(next);
      const maxInputTokens = 16 + Math.floor(next() * 2000);
      const split = resolveSplit({ split: { strategy: 'whole' }, maxInputTokens });
      const out = splitDocument({ id: `w${i}`, content }, split);
      if (out.ok) {
        expect(out.chunks.length).toBeLessThanOrEqual(1);
        for (const c of out.chunks) expect(estimateTokens(c.content)).toBeLessThanOrEqual(split.maxTokens!);
      } else {
        expect(out.estimate).toBeGreaterThan(split.maxTokens!);
      }
    }
  });
});

// ── Property: every heading and body line is kept, under its own path ──

interface GeneratedHeading { text: string; path: string[]; lines: string[] }

/**
 * A random Markdown heading tree: levels 1–4 in any order (a level may skip,
 * as authors write), some sections with no body, and now and then text
 * before the first heading. Heading and body texts are unique and none is a
 * substring of another, so each one is found where it lands.
 */
function randomHeadingDoc(next: () => number): { text: string; preface: string[]; headings: GeneratedHeading[] } {
  const out: string[] = [];
  const preface: string[] = [];
  const headings: GeneratedHeading[] = [];
  const stack: Array<{ level: number; text: string }> = [];
  const bodyLines = (id: string): string[] => {
    const n = 1 + Math.floor(next() * 3);
    return Array.from({ length: n }, (_, k) => `Body ${id} line ${k} text.`);
  };
  if (next() < 0.3) preface.push(...bodyLines('pre'));
  out.push(...preface, '');
  const count = 1 + Math.floor(next() * 12);
  for (let h = 0; h < count; h++) {
    const level = 1 + Math.floor(next() * 4);
    const text = `Heading ${h} end`;
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    stack.push({ level, text });
    const lines = next() < 0.5 ? [] : bodyLines(String(h));
    headings.push({ text, path: stack.map((s) => s.text), lines });
    out.push(`${'#'.repeat(level)} ${text}`, '');
    // A body is one paragraph or two.
    if (lines.length > 1 && next() < 0.5) out.push(lines[0], '', ...lines.slice(1), '');
    else if (lines.length > 0) out.push(...lines, '');
  }
  return { text: out.join('\n'), preface, headings };
}

describe('splitter — property: markdown keeps every heading and line, under its own path', () => {
  const configs: Array<{ name: string; split: KnowledgeSplit; maxInputTokens?: number }> = [
    { name: 'default bounds', split: { strategy: 'markdown' } },
    // Tight enough that the heading path shortens to its innermost heading.
    { name: 'tight bounds', split: { strategy: 'markdown', maxChars: 60, minChars: 20 }, maxInputTokens: 64 },
  ];

  it.each(configs)('400 seeded heading trees, $name', ({ split: requested, maxInputTokens }) => {
    const next = rng(38350);
    const split = resolveSplit({ split: requested, maxInputTokens });
    for (let i = 0; i < 400; i++) {
      const doc = randomHeadingDoc(next);
      const chunks = chunksOf(doc.text, split);
      const where = (what: string) => `case ${i}: ${what}\n${doc.text}`;
      const pathKey = (p: string[] | undefined) => (p ?? []).join(' / ');
      const known = new Set([pathKey([]), ...doc.headings.map((h) => pathKey(h.path))]);
      for (const c of chunks) {
        // No path is invented: each passage's path is a heading's path in the source.
        expect(known.has(pathKey(c.headingPath)), where(`invented path ${pathKey(c.headingPath)}`)).toBe(true);
        // A heading is never filed under one that is not its ancestor: a
        // heading text in a passage is in that passage's path.
        for (const named of c.content.match(/Heading \d+ end/g) ?? []) {
          expect(c.headingPath ?? [], where(`"${named}" filed under ${pathKey(c.headingPath)}`)).toContain(named);
        }
        expect(c.content.length, where('over maxChars')).toBeLessThanOrEqual(split.maxChars);
        if (split.maxTokens !== undefined) expect(estimateTokens(c.content), where('over the token budget')).toBeLessThanOrEqual(split.maxTokens);
      }
      for (const h of doc.headings) {
        // Every heading line is kept: it is in the path of a passage of its own or of a descendant.
        expect(
          chunks.some((c) => h.path.every((t, k) => c.headingPath?.[k] === t)),
          where(`heading "${h.text}" is in no passage's path`),
        ).toBe(true);
        // Every body line is kept, under its own heading's path.
        for (const line of h.lines) {
          expect(
            chunks.some((c) => pathKey(c.headingPath) === pathKey(h.path) && c.content.includes(line)),
            where(`"${line}" is not in a passage under ${pathKey(h.path)}`),
          ).toBe(true);
        }
      }
      for (const line of doc.preface) {
        expect(chunks.some((c) => (c.headingPath ?? []).length === 0 && c.content.includes(line)), where(`preface "${line}" lost`)).toBe(true);
      }
    }
  });
});
