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

import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { fill } from '../positions/positionsCopy.js';
import type { PermissionSetsC } from './permissionSetsCopy.js';
import {
  directHolderCountOf,
  setHolderCountOf,
  usedByPositionsOf,
  type ServedPermissionSetUsage,
} from './permissionSetsModel.js';

const EN = {
  noPosition: 'No position uses it.',
  held: '{n} {n|person holds|people hold} it directly. After deleting they lose these permissions at once.',
  unknown: 'Whether anyone holds it could not be read. After deleting, anyone who does loses these permissions at once.',
  heldHere: '{n} {n|person|people} in this organization {n|holds|hold} it directly. After deleting they lose these permissions at once.',
  unusedHere: 'No position uses it, and nobody in this organization holds it.',
  elsewhere: 'People are counted in this organization only: while anyone in another organization holds it, it is not deleted.',
};

const ZH: Record<keyof typeof EN, string> = {
  noPosition: '没有岗位使用。',
  held: '有 {n} 人直接持有。删除后他们立即失去这些权限。',
  unknown: '没能读取是否有人持有它。如果有，删除后他们立即失去这些权限。',
  heldHere: '本组织有 {n} 人直接持有。删除后他们立即失去这些权限。',
  unusedHere: '没有岗位使用，本组织也没有人持有。',
  elsewhere: '人数只算本组织：其他组织里只要还有人持有，就不会删除。',
};

/**
 * The sentences for a set no served position uses: who loses it, or that who
 * holds it is unknown. `null` when nobody holds it.
 */
function holdersWithoutPosition(t: typeof EN, set: ServedPermissionSetUsage, oneOrganization: boolean): string[] | null {
  // Everyone the set reaches; with no position using it, each of them holds it by a grant of their own.
  const n = setHolderCountOf(set) ?? directHolderCountOf(set);
  const positionsServed = usedByPositionsOf(set) !== null;
  if (positionsServed && n === 0) return null;
  return [positionsServed ? t.noPosition : '', n ? fill(oneOrganization ? t.held : t.heldHere, { n }) : t.unknown].filter(Boolean);
}

/**
 * What the confirmation says before "this cannot be undone": who uses the set.
 * `positions` are the labels of the positions using it, joined; `c` is the
 * page's copy, which holds the sentences that need no organization.
 */
export function deleteReach(
  locale: string,
  c: PermissionSetsC,
  set: ServedPermissionSetUsage,
  { positions, oneOrganization }: { positions: string; oneOrganization: boolean },
): string[] {
  if (positions) return [c('delete.used', { positions })];
  const t = isZhLocale(locale) ? ZH : EN;
  const here = holdersWithoutPosition(t, set, oneOrganization) ?? [oneOrganization ? c('delete.unused') : t.unusedHere];
  return oneOrganization ? here : [...here, t.elsewhere];
}
