// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a package export carries and what it leaves out, by metadata type
 * (`GET /packages/:id/export`, `assemblePackageManifest` in `packages.ts`).
 *
 * The rule: every metadata type a package may hold is either exported under a
 * key an install reads ({@link PACKAGE_EXPORT_COLLECTIONS}) or named in the
 * answer's `leftOut` with the reason ({@link PACKAGE_EXPORT_LEFT_OUT_REASONS}).
 * `package-export-every-type-43792.test.ts` holds the two tables total against
 * the platform's own type list, so a type added later turns it red until one
 * of the two names it; until then an export still names its items as left out
 * ({@link leftOutReasonOf}), and never drops them silently.
 *
 * Pure: every reader here is handed what the caller read.
 */

import type { PackageExportManifest } from '@objectstack/spec/api';
import { MetadataTypeSchema } from '@objectstack/spec/kernel';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';

/** One entry of the export's `leftOut`. */
export type PackageExportLeftOut = NonNullable<PackageExportManifest['leftOut']>[number];

/** One collection of the export: the key an install reads, and the type whose items travel under it. */
export interface PackageExportCollection {
    readonly key: string;
    readonly type: string;
}

/**
 * [#28574, ADR-0146 D2 / D10] A package's `object_extension` items travel as
 * its `objectExtensions`, the collection the install door registers as
 * `'extend'` contributors (`ObjectQL.registerApp`). `PLURAL_TO_SINGULAR`
 * carries no such pair (an extension merges into its target rather than
 * registering under a type of its own), so the pair is stated here, where the
 * item is read back out as the collection entry it is.
 */
export const OBJECT_EXTENSIONS_KEY = 'objectExtensions';
/**
 * [#39536] …and its twin: a package's `picklist_extension` items travel as its
 * `picklistExtensions`, the collection a pair install writes back as items and
 * `registerApp` hands to the registry.
 */
export const PICKLIST_EXTENSIONS_KEY = 'picklistExtensions';
/** Seed datasets travel under the key a stack declares them with and the install door loads them from. */
export const SEED_DATA_KEY = 'data';
/** Translations travel as a stack's `translations`: bundles of `{ locale: strings }`, never as items. */
export const TRANSLATIONS_KEY = 'translations';
/** An app menu entry the package adds to another app: package content with no metadata type of its own. */
export const NAVIGATION_CONTRIBUTIONS_KEY = 'navigationContributions';

/**
 * Every metadata type the export leaves out whatever the item, with the reason
 * its `leftOut` entry gives. User text: plain words, and what to do instead.
 */
export const PACKAGE_EXPORT_LEFT_OUT_REASONS: Readonly<Record<string, string>> = {
    datasource:
        'A datasource holds connection details, so it is not exported. Set up a datasource with this name where the package is installed.',
    external_catalog:
        'This is a saved copy of the table list of an external database. Sync the datasource where the package is installed to make it again.',
    field:
        'A field is exported inside its object. This one is stored on its own, and a package file has no place for it. Add it to its object.',
};

/** A seed of a customization package: its install writes items and loads no records. */
export const CUSTOMIZATION_SEED_LEFT_OUT_REASON =
    'Installing a customization package does not load sample data. Add these records where the package is installed.';
/** A translation no reader can place: stored before a language was required. */
export const TRANSLATION_WITHOUT_LANGUAGE_REASON =
    'This translation does not say which language it is for, so it is not used. Set its language and export again.';
/** The package's own code. */
export const PACKAGE_CODE_LEFT_OUT_REASON =
    'The code of a package is not exported. Add it to the server where the package is installed.';

/** The reason for a type in neither table: named, never dropped. */
const UNKNOWN_TYPE_REASON =
    'Items of this type cannot be exported yet. Create them again where the package is installed.';

const hasOwn = (record: object, key: string): boolean => Object.prototype.hasOwnProperty.call(record, key);

/** Every collection an export writes, in the order it writes them. */
export const PACKAGE_EXPORT_COLLECTIONS: readonly PackageExportCollection[] = [
    ...Object.entries(PLURAL_TO_SINGULAR)
        .filter(([, type]) => !hasOwn(PACKAGE_EXPORT_LEFT_OUT_REASONS, type))
        .map(([key, type]) => ({ key, type })),
    { key: OBJECT_EXTENSIONS_KEY, type: 'object_extension' },
    { key: PICKLIST_EXTENSIONS_KEY, type: 'picklist_extension' },
    { key: TRANSLATIONS_KEY, type: 'translation' },
    { key: SEED_DATA_KEY, type: 'seed' },
];

/** The platform's types no collection carries: read by the export only to name what they hold. */
export function packageExportLeftOutTypes(): string[] {
    const exported = new Set(PACKAGE_EXPORT_COLLECTIONS.map(({ type }) => type));
    return [...new Set<string>([...MetadataTypeSchema.options, ...Object.values(PLURAL_TO_SINGULAR)])]
        .filter((type) => !exported.has(type));
}

