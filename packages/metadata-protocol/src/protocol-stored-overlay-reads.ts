// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 16] The stored-overlay row reads of
 * `ObjectStackProtocolImplementation`: a type's active `sys_metadata` rows
 * through the cross-request overlay cache (`readActiveOverlayRows`), each row
 * parsed as the list read parses it (`storedOverlayEntries`), the names that
 * have a stored row of their own (`namesWithOwnStoredRow`), and one item's
 * active rows (`readItemActiveRows`), moved out of `protocol.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads, the same
 * cache key, epoch and TTL readings in the same order, and the same parse.
 * `primeActiveOverlayRows` (#43263) and `primeItemActiveRows` (#44842) are not
 * among them: they were written here, and they fill the cache
 * `readActiveOverlayRows` and `readItemActiveRows` read. [#44842] Those two also
 * wait for the same read when one is in flight (`shareOverlayRead`).
 * `activeRowsOfBoot` (#46671) was written here as well.
 * `servedVersionToken` (#44842) was written here too: it states an item's
 * `version` from the rows `readItemActiveRows` answered.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link StoredOverlayReadHost} members that method reads, plus a
 * `.call`. The engine is handed over as a getter, so the body reads the
 * protocol's engine at call time (the overlay cache keys its bucket on it); a
 * method is handed over as a closure that calls it on the protocol at call
 * time, so a test double or spy set on the instance is still the one the body
 * reaches. [#44842] The two cached reads and `primeItemActiveRows` are handed the
 * shared host instead (`protocol-host.ts`), which is built the same way.
 * `namesWithOwnStoredRow` reads no member at all, so its method calls
 * it directly, as `orderByFieldNames` does (cut 3). Every other reader of
 * these four methods, `protocol-save-door-refusals.ts` among them, keeps
 * calling the class method.
 *
 * What the bodies read of `protocol.ts`'s own module-level declarations they
 * import from it; what they import from elsewhere, they import from where
 * `protocol.ts` imported it. Nothing re-exports this module, so the published
 * surface does not move.
 */

import { isBootReadMemoOn, readOncePerBoot } from '@objectstack/core';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import type { StoredOverlayRow } from './item-lock.js';
import { OVERLAY_MEMBER_COLUMN, overlayMemberValue } from './migrations/overlay-index.js';
import {
    hasMetaOverlayCacheEntry,
    metaOverlayCacheTtlMs,
    readMetaOverlayCache,
    readOverlayCacheGeneration,
    shareOverlayRead,
    writeMetaOverlayCache,
    type MetaOverlayCacheKey,
} from './meta-overlay-cache.js';
import type { ObjectStackProtocolImplementation, StoredOverlayEntry } from './protocol.js';
import { addressPackages, rowMatchesOverlayWhere, withRowBinding } from './protocol.js';
import type { ProtocolHost } from './protocol-host.js';
import { canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';
import { isPairAdjustmentType, markUnreadablePairRowItem, readStoredPairRowBody, unreadablePairRowItem } from './protocol-unreadable-pair-row.js';
import { pluralToSingular } from '@objectstack/spec/shared';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface StoredOverlayReadHost {
    readonly engine: ObjectStackProtocolImplementation['engine'];
    findEnvironmentRows: ObjectStackProtocolImplementation['findEnvironmentRows'];
    convertStoredItem: ObjectStackProtocolImplementation['convertStoredItem'];
}

/** [#46671] The boot memo of the active stored rows; `assembleMetadataProtocol` arms it. */
export const ACTIVE_ROWS_BOOT_MEMO = 'com.objectstack.metadata-protocol.active-rows-boot-memo';

/**
 * [#46671] A type's active rows out of ONE read of every type's, while a boot
 * keeps it: a boot lists some fifteen types one after another, and nearly each
 * was asked twice, once per spelling. `undefined` outside a boot, and for an
 * engine the overlay cache does not cover. The key carries the generation that
 * cache is judged by, so a peer's write retires both at once.
 */
async function activeRowsOfBoot(
    this: Pick<StoredOverlayReadHost, 'engine' | 'findEnvironmentRows'>,
    request: { type: string; packageId?: string },
    generation: number | undefined,
): Promise<any[] | undefined> {
    if (generation === undefined || !isBootReadMemoOn(this.engine, ACTIVE_ROWS_BOOT_MEMO)) return undefined;
    const all = await readOncePerBoot(this.engine, ACTIVE_ROWS_BOOT_MEMO, `generation:${generation}`,
        async () => await this.findEnvironmentRows('sys_metadata', { where: { state: 'active' }, context: { isSystem: true } }) ?? []);
    const of = (type: string) => all.filter((row) => row?.type === type && (!request.packageId || row?.package_id === request.packageId));
    const asked = of(request.type);
    if (asked.length > 0) return asked;
    const alt = otherCollectionSpelling(request.type);
    return alt ? of(alt) : asked;
}

/** The body of `ObjectStackProtocolImplementation#readActiveOverlayRows`; the method's docblock there is its contract. */
export async function readActiveOverlayRows(
    this: Pick<StoredOverlayReadHost, 'engine' | 'findEnvironmentRows'>,
    request: { type: string; packageId?: string },
): Promise<any[]> {
    const { packageId } = request;
    const queryActive = async (): Promise<any[]> => {
        const whereClause: Record<string, unknown> = {
            type: request.type,
            state: 'active',
        };
        if (packageId) whereClause.package_id = packageId;
        // [#21911] The explicit system opt-in — see findServedOverlayRow.
        // [ADR-0131 D6/D7] The environment's rows only, on every find —
        // see {@link findEnvironmentRows}.
        let rs = await this.findEnvironmentRows('sys_metadata', { where: whereClause, context: { isSystem: true } });
        if ((!rs || rs.length === 0)) {
            const alt = otherCollectionSpelling(request.type);
            if (alt) {
                const altWhere: Record<string, unknown> = { type: alt, state: 'active' };
                if (packageId) altWhere.package_id = packageId;
                rs = await this.findEnvironmentRows('sys_metadata', { where: altWhere, context: { isSystem: true } });
            }
        }
        return rs ?? [];
    };
    // ── Leg D of #11633 (#11967): the cross-request overlay cache ──
    //
    // ⭐ The cache sits HERE, and its position IS the resolution of the
    // SchemaRegistry-hydration trap #11633 §4 names. What is cached is
    // the ROW SET — the value the `queryActive` call produces —
    // never the merged answer below it. Everything downstream of this
    // point still runs on every call, hit or miss: the overlay parse,
    // the package-aware merge, `hydrateOverlayIntoRegistry`, the
    // MetadataService merge, the disabled-package filter, the nav
    // contributions, the decorations. A hit changes where the rows came
    // from and nothing about what is done with them, so the read-side
    // registry hydration cannot be skipped by one.
    //
    // ⛔ Do NOT move this below the merge. That is precisely the naive
    // shape the trap describes, and it would additionally serve three
    // mutable sources — the SchemaRegistry, the MetadataService and the
    // artifact table — whose changes nothing in this key can observe.
    // See `meta-overlay-cache.ts` for the measured four-source table.
    //
    // ⭐ The epoch reading is taken BEFORE the read, and it is this
    // pre-read value that is stored with the rows. A write landing
    // WHILE this read is in flight therefore moves the epoch past what
    // the entry records, so the entry is already dead when it is
    // written — the safe direction. Reading it afterwards would stamp
    // pre-write rows with a post-write epoch and make that staleness
    // permanent: the clear-then-repopulate-from-a-stale-read failure
    // #11633 §7 pin 2 names.
    const overlayCacheKey: MetaOverlayCacheKey = {
        type: request.type,
        packageId,
    };
    const overlayCacheTtlMs = metaOverlayCacheTtlMs();
    const overlayCacheEpoch = overlayCacheTtlMs > 0 ? readOverlayCacheGeneration(this.engine) : undefined;
    const overlayCacheNow = Date.now();
    const cachedRecords = readMetaOverlayCache(
        this.engine, overlayCacheKey, overlayCacheEpoch, overlayCacheTtlMs, overlayCacheNow,
    );

    let records: any[];
    if (cachedRecords !== undefined) {
        records = cachedRecords as any[];
    } else {
        // [#44842] A caller that finds this read in flight waits for it.
        records = await shareOverlayRead(this.engine, overlayCacheKey, overlayCacheEpoch, async () => {
            const rows = await activeRowsOfBoot.call(this, request, overlayCacheEpoch) ?? await queryActive();
            // ⭐ An EMPTY row set is cached too, and that is the main point
            // rather than an edge case: the empty result is what triggers the
            // alt-type retry above, so "no overlay rows for this type" is the
            // answer whose caching removes BOTH reads. #11633 §1 measured that
            // an app whose objects are all code-authored pays the doubled read
            // on every request; this is the line that stops it.
            writeMetaOverlayCache(
                this.engine, overlayCacheKey, overlayCacheEpoch, rows, overlayCacheTtlMs, overlayCacheNow,
            );
            return rows;
        });
    }
    return records;
}

