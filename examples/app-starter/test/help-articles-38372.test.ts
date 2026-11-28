// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The seed help articles hold one Markdown shape, so each section reads on
 * its own: the body opens with `# TITLE` (the record's own title), then 3 to 6
 * `##` sections, every section with text under its heading and, heading
 * included, under 800 characters. One reference article carries a table
 * followed by a one-line note, and one article is left a draft.
 *
 * Read off the seed definition itself, the rows the install door inserts. The
 * blank template in create-objectstack carries the same seed; its parity test
 * holds the two equal, so this shape holds there too.
 */

import { describe, it, expect } from 'vitest';
import { articles } from '../src/data/articles.js';

interface SeedArticle { title: string; body: string; category: string; status: string }

const SECTION_LIMIT = 800;

/** The body's `##` sections: each heading line with the text under it. */
function sections(body: string): { heading: string; text: string; raw: string }[] {
  const lines = body.split('\n');
  const out: { heading: string; text: string; raw: string }[] = [];
  for (const line of lines) {
    if (line.startsWith('## ')) out.push({ heading: line, text: '', raw: line });
    else if (out.length > 0) {
      const last = out[out.length - 1];
      last.text += `${line}\n`;
      last.raw += `\n${line}`;
    }
  }
  return out.map((s) => ({ ...s, text: s.text.trim(), raw: s.raw.trimEnd() }));
}

/** Every way an article breaks the shape, as readable sentences; empty when it holds. */
function shapeProblems(article: SeedArticle): string[] {
  const problems: string[] = [];
  const lines = article.body.split('\n');
  if (lines[0] !== `# ${article.title}`) problems.push(`first line is not "# ${article.title}"`);
  const firstSection = lines.findIndex((l) => l.startsWith('## '));
  const preamble = lines.slice(1, firstSection < 0 ? lines.length : firstSection).join('\n').trim();
  if (preamble) problems.push('text stands between the title and the first section');
  if (lines.slice(1).some((l) => /^# /.test(l))) problems.push('a second "# " heading');
  const found = sections(article.body);
  if (found.length < 3 || found.length > 6) problems.push(`${found.length} sections, not 3 to 6`);
  for (const s of found) {
    if (!s.text) problems.push(`"${s.heading}" has no text`);
    if (s.raw.length >= SECTION_LIMIT) problems.push(`"${s.heading}" is ${s.raw.length} characters`);
  }
  return problems;
}

/** A Markdown table (header, separator, rows) followed by exactly one line of text, ending the section. */
function hasTableThenOneLineNote(text: string): boolean {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith('|'));
  if (start < 0 || !/^\|(\s*-+\s*\|)+$/.test(lines[start + 1] ?? '')) return false;
  let end = start;
  while (lines[end + 1]?.startsWith('|')) end++;
  if (end - start < 2) return false;
  const after = lines.slice(end + 1).filter((l) => l.trim() !== '');
  return after.length === 1 && !after[0].startsWith('|');
}

const records: SeedArticle[] = articles.records.map((r) => ({
  title: String(r.title),
  body: String(r.body),
  category: String(r.category),
  status: String(r.status),
}));

describe('seed help articles — one Markdown shape', () => {
  it('reads the seed (vacuity guard): three to four articles, keyed by title', () => {
    expect(articles.externalId).toBe('title');
    expect(records.length).toBeGreaterThanOrEqual(3);
    expect(records.length).toBeLessThanOrEqual(4);
  });

  it.each(records.map((r) => [r.title, r] as const))('"%s" holds the shape', (_title, article) => {
    expect(shapeProblems(article)).toEqual([]);
  });

  it('covers every category, and leaves exactly one article a draft', () => {
    expect(new Set(records.map((r) => r.category))).toEqual(new Set(['how_to', 'faq', 'reference']));
    expect(records.filter((r) => r.status === 'draft')).toHaveLength(1);
    expect(records.filter((r) => r.status === 'published').length).toBe(records.length - 1);
  });

  it('a reference article carries a table followed by a one-line note', () => {
    const withTable = records
      .filter((r) => r.category === 'reference')
      .filter((r) => sections(r.body).some((s) => hasTableThenOneLineNote(s.text)));
    expect(withTable.map((r) => r.title)).toHaveLength(1);
  });

  it('CONTROL: each break of the shape is caught', () => {
    const good = records.find((r) => r.category === 'faq')!;
    expect(shapeProblems(good)).toEqual([]);
    const firstSection = good.body.indexOf('\n## ');
    const cases: Record<string, string> = {
      'wrong title': good.body.replace(`# ${good.title}`, '# Something else'),
      'empty section': good.body.replace('\n## ', '\n## A heading alone\n\n## '),
      'long section': `${good.body}\n\n## Long\n\n${'x'.repeat(SECTION_LIMIT)}`,
      'too few sections': good.body.slice(0, good.body.indexOf('\n## ', firstSection + 1)),
      'text before the first section': good.body.replace(`# ${good.title}\n`, `# ${good.title}\n\nIntro.\n`),
    };
    for (const [name, body] of Object.entries(cases)) {
      expect(shapeProblems({ ...good, body }), name).not.toEqual([]);
    }
    expect(hasTableThenOneLineNote('| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOne note.')).toBe(true);
    expect(hasTableThenOneLineNote('| a | b |\n| --- | --- |\n| 1 | 2 |\n\nOne note.\n\nA second.')).toBe(false);
    expect(hasTableThenOneLineNote('| a | b |\n| --- | --- |\n| 1 | 2 |')).toBe(false);
  });
});
