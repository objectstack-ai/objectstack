// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38753, ADR-0150 D3/D5, #32354] A disabled package holds no name and is
 * never named: the holders a door naming no package (or naming the
 * environment, `_env`) judges are the ENABLED ones, so each door answers as
 * it answers without the disabled package.
 *
 * Two judgments live here, each asked by the door that used to count the
 * disabled package:
 *
 *  - {@link environmentReadRefusalOf}: the `_env` admission of a name the
 *    registry knows only through disabled packages. The admission cannot see
 *    a package that holds the name through a stored row the registry has not
 *    read, so its doors ask the read naming no package; this restates what
 *    that read answers as `_env`'s own answer, naming only enabled packages.
 *  - {@link soleEnabledRowHolder}: the bare delete and draft discard of an
 *    item whose rows are bound to a disabled package and to the one enabled
 *    holder the read naming no package serves: they act at that holder's
 *    address, as the read and the bare publish save already do.
 *
 * And the delete receipt's two claims about what is left
 * ({@link countedRowHolders}, {@link shippedByCountedPackage}): a disabled
 * package's row is no remaining overlay and its code no artifact default.
 */

import { isCodeArtifactBody, pairsOf } from '@objectstack/metadata-core';
import {
    PackageScopedNameRefusedError,
    packageScopedRefusalMessage,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { packageScopedRefusalOf } from './protocol-meta-item-reads.js';
import type { ProtocolHost } from './protocol-host.js';

/** The registry reads the judgments here ask, each optional-called. */
interface EnabledHolderRegistry {
    readsByPackage?(type: string): boolean;
    getEnvironmentScopedItem?(type: string, name: string, member?: string): unknown;
    packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined;
    isPackageDisabled?(id: string): boolean;
    getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
}

/**
 * Whether `id` counts for nothing: a disabled package, or the customization
 * pair of a disabled holder of the name (a pair row is its holder's item,
 * withheld with it, ADR-0146 D9).
 */
function countsForNothing(
    host: Pick<ProtocolHost, 'engine'>,
    registry: EnabledHolderRegistry,
    disabledHolders: readonly string[],
): (id: string) => boolean {
    const installed = installedManifestsOfEngine(host.engine);
    return (id) => registry.isPackageDisabled?.(id) === true
        || disabledHolders.some((holder) => pairsOf(holder, installed).includes(id));
}

/**
 * [#38753, ADR-0150 D5, #32354] The `Symbol.for` key of the judgment
 * `admitEnvironmentQualifier` attaches to its refusal of a name the registry
 * knows only through disabled packages (the refusal marked
 * `DISABLED_HOLDERS_ONLY_REFUSAL`). A registered symbol, so every copy of
 * this package reads the same key and no envelope serializes it. The `_env`
 * doors (`RestServer`'s qualified route and its import door, the runtime
 * dispatcher) read it by the same key: none imports this package.
 */
export const ENVIRONMENT_READ_REFUSAL: unique symbol = Symbol.for('objectstack.metadata-protocol.environmentReadRefusal') as never;

/** What the read naming no package answered a door: its answer, or what it threw. */
export type EnvironmentReadOutcome =
    | { readonly answer: unknown; readonly error?: undefined }
    | { readonly error: unknown; readonly answer?: undefined };

/**
 * [#38753, ADR-0150 D5, #32354] The judgment of `_env` for a name the
 * registry knows only through disabled packages, once the read naming no
 * package has NOT withheld it (that read's 404 is `_env`'s, decided at the
 * door). A disabled package holds no name, so the holders are the enabled
 * packages that read answers with:
 *
 *  - it serves an item bound to an enabled package (its `packageId`, or the
 *    item's `_packageId` a draft read stamps: a package that holds the name
 *    through a stored row or draft the registry has not read): `_env` is
 *    refused `not-held-by-qualifier` naming that package, as for any name a
 *    package holds and the environment does not;
 *  - it refuses naming packages (its own package-scoped refusal): `_env` is
 *    refused naming the enabled ones among them;
 *  - `undefined` otherwise (an item no enabled package holds, or a failure
 *    that is no refusal): the door admits `_env`, which answers what the
 *    read naming no package answers, as it does with no disabled holder.
 *
 * FROM (`main` 8338d070): the door rethrew the admission's refusal, naming
 * the disabled package, whenever that read served an item or failed.
 */
export function environmentReadRefusalOf(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; name: string },
    disabledHolders: readonly string[],
): (outcome: EnvironmentReadOutcome) => PackageScopedNameRefusedError | undefined {
    return (outcome) => {
        const registry = host.engine?.registry as EnabledHolderRegistry | undefined;
        if (!registry) return undefined;
        const countsNothing = countsForNothing(host, registry, disabledHolders);
        let named: string[];
        if (outcome.error !== undefined) {
            const refusal = packageScopedRefusalOf(outcome.error);
            named = (refusal?.candidates ?? []).flatMap((candidate) => (candidate.kind === 'package' ? [candidate.packageId] : []));
        } else {
            // The plain read states its holder as `packageId`; the draft reads
            // stamp it on the item only (`_packageId`).
            const served = outcome.answer as { item?: { _packageId?: unknown } | null; packageId?: unknown } | null | undefined;
            const holder = served?.item == null ? undefined : served.packageId ?? served.item._packageId;
            named = typeof holder === 'string' && holder !== '' ? [holder] : [];
        }
        const enabled = [...new Set(named)].filter((id) => !countsNothing(id)).sort();
        if (enabled.length === 0) return undefined;
        const base = {
            status: 'refused' as const,
            reason: 'not-held-by-qualifier' as const,
            type: request.type as PackageScopedResolvableType,
            name: request.name,
            callerPackageId: null,
            candidates: enabled.map((packageId) => ({ kind: 'package' as const, packageId })),
        };
        return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
    };
}