/**
 * [#43263] Fill the overlay cache for many types with ONE read, before a caller
 * lists them one after another (the diagnostics sweep). Each of those lists
 * reads its type's rows through {@link readActiveOverlayRows}: scoped to the
 * package and unscoped, and each again under the type's other spelling when the
 * first finds nothing. For a sweep of every type that was about 140 statements
 * in series.
 *
 * It only fills the cache. Every list still asks `readActiveOverlayRows` and
 * gets the row set its own read would have returned, so nothing downstream of
 * the rows changes. It fills nothing, and each list reads for itself as before,
 * when the cache is off or this engine cannot license it, when the read fails
 * (the list's own read then classifies the failure), and when a write retired
 * the cache while the read was in flight.
 */
export async function primeActiveOverlayRows(
    this: Pick<StoredOverlayReadHost, 'engine' | 'findEnvironmentRows'>,
    request: { types: readonly string[]; packageId?: string },
): Promise<void> {
    const { packageId } = request;
    const ttlMs = metaOverlayCacheTtlMs();
    const epoch = ttlMs > 0 ? readOverlayCacheGeneration(this.engine) : undefined;
    if (epoch === undefined) return;
    const now = Date.now();
    const missing = (key: MetaOverlayCacheKey) => !hasMetaOverlayCacheEntry(this.engine, key, epoch, ttlMs, now);
    const unscoped = request.types.filter((type) => missing({ type }));
    const scoped = packageId ? request.types.filter((type) => missing({ type, packageId })) : [];
    // One type's read is what the list itself would send.
    if (unscoped.length + scoped.length < 2) return;

    const where: Record<string, unknown> = { state: 'active' };
    // The unscoped rows hold the package's own, so they answer both.
    if (unscoped.length === 0) where.package_id = packageId;
    let rows: any[];
    try {
        rows = await this.findEnvironmentRows('sys_metadata', { where, context: { isSystem: true } });
    } catch {
        return;
    }
    if (readOverlayCacheGeneration(this.engine) !== epoch) return;

    const fill = (types: readonly string[], from: readonly any[], scope: { packageId?: string }) => {
        const byType = new Map<string, any[]>();
        for (const row of from) {
            const type = String(row?.type);
            const held = byType.get(type);
            if (held) held.push(row);
            else byType.set(type, [row]);
        }
        for (const type of types) {
            const alt = otherCollectionSpelling(type);
            const records = byType.get(type) ?? (alt === undefined ? undefined : byType.get(alt)) ?? [];
            writeMetaOverlayCache(this.engine, { type, ...scope }, epoch, records, ttlMs, now);
        }
    };
    fill(unscoped, rows, {});
    if (scoped.length > 0) fill(scoped, rows.filter((row) => row?.package_id === packageId), { packageId });
}

