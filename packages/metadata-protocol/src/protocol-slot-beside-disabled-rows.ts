// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3] What the registry's bare slot answers while the stored row in
 * it is a disabled package's and an enabled package ships the name in code.
 *
 * A type the registry does not read by package keeps ONE bare slot per name,
 * and the slot answers before the shipped item (ADR-0005). The hydration puts
 * every stored row it registers there, the row loaded last staying, and lays
 * the shipped artifact's envelope over it. So the row of a package that does
 * not ship the name is stamped with the enabled shipper's `_packageId`, and no
 * reader can tell whose row it is. A few types keep such a row out of the slot
 * (`hydrateOverlayIntoRegistry`: a `view`, a `doc`, a `form`, the types read by
 * package). The others cannot: a `position` or `capability` row is what the
 * cold boot has to find there to refuse the boot (ADR-0048), and with its
 * package enabled the row is what the reads serve.
 *
 * So the row stays registered, and which package it is bound to is recorded
 * beside it, from its `package_id` column ({@link recordBareSlotRow}). While
 * that package is disabled the reads answer what they answer without its row
 * ({@link servedInPlaceOfDisabledRow}, {@link withoutDisabledRowsInSlots}): the
 * row loaded last of those that count, else the enabled shipper's item. Judged
 * at each read, so an enable of the package needs no restart.
 *
 * FROM (`main` cfe5b20c): the disabled package's body was served as the
 * enabled package's item, by name, in the list and to the execution reads.
 *
 * The list also lays the stored rows over the registry's items, of every type.
 * {@link withoutHiddenPairRows} is which of them it leaves out.
 */

import { pluralToSingular } from '@objectstack/spec/shared';
import type { StoredOverlayRow } from './item-lock.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import { anyPackageDisabled, enabledShippersOf, hiddenRowsOf, isPairOfDisabledPackage } from './protocol-hidden-rows.js';
import type { ProtocolHost } from './protocol-host.js';
import { declinesLeftoverDocRow } from './protocol-leftover-doc-heal.js';
import { rowMatchesOverlayWhere } from './protocol-overlay-merge.js';
import { bundleMemberOf } from './protocol-package-bindings.js';

type SlotHost = Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'lookupArtifactItem' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

/** The stored rows registered under one bare key, by the package each is bound to (`null`: none), the one registered last at the end. */
type SlotRows = Map<string | null, unknown>;

const SLOT_ROWS = new WeakMap<object, Map<string, SlotRows>>();

const slotKey = (type: string, name: string, member: string | undefined): string => JSON.stringify([pluralToSingular(type), name, member ?? null]);

/** Whether the registry keeps one bare slot for a name of `type`, whichever package a row is bound to. */
function keepsOneSlot(registry: any, type: string): boolean {
    const singular = pluralToSingular(type);
    return singular !== 'object' && singular !== 'package' && registry?.readsByPackage?.(singular) === false;
}

/**
 * Record that `registered`, the entry just put in the bare slot of
 * `(type, name)`, is the stored row bound to `packageId`: the row's
 * `package_id` column, ⛔ never the entry's `_packageId`, which may be the
 * artifact's. One entry is kept per binding, so a row saved again replaces
 * itself.
 */
export function recordBareSlotRow(registry: any, type: string, name: string, member: string | undefined, packageId: string | null | undefined, registered: unknown): void {
    if (!keepsOneSlot(registry, type)) return;
    let slots = SLOT_ROWS.get(registry);
    if (slots === undefined) SLOT_ROWS.set(registry, slots = new Map());
    const key = slotKey(type, name, member);
    const rows: SlotRows = slots.get(key) ?? new Map();
    const binding = typeof packageId === 'string' && packageId !== '' ? packageId : null;
    rows.delete(binding);
    rows.set(binding, registered);
    slots.set(key, rows);
}

