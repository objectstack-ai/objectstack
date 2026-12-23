// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The authoring box of a translatable label — a report's name, a dashboard
 * widget's title — read and written in the CURRENT language.
 *
 * The editors edit the authored buffer, which the server does not translate:
 * a plain-string label is the package's default-language literal, and its
 * other languages live in the translation bundle the server applies where it
 * serves the document (`translateReport`, `translateDashboard`). So a box that
 * shows the buffer shows a zh-CN admin the English source, while the page
 * beside it reads in Chinese.
 *
 * A {@link ServedLabelPair} carries the two readings of one label: as the
 * published layer authors it and as the server serves it in this session's
 * language. The rules:
 *
 *  - SHOW the served text while the buffer still holds the authored value the
 *    server translated (the same comparison `servedDashboardText.ts` makes);
 *    otherwise show the buffer in the session language.
 *  - WRITE an edit to the session language only. When the box was showing a
 *    translation of a plain-string label, the label becomes the inline locale
 *    map `{ default: SOURCE, LANG: EDIT }`: the source text stays byte-identical
 *    for every other language. A map label, or a box that showed the source
 *    itself, writes through `setLocalized` as before.
 *
 * Whether the stored entry is what the page then serves is the server's call,
 * and it is not always yes (`translateReport`, `translateDashboard`; pinned in
 * `packages/spec/src/system/i18n-report.test.ts`):
 *
 *  - an item installed from a package (one with a packaged base): the entry
 *    beats the base's translation, and a translation the paired `.custom`
 *    package ships for that language still answers ahead of it;
 *  - an item with no packaged base: the bundle answers ahead of the entry, so
 *    where the bundle has a translation for this language the box shows that
 *    translation again after save.
 *
 * Neither order is changed here (ruling record 6631250894). The panel SAYS so
 * instead, under the box ({@link servedLabelNote}, objectstack#36481), from
 * the same two readings and nothing else:
 *
 *  - `kept`: the published label has its own entry for this language and the
 *    server serves another text, so a translation answers ahead of any entry
 *    written here. Certain, and shown before an edit too: it is why the box
 *    reads that translation over the saved entry.
 *  - `ifKept`: the published label has no entry for this language, the server
 *    serves a translation of it, and the box holds an edit. Whether that
 *    translation answers ahead of the edit depends on where it is kept (the
 *    package's own bundle: no; the deployment's translations, or the paired
 *    `.custom` package's: yes), which these two readings cannot tell apart, so
 *    the note says it conditionally.
 *
 * ⛔ No second reading: the console cannot see which translation row answers
 * (the server merges every bundle before it translates), so the note names
 * where that translation is changed.
 *
 * A {@link ServedLabelPair.routed} pair is one whose Save writes the edit as
 * the language's translation in the app's customization package
 * (`itemTextTranslation.ts`, objectstack#43802), which is read ahead of every
 * other: `ifKept` has nothing left to warn of there, and an emptied box holds
 * an empty entry, which that Save reads as "drop the translation".
 *
 * ⛔ The served text is never written back as the source: an untouched box
 * commits nothing, and an edit lands in its own language's entry.
 */

import type { I18nLabel } from '@objectstack/spec/ui';
import { pickLocalized, setLocalized, clearLocalized, useObjectTranslation } from '@object-ui/i18n';
import { sameLabel } from '../../studio-design/servedNavText.js';
import { designerLocaleOf, type SupportedLocale } from '../i18n.js';

/**
 * The language a label box reads and writes in: the session's own tag
 * (`ja-JP`, `zh-CN`), the one the served text beside the panel is in. The
 * designer locale only names the chrome's catalogue (`en-US` for a ja-JP
 * session), so it is the answer only where the session's tag does not map
 * onto it — a host with no i18n instance, which hands a locale in directly.
 */
export function useLabelLanguage(locale: SupportedLocale | string | undefined): string {
  const { language } = useObjectTranslation();
  const designer = locale ?? 'en-US';
  return language && designerLocaleOf(language) === designer ? language : designer;
}

/** One label as the published layer authors it, and as the server serves it now. */
export interface ServedLabelPair {
  authored: I18nLabel | undefined;
  served: I18nLabel | undefined;
  /** The Save writes an edit of a plain-string label as this language's translation. */
  routed?: boolean;
}

/** `pair`, its edits written as translations by the Save. */
export function routedPair<P extends ServedLabelPair | undefined>(pair: P): P {
  return pair && { ...pair, routed: true };
}

function asLabel(value: unknown): I18nLabel | undefined {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as I18nLabel;
  return undefined;
}

/**
 * The served text the box should show for `current`, or `undefined` when the
 * buffer's own text is what it shows: no pair, an edited buffer, or a served
 * text that is the source itself.
 */
function servedTranslation(
  current: unknown,
  pair: ServedLabelPair | null | undefined,
  language: string,
): string | undefined {
  if (!pair || pair.served === undefined) return undefined;
  if (!sameLabel(asLabel(current), pair.authored)) return undefined;
  const served = pickLocalized(pair.served, language);
  if (!served) return undefined;
  return served === pickLocalized(current, language) ? undefined : served;
}

/** The text a label's authoring box shows in `language`. */
export function shownLabel(
  current: unknown,
  pair: ServedLabelPair | null | undefined,
  language: string,
): string {
  return servedTranslation(current, pair, language) ?? pickLocalized(current, language);
}

/**
 * The label an edit typed into that box stores. `next === ''` is the clear:
 * it removes this language's entry where one exists, and otherwise leaves the
 * label as it is (a translation borrowed from the bundle has no entry to
 * clear), unless the pair is routed: the emptied entry then says that the
 * translation is dropped. `emptyAs` is how the caller's key spells "nothing
 * left" — `''` for a required label, `undefined` for an optional one.
 */
export function writtenLabel(
  current: unknown,
  pair: ServedLabelPair | null | undefined,
  language: string,
  next: string,
  emptyAs: '' | undefined,
): I18nLabel | undefined {
  const translated = servedTranslation(current, pair, language) !== undefined;
  if (next === '') {
    if (pair?.routed && typeof pair.authored === 'string') {
      if (translated) return setLocalized({ default: current }, language, '') as I18nLabel;
      if (current && typeof current === 'object') return setLocalized(current, language, '') as I18nLabel;
    }
    if (translated) return asLabel(current);
    return (clearLocalized(current, language) as I18nLabel | undefined) ?? emptyAs;
  }
  if (translated && typeof current === 'string') {
    return setLocalized({ default: current }, language, next) as I18nLabel;
  }
  return setLocalized(current, language, next) as I18nLabel;
}

/**
 * Why the box's text is not what readers in this language are served — the
 * note under the name or title box (objectstack#36481). See the header for the
 * two kinds.
 */
export interface ServedLabelNote {
  kind: 'kept' | 'ifKept';
  /** The translation readers in this language are served now. */
  served: string;
}

/** Whether `label` is a map carrying its own entry for `language` (the entry an edit replaces). */
function hasOwnEntry(label: I18nLabel | undefined, language: string): boolean {
  return !!label && typeof label === 'object' && clearLocalized(label, language) !== label;
}

/**
 * The note the box owes in `language`, or `null` when what it holds is what
 * readers there are served (or no served text is paired). Judged on the pair
 * alone: the served text in this language against the published label's.
 */
export function servedLabelNote(
  current: unknown,
  pair: ServedLabelPair | null | undefined,
  language: string,
): ServedLabelNote | null {
  if (!pair || pair.served === undefined) return null;
  const served = pickLocalized(pair.served, language);
  if (!served || served === pickLocalized(pair.authored, language)) return null;
  if (pickLocalized(current, language) === served) return null;
  if (hasOwnEntry(pair.authored, language)) return { kind: 'kept', served };
  // A translation of a source with no entry here: worth saying only once the
  // box holds an edit, the moment a Save could be lost behind it.
  if (sameLabel(asLabel(current), pair.authored)) return null;
  if (pair.routed && typeof pair.authored !== 'object') return null;
  return { kind: 'ifKept', served };
}
