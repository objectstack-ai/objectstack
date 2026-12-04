// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two auth SMS topics (`phone-sms-texts.ts`, {@link PHONE_SMS_TOPICS}) as
 * the messaging service's topic registry describes them to an administrator
 * picking a topic for a `sys_notification_template` row (ruling 7409753977
 * on #39412: each sending feature registers its own topics). Auth sends these
 * texts itself, through the `sms` service; the topic is what an organization's
 * own template row is keyed by.
 *
 * Registered by `AuthPlugin` on `kernel:ready`, where every service is
 * registered, and feature-detected: a messaging service without
 * `registerNotificationTopics` cannot describe topics, which is no error. A
 * refusal (a topic another feature already registered) is logged at `warn`,
 * and the registry keeps nothing from the refused call: the template topic
 * picker then does not offer either topic, unless the organization has
 * stored it. The texts are sent either way.
 */

import type { NotificationTopicDescriptor } from '@objectstack/service-messaging';
import { PHONE_SMS_TOPICS } from './phone-sms-texts.js';

/** The two topics, each with its name and when it fires. */
export const PHONE_SMS_NOTIFICATION_TOPICS: readonly NotificationTopicDescriptor[] = [
  {
    topic: PHONE_SMS_TOPICS.otp,
    label: { fallback: 'Phone verification code' },
    description: {
      fallback: 'A person asked to sign in or reset their password with their phone number; the text message carries a one-time code.',
    },
  },
  {
    topic: PHONE_SMS_TOPICS.invite,
    label: { fallback: 'Phone account invitation' },
    description: {
      fallback: 'An administrator imported a person with a phone number and chose to invite them; the text message tells them how to sign in.',
    },
  },
];

/** The logger slice the refusal is reported on. */
export interface PhoneSmsTopicLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
}

/**
 * Register {@link PHONE_SMS_NOTIFICATION_TOPICS} on `messaging` when it offers
 * the member. Returns whether they were registered.
 */
export function registerPhoneSmsNotificationTopics(messaging: unknown, logger: PhoneSmsTopicLogger): boolean {
  const registrar = messaging as { registerNotificationTopics?: unknown } | null | undefined;
  if (!registrar || typeof registrar !== 'object' || typeof registrar.registerNotificationTopics !== 'function') {
    return false;
  }
  try {
    (registrar.registerNotificationTopics as (d: readonly NotificationTopicDescriptor[]) => void).call(
      registrar,
      PHONE_SMS_NOTIFICATION_TOPICS,
    );
    return true;
  } catch (err) {
    logger.warn(
      'Auth: the phone verification code and phone invitation topics were NOT described to the messaging service — ' +
        'the texts are still sent, but the template topic picker does not offer these topics',
      { error: err instanceof Error ? err.message : String(err) },
    );
    return false;
  }
}
