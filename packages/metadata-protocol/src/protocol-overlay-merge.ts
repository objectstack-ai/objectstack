// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#25467 E0] Part of the module preamble of `protocol.ts`, moved here verbatim: the served
// overlay row candidates and the package-aware overlay merge.
//
// A MOVE, not a redesign: every declaration below is byte-identical to the text that stood
// above `ObjectStackProtocolImplementation`; only the imports and the export list at the foot
// are new. `protocol.ts` re-exports what it exported.
import {
    itemDiscriminator,
    pairsOf,
    type InstalledManifestLookup,
} from '@objectstack/metadata-core';
import { canonicalMetaUrlType } from '@objectstack/spec/shared';
import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { isServedOverrideRowOf, type ServedOverrideRow } from './served-override.js';
import { isMovedBaseRowOf, isMovedOverrideRowOf, type ShipsName } from './suite-moved-overlay.js';
import {
    listSlotNameOf,
} from './protocol-object-extension-item.js';
import { withRowBinding } from './protocol-package-bindings.js';
import { withListedRowChangedAt } from './listed-row-changed-at.js';

/**
 * One place a stored `sys_metadata` row of an item can sit, as
 * {@link servedOverlayRowCandidates} orders them: a spelling of the type
 * (`'canonical'`, or `'other'`, the type's singular/plural twin, pre-#4432
 * residue), and the package the row is bound to: the address's package, `null`
 * for the package-less row, or `undefined` for any row (an address that names
 * no package). Every row in a candidate's place is the environment's
 * (ADR-0131 D6/D7: the reads leave a legacy organization's rows out).
 */
interface ServedOverlayRowCandidate {
    readonly spelling: 'canonical' | 'other';
    readonly packageId: string | null | undefined;
    /**
     * [#28409, ADR-0146 D8 item 2] Set on the one candidate that is a base's
     * declared override: the base package whose name the row must override.
     * `packageId` is then the base's pair (`<base>.custom`), and a row there
     * holds the candidate only when it declares the override
     * ({@link isServedOverrideRowOf}); an undeclared row of the pair is that
     * package's own item, never the base's.
     */
    readonly overrideOf?: string;
    /**
     * [#31593] Set on the two candidates that hold a tenant's edit of the
     * item from before it moved to `overrideOf` from another package of the
     * same App (`suite-moved-overlay.ts`): `'override'`, a declared override
     * in the App's pair that names the former owner
     * ({@link isMovedOverrideRowOf}), at `packageId` the pair; `'base'`, a row
     * bound to the former owner itself ({@link isMovedBaseRowOf}), at any
     * package (`packageId` undefined). A row holds such a candidate only when
     * its predicate admits it, and it is then served as `overrideOf`'s item.
     */
    readonly moved?: 'override' | 'base';
}

/**
 * [#31593] Whether `row` holds `candidate`'s place beyond the `where` it
 * matched: the declared override when the candidate is one
 * ({@link isServedOverrideRowOf}), the moved edit when the candidate is one
 * ({@link isMovedOverrideRowOf}, {@link isMovedBaseRowOf}), and any row
 * otherwise. The one reading both readers of the candidates take
 * ({@link findServedOverlayRow}, {@link mergePackageAwareOverlay}).
 */
export function holdsServedOverlayCandidate(
    candidate: ServedOverlayRowCandidate,
    row: ServedOverrideRow,
    installed: InstalledManifestLookup | undefined,
    ships: ShipsName | undefined,
): boolean {
    if (candidate.overrideOf === undefined) return true;
    if (installed === undefined) return false;
    if (candidate.moved === undefined) return isServedOverrideRowOf(row, candidate.overrideOf, installed);
    if (ships === undefined) return false;
    return candidate.moved === 'override'
        ? isMovedOverrideRowOf(row, candidate.overrideOf, installed, ships)
        : isMovedBaseRowOf(row, candidate.overrideOf, installed, ships);
}

/**
 * [#21804] Where a stored row the list read sits, beside the package it is
 * bound to: the type spelling it is stored under (the row's own `type`
 * column).
 */
