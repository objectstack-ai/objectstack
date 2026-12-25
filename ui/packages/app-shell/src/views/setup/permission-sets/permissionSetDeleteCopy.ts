// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the delete confirmation of a permission set says when no position uses
 * the set (objectstack#42386). A person can hold a set directly, with no
 * position in between, so "no position" never answers "nobody": the sentence
 * that says nobody uses the set is the page's own, and only for a set the
 * server counted no holder of. A count the server did not serve is said as
 * unknown, never as nobody.
 *
 * With several organizations in the environment (objectstack#43413) the people
 * counted here are the active organization's, while the server refuses the
 * delete for an assignment in any of them. So each sentence about people names
 * the organization, and `elsewhere` says what an assignment in another one
 * does. ⛔ `elsewhere` is one fixed sentence: it may not say, or vary by,
 * whether anyone there holds the set. A set a position uses needs neither: it
 * counts nobody, and is not deleted before the position gives it up.
 */

import type { PermissionSetsC } from './permissionSetsCopy.js';
import {
  directHolderCountOf,
  setHolderCountOf,
  usedByPositionsOf,
  type ServedPermissionSetUsage,
} from './permissionSetsModel.js';

/**
 * The sentences for a set no served position uses: who loses it, or that who
 * holds it is unknown. `null` when nobody holds it.
 */
function holdersWithoutPosition(c: PermissionSetsC, set: ServedPermissionSetUsage, oneOrganization: boolean): string[] | null {
  // Everyone the set reaches; with no position using it, each of them holds it by a grant of their own.
  const n = setHolderCountOf(set) ?? directHolderCountOf(set);
  const positionsServed = usedByPositionsOf(set) !== null;
  if (positionsServed && n === 0) return null;
  return [
    positionsServed ? c('delete.noPosition') : '',
    n ? c(oneOrganization ? 'delete.held' : 'delete.heldHere', { count: n }) : c('delete.unknown'),
  ].filter(Boolean);
}

/**
 * What the confirmation says before "this cannot be undone": who uses the set.
 * `positions` are the labels of the positions using it, joined; `c` is the page's copy.
 */
export function deleteReach(
  c: PermissionSetsC,
  set: ServedPermissionSetUsage,
  { positions, oneOrganization }: { positions: string; oneOrganization: boolean },
): string[] {
  if (positions) return [c('delete.used', { positions })];
  const here = holdersWithoutPosition(c, set, oneOrganization) ?? [c(oneOrganization ? 'delete.unused' : 'delete.unusedHere')];
  return oneOrganization ? here : [...here, c('delete.elsewhere')];
}
