// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0148 D2] What an explanation of `delete` says of `allowDeleteOwn`, the
 * grant to delete a record the person OWNS.
 *
 * The object's answer stays the delete grant's: a principal who holds only this
 * key may not delete the object's records, and the `object_crud` layer names
 * the key beside that denial. One record is another question, and its answer is
 * the door's own judgment on the record's stored owner
 * ({@link ownDeleteAdmissionFor}); the layer then answers for the record.
 */

import type { ExplainLayer } from '@objectstack/spec/security';
import { ownDeleteAdmissionFor, ownDeleteKeyOf, type OwnDeleteKey, type OwnDeleteKeyInput } from './own-delete-admission.js';
import { OWNER_FIELD } from './owner-anchor-stamp.js';
import type { PermissionEvaluator } from './permission-evaluator.js';

type LayerContributor = NonNullable<ExplainLayer['contributors']>[number];

/** The key where it is what may admit a delete, and the held sets that carry it. */
export interface ExplainedOwnDelete {
  readonly key: OwnDeleteKey;
  readonly contributors: LayerContributor[];
}

/** What the `object_crud` layer adds to its denial of the object. */
export const OWN_DELETE_KEY_SENTENCE =
  "The 'allowDeleteOwn' grant admits the delete of a record the principal owns, by its id and into the recycle bin, " +
  'and of no other record: explain one record to see whether it is admitted.';

/** The key's say in this delete, `null` where it has none ({@link ownDeleteKeyOf}). */
export function explainedOwnDeleteOf(
  evaluator: PermissionEvaluator,
  input: OwnDeleteKeyInput,
  contributorOf: (setName: string) => LayerContributor,
): ExplainedOwnDelete | null {
  const key = ownDeleteKeyOf(evaluator, input);
  if (!key) return null;
  const contributors = input.caller.permissionSets
    .filter((set) => evaluator.grantsOwnDelete(input.object, [set], { isPrivate: input.isPrivate }))
    .map((set) => contributorOf(String(set.name ?? '?')));
  return { key, contributors };
}

/**
 * Does the key admit the delete of this one record? Writes the answer onto the
 * `object_crud` layer. ⛔ Asked only where the asker may learn that the record
 * exists: the sentence says whether the record is the principal's.
 */
export async function attributeOwnDelete(
  { key, contributors }: ExplainedOwnDelete,
  layers: ExplainLayer[],
  recordId: string,
  fetchRecord: ((object: string, recordId: string, engineOperation: string) => Promise<Record<string, unknown> | null>) | undefined,
): Promise<boolean> {
  const { object, delegator } = key;
  const row = await fetchRecord?.(object, recordId, 'delete').catch(() => null);
  if (!row) return false;
  const { outcome } = await ownDeleteAdmissionFor(
    { ...key, id: recordId },
    async () => row[OWNER_FIELD],
    () => new Error(`delete on '${object}' is not granted`),
  );
  const layer = layers.find((l) => l.layer === 'object_crud');
  if (outcome === 'notOwner') {
    if (layer) layer.detail = `${layer.detail ?? ''} This record is not one the principal owns, so that grant does not admit it.`;
    return false;
  }
  if (layer) {
    layer.verdict = 'grants';
    layer.detail =
      `The delete of this record is granted by 'allowDeleteOwn', because ${delegator ? 'the person the agent acts for' : 'the principal'} ` +
      `owns it. No other record of '${object}' is admitted by that grant. The record's own detail lines are deleted with ` +
      'it, and the delete is refused as a whole where one of them, or a record that refers to them, stands in its way.';
    layer.contributors = contributors;
  }
  return true;
}