interface StoredRowPlace {
    readonly type: string;
    /**
     * [#31399] The row's own `name` column: the name the by-name read finds
     * the row under. The merge slots a stored body by it when the body states
     * no name of its own ({@link mergePackageAwareOverlay}).
     */
    readonly name?: string;
}

/**
 * [#31399] Marks a listed body that carries its row's `name` because it states
 * none of its own ({@link mergePackageAwareOverlay}). A symbol key: object
 * spreads along the list keep it, and it never reaches the wire. The list's
 * served exit judges such a body's `_diagnostics` without that `name`
 * ({@link withoutServedRowName}), since the document's schema does not
 * declare it: the verdict is the one the by-name read gives the same row.
 *
 * ⚠️ The one exception to {@link listSlotNameOf}'s "the body is not given a
 * `name`, so what a GET answers PUTs back through the strict schema": a body
 * the list served its row's name (a `seed`; or any stored body that states no
 * name, such as a legacy row saved before its schema declared one) carries a
 * `name` the strict schema refuses, so a listed item PUT back verbatim is
 * refused. The by-name read serves the body as stored, without it.
 */
export const SERVED_ROW_NAME: unique symbol = Symbol('metadata-protocol.servedRowName');

/**
 * [#31399] The body a listed item was stored as, when the list served it its
 * row's `name` ({@link SERVED_ROW_NAME}); otherwise `undefined`.
 */
export function withoutServedRowName(item: unknown): Record<string, unknown> | undefined {
    if (item === null || typeof item !== 'object' || (item as Record<PropertyKey, unknown>)[SERVED_ROW_NAME] !== true) return undefined;
    const { name: _name, [SERVED_ROW_NAME]: _mark, ...stored } = item as Record<PropertyKey, unknown>;
    return stored as Record<string, unknown>;
}

/**
 * [#21804, ADR-0131 D6, ADR-0048] THE served-row resolution: the order in
 * which the stored rows of one item are tried for the CONTENT a read serves.
 * The first candidate that holds a row is the served row.
 *
 *  - Scope (ADR-0131 D6): the environment's rows only. A legacy
 *    organization-scoped row is refused at boot
 *    (the v18 boot refusal, ADR-0131 D10 item 5)
 *    and never served, by any read: the anonymous form doors' read of the
 *    Default Organization's legacy layer was deleted when the v18 migration
 *    ceremony began carrying those rows' withdrawals into the environment
 *    (ADR-0131 C7, rulings A on #22008 and #22011).
 *  - Then the spelling: the canonical type, then the other spelling (the
 *    at-rest tolerance the reads have always had, #4432).
 *  - Then the package (ADR-0048 prefer-local): with a `packageId`, that
 *    package's own row, then the package-less row, never another package's;
 *    with none, any row.
 *  - [#28409, ADR-0146 D8 item 2] …and, for a read that serves the package's
 *    name (`servedOverride`), the package's declared override FIRST: the row
 *    of its paired `<package>.custom` package that declares
 *    `overrides.package` = the package ({@link isServedOverrideRowOf}), ahead
 *    of the package's own row and of the package-less row. Ahead of the
 *    package-less row because a package-less save of such an item writes the
 *    pair's row whenever it is the item's only binding
 *    ({@link ObjectStackProtocolImplementation.packagelessAddress}, unchanged):
 *    serving the package-less row over it would answer a save with a body
 *    the save never wrote (#23165's shape). A package-unbound row still wins
 *    over the code package and over another package's row (ADR-0146 D8
 *    item 1) until the migration moves it into the pair (D11).
 *  - [#31593] …and, when the read also names which packages ship the name
 *    (`ships`), a tenant's edit of the item from before it moved to the
 *    package from another package of the same App (`suite-moved-overlay.ts`):
 *    the App's pair's override that declares the former owner, right after
 *    the package's own declared override; and a row bound to the former owner
 *    itself, LAST, after the package-less row, which wins over another
 *    package's row (D8 item 1). A read that names no `ships` (every write
 *    address) is unchanged.
 *
 * Both readers of stored content take this order, so they cannot pick
 * differently: {@link ObjectStackProtocolImplementation.findServedOverlayRow}
 * (`getMetaItem`, its draft-preview arm, `getMetaItemLayered`) asks the store
 * candidate by candidate, and {@link mergePackageAwareOverlay} (the list's
 * active and draft-preview merges, a list scoped to a package included, whose
 * package-less rows enter as stand-ins, #21817) asks the rows it already read. Before
 * #21804 the list took the LATEST of a package's row and the package-less row
 * in row order, so in one order the list served the package-less body for a
 * package whose by-name read served the package's own row.
 *
 * It decides content only. The lock is selected separately, from every row in
 * scope (`resolveOverlayLockLayer` in `item-lock.ts`, #21761).
 */
