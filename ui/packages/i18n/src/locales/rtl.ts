/**
 * @object-ui/i18n — text direction, without any catalogue payload.
 *
 * Split out of `locales/index.ts` by objectui#7479. That barrel statically
 * imports all ten catalogues, so anything reaching `isRTL` through it dragged
 * ~1.8 MB of raw translation data along with two constants. Direction is a
 * property OF a language code, not of its catalogue, so it belongs in a module
 * that holds no catalogue at all.
 *
 * `locales/index.ts` re-exports both names, so the historical import path keeps
 * working for the consumers that genuinely want all ten packs.
 */

/**
 * List of RTL language codes: the language part of a tag, without region or script.
 *
 * Deliberately wider than the built-in catalogue set: `he`, `fa` and `ur` have
 * no pack here, but an app that supplies one through `config.resources` or a
 * `loadLanguage` loader still needs the right direction.
 */
export const RTL_LANGUAGES = ['ar', 'he', 'fa', 'ur'] as const;

/**
 * Scripts written right to left that a living language uses, as the lower-case
 * script part of a language tag. `aran` is Arabic in the Nastaliq style.
 */
const RTL_SCRIPTS: ReadonlySet<string> = new Set([
  'arab',
  'aran',
  'hebr',
  'syrc',
  'thaa',
  'nkoo',
  'adlm',
  'rohg',
]);

/**
 * The language and script parts of a BCP-47 tag: a language, up to three
 * three-letter extensions of it, then a script of exactly four letters. The
 * parts after those (region, variant) say nothing about direction.
 */
const TAG_LANGUAGE_AND_SCRIPT = /^([a-z]{2,8})(?:-[a-z]{3}){0,3}(?:-([a-z]{4}))?(?:-|$)/;

/**
 * Whether a language tag is written right to left.
 *
 * Reads the parts of the tag, not the whole tag, because browsers and
 * workspaces usually name a region too: `ar-SA` reads as `ar`. A script named
 * in the tag decides alone (`az-Arab` is right to left, `ur-Latn` is not).
 * Letter case does not matter.
 */
export function isRTL(lang: string): boolean {
  const parts = TAG_LANGUAGE_AND_SCRIPT.exec(lang.toLowerCase());
  if (!parts) return false;
  const [, language, script] = parts;
  if (script) return RTL_SCRIPTS.has(script);
  return (RTL_LANGUAGES as readonly string[]).includes(language);
}
