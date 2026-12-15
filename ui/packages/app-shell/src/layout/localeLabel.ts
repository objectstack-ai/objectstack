// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A language's own name for itself, for every language list the shell draws
 * (`LocaleSwitcher`, `LanguageOptions`).
 *
 * @module
 */

import { PLATFORM_LOCALES } from '@objectstack/spec/browser-safe';

/**
 * Native display names for the built-in language packs, read from the
 * platform locale table (`PLATFORM_LOCALES` in `@objectstack/spec/system`):
 * each row's `label` is the language's own name for itself, the name a
 * language menu shows. The table is the one list of platform languages, so
 * there is no second, hand-kept list of names here. Indexed by the row's
 * canonical `tag` (`en`, `zh-Hans`, `pt-BR`, …).
 *
 * A `Map` rather than an object literal so a code like `constructor` cannot
 * pick a label off `Object.prototype`.
 */
const BUILT_IN_LABEL_BY_TAG: ReadonlyMap<string, string> = new Map(
  PLATFORM_LOCALES.map((row): [string, string] => [row.tag, row.label]),
);

/**
 * Name a locale in its own language.
 *
 * A platform locale table tag is named by its row's `label`, which is the
 * same on every runtime and ICU version. Any other code (an app-shipped
 * locale like `th`) goes through `Intl.DisplayNames` in the locale itself, so
 * a menu of app locales reads the way the built-in ones do (native, not
 * translated into the current UI language). Every failure degrades to the
 * bare code, which is still a selectable, honest entry: `Intl.DisplayNames`
 * is absent on old runtimes, throws `RangeError` on a malformed tag, and
 * returns the input unchanged for a tag it has no name for.
 */
export function localeLabel(code: string): string {
  const builtIn = BUILT_IN_LABEL_BY_TAG.get(code);
  if (builtIn) return builtIn;
  try {
    const name = new Intl.DisplayNames([code], { type: 'language' }).of(code);
    if (!name || name === code) return code;
    // CLDR names many languages lowercase (`português (Brasil)`); the built-in
    // labels are capitalized, and a menu mixing both reads as a bug. A no-op
    // for caseless scripts (ไทย, العربية).
    return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code;
  }
}