export function servedOverlayRowCandidates(address: ServedOverlayAddress): ServedOverlayRowCandidate[] {
    const base = address.packageId;
    // [ADR-0146 D3 merge question 12] The App's pair first, then a per-package
    // pair an earlier version created, while it is installed (`pairsOf`).
    const pairs = address.servedOverride === true && typeof base === 'string' && base !== ''
        ? pairsOf(base, address.installed)
        : [];
    // [#31593] The moved edits are candidates only when the read names the
    // packages that ship the name (`ships`): the predicates need it.
    const moved = typeof base === 'string' && base !== '' && address.servedOverride === true && address.ships !== undefined;
    const places: ReadonlyArray<Pick<ServedOverlayRowCandidate, 'packageId' | 'overrideOf' | 'moved'>> = base === null
        ? [{ packageId: null }]
        : base
            ? [
                ...pairs.map((pair) => ({ packageId: pair, overrideOf: base })),
                ...(moved ? pairs.map((pair) => ({ packageId: pair, overrideOf: base, moved: 'override' as const })) : []),
                { packageId: base },
                { packageId: null },
                ...(moved ? [{ packageId: undefined, overrideOf: base, moved: 'base' as const }] : []),
            ]
            : [{ packageId: undefined }];
    return (['canonical', 'other'] as const).flatMap((spelling) =>
        places.map((place) => ({ spelling, ...place })));
}

/**
 * The address {@link servedOverlayRowCandidates} orders the rows of. A read
 * that may serve a declared override names the registry it serves
 * (`installed`), because the address's pair is the pair of the App that
 * carries its package (`pairOf`); a read that never serves one names neither,
 * so `servedOverride` without `installed` does not compile.
 */
export type ServedOverlayAddress =
    | {
        /**
         * [#23715] `null` addresses the package-unbound row alone: the strict
         * draft read naming no package, at the draft its `version` names
         * ({@link ObjectStackProtocolImplementation.strictDraftReadAddress}).
         */
        readonly packageId: string | null | undefined;
        readonly servedOverride?: undefined;
        readonly installed?: undefined;
    }
    | {
        readonly packageId: string | null | undefined;
        /**
         * [#28409, ADR-0146 D8 item 2] Whether the address's declared override
         * is a candidate: the reads that SERVE a package's name (the active
         * by-name read and its draft preview, the layered read, the list's merges)
         * pass `true`. A read that answers a write's address (the strict draft
         * read, the view container expansion's package order) passes nothing: a
         * save naming the base writes the base's own partition, never its pair's.
         */
        readonly servedOverride: boolean | undefined;
        /** The installed manifests of the registry the read serves, read for the address's pair. */
        readonly installed: InstalledManifestLookup;
        /**
         * [#31593] Which code packages ship the item the read serves, in the
         * registry it serves. Named, the moved edits of the item are
         * candidates too (`suite-moved-overlay.ts`); omitted, they are not.
         */
        readonly ships?: ShipsName;
    };

