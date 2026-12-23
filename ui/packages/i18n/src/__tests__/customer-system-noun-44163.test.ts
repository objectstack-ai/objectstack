// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44163 — a customer reads "system" and never "environment", and
 * the account pages have one word for an account.
 *
 * The maintainer's ruling of 2026-12-07: 「环境」 is the word of developers and
 * operators. An organization has exactly one system. This file walks every
 * string of the main pack and of the marketplace and organization namespaces,
 * in every language, so a text added later is held too.
 *
 * `STAYS` is the whole list of texts that keep the noun, each with its reader.
 * A listed text that no longer carries the noun fails, so the list cannot hold
 * cover for a sentence that has moved on.
 */
import { describe, expect, it } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { builtInLocales } from '../locales';

import enMarketplace from '../namespaces/marketplace/en.js';
import zhHansMarketplace from '../namespaces/marketplace/zh-Hans.js';
import zhHantMarketplace from '../namespaces/marketplace/zh-Hant.js';
import jaMarketplace from '../namespaces/marketplace/ja.js';
import koMarketplace from '../namespaces/marketplace/ko.js';
import deMarketplace from '../namespaces/marketplace/de.js';
import frMarketplace from '../namespaces/marketplace/fr.js';
import esMarketplace from '../namespaces/marketplace/es.js';
import ptBrMarketplace from '../namespaces/marketplace/pt-BR.js';
import ruMarketplace from '../namespaces/marketplace/ru.js';
import arMarketplace from '../namespaces/marketplace/ar.js';
import enOrganization from '../namespaces/organization/en.js';
import zhHansOrganization from '../namespaces/organization/zh-Hans.js';
import zhHantOrganization from '../namespaces/organization/zh-Hant.js';
import jaOrganization from '../namespaces/organization/ja.js';
import koOrganization from '../namespaces/organization/ko.js';
import deOrganization from '../namespaces/organization/de.js';
import frOrganization from '../namespaces/organization/fr.js';
import esOrganization from '../namespaces/organization/es.js';
import ptBrOrganization from '../namespaces/organization/pt-BR.js';
import ruOrganization from '../namespaces/organization/ru.js';
import arOrganization from '../namespaces/organization/ar.js';

type Tag = keyof typeof builtInLocales;

const PACKS: Record<Tag, readonly unknown[]> = {
  en: [builtInLocales.en, enMarketplace, enOrganization],
  'zh-Hans': [builtInLocales['zh-Hans'], zhHansMarketplace, zhHansOrganization],
  'zh-Hant': [builtInLocales['zh-Hant'], zhHantMarketplace, zhHantOrganization],
  ja: [builtInLocales.ja, jaMarketplace, jaOrganization],
  ko: [builtInLocales.ko, koMarketplace, koOrganization],
  de: [builtInLocales.de, deMarketplace, deOrganization],
  fr: [builtInLocales.fr, frMarketplace, frOrganization],
  es: [builtInLocales.es, esMarketplace, esOrganization],
  'pt-BR': [builtInLocales['pt-BR'], ptBrMarketplace, ptBrOrganization],
  ru: [builtInLocales.ru, ruMarketplace, ruOrganization],
  ar: [builtInLocales.ar, arMarketplace, arOrganization],
};

