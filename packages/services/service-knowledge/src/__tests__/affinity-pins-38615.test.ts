// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Equalities the affinity order (ADR-0161, the dated note of 2026-11-29
 * under K1) states but no code shares, pinned so that neither side moves
 * alone, and the one bound it states with what that bound covers:
 *
 * - `KNOWLEDGE_AFFINITY_MAX_PLACES` (spec) is the largest `topK` of the
 *   `search_knowledge` tool (`SEARCH_KNOWLEDGE_MAX_TOP_K`, this package): the
 *   jsdoc and the refusal of `places` name the one as the other.
 * - An affinity entry compares a stored value with a caller fact as a scope
 *   term compares it with its ids (`elementsOf` of `knowledge-affinity.ts`
 *   against `valueInIds` of `knowledge-search-scope.ts`): strings and numbers
 *   as `String(value)`, a list by any element, anything else never.
 * - The `user` fact is the user the one resolver of the caller's identity
 *   (`resolveCallerIdentity`, `@objectstack/core`) answers: the order reads it
 *   from the context under its own copy of that resolver's guard.
 * - The places bound is one entry's: two `boost` entries on one field add.
 */

import { describe, expect, it } from 'vitest';
import { resolveCallerIdentity, type CallerRecordReader } from '@objectstack/core';
import { KNOWLEDGE_AFFINITY_MAX_PLACES, type KnowledgeAffinityEntry, type KnowledgeHit } from '@objectstack/spec/ai';
import { SEARCH_KNOWLEDGE_MAX_TOP_K } from '../knowledge-tools.js';
import { elementsOf, orderByAffinity, resolveAffinityFacts } from '../knowledge-affinity.js';
import { valueInIds } from '../knowledge-search-scope.js';

describe('affinity pins — the stated equalities hold', () => {
  it('the places bound of one boost entry is the largest topK of search_knowledge', () => {
    expect(KNOWLEDGE_AFFINITY_MAX_PLACES).toBe(SEARCH_KNOWLEDGE_MAX_TOP_K);
  });

  it('an affinity entry and a scope term read a stored value alike', () => {
    const values: unknown[] = [
      'bu_1', '', 7, 0, -0, 7.5, Number.NaN, Number.POSITIVE_INFINITY, true, false, null, undefined,
      {}, { id: 'bu_1' }, [], ['bu_1', 7, null, {}, true], [['bu_1']], [7.5, 'x'],
    ];
    const ids = ['bu_1', '', '7', '0', '7.5', 'NaN', 'Infinity', 'true', 'false', 'null', 'undefined', '[object Object]', 'x'];
    for (const value of values) {
      for (const id of ids) {
        expect(valueInIds(value, new Set([id])), `${JSON.stringify(value)} against '${id}'`)
          .toBe(elementsOf(value).includes(id));
      }
    }
  });

  it('the user fact is the user resolveCallerIdentity answers, for every shape of userId', async () => {
    const read: CallerRecordReader = async () => undefined;
    for (const userId of ['u_ada', '', ' ', 7, 0, null, undefined, true, {}, ['u_ada']]) {
      const facts = await resolveAffinityFacts({ userId, isSystem: false }, read, { user: true, businessUnit: false });
      const identity = await resolveCallerIdentity({ userId }, read);
      expect(facts.user, `userId: ${JSON.stringify(userId)}`).toBe(identity.user?.id);
    }
  });
});

describe('affinity pins — the places bound is one entry\'s', () => {
  const unit = (id: string, owner: string): KnowledgeHit => ({
    chunkId: `${id}#0`, documentId: id, sourceId: 'S', sourceRecordId: id, score: 0, snippet: id, metadata: { owner },
  });
  const boost: KnowledgeAffinityEntry = { field: 'owner', caller: 'user', mode: 'boost', places: KNOWLEDGE_AFFINITY_MAX_PLACES };
  const placeOfMatch = (entries: KnowledgeAffinityEntry[]): number => {
    const list = Array.from({ length: 45 }, (_, i) => unit(`u${i + 1}`, i === 44 ? 'u_ada' : 'u_lin'));
    const { units } = orderByAffinity(list, (u) => u, () => entries, { user: 'u_ada', businessUnits: [] });
    return units.findIndex((u) => u.documentId === 'u45');
  };

  it('two boosts on one field at the bound each: the match passes 40 units, not 20', () => {
    // u45 is number 45. One entry: key 25, it stands before u25 (the key tie goes to the larger sum).
    expect(placeOfMatch([boost])).toBe(24);
    // The same (field, caller) pair twice: key 5, it passes 40 units and stands fifth.
    expect(placeOfMatch([boost, boost])).toBe(4);
  });
});
