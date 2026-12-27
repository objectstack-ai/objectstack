// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D2 / D3, #30106] The PURE half of installing a base's paired
 * customization package (`<base>.custom`) through
 * `POST /api/v1/marketplace/install-local`: which items one package body
 * carries, in the order they are written, and every refusal the body alone
 * decides. The orchestration — the pair's ensure door, one save per item, the
 * rollback — is `MarketplaceInstallLocalPlugin#installCustomizationPair`.
 *
 * ## Why a pair is never installed as code
 *
 * ADR-0146 D3: the pair is "an ordinary writable package", and D2: what an
 * administrator authors into it is "exported (`GET /packages/:id/export`),
 * committed, reviewed and deployed to another environment as any package is".
 * On the environment that authored it the pair is a writable package and every
 * item is a stored `sys_metadata` row bound to it; every read that serves a
 * declared override reads those rows (`isServedOverrideRowOf`), and the
 * customization read lists them (`listServedOverrides`). A managed install
 * registers a package's items in the registry as code instead, so a pair
 * installed that way served none of its overrides, listed none of them, and
 * made the pair read-only, which closed the customization door behind it —
 * while the install answered success. So a pair's install lands what the
 * export describes: the target's own writable pair (its ensure door, the one
 * creation path D3 names) holding the items, each written through the save
 * door a Studio edit takes, which judges it as it judges that edit.
 *
 * ## What the body carries
 *
 * The keys `GET /packages/:id/export` writes (`PackageExportManifestSchema`):
 *
 *  - one array per metadata collection, spelled as the manifest spells it
 *    (`PLURAL_TO_SINGULAR`) — each element one item of that type, a `views:`
 *    container saved under the object it binds, as the artifact loader names
 *    it;
 *  - `viewItems` (`ASSEMBLED_VIEW_ITEMS_KEY`), the export's channel for a
 *    standalone view — where a view override travels;
 *  - `objectExtensions`, each one an `object_extension` item named by the
 *    object it extends (ADR-0146 D10; the export reads the pair back the same
 *    way, `packages/runtime/src/domains/packages.ts`);
 *  - `picklistExtensions`, each one a `picklist_extension` item named by the
 *    list it extends (#39536, the same pairing);
 *  - `positionExtensions`, each one a `position_extension` item named by the
 *    position it adjusts (#41796, ADR-0168 D3.2) — `PLURAL_TO_SINGULAR`
 *    carries this pair, so only its name (`extend`) is stated here. A body
 *    carrying any is refused, naming the positions: an app's position is
 *    adjusted only through Setup (ADR-0168 D3.2), and the save door this
 *    install writes through refuses any change of the row;
 *  - `permissionExtensions`, each one a `permission_extension` item named by
 *    the permission set it adjusts (#41797, ADR-0168 D3.3), the same way. A
 *    body carrying any is refused, naming the sets: an app's permission set
 *    is adjusted only through Setup (ADR-0168 D3.3), and the save door this
 *    install writes through refuses any change of the row;
 *  - `translations`, the export's bundles (#43949): each language one
 *    `translation` item of the pair, named and merged by
 *    `packageTranslationItems` (`@objectstack/metadata-protocol`), the
 *    conversion the unmanaged install runs. A bundle carries no item name, so
 *    the item is named by the pair's `namespace` and the language
 *    (`<namespace>_<locale>`, `showcase_custom_zh_cn`): a second install saves
 *    over the same items, so the texts are there once, and the bundles of one
 *    language — one per item the source pair held, in the order the server
 *    merged them there — are merged into one item, so no text either served is
 *    lost. An item the target pair holds under another name is left as it is,
 *    as every other item the body does not carry;
 *  - the package's own keys, classified by `UNMANAGED_INSTALL_KEY_DISPOSITIONS`
 *    (`@objectstack/spec/kernel`), the one table of a package body's
 *    non-collection keys: `identity` / `base` keys describe the package, `door`
 *    keys are this door's (seed `data` is reported as not loaded), and
 *    `deployment` keys are read by a stack's boot and by no install.
 *
 * Every other key that carries content — code, a contribution the item rows
 * cannot hold, an artifact envelope, a key the table does not classify — is
 * refused before anything is written, naming
 * each key: an export of a pair never writes one, and dropping it would be the
 * silent partial install this door exists to refuse.
 *
 * ## What an install replaces (ADR-0168 D2; read, measured on the save door)
 *
 * Not the pair wholesale: an item the pair holds that the body does not carry
 * is left as it is. But each item the body carries is saved whole over the
 * pair's row of the same name — an `object_extension` write REPLACES the
 * pair's stored extension of its target (the authoring gate's own reading),
 * never merges into it. So an object extension in the body drops an access
 * adjustment the pair's row holds (its `sharingModel`) when the body's row
 * does not carry the same value. {@link pairReplacedAdjustments} names each
 * one before anything is written; the door logs them and lists them in its
 * answer. The two other adjustment rows never travel here (refused above).
 *
 * The same whole save drops each field the held extension adds and the body's
 * does not carry, and retypes one it carries with another type. A roll-up that
 * moves to a new field does that by design, so the install goes ahead without
 * asking, and {@link replacedExtensionFields} names each such field, in the
 * log and in the answer. The organization customization package is written the
 * same way and says the same.
 *
 * ## When an adjustment names what the installed app lacks (S43, ruling A)
 *
 * A pair made on a newer version of the app can name content the version
 * installed here does not have: a permission set or position, a cell's object
 * or field, the object an extension extends. It is refused as before, never
 * held dormant: a permission set's or position's adjustment by the planner
 * here, a field patch on an absent field at step 2e, an extension of an absent
 * object by the save door. The refusal also
 * says why ({@link pairVersionGapNoticeOf}): the installed version, the
 * version the row was made on when it records one (`basedOn`), what is
 * missing, and to upgrade the app first. The sentence is the catalog's
 * (`messages.<id>`, every locale), and the refusal's `details.versionGap`
 * carries it with its key and holes.
 */

import {
    DEFAULT_METADATA_TYPE_REGISTRY,
    UNMANAGED_INSTALL_KEY_DISPOSITIONS,
    unmanagedInstallValueCarries,
} from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';
import { ITEM_KEY_DISCRIMINATORS, itemDiscriminator } from '@objectstack/metadata-core';
import { ASSEMBLED_VIEW_ITEMS_KEY, deriveViewContainerObject, isAggregatedViewContainer } from '@objectstack/spec/ui';
import { CUSTOM_ACCESS_KEYS } from '@objectstack/spec/data';
import { appAccessSideOf } from '@objectstack/core';
import { packageTranslationItems } from '@objectstack/metadata-protocol';

/**
 * The collection a pair's object extensions travel in, and the metadata type
 * each entry is stored as. `PLURAL_TO_SINGULAR` carries no such pair — an
 * extension merges into its target rather than registering under a type of
 * its own — so the export states the pair where it reads the items out
 * (`assemblePackageManifest`), and this reading states it where they go back.
 */
export const PAIR_OBJECT_EXTENSIONS_KEY = 'objectExtensions';
export const PAIR_OBJECT_EXTENSION_TYPE = 'object_extension';

/**
 * [#39536] …and the twin pair for a shared list: a pair's `picklist_extension`
 * items travel as its `picklistExtensions`, one entry per target list, each
 * named by the list it extends.
 */
export const PAIR_PICKLIST_EXTENSIONS_KEY = 'picklistExtensions';
export const PAIR_PICKLIST_EXTENSION_TYPE = 'picklist_extension';

/**
 * [#41796] …and a pair's `position_extension` items, one per adjusted
 * position, named by the position they adjust (`extend`).
 */
export const PAIR_POSITION_EXTENSION_TYPE = 'position_extension';

/**
 * [#41797] …and a pair's `permission_extension` items, one per adjusted
 * permission set, named by the set they adjust (`extend`).
 */
export const PAIR_PERMISSION_EXTENSION_TYPE = 'permission_extension';

/** One item a pair install writes, in write order. */
export interface PairInstallItem {
    /** Canonical (singular) metadata type. */
    readonly type: string;
    /** The name it is saved under. */
    readonly name: string;
    /** The body, as the export carries it. */
    readonly item: Record<string, unknown>;
    /** Where it sits in the body, e.g. `viewItems[0]`. */
    readonly path: string;
}

/** What {@link planCustomizationPairInstall} answers. */
export type PairInstallPlan =
    | {
        readonly ok: true;
        readonly items: readonly PairInstallItem[];
        /** The body carries seed `data`, which a pair install does not load (it is data, not an item). */
        readonly carriesSeedData: boolean;
    }
    | {
        readonly ok: false;
        /** One located sentence per problem, every one of them — nothing is written. */
        readonly problems: readonly string[];
    };

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** [#43949] The body key whose bundles are written as `translation` items ({@link packageTranslationItems}). */
const TRANSLATIONS_KEY = 'translations';
const TRANSLATION_TYPE = 'translation';

/** The keys of a pair body that are NOT items and whose content no pair install can write. */
const REFUSED_DISPOSITIONS: ReadonlySet<string> = new Set(['code', 'uncopyable', 'envelope', 'converted']);

function loadOrderOf(type: string): number {
    return DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type)?.loadOrder ?? Number.MAX_SAFE_INTEGER;
}

/** The name an item of `type` is saved under, or `undefined` when it carries none. */
function itemNameOf(type: string, item: Record<string, unknown>): string | undefined {
    if (type === PAIR_OBJECT_EXTENSION_TYPE || type === PAIR_PICKLIST_EXTENSION_TYPE
        || type === PAIR_POSITION_EXTENSION_TYPE || type === PAIR_PERMISSION_EXTENSION_TYPE) {
        return typeof item.extend === 'string' && item.extend !== '' ? item.extend : undefined;
    }
    if (type === 'view' && (isAggregatedViewContainer(item) || item.name === undefined)) {
        const object = deriveViewContainerObject(item);
        return typeof object === 'string' && object !== '' ? object : undefined;
    }
    return typeof item.name === 'string' && item.name !== '' ? item.name : undefined;
}

/**
 * What the planner's sentences name the package being installed as: a body
 * written item by item into a writable package that already exists — a
 * paired customization package (the default) or, [#40333] the organization
 * customization package, whose local install writes its items the same way.
 */
export interface PairInstallSubject {
    /** The package, after "is not part of". */
    readonly noun: string;
    /** The package the items are written into, after "stored items of". */
    readonly holder: string;
}

const PAIR_SUBJECT: PairInstallSubject = { noun: 'a paired customization package', holder: 'the pair' };

/** The metadata type a body key's items are written as, or `undefined` for a key with no item form. */
function pairItemTypeOfKey(key: string): string | undefined {
    return key === ASSEMBLED_VIEW_ITEMS_KEY
        ? 'view'
        : key === PAIR_OBJECT_EXTENSIONS_KEY
            ? PAIR_OBJECT_EXTENSION_TYPE
            : key === PAIR_PICKLIST_EXTENSIONS_KEY
                ? PAIR_PICKLIST_EXTENSION_TYPE
                : (pluralToSingular(key) !== key ? pluralToSingular(key) : undefined);
}

/**
 * One body key carrying access adjustments of an installed app that an
 * install does not take as they are (ADR-0168 D3): what
 * {@link pairCarriedAccessAdjustments} answers.
 */
export interface PairCarriedAccessAdjustment {
    /** The body key that carries them (`permissionExtensions`, `positionExtensions`, `objectExtensions`). */
    readonly key: string;
    /** What they adjust: the app's permission sets, its positions, or its objects' default visibility (`sharingModel`). */
    readonly kind: 'permission_set' | 'position' | 'default_visibility';
    /** Each adjusted set, position or object, in body order; `undefined` where an entry names none. */
    readonly names: ReadonlyArray<string | undefined>;
    /**
     * `always`: every install refuses the key (ADR-0168 D3.3 / D3.2: such an
     * adjustment is made only in Setup). `unless_held`: an install refuses
     * each row unless the target environment's pair already holds the same
     * value (ADR-0168 D3.1, `installArrangementRefusals`).
     */
    readonly refusal: 'always' | 'unless_held';
}

/** The `extend` an adjustment row names, as the planner's sentences name it. */
const adjustedNameOf = (item: unknown): string | undefined =>
    (isPlainRecord(item) && typeof item.extend === 'string' ? item.extend : undefined);

/**
 * The access adjustments a package body carries that an install does not
 * take as they are, one entry per key, in body order. Pure; empty when the
 * body carries none:
 *
 *  - a non-empty `permissionExtensions` or `positionExtensions`, always
 *    refused ({@link planCustomizationPairInstall} reads this answer for its
 *    two refusals, so the door and every reader of this answer agree);
 *  - the `objectExtensions` rows carrying a `sharingModel` (a `null` is
 *    none), each refused unless the target environment's pair already holds
 *    the same value for that object.
 *
 * `os package export` asks it of each package it writes, so a package an
 * install refuses as it is is never presented as installable.
 */
export function pairCarriedAccessAdjustments(body: Record<string, unknown>): PairCarriedAccessAdjustment[] {
    const out: PairCarriedAccessAdjustment[] = [];
    for (const [key, value] of Object.entries(body)) {
        if (!Array.isArray(value) || value.length === 0) continue;
        const type = pairItemTypeOfKey(key);
        if (type === PAIR_PERMISSION_EXTENSION_TYPE || type === PAIR_POSITION_EXTENSION_TYPE) {
            out.push({
                key,
                kind: type === PAIR_PERMISSION_EXTENSION_TYPE ? 'permission_set' : 'position',
                names: value.map(adjustedNameOf),
                refusal: 'always',
            });
        } else if (type === PAIR_OBJECT_EXTENSION_TYPE) {
            const rows = value.filter((row: unknown) => isPlainRecord(row) && row.sharingModel !== undefined && row.sharingModel !== null);
            if (rows.length > 0) out.push({ key, kind: 'default_visibility', names: rows.map(adjustedNameOf), refusal: 'unless_held' });
        }
    }
    return out;
}

/** A name in a refusal sentence: quoted, or `?` where the entry names none. */
const quotedAdjustedName = (name: string | undefined): string => (name === undefined ? '?' : `'${name}'`);

/**
 * The items one flat pair body carries, in write order (the registry's
 * `loadOrder`, so an object and its extensions are written before a view that
 * names their fields), or every problem the body alone shows. Pure.
 */
export function planCustomizationPairInstall(
    body: Record<string, unknown>,
    subject: PairInstallSubject = PAIR_SUBJECT,
): PairInstallPlan {
    const problems: string[] = [];
    const ranked: Array<PairInstallItem & { rank: readonly [number, number, number] }> = [];
    let carriesSeedData = false;
    // The two adjustment keys every install refuses, read off the one answer
    // `os package export` also reads ({@link pairCarriedAccessAdjustments}).
    const refusedAdjustments = new Map(pairCarriedAccessAdjustments(body)
        .filter((adjustment) => adjustment.refusal === 'always')
        .map((adjustment) => [adjustment.key, adjustment] as const));
    Object.entries(body).forEach(([key, value], keyIndex) => {
        // [#43949] The export's bundles, one `translation` item per language,
        // named by the package's namespace (module doc, "What the body carries").
        if (key === TRANSLATIONS_KEY && unmanagedInstallValueCarries(value)) {
            const namespace = body.namespace;
            if (typeof namespace !== 'string' || namespace === '') {
                problems.push(`\`${key}\` is written as one translation item per language, named after the package's `
                    + '`namespace`, and the body declares none');
                return;
            }
            packageTranslationItems(value, namespace, problems).forEach(({ name, locale, body: item }, index) => {
                ranked.push({
                    type: TRANSLATION_TYPE, name, item, path: `${key}.${locale}`,
                    rank: [loadOrderOf(TRANSLATION_TYPE), keyIndex, index],
                });
            });
            return;
        }
        const type = pairItemTypeOfKey(key);
        if (type === undefined) {
            if (!unmanagedInstallValueCarries(value)) return;
            const disposition = Object.prototype.hasOwnProperty.call(UNMANAGED_INSTALL_KEY_DISPOSITIONS, key)
                ? UNMANAGED_INSTALL_KEY_DISPOSITIONS[key]
                : undefined;
            if (key === 'data' && disposition === 'door') carriesSeedData = true;
            if (disposition === undefined || REFUSED_DISPOSITIONS.has(disposition)) {
                problems.push(`\`${key}\` is not part of ${subject.noun}: its items are written as `
                    + `stored items of ${subject.holder}, and this key has no item form`);
            }
            return;
        }
        if (value === undefined || value === null) return;
        if (!Array.isArray(value)) {
            problems.push(`\`${key}\` is not an array of ${type} definitions`);
            return;
        }
        // [ADR-0168 D3.3] An adjustment of an app's permission set is written
        // only through the Setup door, and this install writes each item
        // through the save door, which refuses any change of one: so a body
        // carrying any is refused whole, naming the sets, before anything is
        // written. Moving adjustments between environments is not offered here.
        const adjusted = refusedAdjustments.get(key);
        if (adjusted?.kind === 'permission_set') {
            const sets = adjusted.names.map(quotedAdjustedName);
            problems.push(`\`${key}\` carries adjustments of the app's permission sets (${sets.join(', ')}), and an app's `
                + 'permission set is adjusted only in Setup → Permission sets, which refuses what the set\'s audience may not '
                + 'hold, asks to confirm a widening and records the change: install the package without '
                + `\`${key}\`, then make the same adjustments there`);
            return;
        }
        // [ADR-0168 D3.2] …and so is an adjustment of an app's position, the
        // same way, naming the positions.
        if (adjusted?.kind === 'position') {
            const positions = adjusted.names.map(quotedAdjustedName);
            problems.push(`\`${key}\` carries adjustments of the app's positions (${positions.join(', ')}), and an app's `
                + 'position is adjusted only in Setup → Positions, which shows who gains or loses access before the change is '
                + `saved and records the change: install the package without \`${key}\`, then make the same adjustments there`);
            return;
        }
        value.forEach((item: unknown, index) => {
            const path = `${key}[${index}]`;
            if (!isPlainRecord(item)) {
                problems.push(`\`${path}\` is not a ${type} definition object`);
                return;
            }
            const name = itemNameOf(type, item);
            if (name === undefined) {
                problems.push(`\`${path}\` has no name`);
                return;
            }
            ranked.push({ type, name, item, path, rank: [loadOrderOf(type), keyIndex, index] });
        });
    });
    // One item per identity: `name`, and for a type whose identity is a pair
    // (`ITEM_KEY_DISCRIMINATORS` — an `email_template` is one item per
    // `(name, locale)`) the member the save door keys its row by, read off
    // the body as that door reads it. Two locales of one template are two
    // items; two bodies of one locale would be one row written twice.
    const seen = new Map<string, string>();
    for (const entry of ranked) {
        const member = itemDiscriminator(entry.type, entry.item);
        const slot = `${entry.type} '${entry.name}'`
            + (member !== undefined ? ` (${ITEM_KEY_DISCRIMINATORS[entry.type]!.field} '${member}')` : '');
        const first = seen.get(slot);
        if (first !== undefined) problems.push(`two items claim ${slot} (\`${first}\` and \`${entry.path}\`)`);
        else seen.set(slot, entry.path);
    }
    if (problems.length > 0) return { ok: false, problems };
    ranked.sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.rank[2] - b.rank[2]);
    return { ok: true, items: ranked.map(({ rank: _rank, ...entry }) => entry), carriesSeedData };
}

/** An access adjustment the pair holds that an item of the body replaces with a different value. */
export interface PairReplacedAdjustment {
    readonly type: typeof PAIR_OBJECT_EXTENSION_TYPE;
    /** The object the row extends. */
    readonly name: string;
    /** Each access key whose value changes: the pair's value now, and the body's (`undefined`: the body drops it). */
    readonly changes: ReadonlyArray<{ readonly key: string; readonly held: unknown; readonly incoming: unknown }>;
}

/**
 * The access adjustments an install of `items` would replace (module doc,
 * "What an install replaces"): each `object_extension` item whose target the
 * pair already extends with a different value of an access key. `held`
 * answers the pair's stored extension of a target, `undefined` when it holds
 * none. Pure.
 */
export function pairReplacedAdjustments(
    items: readonly PairInstallItem[],
    held: (target: string) => Record<string, unknown> | undefined,
): PairReplacedAdjustment[] {
    const out: PairReplacedAdjustment[] = [];
    for (const entry of items) {
        if (entry.type !== PAIR_OBJECT_EXTENSION_TYPE) continue;
        const row = held(entry.name);
        if (!isPlainRecord(row)) continue;
        const changes = CUSTOM_ACCESS_KEYS
            .filter((key) => row[key] !== undefined && row[key] !== null && row[key] !== entry.item[key])
            .map((key) => ({ key, held: row[key], incoming: entry.item[key] }));
        if (changes.length > 0) out.push({ type: PAIR_OBJECT_EXTENSION_TYPE, name: entry.name, changes });
    }
    return out;
}

/** One sentence naming every replaced adjustment, for the door's log line and answer note. */
export function pairReplacedAdjustmentsSentence(pairId: string, replaced: readonly PairReplacedAdjustment[]): string {
    const listed = replaced.map((r) => `object '${r.name}' (${r.changes.map((c) => `${c.key} ${String(c.held)} → `
        + `${c.incoming === undefined || c.incoming === null ? 'not set' : String(c.incoming)}`).join(', ')})`);
    return `The install replaces ${replaced.length} access adjustment(s) '${pairId}' holds here with the package's: `
        + `${listed.join('; ')}. The package's row is saved whole over the one held here; review the result in Setup.`;
}

/** One field a held extension adds that the body's extension of the same object removes or retypes. */
export interface ReplacedExtensionField {
    readonly field: string;
    readonly change: 'removed' | 'retyped';
    /** The type the field has here now. */
    readonly held: string;
    /** The type it has after the install; absent for a removed field. */
    readonly incoming?: string;
}

/** The fields an install removes or retypes on one object. */
export interface ReplacedExtensionFields {
    readonly type: typeof PAIR_OBJECT_EXTENSION_TYPE;
    /** The object the row extends. */
    readonly name: string;
    readonly changes: readonly ReplacedExtensionField[];
}

/** What {@link replacedExtensionFields} asks about the target environment, before anything is written. */
export interface HeldExtensionFields {
    /** The package's stored extension of an object, `undefined` when it holds none. */
    held(object: string): unknown;
    /** The type `object.field` is served with now, every layer folded. */
    servedType(object: string, field: string): string | undefined;
    /** The type `object.field` is served with when the package's own extension is left out. */
    typeWithoutPackage(object: string, field: string): string | undefined;
}

/** The engine registry members {@link heldExtensionFieldsOf} reads. */
export interface HeldExtensionFieldsRegistry {
    getObjectExtensionsOf?(packageId: string): unknown;
    getObject?(name: string): unknown;
    getAllObjects?(packageId?: string, options?: { withoutExtensionsOf?: string }): readonly unknown[];
}

/** A field's declared type in an object or extension body. */
function fieldTypeOf(body: unknown, field: string): string | undefined {
    const declared = objectField(body, field);
    return isPlainRecord(declared) && typeof declared.type === 'string' ? declared.type : undefined;
}

/**
 * {@link HeldExtensionFields} of `packageId`, off the engine registry. What
 * the other layers serve is the registry's own fold with the package's
 * extension left out, resolved only when a field is in question.
 */
export function heldExtensionFieldsOf(registry: HeldExtensionFieldsRegistry | undefined, packageId: string): HeldExtensionFields {
    const extensions = registry?.getObjectExtensionsOf?.(packageId);
    let others: readonly unknown[] | undefined;
    return {
        held: (object) => (Array.isArray(extensions)
            ? extensions.find((row: unknown) => isPlainRecord(row) && row.extend === object)
            : undefined),
        servedType: (object, field) => fieldTypeOf(registry?.getObject?.(object), field),
        typeWithoutPackage: (object, field) => {
            others ??= registry?.getAllObjects?.(undefined, { withoutExtensionsOf: packageId }) ?? [];
            return fieldTypeOf(others.find((o) => isPlainRecord(o) && o.name === object), field);
        },
    };
}

/**
 * The fields an install of `items` would remove or retype (module doc, "What
 * an install replaces"). An extension the body does not carry stays as it is,
 * so it loses nothing. A field another layer declares stays served from there:
 * it is no loss with the same type, and a retype with another one. A field
 * another layer already serves over the held one is not this install's to
 * change. Pure.
 */
export function replacedExtensionFields(items: readonly PairInstallItem[], here: HeldExtensionFields): ReplacedExtensionFields[] {
    const out: ReplacedExtensionFields[] = [];
    for (const entry of items) {
        if (entry.type !== PAIR_OBJECT_EXTENSION_TYPE) continue;
        const row = here.held(entry.name);
        if (!isPlainRecord(row) || !isPlainRecord(row.fields)) continue;
        const changes: ReplacedExtensionField[] = [];
        for (const field of Object.keys(row.fields)) {
            const held = fieldTypeOf(row, field);
            if (held === undefined || fieldTypeOf(entry.item, field) === held) continue;
            // A disabled package's field is served by nobody now, and is still named: enabling it no longer brings it back.
            if ((here.servedType(entry.name, field) ?? held) !== held) continue;
            const incoming = fieldTypeOf(entry.item, field) ?? here.typeWithoutPackage(entry.name, field);
            if (incoming === held) continue;
            changes.push(incoming === undefined ? { field, change: 'removed', held } : { field, change: 'retyped', held, incoming });
        }
        if (changes.length > 0) out.push({ type: PAIR_OBJECT_EXTENSION_TYPE, name: entry.name, changes });
    }
    return out;
}

/** The sentences naming every removed and retyped field, for the door's log line and answer note. */
export function replacedExtensionFieldsSentence(packageId: string, replaced: readonly ReplacedExtensionFields[]): string {
    const changes = replaced.flatMap((r) => r.changes);
    const listed = replaced.map((r) => `object '${r.name}' (${r.changes.map((c) => (c.change === 'removed'
        ? `${c.field} removed` : `${c.field} ${c.held} → ${c.incoming}`)).join(', ')})`);
    return `The install removes or retypes ${changes.length} field(s) '${packageId}' added here: ${listed.join('; ')}. `
        + 'The package\'s row is saved whole over the one held here. The values already stored stay in the table'
        + `${changes.some((c) => c.change === 'retyped') ? ', and a value of a retyped field may not fit the new type' : ''}.`;
}

/** The two answer keys that name `replaced`; none when there is nothing to name, so that answer's key set is unchanged. */
export function replacedExtensionFieldsAnswer(
    packageId: string,
    replaced: readonly ReplacedExtensionFields[],
): { replacedFields?: readonly ReplacedExtensionFields[]; replacedFieldsNote?: string } {
    return replaced.length > 0
        ? { replacedFields: replaced, replacedFieldsNote: replacedExtensionFieldsSentence(packageId, replaced) }
        : {};
}

// ─────────────────────────────────────────────────────────────────────
// The version gap (S43, ruled A: refused as before, the refusal says why)
// ─────────────────────────────────────────────────────────────────────

/**
 * What the app installed here holds, as {@link pairVersionGaps} asks it: the
 * installed version, and whether each kind of content an adjustment names is
 * here. {@link pairInstalledAppOf} reads it off the engine registry.
 */
export interface PairInstalledApp {
    /** The installed app's `manifest.version`. */
    readonly version: string;
    /**
     * The app's package id, when known: a row or an added set that names
     * another package's content is not this app's version gap (no version of
     * the app ships it).
     */
    readonly id?: string;
    hasObject(name: string): boolean;
    hasField(object: string, field: string): boolean;
    hasPermissionSet(name: string): boolean;
    hasPosition(name: string): boolean;
}

/** One adjustment of the body that names content the installed app does not have. */
export interface PairVersionGap {
    readonly type: typeof PAIR_OBJECT_EXTENSION_TYPE | typeof PAIR_PERMISSION_EXTENSION_TYPE | typeof PAIR_POSITION_EXTENSION_TYPE;
    /** The row's target (`extend`). */
    readonly name: string;
    /** Where it sits in the body, e.g. `permissionExtensions[0]`. */
    readonly path: string;
    /** What the installed app lacks, as the row names it (a set, a position, an object, `object.field`). */
    readonly missing: readonly string[];
    /** The app version the row was written on (`basedOn`), when it records one. */
    readonly basedOn?: string;
}

/** The numeric core of a version, or `undefined` when it has none. */
function versionCore(version: unknown): [number, number, number] | undefined {
    const match = typeof version === 'string' ? /^v?(\d+)\.(\d+)\.(\d+)/.exec(version) : null;
    return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : undefined;
}

/** `> 0` when `a` is newer than `b`, `undefined` when either cannot be compared. */
function compareVersions(a: unknown, b: unknown): number | undefined {
    const x = versionCore(a);
    const y = versionCore(b);
    if (!x || !y) return undefined;
    return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

const ADJUSTMENT_COLLECTIONS: ReadonlyArray<readonly [string, PairVersionGap['type']]> = [
    [PAIR_OBJECT_EXTENSIONS_KEY, PAIR_OBJECT_EXTENSION_TYPE],
    ['permissionExtensions', PAIR_PERMISSION_EXTENSION_TYPE],
    ['positionExtensions', PAIR_POSITION_EXTENSION_TYPE],
];

/** Does `pkg` name a package other than the installed app (so not the app's version to upgrade)? */
function isOtherPackage(pkg: unknown, app: PairInstalledApp): boolean {
    return app.id !== undefined && typeof pkg === 'string' && pkg !== '' && pkg !== app.id;
}

/** What one adjustment row names that `app` does not have, in the row's order. */
function missingOf(type: PairVersionGap['type'], row: Record<string, unknown>, target: string, app: PairInstalledApp): string[] {
    const missing: string[] = [];
    if (type === PAIR_OBJECT_EXTENSION_TYPE) {
        if (!app.hasObject(target)) {
            missing.push(target);
            return missing;
        }
        // A field patch on a field the object here lacks (refused at step 2e,
        // ADR-0146 D10): the field is what a newer version ships.
        for (const field of isPlainRecord(row.fieldPatches) ? Object.keys(row.fieldPatches) : []) {
            if (field !== '' && !app.hasField(target, field)) missing.push(`${target}.${field}`);
        }
        return missing;
    }
    if (type === PAIR_POSITION_EXTENSION_TYPE) {
        if (!app.hasPosition(target)) missing.push(target);
        for (const added of Array.isArray(row.addSets) ? row.addSets : []) {
            const set = isPlainRecord(added) ? added.name : added;
            if (isPlainRecord(added) && isOtherPackage(added.package, app)) continue;
            if (typeof set === 'string' && set !== '' && !app.hasPermissionSet(set)) missing.push(set);
        }
        return missing;
    }
    if (!app.hasPermissionSet(target)) missing.push(target);
    for (const object of isPlainRecord(row.objects) ? Object.keys(row.objects) : []) {
        if (!app.hasObject(object)) missing.push(object);
    }
    for (const key of isPlainRecord(row.fields) ? Object.keys(row.fields) : []) {
        const dot = key.indexOf('.');
        if (dot <= 0) continue;
        if (!app.hasField(key.slice(0, dot), key.slice(dot + 1))) missing.push(key);
    }
    return missing;
}

/**
 * [S43, ruling A] Each access adjustment of a pair body — an object
 * extension, a permission set's or a position's — that names content the app
 * installed here does not have: what is missing, and the app version the row
 * was written on when it records one. A row whose recorded version is not
 * newer than the installed one names content the app no longer has, which no
 * upgrade brings back, so it is not a version gap. A permission set row, or a
 * position's added set, that names another package (`package`) is that
 * package's content, which no version of the app ships, so it is not the
 * app's version gap either. Pure; a body the planner refuses for its shape is
 * read as far as it can be.
 */
export function pairVersionGaps(body: Record<string, unknown>, app: PairInstalledApp): PairVersionGap[] {
    const out: PairVersionGap[] = [];
    for (const [key, type] of ADJUSTMENT_COLLECTIONS) {
        const rows = body[key];
        if (!Array.isArray(rows)) continue;
        rows.forEach((row: unknown, index) => {
            if (!isPlainRecord(row) || typeof row.extend !== 'string' || row.extend === '') return;
            // A permission set of another package is that package's to ship, not this app's.
            if (type === PAIR_PERMISSION_EXTENSION_TYPE && isOtherPackage(row.package, app)) return;
            const basedOn = typeof row.basedOn === 'string' && row.basedOn !== '' ? row.basedOn : undefined;
            if (basedOn !== undefined && (compareVersions(basedOn, app.version) ?? 1) <= 0) return;
            const missing = missingOf(type, row, row.extend, app);
            if (missing.length === 0) return;
            out.push({ type, name: row.extend, path: `${key}[${index}]`, missing, ...(basedOn !== undefined ? { basedOn } : {}) });
        });
    }
    return out;
}

/**
 * The two sentences a version gap is said in, the catalog's English record
 * (`@objectstack/plugin-security`, `translations/upgrade-report-topics.ts`,
 * every locale there under the same ids). This package does not depend on
 * that one at run time, so the English is held here too: each package pins the
 * same text, and an edit of one is an edit of both.
 */
export const PAIR_VERSION_GAP_MESSAGES = {
    securityPairInstallVersionGapNewer:
        'This customization was made on version {{madeOn}} of the app; version {{installed}} is installed here and '
        + 'does not have {{missing}}. Upgrade the app first, to {{madeOn}} or later.',
    securityPairInstallVersionGapMissing:
        'The app version installed here ({{installed}}) does not have {{missing}}, which this customization points at. '
        + 'Upgrade the app first, to a version that has it.',
} as const;

/** The refusal's account of a version gap: the sentence, its catalog key and holes, and the gaps. */
export interface PairVersionGapNotice {
    readonly installedVersion: string;
    /** The newest version a gap's row was written on, when any records one. */
    readonly madeOnVersion?: string;
    readonly gaps: readonly PairVersionGap[];
    /** The catalog key (`messages.<id>`) the sentence is read at in another locale. */
    readonly key: `messages.${keyof typeof PAIR_VERSION_GAP_MESSAGES}`;
    readonly params: Readonly<Record<string, string>>;
    readonly describe: string;
}

/** The notice for `gaps` on an app installed at `installedVersion`, or `undefined` when there is none. */
export function pairVersionGapNotice(gaps: readonly PairVersionGap[], installedVersion: string): PairVersionGapNotice | undefined {
    if (gaps.length === 0) return undefined;
    const missing = [...new Set(gaps.flatMap((g) => g.missing))].map((m) => `'${m}'`).join(', ');
    const madeOn = gaps
        .map((g) => g.basedOn)
        .filter((v): v is string => v !== undefined && (compareVersions(v, installedVersion) ?? 0) > 0)
        .sort((a, b) => compareVersions(b, a) ?? 0)[0];
    const id = madeOn !== undefined ? 'securityPairInstallVersionGapNewer' : 'securityPairInstallVersionGapMissing';
    const params: Record<string, string> = { installed: installedVersion, missing, ...(madeOn !== undefined ? { madeOn } : {}) };
    const describe = PAIR_VERSION_GAP_MESSAGES[id].replace(/\{\{(\w+)\}\}/g, (_, hole: string) => params[hole] ?? '');
    return {
        installedVersion,
        ...(madeOn !== undefined ? { madeOnVersion: madeOn } : {}),
        gaps: [...gaps],
        key: `messages.${id}`,
        params,
        describe,
    };
}

/** The engine registry members {@link pairInstalledAppOf} reads. */
export interface PairInstalledAppRegistry {
    getPackage?(id: string): { readonly manifest?: unknown } | undefined;
    getObject?(name: string): unknown;
    listItems?(type: string): readonly unknown[];
}

/** A field of an object body by name — a name-keyed record or a `name`-bearing array. */
function objectField(object: unknown, field: string): unknown {
    if (!isPlainRecord(object)) return undefined;
    const fields = object.fields;
    if (Array.isArray(fields)) return fields.find((f) => isPlainRecord(f) && f.name === field);
    return isPlainRecord(fields) && Object.prototype.hasOwnProperty.call(fields, field) ? fields[field] : undefined;
}

/** Whether an object body has a field of that name. */
const objectHasField = (object: unknown, field: string): boolean => objectField(object, field) !== undefined;

/**
 * The app `baseId` as installed here, read off the engine registry: its
 * version, and its content beside everything else the registry serves (an
 * adjustment may name another package's set or object). `undefined` when the
 * app is not installed or records no version: there is no gap to name.
 */
export function pairInstalledAppOf(
    registry: PairInstalledAppRegistry | undefined,
    baseId: string,
): PairInstalledApp | undefined {
    const manifest = registry?.getPackage?.(baseId)?.manifest;
    const version = isPlainRecord(manifest) ? manifest.version : undefined;
    if (typeof version !== 'string' || version === '') return undefined;
    const app = appAccessSideOf(manifest);
    // A registry that cannot list a kind, or whose read throws, leaves that
    // kind unjudged (`undefined`): no gap is named on a reading not made.
    const listed = (type: string): Set<string> | undefined => {
        if (typeof registry?.listItems !== 'function') return undefined;
        try {
            const items = registry.listItems(type) ?? [];
            return new Set(items.flatMap((i) => (isPlainRecord(i) && typeof i.name === 'string' ? [i.name] : [])));
        } catch { return undefined; }
    };
    const sets = listed('permission');
    const positions = listed('position');
    const judgesObjects = typeof registry?.getObject === 'function';
    const objectOf = (name: string): unknown => {
        let found: unknown;
        try { found = registry?.getObject?.(name); } catch { return null; }
        return isPlainRecord(found) ? found : app.objects.get(name);
    };
    return {
        version,
        id: baseId,
        hasObject: (name) => !judgesObjects || objectOf(name) !== undefined,
        hasField: (object, field) => {
            if (!judgesObjects) return true;
            const found = objectOf(object);
            return found === null || objectHasField(found, field);
        },
        hasPermissionSet: (name) => sets === undefined || app.permissionSets.has(name) || sets.has(name),
        hasPosition: (name) => positions === undefined || app.positions.has(name) || positions.has(name),
    };
}

/**
 * [S43, ruling A] The version-gap notice of a pair body against the app
 * `baseId` installed here — {@link pairVersionGaps} and
 * {@link pairVersionGapNotice} over {@link pairInstalledAppOf} — or
 * `undefined` when the body names nothing the app lacks, or the app is not
 * installed here with a version.
 */
export function pairVersionGapNoticeOf(
    registry: PairInstalledAppRegistry | undefined,
    baseId: string,
    body: Record<string, unknown>,
): PairVersionGapNotice | undefined {
    // The notice only explains a refusal: a reading that throws names no gap,
    // and never turns the install into another answer.
    try {
        const app = pairInstalledAppOf(registry, baseId);
        return app ? pairVersionGapNotice(pairVersionGaps(body, app), app.version) : undefined;
    } catch {
        return undefined;
    }
}

/** Is `item` one of the rows `notice` names? */
export function isVersionGapItem(notice: PairVersionGapNotice | undefined, item: { type: string; name: string }): boolean {
    return notice?.gaps.some((g) => g.type === item.type && g.name === item.name) === true;
}
