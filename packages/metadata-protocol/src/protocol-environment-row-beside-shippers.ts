// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34348, ADR-0150 D3, ruling 6942981052 option (b) as narrowed by
 * 7187668758 and 7405866869 and scoped by 7187358430] The environment's own item answers
 * first: a package-unbound active row of a name two or more ENABLED packages
 * ship in code is the environment's item, and the reads that name no package
 * serve it, as the bare save already edits it.
 *
 * FROM (`main` 198301bd, measured before the change, both registration
 * orders, both save orders, before and after a reboot, the runtime dispatcher
 * and `RestServer`): the plain read, `/layers`, `/published`, `_env` and the
 * execution read answered `409 RESOURCE_CONFLICT` naming both shippers
 * (`ambiguous-in-environment`, PR #34355's refusal), while the bare save
 * answered 200 and edited the package-unbound row. Reads and writes
 * disagreed, and no read reached the row.
 *
 * Only that arrangement moves. Left as they were:
 *  - two shippers and no package-unbound row: the refusal naming both stands;
 *  - a row bound to a package beside the package-unbound one (a shipper's
 *    own copy or its pair's: the bare save edits that package's row, or
 *    refuses two): the reads stay as they were (contract review M1). A
 *    disabled package's row, or its pair's, is none of these: the bare save
 *    edits the package-unbound row beside it, so the reads serve that row
 *    ({@link countedRowsOf}; FROM `main` c1ee52aa, `409` naming both shippers);
 *  - a disabled shipper counts for nothing (ruling 7187668758, 「我觉得停用就该
 *    全部消失」): one enabled shipper beside a disabled one is one holder, and
 *    a name only disabled packages hold stays hidden at every door (#37499);
 *  - a name the packages hold only as stored rows (no shipper): the bare save
 *    refuses there too, so reads and writes already agree (re-measure on the
 *    card's claim amendment 7404361429);
 *  - a package-unbound row the reads decline (a sealed managed type's,
 *    `declinesStoredRow`): it customizes nothing, so it is no environment item;
 *  - the strict draft read: its address is the draft save's.
 */

import type { MetaItemFaceHost } from './protocol-meta-item-face.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { countedRowsOf, rowReadBesideDisabled, servesEnvironmentObjectBesideDisabledRow } from './protocol-read-beside-disabled-rows.js';
import { ENVIRONMENT_READ_REFUSAL, type EnvironmentReadOutcome } from './protocol-enabled-holders.js';
import type { PackageScopedNameRefusedError } from '@objectstack/core';

/** The protocol reads the judgment below takes, typed as the item face's. */
export type EnvironmentRowHost = Pick<MetaItemFaceHost,
    'engine' | 'packagelessAddress' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'declinesStoredRow' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

/**
 * Whether the read of `(type, name)` naming no package serves the
 * environment's own package-unbound row: a type the registry reads by
 * package, a name two or more enabled packages ship in code at `member`, and
 * at `member` an active package-unbound row the reads serve with no row bound
 * to any package beside it, so the bare save addresses that row (contract
 * review M1). A store that is not provisioned holds no row.
 */
export async function servesEnvironmentRowBesideShippers(
    host: EnvironmentRowHost,
    type: string, name: string, member?: string,
): Promise<boolean> {
    const registry: any = host.engine?.registry;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return false;
    const disabled = (id: string): boolean => typeof registry.isPackageDisabled === 'function' && registry.isPackageDisabled(id) === true;
    const enabledShippers = [...shippingPackageIds(host.shippedArtifactsOf(type, name, undefined, member))].filter((id) => !disabled(id));
    if (enabledShippers.length < 2) return false;
    let activeRows: Awaited<ReturnType<EnvironmentRowHost['readItemActiveRows']>>;
    try {
        activeRows = await host.readItemActiveRows(type, name);
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return false;
    }
    // [#34348 contract review M1] The rows the bare save addresses: every
    // active row at `member` the reads serve, whatever its binding, as
    // `packagelessAddress` judges them for the save. A row bound to any
    // package beside the unbound one (a shipper's own copy, its customization
    // pair's) makes the save address that package or refuse, so the read is
    // left as it was there. A row hidden with a disabled package does neither.
    const served = countedRowsOf(host.engine, type, name, member, activeRows)
        .filter((row) => !host.declinesStoredRow(type, name, row as never));
    const address = await host.packagelessAddress(type, name, member, 'active', served);
    if (!address.unbound || address.candidates.length !== 0) return false;
    // [#34348 contract review S1] The unbound rows at `member` are read at
    // `package_id: null` by the content read: a row stored with the empty
    // string is not, so it never makes the arrangement.
    const atMember = await host.packagelessAddress(type, name, member, 'active',
        served.filter((row) => (row as { package_id?: unknown }).package_id === ''));
    return !atMember.unbound;
}

/**
 * Whether the read of `(type, name)` naming no package serves the
 * environment's own row at no package's address:
 * {@link servesEnvironmentRowBesideShippers}, or [#44158] an object of the
 * environment's beside a disabled package's stored row of the name
 * ({@link servesEnvironmentObjectBesideDisabledRow}), or a row of no package
 * stored before the rows of two or more enabled packages, of a type the
 * registry does not read by package ({@link rowReadBesideDisabled}).
 */
export async function servesEnvironmentRow(host: EnvironmentRowHost, type: string, name: string, member?: string): Promise<boolean> {
    if (type === 'object') return servesEnvironmentObjectBesideDisabledRow(host, name);
    return await servesEnvironmentRowBesideShippers(host, type, name, member)
        || (await rowReadBesideDisabled(host, type, name, member))?.first === null;
}

/**
 * [#34348] `_env` beside two or more enabled packages that ship the name.
 * The admission (`admitEnvironmentQualifier`) reads the registry alone, and
 * the registry keeps no environment item of such a name (the hydrator lays
 * no package-unbound row into the bare slot of a name two packages hold), so
 * it refuses `not-held-by-qualifier` naming the shippers, also where the
 * environment's own row is stored and the read naming no package serves it.
 * `refusal` is marked with the admission's `marker` (its
 * `DISABLED_HOLDERS_ONLY_REFUSAL` key: the `_env` doors read it as "ask the
 * read naming no package") and carries the judgment under
 * {@link ENVIRONMENT_READ_REFUSAL}: when that read serves the environment's
 * own item (no package states it: neither the envelope's `packageId` nor the
 * item's `_packageId`), `_env` is admitted and answers it; otherwise the
 * refusal stands, naming the shippers, as before. Returns `refusal`.
 */
export function withEnvironmentRowAdmission(
    refusal: PackageScopedNameRefusedError,
    marker: symbol,
): PackageScopedNameRefusedError {
    const judge = (outcome: EnvironmentReadOutcome): PackageScopedNameRefusedError | undefined => {
        if (outcome.error !== undefined) return refusal;
        const served = outcome.answer as { item?: { _packageId?: unknown } | null; packageId?: unknown } | null | undefined;
        if (served?.item == null) return refusal;
        const stated = served.packageId ?? served.item._packageId;
        return typeof stated === 'string' && stated !== '' ? refusal : undefined;
    };
    Object.defineProperty(refusal, marker, { value: true });
    Object.defineProperty(refusal, ENVIRONMENT_READ_REFUSAL, { value: judge });
    return refusal;
}
