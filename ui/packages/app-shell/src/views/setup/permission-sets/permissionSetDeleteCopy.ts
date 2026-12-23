// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the delete confirmation of a permission set says when no position uses
 * the set (objectstack#42386). A person can hold a set directly, with no
 * position in between, so "no position" never answers "nobody": the sentence
 * that says nobody uses the set is the page's own, and only for a set the
 * server counted no holder of. A count the server did not serve is said as
 * unknown, never as nobody.
 */

import { isZhLocale } from '../../metadata-admin/schema-field-label.js';
import { fill } from '../positions/positionsCopy.js';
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
};

const ZH: Record<keyof typeof EN, string> = {
  noPosition: '没有岗位使用。',
  held: '有 {n} 人直接持有。删除后他们立即失去这些权限。',
  unknown: '没能读取是否有人持有它。如果有，删除后他们立即失去这些权限。',
};

/**
 * The sentences for a set no served position uses: who loses it, or that who
 * holds it is unknown. `null` when nobody holds it.
 */
export function holdersWithoutPosition(locale: string, set: ServedPermissionSetUsage): string[] | null {
  const t = isZhLocale(locale) ? ZH : EN;
  // Everyone the set reaches; with no position using it, each of them holds it by a grant of their own.
  const n = setHolderCountOf(set) ?? directHolderCountOf(set);
  const positionsServed = usedByPositionsOf(set) !== null;
  if (positionsServed && n === 0) return null;
  return [positionsServed ? t.noPosition : '', n ? fill(t.held, { n }) : t.unknown].filter(Boolean);
}
