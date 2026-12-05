// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The notification topics the approval service sends (`approval-service.ts`,
 * every `notify()` call), as the messaging service's topic registry describes
 * them to an administrator picking a topic for a preference or a template
 * (ruling 7409753977 on #39412: each sending feature registers its own
 * topics).
 *
 * Registered by `ApprovalsServicePlugin` at start, beside the approval e-mail
 * templates, and feature-detected the same way: a messaging service without
 * `registerNotificationTopics` is a composition that cannot describe topics,
 * never an error. A refusal (a topic another feature already registered) is
 * logged at `warn`, and the registry keeps nothing from the refused call: the
 * topic pickers then do not offer these topics at all (one collision drops
 * all of them), unless a flow names one or the organization has stored one.
 * The notices are sent either way.
 *
 * The texts are English; the catalog keys and the declared variables are not
 * filled yet.
 */

/**
 * The part of `@objectstack/service-messaging`'s `NotificationTopicDescriptor`
 * these topics fill, declared here structurally: service-messaging is only a
 * dev dependency of this package (as `ApprovalMessagingSurface`). The registry
 * itself checks each descriptor and refuses a malformed one.
 */
export interface ApprovalTopicDescriptor {
  readonly topic: string;
  readonly label: { readonly fallback: string };
  readonly description: { readonly fallback: string };
}

function topic(id: string, label: string, description: string): ApprovalTopicDescriptor {
  return { topic: id, label: { fallback: label }, description: { fallback: description } };
}

/** Every topic the approval service sends, each with its name and when it fires; sorted by id. */
export const APPROVAL_NOTIFICATION_TOPICS: readonly ApprovalTopicDescriptor[] = [
  topic(
    'approval.abandoned',
    'Approval did not finish',
    'The approval of a record stopped between two of its steps and the record was put back to an open status; the submitter is told.',
  ),
  topic(
    'approval.approved',
    'Request approved',
    'A request was approved at its last step; the submitter is told.',
  ),
  topic(
    'approval.comment',
    'Comment on an approval',
    'Someone commented on an approval request, or a request has no one who can decide it yet; the other side of the request is told.',
  ),
  topic(
    'approval.escalated',
    'Approval escalated',
    'An overdue approval was escalated; the people it was escalated to are told.',
  ),
  topic(
    'approval.flow_not_continued',
    'Approval flow not seen through',
    "An approval was decided at its last step, but its flow could not be seen through to its end after that step; the organization's administrators are told.",
  ),
  topic(
    'approval.ooo_skipped',
    'Approval routed to a delegate',
    'An approval went to the delegate of an approver who is out of office; the out-of-office approver is told.',
  ),
  topic(
    'approval.ooo_substituted',
    'Approval covered for an out-of-office approver',
    'An approval went to a delegate because the approver is out of office; the delegate is told.',
  ),
  topic(
    'approval.reassigned',
    'Approval handed over',
    'An approval was handed to another approver; the new approver is told.',
  ),
  topic(
    'approval.rejected',
    'Request rejected',
    'A request was rejected; the submitter is told.',
  ),
  topic(
    'approval.reminder',
    'Approval reminder',
    'A decision on an approval is still waiting; the approvers who have not decided yet are reminded.',
  ),
  topic(
    'approval.request_info',
    'More information requested',
    'An approver asked for more information on a request; the submitter is told.',
  ),
  topic(
    'approval.requested',
    'Approval requested',
    'A step of an approval opened and a decision is waiting; each approver of the step is told.',
  ),
  topic(
    'approval.returned',
    'Sent back for revision',
    'A request was sent back for revision, or rejected for going over its revision limit; the submitter is told.',
  ),
  topic(
    'approval.sla_breached',
    'Approval overdue',
    'A decision on an approval went past its time limit; the approvers and the submitter are told.',
  ),
  topic(
    'approval.status_mirror_refused',
    'Approval status not written',
    "A rule or a hook of the app refused to write an approval's status onto its record; the organization's administrators are told.",
  ),
];

/** The member of the messaging service the registration calls, when the service offers it. */
interface ApprovalTopicRegistrar {
  registerNotificationTopics(descriptors: readonly ApprovalTopicDescriptor[]): void;
}

function offersRegistration(messaging: unknown): messaging is ApprovalTopicRegistrar {
  return (
    !!messaging &&
    typeof messaging === 'object' &&
    typeof (messaging as Partial<ApprovalTopicRegistrar>).registerNotificationTopics === 'function'
  );
}

/** The logger slice the refusal is reported on. */
export interface ApprovalTopicLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Register {@link APPROVAL_NOTIFICATION_TOPICS} on `messaging` when it offers
 * the member. Returns whether they were registered.
 */
export function registerApprovalNotificationTopics(messaging: unknown, logger: ApprovalTopicLogger): boolean {
  if (!offersRegistration(messaging)) return false;
  try {
    messaging.registerNotificationTopics(APPROVAL_NOTIFICATION_TOPICS);
    return true;
  } catch (err) {
    logger.warn(
      'ApprovalsServicePlugin: the approval notification topics were NOT described to the messaging service — ' +
        'the notices are still sent, but the topic pickers do not offer these topics',
      { error: err instanceof Error ? err.message : String(err) },
    );
    return false;
  }
}
