// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's positions pages say: `setupAccess.positions.*` of the lazy
 * `setup-access` namespace (`@object-ui/i18n`), in the console's language
 * (objectstack#44832), read through `setupAccessWords.tsx`.
 *
 * ⛔ No word is written here. `en.ts` and `zh-Hans.ts` of that namespace hold
 * the approved copy (objectstack#41276), and the other languages follow them.
 */

import { fillAccessWord, isAccessWordKey, scopeWordValues, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';
import { twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type WordValues } from './setupAccessWords.js';

export { fill } from './setupAccessWords.js';

/** A key the namespace spells for the positions pages. */
export type PositionsTableKey = SetupAccessKey<'positions'>;

/**
 * Everything {@link usePositionsCopy}'s formatter answers: the namespace's
 * words, and the access words, which it does not hold. They come from the served
 * catalog, the one the permission-set pages read (objectstack#43150).
 */
export type PositionsCopyKey = PositionsTableKey | AccessWordKey;

/** The words for a two-language surface: `zh` for a Chinese locale, `en` otherwise. */
export function positionsCopy(locale: string): Record<PositionsTableKey, string> {
  return twoLanguageTable('positions', locale);
}

/**
 * What stands between two whole sentences of one paragraph: a space, or
 * nothing in Chinese and Japanese, whose 「。」 already closes the sentence.
 */
export function sentenceGap(locale: string): string {
  return /^(zh|ja)\b/i.test(locale) ? '' : ' ';
}

/** A formatter over the positions words and the access words. */
export type PositionsSay = (key: PositionsCopyKey, values?: WordValues) => string;

/** The formatter in the language of the page it is drawn on, and that language. */
export function usePositionsCopy(): { locale: string; c: PositionsSay } {
  const { locale, say } = useSetupAccessWords('positions');
  const words = useAccessWords();
  return {
    locale,
    c: (key, values) =>
      isAccessWordKey(key) ? fillAccessWord(words[key], values) : say(key, { ...scopeWordValues(words), ...values }),
  };
}
