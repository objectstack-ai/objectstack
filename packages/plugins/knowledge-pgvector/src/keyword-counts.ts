// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keyword leg's match of one term, and the statement that counts it
 * (`IKnowledgeAdapter.countKeywordMatches`; ADR-0161, the second dated note of
 * 2026-12-05 under K8). One expression serves the search's keyword leg
 * (`PgvectorKnowledgeAdapter.search`) and the count, so the count an
 * administrator reads is exactly what a search matches: a word of three
 * characters or more the `simple` parser splits, on the passage's `tsvector`
 * (its GIN index serves it); any other term as a substring, by `LIKE` or
 * `ILIKE` ({@link containsOperator}).
 */

import type { AdapterKeywordCounts } from '@objectstack/spec/contracts';
import { PASSAGE_TSVECTOR, TS_CONFIG, containsOperator, containsPattern, isWordTerm } from './sql.js';

/**
 * The match of `term`, its value bound by appending it to `params` (`$N`):
 * `onRow` on a passage row's columns, where the index can serve it, and
 * `onCandidate` on a candidate `c` whose `tsvector` was computed once as `v.tsv`.
 */
export function keywordTermMatch(term: string, params: unknown[]): { onRow: string; onCandidate: string } {
  if (isWordTerm(term)) {
    params.push(term);
    const query = `phraseto_tsquery(${TS_CONFIG}, $${params.length}::text)`;
    return { onRow: `${PASSAGE_TSVECTOR} @@ ${query}`, onCandidate: `v.tsv @@ ${query}` };
  }
  params.push(containsPattern(term));
  const op = containsOperator(term);
  return { onRow: `content ${op} $${params.length}::text`, onCandidate: `c.content ${op} $${params.length}::text` };
}

/**
 * One statement, one row: the passages of one generation of one source in
 * `table` (`n`) and, per term, those its match holds for (`d0`, `d1`, …), each
 * its own subquery so the keyword index serves a word.
 */
export function keywordCountStatement(
  table: string,
  sourceId: string,
  generation: number,
  terms: readonly string[],
): { text: string; params: unknown[] } {
  const params: unknown[] = [sourceId, generation];
  const of = `FROM ${table} WHERE source_id = $1 AND generation = $2`;
  const counts = terms.map((term, i) => `(SELECT count(*) ${of} AND ${keywordTermMatch(term, params).onRow}) AS d${i}`);
  return { text: `SELECT ${[`(SELECT count(*) ${of}) AS n`, ...counts].join(', ')}`, params };
}

/** The answer of {@link keywordCountStatement}'s row; PostgreSQL answers a `count` as text. */
export function readKeywordCounts(row: Record<string, unknown> | undefined, terms: number): AdapterKeywordCounts {
  return {
    passages: Number(row?.n ?? 0),
    matches: Array.from({ length: terms }, (_, i) => Number(row?.[`d${i}`] ?? 0)),
  };
}
