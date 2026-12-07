// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keyword leg's IDF, without a database: the statement a search sends
 * computes each term's weight once, in its own materialized step, and scores
 * a candidate by multiplying its hits by those weights, so no `ln()` runs per
 * candidate row. The live counterpart, `idf-once.live-postgres.test.ts`, holds
 * the scores equal to the per-row form.
 */

import { describe, expect, it } from 'vitest';
import type { KnowledgeSource } from '@objectstack/spec/ai';
import { PgvectorKnowledgeAdapter, type PgPoolLike } from '../index.js';
import { keywordTerms } from '@objectstack/core';
import { FakeEmbedder } from './live-pg.testkit.js';

const source = { name: 'idf', label: 'idf', adapter: 'pgvector', source: { kind: 'object', object: 'a', content: ['b'] } } as KnowledgeSource;

/** A store with one stable active generation, which records each ranking statement. */
function recordingPool(): { pool: PgPoolLike; ranked: string[] } {
  const ranked: string[] = [];
  const answer = async <R>(text: string): Promise<{ rows: R[] }> => {
    if (text.includes('FROM pg_extension')) return { rows: [{ schema: 'public', version: '0.8.0' }] as R[] };
    if (text.includes('to_regclass')) return { rows: [{ present: 'x' }] as R[] };
    if (/SELECT generation, fingerprint, recipe_hash, dim, state FROM/.test(text)) {
      return { rows: [{ generation: 1, fingerprint: 'fp', recipe_hash: 'rh', dim: 384, state: 'active' }] as R[] };
    }
    if (text.includes('AS distance')) ranked.push(text);
    return { rows: [] as R[] };
  };
  return { pool: { query: answer, connect: async () => ({ query: answer, release: () => undefined }) }, ranked };
}

/** The text of the CTE `name` in `sql`, from its opening parenthesis to the one that closes it. */
function cte(sql: string, name: string): string {
  const head = new RegExp(`\\b${name} AS (MATERIALIZED )?\\(`).exec(sql);
  expect(head, `the statement holds a CTE named ${name}`).not.toBeNull();
  let depth = 0;
  const start = head!.index + head![0].length - 1;
  for (let i = start; i < sql.length; i++) {
    if (sql[i] === '(') depth += 1;
    if (sql[i] === ')' && --depth === 0) return sql.slice(head!.index, i + 1);
  }
  throw new Error(`the CTE ${name} is not closed`);
}

const lnCount = (text: string) => (text.match(/\bln\(/g) ?? []).length;

describe('knowledge-pgvector keyword IDF', () => {
  // A 16-term unspaced question (a figure, pieces of three and of two), and a
  // spaced one mixing a word term with a substring term.
  for (const query of ['出差住宿费2000元以下需要审批吗', 'pump X-200 出差']) {
    it(`computes each term's IDF once per search, not per candidate row: ${query}`, async () => {
      const { pool, ranked } = recordingPool();
      const adapter = new PgvectorKnowledgeAdapter({ id: 'idf', pool, embedder: new FakeEmbedder() });
      await adapter.search(query, { source, topK: 5, index: { fingerprint: 'fp' } });
      expect(ranked).toHaveLength(1);
      const sql = ranked[0];
      const terms = keywordTerms(query).length;
      expect(terms).toBeGreaterThan(1);

      // One ln() per term in the whole statement, every one of them in the
      // materialized idf step, which reads the one-row stats and nothing else.
      const idf = cte(sql, 'idf');
      expect(idf).toMatch(/^idf AS MATERIALIZED \(/);
      expect(idf).toMatch(/ FROM stats\)$/);
      expect(lnCount(sql)).toBe(terms);
      expect(lnCount(idf)).toBe(terms);
      for (let i = 0; i < terms; i++) expect(idf).toContain(`ln(1.0 + (n - d${i} + 0.5) / (d${i} + 0.5)) AS w${i}`);

      // The score a candidate gets: its hits times the weights, no ln() per row.
      const kw = cte(sql, 'kw');
      expect(lnCount(kw)).toBe(0);
      const score = Array.from({ length: terms }, (_, i) => `h.h${i} * w.w${i}`).join(' + ');
      expect(kw).toContain(`SELECT h.chunk_id, h.distance, ${score} AS score FROM hits h CROSS JOIN idf w`);
      // No float8 cast anywhere in the arithmetic: numeric keeps every tie as it was.
      expect(sql).not.toMatch(/float8|double precision/);
    });
  }
});
