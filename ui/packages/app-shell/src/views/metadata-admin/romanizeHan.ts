/**
 * romanizeHan — the Chinese step every create door takes before it derives an
 * identifier from a display name.
 *
 * The implementation lives in `@object-ui/react` (`slugHan.ts`), beside
 * `slugify`, so Studio's metadata create doors and the record create forms
 * that honour a field's `suggestFrom` run one romaniser (ruling Q1 = A on
 * objectstack#39156). This module re-exports it so every import site in
 * app-shell keeps its path; ⛔ never a second copy here.
 */

export {
  loadHanRomanizer,
  romanizeHan,
  romanizeHanByCharacter,
  romanizerPending,
  useHanRomanizer,
  useWhenRomanizerLands,
} from '@object-ui/react';
