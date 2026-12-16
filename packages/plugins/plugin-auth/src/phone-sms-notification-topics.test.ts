// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39641] The two auth SMS topics, described to the messaging service's topic
 * registry (`phone-sms-notification-topics.ts`): a real `MessagingService`, so
 * the registry's own checks judge the descriptors. A refusal is one `warn`; a
 * messaging service without the member, or none at all, is no error.
 *
 * [#39647] The texts are this package's own catalog, rendered by the registry
 * in each of the bundle's 11 locales; and each declared variable is what the
 * package really sends: both topics driven through the real send bodies
 * (`deliverPhoneOtp`, `sendPhoneInviteSms`) and the real `renderPhoneSmsBody`,
 * with a stored template row that names every declared variable in both
 * spellings, `{{ name }}` and `{{ payload.name }}`, read off the SMS sent.
 */

import { describe, it, expect, vi } from 'vitest';
import { MessagingService } from '@objectstack/service-messaging';
import { createMemoryI18n } from '@objectstack/core';
import { PHONE_SMS_TOPICS } from './phone-sms-texts.js';
import { AuthTranslations, loadAuthTranslations } from './translations/index.js';
import { enPhoneSmsTopicMessages } from './translations/phone-sms-topics.js';
import { enIdentityUnlinkNoticeMessages } from './translations/identity-unlink-notice.js';
import { deliverPhoneOtp, renderPhoneSmsBody, sendPhoneInviteSms } from './auth-manager-email-sms-delivery.js';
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
        variables: d.variables.map((v) => ({ name: v.name, description: v.description.fallback })),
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

const LOCALES = ['en', 'zh-CN', 'zh-Hant', 'ja-JP', 'ko', 'es-ES', 'fr', 'pt-BR', 'de', 'ru', 'ar'];

function messagesOf(locale: string): Record<string, string> {
  return ((AuthTranslations as Record<string, { messages?: Record<string, string> }>)[locale]?.messages) ?? {};
}

describe('[#39647] the auth SMS topics read in the package\'s own 11-language catalog', () => {
  const texts = PHONE_SMS_NOTIFICATION_TOPICS.flatMap((d) => [d.label, d.description, ...d.variables.map((v) => v.description)]);

  it('the bundle carries every English id in each of its eleven locales, and no other', () => {
    expect(Object.keys(AuthTranslations).sort()).toEqual([...LOCALES].sort());
    // The `messages` group also carries the administrator-unlink notice's
    // texts (`identity-unlink-notice.test.ts` pins those ids are used).
    const ids = [...Object.keys(enPhoneSmsTopicMessages), ...Object.keys(enIdentityUnlinkNoticeMessages)].sort();
    for (const locale of LOCALES) expect(Object.keys(messagesOf(locale)).sort(), locale).toEqual(ids);
    // Every SMS catalog id is named by a descriptor: no text is carried for nothing.
    expect([...new Set(texts.map((t) => t.key.replace(/^messages\./, '')))].sort()).toEqual(
      Object.keys(enPhoneSmsTopicMessages).sort(),
    );
  });

  it('every text a descriptor names is a messages.* id, its fallback the English entry', () => {
    for (const t of texts) {
      expect(t.key).toMatch(/^messages\.auth[A-Za-z]+$/);
      expect(messagesOf('en')[t.key.slice('messages.'.length)], t.key).toBe(t.fallback);
    }
  });

  for (const locale of LOCALES) {
    it(`renders in ${locale} from the catalog loadAuthTranslations put in i18n`, () => {
      const i18n = createMemoryI18n();
      expect(loadAuthTranslations(i18n)).toBe(true);
      const messaging = new MessagingService({ logger: silent });
      expect(registerPhoneSmsNotificationTopics(messaging, { warn: vi.fn() })).toBe(true);
      const catalog = messagesOf(locale);
      const read = (key: string) => catalog[key.slice('messages.'.length)];
      const rendered = messaging.notificationTopics.render(i18n, locale);
      for (const d of PHONE_SMS_NOTIFICATION_TOPICS) {
        expect(rendered.find((t) => t.topic === d.topic), `${locale} ${d.topic}`).toEqual({
          topic: d.topic,
          label: read(d.label.key),
          description: read(d.description.key),
          variables: d.variables.map((v) => ({ name: v.name, description: read(v.description.key) })),
        });
        // CONTROL: a translated locale reads other than the English fallback.
        if (locale !== 'en') expect(read(d.label.key)).not.toBe(d.label.fallback);
      }
    });
  }

  it('an i18n service without loadTranslations, or none, loads nothing and throws nothing', () => {
    expect(loadAuthTranslations({ t: () => '' })).toBe(false);
    expect(loadAuthTranslations(undefined)).toBe(false);
  });
});

describe('[#39647] each declared variable renders against what the auth SMS sends really carry', () => {
  const ORG = 'org_1';

  /** A stored template row naming every declared variable of `topic`, in both spellings. */
  function templateFor(topic: string, tail = ''): string {
    const d = PHONE_SMS_NOTIFICATION_TOPICS.find((t) => t.topic === topic)!;
    return d.variables.map((v) => `${v.name}=[{{ ${v.name} }}|{{ payload.${v.name} }}]`).join(' ') + tail;
  }

  /** The real send body for `topic`, over the real render, with that row stored for the default organization. */
  async function send(topic: string, tail = ''): Promise<{ data: Record<string, unknown>; body: string }> {
    const engine = {
      find: async (_object: string, query: any) => {
        const w = query?.where ?? {};
        return w.organization_id === ORG && w.topic === topic && w.channel === 'sms' && w.locale === 'en' && w.is_active === true
          ? [{ body: templateFor(topic, tail) }]
          : [];
      },
    };
    const config: any = { phoneOtp: { expiresIn: 600 }, getTenancy: () => ({ defaultOrgId: async () => ORG }) };
    const renderHost = { config, getDataEngine: () => engine as any, smsLocale: 'en' };
    const datas: Array<Record<string, unknown>> = [];
    const sent: Array<{ body: string }> = [];
    const host: any = {
      config,
      getAppName: () => 'Acme',
      getCanonicalOrigin: () => 'https://acme.example',
      getConsolePageUrl: (path: string) => `https://acme.example/_console${path}`,
      getSmsService: () => ({ send: async (m: { body: string }) => { sent.push(m); return { status: 'sent' }; } }),
      isPhoneOtpDeliverable: () => true,
      storedRecipientLocale: async () => undefined,
      renderPhoneSmsBody: (t: string, data: Record<string, unknown>, locale?: string) => {
        datas.push(data);
        return renderPhoneSmsBody.call(renderHost as any, t, data, locale);
      },
    };
    if (topic === PHONE_SMS_TOPICS.otp) await deliverPhoneOtp.call(host, '+15550100', '493817');
    else await sendPhoneInviteSms.call(host, '+15550100');
    expect(datas).toHaveLength(1);
    expect(sent).toHaveLength(1);
    return { data: datas[0]!, body: sent[0]!.body };
  }

  for (const d of PHONE_SMS_NOTIFICATION_TOPICS) {
    it(`${d.topic}: every member sent is declared, and each renders in both spellings`, async () => {
      const { data, body } = await send(d.topic);
      expect(Object.keys(data).sort()).toEqual(d.variables.map((v) => v.name).sort());
      const expected = d.variables
        .map((v) => {
          const value = data[v.name];
          expect(['string', 'number'], `${d.topic}.${v.name}`).toContain(typeof value);
          expect(String(value).length, `${d.topic}.${v.name}`).toBeGreaterThan(0);
          return `${v.name}=[${String(value)}|${String(value)}]`;
        })
        .join(' ');
      expect(body).toBe(expected);
    });
  }

  // The template form names `{{ topic }}` under every topic's own list (ui
  // `NotificationTopicVariables`, "Every template can also use"), and offers
  // no `{{ title }}` / `{{ body }}` for these topics: the real send fills the
  // one and, carrying no notification title or text, leaves the other two empty.
  for (const d of PHONE_SMS_NOTIFICATION_TOPICS) {
    it(`${d.topic}: the real send fills {{ topic }}, and title and body stay undeclared and empty`, async () => {
      const { body } = await send(d.topic, ' topic=[{{ topic }}] title=[{{ title }}] body=[{{ body }}]');
      expect(body.endsWith(` topic=[${d.topic}] title=[] body=[]`), body).toBe(true);
      const names: string[] = d.variables.map((v) => v.name);
      expect(names).not.toContain('title');
      expect(names).not.toContain('body');
    });
  }

  it('CONTROL: the OTP send carries the code it was handed, and the expiry in minutes', async () => {
    const { data } = await send(PHONE_SMS_TOPICS.otp);
    expect(data).toEqual({ code: '493817', appName: 'Acme', minutes: 10 });
  });
});