/** The body of `ObjectStackProtocolImplementation#storedOverlayEntries`; the method's docblock there is its contract. */
export function storedOverlayEntries(
    this: Pick<StoredOverlayReadHost, 'convertStoredItem'>,
    request: { type: string },
    records: any[],
): StoredOverlayEntry[] {
    // Parse each overlay body once — replaying the stored-row
    // conversion chain (#3903) so every consumer of this list sees
    // the canonical protocol shape — and surface its persisted
    // software-package binding so the sidebar package filter and
    // provenance classification see overlay rows the way they see
    // registry items.
    return records.flatMap((record) => {
        // [ADR-0168 D4.7] A pair adjustment row whose body cannot be read is
        // listed as unreadable ({@link unreadablePairRowItem}), never a failed
        // read: the boot log tells the administrator to repair or delete it.
        const rowType = String(record.type ?? request.type);
        if (isPairAdjustmentType(rowType)) {
            const reading = readStoredPairRowBody(rowType, record.metadata);
            if (!reading.readable) {
                const recPkg = (record as { package_id?: string | null }).package_id ?? undefined;
                const name = String(record.name);
                return [{
                    name, data: markUnreadablePairRowItem(withRowBinding(unreadablePairRowItem(rowType, name, recPkg, reading.reason), recPkg), reading.reason, reading.names),
                    packageId: recPkg, organizationId: null, type: rowType,
                }];
            }
        }
        const parsed = this.convertStoredItem(
            String(record.type ?? request.type),
            typeof record.metadata === 'string'
                ? JSON.parse(record.metadata)
                : record.metadata,
        ) as any;
        // The stored seam yields no item of this row (ADR-0160 D7: a stored action
        // row of the retired type): nothing is registered or served for it.
        if (parsed === undefined) return [];
        const recPkg = (record as { package_id?: string | null }).package_id ?? undefined;
        // [#28594] The row's package is its COLUMN's, and only the column's: a
        // `_packageId` the stored body carries is not served (dropped when the
        // row is bound to no package, replaced when it is bound to another).
        // The save door already strips a body's stamp (`stripDerivedProvenance`
        // in `protocol.ts`: the server states provenance, a caller never does),
        // but a row at rest can still carry one, and every reader of this list
        // asks an item's owner of `_packageId` — the connector materializer
        // deciding whose root a file ref reads among them. A copy, so a cached
        // row's body is never written.
        // [#28673] The one rule every read of a stored row states its package
        // by: {@link withRowBinding}.
        const data = withRowBinding(parsed, recPkg) as any;
        // [ADR-0131 D6/D7] Every row is the environment's: the family
        // declares no organization column, and the reads that feed this
        // ({@link readActiveOverlayRows}) leave a legacy organization's
        // rows out off the physical column. (The form doors' legacy layer
        // that once needed the row's own scope here is deleted.)
        return [{
            name: String(record.name), data, packageId: recPkg, organizationId: null,
            type: String(record.type ?? request.type),
        }];
    });
}

