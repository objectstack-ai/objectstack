// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `countKeywordMatches` case of the adapter contract suite (ADR-0161,
 * the second dated note of 2026-12-05 under K8; rule 1), called by
 * `runKnowledgeAdapterContract` (`testing.ts`) with that suite's helpers.
 * TEST-ONLY, published through `./testing` with the suite.
 *
 * - An adapter that declares `keywordCounts` counts, for each term, exactly
 *   the passages its own `search` answers under `keyword` handed that term
 *   alone: the count and the search match with one operator. The passage
 *   total is the source's own; a source the adapter holds nothing for counts
 *   0; a removed passage is no longer counted.
 * - An adapter that does not is read through a real `KnowledgeService`: its
 *   term preview answers the terms uncounted, never 0.
 */

import { describe, expect, it } from 'vitest';
import { keywordTerms } from '@objectstack/core';
import type { AdapterContext, AdapterIndexExpectation, IKnowledgeAdapter } from '@objectstack/spec/contracts';
import type { KnowledgeDocument, KnowledgeSource } from '@objectstack/spec/ai';
import { KnowledgeService } from './knowledge-service.js';

/** What the suite hands this case. */
export interface KeywordCountCaseHarness {
  make: () => IKnowledgeAdapter | Promise<IKnowledgeAdapter>;
  doc: (source: KnowledgeSource, n: string, content: string) => KnowledgeDocument;
  objectSource: (id: string) => KnowledgeSource;
  ctxOf: (source: KnowledgeSource, index?: AdapterIndexExpectation) => AdapterContext;
  /** `countKeywordMatches` is declared; needs `keywordLeg` and `retrieval` with `keyword` listed. */
  keywordCounts: boolean;
  /** `beginBuild` / `completeBuild` are declared (ADR-0161 K7): the count is read across a build. */
  generations: boolean;
  /** Two fingerprints the suite's generations cases use; opaque to the adapter. */
  fingerprints: { old: AdapterIndexExpectation; next: AdapterIndexExpectation };
}

/**
 * Terms across a build: Han of three characters and of two (the trigram and
 * the short-term paths), Latin, each held by the old generation, the new one,
 * or both.
 */
const GEN_TERMS = ['花岗岩', '大理石', '出口', '采石', 'granite', 'marble', 'quarry'];

/** Terms of three characters or more and of fewer, Han and Latin, matched or not. */
const TERMS = ['公开招标', '采购', 'alpine', 'ALPINE', 'zzqx', '2000', '的范'];

export function keywordCountCases(h: KeywordCountCaseHarness): void {
  if (h.keywordCounts) {
    describe('countKeywordMatches (ADR-0161, the second dated note of 2026-12-05 under K8)', () => {
      it('counts each term as its own search under keyword matches it, and the passages of the source alone', async () => {
        const adapter = await h.make();
        expect(adapter.capabilities?.retrieval?.modes, 'the count is checked against the keyword leg').toContain('keyword');
        const count = adapter.countKeywordMatches!.bind(adapter);
        const a = h.objectSource('kw_count');
        const b = h.objectSource('kw_count_other');
        await adapter.upsert([
          h.doc(a, '1', '采购单笔金额2000元以下除外，其余一律公开招标'),
          h.doc(a, '2', '公开招标的范围由采购部门确定'),
          h.doc(a, '3', 'Alpine meadow flowers'),
          h.doc(a, '4', 'harbour cranes at night'),
        ], h.ctxOf(a));
        await adapter.upsert([h.doc(b, '1', '公开招标 alpine meadow')], h.ctxOf(b));

        const counts = await count(h.ctxOf(a), TERMS);
        expect(counts.passages).toBe(4);
        expect(counts.matches).toHaveLength(TERMS.length);
        for (const [i, term] of TERMS.entries()) {
          const hits = await adapter.search(term, { source: a, topK: 50, retrieval: { mode: 'keyword' }, keywordTerms: [term] });
          expect(counts.matches[i], `'${term}' is counted as the keyword leg matches it`).toBe(hits.length);
        }
        // Read on any store: the whole Han word, a piece of two, a Latin word, and none.
        expect(counts.matches.slice(0, 3)).toEqual([2, 2, 1]);
        expect(counts.matches[4]).toBe(0);

        expect(await count(h.ctxOf(a), [])).toEqual({ passages: 4, matches: [] });
        expect(await count(h.ctxOf(h.objectSource('kw_count_none')), ['公开招标'])).toEqual({ passages: 0, matches: [0] });
        await adapter.delete([`${a.name}:2`], h.ctxOf(a));
        expect(await count(h.ctxOf(a), ['公开招标'])).toEqual({ passages: 3, matches: [1] });
      });

      if (h.generations) {
        it('counts the active generation alone: the old one while a build is open, the new one after completeBuild', async () => {
          const adapter = await h.make();
          const count = adapter.countKeywordMatches!.bind(adapter);
          const a = h.objectSource('kw_count_gen');
          const { old, next } = h.fingerprints;
          await adapter.upsert([
            h.doc(a, '1', '花岗岩采石场在北山'),
            h.doc(a, '2', '花岗岩出口'),
            h.doc(a, '3', 'granite quarry'),
          ], h.ctxOf(a, old));
          const before = { passages: 3, matches: [2, 0, 1, 1, 1, 0, 1] };
          expect(await count(h.ctxOf(a), GEN_TERMS)).toEqual(before);

          await adapter.beginBuild!(h.ctxOf(a, next));
          await adapter.upsert([
            h.doc(a, '1', '大理石采石场在南山'),
            h.doc(a, '2', 'marble quarry'),
          ], h.ctxOf(a, next));
          expect(await count(h.ctxOf(a), GEN_TERMS), 'the generation being built is not counted').toEqual(before);
          expect(await count(h.ctxOf(a, old), GEN_TERMS)).toEqual(before);

          await adapter.completeBuild!(h.ctxOf(a, next));
          const after = { passages: 2, matches: [0, 1, 0, 1, 0, 1, 1] };
          expect(await count(h.ctxOf(a), GEN_TERMS), 'the retired generation is no longer counted').toEqual(after);
          expect(await count(h.ctxOf(a, next), GEN_TERMS)).toEqual(after);
          expect(await count(h.ctxOf(a), ['花岗岩', '出口'])).toEqual({ passages: 2, matches: [0, 0] });
        });
      }
    });
    return;
  }
  describe('without countKeywordMatches', () => {
    it('the term preview through KnowledgeService answers the terms uncounted, never 0', async () => {
      const adapter = await h.make();
      const source = h.objectSource('kw_count_absent');
      const service = new KnowledgeService();
      service.registerAdapter('under_test', adapter);
      service.registerSource(source);
      await adapter.upsert([h.doc(source, '1', 'alpine meadow flowers')], h.ctxOf(source));
      const preview = await service.previewTerms('alpine meadow flowers', { source: source.name, executionContext: { isSystem: true } });
      expect(preview.terms.map((t) => t.term)).toEqual(keywordTerms('alpine meadow flowers'));
      for (const term of preview.terms) expect(term.passages).toBeUndefined();
      expect(preview.passages).toBeUndefined();
    });
  });
}
