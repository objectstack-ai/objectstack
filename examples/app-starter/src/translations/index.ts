// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { defineTranslationBundle } from '@objectstack/spec/system';
import { en } from './en.translation.js';
import { zhHans } from './zh-Hans.translation.js';
import { zhHant } from './zh-Hant.translation.js';
import { es } from './es.translation.js';
import { ar } from './ar.translation.js';
import { fr } from './fr.translation.js';
import { ptBR } from './pt-BR.translation.js';
import { ru } from './ru.translation.js';
import { de } from './de.translation.js';
import { ja } from './ja.translation.js';
import { ko } from './ko.translation.js';

/**
 * Starter translation bundle — one file per platform locale
 * (`PLATFORM_LOCALE_TAGS`), in the table's order. `zh-Hans` is the write tag
 * for Simplified Chinese; `zh-CN` is only read as an alias of it.
 */
export const StarterTranslationBundle = defineTranslationBundle({
  en,
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
  es,
  ar,
  fr,
  'pt-BR': ptBR,
  ru,
  de,
  ja,
  ko,
});
