// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The collaboration notification topics this package sends — the `@mention`
 * notice and the comment reply notice (`mention-email.ts`) — as the messaging
 * service's topic registry describes them to an administrator picking a topic
 * for a preference or a template (ruling 7409753977 on #39412: each sending
 * feature registers its own topics).
 *
 * Registered by `AuditPlugin` on `kernel:ready`, beside the two e-mail
 * template sets, and feature-detected the same way: a messaging service
 * without `registerNotificationTopics` is a composition that cannot describe
 * topics, never an error. A refusal (a topic another feature already
 * registered) is logged at `warn`, and the registry keeps nothing from the
 * refused call: the topic pickers then do not offer either topic, unless a
 * flow names it or the organization has stored it. The notices are sent
 * either way.
 *
 * Every text is a key of this package's own message catalog
 * (`translations/messages.ts`, loaded into the `i18n` service with the rest
 * of the bundle), its fallback the catalog's English entry, so the two cannot
 * drift. The variables are the payload members the writers send under both
 * topics (`audit-writers.ts`, `writeCommentMentions` and
 * `writeCommentReplyNotices`): the inbox notice carries `title`, `body`,
 * `actorName` and `url`; the e-mail carries `mentionUrl` in place of `url`.
 * `comment-reply-notice.integration.test.ts` drives those writers and
 * holds the declared list equal to what they send.
 */

import { MENTION_TOPIC, REPLY_TOPIC } from './mention-email.js';
import { enMessages } from './translations/messages.js';

/** One text: a catalog key and its English fallback. */
export interface CollabTopicText {
  readonly key: string;
  readonly fallback: string;
}

/**
 * The part of `@objectstack/service-messaging`'s `NotificationTopicDescriptor`
 * these topics fill, declared here structurally so this package takes no
 * runtime dependency on service-messaging (as `MessagingEmitSurface` in
 * `audit-writers.ts`). The registry itself checks each descriptor and refuses
 * a malformed one.
 */
export interface CollabTopicDescriptor {
  readonly topic: string;
  readonly label: CollabTopicText;
  readonly description: CollabTopicText;
  readonly variables: ReadonlyArray<{ readonly name: string; readonly description: CollabTopicText }>;
}

/** The `messages.<id>` text, its fallback the catalog's English entry. */
function text(id: string): CollabTopicText {
  const fallback = enMessages[id];
  if (typeof fallback !== 'string') throw new TypeError(`collab topics: no English catalog entry 'messages.${id}'`);
  return { key: `messages.${id}`, fallback };
}

/** The payload members both topics send, one wording for each. */
const COLLAB_TOPIC_VARIABLES: CollabTopicDescriptor['variables'] = [
  { name: 'title', description: text('collabTopicTitleVariable') },
  { name: 'body', description: text('collabTopicBodyVariable') },
  { name: 'actorName', description: text('collabTopicActorNameVariable') },
  { name: 'url', description: text('collabTopicUrlVariable') },
  { name: 'mentionUrl', description: text('collabTopicMentionUrlVariable') },
];

/** The two topics, each with its name, when it fires and what it sends. */
export const COLLAB_NOTIFICATION_TOPICS: readonly CollabTopicDescriptor[] = [
  {
    topic: MENTION_TOPIC,
    label: text('collabMentionTopicLabel'),
    description: text('collabMentionTopicDescription'),
    variables: COLLAB_TOPIC_VARIABLES,
  },
  {
    topic: REPLY_TOPIC,
    label: text('collabReplyTopicLabel'),
    description: text('collabReplyTopicDescription'),
    variables: COLLAB_TOPIC_VARIABLES,
  },
];

/** The member of the messaging service the registration calls, when the service offers it. */
interface CollabTopicRegistrar {
  registerNotificationTopics(descriptors: readonly CollabTopicDescriptor[]): void;
}

function offersRegistration(messaging: unknown): messaging is CollabTopicRegistrar {
  return (
    !!messaging &&
    typeof messaging === 'object' &&
    typeof (messaging as Partial<CollabTopicRegistrar>).registerNotificationTopics === 'function'
  );
}

/** The logger slice the refusal is reported on. */
export interface CollabTopicLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Register {@link COLLAB_NOTIFICATION_TOPICS} on `messaging` when it offers
 * the member. Returns whether they were registered.
 */
export function registerCollabNotificationTopics(
  messaging: unknown,
  logger: CollabTopicLogger,
): boolean {
  if (!offersRegistration(messaging)) return false;
  try {
    messaging.registerNotificationTopics(COLLAB_NOTIFICATION_TOPICS);
    return true;
  } catch (err) {
    logger.warn(
      'AuditPlugin: the @mention and comment reply notification topics were NOT described to the messaging service — ' +
        'the notices are still sent, but the topic pickers do not offer these topics',
      { error: err instanceof Error ? err.message : String(err) },
    );
    return false;
  }
}
