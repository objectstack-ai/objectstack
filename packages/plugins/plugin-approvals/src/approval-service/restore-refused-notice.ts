// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R5, #40399] A refused restore where nobody is at the
 * door: the dead-run sweep, the close of a request whose run the engine
 * ended, an approval abandoned between two steps, and a reject the
 * platform's clock made (an escalation's `auto_reject`). Nobody reads an
 * answer there, so the organization's administrators are told, as they are
 * told of a refused write of the status mirror on a field the object closes
 * on, on the same topic. [N1] The notice says which cause refused it, each in
 * its own sentence: a rule or a hook of the app refused the write (the fix is
 * that rule or hook, and the sentence carries the refusal's own message), or
 * one of the platform's three causes, in which no rule or hook of the app has
 * any part (the record could not be read; it kept changing through three
 * attempts; on an object without the `updated_at` stamp, a value to put back
 * no condition can name, which is not written unguarded). Where a
 * person is at the door (a decision, a recall, a send-back that
 * auto-rejects), the answer carries the outcome instead.
 *
 * Best-effort: a notice that cannot be sent is logged at `warn`; the restore
 * row on the request's trail already records that the write was refused.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ApprovalRestoreOutcome } from '@objectstack/spec/contracts';
import { approvalNotificationText } from '../approval-notification-text.js';
import type { ApprovalMessageId } from '../translations/messages.js';
import { restoreRefusalCause, type RestoreRefusalCause } from './prior-values-restore.js';
import type { ApprovalNotifier } from './approval-notifier.js';
import type { ApproverHolders } from './approver-holders.js';
import type { ApprovalServiceOptions } from './options.js';
import { REFUSED_MIRROR_TOPIC } from './status-mirror.js';

/** [N1] The notice's body for each cause of a refusal (`translations/messages.ts`). */
export const RESTORE_REFUSED_NOTICE_BODIES: Readonly<Record<RestoreRefusalCause, ApprovalMessageId>> = Object.freeze({
  app: 'approvalRestoreRefusedBody',
  unreadable: 'approvalRestoreRefusedUnreadableBody',
  kept_changing: 'approvalRestoreRefusedKeptChangingBody',
  unguarded: 'approvalRestoreRefusedUnguardedBody',
});

/** What the notice needs of the approvals service. */
export interface RestoreRefusedNoticeHost {
  readonly holders: Pick<ApproverHolders, 'organizationAdministrators'>;
  readonly notifier: Pick<ApprovalNotifier, 'notify'>;
  readonly logger?: ApprovalServiceOptions['logger'];
}

/**
 * Tell the administrators of `request`'s organization that its restore was
 * refused, when `outcome` is a refusal. Nothing is sent for any other
 * outcome.
 */
export async function noticeRefusedRestore(
  host: RestoreRefusedNoticeHost,
  request: Record<string, any>,
  outcome: ApprovalRestoreOutcome | undefined,
): Promise<void> {
  if (outcome?.status !== 'refused') return;
  const requestId = String(request?.id ?? '');
  const requestOrg = request?.organization_id ?? null;
  const reason = outcome.refusal ?? '';
  const body = RESTORE_REFUSED_NOTICE_BODIES[restoreRefusalCause(outcome.refusal)];
  try {
    const admins = await host.holders.organizationAdministrators(requestOrg);
    if ('ids' in admins && admins.ids.length) {
      await host.notifier.notify({
        topic: REFUSED_MIRROR_TOPIC,
        organizationId: requestOrg,
        audience: admins.ids,
        source: { object: 'sys_approval_request', id: requestId },
        dedupKey: `approval-restore-refused-${requestId}`,
        about: { object: String(request?.object_name ?? ''), recordId: String(request?.record_id ?? '') },
        text: (subject) => approvalNotificationText({
          title: 'approvalRestoreRefusedTitle', body,
          params: { ...subject, reason },
        }),
      });
    } else if ('failure' in admins) {
      host.logger?.warn?.('[approvals] could not read the organization\'s administrators to tell them of a refused restore', {
        request: requestId, organizationId: requestOrg, error: admins.failure,
      });
    }
  } catch (err: any) {
    host.logger?.warn?.('[approvals] could not tell the organization\'s administrators of a refused restore', {
      request: requestId, error: err?.message ?? String(err),
    });
  }
}
