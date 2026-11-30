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
import { withRowBinding } from './protocol-package-bindings.js';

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