/** One entry of the bare slot that is the stored row of a package other than the one the request names. */
interface RecordedSlot {
    readonly name: string;
    readonly member: string | undefined;
    /** The package the row is bound to. */
    readonly binding: string;
    /** Every row recorded under the key, the one registered last at the end. */
    readonly recorded: ReadonlyArray<readonly [string | null, unknown]>;
}

/** Whether a slot entry stamped `item` is `packageId`'s: a registry read naming a package takes no other package's entry. */
const isStampedWith = (item: unknown, packageId: string): boolean => (item as { _packageId?: unknown } | null | undefined)?._packageId === packageId;

/**
 * `entry` as a recorded row, where the request could be answered without it:
 * it is of a type that keeps one slot, bound to a package that is disabled or
 * is the customization pair of one, and the request names neither that package
 * nor a disabled one.
 *
 * Asked of the registry alone, so a caller finds it before its first `await`:
 * a control-plane list registers the rows again, and an entry looked up after
 * that is no longer the one recorded.
 */
function recordedSlotOf(host: SlotHost, type: string, entry: unknown, packageId: string | undefined): RecordedSlot | undefined {
    const registry: any = host.engine?.registry;
    const name = (entry as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string') return undefined;
    const member = bundleMemberOf(type, entry);
    const recorded = [...(SLOT_ROWS.get(registry)?.get(slotKey(type, name, member)) ?? [])];
    const binding = recorded.find(([, row]) => row === entry)?.[0];
    if (typeof binding !== 'string' || binding === packageId) return undefined;
    if (packageId !== undefined && registry.isPackageDisabled(packageId) === true) return undefined;
    if (registry.isPackageDisabled(binding) !== true && !isPairOfDisabledPackage(host.engine, binding)) return undefined;
    return { name, member, binding, recorded };
}

/** What stands in for a disabled package's row in the slot; `undefined` where the entry is served as it is. */
interface InPlaceOf {
    /** The row that counts and was registered last, still stored; `undefined` for none. */
    readonly row: unknown;
    /** The enabled packages that ship the name in code, sorted; never empty. */
    readonly shippers: readonly string[];
}

/**
 * The one judgment. The entry of `slot` is answered as if it were not
 * registered where, over `rows` (stored active rows, those of the name among
 * them):
 *
 *  - its package is disabled, or is the customization pair of a disabled
 *    package that holds the name (`hiddenRowsOf`, the judgment of every door
 *    that names no package);
 *  - an enabled package ships the name. Where none does, the stored rows are
 *    judged by `rowReadBesideDisabled` and the withholding of a disabled
 *    package's item, as before.
 */
function inPlaceOf(host: SlotHost, type: string, { name, member, binding, recorded }: RecordedSlot, rows: readonly StoredOverlayRow[]): InPlaceOf | undefined {
    const registry: any = host.engine?.registry;
    const shippers = enabledShippersOf(host.engine, type, name);
    if (shippers.length === 0) return undefined;
    const singular = pluralToSingular(type);
    const where = { type: singular, name, state: 'active', ...overlayMemberWhere(singular, member) };
    const stored = rows.filter((row) => rowMatchesOverlayWhere(row, where));
    const hidden = hiddenRowsOf(host.engine, { type, name, published: stored, draftPackages: [] });
    const hides = (id: string): boolean => registry.isPackageDisabled(id) === true || hidden?.hidesPackage(id) === true;
    if (!hides(binding)) return undefined;
    // A row deleted since it was registered is not served from this record.
    const isStored = (id: string | null): boolean => stored.some((row) => (row.package_id || null) === id);
    const last = [...recorded].reverse().find(([id]) => (id === null || !hides(id)) && isStored(id));
    // Nor is a `doc` row of no package beside the one enabled holder: without
    // the disabled package's row over it, the disable took it out of the slot,
    // and left the slot empty.
    const isTakenOut = last?.[0] === null && singular === 'doc' && declinesLeftoverDocRow(host, registry, name, last[1]);
    const row = isTakenOut ? undefined : last?.[1];
    return { row, shippers };
}

/**
 * `item`, the registry's answer for a by-name read, or what the read answers
 * without the disabled package's row where `item` is one ({@link inPlaceOf}).
 * `rows`: the item's active rows, every one, as the read has read them.
 */
export function servedInPlaceOfDisabledRow(
    host: SlotHost, request: { readonly type: string; readonly name: string; readonly packageId?: string }, item: unknown, rows: readonly StoredOverlayRow[],
): unknown {
    const registry: any = host.engine?.registry;
    if (item === undefined || !keepsOneSlot(registry, request.type) || !anyPackageDisabled(registry)) return item;
    const member = bundleMemberOf(request.type, item);
    // Naming a package, the registry passes over an entry stamped with another
    // shipper and answers the shipped item. The entry still stands where a row
    // of the package named would.
    const entry = request.packageId === undefined ? item : registry.getItem(request.type, request.name, undefined, member);
    const slot = recordedSlotOf(host, request.type, entry, request.packageId);
    const instead = slot === undefined ? undefined : inPlaceOf(host, request.type, slot, rows);
    if (instead === undefined) return item;
    if (instead.row !== undefined && (request.packageId === undefined || isStampedWith(instead.row, request.packageId))) return instead.row;
    if (request.packageId !== undefined && !instead.shippers.includes(request.packageId)) {
        if (item !== entry) return item;
        if (instead.row !== undefined) return instead.row;
    }
    // What the registry answers with nothing in the slot: the item of the
    // package named, else the one registered first. That one is served as it
    // is without the row, refused or withheld included: of a package named
    // that does not hold it, or of the disabled package where it ships the
    // item too. ⛔ Never another shipper picked here: `/layers` and
    // `/published` answer `404` where this read has none, and show the item
    // registered first where it has one.
    return host.lookupArtifactItem(request.type, request.name, request.packageId, member);
}

/** What a list asks of {@link withoutDisabledRowsInSlots}. */
interface SlotList {
    readonly type: string;
    /** The package the list is scoped to. */
    readonly packageId?: string;
    /** The only names the list serves; omitted, every one. An item of another name is left for the list to drop. */
    readonly names?: readonly string[];
}

/**
 * The registry's `items` of a list, less each stored row of a disabled package
 * {@link inPlaceOf} judges so: the row that counts takes its place, and where
 * none does the shipped item, which the registry lists beside the slot, is the
 * one listed.
 *
 * The registry leaves an entry out of `items` where it is stamped with a
 * disabled package, or in a list scoped to a package with another one. The row
 * that counts was left out with it, so those entries are judged too. ⛔ Not for
 * a `doc` two or more enabled packages ship: the list asks the bare read about
 * such a row, and that read still sees the entry left out and refuses, so the
 * whole list would.
 *
 * `readTypeRows` answers the type's stored active rows, which the list reads
 * anyway: one read for all the names together, and none where no item is such
 * a row. ⛔ Every entry is found before it is awaited ({@link recordedSlotOf}).
 */
export async function withoutDisabledRowsInSlots(
    host: SlotHost, { type, packageId, names }: SlotList, items: unknown[], readTypeRows: () => Promise<readonly StoredOverlayRow[]>,
): Promise<unknown[]> {
    const registry: any = host.engine?.registry;
    if (!keepsOneSlot(registry, type) || !anyPackageDisabled(registry)) return items;
    const wanted = names === undefined ? undefined : new Set<unknown>(names);
    const listed = new Set(items);
    // In the registry's order, which a row that takes a place keeps.
    const entries = new Set<unknown>([...registry.listItems(type, undefined, { includeDisabledPackages: true }), ...items]);
    const slots = new Map<unknown, RecordedSlot>();
    for (const entry of entries) {
        if (wanted !== undefined && !wanted.has((entry as { name?: unknown } | null | undefined)?.name)) continue;
        const slot = recordedSlotOf(host, type, entry, packageId);
        if (slot !== undefined) slots.set(entry, slot);
    }
    if (slots.size === 0) return items;
    let rows: readonly StoredOverlayRow[] = [];
    try {
        rows = await readTypeRows();
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    // Listed under the package it is served as, as the registry lists an entry:
    // a list scoped to a package never takes another package's row.
    const isListed = (row: unknown): boolean => (packageId === undefined || isStampedWith(row, packageId))
        && registry.isPackageDisabled((row as { _packageId?: string })._packageId) !== true;
    const isRefused = (entry: unknown, { shippers }: InPlaceOf): boolean => pluralToSingular(type) === 'doc' && !listed.has(entry) && shippers.length > 1;
    const kept: unknown[] = [];
    for (const entry of entries) {
        const slot = slots.get(entry);
        const instead = slot === undefined ? undefined : inPlaceOf(host, type, slot, rows);
        if (instead === undefined) {
            if (listed.has(entry)) kept.push(entry);
        } else if (instead.row !== undefined && isListed(instead.row) && !isRefused(entry, instead)) {
            kept.push(instead.row);
        }
    }
    return kept;
}

/** A stored row as the list read has it: which item it is of. */
type ListedRow = StoredOverlayRow & { readonly name?: unknown; readonly bundle_member?: unknown };

/**
 * The type's stored active `rows` the list naming no package lays over its
 * items: `rows` itself, less each row in the customization pair of a disabled
 * package that is hidden with that package while an enabled one holds the name
 * ({@link hiddenRowsOf}, the by-name read's judgment). The disabled package's own rows stay: the list
 * withholds them by their package once they are merged. Its pair is not
 * disabled, so the pair's row was listed as an item of its own, or in an
 * enabled package's place (FROM `main` c1ee52aa).
 */
export function withoutHiddenPairRows<R extends ListedRow>(host: Pick<ProtocolHost, 'engine'>, type: string, rows: R[]): R[] {
    const registry: any = host.engine?.registry;
    const singular = pluralToSingular(type);
    if (singular === 'object' || singular === 'package' || !anyPackageDisabled(registry)) return rows;
    const pairs = new Map<string, boolean>();
    const isHiddenPair = (id: string): boolean => {
        if (!pairs.has(id)) pairs.set(id, registry.isPackageDisabled(id) !== true && isPairOfDisabledPackage(host.engine, id));
        return pairs.get(id) === true;
    };
    const isHidden = (row: R): boolean => {
        if (typeof row.package_id !== 'string' || !isHiddenPair(row.package_id)) return false;
        const published = rows.filter((other) => other.name === row.name && (other.bundle_member ?? null) === (row.bundle_member ?? null));
        return hiddenRowsOf(host.engine, { type, name: String(row.name), published, draftPackages: [] })?.hidesRow(row) === true;
    };
    return rows.some(isHidden) ? rows.filter((row) => !isHidden(row)) : rows;
}

/**
 * `items`, the registry's of a list, less the entry of each row
 * {@link withoutHiddenPairRows} left out of `rows` (`kept`). Where no package
 * ships the name, such a row is registered under its own package, so the
 * registry lists it where it was loaded last.
 */
export function withoutHiddenPairEntries(type: string, items: unknown[], rows: readonly ListedRow[], kept: readonly ListedRow[]): unknown[] {
    if (kept === rows) return items;
    const counted = new Set(kept);
    const hidden = rows.filter((row) => !counted.has(row));
    return items.filter((item) => {
        const { name, _packageId: packageId } = (item ?? {}) as { name?: unknown; _packageId?: unknown };
        const where = { name, package_id: packageId, ...overlayMemberWhere(pluralToSingular(type), bundleMemberOf(type, item)) };
        return typeof packageId !== 'string' || !hidden.some((row) => rowMatchesOverlayWhere(row, where));
    });
}
