// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40387, ruling 7520215027 (A) on top of ruling 7380913307 (B), ADR-0131 D6,
 * ADR-0150 D4] A package-less stored `doc` row beside exactly ONE enabled
 * holder of its name is that holder's unserved leftover: no read naming no
 * package serves it, and the registry does not hold it. The boot hydration
 * judges that once, from the holders it sees (`hydrateOverlayIntoRegistry`).
 * This module judges it again whenever the holder set changes after the
 * hydration, at every registry announcement of a change:
 *
 * - a package is installed (`onPackageInstalled`);
 * - a disabled package is enabled (`onPackageEnabled`);
 * - [#40496] an enabled package is disabled (`onPackageDisabled`): a disabled
 *   package holds no name (ADR-0150 D3);
 * - a package is uninstalled (`onPackageUninstalled`).
 *
 * [#40496] …and the same for a package-less stored row of the sealed sibling
 * types ({@link SEALED_SIBLING_TYPES}: `app`, `page`, `dataset`, `book`,
 * `mapping`, `form`), which the hydration declines by the reads' own judgment
 * (`declinesStoredRow`) beside a package that ships the name: registered
 * while no package shipped it, a late install served its body under the
 * package's envelope until the next hydration.
 *
 * Both ways, as a fresh hydration would lay the row: a recorded row whose
 * entry is in the bare slot and that the hydration's judgment
 * ({@link declinesPackagelessRow}) now declines is taken down; and a recorded
 * row that is not in the slot (declined by the hydration, or taken down
 * here) and that the judgment no longer declines is handed back to the
 * hydrator (`hydrateOverlayIntoRegistry`), the composition a restart runs,
 * with the holders served now: its bare-slot registration is synchronous (the
 * hydrator's awaits come after `registerItem`), and it records the row again.
 * Synchronous, inside the registry verb that announced the change, so every
 * door that installs, enables, disables or uninstalls answers after it. No
 * store is read. The row itself stays at rest, untouched.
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
    onPackageDisabled?(listener: (packageId: string) => void): () => void;
    onPackageUninstalled?(listener: (packageId: string) => void): () => void;
}

/**
 * [#40496] The sealed sibling types of `doc` (ADR-0131 D6; the types whose
 * package-less row `declinesStoredRow` declines beside a package that ships
 * the name, `SEALED_ROW_SERVED_OVERRIDE_TYPES` less `doc`, judged above).
 * [#43916] A `form` is one of them although ADR-0150 does not address it by
 * `(package, name)`: the hydration asks this list beside that question. The
 * public form doors hold such a row in their withdrawal layer
 * (`declinedFormWithdrawals`, `protocol-form-reads.ts`).
 * ⛔ A closed list: another package-scoped type has its own heal
 * (`protocol-lent-envelope-heal.ts`, the sole-holder envelope heal) or keeps
 * its row under another key (an `action`).
 */
export const SEALED_SIBLING_TYPES: ReadonlySet<string> = new Set(['app', 'page', 'dataset', 'book', 'mapping', 'form']);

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

/**
 * [#40496] Does the hydration decline a package-less stored row of `type`
 * (`doc`, or one of {@link SEALED_SIBLING_TYPES}), with the holders served
 * now? The `doc` judgment ({@link declinesLeftoverDocRow}), or the reads'
 * own (`declinesStoredRow`), the two the hydration asks for these types.
 */
export function declinesPackagelessRow(
    host: Pick<ProtocolHost, 'declinesStoredRow'>,
    registry: Pick<LeftoverDocRegistry, 'packageScopedHoldersOf'>,
    type: string,
    name: string,
    data: unknown,
): boolean {
    return type === 'doc'
        ? declinesLeftoverDocRow(host, registry, name, data)
        : host.declinesStoredRow(type, name, { type, package_id: null, metadata: data } as never);
}

/** A package-less stored row the hydration judged for the bare slot: registered there, or declined. */
interface RecordedDocRow {
    readonly host: Pick<ProtocolHost, 'declinesStoredRow' | 'hydrateOverlayIntoRegistry'>;
    /** The row's body, as the hydration was handed it. */
    readonly data: unknown;
    /**
     * The entry as registered: the heal touches the slot only while it still
     * holds this object. [#40496] `undefined` while the row is not registered
     * (declined by the hydration, or taken down by the heal).
     */
    readonly registered: unknown;
}

/** Per registry, the {@link RecordedDocRow} of each `type` and name. */
const recordedDocRows = new WeakMap<object, Map<string, RecordedDocRow>>();

const rowKey = (type: string, name: string) => `${type}\u0000${name}`;

/**
 * Record (or, with no `row`, forget) the package-less stored row of `type`
 * (`doc`, or [#40496] one of {@link SEALED_SIBLING_TYPES}) the hydration has
 * just judged for the bare slot of `name`: registered there (`registered` the
 * entry), or [#40496] declined (`registered` undefined). The first record for
 * a registry subscribes {@link healLeftoverDocRows} to its installs, enables,
 * disables and uninstalls. A removal or rebind of the package-less stored row
 * forgets its record (`restoreArtifactRegistryView`), so no later change lays
 * back a row the store no longer holds.
 */
export function recordPackagelessDocRow(
    registry: LeftoverDocRegistry,
    type: string,
    name: string,
    row: RecordedDocRow | undefined,
): void {
    let records = recordedDocRows.get(registry);
    if (row === undefined) {
        records?.delete(rowKey(type, name));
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
        registry.onPackageDisabled?.(heal);
        registry.onPackageUninstalled?.(heal);
    }
    records.set(rowKey(type, name), row);
}

/** Does `entry` stand in the bare slot? A package's own item, stamped with its id, is answered only while the slot is empty. */
const holdsBareSlot = (entry: unknown): boolean => {
    if (entry === undefined || entry === null) return false;
    const stamp = (entry as { _packageId?: unknown })._packageId;
    return typeof stamp !== 'string' || stamp === '' || stamp === 'sys_metadata';
};

/**
 * Bring every recorded row to what the holders served now make of it: take
 * down an entry the hydration's judgment now declines, hand back a row it no
 * longer declines. A registered entry the slot no longer holds (a later
 * write, delete or hydration replaced or removed it), or a slot another entry
 * now holds, is forgotten. Inside a registration run another caller opened
 * (an artifact's packages), the slot and the record are recorded for the run
 * first, so a later member's refusal puts both back as they were and the
 * retried install's announcement finds them again.
 */
function healLeftoverDocRows(registry: LeftoverDocRegistry, records: Map<string, RecordedDocRow>): void {
    for (const [key, record] of [...records]) {
        const separator = key.indexOf('\u0000');
        const type = key.slice(0, separator);
        const name = key.slice(separator + 1);
        const sitting = registry.getItem?.(type, name);
        const served = record.registered !== undefined;
        if (served ? sitting !== record.registered || !isTenantAuthored(sitting) : holdsBareSlot(sitting)) {
            records.delete(key);
            continue;
        }
        const declined = declinesPackagelessRow(record.host, registry, type, name, record.data);
        if (served !== declined) continue;
        registry.recordRestoreOnRefusal?.(`leftoverDocRow\u0000${key}`, () => {
            const before = records.get(key);
            const entry = before?.registered;
            return () => {
                const now = registry.getItem?.(type, name);
                if (entry !== undefined && now !== entry) registry.registerItem(type, entry, 'name');
                if (entry === undefined && holdsBareSlot(now) && isTenantAuthored(now)) registry.removeRuntimeShadow?.(type, name);
                if (before !== undefined) records.set(key, before);
            };
        });
        if (served) {
            if (registry.removeRuntimeShadow?.(type, name)) records.set(key, { ...record, registered: undefined });
            continue;
        }
        // [#40496] The hydrator lays the row as a restart would, and records
        // it again, registered or declined.
        let hydration: Promise<boolean>;
        try {
            hydration = record.host.hydrateOverlayIntoRegistry(type, record.data, { packageId: null, organizationId: null });
        } catch (err) {
            hydration = Promise.reject(err);
        }
        hydration.catch((err: unknown) => {
            console.warn(
                `[Metadata] the stored package-less ${type} '${name}' could not be laid into the registry again after its `
                    + `name's holders changed (${(err as Error)?.message ?? err}); until the next restart the reads naming no `
                    + 'package answer what they answered before the change.',
            );
        });
    }
}
