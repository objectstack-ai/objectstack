// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A permission set's and a position's label as Setup shows it to one reader.
 *
 * Setup's lists show the label `GET /meta/permission` and `GET /meta/position`
 * serve: the definition's own `label`, overlaid in the reader's language by the
 * spec's translators (`translatePermissionSet`, `translatePosition`), and the
 * machine name where a definition carries none. This is that reading for the
 * plugin's own answers, with the metadata route's options for the package that
 * owns the item (`itemTranslateOptions`); no translation key is spelled here.
 *
 * With no locale, no `i18n` service, or one that throws, the authored label
 * stands: a misbehaving service costs the label's language, never the answer.
 */

import type { II18nService } from '@objectstack/spec/contracts';
import {
  itemTranslateOptions,
  resolveBundleLocale,
  translatePermissionSet,
  translatePosition,
  type ResolveOptions,
  type TranslationBundle,
} from '@objectstack/spec/system';

/** What a metadata label is translated with, for one reader. */
export interface LabelTranslation {
  bundle: TranslationBundle;
  /** The reader's locale, matched to one the service holds. */
  locale: string;
  /** The metadata route's options for an item of the package that owns it. */
  optionsFor(ownerPackageId: string | undefined): ResolveOptions;
}

/** A non-blank text, or `undefined`. */
export const labelText = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value : undefined);

/** Every locale the `i18n` service holds, and the metadata route's resolve options for `requested`. */
export function labelTranslation(i18n: Partial<II18nService> | undefined, requested: string | undefined): LabelTranslation | undefined {
  if (!requested || typeof i18n?.getLocales !== 'function' || typeof i18n.getTranslations !== 'function') return undefined;
  try {
    const bundle: Record<string, unknown> = {};
    for (const code of i18n.getLocales()) {
      const data = i18n.getTranslations(code);
      if (data && typeof data === 'object') bundle[code] = data;
    }
    const locale = resolveBundleLocale(bundle, requested) ?? requested;
    return {
      bundle: bundle as TranslationBundle,
      locale,
      optionsFor: (owner) => itemTranslateOptions(i18n, locale, owner),
    };
  } catch {
    return undefined;
  }
}

/** A permission set's or a position's label, translated over the authored one; its machine name where it carries none. */
export function catalogLabelOf(
  translation: LabelTranslation | undefined,
  type: 'permission' | 'position',
  item: { name: string; label?: unknown; packageId?: string | null },
): string {
  const authored = labelText(item.label);
  if (translation !== undefined) {
    try {
      const translate = type === 'permission' ? translatePermissionSet : translatePosition;
      const doc = { name: item.name, ...(authored !== undefined ? { label: authored } : {}) };
      const translated = labelText(translate(doc, translation.bundle, translation.optionsFor(item.packageId ?? undefined)).label);
      if (translated !== undefined) return translated;
    } catch {
      // The authored label stands (module doc).
    }
  }
  return authored ?? item.name;
}