/**
 * [#24371] Whether a stored row read by
 * {@link ObjectStackProtocolImplementation.readItemActiveRows} is one the
 * store would answer for `where`, an equality `where` of the shape the
 * by-name read's selections send ({@link servedOverlayRowCandidates}'
 * candidates, the package-less binding and the lock's scope): every key equal,
 * and `null` matching an absent value as the store's IS NULL does.
 */
export function rowMatchesOverlayWhere(row: object, where: Readonly<Record<string, unknown>>): boolean {
    const stored = row as Readonly<Record<string, unknown>>;
    return Object.entries(where).every(([key, value]) => (stored[key] ?? null) === value);
}

/**
 * [#21967, ADR-0048] The package dimension of
 * {@link servedOverlayRowCandidates}, in its order: with a package, that
 * package (`packageId`) and then the package-less rows (`null`); with none,
 * `undefined`, which matches a row of any package.
 */
export function addressPackages(packageId: string | undefined): ReadonlyArray<string | null | undefined> {
    return [...new Set(servedOverlayRowCandidates({ packageId })
        .map((candidate) => candidate.packageId))];
}

/**
 * [#21967, ADR-0048] The stored view container expansion that serves `name`
 * at the address of `packageId`, among `expansions`
 * ({@link ObjectStackProtocolImplementation.expandStoredViewContainers}, each
 * paired with the container row it came from); `undefined` when none does.
 *
 * The package order is the package dimension of
 * {@link servedOverlayRowCandidates}, the one prefer-local resolution: with a
 * package, the expansion of that package's own container row first, then the
 * expansion of a package-less one, which stands in for every package with no
 * container row of its own, and never another package's; with none, any
 * expansion. Within one package the last expansion of the name wins, as
 * before (two containers of one package that expand one name are refused at
 * the save door).
 *
 * Both doors select through this function: the list read
 * ({@link ObjectStackProtocolImplementation.readFlattenedMetaItems}) for each
 * package's slot of the name, and the by-name read
 * ({@link ObjectStackProtocolImplementation.resolveRowlessExpandedView}) for
 * the package it names. So a package's slot in the list and the by-name read
 * naming that package serve the same expansion. Before, the list upserted the
 * last expansion of a name over every package's item of it, so one package's
 * stored copy of a container displaced another package's item of each name
 * the copy expands, a withdrawn public form included.
 */
export function servedViewExpansion<E extends { packageId: string | undefined }>(
    expansions: ReadonlyArray<{ item: Record<string, unknown>; container: E }>,
    name: string,
    packageId: string | undefined,
): { item: Record<string, unknown>; container: E } | undefined {
    for (const pkg of addressPackages(packageId)) {
        let served: { item: Record<string, unknown>; container: E } | undefined;
        for (const expanded of expansions) {
            if (expanded.item.name !== name) continue;
            if (pkg === undefined || (expanded.container.packageId ?? null) === pkg) served = expanded;
        }
        if (served !== undefined) return served;
    }
    return undefined;
}

