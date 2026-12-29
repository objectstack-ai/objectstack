/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Can the user a sharing grant names open the object it shares at all?
 * (objectstack#39419, ruling 7406165681, option A.)
 *
 * A record share and a sharing rule widen WHICH ROWS a user reaches. They
 * never grant the object: the object permission is the gate before sharing
 * (`content/docs/permissions/authorization.mdx`). So a share to someone whose
 * permission sets grant no read on the object saves, lists on Setup → Record
 * Shares like a live one, and opens nothing. This module asks the served
 * access-explain door (`POST /api/v1/security/explain`, ADR-0090 D6) the
 * question for the recipient cell, which draws a mark beside the name when the
 * answer is a positive denial at the object-permission layer.
 *
 * ## Which rows ask, and what
 *
 * The cell sees its row (`dependentValues`), not its object. A row asks only
 * when it is a sharing grant to a named user, read off the row's own columns:
 *
 * - `recipient_type` is `user` (every stored share names one: a rule's other
 *   recipient kinds are expanded to users when the shares are written), and
 *   the cell's value is that user's id;
 * - `object_name` names the shared object;
 * - `access_level` is on the row: the sharing level a record share and a
 *   sharing rule carry, and an assignment rule or a queue member does not.
 *   Both share objects declare it in `highlightFields`, which every list
 *   fetches, and a record page hands the face the whole record.
 *
 * Then a SHARE row (it carries `record_id`, the shared record) asks about that
 * record, and a RULE row (it carries neither `record_id` nor `source`) asks
 * about the object. A row that fits neither asks nothing.
 *
 * ## A mark needs a positive denial
 *
 * A record answer marks only on `decidedBy: 'object_crud'` with `visible:
 * false`; an object answer only on the `object_crud` layer's `denies` with
 * `allowed: false`. Everything else is "no mark": a refused ask (a viewer the
 * door does not admit to explaining another user), a failed or malformed one,
 * a record the viewer cannot read (answered with no decider), and a denial
 * decided at any other layer. So a failure of this module draws today's cell,
 * never a wrong mark.
 *
 * ## One call per page per (user, object)
 *
 * The asks of every cell drawn in one pass are gathered for a tick and sent as
 * ONE batch per (user, object) (`recordIds`, split under the server's cap,
 * `EXPLAIN_BATCH_MAX_RECORD_IDS`); object asks share one call per (user,
 * object) while it is on the wire. Nothing is cached past the answer, so a
 * page drawn after a permission set changes asks again and the mark follows.
 */

import * as React from 'react';
import { EXPLAIN_BATCH_MAX_RECORD_IDS } from '@objectstack/spec/browser-safe';
import type { ExplainRequest } from '@objectstack/spec/security';
import { SchemaRendererContext, type ApiFetch } from '@object-ui/react';

/** What one recipient cell asks the explain door. */
export type RecipientAccessAsk =
  | { readonly kind: 'record'; readonly userId: string; readonly object: string; readonly recordId: string }
  | { readonly kind: 'object'; readonly userId: string; readonly object: string };

/** `denied`: a positive object-layer denial. `clear`: an answer that is not one. */
type AccessVerdict = 'denied' | 'clear';

const EXPLAIN_ROUTE = '/api/v1/security/explain';

const nonEmpty = (v: unknown): v is string => typeof v === 'string' && v !== '';

/**
 * The question a recipient cell's row asks, or `null` when it asks none (see
 * the header for which rows ask).
 */
export function recipientAccessAskOf(
  value: unknown,
  row: Readonly<Record<string, unknown>> | undefined,
): RecipientAccessAsk | null {
  if (!row || row.recipient_type !== 'user' || !nonEmpty(value)) return null;
  const object = row.object_name;
  if (!nonEmpty(object) || !('access_level' in row)) return null;
  if (nonEmpty(row.record_id)) return { kind: 'record', userId: value, object, recordId: row.record_id };
  if (!('record_id' in row) && !('source' in row)) return { kind: 'object', userId: value, object };
  return null;
}

interface PendingRecords {
  readonly waiters: Map<string, Array<(verdict: AccessVerdict | undefined) => void>>;
}

/** Record asks gathered for the next flush, per fetch, per (user, object). */
const pendingRecordAsks = new WeakMap<ApiFetch, Map<string, PendingRecords>>();
/** Object asks on the wire, per fetch, per (user, object). */
const objectAsksInFlight = new WeakMap<ApiFetch, Map<string, Promise<AccessVerdict | undefined>>>();

const pairKey = (userId: string, object: string) => JSON.stringify([userId, object]);

/** POST one explain request; the parsed body, or `undefined` for any refusal or failure. */
async function postExplain(doFetch: ApiFetch, body: ExplainRequest): Promise<unknown> {
  try {
    const res = await doFetch(EXPLAIN_ROUTE, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(body),
    });
    if (!res.ok) return undefined;
    return await res.json();
  } catch {
    return undefined;
  }
}