/**
 * [#39654] Whether `holder`, the one package the registry serves a name of,
 * holds it only through a stored row: it ships no code artifact of the name
 * (any member of it). Only such a holder can stand beside another enabled
 * package holding the name through a stored row the registry has not read
 * (one bare slot after a reboot). A holder shipping the name in code keeps
 * the admission's own refusal, unmarked ([#32183] CONTROL).
 */
export function holdsOnlyThroughStoredRow(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; name: string },
    holder: string,
): boolean {
    return !shipsInCode(host.engine?.registry as EnabledHolderRegistry | undefined, request.type, request.name, holder);
}

/** Whether `packageId` ships a code artifact of `(type, name)`, any member of it, as `registry` holds it. */
export function shipsInCode(
    registry: Pick<EnabledHolderRegistry, 'getArtifactItem'> | undefined, type: string, name: string, packageId: string,
): boolean {
    const artifact = registry?.getArtifactItem?.(type, name, packageId);
    return isCodeArtifactBody(artifact) && (artifact as { _packageId?: unknown })._packageId === packageId;
}

/**
 * [#39654, ADR-0150 D5] `_env` beside ONE enabled package the registry
 * serves, holding the name only through a stored row
 * ({@link holdsOnlyThroughStoredRow}), of a type the registry reads by package. After a reboot the
 * hydrator lays one stored row into the bare slot of a name (the row stored
 * last), so a name two enabled packages hold only as stored rows has one
 * served holder in the registry, while the read naming no package judges the
 * stored rows and refuses naming both. The admission reads the registry
 * alone, so its refusal named that one package, as if it alone held the name.
 *
 * `refusal` (the admission's, naming the registry's holder) is marked with
 * the admission's `marker` (its `DISABLED_HOLDERS_ONLY_REFUSAL` key: the
 * `_env` doors read it as "ask the read naming no package") and carries the
 * judgment under {@link ENVIRONMENT_READ_REFUSAL}: when that read refuses
 * naming packages, `_env` is refused naming every enabled one among them, in
 * the sorted order {@link environmentReadRefusalOf} names them; when it
 * serves an item (the holder's, or one no package states) or fails with no
 * refusal, `refusal` stands, as before. Where that read withholds the name
 * (no item) the doors admit `_env`, which answers that read's 404, as for
 * every refusal carrying the mark. Returns `refusal`.
 *
 * FROM (`main` c524352c, measured before the change, both registration
 * orders, both save orders): after a reboot `_env` answered `409` naming only
 * the package whose row was stored last, while the read naming no package
 * named both.
 */
export function withEveryEnabledHolderNamed(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; name: string },
    refusal: PackageScopedNameRefusedError,
    marker: symbol,
): PackageScopedNameRefusedError {
    const restate = environmentReadRefusalOf(host, request, []);
    const judge = (outcome: EnvironmentReadOutcome): PackageScopedNameRefusedError =>
        (outcome.error !== undefined ? restate(outcome) : undefined) ?? refusal;
    Object.defineProperty(refusal, marker, { value: true });
    Object.defineProperty(refusal, ENVIRONMENT_READ_REFUSAL, { value: judge });
    return refusal;
}

/**
 * [#38753 (folded #38769), ADR-0150 D3/D5, #32354] The one ENABLED package a
 * write naming no package acts at where the item's rows are bound to two or
 * more packages, a disabled one among them: the holders the read naming no
 * package counts (the registry's served holders and the enabled packages the
 * rows are bound to), when they are exactly one. The read serves that
 * package's item and the bare publish save writes its row, so the bare
 * delete and the bare draft discard remove its row or draft, as the request
 * naming it does, and the disabled package's rows stay where they are.
 *
 * `undefined` otherwise, and the door answers as before: no row bound to a
 * package that counts for nothing, a type the registry does not read by
 * package, the environment's own item, or two or more enabled holders (the
 * refusal naming them, `disabledRowHoldersRefusal`) or none.
 *
 * FROM (`main` 8338d070): both doors refused `409 RESOURCE_CONFLICT` naming
 * the disabled package and the enabled one.
 */
