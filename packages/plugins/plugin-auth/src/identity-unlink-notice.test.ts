// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0166 D5 (O5) — the notice an administrator's unlink sends
 * (`identity-unlink-notice.ts`): the topic as the registry describes it, the
 * texts in the package's 11-language catalog, the organisation it is stamped
 * with, and every way it is not sent answering `notified: false` without a
 * throw. The route that sends it is pinned in `admin-unlink-account.test.ts`
 * and over a real store in `__tests__/admin-unlink-account.real-store.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { MessagingService, assertNotificationTextKeys } from '@objectstack/service-messaging';
import { createMemoryI18n } from '@objectstack/core';
import { AuthTranslations, loadAuthTranslations } from './translations/index.js';
import { enIdentityUnlinkNoticeMessages } from './translations/identity-unlink-notice.js';
import {
  IDENTITY_UNLINK_NOTIFICATION_TOPICS,
  IDENTITY_UNLINKED_TOPIC,
  noticeOrganizationOf,
  registerIdentityUnlinkNotificationTopic,
  sendIdentityUnlinkNotice,
  type IdentityUnlinkMessagingSurface,
} from './identity-unlink-notice.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as any;
const LOCALES = ['en', 'zh-CN', 'zh-Hant', 'ja-JP', 'ko', 'es-ES', 'fr', 'pt-BR', 'de', 'ru', 'ar'];

/**
 * ADR-0166 D5: the notice says the person may link the provider again. Each
 * body names the page they link it from by the title the console shows for it
 * in that locale (@object-ui/i18n `linkedAccounts.title`).
 */
const LINKED_ACCOUNTS_PAGE: Record<string, string> = {
  en: 'Linked Accounts',
  'zh-CN': '已关联账户',
  'zh-Hant': '已關聯賬戶',
  'ja-JP': '連携済みアカウント',
  ko: '연결된 계정',
  'es-ES': 'Cuentas vinculadas',
  fr: 'Comptes liés',
  'pt-BR': 'Contas vinculadas',
  de: 'Verknüpfte Konten',
  ru: 'Связанные аккаунты',
  ar: 'الحسابات المرتبطة',
};

function messagesOf(locale: string): Record<string, string> {
  return ((AuthTranslations as Record<string, { messages?: Record<string, string> }>)[locale]?.messages) ?? {};
}

describe('registerIdentityUnlinkNotificationTopic', () => {
  it('registers auth.identity_unlinked with its label, description and providerName variable', () => {
    const messaging = new MessagingService({ logger: silent });
    const logger = { warn: vi.fn() };
    expect(registerIdentityUnlinkNotificationTopic(messaging, logger)).toBe(true);
    expect(messaging.notificationTopics.ids()).toEqual([IDENTITY_UNLINKED_TOPIC]);
    const [d] = IDENTITY_UNLINK_NOTIFICATION_TOPICS;
    expect(messaging.notificationTopics.render(undefined, undefined)).toEqual([
      {
        topic: IDENTITY_UNLINKED_TOPIC,
        label: d.label.fallback,
        description: d.description.fallback,
        variables: [{ name: 'providerName', description: d.variables[0].description.fallback }],
      },
    ]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a refused registration is one warn and nothing throws; no member or no service registers nothing', () => {
    const messaging = new MessagingService({ logger: silent });
    messaging.registerNotificationTopics(IDENTITY_UNLINK_NOTIFICATION_TOPICS);
    const logger = { warn: vi.fn() };
    expect(registerIdentityUnlinkNotificationTopic(messaging, logger)).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0]![1]).toMatchObject({ error: expect.stringContaining('already registered') });
    const quiet = { warn: vi.fn() };
    expect(registerIdentityUnlinkNotificationTopic({ emit: async () => undefined }, quiet)).toBe(false);
    expect(registerIdentityUnlinkNotificationTopic(undefined, quiet)).toBe(false);
    expect(quiet.warn).not.toHaveBeenCalled();
  });
});

describe('the notice texts, in the package catalog', () => {
  const ids = Object.keys(enIdentityUnlinkNoticeMessages).sort();

  it('every locale carries every notice id, and each is used by the descriptor or the notice', () => {
    for (const locale of LOCALES) {
      const catalog = messagesOf(locale);
      for (const id of ids) expect(typeof catalog[id], `${locale} ${id}`).toBe('string');
    }
    const [d] = IDENTITY_UNLINK_NOTIFICATION_TOPICS;
    const used = [d.label.key, d.description.key, d.variables[0].description.key, 'messages.authIdentityUnlinkedTitle', 'messages.authIdentityUnlinkedBody']
      .map((k) => k.slice('messages.'.length))
      .sort();
    expect(used).toEqual(ids);
  });

  for (const locale of LOCALES) {
    it(`the title and body render in ${locale}, the provider named in the body`, () => {
      const i18n = createMemoryI18n();
      expect(loadAuthTranslations(i18n)).toBe(true);
      const title = i18n.t('messages.authIdentityUnlinkedTitle', locale);
      const body = i18n.t('messages.authIdentityUnlinkedBody', locale, { providerName: 'WeCom' });
      expect(title).toBe(messagesOf(locale).authIdentityUnlinkedTitle);
      expect(body).toContain('WeCom');
      expect(body).not.toContain('{{');
      // The link-again sentence names the page the person links it from.
      expect(body).toContain(LINKED_ACCOUNTS_PAGE[locale]);
      // CONTROL: a translated locale reads other than the English text.
      if (locale !== 'en') expect(title).not.toBe(enIdentityUnlinkNoticeMessages.authIdentityUnlinkedTitle);
    });
  }
});

/** A data engine whose `sys_member` rows are `rows`; every read recorded. */
function memberEngine(rows: Array<Record<string, unknown>>, opts: { fails?: boolean } = {}) {
  const reads: Array<Record<string, unknown>> = [];
  return {
    reads,
    findOne: async (object: string, query: { where: Record<string, unknown> }) => {
      reads.push({ object, ...query.where });
      if (opts.fails) throw new Error('store down');
      const clauses = Object.entries(query.where);
      if (clauses.some(([field]) => field.startsWith('$'))) throw new Error('memberEngine: WHERE combinators are not implemented');
      return rows.find((r) => clauses.every(([k, v]) => r[k] === v)) ?? null;
    },
  };
}

describe('noticeOrganizationOf — the organisation a new session of the person makes active', () => {
  it('prefers the organisation the person owns, else their first membership, else none', async () => {
    const rows = [
      { user_id: 'u1', organization_id: 'org_member', role: 'member' },
      { user_id: 'u1', organization_id: 'org_owned', role: 'owner' },
      { user_id: 'u2', organization_id: 'org_only', role: 'member' },
    ];
    expect(await noticeOrganizationOf(memberEngine(rows), 'u1')).toBe('org_owned');
    expect(await noticeOrganizationOf(memberEngine(rows), 'u2')).toBe('org_only');
    expect(await noticeOrganizationOf(memberEngine(rows), 'u3')).toBeUndefined();
  });

  it('throws when there is no engine or the read fails', async () => {
    await expect(noticeOrganizationOf(undefined, 'u1')).rejects.toThrow(/no data engine/);
    await expect(noticeOrganizationOf(memberEngine([], { fails: true }), 'u1')).rejects.toThrow(/store down/);
  });
});

describe('sendIdentityUnlinkNotice', () => {
  const INPUT = { userId: 'u1', accountId: 'acc_1', providerName: 'WeCom', actorId: 'admin_1' };
  const MEMBER = [{ user_id: 'u1', organization_id: 'org_1', role: 'member' }];

  it('one emit on inbox and email, to the person alone, stamped with their organisation, keyed and deduped', async () => {
    const emit = vi.fn<IdentityUnlinkMessagingSurface['emit']>(async () => ({ delivered: 1, enqueued: 1 }));
    const logger = { warn: vi.fn() };
    const outcome = await sendIdentityUnlinkNotice({ messaging: { emit }, engine: memberEngine(MEMBER), logger }, INPUT);
    expect(outcome).toEqual({ notified: true });
    expect(emit).toHaveBeenCalledTimes(1);
    const sent = emit.mock.calls[0]![0];
    expect(sent).toMatchObject({
      topic: 'auth.identity_unlinked',
      audience: ['u1'],
      channels: ['inbox', 'email'],
      organizationId: 'org_1',
      actorId: 'admin_1',
      dedupKey: 'auth.identity_unlinked:acc_1',
      source: { object: 'sys_user', id: 'u1' },
      keyedText: {
        titleKey: 'messages.authIdentityUnlinkedTitle',
        bodyKey: 'messages.authIdentityUnlinkedBody',
        params: { providerName: 'WeCom' },
      },
    });
    // The keyed text is one the messaging service accepts.
    expect(() => assertNotificationTextKeys(sent.keyedText)).not.toThrow();
    // The literal fallback names the provider and carries no hole.
    expect(sent.payload.title).toBe(enIdentityUnlinkNoticeMessages.authIdentityUnlinkedTitle);
    expect(sent.payload.body).toContain('WeCom');
    expect(String(sent.payload.body)).not.toContain('{{');
    // ADR-0166 D5: the literal fallback says the person may link it again.
    expect(sent.payload.body).toContain('You can link it again yourself on the Linked Accounts page');
    expect(sent.payload.body).not.toContain('other sign-in methods still work');
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('a deduped emit (the same unlink told already) counts as told', async () => {
    const emit = vi.fn(async () => ({ deduped: true, delivered: 0, enqueued: 0 }));
    expect(await sendIdentityUnlinkNotice({ messaging: { emit }, engine: memberEngine(MEMBER) }, INPUT)).toEqual({ notified: true });
  });

  const cases: Array<[string, Parameters<typeof sendIdentityUnlinkNotice>[0], string]> = [
    ['no messaging service', { messaging: undefined, engine: memberEngine(MEMBER) }, 'no-messaging'],
    ['a person in no organisation', { messaging: { emit: vi.fn() }, engine: memberEngine([]) }, 'no-organization'],
    ['a membership that cannot be read', { messaging: { emit: vi.fn() }, engine: memberEngine([], { fails: true }) }, 'organization-unread'],
    ['an emit that throws', { messaging: { emit: async () => { throw new Error('outbox down'); } }, engine: memberEngine(MEMBER) }, 'emit-failed'],
    ['an emit no channel accepted', { messaging: { emit: async () => ({ delivered: 0, enqueued: 0, deliveries: [] }) }, engine: memberEngine(MEMBER) }, 'no-recipient'],
  ];
  for (const [name, deps, reason] of cases) {
    it(`${name}: notified false (${reason}), one warn, no throw`, async () => {
      const logger = { warn: vi.fn() };
      expect(await sendIdentityUnlinkNotice({ ...deps, logger }, INPUT)).toEqual({ notified: false, reason });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn.mock.calls[0]![0]).toMatch(/was NOT told/);
    });
  }

  it('a person in no organisation is never emitted to', async () => {
    const emit = vi.fn();
    await sendIdentityUnlinkNotice({ messaging: { emit }, engine: memberEngine([]) }, INPUT);
    expect(emit).not.toHaveBeenCalled();
  });
});
