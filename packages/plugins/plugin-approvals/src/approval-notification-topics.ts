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
 * Each text is a key of this package's own catalog, `messages.<id>` of
 * `translations/topic-messages.ts`, with its `en` entry as the fallback, so
 * an administrator reads the topic in their language wherever the `i18n`
 * service holds the bundle, and the English otherwise.
 *
 * ## The variables
 *
 * Every approval notice leaves through ONE call, `ApprovalNotifier.notify()`
 * (the package's only `messaging.emit`), and its payload is the closed
 * `ApprovalNotificationPayload`: `title`, `body` and `actionUrl` on every
 * notice, and `approvalUrl` beside them on the topics that also go by e-mail
 * (`EMAILED_APPROVAL_TOPICS`). Every notice names its request as its
 * `source`, so `notify()` deep-links `actionUrl` to it, and sets
 * `approvalUrl` on those topics. The declared variables are derived from the
 * same set, so they cannot drift from it; the test renders each of them
 * against what `notify()` really emits.
 */

import { EMAILED_APPROVAL_TOPICS } from './approval-email-templates.js';
import {
  approvalTopicMessageKey,
  enApprovalTopicTexts,
  type ApprovalTopicMessageId,
} from './translations/topic-messages.js';

/** One text: a catalog key and its English fallback. */
export interface ApprovalTopicText {
  readonly key: string;
  readonly fallback: string;
}

/**
 * The part of `@objectstack/service-messaging`'s `NotificationTopicDescriptor`
 * these topics fill, declared here structurally: service-messaging is only a
 * dev dependency of this package (as `ApprovalMessagingSurface`). The registry
 * itself checks each descriptor and refuses a malformed one.
 */
export interface ApprovalTopicDescriptor {
  readonly topic: string;
  readonly label: ApprovalTopicText;
  readonly description: ApprovalTopicText;
  readonly variables: readonly { readonly name: string; readonly description: ApprovalTopicText }[];
}

function text(id: ApprovalTopicMessageId): ApprovalTopicText {
  return { key: approvalTopicMessageKey(id), fallback: enApprovalTopicTexts[id] };
}

/** The payload members every approval notice carries. */
const NOTICE_VARIABLES = [
  { name: 'title', description: text('approvalTopicVariableTitle') },
  { name: 'body', description: text('approvalTopicVariableBody') },
  { name: 'actionUrl', description: text('approvalTopicVariableActionUrl') },
] as const;

/** The member the notices that also go by e-mail carry beside them. */
const EMAIL_LINK_VARIABLE = { name: 'approvalUrl', description: text('approvalTopicVariableApprovalUrl') } as const;

/** `approval.ooo_skipped` → `OooSkipped`: the stem of the topic's catalog ids. */
type TopicStem =
  | 'Abandoned' | 'Approved' | 'Comment' | 'Escalated' | 'FlowNotContinued' | 'OooSkipped' | 'OooSubstituted'
  | 'Reassigned' | 'Recalled' | 'Rejected' | 'Reminder' | 'RequestInfo' | 'Requested' | 'Returned' | 'SlaBreached'
  | 'StatusMirrorRefused';

function topic(id: string, stem: TopicStem): ApprovalTopicDescriptor {
  return {
    topic: id,
    label: text(`approvalTopic${stem}Label`),
    description: text(`approvalTopic${stem}Description`),
    variables: EMAILED_APPROVAL_TOPICS.has(id) ? [...NOTICE_VARIABLES, EMAIL_LINK_VARIABLE] : [...NOTICE_VARIABLES],
  };
}

/** Every topic the approval service sends, each with its name, when it fires and its variables; sorted by id. */
export const APPROVAL_NOTIFICATION_TOPICS: readonly ApprovalTopicDescriptor[] = [
  topic('approval.abandoned', 'Abandoned'),
  topic('approval.approved', 'Approved'),
  topic('approval.comment', 'Comment'),
  topic('approval.escalated', 'Escalated'),
  topic('approval.flow_not_continued', 'FlowNotContinued'),
  topic('approval.ooo_skipped', 'OooSkipped'),
  topic('approval.ooo_substituted', 'OooSubstituted'),
  topic('approval.reassigned', 'Reassigned'),
  topic('approval.recalled', 'Recalled'),
  topic('approval.rejected', 'Rejected'),
  topic('approval.reminder', 'Reminder'),
  topic('approval.request_info', 'RequestInfo'),
  topic('approval.requested', 'Requested'),
  topic('approval.returned', 'Returned'),
  topic('approval.sla_breached', 'SlaBreached'),
  topic('approval.status_mirror_refused', 'StatusMirrorRefused'),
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
