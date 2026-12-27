// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { II18nService } from '@objectstack/spec/contracts';
import { artifactPackageId } from '../artifact-packages.js';
import { declaredPackageEntries } from '../stack-collections.js';

/** The language a body's own `i18n` block says its text is written in, or `undefined` when it has no block. */
function declaredSource(body: unknown): string | undefined {
  const holder = body as { i18n?: unknown; manifest?: { i18n?: unknown } | null } | null | undefined;
  const i18n = (holder?.i18n ?? holder?.manifest?.i18n) as { sourceLocale?: unknown; defaultLocale?: unknown } | null | undefined;
  const locale = i18n?.sourceLocale || i18n?.defaultLocale;
  return typeof locale === 'string' && locale.length > 0 ? locale : undefined;
}

/**
 * [#43800] Tell the i18n service which language each package of `artifact` is
 * written in, or that it did not say (`II18nService.setPackageSourceLocale`).
 *
 * `packageId` is the id the caller loads the artifact's translations under. An
 * artifact that carries `packages[]` holds one `i18n` block for the whole
 * stack (`composeStacks` keeps a single one), so the block counts for every
 * package in it that has none of its own.
 *
 * Called on every load, with translations or without: a new version that
 * dropped its `i18n` block clears what the old one declared. A service without
 * the setter is left alone.
 */
export function recordPackageSourceLocales(
  i18n: Pick<II18nService, 'setPackageSourceLocale'>,
  artifact: unknown,
  packageId: string,
): void {
  if (typeof i18n.setPackageSourceLocale !== 'function') return;
  const stack = declaredSource(artifact);
  i18n.setPackageSourceLocale(packageId, stack);
  const entries = declaredPackageEntries((artifact as { packages?: unknown } | null | undefined)?.packages);
  for (const entry of entries) {
    const body = (entry as { manifest?: unknown } | null | undefined)?.manifest;
    const id = artifactPackageId(body);
    if (id !== undefined) i18n.setPackageSourceLocale(id, declaredSource(body) ?? stack);
  }
}
