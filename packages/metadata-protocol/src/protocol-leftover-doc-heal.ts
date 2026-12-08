// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40387, ruling 7520215027 (A) on top of ruling 7380913307 (B), ADR-0131 D6,
 * ADR-0150 D4] A package-less stored `doc` row beside exactly ONE enabled
 * holder of its name is that holder's unserved leftover: no read naming no
 * package serves it, and the registry does not hold it. The boot hydration
 * judges that once, from the holders it sees (`hydrateOverlayIntoRegistry`).
 * This module judges it again whenever the holder set changes under an entry
 * that hydration laid in the registry's bare slot:
 *
 * - a package that ships the name is installed (window 1, late install);
 * - a disabled holder is enabled (window 2, late enable);
 * - one of two holders is uninstalled (the 2→1 uninstall).
 *
 * At each, a recorded entry still in its slot, judged a leftover by
 * {@link declinesLeftoverDocRow} (the one predicate the hydration asks too), is
 * taken down from the bare slot synchronously, inside the registry verb that
 * announced the change, so every door that installs, enables or uninstalls
 * answers after it. No store is read and nothing is awaited. The row itself
 * stays at rest, untouched.
 *
 * ⛔ Not for a disable: the registry announces none, and a disable that leaves
 * one of two holders served is reported, not healed here (the ruling's
 * execution parameter 5). ⛔ Not the reverse transitions either (a leftover
 * whose holder leaves, a second holder arriving): those need a row put back,
 * which only the next hydration does.
 */

import { isTenantAuthored } from '@objectstack/metadata-core';
import type { ProtocolHost } from './protocol-host.js';

/** The engine's registry, as this module reads and writes it (its registration is the hydrator's own call, untyped there too). */
export interface LeftoverDocRegistry {
    readonly [member: string]: any;
    getItem?(type: string, name: string): unknown;
    packageScopedHoldersOf?(type: string, name: string): readonly string[] | undefined;
    removeRuntimeShadow?(type: string, name: string): boolean;
    recordRestoreOnRefusal?(key: string, capture: () => () => void): void;
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
    onPackageEnabled?(listener: (packageId: string) => void): () => void;
    onPackageUninstalled?(listener: (packageId: string) => void): () => void;
}

/**
 * [#38952, #40387] Is a package-less stored `doc` row the unserved leftover of
 * the one enabled package that holds its name? Exactly one enabled holder, and
 * declined by the judgment the sealed sibling types' rows are declined by
 * (`declinesStoredRow`). The hydration and the heal below both ask this; ⛔ no
 * second statement of the rule.
 */
export function declinesLeftoverDocRow(
    host: Pick<ProtocolHost, 'declinesStoredRow'>,
    registry: Pick<LeftoverDocRegistry, 'packageScopedHoldersOf'>,
    name: string,
    data: unknown,
): boolean {
    return (registry.packageScopedHoldersOf?.('doc', name) ?? []).length === 1
        && host.declinesStoredRow('doc', name, { type: 'doc', package_id: null, metadata: data } as never);
}

/** A package-less `doc` row the hydration registered in the bare slot. */
interface RecordedDocRow {
    readonly host: Pick<ProtocolHost, 'declinesStoredRow'>;
    /** The row's body, as the hydration was handed it. */
    readonly data: unknown;
    /** The entry as registered: the heal touches the slot only while it still holds this object. */
    readonly registered: unknown;
}

/** Per registry, the {@link RecordedDocRow} of each doc name. */
const recordedDocRows = new WeakMap<object, Map<string, RecordedDocRow>>();

/**
 * Record (or, with no `registered`, forget) the package-less `doc` row the
 * hydration has just registered in the bare slot of `name`. The first record
 * for a registry subscribes {@link healLeftoverDocRows} to its installs,
 * enables and uninstalls.
 */
export function recordPackagelessDocRow(
    registry: LeftoverDocRegistry,
    name: string,
    row: RecordedDocRow | undefined,
): void {
    let records = recordedDocRows.get(registry);
    if (row === undefined) {
        records?.delete(name);
        return;
    }
    if (records === undefined) {
        if (typeof registry.onPackageInstalled !== 'function') return;
        const created = new Map<string, RecordedDocRow>();
        records = created;
        recordedDocRows.set(registry, created);
        const heal = () => healLeftoverDocRows(registry, created);
        registry.onPackageInstalled(heal);
        registry.onPackageEnabled?.(heal);
        registry.onPackageUninstalled?.(heal);
    }
    records.set(name, row);
}

/**
 * Take down every recorded entry that the holders served now make a leftover.
 * An entry the slot no longer holds as registered (a later write, delete or
 * hydration replaced it) is forgotten. Inside a registration run, the entry is
 * recorded for the run first, so a refusal later in it puts the entry back and
 * records it again for the next announcement.
 */
function healLeftoverDocRows(registry: LeftoverDocRegistry, records: Map<string, RecordedDocRow>): void {
    for (const [name, record] of [...records]) {
        const sitting = registry.getItem?.('doc', name);
        if (sitting !== record.registered || !isTenantAuthored(sitting)) {
            records.delete(name);
            continue;
        }
        if (!declinesLeftoverDocRow(record.host, registry, name, record.data)) continue;
        // Inside a registration run another caller opened (an artifact's
        // packages), a later member's refusal puts the entry back with the rest,
        // and records it again: the slot holds the recorded object once more,
        // so the retried install's announcement still finds it to take down.
        registry.recordRestoreOnRefusal?.(`leftoverDocRow\u0000${name}`, () => () => {
            if (registry.getItem?.('doc', name) !== sitting) registry.registerItem('doc', sitting, 'name');
            if (registry.getItem?.('doc', name) === sitting) records.set(name, record);
        });
        if (registry.removeRuntimeShadow?.('doc', name)) records.delete(name);
    }
}