/** The body of `ObjectStackProtocolImplementation#namesWithOwnStoredRow`; the method's docblock there is its contract. */
export function namesWithOwnStoredRow(records: readonly any[], packageId?: string): ReadonlySet<string> {
    const packages = addressPackages(packageId);
    const names = new Set<string>();
    for (const record of records) {
        if (typeof record?.name !== 'string') continue;
        if (packages.some((pkg) => pkg === undefined || (record?.package_id ?? null) === pkg)) names.add(record.name);
    }
    return names;
}

/** The body of `ObjectStackProtocolImplementation#readItemActiveRows`; the method's docblock there is its contract. */
export async function readItemActiveRows(
    this: Pick<StoredOverlayReadHost, 'engine' | 'findEnvironmentRows'>,
    type: string, name: string, cached = false,
): Promise<StoredOverlayRow[]> {
    const other = otherCollectionSpelling(type);
    const read = async (): Promise<StoredOverlayRow[]> => {
        // [#21911] The explicit system opt-in — see findServedOverlayRow.
        const rows: StoredOverlayRow[] | null | undefined = await this.findEnvironmentRows('sys_metadata', {
            where: { type: other === undefined ? type : { $in: [type, other] }, name, state: 'active' },
            context: { isSystem: true },
        });
        return rows ?? [];
    };
    if (!cached) return read();
    // ⭐ The epoch is read BEFORE the read and stored with its rows, as the
    // list read's is (see `readActiveOverlayRows`): a write landing while
    // this read is in flight leaves the entry dead on arrival.
    const key: MetaOverlayCacheKey = { type, name };
    const ttlMs = metaOverlayCacheTtlMs();
    const epoch = ttlMs > 0 ? readOverlayCacheGeneration(this.engine) : undefined;
    const now = Date.now();
    const hit = readMetaOverlayCache(this.engine, key, epoch, ttlMs, now);
    if (hit !== undefined) return hit as StoredOverlayRow[];
    // [#44842] A caller that finds this read in flight waits for it.
    return shareOverlayRead(this.engine, key, epoch, async () => {
        const rows = await read();
        writeMetaOverlayCache(this.engine, key, epoch, rows, ttlMs, now);
        return rows;
    });
}

/**
 * [#44842] Fill the by-name entries of many items with ONE read, before a caller
 * reads them all at once (the app bundle). {@link readItemActiveRows} asks for
 * one name at a time, so a build sent one statement for each member.
 *
 * As {@link primeActiveOverlayRows}, it only fills the cache: each by-name read
 * still asks for itself and gets the rows its own statement would have returned,
 * both spellings of its type, in the store's order; a name with no row gets the
 * empty set. The statement has the by-name read's own shape. Callers priming the
 * same items at the same time send it once.
 *
 * It fills nothing, and each item reads for itself as before, when the cache is
 * off or this engine cannot license it, when the read fails (the item's own read
 * then reports the failure), and when a write retired the cache while the read
 * was in flight. A type is folded as every `/meta` verb folds it, and a
 * misspelled one is refused the same way.
 */
