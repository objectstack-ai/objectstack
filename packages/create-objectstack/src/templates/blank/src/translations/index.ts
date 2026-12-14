// The translations in this directory: one file per language, put into one
// bundle below. objectstack.config.ts lists the bundle by name in
// `translations`, and the same languages in its `i18n` block: the app's own
// languages. The Console's language menu offers every platform language; one
// not listed there shows this app's content in `defaultLocale`, marked `*`.
//
// To ship fewer languages, delete a language's file, its import and its entry
// below, and its tag in `supportedLocales` in objectstack.config.ts. `en` is
// the source language: your objects' own labels are written in it.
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

// `zh-Hans` is the tag for Simplified Chinese; `zh-CN` is only read as an
// alias of it, so it is never written here.
export const translationBundle = defineTranslationBundle({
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
