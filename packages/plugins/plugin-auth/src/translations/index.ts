// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AuthTranslations — the i18n bundle owned by this package (ADR-0029 D8).
 *
 * It holds two groups:
 *
 * - `messages`: the texts of the auth SMS topics the messaging service's topic
 *   registry renders (`./phone-sms-topics.ts`), and of the notice an
 *   administrator's unlink sends (`./identity-unlink-notice.ts`), hand-authored
 *   in every locale, `en` included, whose entries are the topic descriptors'
 *   and the notice's own fallbacks.
 * - `objects`: the text of the fields this package adds to other packages'
 *   objects (`authObjectExtensions`, `../manifest.ts`), keyed under the target
 *   object. Regenerate with `os i18n extract` against
 *   `scripts/i18n-extract.config.ts`.
 *
 * Loaded by `AuthPlugin` on `kernel:ready` through {@link loadAuthTranslations}.
 */

import type { TranslationBundle, TranslationData } from '@objectstack/spec/system';
import { withSourceFallback } from '@objectstack/platform-objects/apps';
import { enObjects } from './en.objects.generated.js';
import { zhCNObjects } from './zh-CN.objects.generated.js';
import { jaJPObjects } from './ja-JP.objects.generated.js';
import { esESObjects } from './es-ES.objects.generated.js';
import { zhHantObjects } from './zh-Hant.objects.generated.js';
import { arObjects } from './ar.objects.generated.js';
import { frObjects } from './fr.objects.generated.js';
import { ptBRObjects } from './pt-BR.objects.generated.js';
import { ruObjects } from './ru.objects.generated.js';
import { deObjects } from './de.objects.generated.js';
import { koObjects } from './ko.objects.generated.js';
import { zhCNGeneratedSourceHashes } from './zh-CN.source-hashes.generated.js';
import { jaJPGeneratedSourceHashes } from './ja-JP.source-hashes.generated.js';
import { esESGeneratedSourceHashes } from './es-ES.source-hashes.generated.js';
import { zhHantGeneratedSourceHashes } from './zh-Hant.source-hashes.generated.js';
import { arGeneratedSourceHashes } from './ar.source-hashes.generated.js';
import { frGeneratedSourceHashes } from './fr.source-hashes.generated.js';
import { ptBRGeneratedSourceHashes } from './pt-BR.source-hashes.generated.js';
import { ruGeneratedSourceHashes } from './ru.source-hashes.generated.js';
import { deGeneratedSourceHashes } from './de.source-hashes.generated.js';
import { koGeneratedSourceHashes } from './ko.source-hashes.generated.js';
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
import {
  enIdentityUnlinkNoticeMessages,
  zhCNIdentityUnlinkNoticeMessages,
  zhHantIdentityUnlinkNoticeMessages,
  jaJPIdentityUnlinkNoticeMessages,
  koIdentityUnlinkNoticeMessages,
  esESIdentityUnlinkNoticeMessages,
  frIdentityUnlinkNoticeMessages,
  ptBRIdentityUnlinkNoticeMessages,
  deIdentityUnlinkNoticeMessages,
  ruIdentityUnlinkNoticeMessages,
  arIdentityUnlinkNoticeMessages,
} from './identity-unlink-notice.js';

// The generated half goes through `withSourceFallback` with its provenance
// table, so a leaf that is still a copy of a superseded source text serves the
// source instead. `messages` is hand-authored in every locale and passes through.
const enSource: TranslationData = {
  objects: enObjects,
  messages: { ...enPhoneSmsTopicMessages, ...enIdentityUnlinkNoticeMessages },
};

export const AuthTranslations: TranslationBundle = {
  en: enSource,
  'zh-CN': withSourceFallback(
    { objects: zhCNObjects, messages: { ...zhCNPhoneSmsTopicMessages, ...zhCNIdentityUnlinkNoticeMessages } },
    enSource, undefined, zhCNGeneratedSourceHashes,
  ),
  'zh-Hant': withSourceFallback(
    { objects: zhHantObjects, messages: { ...zhHantPhoneSmsTopicMessages, ...zhHantIdentityUnlinkNoticeMessages } },
    enSource, undefined, zhHantGeneratedSourceHashes,
  ),
  'ja-JP': withSourceFallback(
    { objects: jaJPObjects, messages: { ...jaJPPhoneSmsTopicMessages, ...jaJPIdentityUnlinkNoticeMessages } },
    enSource, undefined, jaJPGeneratedSourceHashes,
  ),
  ko: withSourceFallback(
    { objects: koObjects, messages: { ...koPhoneSmsTopicMessages, ...koIdentityUnlinkNoticeMessages } },
    enSource, undefined, koGeneratedSourceHashes,
  ),
  'es-ES': withSourceFallback(
    { objects: esESObjects, messages: { ...esESPhoneSmsTopicMessages, ...esESIdentityUnlinkNoticeMessages } },
    enSource, undefined, esESGeneratedSourceHashes,
  ),
  fr: withSourceFallback(
    { objects: frObjects, messages: { ...frPhoneSmsTopicMessages, ...frIdentityUnlinkNoticeMessages } },
    enSource, undefined, frGeneratedSourceHashes,
  ),
  'pt-BR': withSourceFallback(
    { objects: ptBRObjects, messages: { ...ptBRPhoneSmsTopicMessages, ...ptBRIdentityUnlinkNoticeMessages } },
    enSource, undefined, ptBRGeneratedSourceHashes,
  ),
  de: withSourceFallback(
    { objects: deObjects, messages: { ...dePhoneSmsTopicMessages, ...deIdentityUnlinkNoticeMessages } },
    enSource, undefined, deGeneratedSourceHashes,
  ),
  ru: withSourceFallback(
    { objects: ruObjects, messages: { ...ruPhoneSmsTopicMessages, ...ruIdentityUnlinkNoticeMessages } },
    enSource, undefined, ruGeneratedSourceHashes,
  ),
  ar: withSourceFallback(
    { objects: arObjects, messages: { ...arPhoneSmsTopicMessages, ...arIdentityUnlinkNoticeMessages } },
    enSource, undefined, arGeneratedSourceHashes,
  ),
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