/**
 * ADR-0048 (#1828) — package-aware overlay merge for the unscoped metadata list.
 *
 * `baseItems` (the lower layer: registry artifacts, or the running result) and
 * `records` (the higher layer: active `sys_metadata` overlays, or draft rows)
 * are merged so that:
 *
 *   • Two installed packages shipping the same `type/name` stay TWO rows —
 *     resolution is per `(package, name)`, not bare `name`, so a higher-layer
 *     row no longer collapses a same-name row from a different package.
 *   • For each package `P` that owns a row of a given name, the winner is
 *     `P`'s own row or a package-less ("global", `package_id IS NULL`) row,
 *     the higher layer winning — `getMetaItem(name, packageId=P)`'s
 *     "scoped-then-global-fallback" resolution, so the list and single-item
 *     paths agree. This is also why a legacy row whose active/draft layers
 *     disagree on package attribution still collapses (a package-less active
 *     row + its `package_id`-bearing draft resolve to the one package slot,
 *     draft winning).
 *   • [#21804] When `records` are stored rows the caller read (each record
 *     carrying its `stored` place), the winner among them is the one
 *     {@link servedOverlayRowCandidates} picks for `P`: `P`'s own row before
 *     the package-less one. It
 *     is the resolution `getMetaItem` takes, so it does not depend on the
 *     order the store returned the rows in. Records with no `stored` place
 *     (the MetadataService merge, whose `records` are already-resolved items)
 *     leave the LATEST contribution the winner, as before.
 *   • A name with NO package-owned row resolves to its latest package-less
 *     contribution — the pre-existing env-wide behaviour, unchanged.
 *   • [#21817] A list scoped to one package passes the package-less rows in
 *     its scope as STAND-INS (`standIn` on a record). A stand-in serves a
 *     slot the package seats, by the same served-row resolution, so the
 *     scoped list's slot is what `getMetaItem` naming the package serves:
 *     the package's own row, else the package-less row. A stand-in never
 *     seats a slot itself, so the scoped list still lists only the items the
 *     package ships. A slot that only stand-ins reach is emitted with its
 *     latest stand-in and recorded in `unseated`, and an item recorded there
 *     that arrives as a base item counts as a stand-in again: a later layer
 *     (the draft preview, the MetadataService listing) may still seat that
 *     slot, and the caller drops what is still recorded once the last layer
 *     has merged.
 *
 * `transform(data, prev)` runs on each `records` body before it enters the
 * merge (view-identity healing, draft tagging); `prev` is the base row it
 * shadows at the same slot (or any same-name base row), else undefined.
 *
 * [#36894] A record's `changedAt` is the change time of the stored row its
 * body was parsed from: the contribution enters carrying it
 * ({@link withListedRowChangedAt}), so the item the merge serves from it
 * answers that row's time ({@link takeListedRowChangedAt}).
 *
 * [#7774] The bucket is per SLOT, not per name, and for a type in
 * `ITEM_KEY_DISCRIMINATORS` the slot is `(name, discriminator)`. This is the
 * half of the collapse that #7774's card predicted would need no change, and
 * it needed one: the card reasoned about the OVERLAY rows (correctly — they
 * are unique on `type+name+organization_id+package_id` and carry no locale
 * column), but the rows are only the higher layer. `baseItems` is the
 * SchemaRegistry's listing, and since #7730 that listing carries every member
 * of a bundle. Bucketed by bare name, two members of one bundle landed in one
 * bucket and the loop below emitted exactly one row per `(bucket, package)` —
 * so a single unrelated overlay row for the type was enough to drop a locale,
 * and the surviving row was the overlay body regardless of which member it
 * actually customizes. Slot-keyed, the overlay lands on its OWN member and the
 * others are served untouched. An undiscriminated type's slot is its name, so
 * its buckets are unchanged.
 *
 * @param type Canonical (singular) metadata type of every row being merged.
 * @param unseated [#21817] The scoped list's record of stand-ins no
 *        contribution has seated yet (see the stand-in bullet above).
 */
