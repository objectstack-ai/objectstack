// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The E0 recompute's self-test. End to end: the whole command (`run.mjs`'s
 * `main`) over the synthetic export in `fixture/`, with both cuts built from
 * source — the sliding windows of `@objectstack/core` and this package's
 * segmenter service with its dictionary segmenter loaded — pinning the run
 * roster, the scored counts and one number per row (hit@1, the cut-off where
 * the fixture's rows differ most). Underneath: the arithmetic the rows rest on
 * (the BM25 IDF, the keyword leg's ties, the fusion's order at each weight,
 * the fold to clauses, the export's refusals) on hand-computed cases.
 *
 * The fixture is synthetic (no customer text). Its numbers move when the
 * segmenter's rule or platform words move: that is the point of pinning them.
 */

import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import { createSegmenterService } from '../src/index.ts';
import { main } from './run.mjs';
import { Corpus, EQUAL_WEIGHT, ExportError, bm25Idf, checkExport, fuse, keywordLeg, recompute } from './recompute.mjs';

const FIXTURE = fileURLToPath(new URL('./fixture/', import.meta.url));
const OUT = join(tmpdir(), `os-e0-recompute-${process.pid}.json`);
afterAll(() => rmSync(OUT, { force: true }));

const service = await createSegmenterService();
const SOURCE_CUTS = [
  { name: 'windows', terms: (q) => keywordTerms(q) },
  { name: 'segmenter', terms: (q) => service.keywordTerms(q) },
];

/** Run the command with the cuts from source; answers its exit code and what it printed. */
async function run(argv) {
  let printed = '';
  const code = await main(argv, {
    loadCuts: async () => ({ cuts: SOURCE_CUTS, about: ['cuts: from source (self-test)'] }),
    write: (text) => {
      printed += text;
    },
  });
  return { code, printed };
}

/** Hit@1 of each run and scope on the fixture: the one number pinned per row. */
const PINNED_HIT_AT_1 = {
  'vector only|scoped': 8,
  'vector only|unscoped': 6,
  'keyword only · windows|scoped': 7,
  'keyword only · windows|unscoped': 7,
  'keyword only · segmenter|scoped': 9,
  'keyword only · segmenter|unscoped': 10,
  'hybrid · windows · w=0.5|scoped': 9,
  'hybrid · windows · w=0.5|unscoped': 8,
  'hybrid · windows · w=0.33|scoped': 9,
  'hybrid · windows · w=0.33|unscoped': 8,
  'hybrid · windows · w=0.25|scoped': 9,
  'hybrid · windows · w=0.25|unscoped': 8,
  'hybrid · segmenter · w=0.5|scoped': 10,
  'hybrid · segmenter · w=0.5|unscoped': 9,
  'hybrid · segmenter · w=0.33|scoped': 10,
  'hybrid · segmenter · w=0.33|unscoped': 8,
  'hybrid · segmenter · w=0.25|scoped': 10,
  'hybrid · segmenter · w=0.25|unscoped': 8,
};

describe('E0 recompute — the command over the synthetic export', async () => {
  const { code, printed } = await run(['--dir', FIXTURE, '--out', OUT]);
  const json = code === 0 ? JSON.parse(readFileSync(OUT, 'utf8')) : undefined;

  it('runs with the dictionary segmenter, not its sliding-window fallback', () => {
    expect(service.status().engine).toBe('dictionary');
    expect(code, printed).toBe(0);
  });

  it('recomputes every run under both scopes and pins hit@1 of each', () => {
    // Printed so a run of this file shows the table the pins were read from.
    console.info(printed);
    const cells = Object.fromEntries(json.rows.map((r) => [`${r.run}|${r.scope}`, r.hits[1]]));
    expect(Object.keys(cells).sort()).toEqual(Object.keys(PINNED_HIT_AT_1).sort());
    expect(json.counts).toMatchObject({ questions: 12, withoutGold: 1, scored: { scoped: 10, unscoped: 11 }, passages: 18, clauses: 17, units: 3 });
    for (const r of json.rows) expect(r.n, `${r.run}|${r.scope}`).toBe(r.scope === 'scoped' ? 10 : 11);
    expect(cells).toEqual(PINNED_HIT_AT_1);
  });

  it('prints the table and the warning of a scoped vector list cut short', () => {
    expect(printed).toContain('| hybrid · segmenter · w=0.33 |');
    expect(printed).toMatch(/^WARNING: 1 question\(s\) have a scoped vector list shorter than 40.*: q09$/m);
    expect(json.parameters).toEqual({ topK: 8, firstRoundFactor: 5, candidatesPerLeg: 40, rrfK: 60, keywordWeights: [0.5, 0.33, 0.25], hitAt: [1, 3, 8] });
  });

  it('cuts the 年假 question into windows that miss the word, and the segmenter into words that hold it', () => {
    const q01 = json.detail.find((d) => d.question === 'q01');
    expect(q01.terms.windows).not.toContain('年假');
    expect(q01.terms.segmenter).toContain('年假');
  });
});

describe('E0 recompute — the arithmetic under the rows', () => {
  it('weighs a term by BM25 IDF over the passages in scope', () => {
    expect(bm25Idf(10, 1)).toBeCloseTo(Math.log(1 + 9.5 / 1.5), 12);
    expect(bm25Idf(3, 3)).toBeCloseTo(Math.log(1 + 0.5 / 3.5), 12);
  });

  it('ranks the keyword leg by summed IDF, ties by vector rank under hybrid and by id alone', () => {
    const corpus = new Corpus([
      { id: 'b', text: '员工年假' },
      { id: 'a', text: '员工年假' },
      { id: 'c', text: '员工年假与病假' },
      { id: 'd', text: '无关条款' },
    ]);
    const ids = (list) => list.map((i) => corpus.passages[i].id);
    const base = { inScope: null, inScopeCount: 4, limit: 40 };
    expect(ids(keywordLeg(corpus, ['年假', '病假'], { ...base, vectorRank: null }))).toEqual(['c', 'a', 'b']);
    expect(ids(keywordLeg(corpus, ['年假', '病假'], { ...base, vectorRank: new Map([[0, 1]]) }))).toEqual(['c', 'b', 'a']);
    // In scope: a passage out of scope is never ranked (the IDF's own scoping is pinned in the next case).
    const inScope = [true, false, true, true];
    expect(ids(keywordLeg(corpus, ['年假'], { inScope, inScopeCount: 3, vectorRank: null, limit: 40 }))).toEqual(['b', 'c']);
    expect(ids(keywordLeg(corpus, ['年假', '病假'], { ...base, vectorRank: null, limit: 1 }))).toEqual(['c']);
    // One rare term outweighs two that most passages hold: ln 4 = 1.386 against 2 × ln(1 + 2.5 / 3.5) = 1.078.
    const rare = new Corpus(['员工年假', '员工年假', '员工年假', '病假条款', '无关'].map((text, i) => ({ id: `r${i}`, text })));
    const rareIds = keywordLeg(rare, ['员工', '年假', '病假'], { inScope: null, inScopeCount: 5, vectorRank: null, limit: 40 });
    expect(rareIds.map((i) => rare.passages[i].id)).toEqual(['r3', 'r0', 'r1', 'r2']);
  });

  it('counts the IDF over the passages in the question’s scope: scoping it flips which passage leads', () => {
    // In scope: x holds the rare term 病假, y and z both hold 员工 and 年假. Out of scope: 97 passages holding neither.
    // Scoped, n = 3: x = ln(1 + 2.5/1.5) = 0.981 beats y = 2 × ln(1 + 1.5/2.5) = 0.940.
    // Over all 100 passages: x = ln(1 + 99.5/1.5) = 4.210 loses to y = 2 × ln(1 + 98.5/2.5) = 7.398.
    const passages = [
      { id: 'x', unit: 'in', clause: 'X', text: '病假工资' },
      { id: 'y', unit: 'in', clause: 'Y', text: '员工年假' },
      { id: 'z', unit: 'in', clause: 'Z', text: '员工年假天数' },
      ...Array.from({ length: 97 }, (_, i) => ({ id: `o${String(i).padStart(2, '0')}`, unit: 'out', text: '无关条款' })),
    ];
    const data = checkExport({
      passages,
      questions: [{ id: 'q', text: 'q', gold: ['X'], scope: ['in'] }],
      vectors: [{ question: 'q', unscoped: passages.map((p) => p.id), scoped: ['z', 'y', 'x'] }],
    });
    const result = recompute(data, [{ name: 'stub', terms: () => ['员工', '年假', '病假'] }]);
    const top = (scope) => result.rows.find((r) => r.run === 'keyword only · stub' && r.scope === scope).hits[1];
    expect([top('scoped'), top('unscoped')]).toEqual([1, 0]);
    expect(result.warnings).toEqual([]);
  });

  it('orders exactly as today’s fuse() at equal weight', () => {
    // A HAND COPY of today's fuse(), transcribed from both stores on main (the libSQL and
    // PostgreSQL adapters' `fuse`), not an import of it: this package may not import either
    // adapter. (1/(k+v) + 1/(k+k')) / (2/(k+1)), ties to the better vector rank, then the id.
    // A change to the stores' fuse() does not red this test; re-read them when one lands.
    const today = (vector, keyword, ids) => {
      const ranks = new Map();
      vector.forEach((i, at) => ranks.set(i, { v: at + 1, k: null }));
      keyword.forEach((i, at) => (ranks.get(i) ? (ranks.get(i).k = at + 1) : ranks.set(i, { v: null, k: at + 1 })));
      const leg = (pos) => (pos === null ? 0 : 1 / (60 + pos));
      return [...ranks.entries()]
        .map(([i, r]) => ({ i, s: (leg(r.v) + leg(r.k)) / (2 / 61), v: r.v ?? Infinity }))
        .sort((a, b) => b.s - a.s || a.v - b.v || (ids[a.i] < ids[b.i] ? -1 : 1))
        .slice(0, 40)
        .map((x) => x.i);
    };
    let seed = 7;
    const next = () => (seed = (seed * 48271) % 2147483647);
    const ids = Array.from({ length: 120 }, (_, i) => `p${String(i).padStart(3, '0')}`);
    for (let trial = 0; trial < 200; trial++) {
      const pick = (n) => [...new Set(Array.from({ length: n }, () => next() % ids.length))];
      const vector = pick(40);
      const keyword = pick(40);
      expect(fuse(vector, keyword, { w: EQUAL_WEIGHT, rrfK: 60, limit: 40, ids })).toEqual(today(vector, keyword, ids));
    }
  });

  it('gives a lower keyword weight less say: the vector leg’s first beats a keyword-leg first it ranks second', () => {
    const ids = ['gold', 'wrong', 'x', 'y', 'z'];
    const [G, W, X, Y, Z] = [0, 1, 2, 3, 4];
    const first = (keyword, w) => ids[fuse([G, W, Z, X, Y], keyword, { w, rrfK: 60, limit: 40, ids })[0]];
    // The keyword leg ranks the wrong passage first and the gold third: equal weight follows it, 0.33 no longer does.
    expect([0.5, 0.33, 0.25].map((w) => first([W, X, G], w))).toEqual(['wrong', 'gold', 'gold']);
    // The gold fourth: only 0.25 keeps the vector leg's first.
    expect([0.5, 0.33, 0.25].map((w) => first([W, Y, X, G], w))).toEqual(['wrong', 'wrong', 'gold']);
  });

  it('recomputes the weights as rows, and folds passages of one clause into one hit', () => {
    const data = checkExport({
      passages: [
        { id: 'g', unit: 'u', clause: 'G', text: 'aaa' },
        { id: 'w', unit: 'u', clause: 'W', text: 'aaa bbb ccc' },
        { id: 'w2', unit: 'u', clause: 'W', text: 'zzz' },
        { id: 'x', unit: 'u', clause: 'X', text: 'aaa bbb' },
        { id: 'y', unit: 'u', clause: 'Y', text: 'aaa ddd' },
      ],
      questions: [
        { id: 'third', text: 'third', gold: ['G'] },
        { id: 'fourth', text: 'fourth', gold: ['G'] },
        { id: 'folded', text: 'folded', gold: ['X'] },
      ],
      vectors: [
        { question: 'third', unscoped: ['g', 'w', 'w2', 'x', 'y'] },
        { question: 'fourth', unscoped: ['g', 'w', 'w2', 'x', 'y'] },
        // Two passages of clause W first: X is the second clause, so a hit at 3 and not at 1.
        { question: 'folded', unscoped: ['w', 'w2', 'x', 'g', 'y'] },
      ],
    });
    const stub = { third: ['aaa', 'bbb', 'ccc'], fourth: ['aaa', 'bbb', 'ccc', 'ddd'], folded: [] };
    const result = recompute(data, [{ name: 'stub', terms: (q) => stub[q] }]);
    const hits = (run, k) => result.rows.find((r) => r.run === run && r.scope === 'unscoped').hits[k];
    expect(['hybrid · stub · w=0.5', 'hybrid · stub · w=0.33', 'hybrid · stub · w=0.25'].map((run) => hits(run, 1))).toEqual([0, 1, 2]);
    expect([hits('vector only', 1), hits('vector only', 3)]).toEqual([2, 3]);
    // A question with no terms: the keyword leg answers nothing, a miss at every cut-off.
    expect(result.detail.find((d) => d.question === 'folded').rank['keyword only · stub|unscoped']).toBeNull();
    expect(result.rows.find((r) => r.scope === 'scoped').n).toBe(0);
  });

  it('refuses an export it cannot recompute, naming every problem at once', () => {
    const refuse = () =>
      checkExport({
        passages: [
          { id: 'p1', unit: 'u1', text: 'a' },
          { id: 'p1', unit: 'u2', text: 'b' },
          { id: 'p3', text: 'c' },
        ],
        questions: [
          { id: 'q1', text: 'x', gold: ['p1'], scope: ['u1'] },
          { id: 'q2', text: 'y', gold: 'p1' },
        ],
        vectors: [{ question: 'q1', unscoped: ['p1', 'p9'], scoped: ['p3'] }],
      });
    expect(refuse).toThrow(ExportError);
    const message = (() => {
      try {
        refuse();
      } catch (e) {
        return e.message;
      }
      return '';
    })();
    for (const subject of ['"p1" appears twice', '("p3"): "unit"', '("q2"): "gold"', '"p9"', 'outside the question\'s scope', 'question "q2" has no row']) {
      expect(message).toContain(subject);
    }
  });

  it('answers usage and refusals with an exit code, never a table', async () => {
    expect((await run([])).code).toBe(2);
    expect((await run(['--dir', FIXTURE, '--bogus'])).code).toBe(2);
    expect((await run(['--dir', FIXTURE, '--top-k', '0'])).code).toBe(1);
    expect((await run(['--dir', FIXTURE, '--weights', '0.5,1.2'])).code).toBe(1);
    const missing = await run(['--dir', join(FIXTURE, 'absent')]);
    expect(missing.code).toBe(1);
    expect(missing.printed).not.toContain('| run |');
  });
});
