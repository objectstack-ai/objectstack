// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # Whose versions the history and rollback doors address (ADR-0150 D3/D4)
 *
 * A type these doors address by package
 * (`PACKAGE_ADDRESSED_HISTORY_META_TYPES`, `@objectstack/spec/api`: every type
 * stored per `(package, name)`, [#42948 ruling 7951138762] `dashboard`,
 * `report`, `app`, `page`, `hook`, `book` and `analytics_cube`, [#43568]
 * `doc`, and [#43742] `view`, `form`, `datasource`, `seed`, `translation`,
 * `position` and `external_catalog`) keeps one `sys_metadata` row per package
 * for a name, and its versions
 * are numbered per name across those rows (`sys_metadata_history`'s unique
 * `(type, name, version)`). So the name's change log interleaves every
 * holder's versions, and a version number alone does not say whose row it may
 * be restored into. `historyMetaItem` and `rollbackMetaItem` ask this module
 * which row slot they address, by the rule `DatabaseLoader` keeps for the
 * metadata service's own history doors (`MetadataManager.getHistory`,
 * `rollback`):
 *
 *  - **naming no package** (the bare door): a name whose active rows are held
 *    by more than one row slot — two packages', or a package's beside the
 *    package-less row — is refused `409` naming every holder
 *    (`ambiguous-in-environment`), before any row is read or written: nothing
 *    picks one (ADR-0150 D3, epic red line 2), except where the bare read
 *    serves the row-held base (#34441 cell 2): there the door addresses the
 *    base's slot, as naming the base does (#34681,
 *    `packagelessRowHeldBaseAddress`). So is, for a type stored per
 *    `(package, name)`, a name the bare plain
 *    read refuses (ADR-0150 D5: a holder in code counts, so two packages
 *    shipping the name are two holders while only one has saved a row): the
 *    registry's resolver (`resolveItem`, the one the plain read asks) throws
 *    that read's own refusal, naming its holders. A name no holder holds
 *    answers as on `main`. A name one holder holds is that holder's slot,
 *    sole (`addressed: false`): its bare history reads its whole log, and its
 *    bare rollback and diff address only that slot's versions (its own, the
 *    environment's, and those attributed to no package), so a version
 *    recorded as another package's (a holder whose row was deleted) is
 *    refused `404 VERSION_NOT_FOUND` naming that package, nothing written
 *    (ruling 7517889498 on the extension types' sibling, the same rule);
 *  - **naming package `P`** (`?package=P`, the `/layers?package=` spelling):
 *    the slot of the row a read naming `P` serves — `P`'s own row, its
 *    `.custom` pair's declared override of `P` (ADR-0146 D2), or the
 *    package-less row that read falls back to — else `P`'s own slot when `P`
 *    ships the name in code and holds no row of it yet. A package that
 *    neither holds a row of the name nor ships it is refused `409` naming
 *    every holder (`not-held-by-qualifier`). [#37130] The package-less row is
 *    `P`'s slot only when `P` ships the name (ADR-0150 D4: that row is then
 *    `P`'s customization): a read naming any other package falls back to it
 *    too, and ⛔ such a package never addresses it.
 *
 * [#37915, ADR-0150 D3] The history READ naming no package (`read: true`)
 * first asks whether only disabled packages hold the name, by the judgment
 * the writes naming no package ask (`packagelessHolderRefusal`, its
 * disabled-holders arm: a registry holder, a code shipper or a stored row's
 * binding, a disabled holder's customization pair counted as that holder).
 * A disabled package holds no name, so the by-name read answers the missing
 * name, and this read answers it too: `404 RESOURCE_NOT_FOUND`, before the
 * two-holder refusal (which would name the disabled holders) and before any
 * version is read. Re-enabled, the log is served as before. The writes of the
 * family (the bare rollback) keep their own refusal, which names the remedy,
 * and the read naming `P` is unchanged.
 *
 * A version belongs to a slot by its history row's attribution
 * (`historyRowAttribution`, `@objectstack/metadata`). A version attributed to
 * no package (recorded before `sys_metadata_history.package_id` was written
 * for this store), or to the environment (M1: a package took over the
 * package-less row, or saved after it was removed), belongs to a slot only
 * while the name has no other slot: with two holders nothing says whose it
 * is, so it is never guessed.
 *
 * [#42948, #34402 ruling A 7666203447, ADR-0150 D3] Beside the row slots, the
 * bare rollback counts the holders the bare read counts
 * ({@link refuseRollbackBesideOwnItemHolders}): a name an enabled package
 * ships in code while another package's OWN item of it is the one stored row
 * has one row slot and two holders. The slot alone answered that row, so the
 * rollback wrote an earlier version over the other package's item.
 *
 * [#42948, #43568, #43742] The types of the list outside `PACKAGE_SLOTTED_STORE_TYPES`
 * record a version's package since they joined the list, so every older
 * version of theirs is attributed to none: the sole-slot rule above decides
 * those, with no back-fill (ruling 7517889498). So a version a deleted copy
 * saved before that change still counts as the one remaining holder's.
 *
 * Named bare, those types ask their row slots and never the registry's
 * resolver: a package that ships the name in code is a holder to their
 * rollback alone, beside another package's own item (above). The history and
 * the diff of one stored row beside a shipper are read as before, and so are
 * all three doors of an environment's overlay of a name two packages ship,
 * which the bare read serves. The ruling refuses neither. A `doc`, and
 * each type of [#43742], counts its row slots alone on all three doors: it is
 * no package-scoped type (`PACKAGE_SCOPED_TYPES`, ADR-0150 D1), so neither
 * {@link ownItemHoldersRefusal} nor the disabled-holders judgment above judges
 * it. Beside a shipper the seal refuses `403` a rollback of a package's row
 * instead, except of a `view` or a `translation`, which open an environment
 * overlay: there the row's own version is restored into the row.
 *
 * Every other type is not addressed by package on these doors: `?package=` is
 * refused `400 VALIDATION_ERROR` there, as `?member=` is on a type with no
 * members, never accepted and dropped (route rule 5).
 */

import {
    PackageScopedNameRefusedError,
    packageScopedRefusalMessage,
    type PackageScopedHolder,
    type PackageScopedRefusal,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES, PACKAGE_SLOTTED_METADATA_TYPES } from '@objectstack/spec/api';
import { ownItemHoldersRefusal } from './protocol-meta-item-face.js';
import { packageScopedRefusalOf } from './protocol-meta-item-reads.js';
import type { ProtocolHost } from './protocol-host.js';
import { memberOption } from './protocol-bundle-members.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import type { HistoryVersionOwner } from './sys-metadata-repository.js';
import { packagelessHolderRefusal, packagelessRowHeldBaseAddress } from './protocol-save.js';
import { metadataItemNotFoundError } from './protocol-client-failures.js';

/** The types these doors address by package; `type` here is always the canonical key. */
const ADDRESSED_TYPES: ReadonlySet<string> = new Set(PACKAGE_ADDRESSED_HISTORY_META_TYPES);

/** Of those, the types whose bare request asks the registry's own judgment too ({@link refuseWhereBareReadRefuses}). */
const REGISTRY_JUDGED_TYPES: ReadonlySet<string> = new Set(PACKAGE_SLOTTED_METADATA_TYPES);

/** What {@link historySlotOf} answers for a door of a by-package type. */
export interface HistorySlot {
    /** The slot the door addresses, and which of the name's versions are its own. */
    readonly owner: HistoryVersionOwner;
    /** Whether the request named the package (`?package=`). */
    readonly addressed: boolean;
    /** Whether the addressed slot holds a stored active row of the name. */
    readonly held: boolean;
}

/** The name's row slots: each bound package, sorted, then the package-less row (`null`). */
async function rowSlotsOf(
    host: Pick<ProtocolHost, 'packagelessAddress'>,
    type: string,
    name: string,
    member: string | undefined,
): Promise<Array<string | null>> {
    const address = await host.packagelessAddress(type, name, member);
    return [...address.candidates, ...(address.unbound ? [null] : [])];
}

function holdersOf(slots: ReadonlyArray<string | null>): PackageScopedHolder[] {
    return slots.map((slot) => (slot === null
        ? { kind: 'environment' as const }
        : { kind: 'package' as const, packageId: slot }));
}

function slotRefusal(
    type: string,
    name: string,
    reason: 'ambiguous-in-environment' | 'not-held-by-qualifier',
    callerPackageId: string | null,
    slots: ReadonlyArray<string | null>,
): PackageScopedNameRefusedError {
    const base: Omit<PackageScopedRefusal, 'message'> = {
        status: 'refused',
        reason,
        type: type as PackageScopedResolvableType,
        name,
        callerPackageId,
        candidates: holdersOf(slots),
    };
    return new PackageScopedNameRefusedError({ ...base, message: packageScopedRefusalMessage(base) });
}

/**
 * `?package=` on a type these doors do not address by package
 * (`PACKAGE_ADDRESSED_HISTORY_META_TYPES`, wider than the types stored per
 * `(package, name)`): refused, as
 * `?member=` is on a type with no members, never accepted and dropped. Asked
 * by both doors before any other gate, so the answer does not depend on
 * which of their early returns the type meets first.
 */
export function refusePackageSelectorOutsideSlottedTypes(type: string, packageId: string | undefined): void {
    if (packageId !== undefined && !ADDRESSED_TYPES.has(type)) throw packageSelectorRefusal(type);
}

function packageSelectorRefusal(type: string): Error {
    const err = new Error(
        `The "package" selector names one holder of a name stored per package, and a '${type}' item is not `
            + 'stored per package: its history is the name\'s alone. Drop "package" from the request.',
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400; param: string };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.param = 'package';
    return err;
}

/**
 * [ADR-0150 D5] The bare plain read's own judgement of a name: the registry's
 * package-scoped resolver, which counts a holder in code as one. Its refusal
 * (a name two packages hold) is thrown as the read throws it; any other
 * answer, or a registry that does not read the type by package, leaves the
 * door to its row slots.
 */
function refuseWhereBareReadRefuses(host: Pick<ProtocolHost, 'engine'>, type: string, name: string, member: string | undefined): void {
    const registry: any = host.engine?.registry;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return;
    if (typeof registry.resolveItem !== 'function') return;
    try {
        registry.resolveItem(type, name, null, member);
    } catch (error) {
        if (packageScopedRefusalOf(error) !== undefined) throw error;
    }
}

/**
 * [#37915, ADR-0150 D3] The bare history read of a name only disabled
 * packages hold: the by-name read's absence, `404 RESOURCE_NOT_FOUND`. Judged
 * as the writes naming no package judge it ({@link packagelessHolderRefusal},
 * its disabled-holders arm), over the name's row slots; that judgment's
 * verdict is read here, never its sentence (a write's remedy, which a read
 * does not owe). `slots` are {@link rowSlotsOf}'s.
 */
function refuseDisabledHoldersOnlyRead(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
    member: string | undefined,
    slots: ReadonlyArray<string | null>,
): void {
    const judged = packagelessHolderRefusal(host, 'save', type, type, name, member, {
        candidates: slots.filter((slot): slot is string => slot !== null),
        unbound: slots.includes(null),
    }, 'disabled-holders');
    if (judged !== undefined) throw metadataItemNotFoundError(type, name);
}

/**
 * [#42948, #34402 ruling A 7666203447, ADR-0150 D3] Throws the refusal a
 * rollback naming no package answers beside a package's OWN stored item of a
 * name another enabled package ships: the judgment of the read naming no
 * package ({@link ownItemHoldersRefusal}), `409 RESOURCE_CONFLICT` naming
 * each holder, nothing written. Returns when there is no such second holder.
 *
 * Every type that judgment covers is one this door addresses by package
 * (pinned in `protocol-history-slots.test.ts`), so `?package=` names the
 * holder whose row is restored: the refusal always has a remedy here.
 */
export async function refuseRollbackBesideOwnItemHolders(
    host: Parameters<typeof ownItemHoldersRefusal>[0], type: string, name: string, member: string | undefined,
): Promise<void> {
    const refusal = await ownItemHoldersRefusal(host, type, name, member);
    if (refusal) throw refusal;
}

/**
 * The row slot a history or rollback request of `(type, name)` addresses —
 * see the module header. `type` is the canonical type key and `member` the
 * resolved bundle member.
 *
 * @returns `undefined` for a type these doors do not address by package named
 *   bare, and for a bare request of a name no row holds: the door answers as
 *   before. A bare request of a name one row slot holds answers that slot,
 *   `sole` and not `addressed`: the rollback and diff doors still judge each
 *   version they address against it (`isVersionOf`), the history read lists
 *   the whole log.
 * @throws a `400 VALIDATION_ERROR` for `?package=` on a type these doors do
 *   not address by package.
 * [#34681, epic ruling 6781691009] A bare request of a name whose rows at the
 * member the read naming no package serves at the row-held base
 * ({@link packagelessRowHeldBaseAddress}) addresses that base's slot, as the
 * same request naming it does: the history, diff and rollback naming no
 * package read and restore the base's versions, never another holder's.
 *
 * @throws a `404 RESOURCE_NOT_FOUND` for a bare `read` of a name only
 *   disabled packages hold ({@link refuseDisabledHoldersOnlyRead}), before
 *   any refusal below.
 * @throws {PackageScopedNameRefusedError} `ambiguous-in-environment` for a
 *   bare request of a name two or more row slots hold (other than a row-held
 *   base's, above), or, for a type stored per `(package, name)`, the bare
 *   plain read's own refusal; `not-held-by-qualifier` for a package that neither
 *   holds a row of the name nor ships it, while any slot holds one (the
 *   package-less row included, which such a package never addresses).
 */
export async function historySlotOf(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'findServedOverlayRow' | 'packagelessAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>,
    request: {
        type: string;
        name: string;
        member?: string;
        packageId?: string;
        /**
         * [#37915] The door is the history read: named bare, a name only
         * disabled packages hold is the by-name read's absence. Omitted by
         * the rollback, which refuses such a name with its remedy, and by
         * the diff.
         */
        read?: boolean;
    },
): Promise<HistorySlot | undefined> {
    const { type, name, member, packageId } = request;
    refusePackageSelectorOutsideSlottedTypes(type, packageId);
    if (!ADDRESSED_TYPES.has(type)) return undefined;
    const slots = await rowSlotsOf(host, type, name, member);
    if (packageId === undefined) {
        if (request.read === true) refuseDisabledHoldersOnlyRead(host, type, name, member, slots);
        if (slots.length > 1) {
            const base = await packagelessRowHeldBaseAddress(host, type, name, member);
            if (base !== undefined) return historySlotOf(host, { ...request, packageId: base });
            throw slotRefusal(type, name, 'ambiguous-in-environment', null, slots);
        }
        if (REGISTRY_JUDGED_TYPES.has(type)) refuseWhereBareReadRefuses(host, type, name, member);
        if (slots.length === 0) return undefined;
        return { owner: { packageId: slots[0] ?? null, sole: true }, addressed: false, held: true };
    }
    // The row a read naming `P` serves: its own, its pair's declared
    // override, or the package-less row it falls back to (`null`, the
    // environment's slot).
    const served = await host.findServedOverlayRow({
        type, name, state: 'active', packageId, ...memberOption(member), servedOverride: true,
    });
    const binding = (served?.row as { package_id?: unknown } | undefined)?.package_id;
    const slot: string | null = served === undefined
        ? packageId
        : typeof binding === 'string' && binding !== '' ? binding : null;
    // [#37130] `P` holds the slot it addresses by a row bound to it (its own,
    // its pair's declared override); the package-less row the read falls back
    // to is held by no package, and is `P`'s only when `P` ships the name.
    const holdsSlot = slot !== null && slots.includes(slot);
    if (!holdsSlot && slots.length > 0
        && !shippingPackageIds(host.shippedArtifactsOf(type, name, undefined, member)).has(packageId)) {
        throw slotRefusal(type, name, 'not-held-by-qualifier', packageId, slots);
    }
    const sole = slots.length === 0 || (slots.length === 1 && slots[0] === slot);
    return { owner: { packageId: slot, sole }, addressed: true, held: slots.includes(slot) };
}
