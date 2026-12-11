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
 * rebuilt entry. A view container's expansions follow asynchronously; an
 * expansion under a name the app did not ship is not reached here (the PR's
 * follow-up card).
 *
 * The rebuilt entry that wears no envelope is kept on record, so an install or
 * enable in the same process that serves a holder again builds it under that
 * holder's envelope, as the next boot would. ⛔ Only an entry the slot still
 * holds as registered: a later write, delete or hydration replaced it and owns
 * the slot.
 */

import { boundPackageOf, stateTenantAuthorship, withRowBinding } from './protocol-package-bindings.js';
import type { HydrationOptions } from './protocol-package-bindings.js';
import type { ProtocolHost } from './protocol-host.js';

/** The overlay types ruling 7626610023 (A) names. */
export const LENT_ENVELOPE_TYPES: ReadonlySet<string> = new Set(['view', 'dashboard', 'report', 'translation', 'email_template']);

/** The engine's registry, as this module reads it. */
export interface LentEnvelopeRegistry {
    readonly [member: string]: any;
    getItem?(type: string, name: string, currentPackageId?: string, member?: string): unknown;
    onPackageUninstalled?(listener: (packageId: string) => void): () => void;
    onPackageInstalled?(listener: (packageId: string) => void): () => void;
    onPackageEnabled?(listener: (packageId: string) => void): () => void;
}

/** A row the hydrator registered in a bare slot, and what to hand it back to. */
export interface LentEnvelopeRow {
    readonly host: Pick<ProtocolHost, 'anotherPackageShips' | 'hydrateOverlayIntoRegistry'>;
    readonly type: string;
    readonly name: string;
    readonly member: string | undefined;
    /** The row's body and options, as the hydration was handed them. */
    readonly data: unknown;
    readonly options: HydrationOptions;
    /** The package whose envelope the entry wears; `undefined` once an uninstall left it none. */
    readonly lender: string | undefined;
    /** The entry as registered: the heal touches the slot only while it still holds this object. */
    readonly registered: unknown;
}

interface Records {
    readonly rows: Map<string, LentEnvelopeRow>;
}

/** Per registry, the {@link LentEnvelopeRow} of each bare-slot key (`type`, `name`, member). */
const lentEnvelopes = new WeakMap<object, Records>();

const slotKey = (type: string, name: string, member: string | undefined) => `${type}\u0000${name}\u0000${member ?? ''}`;

/**
 * Record (or, with no `row`, forget) the bare-slot registration the hydrator
 * has just made of `type`/`name`/`member`. Only a row that wears a package's
 * envelope is recorded here; the uninstall heal records what it rebuilt
 * itself. The first record for a registry subscribes the heal to its
 * uninstalls, installs and enables.
 */
export function recordLentEnvelope(
    registry: LentEnvelopeRegistry,
    type: string,
    name: string,
    member: string | undefined,
    row: LentEnvelopeRow | undefined,
): void {
    const key = slotKey(type, name, member);
    let records = lentEnvelopes.get(registry);
    if (row === undefined) {
        records?.rows.delete(key);
        return;
    }
    if (records === undefined) {
        if (typeof registry.onPackageUninstalled !== 'function') return;
        const created: Records = { rows: new Map() };
        records = created;
        lentEnvelopes.set(registry, created);
        registry.onPackageUninstalled((packageId) => healLentEnvelopes(registry, created, packageId));
        const serve = () => healLentEnvelopes(registry, created, undefined);
        registry.onPackageInstalled?.(serve);
        registry.onPackageEnabled?.(serve);
    }
    records.rows.set(key, row);
}

/**
 * `left` is the package an uninstall took away: each recorded entry wearing
 * its envelope is handed back to the hydrator. With no `left` (an install or
 * an enable), each entry an uninstall left wearing none is handed back, so a
 * holder served again lends it its envelope.
 */
function healLentEnvelopes(registry: LentEnvelopeRegistry, records: Records, left: string | undefined): void {
    for (const [key, row] of [...records.rows]) {
        if (row.lender !== left) continue;
        if (typeof registry.getItem !== 'function' || registry.getItem(row.type, row.name, undefined, row.member) !== row.registered) {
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
        // [#22057] ⛔ Not a view row bound to a package under a name another
        // package ships: the hydrator does not register one there, and the
        // reads answer it from its row.
        const bound = row.type === 'view' ? boundPackageOf(row.options.packageId) : undefined;
        if (left !== undefined && !(bound !== undefined && row.host.anotherPackageShips(row.type, row.name, bound))) {
            registry.registerItem(row.type, stateTenantAuthorship(withRowBinding(row.data, row.options.packageId)), 'name');
        }
        let hydration: Promise<boolean>;
        try {
            hydration = row.host.hydrateOverlayIntoRegistry(row.type, row.data, row.options);
        } catch (err) {
            hydration = Promise.reject(err);
        }
        hydration.catch((err: unknown) => {
            console.warn(
                `[Metadata] the stored ${row.type} '${row.name}' could not be laid into the registry again after `
                    + `${left === undefined ? 'an install or enable' : `package '${left}' was uninstalled`} `
                    + `(${(err as Error)?.message ?? err}); it answers as it did before until the next restart.`,
            );
        });
        // The bare-slot registration above ran before the hydrator's first
        // await. Wearing an envelope, the hydrator recorded it itself; wearing
        // none, it is kept here for the install or enable that serves a
        // holder again.
        const rebuilt = registry.getItem(row.type, row.name, undefined, row.member);
        if (rebuilt !== row.registered && !records.rows.has(key) && rebuilt !== undefined) {
            records.rows.set(key, { ...row, lender: undefined, registered: rebuilt });
        }
    }
}
