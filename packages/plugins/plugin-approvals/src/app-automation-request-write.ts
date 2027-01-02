// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47994] App automation does not write an approval request directly.
 *
 * A request is the approval engine's own row: who waits on it is read from the
 * approver index (`sys_approval_approver`) and from the step it was opened
 * with, and its decision resumes a flow. A field written beside them leaves
 * them apart: with a new name in `pending_approvers`, both that person and the
 * approver before them are refused the decision, and a `status` closes a
 * request whose flow keeps waiting. So no field is open to a
 * flow, a hook, an action body or a job that runs as the system
 * (`automationWriteOf`, `app-automation-hold.ts`).
 *
 * Who still writes: the approval service and every other platform writer, under
 * a system context of its own that names no app, and the engine where it clears
 * a reference to a record that is being deleted. That clearing keeps the delete
 * possible, as a user's erasure needs.
 */

import { automationWriteOf } from './app-automation-hold.js';
import { interpolate } from './approval-notification-text.js';
import { openingRefusalPack } from './approval-opening-refusal.js';

/**
 * Refuse the update of hook context `ctx` where an app's automation writes an
 * approval request; return for every other write. `localeOf` is asked only for
 * a refusal, and words its `userMessage`.
 */
export function assertNotAppAutomationRequestWrite(
  engine: Parameters<typeof automationWriteOf>[0],
  ctx: any,
  localeOf: () => string | undefined,
): void {
  if ((ctx?.object ?? ctx?.objectName) !== 'sys_approval_request') return;
  if (ctx.referentialFieldClear === true || !automationWriteOf(engine, ctx)) return;
  throw Object.assign(
    new Error(
      "PERMISSION_DENIED: 'update' on 'sys_approval_request' from app automation that runs as the system "
      + '(a flow, a hook, an action body or a job) is refused, and nothing was changed: the approval engine '
      + 'writes a request together with who waits on it and the flow it belongs to. To hand a waiting approval '
      + "to somebody else, use an 'approval_reassign' step in a flow. A person approves, rejects or reassigns the request itself.",
    ),
    {
      code: 'PERMISSION_DENIED', status: 403, statusCode: 403,
      userMessage: interpolate(openingRefusalPack(localeOf()).approvalRequestWriteRefused, {}),
    },
  );
}
