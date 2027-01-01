/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The Claim affordance on a record that sits in an ownership queue
 * (objectstack ADR-0142 D3/D4).
 *
 * A record SITS IN queue Q when its `owner_id` is empty and its system-managed
 * `queue` column names Q. A claim is an ordinary update of `owner_id` to the
 * caller's own id: the server's ownership gate admits it when the record is
 * unowned and the sharing model positively admits the caller (a member of the
 * queue is the common case), and writes it on the condition that the owner is
 * still empty: exactly one claim lands. A losing claim whose check saw the
 * record unowned answers `409 CONCURRENT_UPDATE` ("the record was taken"); one
 * whose check ran after the owner was set answers what any request gets at
 * that moment, `404` when the record left the caller's sight and `403` when
 * the caller can still read it (ADR-0142 D4 as ruled on objectstack#39065).
 *
 * To a holder of `allowTransfer` the gate gives no such condition: the same
 * update is a transfer. Claim means "if nobody has it" whoever presses, so the
 * write also carries the version of the record the page shows
 * (objectstack#47606). Taking a record from somebody is Change Owner's.
 *
 * The server is the only judge. This module holds two reads and one write:
 *
 *  - {@link recordSitsInQueue} reads the record's own two columns to decide
 *    whether there is anything to ASK about. It judges no right: a record that
 *    sits in no queue has no Claim button, whoever looks at it.
 *  - {@link useQueueClaimOffered} asks the explain engine whether a claim of
 *    THIS record by THIS user is admitted (`POST /api/v1/security/explain`,
 *    `operation: 'transfer'`) and reads the `queue_claim` attribution the
 *    engine reports from the same sharing verdict the gate reads. The button
 *    renders only on `admits`. ⛔ No membership test, no permission arithmetic
 *    here: a second client-side judge is exactly what the server's answer
 *    replaces.
 *  - {@link claimQueuedRecord} sends `{ owner_id: <self> }` through the normal
 *    update path, at the version the page loaded, and reports the server's
 *    answer as it came: claimed, taken by someone else (the 409), no longer
 *    waiting to be claimed (a 404 or 403), or refused for another reason.
 *
 * Unlike `useRecordEditable`, the probe FAILS CLOSED: Edit is an affordance the
 * record already has and a hint must never hide it; Claim exists only where
 * the server says it applies, so no answer means no button.
 */
import * as React from 'react';
import { SchemaRendererContext, dataChangeMatches, subscribeDataChanges, useDataInvalidation } from '@object-ui/react';
import { usePermissions } from '@object-ui/permissions';
import { isConcurrentUpdateError } from './ConcurrentUpdateDialog';

/**
 * The queue a record sits in, or `null`: `owner_id` empty and `queue` a
 * non-empty name (ADR-0142 D3). With an owner, `queue` is only the record's
 * home queue and nothing sits anywhere.
 */
export function recordSitsInQueue(record: unknown): string | null {
  if (!record || typeof record !== 'object') return null;
  const r = record as { owner_id?: unknown; queue?: unknown };
  const owner = r.owner_id;
  const unowned = owner == null || owner === '';
  return unowned && typeof r.queue === 'string' && r.queue !== '' ? r.queue : null;
}

/**
 * Does an explain decision for `operation: 'transfer'` admit the principal's
 * CLAIM of the record? True exactly when a layer's record attribution carries
 * the `queue_claim` rule with `effect: 'admits'` — the engine's report of the
 * sharing verdict the ownership gate reads for a claim — or, for the record
 * page's verdict form, when its `queueClaim` says so. Anything else,
 * including a malformed answer, is `false`.
 */
export function queueClaimAdmitted(decision: unknown): boolean {
  // objectstack#41787 — the record page's verdict form carries the attribution
  // as one fact, `queueClaim`, in place of the per-layer trace.
  const queueClaim = (decision as { queueClaim?: unknown } | null | undefined)?.queueClaim;
  if (typeof queueClaim === 'boolean') return queueClaim;
  const layers = (decision as { layers?: unknown } | null | undefined)?.layers;
  if (!Array.isArray(layers)) return false;
  return layers.some((layer) => {
    const rules = (layer as { record?: { rules?: unknown } } | null | undefined)?.record?.rules;
    return Array.isArray(rules) && rules.some((rule) => {
      const r = rule as { kind?: unknown; effect?: unknown } | null | undefined;
      return r?.kind === 'queue_claim' && r.effect === 'admits';
    });
  });
}

/**
 * objectstack#27627 — transfer decisions the record page's ONE read
 * (`DataSource.getRecordPage`) answered, by principal, object and record, so
 * {@link useQueueClaimOffered} reads them instead of asking. A data change on
 * the record drops its entry (the bus's own matching rule), so the re-ask that
 * change triggers goes to the server; the next open of the record seeds anew.
 */
const seededClaimDecisions = new Map<string, Promise<unknown>>();

subscribeDataChanges((change) => {
  for (const key of Array.from(seededClaimDecisions.keys())) {
    const [, object, recordId] = JSON.parse(key) as [string | null, string, string];
    if (dataChangeMatches(change, object, recordId)) seededClaimDecisions.delete(key);
  }
});

/**
 * Hand {@link useQueueClaimOffered} the transfer decision the record page's
 * payload carries for this principal and record: the body
 * `POST /security/explain` answers, or `undefined` for a refused part (no
 * admission, as a refused read).
 */
export function seedQueueClaimDecision(
  principal: string | null,
  objectName: string,
  recordId: string,
  decision: Promise<unknown>,
): void {
  decision.catch(() => undefined);
  seededClaimDecisions.set(JSON.stringify([principal, objectName, recordId]), decision);
}

/** Test seam — forgets every seeded transfer decision. */
export function __clearSeededClaimDecisions(): void {
  seededClaimDecisions.clear();
}

/**
 * Whether to offer Claim on this record: asked of the server only for a record
 * that sits in a queue, with a known acting user, and answered `true` only
 * when the server admits the claim. Re-asked when the record changes on the
 * data-invalidation bus (a claim by this tab lands there) and when the acting
 * user changes. A failed or unanswered probe is `false`.
 */
export function useQueueClaimOffered(
  objectName: string | undefined,
  recordId: string | undefined,
  sitting: boolean,
): boolean {
  const principal = usePermissions().userId ?? null;
  const invalidationNonce = useDataInvalidation(objectName, recordId);
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const [offered, setOffered] = React.useState(false);

  React.useEffect(() => {
    setOffered(false);
    if (!sitting || !objectName || !recordId || !principal) return;
    let cancelled = false;
    const seeded = seededClaimDecisions.get(JSON.stringify([principal, objectName, recordId]));
    (async () => {
      try {
        if (seeded) {
          const decision = await seeded;
          if (!cancelled) setOffered(queueClaimAdmitted(decision));
          return;
        }
        const doFetch = apiFetch ?? fetch;
        const res = await doFetch('/api/v1/security/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ object: objectName, operation: 'transfer', recordId }),
        });
        if (!res.ok) return;
        const decision = await res.json();
        if (!cancelled) setOffered(queueClaimAdmitted(decision));
      } catch {
        // No answer is not an admission: the button stays away.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [objectName, recordId, sitting, principal, apiFetch, invalidationNonce]);

  return offered;
}

/** The server's answer to a claim, as the Claim affordance reports it. */
export type QueueClaimOutcome =
  | { readonly outcome: 'claimed' }
  /** `409 CONCURRENT_UPDATE`: another user took the record first. */
  | { readonly outcome: 'taken' }
  /**
   * `404` or `403` straight after a claim, or a record that has left its queue
   * since and has no owner: the record is no longer waiting to be claimed. It
   * may have been claimed by someone else, moved or deleted; a refusal does not
   * say which, so neither does the caller.
   */
  | { readonly outcome: 'unavailable'; readonly error: unknown }
  /** Any other refusal, carried as thrown so the caller can say what it was. */
  | { readonly outcome: 'refused'; readonly error: unknown };

/**
 * The HTTP status a refused write carries: `httpStatus` as the ObjectStack
 * client sets it, or `status` / `statusCode` as a raw fetch caller does (the
 * spellings `is404Error` in `@object-ui/data-objectstack` reads).
 */
function refusalStatusOf(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const e = error as { httpStatus?: unknown; status?: unknown; statusCode?: unknown };
  for (const s of [e.httpStatus, e.status, e.statusCode]) {
    if (typeof s === 'number') return s;
  }
  return undefined;
}

/** The one write a claim is: `owner_id` set to the caller, through `update`. */
export interface ClaimWriter {
  update(
    objectName: string,
    recordId: string,
    data: Record<string, unknown>,
    opts?: { ifMatch?: string },
  ): Promise<unknown>;
}

/** Versions one press tries before it gives up on a record that keeps changing. */
const CLAIM_TRIES = 5;

/**
 * Claim a record: `{ owner_id: <userId> }` through the normal update path,
 * nothing else in the payload — the queue column stays as it is, because a
 * claim leaves the home queue unchanged (ADR-0142 D4). The server decides;
 * this reports which answer it gave.
 *
 * `seen` is the record as the page shows it, unowned. Its `updated_at` goes
 * with the write, so a record somebody claimed since is not taken from them,
 * also when the one who presses could transfer it (objectstack#47606). Any
 * other change moves the version too: a `409` whose current record still sits
 * in a queue is tried again at that version, and the last one of a record that
 * never stops changing is reported as refused. Without a version (hidden from
 * the user, or not kept by the object) the write goes unguarded, and only the
 * gate's own condition is left, which a holder of `allowTransfer` does not get.
 */
export async function claimQueuedRecord(
  writer: ClaimWriter,
  objectName: string,
  recordId: string,
  userId: string,
  seen?: { readonly updated_at?: unknown } | null,
): Promise<QueueClaimOutcome> {
  let version = seen?.updated_at;
  for (let tries = 1; ; tries++) {
    try {
      await writer.update(
        objectName, recordId, { owner_id: userId },
        ...(typeof version === 'string' && version ? [{ ifMatch: version }] : []),
      );
      return { outcome: 'claimed' };
    } catch (error) {
      if (isConcurrentUpdateError(error)) {
        const current = error.currentRecord;
        if (!current) return { outcome: 'taken' };
        const owner = current.owner_id;
        if (owner === userId) return { outcome: 'claimed' };
        if (owner != null && owner !== '') return { outcome: 'taken' };
        // An owner the user may not read is none to report, and none to rule out.
        if (owner === undefined) return { outcome: 'refused', error };
        if (recordSitsInQueue(current) === null) return { outcome: 'unavailable', error };
        if (!error.currentVersion || tries === CLAIM_TRIES) return { outcome: 'refused', error };
        version = error.currentVersion;
        continue;
      }
      const status = refusalStatusOf(error);
      if (status === 404 || status === 403) return { outcome: 'unavailable', error };
      return { outcome: 'refused', error };
    }
  }
}