/** One batch's verdicts, by record id. The ordering contract is checked, not trusted. */
async function askRecordChunk(
  doFetch: ApiFetch,
  userId: string,
  object: string,
  chunk: readonly string[],
): Promise<Map<string, AccessVerdict>> {
  const body = { object, operation: 'read', userId, recordIds: [...chunk] } satisfies ExplainRequest;
  const decision = await postExplain(doFetch, body);
  const records = (decision as { records?: unknown } | null | undefined)?.records;
  const verdicts = new Map<string, AccessVerdict>();
  if (!Array.isArray(records) || records.length !== chunk.length) return verdicts;
  chunk.forEach((id, index) => {
    const entry = records[index] as { recordId?: unknown; visible?: unknown; decidedBy?: unknown } | undefined;
    if (!entry || typeof entry.visible !== 'boolean' || entry.recordId !== id) return;
    verdicts.set(id, entry.visible === false && entry.decidedBy === 'object_crud' ? 'denied' : 'clear');
  });
  return verdicts;
}

function flushRecordAsks(doFetch: ApiFetch, key: string, userId: string, object: string): void {
  const byPair = pendingRecordAsks.get(doFetch);
  const pending = byPair?.get(key);
  if (!byPair || !pending) return;
  byPair.delete(key);
  const ids = [...pending.waiters.keys()];
  for (let start = 0; start < ids.length; start += EXPLAIN_BATCH_MAX_RECORD_IDS) {
    const chunk = ids.slice(start, start + EXPLAIN_BATCH_MAX_RECORD_IDS);
    void askRecordChunk(doFetch, userId, object, chunk).then((verdicts) => {
      for (const id of chunk) for (const resolve of pending.waiters.get(id) ?? []) resolve(verdicts.get(id));
    });
  }
}

/** The verdict for one shared record, asked in the page's batch for its (user, object). */
function askRecord(doFetch: ApiFetch, userId: string, object: string, recordId: string): Promise<AccessVerdict | undefined> {
  let byPair = pendingRecordAsks.get(doFetch);
  if (!byPair) {
    byPair = new Map();
    pendingRecordAsks.set(doFetch, byPair);
  }
  const key = pairKey(userId, object);
  let pending = byPair.get(key);
  if (!pending) {
    pending = { waiters: new Map() };
    byPair.set(key, pending);
    setTimeout(() => flushRecordAsks(doFetch, key, userId, object), 0);
  }
  const waiters = pending.waiters;
  return new Promise((resolve) => {
    const list = waiters.get(recordId) ?? [];
    list.push(resolve);
    waiters.set(recordId, list);
  });
}

/** The object-level verdict for (user, object), one call while it is on the wire. */
function askObject(doFetch: ApiFetch, userId: string, object: string): Promise<AccessVerdict | undefined> {
  let byPair = objectAsksInFlight.get(doFetch);
  if (!byPair) {
    byPair = new Map();
    objectAsksInFlight.set(doFetch, byPair);
  }
  const key = pairKey(userId, object);
  const inFlight = byPair.get(key);
  if (inFlight) return inFlight;
  const body = { object, operation: 'read', userId } satisfies ExplainRequest;
  const ask = postExplain(doFetch, body).then((decision): AccessVerdict | undefined => {
    const d = decision as { allowed?: unknown; layers?: unknown } | null | undefined;
    if (!d || typeof d.allowed !== 'boolean' || !Array.isArray(d.layers)) return undefined;
    const crud = d.layers.find((l) => (l as { layer?: unknown } | null)?.layer === 'object_crud') as { verdict?: unknown } | undefined;
    return d.allowed === false && crud?.verdict === 'denies' ? 'denied' : 'clear';
  });
  byPair.set(key, ask);
  const settle = () => {
    if (byPair?.get(key) === ask) byPair.delete(key);
  };
  ask.then(settle, settle);
  return ask;
}

/**
 * Whether the user a recipient cell names is positively denied read on the
 * shared object (see the header). `false` while unasked, unanswered, refused
 * or failed: the cell then draws as it did before.
 */
export function useRecipientObjectDenied(
  value: unknown,
  row: Readonly<Record<string, unknown>> | undefined,
): boolean {
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  const ask = recipientAccessAskOf(value, row);
  const key = ask ? JSON.stringify([ask.kind, ask.userId, ask.object, ask.kind === 'record' ? ask.recordId : '']) : '';
  const [answer, setAnswer] = React.useState<{ key: string; denied: boolean }>({ key: '', denied: false });
  React.useEffect(() => {
    if (!ask) return undefined;
    const doFetch: ApiFetch | undefined = apiFetch ?? (typeof fetch === 'function' ? fetch : undefined);
    if (!doFetch) return undefined;
    let live = true;
    const verdict = ask.kind === 'record'
      ? askRecord(doFetch, ask.userId, ask.object, ask.recordId)
      : askObject(doFetch, ask.userId, ask.object);
    void verdict.then((v) => {
      if (live) setAnswer({ key, denied: v === 'denied' });
    });
    return () => {
      live = false;
    };
    // `key` carries every member of `ask`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, apiFetch]);
  return answer.key === key && key !== '' && answer.denied;
}