/** Why items of `type` are left out. */
export function leftOutReasonOf(type: string): string {
    return hasOwn(PACKAGE_EXPORT_LEFT_OUT_REASONS, type) ? PACKAGE_EXPORT_LEFT_OUT_REASONS[type] : UNKNOWN_TYPE_REASON;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

const nameOf = (item: unknown): string | undefined => {
    const name = isRecord(item) ? item.name : undefined;
    return typeof name === 'string' && name !== '' ? name : undefined;
};

/** One `leftOut` entry, its names once each and sorted; `undefined` when there is nothing to name. */
export function leftOutEntry(type: string, names: Iterable<string>, reason: string): PackageExportLeftOut | undefined {
    const listed = [...new Set(names)].sort();
    return listed.length > 0 ? { type, names: listed, reason } : undefined;
}

/** The names a collection's items carry; an item without one is counted under `(unnamed)`, never skipped. */
export function namesOf(items: readonly unknown[]): string[] {
    return items.map((item) => nameOf(item) ?? '(unnamed)');
}

/** The names of a manifest collection written as a list of named entries or as a map keyed by name. */
export function declaredNamesOf(value: unknown): string[] {
    if (Array.isArray(value)) return namesOf(value);
    return isRecord(value) ? Object.keys(value) : [];
}

/** The list a manifest declares under `key`, or none. */
export function declaredListOf(manifest: unknown, key: string): unknown[] {
    const value = isRecord(manifest) ? manifest[key] : undefined;
    return Array.isArray(value) ? value : [];
}

/** The package's own code, as its registry row still names it: its functions, or the module that holds its code. */
export function packageCodeNamesOf(manifest: unknown): string[] {
    if (!isRecord(manifest)) return [];
    const functions = declaredNamesOf(manifest.functions);
    if (functions.length > 0) return functions;
    return typeof manifest.runtimeModule === 'string' && manifest.runtimeModule !== '' ? [manifest.runtimeModule] : [];
}

/**
 * A `seed` item as the dataset an install loads: its body without the item's
 * name, which the dataset's schema does not declare (`SeedSchema`).
 */
export function seedDatasetOf(item: Record<string, unknown>): Record<string, unknown> {
    const { name: _name, ...dataset } = item;
    return dataset;
}

/**
 * The names an item stored before `locale` was required may carry its language
 * in: the pattern the loader of these items reads
 * (`core/fallbacks/authored-translation-sync.ts`).
 */
const LOCALE_LIKE = /^[a-z]{2,3}([_-]([A-Za-z]{4}|[A-Za-z]{2}|[0-9]{3}))?$/;

/** `extra` over `base`, member by member; a value that is not an object replaces. */
function mergeStrings(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
    const out = { ...base };
    for (const [key, value] of Object.entries(extra)) {
        if (key === '__proto__') continue;
        const held = hasOwn(out, key) ? out[key] : undefined;
        out[key] = isRecord(value) && isRecord(held) ? mergeStrings(held, value) : value;
    }
    return out;
}

/**
 * The export's `translations`: one bundle holding each language once, or none.
 * First what the package was installed with (`declared`, bundles already),
 * then its stored `translation` items (`items`, cleaned) in name order, the
 * order the server merges them in, so a second export of an installed copy
 * writes the same bundle. An item with no language cannot be written; its name
 * is answered in `withoutLanguage`.
 */
export function translationBundlesOf(
    declared: readonly unknown[],
    items: readonly unknown[],
): { bundles: Array<Record<string, unknown>>; withoutLanguage: string[] } {
    const byLocale = new Map<string, Record<string, unknown>>();
    const add = (locale: string, strings: Record<string, unknown>) => {
        byLocale.set(locale, mergeStrings(byLocale.get(locale) ?? {}, strings));
    };
    for (const bundle of declared) {
        if (!isRecord(bundle)) continue;
        for (const [locale, strings] of Object.entries(bundle)) {
            if (isRecord(strings)) add(locale, strings);
        }
    }
    const withoutLanguage: string[] = [];
    const byName = [...items].filter(isRecord)
        .sort((a, b) => (nameOf(a) ?? '').localeCompare(nameOf(b) ?? ''));
    for (const item of byName) {
        const { name, label: _label, locale: written, overrides: _overrides, ...strings } = item;
        const locale = typeof written === 'string' && written !== '' ? written
            : typeof name === 'string' && LOCALE_LIKE.test(name) ? name : undefined;
        if (locale === undefined) withoutLanguage.push(nameOf(item) ?? '(unnamed)');
        else add(locale, strings);
    }
    const bundles = byLocale.size > 0 ? [Object.fromEntries(byLocale)] : [];
    return { bundles, withoutLanguage };
}
