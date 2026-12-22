// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38150 — the console's half of the move door (ADR-0084's
 * amendment of 2026-11-26, "Loose items stay where they are, and one door
 * moves them"; ruling 7184753035, question 3): a selection of loose items,
 * one, several or every loose item of a type, moved into one package through
 * `POST /api/v1/packages/:id/move-in`.
 *
 * Invariants:
 *  - What is loose is `isPackageLessItem` on the served `_packageId`, the one
 *    reading; never `classifyProvenance`, which also files a `.custom` pair
 *    item and a served overlay as "runtime".
 *  - objectstack#38776 — and loose is what the door moves: a record the
 *    platform registered (`_provenance: 'platform'` with no package, the
 *    metadata service's `isPlatformOrigin`) is not loose, because the door's
 *    judgement leaves it out (`isPlatformRecordRow`) and answers `NOT_LOOSE`.
 *    The list's "Loose" value and the Packages page banner read this one
 *    predicate, so neither offers a move the door refuses.
 *  - The answer is the server's. A refusal arrives as a 422 whose details are
 *    the whole answer (`outcome: 'refused'`, every item's own code and
 *    sentence), and is returned as that answer, never re-worded here. Any
 *    other failure throws.
 *  - The confirm step reads a dry run, which runs the judgement made before any
 *    door (loose, target, the object judges, the permission-set owner, the set)
 *    and writes nothing, so a save-door judge can still refuse the real move.
 *    The confirm says so.
 */

import type {
  MoveIntoPackageItem,
  MoveIntoPackageRefusedItem,
  MoveIntoPackageResponse,
} from '@objectstack/spec/api';
import { PACKAGES_API, packagesApiJson } from './packageActions.js';
import { isPackageLessItem } from '../studio-design/studioScope.js';

export type LooseItem = MoveIntoPackageItem;

/** One loose item's key in a selection: its type, name and bundle member. */
export function looseItemKey(item: { type: string; name: string; member?: string | null }): string {
  return `${item.type}\u0000${item.name}\u0000${item.member ?? ''}`;
}

/**
 * The `_provenance` the platform's own registration stamps
 * (`MetadataProvenanceSchema`, `@objectstack/spec/kernel`; the metadata
 * service's `PLATFORM_PROVENANCE`).
 */
const PLATFORM_PROVENANCE = 'platform';

/**
 * Whether a served row is loose: bound to no package (`isPackageLessItem`),
 * and not a record the platform registered, which the move door never moves
 * (objectstack#38776).
 */
export function isLooseRow(item: { _packageId?: unknown; _provenance?: unknown } | null | undefined): boolean {
  return isPackageLessItem(item) && item?._provenance !== PLATFORM_PROVENANCE;
}

/** `items` with `more` added, each once, in the order first named. */
export function withLooseItems(items: readonly LooseItem[], more: readonly LooseItem[]): LooseItem[] {
  const seen = new Set(items.map(looseItemKey));
  const out = [...items];
  for (const item of more) {
    const key = looseItemKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/**
 * The loose items a refused answer names as left behind
 * (`REFERENCE_LEFT_BEHIND`'s `references`) that the selection does not hold
 * yet: what "add them and check again" adds.
 */
export function referencesLeftBehind(items: readonly LooseItem[], refused: readonly MoveIntoPackageRefusedItem[]): LooseItem[] {
  const held = new Set(items.map(looseItemKey));
  const out: LooseItem[] = [];
  for (const r of refused) {
    for (const ref of r.references ?? []) {
      const item = { type: ref.type, name: ref.name };
      const key = looseItemKey(item);
      if (held.has(key)) continue;
      held.add(key);
      out.push(item);
    }
  }
  return out;
}

function isMoveAnswer(value: unknown): value is MoveIntoPackageResponse {
  const v = value as Partial<MoveIntoPackageResponse> | null | undefined;
  return (
    !!v &&
    typeof v === 'object' &&
    (v.outcome === 'moved' || v.outcome === 'would_move' || v.outcome === 'refused') &&
    Array.isArray(v.moved) &&
    Array.isArray(v.refused)
  );
}

/**
 * Ask the move door: `dryRun` answers what the move would do and writes
 * nothing. Resolves with the door's answer, a refusal included; throws on any
 * other failure (the gates' refusals, a fault), with the server's sentence.
 */
export async function moveLooseItems(
  targetPackageId: string,
  items: readonly LooseItem[],
  dryRun: boolean,
): Promise<MoveIntoPackageResponse> {
  try {
    return await packagesApiJson<MoveIntoPackageResponse>(
      `${PACKAGES_API}/${encodeURIComponent(targetPackageId)}/move-in`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, ...(dryRun ? { dryRun: true } : {}) }),
      },
    );
  } catch (err) {
    const details = (err as { details?: unknown } | null)?.details;
    if (isMoveAnswer(details) && details.outcome === 'refused') return details;
    throw err;
  }
}
