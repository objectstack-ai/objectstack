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
 */

import { MENTION_TOPIC, REPLY_TOPIC } from './mention-email.js';

/**
 * The part of `@objectstack/service-messaging`'s `NotificationTopicDescriptor`
 * these topics fill, declared here structurally so this package takes no
 * dependency on service-messaging (as `MessagingEmitSurface` in
 * `audit-writers.ts`). The registry itself checks each descriptor and refuses
 * a malformed one; the catalog keys and the declared variables are not filled
 * yet.
 */
export interface CollabTopicDescriptor {
  readonly topic: string;
  readonly label: { readonly fallback: string };
  readonly description: { readonly fallback: string };
}

/** The two topics, each with its name and when it fires. */
export const COLLAB_NOTIFICATION_TOPICS: readonly CollabTopicDescriptor[] = [
  {
    topic: MENTION_TOPIC,
    label: { fallback: 'Mentioned in a comment' },
    description: { fallback: 'Someone mentioned a person with @ in a comment on a record; the mentioned person is told.' },
  },
  {
    topic: REPLY_TOPIC,
    label: { fallback: 'Reply in a comment thread' },
    description: {
      fallback: 'Someone replied in a comment thread on a record; the people who started or replied in the thread are told.',
    },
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