export function mergePackageAwareOverlay(
    type: string,
    baseItems: unknown[],
    records: Array<{ data: unknown; packageId: string | undefined; stored?: StoredRowPlace; standIn?: boolean; changedAt?: string }>,
    transform?: (data: any, prev: any) => any,
    unseated?: WeakSet<object>,
    options:
        | { readonly servedOverride?: undefined; readonly installed?: undefined }
        | {
            /**
             * [#28409, ADR-0146 D8 item 2] Serve each package's declared override
             * over its slot ({@link servedOverlayRowCandidates}' `servedOverride`):
             * the effective list's merges pass `true`; the per-package layer
             * ({@link ObjectStackProtocolImplementation.getMetaItemsPerPackage})
             * and the MetadataService merge pass nothing.
             */
            readonly servedOverride: boolean | undefined;
            /**
             * The installed manifests of the registry the list serves: the
             * declared override of a package's slot is its App's pair's
             * ({@link servedOverlayRowCandidates}).
             */
            readonly installed: InstalledManifestLookup;
            /**
             * [#32606] Whether `packageId` ships any member of `name` in the
             * registry the list serves, the grain a moved edit's former owner
             * is asked at ({@link ShipsName}). The merge also reads its own
             * base items; a list scoped to one package names this, since the
             * former owner's items are not among its base items.
             */
            readonly shipsName?: (name: string, packageId: string) => boolean;
        } = {},
): unknown[] {
    // Per-SLOT, layer-ordered contributions; `pkg: undefined` = package-less.
    // `stored` marks a contribution that is a stored row the caller read;
    // `standIn` one that serves a slot without seating it ([#21817]).
    type Contribution = { pkg: string | undefined; item: any; stored?: StoredRowPlace; standIn?: true };
    const buckets = new Map<string, Contribution[]>();
    const order: string[] = []; // first-seen slot order → stable output
    // [#33904, ADR-0150 D4] An `action` is keyed `(package, objectName,
    // name)`: a package's action on one object and the environment's own
    // package-less action of the name on an object no package's action binds
    // are two items, so the latter is listed beside the package's, as the read
    // naming no package and the action route serve it, and never stands in
    // for the package's slot on another object. Slotted by name alone, the
    // list dropped it. The object joins the slot only where a PACKAGE's
    // contribution of the name binds it, object-less being a key of its own
    // (`\u0001` alone): a package-less row there is that package's
    // customization and shares its slot, and package-less contributions on no
    // package's object keep the name's slot, as before (a platform item and
    // the environment's object-less row of its name stay one slot, which the
    // action route reads as the platform item's key).
    const canonicalSlotType = canonicalMetaUrlType(type);
    const actionObjectOf = (item: unknown): string => boundObjectOf(item) ?? '';
    const packageHeldObjects = new Map<string, Set<string>>();
    if (canonicalSlotType === 'action') {
        const hold = (name: unknown, item: unknown, pkg: unknown) => {
            if (name === undefined || typeof pkg !== 'string' || pkg === '') return;
            const objects = packageHeldObjects.get(String(name)) ?? new Set<string>();
            objects.add(actionObjectOf(item));
            packageHeldObjects.set(String(name), objects);
        };
        for (const raw of baseItems) hold(listSlotNameOf(canonicalSlotType, raw), raw, (raw as any)?._packageId);
        for (const { data, packageId, stored } of records) {
            hold(listSlotNameOf(canonicalSlotType, data) ?? (stored?.name || undefined), data, packageId);
        }
    }
    const actionSlotSuffix = (item: unknown, name: unknown): string => {
        if (canonicalSlotType !== 'action') return '';
        const object = actionObjectOf(item);
        return packageHeldObjects.get(String(name))?.has(object) === true ? `\u0001${object}` : '';
    };
    const slotOf = (item: unknown, name: unknown): string => {
        const disc = itemDiscriminator(type, item);
        return (disc === undefined ? String(name) : `${String(name)}\u0000${disc}`) + actionSlotSuffix(item, name);
    };
    // [#32606] The name each slot is of, so a slot's name grain reads its
    // sibling members' slots too.
    const slotName = new Map<string, string>();
    const slotOfList = new WeakMap<readonly Contribution[], string>();
    const push = (slot: string, pkg: string | undefined, item: any, stored?: StoredRowPlace, standIn?: boolean, name?: unknown) => {
        let list = buckets.get(slot);
        if (!list) { buckets.set(slot, (list = [])); order.push(slot); slotOfList.set(list, slot); }
        if (typeof name === 'string' && !slotName.has(slot)) slotName.set(slot, name);
        const c: Contribution = stored ? { pkg, item, stored } : { pkg, item };
        if (standIn) c.standIn = true;
        list.push(c);
    };
    // [#32606] The code packages that ship any member of the name `list`'s
    // slot is of: the lower-layer contributions of every slot of that name,
    // read once after every contribution is in.
    let byName: Map<string, Set<string>> | undefined;
    const nameShippersOf = (list: readonly Contribution[]): ReadonlySet<string> => {
        if (byName === undefined) {
            byName = new Map();
            for (const [slot, l] of buckets) {
                const name = slotName.get(slot);
                if (name === undefined) continue;
                const set = byName.get(name) ?? new Set<string>();
                for (const c of l) if (c.stored === undefined && !c.standIn && c.pkg !== undefined) set.add(c.pkg);
                byName.set(name, set);
            }
        }
        const name = slotName.get(slotOfList.get(list) ?? '');
        return (name === undefined ? undefined : byName.get(name)) ?? new Set();
    };
    // …and the caller's reading of the registry, for a list whose base items
    // are one package's alone (a list scoped to the package): the former
    // owner's members are not among them.
    const nameShippedBy = (list: readonly Contribution[], packageId: string): boolean => {
        const name = slotName.get(slotOfList.get(list) ?? '');
        return name !== undefined && options.installed !== undefined && options.shipsName?.(name, packageId) === true;
    };
    // [#21804] The stored row the served-row resolution picks for package
    // `real` among a slot's contributions: the first candidate of
    // {@link servedOverlayRowCandidates} that one of the rows sits at.
    // [#28409] …and says when that row is `real`'s declared override, which
    // the slot then serves under `real`'s provenance.
    const servedStoredRow = (
        list: readonly Contribution[],
        real: string | undefined,
    ): { item: any; overrideOf?: string } | undefined => {
        // [#31593] The code packages that ship the slot's item: its
        // lower-layer contributions, each under its own package.
        const shippers = new Set(list
            .filter((c) => c.stored === undefined && !c.standIn && c.pkg !== undefined)
            .map((c) => c.pkg as string));
        // [#32606] …and the code packages that ship ANY member of the slot's
        // name, the grain a former owner is asked at ({@link ShipsName}).
        const ships: ShipsName = {
            item: (packageId) => shippers.has(packageId),
            name: (packageId) => nameShippersOf(list).has(packageId) || nameShippedBy(list, packageId),
        };
        for (const candidate of servedOverlayRowCandidates(options.installed !== undefined
            ? { packageId: real, servedOverride: options.servedOverride, installed: options.installed, ships }
            : { packageId: real })) {
            const hits = list.filter((c) => c.stored !== undefined
                && (c.stored.type === type ? 'canonical' : 'other') === candidate.spelling
                && (candidate.packageId === undefined || (c.pkg ?? null) === candidate.packageId)
                // [#28409] The pair's row holds the override candidate only
                // when it declares the override: judged on the row's own
                // binding (the contribution's `pkg`, the row's `package_id`)
                // and its body, never on a stamp the body carries.
                // [#31593] …and a moved candidate, when its predicate admits it.
                && holdsServedOverlayCandidate(candidate,
                    { type: c.stored.type, package_id: c.pkg, metadata: c.item }, options.installed, ships));
            // [#31593] Two former owners' rows could follow the item: neither
            // is guessed (`suite-moved-overlay.ts`).
            const hit = candidate.moved === 'base' ? (hits.length === 1 ? hits[0] : undefined) : hits[0];
            if (hit) return candidate.overrideOf === undefined ? { item: hit.item } : { item: hit.item, overrideOf: candidate.overrideOf };
        }
        return undefined;
    };

    // [#28574] The name an item is slotted under: its own `name`, or an
    // `object_extension`'s target ({@link listSlotNameOf}).
    const canonicalType = canonicalMetaUrlType(type);
    for (const raw of baseItems) {
        const item = raw as any;
        const itemName = listSlotNameOf(canonicalType, item);
        if (itemName !== undefined) {
            push(slotOf(item, itemName), (item._packageId ?? undefined) as string | undefined, item,
                undefined, unseated?.has(item), itemName);
        }
    }
    for (const { data, packageId, stored, standIn, changedAt } of records) {
        // [#31399] A stored body that states no name of its own (a `seed`:
        // `SeedSchema` declares none, the name lives on the row) is slotted by
        // its row's `name` column, the name the by-name read finds it under,
        // and served carrying that name, as every listed item carries its own.
        // Before, the merge skipped it, so `GET /meta/seed` listed no stored
        // seed while `GET /meta/seed/:name` served each one. A body that states
        // a name keeps it; the stored body is never written.
        const ownName = listSlotNameOf(canonicalType, data);
        const rowName = ownName === undefined && stored?.name !== undefined && stored.name !== ''
            && data !== null && typeof data === 'object' && !Array.isArray(data)
            ? stored.name
            : undefined;
        const body = (rowName !== undefined ? { ...(data as object), name: rowName, [SERVED_ROW_NAME]: true } : data) as any;
        // A body whose own `name` is null still states one: it is listed under
        // it (with `_diagnostics` flagging it), as before; only an absent name
        // falls to the row's.
        const bodyName = ownName !== undefined ? ownName : rowName;
        if (bodyName === undefined) continue;
        // The base row this record shadows at its own slot (for view-identity
        // healing): a same-package row, else a package-less one, else any
        // same-slot row it stands in for.
        const slot = slotOf(body, bodyName);
        const list = buckets.get(slot);
        const prev = list
            ? (list.find((c) => c.pkg === packageId)?.item
                ?? list.find((c) => c.pkg === undefined)?.item
                ?? list[0]?.item)
            : undefined;
        // [#28673] A stored row enters under its own binding, the `package_id`
        // column it is slotted by ({@link withRowBinding}), so a stamp its body
        // carries is never served, here or where the row stands in for a
        // package's slot below. A record that is not a stored row (a caller's
        // item, slotted by its own `_packageId`) enters as it is.
        const bound = stored ? withRowBinding(body, packageId) : body;
        // [#36894] …and carrying the time of the row it was parsed from, on a
        // copy taken after `transform`, so the body served from this
        // contribution answers that row's time and no other
        // ({@link withListedRowChangedAt}).
        const merged = transform ? transform(bound, prev) : bound;
        push(slot, packageId, withListedRowChangedAt(merged, changedAt), stored, standIn, bodyName);
    }

    const out: unknown[] = [];
    for (const slot of order) {
        const list = buckets.get(slot)!;
        // [#21817] Only stand-ins reach this slot: no item of the package is
        // here (yet), so the stand-in is held back, not served as one.
        if (list.every((c) => c.standIn)) {
            // The stand-in the one candidate order picks among the stored
            // rows here, else (no stored row: a stand-in held back by an
            // earlier merge) the latest.
            let held = servedStoredRow(list, undefined)?.item;
            if (held === undefined) held = list[list.length - 1].item;
            unseated?.add(held);
            out.push(held);
            continue;
        }
        // [#21817, #28409] A stand-in never seats a slot, whatever package it
        // is bound to: a package-less row has none, and a pair's row that
        // stands in for its base's declared override is bound to the pair.
        const reals = Array.from(new Set(list.filter((c) => c.pkg !== undefined && !c.standIn).map((c) => c.pkg)));
        if (reals.length === 0) {
            out.push(list[list.length - 1].item); // latest package-less row wins
            continue;
        }
        for (const real of reals) {
            // getMetaItem(name, real) resolution. [#21804] A stored row is
            // chosen by the served-row resolution, whatever order the rows
            // came back in; with no stored row of `real`'s own or package-less,
            // the latest lower-layer contribution of either stands, as before.
            const served = servedStoredRow(list, real);
            let chosen: any = served?.item;
            if (chosen === undefined) {
                for (const c of list) {
                    if ((c.pkg === real || c.pkg === undefined) && c.stored === undefined) chosen = c.item;
                }
            }
            if (chosen === undefined) continue;
            // A package-less body standing in for package `real` must carry
            // `real`'s provenance (the base row it replaced was `real`'s).
            // [#28409] So must `real`'s declared override: it is served as
            // `real`'s item, under `real`'s envelope, wherever its row is bound.
            if (served?.overrideOf !== undefined) chosen = { ...chosen, _packageId: real };
            else if (chosen._packageId === undefined) chosen = { ...chosen, _packageId: real };
            out.push(chosen);
        }
    }
    return out;
}
