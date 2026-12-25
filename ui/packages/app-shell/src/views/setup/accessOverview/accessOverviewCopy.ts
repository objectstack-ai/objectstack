// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's access overview says: `setupAccess.accessOverview.*` of the
 * lazy `setup-access` namespace (`@object-ui/i18n`), read through
 * `../positions/setupAccessWords.tsx` (objectstack#44832). The page and its
 * dialogs speak the console's language. The impact panel also stands in save
 * dialogs of pages that speak two languages, and speaks theirs there.
 *
 * ⛔ No word is written here. The `zh-Hans` sentences are the approved mockup's
 * (`mockups/positions-v6.html`, screen `ao`; `positions-v8.html`, its `owd`
 * dialog; the design's S3 (c) to S7 (c)), except that the explain dialog says
 * the update operation as 「编辑」 and names the object in an object-level
 * answer (objectstack#41802, ruling 7881546450).
 *
 * (objectstack#44018) The three default-visibility values are not in the
 * namespace: they are the served access vocabulary (`../accessVocabularyWords.ts`).
 * The formatter answers those keys (`value.*`) from it, and a sentence that
 * quotes one takes it as `{{owd}}`.
 */

import * as React from 'react';
import { fillAccessWord, isAccessWordKey, useAccessWords, type AccessWordKey, type AccessWords } from '../accessVocabularyWords.js';
import { twoLanguageSay, twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type SetupAccessSay, type WordValues } from '../positions/setupAccessWords.js';

/** A key the namespace spells for the access overview. */
export type AccessOverviewCopyKey = SetupAccessKey<'accessOverview'>;

/** The words for a two-language surface: `zh` for a Chinese locale, `en` otherwise. */
export function accessOverviewCopy(locale: string): Record<AccessOverviewCopyKey, string> {
  return twoLanguageTable('accessOverview', locale);
}

/** The page's formatter: a key of the namespace, or a word of the access vocabulary. */
export type AccessOverviewC = (key: AccessOverviewCopyKey | AccessWordKey, values?: WordValues) => string;

const HAN = /\p{Script=Han}/u;
const LATIN = /[\p{Script=Latin}\p{Nd}]/u;

/** Stands at both ends of a filled value until the sentence is read: a code point no text may hold. */
const EDGE = '\uFDD0';

/**
 * A sentence with a space where a Chinese character and a Latin letter or a
 * digit meet at the edge of a filled value (「新建 Expense Line」). A value is
 * never changed inside: it may be a name an administrator typed.
 */
function spaced(say: SetupAccessSay<'accessOverview'>, key: AccessOverviewCopyKey, values: WordValues): string {
  const marked = Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? EDGE + value + EDGE : value]);
  return say(key, Object.fromEntries(marked) as WordValues)
    .split(EDGE)
    .reduce((out, piece) => {
      const [before, after] = [[...out].slice(-1)[0] ?? '', [...piece][0] ?? ''];
      const meet = (HAN.test(before) && LATIN.test(after)) || (LATIN.test(before) && HAN.test(after));
      return meet ? `${out} ${piece}` : out + piece;
    });
}

const formatterOf = (say: SetupAccessSay<'accessOverview'>, words: AccessWords): AccessOverviewC => (key, values) => {
  if (isAccessWordKey(key)) return fillAccessWord(words[key], values);
  return values ? spaced(say, key, values) : say(key);
};

/** The formatter of a two-language surface, over one locale's words and the access words. */
export function accessOverviewFormatter(locale: string, words: AccessWords): AccessOverviewC {
  return formatterOf(twoLanguageSay('accessOverview', locale), words);
}

/** The formatter in the language of the page it is drawn on, and that language. */
export function useAccessOverviewCopy(): { locale: string; c: AccessOverviewC } {
  const { locale, say } = useSetupAccessWords('accessOverview');
  const words = useAccessWords();
  const c = React.useMemo(() => formatterOf(say, words), [say, words]);
  return { locale, c };
}
