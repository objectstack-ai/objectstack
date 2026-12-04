// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0161, the dated note of 2026-11-29 under K1] `source.affinity`: a
 * source orders its own hits for the caller, by position and never by score.
 *
 * Two halves, both pure but for the one resolver call:
 *
 * - {@link resolveAffinityFacts} — the caller facts an entry may read, a
 *   closed list of two: `user` (the caller's user id) and `business_unit`
 *   (their primary business unit, then each parent up to the root). Each is
 *   resolved only when a declared entry reads it, at most once per search: `user` is
 *   the search's own `userId` (no read), and the chain comes from the one
 *   resolver of the caller's identity (`resolveCallerIdentity`,
 *   `@objectstack/core`), whose every read runs AS the caller, so a unit the
 *   caller may not read ends the chain below it. The system identity is no
 *   caller in this sense and has no facts; a caller with no primary unit has
 *   no chain. A fact is never a tool argument, a `search` option, or a value
 *   a client or a model supplies.
 * - {@link orderByAffinity} — the re-order of the units a search could answer
 *   (passages, records or `groupBy` groups, each standing as one hit), best
 *   first by the adapters' scores, before the cut to `topK`:
 *   1. per source: a source's units are re-ordered among the places they hold
 *      in the list, and a unit of another source never moves;
 *   2. a unit is judged on the hit that stands for it: that hit's source and
 *      its `metadata[field]`;
 *   3. `nearest` parts the source's units into tiers: the caller's own unit
 *      first, then each parent in order, then every other unit together (a
 *      hit with no value among them);
 *   4. inside a tier, its units numbered from 1 in their order, a unit's key
 *      is its number minus the sum of `places` of the `boost` entries it
 *      matches; the tier is ordered by key, a tie to the larger sum, then to
 *      the earlier number;
 *   5. a hit keeps its adapter's `score`: no score is written.
 *
 * Values are compared as a scope term compares them: a stored string or
 * number matches when `String(value)` is the fact, a list (a lookup declared
 * `multiple: true`) when an element does, and `nearest` takes the nearest
 * element. An entry that finds no fact matches nothing. Nothing is dropped or
 * admitted, and nothing in the answer says a hit moved.
 */

import { resolveCallerIdentity, type CallerRecordReader } from '@objectstack/core';
import type { KnowledgeAffinityEntry, KnowledgeHit } from '@objectstack/spec/ai';

/** The caller facts an affinity entry reads (the note's closed list of two). */
export interface AffinityCallerFacts {
  /** The caller's user id, when they are a signed-in user. */
  user?: string;
  /** The caller's primary business unit, then each parent up to the root, as far as the caller may read. */
  businessUnits: readonly string[];
}

/** No facts: no caller, the system identity, or a caller with no user (a failed unit read keeps the `user` fact). */
export const NO_AFFINITY_FACTS: AffinityCallerFacts = Object.freeze({ businessUnits: Object.freeze([]) as readonly string[] });

/** The caller context the facts are read from (a subset of `ExecutionContext`). */
export interface AffinityCaller {
  userId?: unknown;
  isSystem?: unknown;
}

/** Which caller facts a search's declared entries read: only those are resolved. */
export interface AffinityFactNeeds {
  /** An entry reads `caller: 'user'`: the search's own `userId`, no read. */
  user: boolean;
  /** An entry reads `caller: 'business_unit'`: the user row's primary unit, then each unit up the chain. */
  businessUnit: boolean;
}

/** The facts the given entries read (the declared entries of the sources with a hit in the list). */
export function affinityFactNeeds(entries: Iterable<KnowledgeAffinityEntry>): AffinityFactNeeds {
  const needs: AffinityFactNeeds = { user: false, businessUnit: false };
  for (const entry of entries) {
    if (entry.caller === 'user') needs.user = true;
    else if (entry.caller === 'business_unit') needs.businessUnit = true;
  }
  return needs;
}

/**
 * The caller's facts, at most one resolve per search, and only those `needs`
 * names. `user` is the caller's own `userId`, read from the context and never
 * from a row. `business_unit` is the one resolver's chain (`resolveCallerIdentity`),
 * handed the user id alone so it reads no organization row: the user row for
 * the primary unit, then each unit up the chain, every read AS the caller. A
 * fault on those reads other than a refusal is handed to `onUnitFault` and
 * leaves the chain empty, keeping the `user` fact; with no `onUnitFault` it
 * is thrown. The system identity, and a caller with no user, have no facts.
 */
