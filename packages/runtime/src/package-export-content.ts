// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43792] What a package export does with each metadata type a package may
 * hold, and the content `assemblePackageManifest` (`domains/packages.ts`) cannot read
 * as a plain collection: seeds, translations, and the list of what is left out.
 *
 * The export used to walk `PLURAL_TO_SINGULAR` alone, which has no spelling
 * for a seed or a translation, and to drop two of its keys: an app moved to
 * another environment lost its translations, starting data and email texts, and
 * nothing in the answer said so. So the decision is stated per TYPE here
 * ({@link packageExportRouteOf}), over the registry's own list
 * ({@link PACKAGE_EXPORT_TYPES}), and it has no silent arm: a type is carried
 * under a manifest key, carried inside another type's items, or left out with a
 * reason, and a type none of those rows knows is left out as `not_supported`.
 *
 * A module of its own because `domains/packages.ts` is past its size line; outside
 * `domains/` because it answers no request.
 */

import {
    customizationBasePackageId,
    DEFAULT_METADATA_TYPE_REGISTRY,
} from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR, SINGULAR_TO_PLURAL } from '@objectstack/spec/shared';
import type { PackageExportManifest } from '@objectstack/spec/api';
import { storedMetadataTypesWithheldFrom } from '@objectstack/metadata-core';

/** One entry of {@link PackageExportManifest}'s `leftOut`. */
export type PackageExportLeftOut = NonNullable<PackageExportManifest['leftOut']>[number];
type LeftOutReason = PackageExportLeftOut['reason'];

/**
 * The manifest keys of the types `PLURAL_TO_SINGULAR` has no pair for, each the
 * key a built package carries and the install door reads: the two extension
 * collections merge into their target (`domains/packages.ts` states why), a `seed`
 * travels as one dataset of `data`, and a `translation` as one bundle of
 * `translations`.
 */
const KEYS_BESIDE_THE_SPELLING_MAP: Readonly<Record<string, string>> = {
    object_extension: 'objectExtensions',
    picklist_extension: 'picklistExtensions',
    seed: 'data',
    translation: 'translations',
};

/** The types no export carries, each with the reason its `leftOut` entry gives. */
const LEFT_OUT_TYPES: Readonly<Record<string, LeftOutReason>> = {
    // Host, database and user of THIS environment.
    datasource: 'connection_details',
    // A cached copy of a connected database's tables: stale on arrival.
    external_catalog: 'database_snapshot',
};

/** The types that are never an item of their own: each travels inside the items of the type named. */
const CARRIED_INSIDE: Readonly<Record<string, string>> = {
    field: 'object',
};

/** What the export does with one metadata type. */
export type PackageExportRoute =
    | { readonly route: 'key'; readonly key: string }
    | { readonly route: 'inside'; readonly type: string }
    | { readonly route: 'left_out'; readonly reason: LeftOutReason };

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
    (Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined);

/** What the export does with metadata type `type` (singular). Total: a type no row knows is left out by name. */
export function packageExportRouteOf(type: string): PackageExportRoute {
    const reason = own(LEFT_OUT_TYPES, type);
    if (reason !== undefined) return { route: 'left_out', reason };
    const inside = own(CARRIED_INSIDE, type);
    if (inside !== undefined) return { route: 'inside', type: inside };
    const key = own(KEYS_BESIDE_THE_SPELLING_MAP, type) ?? own(SINGULAR_TO_PLURAL, type);
    return key === undefined ? { route: 'left_out', reason: 'not_supported' } : { route: 'key', key };
}

/**
 * Every metadata type a package may hold: the registry's list and the types
 * only the manifest spells (`webhook`, `connector`, `analytics_cube`). ⛔ Never
 * a hand list: a type added to either is routed by {@link packageExportRouteOf}
 * from the day it is added.
 */
export const PACKAGE_EXPORT_TYPES: readonly string[] = [...new Set([
    ...Object.values(PLURAL_TO_SINGULAR),
    ...DEFAULT_METADATA_TYPE_REGISTRY.map((entry) => entry.type),
])];

/** The types the export names as left out whatever the package. */
const LEFT_OUT_EXPORT_TYPES = PACKAGE_EXPORT_TYPES
    .map((type) => ({ type, decided: packageExportRouteOf(type) }))
    .filter((entry): entry is { type: string; decided: Extract<PackageExportRoute, { route: 'left_out' }> } =>
        entry.decided.route === 'left_out');

/** The manifest collections the export reads as plain items, in the spelling map's order. */
export const PACKAGE_EXPORT_PLAIN_KEYS: readonly string[] = Object.keys(PLURAL_TO_SINGULAR)
    .filter((key) => packageExportRouteOf(PLURAL_TO_SINGULAR[key]).route === 'key');

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const nameOf = (item: unknown): string => {
    const name = (item as { name?: unknown } | null | undefined)?.name;
    return typeof name === 'string' ? name : '';
};

/** The objects of a list the package's manifest declares under `key` (none for any other shape). */
function declaredList(manifest: unknown, key: string): Record<string, unknown>[] {
    const value = isPlainRecord(manifest) ? manifest[key] : undefined;
    return Array.isArray(value) ? value.filter(isPlainRecord) : [];
}

/**
 * The manifest's `picklistExtensions` entries whose list no `picklist_extension`
 * item of the package names: the twin of `packages.ts`' `registeredExtensionsOf`.
 * A package installed with the collection merges it into the lists it extends
 * and holds no item of it, so the package's own record is where it is read.
 */
