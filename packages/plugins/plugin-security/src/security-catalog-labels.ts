// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set's and a position's label as Setup shows it to one reader.
 *
 * Setup's lists show the label `GET /meta/permission` and `GET /meta/position`
 * serve: the definition's own `label`, overlaid in the reader's language by the
 * spec's translators (`translatePermissionSet`, `translatePosition`), and the
 * machine name where a definition carries none. This is that reading for the
 * plugin's own answers, over the table and the options the metadata route uses
 * for the package that owns the item; no translation key is spelled here.
 *
 * With no locale, no `i18n` service, or one that throws, the authored label
 * stands: a misbehaving service costs the label's language, never the answer.
 */

import type { II18nService } from '@objectstack/spec/contracts';
import { translatePermissionSet, translatePosition } from '@objectstack/spec/system';
import { readerTranslation, type ReaderTranslation } from '@objectstack/types';

/** A non-blank text, or `undefined`. */
export const labelText = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/** What the labels `requested`'s reader sees are translated with (`readerTranslation`, `@objectstack/types`). */
export function labelTranslation(i18n: Partial<II18nService> | undefined, requested: string | undefined): ReaderTranslation | undefined {
  if (!requested) return undefined;
  try {
    return readerTranslation(i18n, requested);
  } catch {
    return undefined;
  }
}

/** A permission set's or a position's label, translated over the authored one; its machine name where it carries none. */
export function catalogLabelOf(
  translation: ReaderTranslation | undefined,
  type: 'permission' | 'position',
  item: { name: string; label?: unknown; packageId?: string | null },
): string {
  const authored = labelText(item.label);
  if (translation !== undefined) {
    try {
      const translate = type === 'permission' ? translatePermissionSet : translatePosition;
      const doc = { name: item.name, ...(authored !== undefined ? { label: authored } : {}) };
      const { bundle, options } = translation.forItem(item.packageId);
      const translated = labelText(translate(doc, bundle, options).label);
      if (translated !== undefined) return translated;
    } catch {
      // The authored label stands (module doc).
    }
  }
  return authored ?? item.name;
}
