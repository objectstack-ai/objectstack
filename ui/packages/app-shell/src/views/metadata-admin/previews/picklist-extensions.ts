// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The read side of the picklist page (objectui#10202), kept out of
 * `PicklistPreview.tsx` so that module exports components only.
 *
 * `GET /meta/picklist/NAME` serves the owning list only; the options other
 * packages add (`picklistExtensions`, `PicklistExtensionSchema`: `extend` +
 * `options`) are served on the package read instead, each in the manifest of
 * the package that declares it. {@link extensionsOf} reads them from there.
 * A customer's own values are stored items instead (`picklist_extension`, in
 * the owner's paired `.custom` package, ruling 7406020670): the package read
 * does not carry them, so the page reads the pair's item by the list's name,
 * from the pair {@link listedPairOf} finds.
 */

import { customizationPackageId } from '@objectstack/spec/browser-safe';

/** One option as this page shows it: what the field offers, by label and value. */
export interface ShownOption {
  value: string;
  label: string;
}

/** One `picklistExtensions` entry that names this list, with its declaring package. */
export interface PicklistExtensionRow {
  packageId: string;
  packageName?: string;
  options: ShownOption[];
}

/** The option shape a list or an extension declares, read defensively (the draft is untrusted). */
export function shownOptions(raw: unknown): ShownOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((o) => {
    if (!o || typeof o !== 'object') return [];
    const option = o as { value?: unknown; label?: unknown };
    if (option.value === undefined || option.value === null) return [];
    const value = String(option.value);
    return [{ value, label: typeof option.label === 'string' && option.label ? option.label : value }];
  });
}

/**
 * The `picklistExtensions` entries naming `picklist`, across every installed
 * package's manifest as `GET /meta/package` serves it.
 *
 * Exported for its pin: the row shape the package read serves is the input this
 * page depends on, so the pin feeds it the measured shape.
 */
export function extensionsOf(picklist: string, packages: readonly unknown[]): PicklistExtensionRow[] {
  const rows: PicklistExtensionRow[] = [];
  for (const raw of packages) {
    const row =
      raw && typeof raw === 'object' && 'item' in raw
        ? (raw as { item?: unknown }).item
        : raw;
    if (!row || typeof row !== 'object') continue;
    const manifest = ((row as { manifest?: unknown }).manifest ?? row) as Record<string, unknown>;
    const packageId = typeof manifest.id === 'string' ? manifest.id : undefined;
    if (!packageId || !Array.isArray(manifest.picklistExtensions)) continue;
    for (const ext of manifest.picklistExtensions) {
      if (!ext || typeof ext !== 'object') continue;
      const entry = ext as { extend?: unknown; options?: unknown };
      if (entry.extend !== picklist) continue;
      rows.push({
        packageId,
        packageName: typeof manifest.name === 'string' && manifest.name ? manifest.name : undefined,
        options: shownOptions(entry.options),
      });
    }
  }
  return rows;
}


/**
 * The paired customization package of the list's owner `owner`, when the
 * package read `packages` (`GET /meta/package`) lists it, else `null`. Asked
 * of the spec's pairing rule and then looked up: a base with no pair has
 * nothing stored to show, and this read never creates one. ⛔ A write takes
 * the pair's id from the ensure door's answer, never from here.
 */
export function listedPairOf(owner: string, packages: readonly unknown[]): string | null {
  const pair = customizationPackageId(owner);
  if (!pair.ok) return null;
  for (const raw of packages) {
    const row = raw && typeof raw === 'object' && 'item' in raw ? (raw as { item?: unknown }).item : raw;
    if (!row || typeof row !== 'object') continue;
    const manifest = ((row as { manifest?: unknown }).manifest ?? row) as Record<string, unknown>;
    if (manifest.id === pair.value) return pair.value;
  }
  return null;
}
