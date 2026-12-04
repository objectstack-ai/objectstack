// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39641] The two auth SMS topics, described to the messaging service's topic
 * registry (`phone-sms-notification-topics.ts`): a real `MessagingService`, so
 * the registry's own checks judge the descriptors. A refusal is one `warn`; a
 * messaging service without the member, or none at all, is no error.
 */

import { describe, it, expect, vi } from 'vitest';
import { MessagingService } from '@objectstack/service-messaging';
import { PHONE_SMS_TOPICS } from './phone-sms-texts.js';
import { PHONE_SMS_NOTIFICATION_TOPICS, registerPhoneSmsNotificationTopics } from './phone-sms-notification-topics.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as any;

describe('registerPhoneSmsNotificationTopics', () => {
  it('registers auth.phone_otp and auth.phone_invite with a label and a description', () => {
    const messaging = new MessagingService({ logger: silent });
    const logger = { warn: vi.fn() };
    expect(registerPhoneSmsNotificationTopics(messaging, logger)).toBe(true);
    expect(messaging.notificationTopics.ids()).toEqual([PHONE_SMS_TOPICS.invite, PHONE_SMS_TOPICS.otp]);
    const rendered = messaging.notificationTopics.render(undefined, undefined);
    for (const d of PHONE_SMS_NOTIFICATION_TOPICS) {
      expect(rendered.find((t) => t.topic === d.topic)).toEqual({
        topic: d.topic,
        label: d.label.fallback,
        description: d.description.fallback,
        variables: [],
      });
    }
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a refused registration is one warn, and nothing throws', () => {
    const messaging = new MessagingService({ logger: silent });
    messaging.registerNotificationTopics([PHONE_SMS_NOTIFICATION_TOPICS[0]!]);
    const logger = { warn: vi.fn() };
    expect(registerPhoneSmsNotificationTopics(messaging, logger)).toBe(false);
    expect(messaging.notificationTopics.ids()).toEqual([PHONE_SMS_TOPICS.otp]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]![1]).toMatchObject({ error: expect.stringContaining('already registered') });
  });

  it('a messaging service without the member, or none, registers nothing and says nothing', () => {
    const logger = { warn: vi.fn() };
    expect(registerPhoneSmsNotificationTopics({ emit: async () => undefined }, logger)).toBe(false);
    expect(registerPhoneSmsNotificationTopics(undefined, logger)).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