export async function resolveAffinityFacts(
  caller: AffinityCaller | undefined,
  read: CallerRecordReader,
  needs: AffinityFactNeeds,
  onUnitFault?: (err: unknown) => void,
): Promise<AffinityCallerFacts> {
  if (!caller || caller.isSystem === true) return NO_AFFINITY_FACTS;
  const userId = typeof caller.userId === 'string' && caller.userId !== '' ? caller.userId : undefined;
  if (userId === undefined) return NO_AFFINITY_FACTS;
  let businessUnits: readonly string[] = [];
  if (needs.businessUnit) {
    try {
      const identity = await resolveCallerIdentity({ userId }, read);
      businessUnits = (identity.businessUnits ?? []).map((unit) => unit.id);
    } catch (err) {
      if (onUnitFault === undefined) throw err;
      onUnitFault(err);
    }
  }
  return { ...(needs.user ? { user: userId } : {}), businessUnits };
}

/** The elements of a stored value a fact is compared with: strings and numbers, as `String(value)`. */
export function elementsOf(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];
  const out: string[] = [];
  for (const element of list) {
    if (typeof element === 'string' || typeof element === 'number') out.push(String(element));
  }
  return out;
}

/** Whether a `boost` entry matches the stored value. */
function boostMatches(entry: KnowledgeAffinityEntry, elements: readonly string[], facts: AffinityCallerFacts): boolean {
  if (entry.caller === 'user') return facts.user !== undefined && elements.includes(facts.user);
  return elements.some((element) => facts.businessUnits.includes(element));
}

/** The tier of a unit under a `nearest` entry: the chain index of its nearest element, else the chain's length. */
function nearestTier(elements: readonly string[], chain: readonly string[]): number {
  let tier = chain.length;
  for (const element of elements) {
    const at = chain.indexOf(element);
    if (at !== -1 && at < tier) tier = at;
  }
  return tier;
}

/**
 * Re-order `units` by the affinity their sources declare, per source among
 * the places that source's units hold. `hitOf` names the hit standing for a
 * unit; `entriesOf` answers a hit's source's entries (by the `sourceId` the
 * hit carries). Answers the list (a new array; `units` is not mutated) and
 * how many units now stand at another place, for the `debug` log.
 */
export function orderByAffinity<T>(
  units: readonly T[],
  hitOf: (unit: T) => KnowledgeHit,
  entriesOf: (sourceId: string) => readonly KnowledgeAffinityEntry[] | undefined,
  facts: AffinityCallerFacts,
): { units: T[]; moved: number } {
  const out = [...units];
  const placesBySource = new Map<string, number[]>();
  units.forEach((unit, i) => {
    const sourceId = hitOf(unit).sourceId;
    const entries = entriesOf(sourceId);
    if (!entries || entries.length === 0) return;
    const places = placesBySource.get(sourceId);
    if (places) places.push(i);
    else placesBySource.set(sourceId, [i]);
  });
  let moved = 0;
  for (const [sourceId, places] of placesBySource) {
    const entries = entriesOf(sourceId)!;
    const nearest = entries.find((entry) => entry.mode === 'nearest');
    const boosts = entries.filter((entry) => entry.mode === 'boost');
    const judged = places.map((place) => {
      const metadata = hitOf(units[place]!).metadata ?? {};
      const tier = nearest ? nearestTier(elementsOf(metadata[nearest.field]), facts.businessUnits) : 0;
      let sum = 0;
      for (const entry of boosts) {
        if (boostMatches(entry, elementsOf(metadata[entry.field]), facts)) sum += entry.places ?? 0;
      }
      return { place, tier, sum, number: 0, key: 0 };
    });
    // Number each unit from 1 inside its tier, in the order the list holds them.
    const countInTier = new Map<number, number>();
    for (const unit of judged) {
      const number = (countInTier.get(unit.tier) ?? 0) + 1;
      countInTier.set(unit.tier, number);
      unit.number = number;
      unit.key = number - unit.sum;
    }
    const ordered = [...judged].sort((a, b) =>
      a.tier - b.tier || a.key - b.key || b.sum - a.sum || a.number - b.number);
    ordered.forEach((unit, i) => {
      const place = places[i]!;
      if (unit.place !== place) moved++;
      out[place] = units[unit.place]!;
    });
  }
  return { units: out, moved };
}
