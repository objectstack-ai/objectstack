// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keyword leg's match of one term, and the statement that counts it
 * (`IKnowledgeAdapter.countKeywordMatches`; ADR-0161, the second dated note of
 * 2026-12-05 under K8). One expression serves the search's keyword leg
 * (`TursoKnowledgeAdapter.search`) and the count, so the count an
 * administrator reads is exactly what a search matches: a term of three
 * characters or more on the trigram index, a shorter one by `LIKE` over the
 * passage's text.
 */

import type { InArgs, InStatement, Row } from '@libsql/client';
import type { AdapterKeywordCounts } from '@objectstack/spec/contracts';
import { TRIGRAM_MIN_CHARS, containsPattern, ftsPhrase, keywordNames, quoted } from './sql.js';

/**
 * The match of `term` on a row of the passage table `table`, its value bound
 * by appending it to `args` (`?N`, numbered after the values already there).
 */
export function keywordMatchSql(table: string, term: string, args: unknown[]): string {
  if ([...term].length >= TRIGRAM_MIN_CHARS) {
    const { map, fts } = keywordNames(table);
    args.push(ftsPhrase(term));
    return `(chunk_id IN (SELECT k.chunk_id FROM ${quoted(fts)} JOIN ${quoted(map)} k ON k.id = ${quoted(fts)}.rowid
                     WHERE ${quoted(fts)} MATCH ?${args.length}))`;
  }
  args.push(containsPattern(term));
  return `(content LIKE ?${args.length} ESCAPE '\\')`;
}

/** One statement, one row: the passages of `table` (`n`) and, per term, the passages its match holds for (`d0`, `d1`, …). */
export function keywordCountStatement(table: string, terms: readonly string[]): InStatement {
  const args: unknown[] = [];
  const t = quoted(table);
  const counts = terms.map((term, i) => `(SELECT count(*) FROM ${t} WHERE ${keywordMatchSql(table, term, args)}) AS d${i}`);
  return { sql: `SELECT ${[`(SELECT count(*) FROM ${t}) AS n`, ...counts].join(', ')}`, args: args as InArgs };
}

/** The answer of {@link keywordCountStatement}'s row. */
export function readKeywordCounts(row: Row | undefined, terms: number): AdapterKeywordCounts {
  return {
    passages: Number(row?.n ?? 0),
    matches: Array.from({ length: terms }, (_, i) => Number(row?.[`d${i}`] ?? 0)),
  };
}
