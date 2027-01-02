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
 * [#43950] The same holds for the manifest keys that are no collection of
 * items: {@link packageExportKeyRouteOf} decides each one, and
 * {@link readDeclaredManifestKeys} carries it or names it.
 *
 * A module of its own because `domains/packages.ts` is past its size line; outside
 * `domains/` because it answers no request.
 */

import {
    customizationBasePackageId,
    DEFAULT_METADATA_TYPE_REGISTRY,
    isKnownPlatformCapability,
    unmanagedInstallValueCarries,
} from '@objectstack/spec/kernel';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '@objectstack/spec/ui';
import { PLURAL_TO_SINGULAR, SINGULAR_TO_PLURAL } from '@objectstack/spec/shared';
import { PackageExportManifestSchema, type PackageExportManifest } from '@objectstack/spec/api';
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
 * A paired customization package (`<base>.custom`) carries its translations
 * the same way (#43949): its install writes each language back as one
 * `translation` item of the target's pair, named by the pair's namespace and
 * the language, so one bundle per item, in the order the server merges them,
 * loses no text that is served here. Its seeds are carried: that install
 * accepts `data`, does not load it, and says so in its answer.
 */
export async function readContentBesideCollections(args: {
    packageId: string;
    manifest: unknown;
    caller: unknown;
    clean: (item: any) => any;
    readOwnItems: (type: string) => Promise<any[] | undefined>;
}): Promise<PackageExportContentBesideCollections> {
    const { manifest, caller, clean, readOwnItems } = args;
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

    const translated = exportedTranslations((await readOwnItems('translation')) ?? [], manifest, clean);
    const translations = translated.bundles;
    leave('translation', 'no_language', translated.languageless);

    for (const { type, decided } of LEFT_OUT_EXPORT_TYPES) {
        leave(type, decided.reason, (await readOwnItems(type)) ?? []);
    }
    return { data, translations, leftOut };
}

/**
 * What the export does with one manifest key that is no collection of items:
 *
 *  - `composed` — written by the export itself, from the package's record or
 *    its items; never copied here;
 *  - `declared` — an install reads it, and it is copied as the package's
 *    manifest declares it;
 *  - `left_out` — never written, and named in `leftOut` with the reason.
 */
export type PackageExportKeyRoute =
    | { readonly route: 'composed' }
    | { readonly route: 'declared' }
    | { readonly route: 'left_out'; readonly reason: LeftOutReason };

const COMPOSED: PackageExportKeyRoute = { route: 'composed' };
const DECLARED: PackageExportKeyRoute = { route: 'declared' };
const CODE: PackageExportKeyRoute = { route: 'left_out', reason: 'code' };
const DEPLOYMENT: PackageExportKeyRoute = { route: 'left_out', reason: 'deployment_settings' };

/**
 * [#43950] The decision for every live manifest and stack key that is no
 * collection of items, held total against both schemas by a test: a key added
 * to either is red until it has a row here.
 *
 * ⛔ A row is `declared` only for a key an install reads AND whose declaration
 * has no place for a secret, a credential, a path of this machine or a value
 * this server computed; each such row says which install reads it.
 */
const MANIFEST_KEY_ROUTES: Readonly<Record<string, PackageExportKeyRoute>> = {
    id: COMPOSED,
    name: COMPOSED,
    version: COMPOSED,
    label: COMPOSED,
    namespace: COMPOSED,
    dependencies: COMPOSED,
    data: COMPOSED,
    translations: COMPOSED,
    objectExtensions: COMPOSED,
    picklistExtensions: COMPOSED,
    withheldMaps: COMPOSED,
    leftOut: COMPOSED,
    // The record of a package built with `defineStack` keeps the manifest it
    // was flattened from; the same keys are read flat, beside it.
    manifest: COMPOSED,

    // One word of a closed list. Every install's record holds it: `app` is what
    // makes a package the App its modules, and their customizations, belong to.
    type: DECLARED,
    // One word of a closed list. A `cloud` package stays one of the platform's.
    scope: DECLARED,
    // The author's sentence about the package; an unmanaged copy keeps it too.
    description: DECLARED,
    // The NAME of a datasource, as each object's own `datasource` is; its
    // connection is the `datasource` item, which is left out. The engine routes
    // the package's objects by it where a store of that name exists.
    defaultDatasource: DECLARED,
    // Two version ranges, and the older spelling of one: the protocol check
    // every install runs before it loads the package.
    engines: DECLARED,
    engine: DECLARED,
    // Words of a closed list: the modes both installs are judged by.
    installModes: DECLARED,
    // Language codes. A managed install picks the starting data by the default
    // language, and serves the labels by the language they are written in.
    i18n: DECLARED,
    // The ids of metadata kinds, each with a sentence; a managed install registers them.
    contributes: DECLARED,
    // Menu entries, as an app's own `navigation` is; a managed install merges
    // them into the apps they name.
    navigationContributions: DECLARED,

    // Code, or a description of a file that holds code. `main` and
    // `runtimeModule` are paths, and `integrity` is computed from the files.
    functions: CODE,
    onEnable: CODE,
    plugins: CODE,
    runtimeModule: CODE,
    main: CODE,
    runtime: CODE,
    packaging: CODE,
    integrity: CODE,
    devPlugins: CODE,
    // Hooks and jobs are carried, and these are not yet: the install door of this
    // release refuses a package that has them, so the file could not be installed.
    upgradeScripts: CODE,

    // Read by the start of the server that declares them, by no install. The
    // mail, SMS and push blocks describe accounts, and `devLogins` holds
    // passwords: ⛔ none of them is ever written.
    requires: DEPLOYMENT,
    datasourceMapping: DEPLOYMENT,
    api: DEPLOYMENT,
    server: DEPLOYMENT,
    appName: DEPLOYMENT,
    email: DEPLOYMENT,
    sms: DEPLOYMENT,
    push: DEPLOYMENT,
    tiers: DEPLOYMENT,
    devHint: DEPLOYMENT,
    devLogins: DEPLOYMENT,
    demoStaff: DEPLOYMENT,

    // [ADR-0171 D1] The package's own declaration, and no setting of a server.
    // This file is what an install reads, and nothing installs a syncable
    // package: a managed install that kept the key would register as code a
    // package that says it is not. It is declared again on the target.
    syncable: { route: 'left_out', reason: 'not_supported' },
};

/** Whether `key` holds items, each decided by its type ({@link packageExportRouteOf}). */
const isItemCollection = (key: string): boolean =>
    own(PLURAL_TO_SINGULAR, key) !== undefined || key === ASSEMBLED_VIEW_ITEMS_KEY;

/**
 * [#43950] What the export does with manifest key `key`, or `undefined` for a
 * collection of items. Total: a key no row knows is left out by name.
 */
export function packageExportKeyRouteOf(key: string): PackageExportKeyRoute | undefined {
    if (isItemCollection(key)) return undefined;
    return own(MANIFEST_KEY_ROUTES, key) ?? { route: 'left_out', reason: 'not_supported' };
}

/**
 * The names a `leftOut` entry for a manifest key gives, or none: the names of
 * the package's functions, and the platform's own words for the capabilities it
 * needs. ⛔ Never the content of any other key.
 */
function namesUnderKey(key: string, value: unknown): string[] {
    const names = key === 'functions'
        ? (Array.isArray(value) ? value.map(nameOf) : isPlainRecord(value) ? Object.keys(value) : [])
        : key === 'requires' && Array.isArray(value)
            ? value.filter((token): token is string => typeof token === 'string' && isKnownPlatformCapability(token))
            : [];
    return names.filter((name) => name !== '').sort((a, b) => a.localeCompare(b));
}

/** The export schema's own judge of a carried key's value. */
const declarationOf = (key: string): { safeParse(value: unknown): { success: boolean } } =>
    (PackageExportManifestSchema.shape as Record<string, { safeParse(value: unknown): { success: boolean } }>)[key];

/** What {@link readDeclaredManifestKeys} adds to a manifest. */
export interface PackageExportDeclaredKeys {
    readonly carried: Record<string, unknown>;
    readonly leftOut: PackageExportLeftOut[];
}

/**
 * [#43950] The manifest keys the export copies from the package's record, and
 * the ones it names instead.
 *
 * The record is the package as it was installed, or as it was created here and
 * edited since, so what it declares is what the package holds now. That
 * includes `navigationContributions`: the server's own list of a package's
 * contributions is filled from this key alone (`ObjectQL.registerApp`).
 *
 * A copied value must pass the key's own declaration, which is closed, so
 * nothing the declaration does not know travels inside it; a value that does
 * not pass is named and not written. The menu entries are the exception: they
 * are content, already served to the readers of the app, and an entry written
 * for an older version still shows, so each is written as declared.
 *
 * A paired customization package's install refuses a body with menu entries or
 * kinds, so there they are named. ⛔ An entry of `leftOut` never holds a value
 * of the key it names.
 */
export function readDeclaredManifestKeys(
    packageId: string,
    manifest: unknown,
    clean: (item: any) => any,
): PackageExportDeclaredKeys {
    const carried: Record<string, unknown> = {};
    const leftOut: PackageExportLeftOut[] = [];
    const isPair = customizationBasePackageId(packageId) !== null;
    const leave = (key: string, value: unknown, reason: LeftOutReason) => {
        const names = namesUnderKey(key, value);
        const count = Array.isArray(value) ? value.length : key === 'functions' && isPlainRecord(value) ? Object.keys(value).length : 1;
        leftOut.push({ type: key, count, ...(names.length > 0 ? { names } : {}), reason });
    };
    for (const [key, value] of Object.entries(isPlainRecord(manifest) ? manifest : {})) {
        if (key.startsWith('_') || !unmanagedInstallValueCarries(value)) continue;
        const decided = packageExportKeyRouteOf(key);
        if (decided === undefined) {
            // `permissions` is one key with two readings. A list is the
            // package's permission sets, which are items; an object is what a
            // plugin's code asks to be allowed.
            if (key === 'permissions' && isPlainRecord(value)) leave(key, value, 'code');
            continue;
        }
        if (decided.route === 'composed') continue;
        if (decided.route === 'left_out') {
            // `syncable: false` says what its absence says, so nothing is left out.
            if (key === 'syncable' && value === false) continue;
            leave(key, value, decided.reason);
        } else if (isPair && (key === 'navigationContributions' || key === 'contributes')) {
            leave(key, value, 'customization_package');
        } else if (key === 'navigationContributions' && Array.isArray(value)) {
            carried[key] = value.map(clean);
        } else if (declarationOf(key).safeParse(value).success) {
            carried[key] = value;
        } else {
            leave(key, value, 'not_supported');
        }
    }
    return { carried, leftOut };
}
