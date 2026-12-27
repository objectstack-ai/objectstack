// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The words a position's Members tab says: `setupAccess.members.*` of the lazy
 * `setup-access` namespace (`@object-ui/i18n`), in the console's language
 * (objectstack#44832), read through `../setupAccessWords.tsx`.
 *
 * ⛔ No word is written here. `en.ts` and `zh-Hans.ts` of that namespace hold
 * the approved copy (objectstack#41278), and the other languages follow them.
 */

import { twoLanguageTable, useSetupAccessWords, type SetupAccessKey, type SetupAccessSay } from '../setupAccessWords.js';

/** A key the namespace spells for the Members tab. */
export type MembersCopyKey = SetupAccessKey<'members'>;

/** The words for a two-language surface: `zh` for a Chinese locale, `en` otherwise. */
export function membersCopy(locale: string): Record<MembersCopyKey, string> {
  return twoLanguageTable('members', locale);
}

export type MembersCopy = SetupAccessSay<'members'>;

/** The formatter in the language of the page it is drawn on, and that language. */
export function useMembersCopy(): { locale: string; c: MembersCopy } {
  const { locale, say } = useSetupAccessWords('members');
  return { locale, c: say };
}
