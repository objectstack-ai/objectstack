// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39472 — the label readers see, beside the source text Studio
 * edits.
 *
 * Studio shows and edits an item's SOURCE text (what the package declares),
 * while the console shows readers the translation for their language where the
 * app's translation bundle carries one. So a zh-CN admin met `Opportunity` in
 * Studio and 商机 in the console. Studio keeps the source (it is what is
 * edited) and draws the translation beside it, as the field inspector's
 * display-name hint does (`LabelTranslationHint`, objectui#11782):
 *
 *  - from the console's own resolver (`useObjectLabel`), never a second
 *    lookup, so the two cannot disagree;
 *  - with an empty fallback: an empty answer means no translation;
 *  - only where the translation differs from the source on screen;
 *  - naming the i18next language the resolver read (`i18n.language`), not the
 *    designer's string-table locale.
 *
 * How translations resolve is not changed here.
 *
 * @module
 */

import * as React from 'react';
import { useObjectLabel, useObjectTranslation } from '@object-ui/i18n';
import { tFormat } from '../metadata-admin/i18n.js';

/** The translation that differs from `source`, or `null` where none does. */
function differing(translated: string, source: string): string | null {
  return translated && translated !== source ? translated : null;
}

/** The object's label as readers see it, where it differs from the source label `source`. */
export function useTranslatedObjectLabel(objectName: string, source: string): string | null {
  const { objectLabel } = useObjectLabel();
  if (!objectName) return null;
  return differing(objectLabel({ name: objectName, label: '' }), source);
}

/** A field group's label as readers see it, where it differs from the source `source`. */
export function useTranslatedGroupLabel(objectName: string, group: string, source: string): string | null {
  const { sectionLabel } = useObjectLabel();
  if (!objectName || !group) return null;
  return differing(sectionLabel(objectName, group, ''), source);
}

/** The sentence that says what readers see: "Shown in LANGUAGE as “LABEL”." */
export function useShownTranslatedText(translated: string | null, locale?: string): string | null {
  const { i18n } = useObjectTranslation();
  if (!translated) return null;
  return tFormat('engine.studio.shownTranslated', locale, { label: translated, language: i18n.language });
}

/** The translation drawn beside a title: muted, after the source text, with the sentence as its tooltip. */
export function TranslatedBeside({
  translated,
  locale,
  testId,
}: {
  translated: string | null;
  locale?: string;
  testId: string;
}): React.ReactElement | null {
  const sentence = useShownTranslatedText(translated, locale);
  if (!translated || !sentence) return null;
  return (
    <span className="ms-2 [unicode-bidi:isolate] font-normal text-muted-foreground" title={sentence} aria-label={sentence} data-testid={testId}>
      {translated}
    </span>
  );
}

/** The translation said under an input, as the display-name hint is. */
export function TranslatedHint({
  translated,
  locale,
  testId,
}: {
  translated: string | null;
  locale?: string;
  testId: string;
}): React.ReactElement | null {
  const sentence = useShownTranslatedText(translated, locale);
  if (!sentence) return null;
  return (
    <p className="-mt-1 text-[11px] leading-4 text-muted-foreground" data-testid={testId}>
      {sentence}
    </p>
  );
}

/** The field inspector's group hint: what readers see for the group `group` (its key) of `objectName`. */
export function GroupTranslationHint({
  objectName,
  group,
  sourceLabel,
  locale,
}: {
  objectName: string;
  group: string;
  sourceLabel: string;
  locale?: string;
}): React.ReactElement | null {
  const translated = useTranslatedGroupLabel(objectName, group, sourceLabel);
  return <TranslatedHint translated={translated} locale={locale} testId="field-group-translation-hint" />;
}
