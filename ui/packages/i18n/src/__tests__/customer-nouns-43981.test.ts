// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43981 — the marketplace's subtitle and the sign-up page use the
 * customer's words.
 *
 * The maintainer's ruling of 2026-12-07: a customer reads "system", never
 * "environment", which is the word of developers and operators. An organization
 * has exactly one system, so "one of your environments" was wrong twice.
 *
 * The sign-up page called one thing by two names: 「账户」 in its title and
 * button and 「账号」 in the lines between them, and so did the Russian page.
 *
 * Setup → Users, the third place, is a family of
 * `console-copy-system-noun-12956.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { PLATFORM_LOCALE_TAGS } from '@objectstack/spec/system';
import { builtInLocales } from '../locales';

import enNs from '../namespaces/marketplace/en.js';
import zhHansNs from '../namespaces/marketplace/zh-Hans.js';
import zhHantNs from '../namespaces/marketplace/zh-Hant.js';
import jaNs from '../namespaces/marketplace/ja.js';
import koNs from '../namespaces/marketplace/ko.js';
import deNs from '../namespaces/marketplace/de.js';
import frNs from '../namespaces/marketplace/fr.js';
import esNs from '../namespaces/marketplace/es.js';
import ptBrNs from '../namespaces/marketplace/pt-BR.js';
import ruNs from '../namespaces/marketplace/ru.js';
import arNs from '../namespaces/marketplace/ar.js';

/** Per pack: the marketplace strings, and the pack's words for "environment" and "system". */
const SUBTITLES = {
  en: [enNs, 'environment', 'system'],
  'zh-Hans': [zhHansNs, '环境', '系统'],
  'zh-Hant': [zhHantNs, '環境', '系統'],
  ja: [jaNs, '環境', 'システム'],
  ko: [koNs, '환경', '시스템'],
  de: [deNs, 'umgebung', 'system'],
  fr: [frNs, 'environnement', 'système'],
  es: [esNs, 'entorno', 'sistema'],
  'pt-BR': [ptBrNs, 'ambiente', 'sistema'],
  ru: [ruNs, 'сред', 'систем'],
  ar: [arNs, 'بيئ', 'نظام'],
} as const;

/** The word the sign-up page does not use, in the packs whose language has two. */
const OTHER_ACCOUNT_WORD = { 'zh-Hans': '账号', 'zh-Hant': '賬號', ru: 'учётн' } as const;

function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  return node && typeof node === 'object' ? Object.values(node).flatMap(strings) : [];
}

describe('the marketplace subtitle names the system, not an environment (objectstack#43981)', () => {
  it('covers every platform locale', () => {
    expect(Object.keys(SUBTITLES).sort()).toEqual([...PLATFORM_LOCALE_TAGS].sort());
  });

  it.each(Object.entries(SUBTITLES))('%s', (_tag, [pack, environment, system]) => {
    const subtitle = (pack as { marketplace: { subtitle: string } }).marketplace.subtitle.toLowerCase();
    expect(subtitle).not.toContain(environment);
    expect(subtitle).toContain(system);
  });
});

describe('the sign-up page has one word for an account (objectstack#43981)', () => {
  it.each(Object.entries(OTHER_ACCOUNT_WORD))('%s', (tag, word) => {
    const register = strings((builtInLocales as Record<string, { auth: { register: unknown } }>)[tag].auth.register);
    expect(register.length).toBeGreaterThan(0);
    expect(register.filter((text) => text.toLowerCase().includes(word))).toEqual([]);
  });
});
