// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An approval that ends without approving puts no value back where the record
 * is another approval's (`leftToOtherApprovals`). Where that other one has not
 * been approved to its end, it may still end without approving, and then puts
 * back only what its own save replaced: a value of the approval that ended
 * first, which nobody approved.
 *
 * So the approval that ends leaves its older values with the other one
 * (`handed_over_values`, `held-readings-store.ts`), whose restore writes them
 * instead of its own. Where the other one is approved, nothing reads them.
 *
 * What is left: every field the ending approval would have put back, a field
 * first changed in its open revise window included. Not a field that moved
 * while its request held the record, and not the other one's own status field.
 * Where the other approval is the older of the two (it was sent back and has
 * opened again since), its own values are the older ones: only the fields it
 * does not hold are left to it.
 *
 * Written after the ending approval's claim, so an approval that goes on
 * leaves nothing. It never fails the close: a handover that cannot be read or
 * written is logged, and the other approval puts back its own values.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import { HELD_READINGS_COLUMN } from '../payload-redaction-middleware.js';
import { carriedPriorValues, grownPriorValues, heldFieldKindOf, storedHeldReadings, withHandedOverValues } from './held-readings-store.js';
import { parseJson } from './parse-json.js';
import {
  approvalRequests,
  decide,
  readRecord,
  restoreSwitchedOff,
  type PriorValuesRestoreHost,
  type RestoreAt,
} from './prior-values-restore.js';
import { fieldTypesOf } from './stored-value-equality.js';

const statusFieldOf = (request: Record<string, any>): string | null => {
  const field = parseJson<Record<string, unknown>>(request.node_config_json, {})?.approvalStatusField;
  return typeof field === 'string' && field ? field : null;
};

const openedAt = (requests: readonly any[]): number => new Date(requests[0]?.created_at).getTime();

/** Leave the values `at`'s restore would have put back with `heir`, another approval's latest request on the record. */
export async function handOverPriorValues(
  host: Pick<PriorValuesRestoreHost, 'engine' | 'logger' | 'systemContext'>,
  at: Pick<RestoreAt, 'request' | 'movedTest'>,
  heir: Record<string, any>,
): Promise<void> {
  const { request } = at;
  if (restoreSwitchedOff(request)) return;
  const object = String(request.object_name);
  const recordId = String(request.record_id);
  try {
    const own = await approvalRequests(host, request);
    const carry = carriedPriorValues(own);
    if (!carry || carry.carried === undefined) return;
    let set = withHandedOverValues(own, carry.carried);
    const live = set ? await readRecord(host, object, recordId) : undefined;
    if (!set || !live) return;
    const held = storedHeldReadings(request) ?? {};
    if (request.status === 'returned' && held.send_back_reading) {
      const kind = heldFieldKindOf(host.engine, object, statusFieldOf(request)) ?? Object.keys(live);
      set = grownPriorValues(set, held.send_back_reading, live, kind) ?? set;
    }

    const theirs = await approvalRequests(host, heir);
    const keep = new Set(Object.keys(
      openedAt(own) > openedAt(theirs) ? withHandedOverValues(theirs, carriedPriorValues(theirs)?.carried ?? null) ?? {} : {},
    ));
    const { fields } = decide(set, live, held.opening_reading, at.movedTest, fieldTypesOf(host.engine, object), () => []);
    const handed = Object.fromEntries(Object.entries(set).filter(([field]) =>
      fields[field] !== 'moved' && field !== statusFieldOf(heir) && !keep.has(field)));
    if (Object.keys(handed).length === 0) return;

    const row = theirs.find((r: any) => String(r?.id) === String(heir.id));
    const readings = storedHeldReadings(row) ?? {};
    await host.engine.update('sys_approval_request', {
      id: heir.id,
      [HELD_READINGS_COLUMN]: JSON.stringify({ ...readings, handed_over_values: { ...readings.handed_over_values, ...handed } }),
    }, {
      // It may have ended since it was read, and then restores nothing more.
      expect: { status: heir.status },
      // A decided request keeps the time it was decided as its last change.
      context: heir.status === 'approved' ? { ...host.systemContext, preserveAudit: true } : host.systemContext,
    });
  } catch (err: any) {
    host.logger?.warn?.('[approvals] the older values of an approval that ended could not be left with the other approval on its record', {
      request: request.id, heir: heir.id, object, record: recordId, error: err?.message ?? String(err),
    });
  }
}