export async function primeItemActiveRows(
    host: Pick<StoredOverlayReadHost, 'engine' | 'findEnvironmentRows'>,
    request: { items: ReadonlyArray<{ type: string; name: string }> },
): Promise<void> {
    const ttlMs = metaOverlayCacheTtlMs();
    const epoch = ttlMs > 0 ? readOverlayCacheGeneration(host.engine) : undefined;
    if (epoch === undefined) return;
    const now = Date.now();
    const items = request.items.map((request) => canonicalizeMetaRequestType(request));
    const missing = items.filter(({ type, name }) => !hasMetaOverlayCacheEntry(host.engine, { type, name }, epoch, ttlMs, now));
    // One item's read is what the item itself would send.
    if (missing.length < 2) return;

    const spellings = (type: string) => [type, otherCollectionSpelling(type)].filter((spelling) => spelling !== undefined);
    const where = {
        type: { $in: [...new Set(missing.flatMap(({ type }) => spellings(type)))].sort() },
        name: { $in: [...new Set(missing.map(({ name }) => name))].sort() },
        state: 'active',
    };
    try {
        await shareOverlayRead(host.engine, where, epoch, async () => {
            const rows = await host.findEnvironmentRows('sys_metadata', { where, context: { isSystem: true } });
            if (readOverlayCacheGeneration(host.engine) !== epoch) return [];
            const byName = new Map<string, any[]>();
            for (const row of rows) {
                const name = String(row?.name);
                const held = byName.get(name);
                if (held) held.push(row);
                else byName.set(name, [row]);
            }
            for (const { type, name } of missing) {
                const own = (byName.get(name) ?? []).filter((row) => spellings(type).includes(String(row?.type)));
                writeMetaOverlayCache(host.engine, { type, name }, epoch, own, ttlMs, now);
            }
            return [];
        });
    } catch {
        return;
    }
}

/**
 * [#44842] The `version` of an item served from `rows`, the active rows the read
 * already holds ({@link readItemActiveRows}): the token
 * {@link ObjectStackProtocolImplementation.readVersionToken} answers for
 * `request` at `active` with the package-less `binding`, without its statement.
 * An app bundle sent that statement once for each member with a stored row.
 *
 * That statement asks for one row, by the save address (type, name, package,
 * bundle member), and reads its `checksum`. `rows` hold every active row of the
 * item, so the row is among them, and the stamp is the stored head as it is.
 *
 * It asks the store as before
 *   - when `rows` is absent: an authoring read passes none, and its version is
 *     the store's;
 *   - when the overlay cache is off or cannot be licensed for this engine;
 *   - when the address is not known (no package named and no `binding`), or two
 *     rows stand at it, where the store picks one;
 *   - when the row carries no `checksum`: its version is a hash the repository
 *     alone derives (`SysMetadataRepository.servedVersion`). Every save stamps
 *     one.
 *
 * The token is made of the row the read holds, at the save's address, so it is
 * never newer than the rows the body was chosen from. Read on its own, it could
 * be, and a save sending it back would overwrite a change its author never saw.
 * It is still the stored row's where that row is declined and another body is
 * served (an object or a page its package ships), and where the store is asked
 * (above) it can be newer than the body, as before.
 */
export async function servedVersionToken(
    host: Pick<ProtocolHost, 'engine' | 'readVersionToken' | 'receiptVersion'>,
    request: { type: string; name: string; packageId?: string; member?: string },
    binding: string | null | undefined,
    rows: readonly StoredOverlayRow[] | undefined,
): Promise<string | null> {
    const fromStore = () => host.readVersionToken(request, 'active', binding);
    const packageId = request.packageId ?? binding;
    if (rows === undefined || packageId === undefined) return fromStore();
    if (metaOverlayCacheTtlMs() <= 0 || readOverlayCacheGeneration(host.engine) === undefined) return fromStore();
    const type = pluralToSingular(request.type);
    const member = overlayMemberValue(type, request.member);
    const where = {
        type, name: request.name, state: 'active', package_id: packageId,
        ...(member === undefined ? {} : { [OVERLAY_MEMBER_COLUMN]: member }),
    };
    const [row, ...others] = rows.filter((candidate) => rowMatchesOverlayWhere(candidate, where));
    if (row === undefined) return null;
    const { checksum } = row as { checksum?: unknown };
    return others.length > 0 || typeof checksum !== 'string' ? fromStore() : host.receiptVersion(checksum);
}
