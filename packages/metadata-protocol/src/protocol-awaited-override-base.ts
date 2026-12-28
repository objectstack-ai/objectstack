// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # A declared `action` override laid in before its base (ADR-0146 D2/D9, ADR-0150 D4)
 *
 * The hydrator registers a pair's declared override under the envelope of the
 * package it customizes (`mergeArtifactProtection`), so the registry serves it
 * as that package's action. A stored row can be read before that package is
 * registered: a package installed on the running server registers after the
 * rows of a restart. Its override is served the same, whichever came first.
 *
 * This module records an override read first and builds it again when a package is
 * installed (`SchemaRegistry#onPackageInstalled`, announced by every install
 * door once the package's body is in): under the base's envelope as soon as the
 * base ships the action, exactly as the hydrator lays the row with the base
 * already there. Synchronous, inside the install, so the door that installed
 * the base answers after it. No store is read, and the stored row stays as it is.
 */

import { installedManifestsOf } from '@objectstack/metadata-core';
import type { InstalledPackageSource } from '@objectstack/metadata-core';
import { mergeArtifactProtection } from './protocol-package-bindings.js';
import type { ProtocolHost } from './protocol-host.js';
import { isServedOverrideRowOf } from './served-override.js';

/** The engine's registry, as this module reads and writes it (its registration is the hydrator's own call, untyped there too). */
type AwaitingRegistry = InstalledPackageSource & {
    readonly [member: string]: any;
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
    recordRestoreOnRefusal?(key: string, capture: () => () => void): void;
    removePackageOverlaySlots?(type: string, name: string, member: string | undefined, select: (packageId: string) => boolean): string[];
};

/** One declared override registered under its own package's stamp. */
interface AwaitingOverride {
    readonly host: Pick<ProtocolHost, 'lookupArtifactItem'>;
    readonly name: string;
    /** The package the row is bound to: the pair whose overlay slot the entry takes. */
    readonly rowPackage: string;
    /** The entry as registered. */
    readonly registered: unknown;
}

/** Per registry, the {@link AwaitingOverride} of each package and name. */
const awaitingOverrides = new WeakMap<object, Map<string, AwaitingOverride>>();

const slotKey = (rowPackage: string, name: string) => `${rowPackage}\u0000${name}`;

/** The base `item`, stored in `rowPackage`, declares it customizes and is the served override of; else `undefined`. */
function declaredBaseOf(registry: AwaitingRegistry, rowPackage: string, item: unknown): string | undefined {
    const base = (item as { overrides?: { package?: unknown } | null } | null | undefined)?.overrides?.package;
    return typeof base === 'string'
        && isServedOverrideRowOf({ type: 'action', package_id: rowPackage, metadata: item }, base, installedManifestsOf(registry))
        ? base
        : undefined;
}

/**
 * Record the `action` entry the hydrator has just registered in `rowPackage`'s
 * overlay slot when it declares a base whose envelope it does not wear, and
 * forget an earlier record of the slot otherwise. The first record for a
 * registry subscribes the rebuild to its installs.
 */
export function recordAwaitingOverride(
    registry: AwaitingRegistry,
    host: AwaitingOverride['host'],
    name: string,
    rowPackage: string,
    registered: unknown,
): void {
    const declared = (registered as { overrides?: { package?: unknown } | null } | null | undefined)?.overrides?.package;
    const stamp = (registered as { _packageId?: unknown } | null | undefined)?._packageId;
    let records = awaitingOverrides.get(registry);
    if (typeof declared !== 'string' || declared === '' || stamp === declared) {
        records?.delete(slotKey(rowPackage, name));
        return;
    }
    if (records === undefined) {
        if (typeof registry.onPackageInstalled !== 'function') return;
        const created = new Map<string, AwaitingOverride>();
        records = created;
        awaitingOverrides.set(registry, created);
        registry.onPackageInstalled(() => layUnderArrivedBases(registry, created));
    }
    records.set(slotKey(rowPackage, name), { host, name, rowPackage, registered });
}

/**
 * Build every recorded entry whose base now ships the action again, under that
 * base's envelope. A slot that holds nothing any more (its stored row was
 * deleted) is forgotten. Inside a registration run another caller opened, a
 * later member's refusal takes the install back and the registry puts its own
 * entries back: the record is put back with them, so the retried install finds it.
 */
function layUnderArrivedBases(registry: AwaitingRegistry, records: Map<string, AwaitingOverride>): void {
    for (const [key, record] of [...records]) {
        const { host, name, rowPackage, registered } = record;
        const base = declaredBaseOf(registry, rowPackage, registered);
        const artifact = base === undefined ? undefined : host.lookupArtifactItem('action', name, base);
        if (base === undefined || (artifact as { _packageId?: unknown } | null | undefined)?._packageId !== base) continue;
        registry.recordRestoreOnRefusal?.(`awaitingOverride\u0000${key}`, () => () => { records.set(key, record); });
        records.delete(key);
        const held = registry.removePackageOverlaySlots?.('action', name, undefined, (id) => id === rowPackage) ?? [];
        if (held.length === 0) continue;
        registry.registerItem('action', mergeArtifactProtection('action', registered, artifact), 'name', undefined, { storedRowPackage: rowPackage });
    }
}
