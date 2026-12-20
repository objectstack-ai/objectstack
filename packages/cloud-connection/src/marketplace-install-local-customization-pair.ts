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
 *  - the package's own keys, classified by `UNMANAGED_INSTALL_KEY_DISPOSITIONS`
 *    (`@objectstack/spec/kernel`), the one table of a package body's
 *    non-collection keys: `identity` / `base` keys describe the package, `door`
 *    keys are this door's (seed `data` is reported as not loaded), and
 *    `deployment` keys are read by a stack's boot and by no install.
 *
 * Every other key that carries content — code, a `translations` bundle, a
 * contribution the item rows cannot hold, an artifact envelope, a key the
 * table does not classify — is refused before anything is written, naming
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
    Object.entries(body).forEach(([key, value], keyIndex) => {
        const type = key === ASSEMBLED_VIEW_ITEMS_KEY
            ? 'view'
            : key === PAIR_OBJECT_EXTENSIONS_KEY
                ? PAIR_OBJECT_EXTENSION_TYPE
                : key === PAIR_PICKLIST_EXTENSIONS_KEY
                    ? PAIR_PICKLIST_EXTENSION_TYPE
                    : (pluralToSingular(key) !== key ? pluralToSingular(key) : undefined);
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
        if (type === PAIR_PERMISSION_EXTENSION_TYPE && value.length > 0) {
            const sets = value.map((item: unknown) => (isPlainRecord(item) && typeof item.extend === 'string' ? `'${item.extend}'` : '?'));
            problems.push(`\`${key}\` carries adjustments of the app's permission sets (${sets.join(', ')}), and an app's `
                + 'permission set is adjusted only in Setup → Permission sets, which refuses what the set\'s audience may not '
                + 'hold, asks to confirm a widening and records the change: install the package without '
                + `\`${key}\`, then make the same adjustments there`);
            return;
        }
        // [ADR-0168 D3.2] …and so is an adjustment of an app's position, the
        // same way, naming the positions.
        if (type === PAIR_POSITION_EXTENSION_TYPE && value.length > 0) {
            const positions = value.map((item: unknown) => (isPlainRecord(item) && typeof item.extend === 'string' ? `'${item.extend}'` : '?'));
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
