// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38573, #37039] The metadata service's items for the merged list read,
 * each filed under the package it is bound to: a stored row's copy under the
 * row's package column ({@link withRowBinding}), ⛔ never under the
 * `_packageId` its body carries; an item no stored row holds as its
 * registration files it.
 *
 * ## Why it is memoized here
 *
 * `IMetadataService.list` is memoized by the service (`MetadataManager`: a
 * short-TTL answer, retracted on every change it learns of), and the merged
 * list read is on every caller's path, the flow engine's re-sync after a
 * metadata write among them. `listPackageBindings` is not: each call walks
 * the loaders again and reads the stored rows' columns, which inside an open
 * transaction waits for the transaction's lock (measured: up to 281 ms on the
 * SQLite dogfood stack during a package move, against 0.1 ms for `list`), and
 * the flow engine then armed a moved flow after the move had answered. So the
 * binding read keeps the list's footing: one answer per `(service, type)`,
 * served again while the service's change counter (`revision`, ADR-0156 D2:
 * moved by every path that changes what `list` answers) stands where it
 * stood, and only for as long as the service memoizes `list` itself
 * ({@link LIST_BOUND_MS}; {@link DEGRADED_LIST_BOUND_MS} for a partial answer).
 *
 * A service without a numeric `revision` is read every time, as before: ⛔ no
 * counter is guessed (ADR-0156 D2). A read the counter moved under is
 * answered to its callers and kept by no one. A service without
 * `listPackageBindings` cannot tell a row's binding from a body's (its
 * contract): its `list` bodies are answered as they are.
 */

import type { MetadataPackageBinding } from '@objectstack/spec/contracts';
import { withRowBinding, type ShippingPackages } from './protocol-package-bindings.js';
import { SEALED_SIBLING_TYPES } from './protocol-leftover-doc-heal.js';

/** The service's healthy `list` memo bound (`MetadataManager.LIST_CACHE_TTL_MS`). */
export const LIST_BOUND_MS = 30_000;
/** The service's bound for a `list` answer a lost loader left partial (`DEGRADED_LIST_CACHE_TTL_MS`). */
export const DEGRADED_LIST_BOUND_MS = 2_000;

interface BindingService {
    list(type: string): Promise<unknown[]> | unknown[];
    listPackageBindings?(type: string): Promise<{ items: MetadataPackageBinding[]; degraded: boolean; errors: string[] }>;
    revision?: unknown;
}

interface Kept {
    revision: number;
    at: number;
    read: Promise<{ items: unknown[]; degraded: boolean }>;
}

const kept = new WeakMap<object, Map<string, Kept>>();

function bound(service: BindingService, type: string): Promise<{ items: unknown[]; degraded: boolean }> {
    return service.listPackageBindings!(type).then(({ items, degraded }) => ({
        items: items.map(({ data, packageId, source }) => (source === 'row' ? withRowBinding(data, packageId) : data)),
        degraded,
    }));
}

/** The service's items for `type`, each under its binding; see the module header. */
export async function listedPackageBoundItems(service: BindingService, type: string, now: () => number = Date.now): Promise<unknown[]> {
    if (typeof service.listPackageBindings !== 'function') return service.list(type);
    const revision = service.revision;
    if (typeof revision !== 'number') return (await bound(service, type)).items;
    let byType = kept.get(service);
    if (byType === undefined) kept.set(service, byType = new Map());
    const held = byType.get(type);
    if (held !== undefined && held.revision === revision) {
        const answer = await held.read;
        const age = now() - held.at;
        if (age < (answer.degraded ? DEGRADED_LIST_BOUND_MS : LIST_BOUND_MS)) return answer.items;
    }
    const entry: Kept = { revision, at: now(), read: bound(service, type) };
    byType.set(type, entry);
    try {
        const answer = await entry.read;
        // A change the counter recorded while the read ran: the answer is the
        // callers', and the next read starts again.
        if (service.revision !== revision && byType.get(type) === entry) byType.delete(type);
        return answer.items;
    } catch (error) {
        if (byType.get(type) === entry) byType.delete(type);
        throw error;
    }
}

/**
 * [#44485] The service's items a stored row bound to no package may not stand
 * in for: of a sealed sibling type ({@link SEALED_SIBLING_TYPES}), an item
 * bound to a package that no longer ships its name in the registry
 * ({@link ShippingPackages}), when the stored items hold a package-less item
 * of that name.
 *
 * The service keeps the registration of an app of the booted artifact after
 * the app is uninstalled on the running server; the registry does not. The
 * merged list lays its stored items over the service's
 * ({@link mergePackageAwareOverlay}), where a package-less item stands in for
 * each package's item of its name and takes that package's id, so the list
 * named the uninstalled app on the environment's own form while every read
 * by name served it under no app. A package-less row stands in for an app
 * only while the app ships the name, as the reads judge it
 * (`shippingPackagesOf`), so the item it would have stood in for is left
 * out and the row keeps its own slot. With no package-less row of the name
 * the service's item is listed as before: the reads by name serve it too.
 */
export function withoutUnshippedStandInBases(
    type: string,
    runtimeItems: readonly unknown[],
    storedItems: readonly unknown[],
    shipping: () => ShippingPackages,
): unknown[] {
    if (!SEALED_SIBLING_TYPES.has(type)) return [...runtimeItems];
    const packageless = new Set<string>();
    for (const it of storedItems) {
        const item = it as { name?: unknown; _packageId?: unknown } | null | undefined;
        if (typeof item?.name === 'string' && boundPackage(item._packageId) === undefined) packageless.add(item.name);
    }
    if (packageless.size === 0) return [...runtimeItems];
    let shippers: ShippingPackages | undefined;
    return runtimeItems.filter((it) => {
        const item = it as { name?: unknown; _packageId?: unknown } | null | undefined;
        const pkg = boundPackage(item?._packageId);
        if (pkg === undefined || typeof item?.name !== 'string' || !packageless.has(item.name)) return true;
        shippers ??= shipping();
        return shippers.anyName.has(pkg) || shippers.byName.get(item.name)?.has(pkg) === true;
    });
}

function boundPackage(id: unknown): string | undefined {
    return typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
}
