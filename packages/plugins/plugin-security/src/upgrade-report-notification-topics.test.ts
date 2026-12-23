// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39646] The upgrade reports' topics, rendered by a real `MessagingService`
 * registry through a real `FileI18nAdapter` loaded with this package's own
 * bundle, the way `SecurityPlugin` loads it at `kernel:ready`: each label,
 * description and variable reads in the reader's language from this package's
 * catalog, and English is the descriptor's fallback. Every locale carries
 * exactly the English ids. (The variables against the payloads the reports
 * really send: the two `*.wiring.test.ts` files.)
 */

import { describe, expect, it } from 'vitest';
import { MessagingService } from '@objectstack/service-messaging';
import { FileI18nAdapter } from '@objectstack/service-i18n';
import { SecurityTranslations } from './translations/index.js';
import { enUpgradeReportTopicMessages } from './translations/upgrade-report-topics.js';
import { enAccessVocabularyMessages } from './translations/access-vocabulary.js';
import { UPGRADE_REPORT_NOTIFICATION_TOPICS } from './upgrade-report-notification-topics.js';
import { ACCESS_UPGRADE_TOPIC } from './access-upgrade-report.js';
import { UPGRADE_IMPACT_TOPIC } from './upgrade-impact-report.js';

const silent = { debug() {}, info() {}, warn() {}, error() {} } as any;
const LOCALES = ['en', 'zh-CN', 'zh-Hant', 'ja-JP', 'ko', 'es-ES', 'fr', 'pt-BR', 'de', 'ru', 'ar'];

function messagesOf(locale: string): Record<string, string> {
  return ((SecurityTranslations as Record<string, { messages?: Record<string, string> }>)[locale]?.messages) ?? {};
}

function registered(): MessagingService {
  const messaging = new MessagingService({ logger: silent });
  messaging.registerNotificationTopics(UPGRADE_REPORT_NOTIFICATION_TOPICS as never);
  return messaging;
}

function loadedI18n(): FileI18nAdapter {
  const i18n = new FileI18nAdapter({ defaultLocale: 'en' });
  for (const [locale, data] of Object.entries(SecurityTranslations)) {
    i18n.loadTranslations(locale, data as Record<string, unknown>);
  }
  return i18n;
}

describe('the upgrade reports\' notification topics', () => {
  it('are every topic the package emits, each accepted by the registry', () => {
    expect(registered().notificationTopics.ids()).toEqual([ACCESS_UPGRADE_TOPIC, UPGRADE_IMPACT_TOPIC]);
  });

  it('the bundle carries the catalog in all eleven languages, each with exactly the English ids', () => {
    expect(Object.keys(SecurityTranslations).sort()).toEqual([...LOCALES].sort());
    // [#42617] The upgrade reports' texts and the access vocabulary share the `messages` group.
    const ids = [...Object.keys(enUpgradeReportTopicMessages), ...Object.keys(enAccessVocabularyMessages)].sort();
    for (const locale of LOCALES) {
      expect(Object.keys(messagesOf(locale)).sort(), locale).toEqual(ids);
    }
  });

  it('every text a descriptor names is a catalog id, whose English entry is its fallback', () => {
    const texts = UPGRADE_REPORT_NOTIFICATION_TOPICS.flatMap((d) => [d.label, d.description, ...d.variables.map((v) => v.description)]);
    for (const t of texts) {
      const id = t.key.replace(/^messages\./, '');
      expect(t.key).toBe(`messages.${id}`);
      expect(messagesOf('en')[id]).toBe(t.fallback);
    }
  });

  for (const locale of LOCALES) {
    it(`renders in ${locale} from the package's own catalog`, () => {
      const rendered = registered().notificationTopics.render(loadedI18n(), locale);
      const catalog = messagesOf(locale);
      const read = (key: string) => catalog[key.replace(/^messages\./, '')];
      for (const d of UPGRADE_REPORT_NOTIFICATION_TOPICS) {
        const topic = rendered.find((t) => t.topic === d.topic)!;
        expect(topic.label).toBe(read(d.label.key));
        expect(topic.description).toBe(read(d.description.key));
        expect(topic.variables).toEqual(d.variables.map((v) => ({ name: v.name, description: read(v.description.key) })));
        if (locale !== 'en') expect(topic.label).not.toBe(d.label.fallback);
      }
    });
  }
});

// [S43, ruling A] The two sentences the pair install door of
// `@objectstack/cloud-connection` adds to a refusal of an adjustment naming
// content the installed app lacks. The door answers English and names the
// key and holes (`details.versionGap`); a reader renders them in its locale
// through the i18n service this bundle is loaded into.
describe('the pair install version-gap sentences', () => {
  const NEWER = 'messages.securityPairInstallVersionGapNewer';
  const MISSING = 'messages.securityPairInstallVersionGapMissing';
  const params = { madeOn: '4.1.0', installed: '4.0.0', missing: "'crm_forecast_user'" };

  it('the English record is the sentence the door answers', () => {
    expect(enUpgradeReportTopicMessages.securityPairInstallVersionGapNewer).toBe(
      'This customization was made on version {{madeOn}} of the app; version {{installed}} is installed here and '
        + 'does not have {{missing}}. Upgrade the app first, to {{madeOn}} or later.');
    expect(enUpgradeReportTopicMessages.securityPairInstallVersionGapMissing).toBe(
      'The app version installed here ({{installed}}) does not have {{missing}}, which this customization points at. '
        + 'Upgrade the app first, to a version that has it.');
  });

  for (const locale of LOCALES) {
    it(`renders in ${locale} with every hole filled`, () => {
      const i18n = loadedI18n();
      for (const key of [NEWER, MISSING]) {
        const text = i18n.t(key, locale, params);
        expect(text, `${locale} ${key}`).not.toBe(key);
        expect(text).not.toMatch(/\{\{/);
        expect(text).toContain('4.0.0');
        expect(text).toContain("'crm_forecast_user'");
        if (key === NEWER) expect(text).toContain('4.1.0');
        if (locale !== 'en') expect(text).not.toBe(i18n.t(key, 'en', params));
      }
    });
  }
});
