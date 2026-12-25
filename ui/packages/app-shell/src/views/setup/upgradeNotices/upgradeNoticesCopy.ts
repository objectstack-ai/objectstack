// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words Setup's upgrade notices say (objectstack#41804):
 * `setupAccess.upgradeNotices.*` of the lazy `setup-access` namespace
 * (`@object-ui/i18n`), read through `../positions/setupAccessWords.tsx`
 * (objectstack#44832). The notices page is drawn in the console's language. A
 * banner speaks the language of the page it stands on: the console's on a
 * position's page and on the access overview, one of two on a permission set's
 * page, which has not moved.
 *
 * ⛔ No word is written here. The `zh-Hans` sentences of that namespace are the
 * phase-2 design's, word for word, where it gives one
 * (`phase2-customization-design.md` on the evidence branch of
 * epic objectstack#41276: S8 (c), S9, S32, S34 (f), S35 case 1, S36 (c)); the
 * default-visibility value names in them are the design's too
 * (「仅负责人」「所有人可查看」). The subtitle also names the permission sets apps
 * suggest, which the page lists since objectstack#42698.
 *
 * A cell, its operation and a value are not in the namespace: they are the
 * served access vocabulary (`../accessVocabularyWords.ts`), the words the
 * permission-set page and the server's access notice say too. The formatter
 * answers those keys (`cell.*`, `value.*`, `obj.*`, `scope.*`, `apps.*`) from it.
 */

import { isRTL } from '@object-ui/i18n';
import { fillAccessWord, isAccessWordKey, useAccessWords, type AccessWordKey } from '../accessVocabularyWords.js';
import { twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type WordValues } from '../positions/setupAccessWords.js';

/** A key the namespace spells for the upgrade notices. */
export type UpgradeNoticesCopyKey = SetupAccessKey<'upgradeNotices'>;

/** The words for a two-language surface: `zh` for a Chinese locale, `en` otherwise. */
export function upgradeNoticesCopy(locale: string): Record<UpgradeNoticesCopyKey, string> {
  return twoLanguageTable('upgradeNotices', locale);
}

/** A formatter over the upgrade notices' words and the access words. */
export type UpgradeNoticesC = (key: UpgradeNoticesCopyKey | AccessWordKey, values?: WordValues) => string;

/** The formatter in the language of the page it is drawn on, and that language. */
export function useUpgradeNoticesCopy(): { locale: string; c: UpgradeNoticesC } {
  const { locale, say } = useSetupAccessWords('upgradeNotices');
  const words = useAccessWords();
  return {
    locale,
    c: (key, values) => {
      if (!isAccessWordKey(key)) return say(key, values);
      // `Invoice × القراءة`: a Latin name in front must not turn the phrase round on a right-to-left page.
      return values && isRTL(locale) ? `\u2067${fillAccessWord(words[key], values)}\u2069` : fillAccessWord(words[key], values);
    },
  };
}