/** Per language: the noun, and the longer words that contain it and mean something else. */
const ENVIRONMENT: Record<Tag, { noun: RegExp; otherWords?: RegExp }> = {
  en: { noun: /environment/iu },
  'zh-Hans': { noun: /环境/u },
  'zh-Hant': { noun: /環境/u },
  ja: { noun: /環境/u },
  ko: { noun: /환경/u, otherWords: /환경설정/gu }, // "preferences"
  de: { noun: /umgebung/iu, otherWords: /laufzeitumgebung(en)?/giu }, // "runtime"
  fr: { noun: /environnement/iu, otherWords: /environnements? d['’]exécution/giu }, // "runtime"
  es: { noun: /entorno/iu, otherWords: /entornos? de ejecución/giu }, // "runtime"
  'pt-BR': { noun: /ambiente/iu },
  ru: {
    noun: /(?<!\p{L})сред(а|ы|е|у|ой|ам|ами|ах)?(?!\p{L})|окружени/iu,
    otherWords: /(?<!\p{L})сред\p{L}* выполнения/giu, // "runtime"
  },
  ar: { noun: /بيئ/u, otherWords: /بيئة (ال)?تشغيل(?!\p{L})/gu }, // "runtime"
};

const VARIABLE = 'An operator: the text names an environment variable of the server, or the server\'s own environment.';
const COMMAND = 'A developer: the text says how a change reaches another environment, and names the command.';
const HOSTED = 'An operator who chooses where a code plugin can run: a hosted runtime, or a self-hosted one.';

/** The texts that keep the noun, each with its reader. `only`: the packs that write it there, where not all do. */
const STAYS: Record<string, { reader: string; only?: readonly Tag[] }> = {
  'console.settingsView.lockedByEnv': { reader: VARIABLE },
  'console.settingsView.lockedByEnvNoKey': { reader: VARIABLE },
  'console.settingsView.envLockBadge': {
    reader: VARIABLE,
    only: ['zh-Hans', 'zh-Hant', 'ja', 'ko', 'de', 'es', 'pt-BR', 'ru', 'ar'],
  },
  'console.settingsView.savedBeneathPin': { reader: VARIABLE },
  'console.settingsView.clearSavedConfirm': { reader: VARIABLE },
  'console.firstRunChecklist.aiProvider.doneEnvironment': { reader: VARIABLE },
  'connectorCredentials.sourceEnv': { reader: VARIABLE },
  'connectorCredentials.envReadOnly': { reader: VARIABLE },
  'connectorCredentials.notServedBody': { reader: VARIABLE },
  'preview.changes.customizationEnvironment': { reader: COMMAND },
  'preview.changes.packageEnvironment': { reader: COMMAND },
  'auth.login.devAdminHint.title': {
    reader: 'A developer who runs a server on their own machine: "local development environment".',
    only: ['ru', 'ar'],
  },
  'marketplace.detail.notInstallableHosted': {
    reader: HOSTED,
    only: ['zh-Hans', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es', 'pt-BR', 'ru', 'ar'],
  },
  'marketplace.detail.notInstallableHostedReason': { reader: HOSTED },
  'marketplace.detail.sampleDataKernelUnavailable': {
    reader: 'An operator of a control plane, which has no kernel to run the action.',
  },
  'marketplace.disclosure.runtime.sandbox': {
    reader: 'Whoever installs a package: the sandbox its code runs in ("an isolated environment"), not the customer\'s system.',
    only: ['ar'],
  },
};

/** The account pages: signing in and up, the profile, and the pages of an invitation. */
const ACCOUNT_FAMILIES = ['auth', 'profile', 'organization.accept', 'organization.invitations'] as const;

/** Per language with two words for an account: the word these pages do not use, and the one they do. */
const ACCOUNT_WORDS = {
  'zh-Hans': [/[账帐]号/u, /账户/u],
  'zh-Hant': [/[賬帳]號/u, /賬戶/u],
  ru: [/уч[её]тн\p{L}* запис/iu, /аккаунт/iu],
} as const;

function strings(node: unknown, path = '', out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof node === 'string') out.push([path, node]);
  else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) strings(child, path ? `${path}.${key}` : key, out);
  }
  return out;
}

const texts = (tag: Tag): Array<[string, string]> => PACKS[tag].flatMap((pack) => strings(pack));

function saysEnvironment(tag: Tag, text: string): boolean {
  const { noun, otherWords } = ENVIRONMENT[tag];
  return noun.test(otherWords ? text.replace(otherWords, '') : text);
}

const TAGS = Object.keys(PACKS) as Tag[];

describe('a customer text says system, never environment (objectstack#44163)', () => {
  it('reads every platform locale, all three packs', () => {
    expect([...TAGS].sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
    for (const tag of TAGS) {
      for (const pack of PACKS[tag]) expect(strings(pack).length, tag).toBeGreaterThan(50);
    }
  });

  it.each(TAGS)('%s', (tag) => {
    const offenders = texts(tag).filter(([key, text]) => {
      const stays = STAYS[key];
      const excused = stays !== undefined && (stays.only === undefined || stays.only.includes(tag));
      return !excused && saysEnvironment(tag, text);
    });
    expect(offenders).toEqual([]);
  });

  it.each(Object.entries(STAYS))('%s still carries the noun in every pack it is listed for', (key, { only }) => {
    for (const tag of only ?? TAGS) {
      const text = texts(tag).find(([k]) => k === key)?.[1];
      expect(text, `${tag} has no ${key}`).toBeTruthy();
      expect(saysEnvironment(tag, text as string), `${tag} ${key}: ${text}`).toBe(true);
    }
  });

  it('knows the noun from the words that contain it', () => {
    expect(saysEnvironment('ru', 'Отзыв недоступен в этой среде.')).toBe(true);
    expect(saysEnvironment('ru', 'Настройте продакшн-окружение')).toBe(true);
    expect(saysEnvironment('ru', 'Среднее')).toBe(false);
    expect(saysEnvironment('ru', 'ID среды выполнения')).toBe(false);
    expect(saysEnvironment('ko', '환경설정')).toBe(false);
    expect(saysEnvironment('de', 'Diese Laufzeitumgebung läuft in einer Umgebung.')).toBe(true);
    expect(saysEnvironment('ar', 'بيئة التشغيل')).toBe(false);
  });
});

describe('the account pages have one word for an account (objectstack#44163)', () => {
  it.each(Object.entries(ACCOUNT_WORDS))('%s', (tag, [other, word]) => {
    for (const family of ACCOUNT_FAMILIES) {
      const found = texts(tag as Tag).filter(([key]) => key.startsWith(`${family}.`));
      expect(found.length, family).toBeGreaterThan(0);
      expect(found.filter(([, text]) => other.test(text))).toEqual([]);
    }
    // The pages do speak of an account: a pack without the word would pass above.
    expect(texts(tag as Tag).some(([key, text]) => key.startsWith('auth.login.') && word.test(text))).toBe(true);
  });
});
