// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AuthTranslations — the i18n bundle owned by this package (ADR-0029 D8).
 *
 * Today it holds one group, `messages`: the texts of the auth SMS topics the
 * messaging service's topic registry renders (`./phone-sms-topics.ts`),
 * hand-authored in every locale, `en` included, whose entries are the topic
 * descriptors' own fallbacks. Loaded by `AuthPlugin` on `kernel:ready` through
 * {@link loadAuthTranslations}.
 */

import type { TranslationBundle } from '@objectstack/spec/system';
import {
  enPhoneSmsTopicMessages,
  zhCNPhoneSmsTopicMessages,
  zhHantPhoneSmsTopicMessages,
  jaJPPhoneSmsTopicMessages,
  koPhoneSmsTopicMessages,
  esESPhoneSmsTopicMessages,
  frPhoneSmsTopicMessages,
  ptBRPhoneSmsTopicMessages,
  dePhoneSmsTopicMessages,
  ruPhoneSmsTopicMessages,
  arPhoneSmsTopicMessages,
} from './phone-sms-topics.js';

export const AuthTranslations: TranslationBundle = {
  en: { messages: enPhoneSmsTopicMessages },
  'zh-CN': { messages: zhCNPhoneSmsTopicMessages },
  'zh-Hant': { messages: zhHantPhoneSmsTopicMessages },
  'ja-JP': { messages: jaJPPhoneSmsTopicMessages },
  ko: { messages: koPhoneSmsTopicMessages },
  'es-ES': { messages: esESPhoneSmsTopicMessages },
  fr: { messages: frPhoneSmsTopicMessages },
  'pt-BR': { messages: ptBRPhoneSmsTopicMessages },
  de: { messages: dePhoneSmsTopicMessages },
  ru: { messages: ruPhoneSmsTopicMessages },
  ar: { messages: arPhoneSmsTopicMessages },
};

/**
 * Load {@link AuthTranslations} into `i18n` when it offers `loadTranslations`.
 * An absent or partial `i18n` service is no error: the topic texts then read
 * in English, their fallbacks. Returns whether the bundle was loaded.
 */
export function loadAuthTranslations(i18n: unknown): boolean {
  const target = i18n as { loadTranslations?: unknown } | null | undefined;
  if (!target || typeof target !== 'object' || typeof target.loadTranslations !== 'function') return false;
  const load = target.loadTranslations as (locale: string, data: Record<string, unknown>) => void;
  for (const [locale, data] of Object.entries(AuthTranslations)) {
    load.call(target, locale, data as Record<string, unknown>);
  }
  return true;
}
