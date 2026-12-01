/**
 * objectstack#37195 — does the record page's Delete go, because the record is
 * a master-detail line held by its MASTER's approval?
 *
 * The lock doors say which approval holds a locked record (`lockSource`,
 * ruling 7148474531 on objectstack#37151): its own (`'record'`) or its
 * master's (`'master'`, which wins when both hold). The server deletes a
 * record held by its own approval and cancels the request, so that Delete
 * stays; the detail-row lock hook refuses a line's delete with
 * `RECORD_LOCKED` while its master is held, so that Delete goes. This is the
 * rule the grid's row menu applies (`useRowApprovalLocks.heldByMaster`,
 * `objectGridActionsColumn`): only an answer says so — no answer, or one that
 * names no kind, keeps Delete (fail open; the server still refuses).
 *
 * Feedback only: it decides which affordance is SHOWN, never who may delete.
 */
import type { ApprovalLockSource } from '../hooks/useRecordApprovals.js';

export function recordDeleteHeldByMaster(approvals: { lockSource: ApprovalLockSource | null }): boolean {
  return approvals.lockSource === 'master';
}
