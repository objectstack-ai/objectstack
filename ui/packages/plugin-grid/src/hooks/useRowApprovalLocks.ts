/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Is THIS row locked, and by which lock? (objectstack#35684, ADR-0162 D9)
 *
 * The record-grained `update` verdict a list reads (`useRecordCrudVerdicts`,
 * the explain engine) does not see locks: a closed state is the engine's own
 * judgement and an approval's hold is the approvals plugin's. So the list asks
 * the data layer's ONE lock read for the rows on screen, in ONE request per
 * page (`POST /api/v1/data/:object/locks`, at most
 * `RECORD_LOCKS_MAX_RECORD_IDS` ids each), when the reader first selects a
 * cell or reaches for a row's actions: never on first paint, and never one
 * request per row the selection passes (objectstack#35795). Rows already asked
 * are joined, not asked again; rows a later page or re-read brings are asked
 * on the next select. The approvals-family door
 * (`/api/v1/approvals/records/:object/locks`) is not asked: it answers for a
 * pending request only, and says nothing of a closed state.
 *
 * Each answer says `locked`, and on a locked row which lock holds it
 * (`lockReason`: `closed_state` or `approval`, closed winning when both hold)
 * and whose (`lockSource`: the row's own, `'record'`, or for a master-detail
 * line its master's, `'master'`). An approval answer is read through
 * `resolveApprovalLock`, the record page's one rule, so a list and a record
 * page cannot disagree about a lock; while no read has answered, the row's
 * `approval_status` column stands in, as it does there. Nothing stands in for
 * a closed state: only an answer says a row is closed.
 *
 * While a row's read is on the wire it is `settling`: an edit asked on the
 * cell waits for the answer and says the record is being checked, instead of
 * opening an editor the lock will refuse. A read refused or failing, and a row
 * the caller cannot read, fall back to the column (fail open: the server
 * refuses a locked write whatever this says). A 501 (a data engine without the
 * read) is latched and the read is not sent again.
 *
 * No read is sent at all once discovery has answered without `routes.data`
 * (ADR-0076 D12: the server advertises a key exactly when it serves its
 * doors). Until discovery answers, the read goes out: the adapter's reads wait
 * on the same discovery round trip, so by the time rows are on screen to
 * select, the answer is in.
 *
 * A read that answers re-renders the host (objectstack#35689), so what the
 * grid already says of the selected cell (its `aria-readonly`) follows the
 * lock without waiting for the reader to move: `isLocked`, and the value this
 * hook returns, are new exactly when the answers it reads changed.
 *
 * Delete reads the reason first (ADR-0162 D6 / D9): under `closed_state` a
 * caller's delete is refused for either source, so `deleteRefused` answers
 * `true`; under `approval` the published rule stays — the server deletes a
 * record held by its own approval and cancels the request, while the
 * detail-row lock hook refuses a line's delete while its master is held
 * (objectstack#37231), so only `lockSource: 'master'` refuses it.
 */
import * as React from 'react';
import { RECORD_LOCKS_MAX_RECORD_IDS } from '@objectstack/spec/browser-safe';
import {
  SchemaRendererContext,
  isRouteWithheld,
  resolveApprovalLock,
  useDataInvalidation,
  useDiscovery,
} from '@object-ui/react';

/** Set once a lock read answered 501: the deployment's data engine has no lock read. */
let lockReadAbsent = false;

/** Tests only: forget a 501 latched by an earlier test. */
export function __resetApprovalsServiceLatch(): void {
  lockReadAbsent = false;
}

/** Whose lock holds a locked row: its own, or its master's (a master-detail line). */
export type ApprovalLockSource = 'record' | 'master';

/** Which lock holds a locked row: a declared closed state, or an approval. */
export type RowLockReason = 'closed_state' | 'approval';

/**
 * `'unanswered'` is a read that failed or answered nothing usable. It is not
 * asked again until the object's data is invalidated; until then the row falls
 * back to its `approval_status` column (fail open: the server still refuses a
 * write to a locked record).
 */
type LockAnswer =
  | { locked: boolean; lockSource?: ApprovalLockSource; lockReason?: RowLockReason }
  | 'asking'
  | 'unanswered';

export interface RowApprovalLocks {
  /**
   * Ask the locks of the page's records (the cell-select prefetch): the ids not
   * asked yet go out in one request per `RECORD_LOCKS_MAX_RECORD_IDS`.
   */
  probe: (recordIds: readonly unknown[]) => void;
  /** Whether the row is locked, by either lock, from what has answered so far. */
  isLocked: (recordId: unknown, row: any) => boolean;
  /**
   * Whether a read ANSWERED the row as closed (`lockReason: 'closed_state'`),
   * its own state or its master's. Only an answer says so: a read refused,
   * failed, answering `null`, or not yet asked answers `false`.
   */
  closed: (recordId: unknown) => boolean;
  /**
   * Whether a read ANSWERED the row as one whose delete the server refuses: a
   * closed row (either source), or a row held by its master's approval
   * (`lockSource: 'master'`). A row held by its own approval answers `false`,
   * and so does every row no read answered.
   */
  deleteRefused: (recordId: unknown) => boolean;
  /** The row's lock read while it is on the wire (it settles when it answers or fails), else `null`. */
  settling: (recordId: unknown) => Promise<void> | null;
}

/**
 * One entry of the page read, kept to what the door serves: `lockSource` and
 * `lockReason` only on a locked entry, and only when they name a value the
 * door answers (`RecordLockEntrySchema`, `@objectstack/spec/api`).
 */
function lockAnswerOf(entry: { locked: boolean; lockSource?: unknown; lockReason?: unknown }): LockAnswer {
  if (!entry.locked) return { locked: false };
  const lockSource = entry.lockSource === 'record' || entry.lockSource === 'master' ? entry.lockSource : undefined;
  const lockReason = entry.lockReason === 'closed_state' || entry.lockReason === 'approval' ? entry.lockReason : undefined;
  return {
    locked: true,
    ...(lockSource ? { lockSource } : {}),
    ...(lockReason ? { lockReason } : {}),
  };
}

/** The answer held for one row, if any. */
function answerIn(answers: Map<string, LockAnswer>, recordId: unknown): LockAnswer | undefined {
  return recordId == null ? undefined : answers.get(String(recordId));
}

/** The `{ success, data }` envelope's payload, or the body itself. */
function payloadOf(body: any): any {
  return body && typeof body.success === 'boolean' && 'data' in body ? body.data : body;
}

export function useRowApprovalLocks(objectName: string | undefined): RowApprovalLocks {
  const apiFetch = React.useContext(SchemaRendererContext)?.apiFetch;
  // Read at probe time through a ref, so `probe` keeps its identity when the
  // discovery document lands.
  const { discovery } = useDiscovery();
  const dataWithheldRef = React.useRef(false);
  dataWithheldRef.current = isRouteWithheld(discovery, 'data');
  // A change to the object (a submit, a recall, a decision) drops every answer,
  // and an answer still on the wire lands in the map it was asked for.
  const invalidation = useDataInvalidation(objectName);
  const answersRef = React.useRef(new Map<string, LockAnswer>());
  /** The read each row asked is waiting on, while it is on the wire. */
  const wiresRef = React.useRef(new Map<string, Promise<void>>());
  // Counts the changes to what `isLocked` reads: a read answering, the answers dropped.
  const [answerSeq, setAnswerSeq] = React.useState(0);
  React.useEffect(() => {
    const dropped = answersRef.current.size > 0;
    answersRef.current = new Map();
    wiresRef.current = new Map();
    if (dropped) setAnswerSeq((n) => n + 1);
  }, [objectName, invalidation]);

  const probe = React.useCallback((recordIds: readonly unknown[]) => {
    if (!objectName || lockReadAbsent || dataWithheldRef.current) return;
    const answers = answersRef.current;
    const wires = wiresRef.current;
    const toAsk = Array.from(new Set(
      recordIds.filter((id) => id != null && id !== '').map((id) => String(id)),
    )).filter((id) => !answers.has(id));
    if (toAsk.length === 0) return;
    const doFetch = apiFetch ?? fetch;
    const path = `/api/v1/data/${encodeURIComponent(objectName)}/locks`;
    for (let i = 0; i < toAsk.length; i += RECORD_LOCKS_MAX_RECORD_IDS) {
      const chunk = toAsk.slice(i, i + RECORD_LOCKS_MAX_RECORD_IDS);
      for (const id of chunk) answers.set(id, 'asking');
      const wire = (async () => {
        const answered = new Map<string, LockAnswer>();
        try {
          const res = await doFetch(path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ recordIds: chunk }),
          });
          if (res.status === 501) lockReadAbsent = true;
          if (res.ok) {
            const records = payloadOf(await res.json())?.records;
            if (Array.isArray(records)) {
              // `records[i]` answers `chunk[i]`; an entry that names another id
              // answers nothing, and a row the caller cannot read (`null`) keeps
              // the column fallback.
              chunk.forEach((id, index) => {
                const entry = records[index];
                if (entry && entry.recordId === id && typeof entry.locked === 'boolean') {
                  answered.set(id, lockAnswerOf(entry));
                }
              });
            }
          }
        } catch {
          /* network / parse failure: fail open */
        } finally {
          for (const id of chunk) {
            answers.set(id, answered.get(id) ?? 'unanswered');
            wires.delete(id);
          }
          // Answers for answers since dropped (the object changed) read nowhere.
          if (answered.size > 0 && answers === answersRef.current) setAnswerSeq((n) => n + 1);
        }
      })();
      for (const id of chunk) if (answers.get(id) === 'asking') wires.set(id, wire);
    }
  }, [objectName, apiFetch]);

  // `answerSeq` is read so this callback, and the value below, are new when a
  // read answers: the host's cell facts depend on it.
  const isLocked = React.useCallback((recordId: unknown, row: any) => {
    void answerSeq;
    const answer = answerIn(answersRef.current, recordId);
    const readAnswered = typeof answer === 'object';
    if (readAnswered && answer.locked && answer.lockReason === 'closed_state') return true;
    return resolveApprovalLock({
      readAnswered,
      openApproval: readAnswered && answer.locked ? { locked: true } : null,
      recordStatus: row?.approval_status,
    }).locked;
  }, [answerSeq]);

  const closed = React.useCallback((recordId: unknown) => {
    void answerSeq;
    const answer = answerIn(answersRef.current, recordId);
    return typeof answer === 'object' && answer.locked && answer.lockReason === 'closed_state';
  }, [answerSeq]);

  const deleteRefused = React.useCallback((recordId: unknown) => {
    void answerSeq;
    const answer = answerIn(answersRef.current, recordId);
    if (typeof answer !== 'object' || !answer.locked) return false;
    return answer.lockReason === 'closed_state' || answer.lockSource === 'master';
  }, [answerSeq]);

  const settling = React.useCallback(
    (recordId: unknown) => (recordId == null ? null : wiresRef.current.get(String(recordId)) ?? null),
    [],
  );

  return React.useMemo(
    () => ({ probe, isLocked, closed, deleteRefused, settling }),
    [probe, isLocked, closed, deleteRefused, settling],
  );
}