export function declaredPicklistExtensionsOf(items: readonly unknown[], manifest: unknown): Record<string, unknown>[] {
    const named = new Set(items.map((item) => (item as { extend?: unknown } | null)?.extend));
    return declaredList(manifest, 'picklistExtensions').filter((entry) => !named.has(entry.extend));
}

/**
 * The seeds of a package as `data`, the datasets the install door loads: the
 * ones its manifest declares, in order, then its `seed` items by name.
 *
 * The declared ones are read from the package's record, never from the
 * registry's `data` items: those are filed per object, so two datasets of one
 * object (a set per language, say) leave one item. A `seed` item declares no
 * `name` (`SeedSchema` is closed); the read adds the stored row's, so it is
 * taken off again. The records are data and are carried as authored.
 */
export function exportedSeedData(
    items: readonly unknown[],
    manifest: unknown,
    clean: (item: any) => any,
): Record<string, unknown>[] {
    const authored = [...items].filter(isPlainRecord)
        .sort((a, b) => nameOf(a).localeCompare(nameOf(b)))
        .map((item) => {
            const { name: _rowName, ...dataset } = clean(item) as Record<string, unknown>;
            return dataset;
        });
    return [...declaredList(manifest, 'data').map(clean), ...authored];
}

/** The keys of a `translation` item that describe the item; every other key is a group of texts. */
const TRANSLATION_ITEM_KEYS: ReadonlySet<string> = new Set(['name', 'label', 'locale', 'overrides']);

/**
 * The translations of a package as `translations`, the bundles a built package
 * carries: the ones its manifest declares, in order, then one bundle per
 * `translation` item, by name — the order the server merges its authored items
 * in, over the shipped ones, so a text two of them give resolves as it does
 * here. The inverse of the unmanaged install's `translationItems`.
 *
 * An item that names no language is answered in `languageless`: a bundle is
 * keyed by its language, so it has no place there.
 */
export function exportedTranslations(
    items: readonly unknown[],
    manifest: unknown,
    clean: (item: any) => any,
): { bundles: Record<string, unknown>[]; languageless: unknown[] } {
    const bundles = declaredList(manifest, 'translations');
    const languageless: unknown[] = [];
    for (const item of [...items].filter(isPlainRecord).sort((a, b) => nameOf(a).localeCompare(nameOf(b)))) {
        if (typeof item.locale !== 'string' || item.locale === '') {
            languageless.push(item);
            continue;
        }
        const groups = Object.fromEntries(
            Object.entries(clean(item) as Record<string, unknown>).filter(([key]) => !TRANSLATION_ITEM_KEYS.has(key)),
        );
        bundles.push({ [item.locale]: groups });
    }
    return { bundles, languageless };
}

/** What {@link readContentBesideCollections} adds to a manifest. */
export interface PackageExportContentBesideCollections {
    readonly data: Record<string, unknown>[];
    readonly translations: Record<string, unknown>[];
    readonly leftOut: PackageExportLeftOut[];
}

/**
 * A package's seeds and translations in the shapes the install door reads, and
 * the list of what the export leaves out.
 *
 * `readOwnItems` is `packages.ts`' one per-type read: it answers `undefined`
 * for a type this runtime does not serve and throws the export's refusal for a
 * failed read of one it does, so a type is never reported as holding nothing
 * because it could not be read.
 *
 * ⛔ An entry carries a type, a count, a reason and names, and no other byte of
 * an item. The names are given only to a caller the `/meta` doors serve items
 * of the type to (`STORED_METADATA_TYPE_READ_CAPABILITIES`): this door admits
 * callers those refuse, and must not list for them what they may not list. The
 * capability alone is asked, so a caller without it gets the count and reason.
 *
 * A paired customization package (`<base>.custom`) carries no `translations`:
 * its install writes each item through the save door and refuses a body with
 * that key whole, so carrying them would make the package uninstallable. They
 * are named instead. Its seeds are carried: that install accepts `data`, does
 * not load it, and says so in its answer.
 */
export async function readContentBesideCollections(args: {
    packageId: string;
    manifest: unknown;
    caller: unknown;
    clean: (item: any) => any;
    readOwnItems: (type: string) => Promise<any[] | undefined>;
}): Promise<PackageExportContentBesideCollections> {
    const { packageId, manifest, caller, clean, readOwnItems } = args;
    const withheldTypes = storedMetadataTypesWithheldFrom(caller);
    const leftOut: PackageExportLeftOut[] = [];
    const leave = (type: string, reason: LeftOutReason, items: readonly unknown[]) => {
        if (items.length === 0) return;
        const names = items.map(nameOf).filter((name) => name !== '').sort((a, b) => a.localeCompare(b));
        leftOut.push({
            type,
            count: items.length,
            ...(names.length > 0 && !withheldTypes.includes(type) ? { names } : {}),
            reason,
        });
    };

    const data = exportedSeedData((await readOwnItems('seed')) ?? [], manifest, clean);

    const translationItems = (await readOwnItems('translation')) ?? [];
    const translated = exportedTranslations(translationItems, manifest, clean);
    let translations = translated.bundles;
    if (customizationBasePackageId(packageId) !== null) {
        translations = [];
        leave('translation', 'customization_package', translationItems);
    } else {
        leave('translation', 'no_language', translated.languageless);
    }

    for (const { type, decided } of LEFT_OUT_EXPORT_TYPES) {
        leave(type, decided.reason, (await readOwnItems(type)) ?? []);
    }
    return { data, translations, leftOut };
}
