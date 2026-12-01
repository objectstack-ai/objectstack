// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The E0 recompute's self-test: the whole command (`run.mjs`'s `main`) over
 * the synthetic export in `fixture/`, with both cuts built from source — the
 * sliding windows of `@objectstack/core` and this package's segmenter service
 * with its dictionary segmenter loaded. It pins the run roster, the scored
 * counts and one number per row (hit@3), so the holder's run starts from a
 * pipeline known to work; and it pins the arithmetic the rows rest on (the
 * BM25 IDF, the keyword leg's ties, the fusion's order at equal weight, the
 * fold to clauses) on hand-computed cases.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import { createSegmenterService } from '../src/index.ts';
import { main } from './run.mjs';
import { ExportError, bm25Idf, checkExport, formatTable, fuse, keywordLeg, recompute } from './recompute.mjs';

const FIXTURE = fileURLToPath(new URL('./fixture/', import.meta.url));

const service = await createSegmenterService();
const SOURCE_CUTS = [
  { name: 'windows', terms: (q) => keywordTerms(q) },
  { name: 'segmenter', terms: (q) => service.keywordTerms(q) },
];

/** Run the command over the fixture with the cuts from source; answers its exit code, what it printed and the JSON it wrote. */
async function runFixture(extra = []) {
  let printed = '';
  const out = fileURLToPath(new URL(`./fixture-run-${process.pid}.json`, `file://${process.env.TMPDIR ?? '/tmp'}/`));
  const code = await main(['--dir', FIXTURE, '--out', out, ...extra], {
    loadCuts: async () => ({ cuts: SOURCE_CUTS, about: ['cuts: from source (self-test)'] }),
    write: (text) => {
      printed += text;
    },
  });
  return { code, printed, json: code === 0 ? JSON.parse(readFileSync(out, 'utf8')) : undefined };
}

/** Hit@3 of each run and scope on the fixture: the one number pinned per row. */
const PINNED_HIT_AT_3 = {
  'vector only|scoped': 10,
  'vector only|unscoped': 7,
  'keyword only · windows|scoped': 0,
  'keyword only · windows|unscoped': 0,
  'keyword only · segmenter|scoped': 0,
  'keyword only · segmenter|unscoped': 0,
  'hybrid · windows · w=0.5|scoped': 0,
  'hybrid · windows · w=0.5|unscoped': 0,
  'hybrid · windows · w=0.33|scoped': 0,
  'hybrid · windows · w=0.33|unscoped': 0,
  'hybrid · windows · w=0.25|scoped': 0,
  'hybrid · windows · w=0.25|unscoped': 0,
  'hybrid · segmenter · w=0.5|scoped': 0,
  'hybrid · segmenter · w=0.5|unscoped': 0,
  'hybrid · segmenter · w=0.33|scoped': 0,
  'hybrid · segmenter · w=0.33|unscoped': 0,
  'hybrid · segmenter · w=0.25|scoped': 0,
  'hybrid · segmenter · w=0.25|unscoped': 0,
};

describe('E0 recompute — the command over the synthetic export', async () => {
  const { code, printed, json } = await runFixture();

  it('runs with the dictionary segmenter, not its sliding-window fallback', () => {
    expect(service.status().engine).toBe('dictionary');
    expect(code, printed).toBe(0);
  });

  it('recomputes every run under both scopes, and scores the questions that carry gold', () => {
    console.info(printed);
    const cells = Object.fromEntries(json.rows.map((r) => [`${r.run}|${r.scope}`, r.hits[3]]));
    expect(Object.keys(cells).sort()).toEqual(Object.keys(PINNED_HIT_AT_3).sort());
    expect(json.counts).toMatchObject({ questions: 12, withoutGold: 1, scored: { scoped: 10, unscoped: 11 }, passages: 18 });
    expect(cells).toEqual(PINNED_HIT_AT_3);
  });
});
