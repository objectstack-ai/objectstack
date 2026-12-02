/**
 * Does the record page's Delete go, because the server refuses a caller's
 * delete of this record under the lock that holds it?
 *
 * Read off the data layer's one lock read (ADR-0162 D9, `dataLock`), reason
 * first:
 *
 * - `lockReason: 'closed_state'` — a closed record, by its own state or its
 *   master's: a caller's delete is refused for either source (ADR-0162 D6).
 * - `lockReason: 'approval'` — the published rule (objectstack#37195, ruling
 *   7148474531 on objectstack#37151): a record held by its OWN approval
 *   (`lockSource: 'record'`) is deleted by the server, which cancels the
 *   request, so that Delete stays; a master-detail line held by its MASTER's
 *   approval (`'master'`) is refused by the detail-row lock hook with
 *   `RECORD_LOCKED`, so that Delete goes.
 *
 * This is the rule the grid's row menu applies
 * (`useRowApprovalLocks.deleteRefused`, `objectGridActionsColumn`): only an
 * answer says so — no answer keeps Delete (fail open; the server still
 * refuses).
 *
 * Feedback only: it decides which affordance is SHOWN, never who may delete.
 */
import type { DataRecordLock } from '../hooks/useRecordApprovals.js';

export function recordDeleteRefusedByLock(approvals: { dataLock: DataRecordLock | null }): boolean {
  const lock = approvals.dataLock;
  if (lock?.locked !== true) return false;
  return lock.lockReason === 'closed_state' || lock.lockSource === 'master';
}
