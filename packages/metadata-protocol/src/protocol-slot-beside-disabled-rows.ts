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
 * enabled package's item, by name, in the list and to the runtime's reads.
 */

import { pluralToSingular } from '@objectstack/spec/shared';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import { anyPackageDisabled, enabledShippersOf, hiddenRowsOf, isPairOfDisabledPackage } from './protocol-hidden-rows.js';
import type { ProtocolHost } from './protocol-host.js';
import { rowMatchesOverlayWhere } from './protocol-overlay-merge.js';
import { bundleMemberOf } from './protocol-package-bindings.js';

type SlotHost = Pick<ProtocolHost, 'engine' | 'lookupArtifactItem' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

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

/** What stands in for a disabled package's row in the slot; `undefined` where the entry is served as it is. */
interface InPlaceOf {
    /** The row that counts and was registered last, still stored; `undefined` for none. */
    readonly row: unknown;
    /** The enabled packages that ship the name in code, sorted; never empty. */
    readonly shippers: readonly string[];
}

/**
 * The one judgment. `entry` is answered as if it were not registered where all
 * of these hold:
 *
 *  - it is a recorded stored row, of a type that keeps one slot;
 *  - the package it is bound to is disabled, or is the customization pair of a
 *    disabled package that holds the name (`hiddenRowsOf`, the judgment of
 *    every door that names no package);
 *  - the request names neither that package nor a disabled one;
 *  - an enabled package ships the name. Where none does, the stored rows are
 *    judged by `rowReadBesideDisabled` and the withholding of a disabled
 *    package's item, as before.
 */
async function inPlaceOf(host: SlotHost, type: string, entry: unknown, packageId: string | undefined): Promise<InPlaceOf | undefined> {
    const registry: any = host.engine?.registry;
    const name = (entry as { name?: unknown } | null | undefined)?.name;
    if (typeof name !== 'string') return undefined;
    const member = bundleMemberOf(type, entry);
    const recorded = SLOT_ROWS.get(registry)?.get(slotKey(type, name, member));
    const binding = [...(recorded ?? [])].find(([, row]) => row === entry)?.[0];
    if (recorded === undefined || typeof binding !== 'string' || binding === packageId) return undefined;
    if (packageId !== undefined && registry.isPackageDisabled(packageId) === true) return undefined;
    const disabled = registry.isPackageDisabled(binding) === true;
    if (!disabled && !isPairOfDisabledPackage(host.engine, binding)) return undefined;
    const shippers = enabledShippersOf(host.engine, type, name);
    if (shippers.length === 0) return undefined;

    const singular = pluralToSingular(type);
    const where = { type: singular, name, state: 'active', ...overlayMemberWhere(singular, member) };
    let stored: Awaited<ReturnType<SlotHost['readItemActiveRows']>> = [];
    try {
        stored = (await host.readItemActiveRows(type, name)).filter((row) => rowMatchesOverlayWhere(row, where));
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    const hidden = hiddenRowsOf(host.engine, { type, name, published: stored, draftPackages: [] });
    const hides = (id: string): boolean => registry.isPackageDisabled(id) === true || hidden?.hidesPackage(id) === true;
    if (!hides(binding)) return undefined;
    // A row deleted since it was registered is not served from this record.
    const isStored = (id: string | null): boolean => stored.some((row) => (row.package_id || null) === id);
    const row = [...recorded].reverse().find(([id]) => (id === null || !hides(id)) && isStored(id))?.[1];
    return { row, shippers };
}

/**
 * `item`, the registry's answer for a by-name read, or what the read answers
 * without the disabled package's row where `item` is one ({@link inPlaceOf}).
 */
export async function servedInPlaceOfDisabledRow(
    host: SlotHost, request: { readonly type: string; readonly name: string; readonly packageId?: string }, item: unknown,
): Promise<unknown> {
    const registry: any = host.engine?.registry;
    if (item === undefined || !keepsOneSlot(registry, request.type) || !anyPackageDisabled(registry)) return item;
    const instead = await inPlaceOf(host, request.type, item, request.packageId);
    if (instead === undefined) return item;
    if (instead.row !== undefined) return instead.row;
    const stamp = (item as { _packageId?: unknown })._packageId;
    const shipper = [request.packageId, stamp].find((id): id is string => typeof id === 'string' && instead.shippers.includes(id))
        ?? instead.shippers[0];
    return host.lookupArtifactItem(request.type, request.name, shipper, bundleMemberOf(request.type, item));
}

/**
 * The registry's `items` of a list, less each stored row of a disabled package
 * {@link inPlaceOf} judges so: the row that counts takes its place, and where
 * none does the shipped item, which the registry lists beside the slot, is the
 * one listed. `packageId`: the package the list is scoped to.
 */
export async function withoutDisabledRowsInSlots(host: SlotHost, type: string, items: unknown[], packageId: string | undefined): Promise<unknown[]> {
    const registry: any = host.engine?.registry;
    if (!keepsOneSlot(registry, type) || !anyPackageDisabled(registry)) return items;
    const kept: unknown[] = [];
    for (const item of items) {
        const instead = await inPlaceOf(host, type, item, packageId);
        if (instead === undefined) kept.push(item);
        else if (instead.row !== undefined && (packageId === undefined || (instead.row as { _packageId?: unknown })._packageId === packageId)) kept.push(instead.row);
    }
    return kept;
}
