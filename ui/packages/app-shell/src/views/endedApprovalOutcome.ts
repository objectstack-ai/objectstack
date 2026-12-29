/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45520 — which ended approval the record header's tag still names:
 * 「已退回修改」 for a returned request, 「已驳回」 for a rejected one. `null` for
 * any other request, and once the record itself has ended another way: a request
 * for an invoice that was rejected and then cancelled reads as cancelled, and
 * its approvals are in the page's 审批 tab.
 *
 * "Ended" is the object's own `closedStates` (ADR-0162), read against the
 * record the page holds:
 *
 *  - a closing value that IS the outcome (`approval_status: ['rejected']`) keeps
 *    the tag: the record is closed because it was rejected. The data layer's
 *    lock read says only THAT the record is closed, so it cannot tell the two
 *    apart, and it also answers for a line whose master is closed;
 *  - a state field the reader is not served keeps the tag, as before: nothing
 *    on the page tells them how the record ended.
 */
export function endedApprovalOutcome(
  requestStatus: string | null | undefined,
  record: Record<string, unknown> | null | undefined,
  closedStates: unknown,
): 'returned' | 'rejected' | null {
  if (requestStatus !== 'returned' && requestStatus !== 'rejected') return null;
  if (!record || closedStates === null || typeof closedStates !== 'object' || Array.isArray(closedStates)) {
    return requestStatus;
  }
  const endedAnotherWay = Object.entries(closedStates as Record<string, unknown>).some(([field, values]) => {
    const value = record[field];
    return Array.isArray(values) && typeof value === 'string' && value !== requestStatus && values.includes(value);
  });
  return endedAnotherWay ? null : requestStatus;
}