export function soleEnabledRowHolder(
    host: Pick<ProtocolHost, 'engine'>,
    type: string,
    name: string,
    member: string | undefined,
    candidates: readonly string[],
): string | undefined {
    const registry = host.engine?.registry as EnabledHolderRegistry | undefined;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return undefined;
    if (typeof registry.isPackageDisabled !== 'function' || typeof registry.packageScopedHoldersOf !== 'function') return undefined;
    if (typeof registry.getEnvironmentScopedItem === 'function' && registry.getEnvironmentScopedItem(type, name, member) !== undefined) {
        return undefined;
    }
    const every = registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? [];
    const countsNothing = countsForNothing(host, registry, every.filter((id) => registry.isPackageDisabled?.(id) === true));
    if (!candidates.some(countsNothing)) return undefined;
    const enabled = [...new Set([...(registry.packageScopedHoldersOf(type, name, null) ?? []), ...candidates])]
        .filter((id) => !countsNothing(id));
    return enabled.length === 1 ? enabled[0] : undefined;
}

/**
 * [#33385, #38753] The marked refusal `admitEnvironmentQualifier` throws for
 * a name the registry knows only through `disabledHolders`: a signal to the
 * `_env` doors, which ask the read naming no package and answer its 404, or
 * the judgment it carries under {@link ENVIRONMENT_READ_REFUSAL}
 * ({@link environmentReadRefusalOf}). `marker` is the admission's
 * `DISABLED_HOLDERS_ONLY_REFUSAL` key. A disabled package holds no name, so
 * the refusal names none (`candidates` is empty, ADR-0150 D3), and no door
 * answers with it. FROM (`main` 8338d070): it named the disabled packages,
 * and the doors rethrew it as their answer when the read did not withhold
 * the name.
 */
export function disabledHoldersOnlyRefusal(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; name: string },
    disabledHolders: readonly string[],
    marker: symbol,
): PackageScopedNameRefusedError {
    const error = new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'not-held-by-qualifier',
        type: request.type as PackageScopedResolvableType,
        name: request.name,
        callerPackageId: null,
        candidates: [],
        message: `The ${request.type} "${request.name}" is held by no enabled package in the registry, and a disabled `
            + 'package holds no name (ADR-0150 D3): the environment\'s address answers as the read naming no package does.',
    });
    Object.defineProperty(error, marker, { value: true });
    Object.defineProperty(error, ENVIRONMENT_READ_REFUSAL, { value: environmentReadRefusalOf(host, request, disabledHolders) });
    return error;
}

/**
 * [#38753 (folded delete-receipt finding), ADR-0150 D3, #32354] The packages
 * among `packageIds` (the packages an item's stored rows are bound to) that a
 * receipt may say still hold a row: every one but a disabled package and the
 * customization pair of a disabled holder of the name. Their rows stay
 * stored, and a table drop still counts them, but the read naming no package
 * serves none of them, so a delete receipt neither names them nor calls them
 * an overlay the item still carries. FROM (`main` 645e6b15): the receipt
 * said "its row bound to package 'D' remains" of a disabled D.
 */
export function countedRowHolders(
    host: Pick<ProtocolHost, 'engine'>,
    type: string,
    name: string,
    packageIds: readonly string[],
): string[] {
    const registry = host.engine?.registry as EnabledHolderRegistry | undefined;
    if (typeof registry?.isPackageDisabled !== 'function') return [...packageIds];
    const every = registry.packageScopedHoldersOf?.(type, name, null, { includeDisabledPackages: true }) ?? [];
    const countsNothing = countsForNothing(host, registry, every.filter((id) => registry.isPackageDisabled?.(id) === true));
    return packageIds.filter((id) => !countsNothing(id));
}

/**
 * [#38753 (folded delete-receipt finding), ADR-0150 D2/D3, #32354] Whether
 * the code-shipped item a delete receipt calls the artifact default is one a
 * read serves: `false` only when every package that ships `(type, name)` is
 * disabled (a disabled package holds no name, so its code is no default the
 * delete resets to). A name shipped by no package (code with no package
 * stamp) answers `true`, as before. FROM (`main` 645e6b15): the delete of an
 * enabled package's row of a name only a disabled package ships in code
 * answered "reset to artifact default", where without that code it answers
 * "it no longer exists".
 */
export function shippedByCountedPackage(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
    member: string | undefined,
): boolean {
    const registry = host.engine?.registry as EnabledHolderRegistry | undefined;
    if (typeof registry?.isPackageDisabled !== 'function') return true;
    const shippers = [...shippingPackageIds(host.shippedArtifactsOf(type, name, undefined, member))];
    return shippers.length === 0 || shippers.some((id) => registry.isPackageDisabled?.(id) !== true);
}
