// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37500, ruling 7626610023 (A), ADR-0150 D4] A stored row the read-side
 * hydrator laid into a bare slot wearing a package's artifact envelope, built
 * again by the hydrator itself when that package is uninstalled, and again when
 * a package is installed or enabled after that.
 *
 * Why. The registry keeps a bare-slot overlay when the package that shipped the
 * name leaves (`SchemaRegistry#unregisterItemsByPackage`, `orphanedOverlays`),
 * but the entry it keeps was composed at hydration under that package's
 * envelope (`_packageId`, `_packageVersion`, `_provenance: 'package'`, its
 * lock when that bound). Nothing composed it again, so until a restart the
 * uninstalling process served a package-less customization as the gone
 * package's item (`?package=APP` 200, `_env` 409, listed under the app). The
 * entry alone cannot say what the row is: a row bound to the app by its own
 * `package_id` column wears the same `_packageId` (contract review 7632514040,
 * M1). The hydrator can, from the row's body and its binding. So the heal does
 * not edit the entry: it hands the recorded row back to
 * {@link ProtocolHost.hydrateOverlayIntoRegistry}, the composition a restart
 * runs, with the holders served now. A package-less row registers as the
 * environment's own item, a row bound to the gone app keeps that binding, and
 * the row's own lock family is its own again.
 *
 * The bare-slot registration is synchronous in the hydrator (its awaits come
 * after `registerItem`), so a door answering after the uninstall reads the
 * rebuilt entry. A view container's expansions are rebuilt by the hydrator's
 * reconcile. [#41033] An expansion under a name the app shipped (the default
 * list, the form, one of the app's own named lists) wore the gone app's
 * envelope too, which the registry's bare-key artifact fallback read as the
 * app's artifact, so the reconcile skipped the name until the next restart.
 * The heal states each such expansion with no envelope first, as it states the
 * container ({@link layHandedBackExpansions}), so the reconcile lays the
 * restart's entry there.
 *
 * The rebuilt entry that wears no envelope is kept on record, through any
 * later hydration of its row, so an install or enable in the same process that
 * serves a holder again builds it under that holder's envelope, as the next
 * boot would; so is an entry of a row bound to that holder by its own column
 * that wears another package's envelope meanwhile. [#41033] So is the entry of
 * a package-less row the hydrator laid wearing no envelope while a package (a
 * disabled one included) holds its name: a later lending (an enable, the sole-holder heal) is
 * followed, and that package's uninstall hands it back. ⛔ Only an entry the
 * slot still holds as registered: a later write, delete or hydration replaced
 * it and owns the slot.
 *
 * [#42191, #42183] Two steps end each event, so every stored view answers what
 * a restart answers, whichever app came first and in whatever order this
 * process first read the rows. In the event's own turn, a container row that
 * is not handed back gives and takes the names the package shipped
 * ({@link layWithheldExpansions}). Once the hand-backs have settled, the
 * stored view rows are laid once more in the store's own order
 * ({@link relayStoredViews}), which only a read of the store can tell.
 */

import { metaOverlayCacheTtlMs, readOverlayCacheGeneration, retireMetaOverlayCache } from './meta-overlay-cache.js';
import { boundPackageOf, BORROWED_ENVELOPE_DECLINED_TYPES, stateTenantAuthorship, stripDerivedProvenance, withRowBinding } from './protocol-package-bindings.js';
import type { HydrationOptions } from './protocol-package-bindings.js';
import { canonicalMetaType } from './protocol-meta-type-schema.js';
import type { ProtocolHost } from './protocol-host.js';

/** The overlay types ruling 7626610023 (A) names. */
export const LENT_ENVELOPE_TYPES: ReadonlySet<string> = new Set(['view', 'dashboard', 'report', 'translation', 'email_template']);

/** The engine's registry, as this module reads it. */
export interface LentEnvelopeRegistry {
    readonly [member: string]: any;
    getItem?(type: string, name: string, currentPackageId?: string, member?: string): unknown;
    packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined;
    removeRuntimeShadow?(type: string, name: string, member?: string): boolean;
    removeOverlayEntry?(type: string, name: string, member?: string): boolean;
    onPackageUninstalled?(listener: (packageId: string) => void): () => void;
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
    onPackageEnabled?(listener: (packageId: string) => void): () => void;
}

/** The hydrator's host, as this module calls it ({@link LentEnvelopeRow.host}). */
type LentEnvelopeHost = Pick<ProtocolHost, 'anotherPackageShips' | 'expandRuntimeViewContainer' | 'hydrateOverlayIntoRegistry'>
    & Partial<Pick<ProtocolHost, 'engine' | 'environmentId' | 'findEnvironmentRows' | 'readActiveOverlayRows' | 'registryTakesStoredRows' | 'storedOverlayEntries'>>;

/** A row the hydrator registered in a bare slot, and what to hand it back to. */
export interface LentEnvelopeRow {
    /**
     * The hydrator's host. [#41033] It expands a view container as the
     * hydrator's reconcile does ({@link layHandedBackExpansions}). [#42032,
     * contract review 7845757790 N1] The hydrator's own signature names
     * `expandRuntimeViewContainer`, so every host it hands here carries it.
     * [#42183] The members {@link relayStoredViews} reads are optional here
     * because that signature does not name them; the protocol's own host
     * (`protocolHost`) carries every one.
     */
    readonly host: LentEnvelopeHost;
    readonly type: string;
    /** `type`, canonical (`canonicalMetaType`): the name the guards below judge. */
    readonly canonicalType: string;
    readonly name: string;
    readonly member: string | undefined;
    /** The row's body and options, as the hydration was handed them. */
    readonly data: unknown;
    readonly options: HydrationOptions;
    /** The package whose envelope the entry wears; `undefined` once an uninstall left it none. */
    readonly lender: string | undefined;
    /** The entry as registered: the heal touches the slot only while it still holds this object. */
    readonly registered: unknown;
    /**
     * Set when the heal left the name to another package's artifact (R1 of
     * L1-a 7635151645): `registered` is then that artifact as the bare read
     * answers it, and `lender` its package, so that package's uninstall hands
     * the row back again (L1-a 7636542743, R2). [#42032] Set too by the
     * hydrator, for a view row bound to a package under a name another
     * package ships, which it does not register ({@link recordDeclinedViewRow}).
     * A view's declined record is handed back at the uninstall of its row's
     * own package as well: the views the row expands to wear that package's
     * envelope under the names it ships.
     */
    readonly declined?: true;
    /**
     * [#42032, contract review 7866670986 M1] A view container row's: the
     * names its expansion yielded when the hydrator recorded it, so while the
     * package whose envelope it wears was installed (a record the heal keeps
     * after a hand-back carries them on; the next hydration that records the
     * row states them again). An uninstall
     * can move the row to another arm of the expansion (a copy of the gone
     * package's own container on an object another installed package owns
     * expands under its own name once the copy's original is gone), and the
     * names it registered before are then no longer yielded. Read by
     * {@link layHandedBackExpansions} only.
     */
    readonly expanded?: readonly string[];
    /**
     * [#42032, contract review 7878068717 S3] The record of a row saved
     * without a package that held the slot when the heal laid this row, one
     * bound to a package by its own column, over it at an uninstall (the
     * store keeps one row per package for a name, and the row it returns last
     * holds the name). The hydrator's record of this row took that record's
     * place. Handed back where this row's own hand-back gives the slot to a
     * package's artifact (its name shipped again): a restart lays the
     * package-less row there and declines this one. [#42183] The hydrator's
     * own registration of the two rows in store order carries it too
     * ({@link keepLentEnvelope}).
     */
    readonly beneath?: LentEnvelopeRow;
}

interface Records {
    readonly rows: Map<string, LentEnvelopeRow>;
    /** [#42183] The relay the events since the last one asked for ({@link relayStoredViews}); `undefined` for none. */
    due?: { readonly hosts: Set<LentEnvelopeHost>; readonly handBacks: Promise<unknown>[] };
    /** [#42183] Whether a relay is running: it takes up what is due before it ends. */
    relaying?: true;
    /** [#43329] What the stored-row doors said while a relay is asked for or runs; `undefined` for none. */
    notes?: ViewNotes;
    /** [#42183, #43329] Each failure the relays said since one last succeeded: every one of them is said once. */
    relayFailed?: Set<string>;
    /** [#43329] Set once a relay said it used every read it may take, until one settles with fewer. */
    relayCapSaid?: true;
}

/** A stored view row as a door or the relay lays it. */
type ViewRow = Pick<LentEnvelopeRow, 'data' | 'options'>;

/**
 * [#43329] The removals and registrations of stored view rows the hydrator
 * reports here ({@link forgetLentEnvelope}, {@link keepLentEnvelope}) from an
 * event until its relay ends. The overlay cache's generation does not always
 * say when a write became readable: with that cache off there is none to ask,
 * and a delete in a transaction another caller opened moves it before the
 * commit and not again after it ([#44842], `retireOverlayCacheOnRollback`), so
 * the relay's read in between still returns the row. The delete's own heal
 * reports it here once the delete is done, before it takes the entry out.
 */
interface ViewNotes {
    /** The names whose row was removed since the event. */
    readonly removed: Set<string>;
    /** The entry the last registration of a stored row left under each name since the event. */
    readonly laid: Map<string, unknown>;
    /** What came since the running pass began to read, and the rows that read returned. */
    since: {
        readonly removed: Set<string>;
        /** By {@link viewRowKey}. */
        readonly laid: Map<string, ViewRow>;
        readonly read: Map<string, ViewRow>;
    };
}

const notesSinceRead = (): ViewNotes['since'] => ({ removed: new Set(), laid: new Map(), read: new Map() });

/** The store keeps one view row per package for a name. */
const viewRowKey = (name: string, packageId: unknown) => `${name}\u0000${boundPackageOf(packageId) ?? ''}`;

/** Whether two rows of one key state the same view, so laying either lays the other. */
function sameViewRow(one: ViewRow, other: ViewRow | undefined): boolean {
    if (other === undefined) return false;
    const bodyOf = (row: ViewRow) => JSON.stringify(withRowBinding(row.data, row.options.packageId));
    return one.data === other.data || bodyOf(one) === bodyOf(other);
}

/** The reads one event's relay may take: the first, and four more when a write lands meanwhile. */
const VIEW_RELAY_READS = 5;

/** Per registry, the {@link LentEnvelopeRow} of each bare-slot key (`type`, `name`, member). */
const lentEnvelopes = new WeakMap<object, Records>();

const slotKey = (type: string, name: string, member: string | undefined) => `${type}\u0000${name}\u0000${member ?? ''}`;

/**
 * [#42032, contract review 7866670986 S2] The key of a record the hydrator
 * made for a view row it declined ({@link recordDeclinedViewRow}): the slot's
 * key and the row's own binding. Such a row holds no entry of the slot, and
 * the store keeps one row per package for a name, so a row saved without a
 * package can hold the slot beside it. Keyed apart, neither record replaces
 * the other.
 */
const declinedKey = (type: string, name: string, member: string | undefined, packageId: unknown) =>
    `${slotKey(type, name, member)}\u0000declined\u0000${boundPackageOf(packageId) ?? ''}`;

/**
 * [#42032, contract review 7866670986 M1] The names a view container row
 * expands to now, as the hydrator's reconcile expands it
 * ({@link LentEnvelopeRow.expanded}); `undefined` for any other row.
 */
function expansionNamesOf(row: Omit<LentEnvelopeRow, 'lender' | 'registered' | 'declined' | 'expanded'>): readonly string[] | undefined {
    if (row.canonicalType !== 'view') return undefined;
    const names = row.host.expandRuntimeViewContainer(row.type, withRowBinding(row.data, row.options.packageId), row.options)
        .map((item) => String(item.name));
    return names.length > 0 ? names : undefined;
}

/**
 * Record (or, with no `row`, forget) the bare-slot registration the hydrator
 * has just made of `type`/`name`/`member`. A row that wears a package's
 * envelope is recorded. One that wears none (`lender` undefined) takes the
 * place of a record already kept for its slot, so a hydration between an
 * uninstall and the next install does not drop what that install rebuilds
 * (record 7635185023, N4). [#41033] A package-less row is recorded too while
 * a package holds its name ({@link holdsName}, disabled packages included):
 * its one holder was disabled, or two held it, when the hydrator laid it, and a
 * later lending (an enable, an install, the sole-holder heal) is followed
 * ({@link followLentEnvelope}) so that package's uninstall hands it back; a
 * removal's re-lay after {@link forgetLentEnvelope} is recorded again. A
 * package-less row of a name no package holds is not: nothing can lend it an
 * envelope until a package that holds the name is installed, and that
 * install's own hydration of the type (the next list read) lays it. Accepted
 * (contract review 7848699482, N4): the holders count by name, the envelope
 * by member, so an email template of a locale its one holder does not ship is
 * recorded too. It is handed back at each uninstall, install and enable, and
 * laid at once at an install that ships its locale; no uninstall's answer
 * moves. ⛔ Nor is
 * a row bound to a package by its own `package_id` column that wears no
 * envelope (contract review 7845757790, S1): the registry counts the row's own
 * binding among the name's holders, so asked here it would record every such
 * row, and hand each back, and lift it at an install that ships its name,
 * where `main` leaves it until the next restart. The uninstall heal records
 * what it rebuilt itself. The first record for a registry subscribes the heal
 * to its uninstalls, installs and enables.
 */
export function recordLentEnvelope(
    registry: LentEnvelopeRegistry,
    type: string,
    name: string,
    member: string | undefined,
    row: LentEnvelopeRow | undefined,
): void {
    keepLentEnvelope(registry, slotKey(type, name, member), name, row);
}

/** {@link recordLentEnvelope} under `key`: the slot's own key, or a declined row's ({@link declinedKey}). */
function keepLentEnvelope(registry: LentEnvelopeRegistry, key: string, name: string, row: LentEnvelopeRow | undefined): void {
    let records = lentEnvelopes.get(registry);
    if (row === undefined) {
        records?.rows.delete(key);
        return;
    }
    if (records?.notes !== undefined && row.canonicalType === 'view') noteViewRowLaid(records.notes, row);
    if (row.lender === undefined && !records?.rows.has(key)
        && (boundPackageOf(row.options.packageId) !== undefined || !holdsName(registry, row.canonicalType, name))) return;
    if (records === undefined) {
        if (typeof registry.onPackageUninstalled !== 'function') return;
        const created: Records = { rows: new Map() };
        records = created;
        lentEnvelopes.set(registry, created);
        registry.onPackageUninstalled((packageId) => healLentEnvelopes(registry, created, packageId));
        const serve = (packageId: string) => healLentEnvelopes(registry, created, undefined, packageId);
        registry.onPackageInstalled?.(serve);
        registry.onPackageEnabled?.(serve);
    }
    // [#42183] A bound view row laid over the record of a package-less row
    // carries that record, as a hand-back's does, for a hydration in store
    // order (a list read's, {@link relayStoredViews}'s) lays both every time:
    // the install that gives the slot to a package's artifact lays the
    // package-less row there in its own turn.
    const sitting = row.canonicalType === 'view' && row.beneath === undefined && boundPackageOf(row.options.packageId) !== undefined
        ? records.rows.get(key) : undefined;
    const beneath = sitting === undefined || sitting.declined === true ? row.beneath
        : boundPackageOf(sitting.options.packageId) === undefined ? sitting : sitting.beneath;
    records.rows.set(key, { ...row, expanded: expansionNamesOf(row), ...(beneath === undefined ? {} : { beneath }) });
}

/** [#43329] {@link ViewNotes}: a stored view row was registered, or (`declined`) left to another package's artifact. */
function noteViewRowLaid(notes: ViewNotes, row: LentEnvelopeRow): void {
    if (row.declined !== true) notes.laid.set(row.name, row.registered);
    const key = viewRowKey(row.name, row.options.packageId);
    // The running pass's own registration is no news to it.
    if (notes.since.read.get(key)?.data !== row.data) notes.since.laid.set(key, row);
}

/**
 * [#42032, contract review 7845757790 M1] The hydrator's #22057 arm: a view
 * row bound to a package by its own column, under a name another package
 * ships, is not registered there, and only its expansions are laid (each
 * under its own name, by the reconcile). It is recorded as the heal records a
 * row it left to another package's artifact (`declined`): `registered` is
 * what the bare read answers now and `lender` that entry's package, so that
 * package's uninstall hands the row back. The uninstall of the row's own
 * package hands it back too ({@link healLentEnvelopes}): a container's
 * expansions under the names that package ships wear its envelope, which the
 * registry's bare-key artifact fallback read as that package's artifact after
 * it left, so the reconcile laid them again as its own until the next
 * restart. A view stored under one of those names bound to a package that
 * does not ship it now (contract review 7850829343, N9) is the same arm: the
 * uninstall of the package whose artifact answers the name hands it back, and
 * it is laid as a restart lays it. No record is made where the bare read
 * answers no package's entry ({@link recordLentEnvelope}'s S1 rule): the arm
 * then stays as `main` left it, laid at the next list read of views.
 *
 * [contract review 7866670986] The record is kept under the row's own key
 * ({@link declinedKey}, S2), so it never takes the place of the record of a
 * row that holds the slot, and a hand-back on the declined arm lifts nothing
 * for it (S1): it holds no entry of its own row.
 */
export function recordDeclinedViewRow(registry: LentEnvelopeRegistry, row: Omit<LentEnvelopeRow, 'lender' | 'registered' | 'declined' | 'expanded'>): void {
    const registered = typeof registry.getItem === 'function' ? registry.getItem(row.type, row.name, undefined, row.member) : undefined;
    const entry = registered as { _packageId?: unknown; _provenance?: unknown } | undefined;
    const lender = entry?._provenance === 'package' && typeof entry._packageId === 'string' ? entry._packageId : undefined;
    keepLentEnvelope(registry, declinedKey(row.type, row.name, row.member, row.options.packageId), row.name,
        { ...row, lender, registered, declined: true });
}

/**
 * [#41033] Whether any package holds `name` of `canonicalType`, a disabled one
 * included: the holder set the hydrator itself judges a package-less row by
 * (`packageScopedHoldersOf` over every package). One registry scan of the
 * type's keys, asked only for a package-less row laid with no envelope and no
 * record.
 */
function holdsName(registry: LentEnvelopeRegistry, canonicalType: string, name: string): boolean {
    if (typeof registry.packageScopedHoldersOf !== 'function') return false;
    return (registry.packageScopedHoldersOf(canonicalType, name, null, { includeDisabledPackages: true }) ?? []).length > 0;
}

/**
 * [#38754] Another heal (the sole-holder heal at an install or enable) built
 * the entry of a recorded slot again outside the hydrator: the record follows
 * it, so the slot is still the record's, and names the envelope the new entry
 * wears (`undefined` for none). No record, nothing to follow.
 */
export function followLentEnvelope(registry: unknown, type: string, name: string, member: string | undefined, registered: unknown): void {
    const records = registry && typeof registry === 'object' ? lentEnvelopes.get(registry) : undefined;
    const key = slotKey(type, name, member);
    const row = records?.rows.get(key);
    if (row === undefined) return;
    const entry = registered as { _packageId?: unknown; _provenance?: unknown };
    const lender = entry._provenance === 'package' && typeof entry._packageId === 'string' ? entry._packageId : undefined;
    records!.rows.set(key, { ...row, lender, registered, declined: undefined });
}

/**
 * Forget every record of the stored row `type`/`name` (one `member`, or all
 * when none is named; the removal heal names the member its walk reads, the
 * canonical one for a removal that named none, so another member's record
 * stays, record 7640265747 S8): its env-wide row was removed, and what remains is laid
 * in again from the store by the removal's own heal. A record kept for a row
 * left to another package's artifact holds no entry of the row the removal
 * could lift, so without this that package's uninstall laid the deleted row
 * in again from memory (record 7638356194, S7).
 */
export function forgetLentEnvelope(registry: unknown, canonicalType: string, name: string, member?: string): void {
    const records = registry && typeof registry === 'object' ? lentEnvelopes.get(registry) : undefined;
    if (records === undefined) return;
    // [#43329] …and a relay that read the row does not lay it.
    if (records.notes !== undefined && canonicalType === 'view') {
        records.notes.removed.add(name);
        records.notes.since.removed.add(name);
        for (const [key, row] of records.notes.since.laid) {
            if ((row.data as { name?: unknown }).name === name) records.notes.since.laid.delete(key);
        }
    }
    for (const [key, row] of [...records.rows]) {
        if (row.canonicalType === canonicalType && row.name === name && (member === undefined || row.member === member)) records.rows.delete(key);
    }
}

/**
 * `left` is the package an uninstall took away: each recorded entry wearing
 * its envelope is handed back to the hydrator. With no `left` (an install or
 * an enable of `served`), each entry an uninstall left wearing none is handed
 * back, so a holder served again lends it its envelope, and so is each entry
 * of a row bound to `served` by its own column that wears another package's
 * envelope (a translation's, borrowed while `served` was gone): a boot with
 * `served` installed lends it `served`'s own.
 */
function healLentEnvelopes(registry: LentEnvelopeRegistry, records: Records, left: string | undefined, served?: string): void {
    // At an uninstall, too, each kept entry wearing no envelope: with a
    // holder gone, a restart may lay it under the one holder left (two
    // holders served, #38754's install heal took the envelope off).
    // [#42032] …and a view row's declined record at the uninstall of the
    // row's own package ({@link recordDeclinedViewRow}).
    const handedBack = (row: LentEnvelopeRow) => (left !== undefined
        ? row.lender === left || row.lender === undefined
            || (row.declined === true && row.canonicalType === 'view' && boundPackageOf(row.options.packageId) === left)
        : row.lender === undefined || (served !== undefined && row.lender !== served && boundPackageOf(row.options.packageId) === served));
    // [#42183] The view rows' hosts, read before any record is dropped, for
    // the relay that ends the event.
    const viewHosts = new Set([...records.rows.values()].filter((row) => row.canonicalType === 'view').map((row) => row.host));
    const handBacks: Promise<unknown>[] = [];
    // [#42032, contract review 7848699482 N7] Whether each record still holds
    // its slot is read once, before any row is handed back. A container's
    // hand-back registers its expansions, and at an install (no pre-lay, the
    // reconcile lays each name the served package ships under its envelope)
    // one of them can be the slot of a view item stored under that name,
    // whose record comes later in this walk. Read after it, the item's record
    // no longer held the slot and was dropped, so the member stood where a
    // restart, hydrating the rows in the same order, answers the item, until
    // the next list read of views. Read before, each row is handed back in
    // the order the store first read them, and the last one laid holds the
    // name, as at a restart.
    const holding = new Set<string>();
    if (typeof registry.getItem === 'function') {
        for (const [key, row] of records.rows) {
            if (handedBack(row) && stillHolds(registry.getItem(row.type, row.name, undefined, row.member), row)) holding.add(key);
        }
    }
    for (const [key, row] of [...records.rows]) {
        if (!handedBack(row)) continue;
        if (!holding.has(key)) {
            records.rows.delete(key);
            continue;
        }
        records.rows.delete(key);
        // At an uninstall, the entry the package lent its envelope reads as
        // that package's artifact to the hydrator's own lookup (the registry's
        // bare-key artifact fallback takes a plain-key entry that is not
        // tenant-authored), so it would lend the envelope again. The row is
        // registered first as the hydrator states it with no envelope, its own
        // binding and lock included; the hydrator then composes it for the
        // holders served now.
        // Two arms decide `declined` below. [#22057] A view row bound to a
        // package under a name another package ships: the hydrator does not
        // register one there, and the reads answer it from its row.
        const bound = row.canonicalType === 'view' ? boundPackageOf(row.options.packageId) : undefined;
        // [#29600] …nor a dashboard, report or email-template row bound to the
        // gone package under a name another package ships: with its own
        // package's artifact gone, the hydrator declines the envelope the
        // lookup borrows (`declinesBorrowedEnvelope`) and registers
        // nothing. A #4624 bare entry of a name two packages ship is not this
        // case: one of the two was the package that left.
        const borrowedFrom = BORROWED_ENVELOPE_DECLINED_TYPES.has(row.canonicalType) ? boundPackageOf(row.options.packageId) : undefined;
        const declined = (bound !== undefined && row.host.anotherPackageShips(row.type, row.name, bound))
            || (borrowedFrom !== undefined && row.host.anotherPackageShips(row.type, row.name, borrowedFrom));
        // Either way a restart leaves the bare slot to the other package's
        // artifact, so the entry the gone package lent is lifted off it
        // (`removeRuntimeShadow`, which lifts only where an artifact takes its
        // place) and nothing is registered in its stead (L1-a 7635151645, R1).
        // At an install or enable too: an entry the heal left in the slot
        // gives way to the served package's artifact as a boot with it would
        // (record 7638356194, S6); where the hydrator then does not decline
        // (the row's own package is back), it lays the row again at once.
        // ⛔ Only the entry the record itself laid, while the slot still
        // answers it (contract review 7866670986, S1). A declined record
        // holds no entry of its own row, and an entry an earlier hand-back of
        // this walk laid (a kept container's list, under the served
        // package's envelope) is another row's: the slot's entry is then the
        // one a restart with the same packages answers there.
        const slot = slotKey(row.type, row.name, row.member);
        let lifted = false;
        let under: LentEnvelopeRow | undefined;
        if (declined) {
            if (row.declined !== true && registry.getItem?.(row.type, row.name, undefined, row.member) === row.registered) {
                registry.removeRuntimeShadow?.(row.type, row.name, row.member);
                lifted = true;
            }
        } else if (left !== undefined) {
            // [#42032, contract review 7878068717 S3] A row bound to a package
            // laid over the record of a package-less row that holds the slot:
            // that record is carried on the bound row's ({@link LentEnvelopeRow.beneath}).
            const sitting = key === slot ? undefined : records.rows.get(slot);
            if (sitting !== undefined && sitting.declined !== true && boundPackageOf(sitting.options.packageId) === undefined
                && boundPackageOf(row.options.packageId) !== undefined
                && stillHolds(registry.getItem?.(row.type, row.name, undefined, row.member), sitting)) under = sitting;
            registry.registerItem(row.type, stateTenantAuthorship(withRowBinding(row.data, row.options.packageId)), 'name');
        }
        // [#41033] …and so is each expansion of a view container that the
        // package lent its envelope, for the same reason. [#42032] On the
        // declined arm too: the row is left to the other package's artifact,
        // but each expansion under a name only `left` shipped still wore
        // `left`'s envelope, and the reconcile, expanding the row as before,
        // read it as `left`'s artifact. A name the other package ships stays
        // that package's ({@link layHandedBackExpansions}).
        if (left !== undefined) layHandedBackExpansions(registry, records, row, left);
        // [#41033, record 7845757790 N3] What the slot answers once the
        // hydration failed, said as it is: at an uninstall the row (and a
        // container's expansions under the gone package's names) was already
        // stated with no envelope above, and a declined row's name was left
        // to the other package's artifact.
        const until = declined
            ? 'its name is left to the item another package ships'
            : left !== undefined
                ? `it answers as its row states it, without the envelope of package '${left}'`
                : 'it answers as it did before';
        // [#42032, contract review 7878068717 S3] …and, where the slot gave
        // the row's own entry to a package's artifact, the package-less row
        // the record carried ({@link LentEnvelopeRow.beneath}): the next boot
        // lays it there before it declines this one. [#39769] In that order
        // here too: a declined container row still lays its expansions, and of
        // a view name both rows expand to, the row laid last holds it.
        const handedOver: readonly LentEnvelopeRow[] = lifted && row.beneath !== undefined ? [row.beneath, row] : [row];
        for (const laid of handedOver) {
            let hydration: Promise<boolean>;
            try {
                hydration = laid.host.hydrateOverlayIntoRegistry(laid.type, laid.data, laid.options);
            } catch (err) {
                hydration = Promise.reject(err);
            }
            handBacks.push(hydration.catch((err: unknown) => {
                console.warn(
                    `[Metadata] the stored ${laid.type} '${laid.name}' could not be laid into the registry again after `
                        + `${left === undefined ? 'an install or enable' : `package '${left}' was uninstalled`} `
                        + `(${(err as Error)?.message ?? err}); ${laid === row ? until : 'it answers the item the package ships'} until the next restart.`,
                );
            }));
        }
        // [#42032, contract review 7878068717 S3] The hydrator's record of the
        // row it just laid over `under` took the place of `under`'s record:
        // the row's record carries it, so the door that gives the slot to a
        // package's artifact again lays it, as a restart does.
        if (under !== undefined) {
            const recorded = records.rows.get(slot);
            if (recorded !== undefined && recorded !== under && recordsRow(recorded, row, registry.getItem?.(row.type, row.name, undefined, row.member))) {
                records.rows.set(slot, { ...recorded, beneath: under });
            }
        }
        // The bare-slot registration above ran before the hydrator's first
        // await. Wearing an envelope, the hydrator recorded it itself; wearing
        // none, or declined and answered by another package's artifact, it is
        // kept here for the install or enable that serves a holder again.
        const rebuilt = registry.getItem?.(row.type, row.name, undefined, row.member);
        // [#42032, contract review 7878068717 N4] Nor where the hydrator's
        // record of the row sits under the slot's key and this is a declined
        // row's key: it would keep a second record of the row.
        const slotRecord = key === slot ? undefined : records.rows.get(slot);
        if (!records.rows.has(key) && rebuilt !== undefined && !(slotRecord !== undefined && recordsRow(slotRecord, row, rebuilt))) {
            // The package the kept entry names: the artifact a declined row's
            // name is left to, or, where the hydrator did not get to record an
            // entry wearing an envelope (it threw), that envelope's package
            // (record 7638015610, N7), so that package's uninstall hands the
            // row back.
            // ⛔ Only a package's artifact (or envelope) names a lender: the
            // row's own entry carries its column binding as `_packageId`, and
            // read as a lender it kept that package's reinstall from handing
            // the row back (record 7638356194, S6).
            const entry = rebuilt as { _packageId?: unknown; _provenance?: unknown };
            const lentBy = entry._provenance === 'package' && typeof entry._packageId === 'string' ? entry._packageId : undefined;
            records.rows.set(key, lentBy !== undefined
                ? { ...row, lender: lentBy, registered: rebuilt, declined: declined ? true : undefined }
                : { ...row, lender: undefined, registered: rebuilt, declined: undefined });
        }
    }
    if (viewHosts.size === 0) return;
    layWithheldExpansions(registry, records, left !== undefined);
    requestViewRelay(registry, records, viewHosts, handBacks);
}

/**
 * [#42191] In the event's own turn, the names of each view container row on
 * record that the package's coming or going gives to the row or takes from it.
 * A package-less row overlays the container of the package installed FIRST, so
 * its record names that package, and the install or uninstall of a second one
 * that ships the same container name does not hand the row back. Its lists and
 * forms under the names the second package ships then stayed as they were: at
 * the uninstall (`gone`) unanswered, since the hydrator had skipped them, and
 * at the install the row's own, over the package's.
 *
 * ⛔ Never a slot another row or package answers. At an uninstall only a name
 * nothing answers is laid, as the reconcile lays it: not one another package
 * ships. At an install or enable only the row's own entry (stamped with the
 * container's package, held by no other record) is lifted, and only where
 * another package's artifact takes its place (`removeRuntimeShadow`). A name
 * several stored rows contest, and a row of no package, wait for
 * {@link relayStoredViews}, which also puts what is laid here on the
 * reconcile's record.
 */
function layWithheldExpansions(registry: LentEnvelopeRegistry, records: Records, gone: boolean): void {
    if (typeof registry.getItem !== 'function') return;
    for (const row of [...records.rows.values()]) {
        if (row.canonicalType !== 'view' || row.expanded === undefined) continue;
        if (!stillHolds(registry.getItem(row.type, row.name, undefined, row.member), row)) continue;
        for (const item of row.host.expandRuntimeViewContainer(row.type, withRowBinding(row.data, row.options.packageId), { ...row.options, tenantAuthored: true })) {
            const name = String(item.name);
            const sitting = registry.getItem(row.type, name) as { _packageId?: unknown } | undefined;
            const taken = row.host.anotherPackageShips(row.type, name, item._packageId);
            if (gone) {
                if (sitting === undefined && !taken) registry.registerItem(row.type, item, 'name');
            } else if (taken && item._packageId !== undefined && sitting?._packageId === item._packageId
                && !anotherRecordHolds(registry, records, row, name)) {
                registry.removeRuntimeShadow?.(row.type, name);
            }
        }
    }
}

/**
 * [#42183] Ask for one relay ({@link relayStoredViews}) after this event.
 * Events of one turn (an artifact's packages, a boot's) share it, and an event
 * that lands while one runs is served by another pass after it.
 */
function requestViewRelay(registry: LentEnvelopeRegistry, records: Records, hosts: ReadonlySet<LentEnvelopeHost>, handBacks: readonly Promise<unknown>[]): void {
    const due = records.due ??= { hosts: new Set(), handBacks: [] };
    for (const host of hosts) due.hosts.add(host);
    due.handBacks.push(...handBacks);
    if (records.relaying) return;
    records.relaying = true;
    records.notes = { removed: new Set(), laid: new Map(), since: notesSinceRead() };
    void (async () => {
        try {
            // The rest of the event's turn first: what else it installs or
            // uninstalls is served by the same read.
            await Promise.resolve();
            for (let next = records.due; next !== undefined; next = records.due) {
                records.due = undefined;
                // The hand-backs' own walks first: one still to retire a name
                // must not take away the entry the relay lays there.
                await Promise.all(next.handBacks);
                for (const host of next.hosts) await relayStoredViews(registry, records, host);
            }
        } finally {
            records.relaying = undefined;
            records.notes = undefined;
        }
    })();
}

/**
 * [#42183] The stored view rows in the order this kernel's restart lays them.
 * No query here is ordered, so the order is the query's own: a SQL store
 * answers a read by type along its overlay index (by name) and a read of every
 * active row in another order. A kernel whose list read hydrates is laid last
 * by that read, so its rows are the list door's own cached read. A kernel with
 * an environment is laid by its boot alone (`loadMetaFromDb`), so the relay
 * asks the boot's very query, every active row, and keeps the views.
 */
async function storedViewsInRestartOrder(host: LentEnvelopeHost): Promise<any[]> {
    if (host.environmentId === undefined) return await host.readActiveOverlayRows?.({ type: 'view' }) ?? [];
    const rows = await host.findEnvironmentRows?.('sys_metadata', { where: { state: 'active' }, context: { isSystem: true } }) ?? [];
    return rows.filter((row) => canonicalMetaType(String(row?.type)) === 'view');
}

/**
 * [#42183] Lay the stored view rows into the registry again in the order a
 * restart lays them ({@link storedViewsInRestartOrder}). Several stored views
 * can contest one name (a container's list and a view stored under that list's
 * name) and the one laid last holds it. The heal hands back only the rows the
 * package lent an envelope, in the order this process first read them, so the
 * name could answer another of them. On a kernel with an environment no list
 * read hydrates the registry, so that stood until the next restart.
 *
 * One `sys_metadata` read per event while no view is written meanwhile, and
 * none where no view is on record. ⛔ A row read before a write is not laid
 * after it: on a kernel with an environment a deleted view would stand again,
 * and a saved one give way to its old body, until the next restart. So a pass
 * ({@link layStoredViews}) that a write overtakes stops and another reads
 * again, {@link VIEW_RELAY_READS} reads at most for one event.
 *
 * [#43329] The last of them lays every row it read, each as the doors reported
 * it since: a row removed is left out, a row saved is laid with its new body.
 * So a deleted view does not stand at the cap either. What can differ from a
 * restart there is which of several stored views holds a name they share, and
 * a row written to the store past the metadata doors, which report nothing.
 * It is said once, until a relay settles with fewer reads.
 *
 * A read that fails ends the relay and leaves what the event's own turn laid.
 */
async function relayStoredViews(registry: LentEnvelopeRegistry, records: Records, host: LentEnvelopeHost): Promise<void> {
    for (let read = 1; !await layStoredViews(registry, records, host, read === VIEW_RELAY_READS); read += 1) {
        // An event that landed meanwhile asked for a relay of its own.
        if (records.due !== undefined) {
            records.due.hosts.add(host);
            return;
        }
        if (read === VIEW_RELAY_READS) {
            if (records.relayCapSaid !== true) {
                console.error(
                    `[Metadata] after a package was installed, enabled or uninstalled, the stored views were read ${VIEW_RELAY_READS} times and `
                        + 'metadata was written during every read, so they are not read again. A view name that several stored views share '
                        + 'may answer another of them while everything looks healthy. Restart the server once the metadata writes have ended.',
                );
            }
            records.relayCapSaid = true;
            return;
        }
        // Where another caller opened the transaction, no commit retires the
        // overlay cache: the rows it holds may have been read ahead of the
        // commit of the write that stopped the pass, under the generation that
        // write had already moved.
        retireMetaOverlayCache(host.engine);
    }
    records.relayCapSaid = undefined;
}

/**
 * [#42183, #43329] One pass of {@link relayStoredViews}: read the stored views
 * and lay them. `false` when a view was written since the read began, asked
 * before each row and after the last one: the overlay cache's generation moved
 * (with that cache off there is none to ask), or a door reported a removal or
 * another body ({@link ViewNotes}). The pass stops there unless it is the
 * `last` one.
 *
 * A pass that fails is no reason to read again. Each failure is said once,
 * however they alternate, until a pass succeeds.
 */
async function layStoredViews(registry: LentEnvelopeRegistry, records: Records, host: LentEnvelopeHost, last: boolean): Promise<boolean> {
    let failure: { readonly at: string; readonly fix: string; readonly error: unknown } | undefined;
    let settled = true;
    try {
        if (!host.registryTakesStoredRows?.() || host.storedOverlayEntries === undefined) return true;
        const generation = () => (metaOverlayCacheTtlMs() > 0 ? readOverlayCacheGeneration(host.engine) : undefined);
        const readAt = generation();
        const notes = records.notes!;
        const since = notes.since = notesSinceRead();
        const overtaken = () => {
            for (const [key, row] of since.laid) if (sameViewRow(row, since.read.get(key))) since.laid.delete(key);
            return generation() !== readAt || since.removed.size > 0 || since.laid.size > 0;
        };
        const rows: ViewRow[] = [];
        const unreadable = (stored: any, error: unknown) => {
            failure ??= {
                at: `the stored view '${String(stored?.name)}' could not be laid`,
                fix: 'Repair or delete that stored view, then restart the server.',
                error,
            };
        };
        // Row by row, as the boot reads them: one unreadable row does not
        // keep the others from their order.
        for (const stored of await storedViewsInRestartOrder(host)) {
            try {
                for (const { data, packageId, organizationId } of host.storedOverlayEntries({ type: 'view' }, [stored])) {
                    rows.push({ data, options: { packageId, organizationId } });
                }
            } catch (error) {
                unreadable(stored, error);
            }
        }
        const nameOf = (row: ViewRow) => String((row.data as { name?: unknown } | undefined)?.name);
        const lay = async (row: ViewRow) => {
            try {
                await host.hydrateOverlayIntoRegistry('view', row.data, row.options);
            } catch (error) {
                unreadable({ name: nameOf(row) }, error);
            }
        };
        for (const row of rows) since.read.set(viewRowKey(nameOf(row), row.options.packageId), row);
        for (const row of rows) {
            if (!last && overtaken()) return false;
            const name = nameOf(row);
            // Only the last pass gets here with something reported.
            const now = since.laid.get(viewRowKey(name, row.options.packageId)) ?? (since.removed.has(name) ? undefined : row);
            if (now !== undefined) await lay(now);
        }
        settled = !overtaken();
        if (!settled && !last) return false;
        // A view first saved since the read: a row laid after it can share its name.
        for (const [key, row] of [...since.laid]) if (!since.read.has(key) && since.laid.get(key) === row) await lay(row);
        retireRemovedViews(registry, records, notes);
    } catch (error) {
        failure = { at: 'the stored views could not be read', fix: 'Check that the metadata store answers, then restart the server.', error };
    }
    if (failure === undefined) {
        records.relayFailed = undefined;
        return settled;
    }
    const said = records.relayFailed ??= new Set();
    if (!said.has(failure.at)) {
        console.error(
            `[Metadata] after a package was installed, enabled or uninstalled, ${failure.at} into the registry again `
                + `(${(failure.error as Error)?.message ?? failure.error}). A view name that several stored views share, or that a package shipped, `
                + `may answer another of them while everything looks healthy. ${failure.fix}`,
        );
    }
    said.add(failure.at);
    return settled;
}

/**
 * [#43329] The names removed since the event of which the pass that ends the
 * relay read no row. A container that no longer lays one of its names has that
 * name healed from the store (the reconcile's walk), and a delete that commits
 * while the walk reads is overtaken by it: the walk registers the row it read
 * after the delete took the entry out. ⛔ Only an entry a stored row's
 * registration left there since the event, and that no later one replaced: a
 * container's list, a package's artifact and a baseline are none.
 */
function retireRemovedViews(registry: LentEnvelopeRegistry, records: Records, notes: ViewNotes): void {
    const stored = new Set([...notes.since.read.values(), ...notes.since.laid.values()].map((row) => (row.data as { name?: unknown }).name));
    for (const name of notes.removed) {
        if (stored.has(name)) continue;
        for (const [key, row] of [...records.rows]) if (row.canonicalType === 'view' && row.name === name) records.rows.delete(key);
        const sitting = registry.getItem?.('view', name);
        if (sitting === undefined || sitting !== notes.laid.get(name)) continue;
        if (!registry.removeRuntimeShadow?.('view', name)) registry.removeOverlayEntry?.('view', name);
    }
}

/**
 * Whether `recorded` is the hydrator's record of `row`'s stored row: the same
 * binding (the store keeps one row per package for a name) and the entry the
 * slot answers now.
 */
function recordsRow(recorded: LentEnvelopeRow, row: LentEnvelopeRow, current: unknown): boolean {
    return recorded.registered === current && boundPackageOf(recorded.options.packageId) === boundPackageOf(row.options.packageId);
}

/**
 * [#41033] At `left`'s uninstall, each item a handed-back view container row
 * expands to (as the hydrator's reconcile expands it, `tenantAuthored`) whose
 * bare entry still wears `left`'s envelope is registered first as the row
 * states it, tenant-authored. The registry's bare-key artifact fallback read
 * that entry as `left`'s artifact, so the reconcile judged the name shipped by
 * another package and skipped it, and its walk could not retire an entry that
 * reads as code: the gone package's envelope stayed on the container's default
 * list, its form and its named lists under names the package shipped, until
 * the next restart. With the entry tenant-authored the reconcile reads no
 * artifact there and lays the restart's entry, synchronously, in the same
 * hydration.
 *
 * ⛔ Not a name another installed package ships: the reconcile skips it, as
 * after a restart, and its walk leaves the name to that package's artifact.
 * `left` is asked as the name's own package, so the entry `left` lent is no
 * other package's artifact. ⛔ The reconcile's record is not read here: the
 * names come from the row's own expansion.
 *
 * ⛔ Nor a name whose slot another record of this registry still holds
 * (contract review 7845757790, S2): a view item stored under the list's own
 * name (`account.all_accounts`, the by-name override) beside the container is
 * that record's to hand back, in its own turn of the heal, and a restart
 * answers that item there. Stated here it was overwritten by the container's
 * member, and its record, no longer holding the slot, was dropped.
 *
 * [#42032, contract review 7845757790 M1] A container row bound to `left` by
 * its own column under a container name another installed package ships is
 * reached too, on the `declined` arm: the hydrator records it
 * ({@link recordDeclinedViewRow}) when that package was installed before the
 * first list read, and the heal keeps the record of the row it laid when it
 * was installed after it.
 */
function layHandedBackExpansions(registry: LentEnvelopeRegistry, records: Records, row: LentEnvelopeRow, left: string): void {
    if (row.canonicalType !== 'view') return;
    // The guards, for one expanded `name`: its bare entry wears `left`'s
    // envelope, no other installed package ships it, and no other record
    // still holds its slot.
    const wearsLeftEnvelope = (name: string): boolean => {
        const sitting = registry.getItem?.(row.type, name) as { _packageId?: unknown; _provenance?: unknown } | undefined;
        if (sitting?._provenance !== 'package' || sitting._packageId !== left) return false;
        if (row.host.anotherPackageShips(row.type, name, left)) return false;
        return !anotherRecordHolds(registry, records, row, name);
    };
    const container = withRowBinding(row.data, row.options.packageId);
    const laid = new Set<string>();
    for (const item of row.host.expandRuntimeViewContainer(row.type, container, { ...row.options, tenantAuthored: true })) {
        const name = String(item.name);
        laid.add(name);
        if (!wearsLeftEnvelope(name)) continue;
        registry.registerItem(row.type, stateTenantAuthorship(item), 'name');
    }
    // [#42032, contract review 7866670986 M1] …and each name the row expanded
    // to while `left` was installed that it does not expand to now. A copy of
    // `left`'s own container on an object another installed package owns
    // took the loaders' names (`<object>.<key>`); with `left` gone the lookup
    // of its container answers the other package's, or none, and the row
    // expands under its own name, as after a restart, which registers nothing
    // at the old names. The reconcile heals each of them through the delete's
    // walk, which retires no entry that reads as code: wearing `left`'s
    // envelope, the old names kept it until the next restart. Each is stated
    // as the row's own, tenant-authored and with no envelope, so the walk
    // retires it once its reads return.
    for (const name of row.expanded ?? []) {
        if (laid.has(name) || !wearsLeftEnvelope(name)) continue;
        const sitting = registry.getItem?.(row.type, name);
        registry.registerItem(row.type, stateTenantAuthorship(withRowBinding(stripDerivedProvenance(sitting), row.options.packageId)), 'name');
    }
}

/**
 * [#41033, contract review 7845757790 S2] Whether a record other than `row`'s
 * (its own was taken off before the hand-back) still holds the bare slot of
 * `name` of `row`'s type, as {@link stillHolds} judges it.
 *
 * ⛔ Not a record the heal left to another package's artifact (`declined`,
 * contract review 7848699482 S3): it holds no entry of its own row, and
 * {@link stillHolds} answers true for any package's entry in the slot, the
 * gone package's member laid there since included. Counted, the name kept
 * `left`'s envelope until the next restart: the reconcile read it as `left`'s
 * artifact, and the declined row's own turn, reading the same entry, laid
 * nothing. A name left to another installed package's item is already
 * skipped by the two checks above the call.
 */
function anotherRecordHolds(registry: LentEnvelopeRegistry, records: Records, row: LentEnvelopeRow, name: string): boolean {
    for (const other of records.rows.values()) {
        if (other === row || other.declined === true || other.canonicalType !== row.canonicalType || other.name !== name) continue;
        if (stillHolds(registry.getItem?.(other.type, other.name, undefined, other.member), other)) return true;
    }
    return false;
}

/**
 * The slot is still the record's: it answers the entry the record registered,
 * or, for a row the heal left to another package's artifact, a package's
 * artifact or nothing (that package's uninstall takes its artifact before the
 * notice, and an install may lay another). An entry written there since (a
 * save's write-through, tenant-authored) is not the record's.
 */
function stillHolds(current: unknown, row: LentEnvelopeRow): boolean {
    if (current === row.registered) return true;
    if (row.declined !== true) return false;
    if (current === undefined) return true;
    const entry = current as { _packageId?: unknown; _provenance?: unknown };
    return typeof entry._packageId === 'string' && entry._provenance === 'package';
}
