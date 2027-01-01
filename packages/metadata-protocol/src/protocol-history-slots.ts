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
 *    picks one (ADR-0150 D3, epic red line 2), except in two states whose one
 *    item the bare read serves and, for the history and the diff, beside a
 *    disabled package ([#46255], below). It serves the row-held base (#34441 cell 2):
 *    there the door addresses the base's slot, as naming the base does (#34681,
 *    `packagelessRowHeldBaseAddress`). [#43742] It serves a `.custom` pair's
 *    declared override beside what that overrides (a type outside
 *    `PACKAGE_SCOPED_TYPES`): there the door addresses the pair's slot, as
 *    naming the pair or its base does (below). So is, for a type stored per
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
 * [#43742, ADR-0146 D8 item 2] A declared override and what it overrides are
 * ONE item in several rows ({@link overriddenItemOf}): the pair's row that
 * declares an override of base `X`, beside `X`'s own row (stored before the
 * write naming the base was closed), the package-less row the migration has
 * not moved, or both. The doors naming no package address the row the read
 * naming none serves there, the pair's; naming the pair, or `X`, addresses it
 * too. It is the item's sole slot, so a version attributed to no package, and
 * the environment's own, is the item's, and so is one recorded as `X`'s
 * (`HistoryVersionOwner.overrides`); a version recorded as any other package's
 * is refused `404`. A restore writes the pair's row and no other, and the
 * override write gate refuses a version that declares no override. A third
 * holder, another package's row or another base's pair, makes two holders of
 * the name again: refused `409`. The types of `PACKAGE_SCOPED_TYPES` are
 * refused `409` in this state too.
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
 * [#46255, ADR-0150 D3, ruling 8270032146] The history and the diff naming no
 * package (`enabledHolder: true`) are not refused where two or more row slots
 * hold the name only because a disabled package's rows are counted: they
 * answer for the one ENABLED holder ({@link slotBesideHiddenRows}), by the
 * rows left once those a disabled package hides (`protocol-hidden-rows.ts`)
 * are left out. Not as its sole slot: the disabled package's row is still
 * stored, so a version attributed to no package is not guessed onto the
 * enabled holder. Enabled holders are counted, the by-name read is not copied:
 * a `view`'s serves one of two. With two of them, or an enabled one's row
 * beside the package-less row, the refusal stands, as it does beside a
 * `.custom` pair's declared override unless that is found served; and the
 * rollback never asks this. ⛔ Nothing answered before is answered differently: where a
 * disabled package's row is the ONE slot of a name that enabled packages only
 * ship, both doors still answer that row's versions, and where a disabled
 * package stores no published row (a draft alone, or a row deleted since), a
 * sole slot's history still lists the name's whole log.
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
 * it. Of these, `doc`, `view`, `form` and `translation` take a declared
 * override, the one item in several rows above. Beside a shipper the seal
 * refuses `403` a rollback of a package's row instead, except of a `view` or a
 * `translation`, which open an environment overlay: there the row's own
 * version is restored into the row.
 *
 * Every other type is not addressed by package on these doors: `?package=` is
 * refused `400 VALIDATION_ERROR` there, as `?member=` is on a type with no
 * members, never accepted and dropped (route rule 5).
 */

import {
    PackageScopedNameRefusedError,
    describePackageScopedHolder,
    packageScopedRefusalMessage,
    type PackageScopedHolder,
    type PackageScopedRefusal,
    type PackageScopedResolvableType,
} from '@objectstack/core';
import { isPackageScopedType, itemDiscriminator, pairsOf } from '@objectstack/metadata-core';
import { PACKAGE_ADDRESSED_HISTORY_META_TYPES, PACKAGE_SLOTTED_METADATA_TYPES } from '@objectstack/spec/api';
import { isCustomizationPackage } from '@objectstack/spec/kernel';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { ownItemHoldersRefusal } from './protocol-meta-item-face.js';
import { packageScopedRefusalOf } from './protocol-meta-item-reads.js';
import type { ProtocolHost } from './protocol-host.js';
import {
    FIND_DISABLED_PACKAGE, enabledHoldersOf, hiddenHolderOf, holdersPhrase, withoutHiddenRows,
    type HiddenHolderOf,
} from './protocol-hidden-rows.js';
import { memberOption } from './protocol-bundle-members.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import type { HistoryVersionOwner } from './sys-metadata-repository.js';
import { packagelessHolderRefusal, packagelessRowHeldBaseAddress } from './protocol-save.js';
import { metadataItemNotFoundError } from './protocol-client-failures.js';
import { declaredOverrideBaseOf } from './served-override.js';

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
    hidden?: HiddenHolderOf,
): PackageScopedNameRefusedError {
    const named = slots.filter((slot) => slot === null || hidden?.(slot) === undefined);
    if (named.length < slots.length) return hiddenHoldersRefusal(type, name, callerPackageId, slots, named, hidden!);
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
 * [ADR-0150 D3] {@link slotRefusal} of a request naming no package whose
 * holders include a disabled package or its customization pair: every holder is
 * counted, as before, and only the others (`named`) are named, in the sentence
 * and as `candidates`.
 */
function hiddenHoldersRefusal(
    type: string,
    name: string,
    callerPackageId: string | null,
    slots: ReadonlyArray<string | null>,
    named: ReadonlyArray<string | null>,
    hidden: HiddenHolderOf,
): PackageScopedNameRefusedError {
    const candidates = holdersOf(named);
    const others = slots.filter((slot): slot is string => slot !== null && !named.includes(slot));
    const holders = [...candidates.map(describePackageScopedHolder), holdersPhrase(others, hidden)].join('; ');
    return new PackageScopedNameRefusedError({
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: type as PackageScopedResolvableType,
        name,
        callerPackageId,
        candidates,
        message: `The ${type} "${name}" is held by ${slots.length} ${slots.includes(null) ? 'holders' : 'packages'} in this environment `
            + `and the caller names no package: ${holders}. Nothing picks one of them: address it by its package. ${FIND_DISABLED_PACKAGE}.`,
    });
}

/**
 * [ADR-0150 D3] `error`, the by-name read's own refusal of the name, as the
 * history family answers it to a request naming no package: restated where it
 * names a holder a disabled package hides.
 */
function bareRefusalOf(engine: unknown, type: string, name: string, error: unknown): unknown {
    const refusal = packageScopedRefusalOf(error);
    if (refusal?.reason !== 'ambiguous-in-environment'
        || !refusal.candidates.every((candidate) => candidate.kind === 'package' || candidate.kind === 'environment')) return error;
    const slots = refusal.candidates.map((candidate) => (candidate.kind === 'package' ? candidate.packageId : null));
    const hidden = hiddenHolderOf(engine, type, name, slots);
    return slots.some((slot) => slot !== null && hidden?.(slot) !== undefined)
        ? slotRefusal(type, name, 'ambiguous-in-environment', null, slots, hidden) : error;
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
 * (a name two packages hold) is thrown as the read throws it, less the id of
 * a disabled package ({@link bareRefusalOf}); any other
 * answer, or a registry that does not read the type by package, leaves the
 * door to its row slots.
 */
function refuseWhereBareReadRefuses(
    host: Pick<ProtocolHost, 'engine'>, type: string, name: string, member: string | undefined,
): void {
    const registry: any = host.engine?.registry;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return;
    if (typeof registry.resolveItem !== 'function') return;
    try {
        registry.resolveItem(type, name, null, member);
    } catch (error) {
        if (packageScopedRefusalOf(error) !== undefined) throw bareRefusalOf(host.engine, type, name, error);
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
    if (refusal) throw bareRefusalOf(host.engine, type, name, refusal);
}

/** The row slot a row {@link historySlotOf} read stands in: its package, or `null` for the package-less row. */
function slotOfRow(row: { package_id?: unknown } | null | undefined): string | null {
    const binding = row?.package_id;
    return typeof binding === 'string' && binding !== '' ? binding : null;
}

/** One item stored in several row slots: a declared override beside what it overrides. */
interface OverriddenItem {
    /** The `.custom` pair whose row declares the override. */
    readonly pair: string;
    /** The base package the override is of. */
    readonly base: string;
    /** The slot of the row the read naming no package serves. */
    readonly served: string | null;
}

/**
 * [#43742, ADR-0146 D8 item 2] The one item the row slots of a name hold, when
 * one is the row of a `.custom` pair that declares an override of base package
 * `X` and every other is `X`'s own row or the package-less row; `undefined`
 * for any other set of slots (two packages' rows, a pair's row that declares
 * nothing, a third holder beside these), which holds as many items as it has
 * holders. Judged on the pair's row ({@link declaredOverrideBaseOf}, or the
 * package the read serves it as).
 *
 * `served` is the row the read naming no package serves, asked as that read
 * asks it: the pair's wherever `X` alone ships the item. Where the read
 * serves another of the rows (two packages ship the name, or `X` ships it no
 * more while its row stays), the door follows it there.
 *
 * Only for a type outside `PACKAGE_SCOPED_TYPES`.
 */
async function overriddenItemOf(
    host: Pick<ProtocolHost, 'engine' | 'findServedOverlayRow' | 'packagelessReadAddress' | 'readItemActiveRows'>,
    type: string,
    name: string,
    member: string | undefined,
    slots: ReadonlyArray<string | null>,
): Promise<OverriddenItem | undefined> {
    if (slots.length < 2 || isPackageScopedType(type)) return undefined;
    const [pair, ...otherPairs] = slots.filter((slot): slot is string => isCustomizationPackage(slot));
    if (pair === undefined || otherPairs.length > 0) return undefined;
    // The rows as the read takes them, so a read at no package's address picks the row it picks here.
    const rows = await host.readItemActiveRows(type, name);
    const rowAt = (packageId: string | null | undefined) => host.findServedOverlayRow({
        type, name, state: 'active', ...(packageId !== undefined ? { packageId } : {}), ...memberOption(member), servedOverride: true,
    }, rows);
    const answer = await rowAt(await host.packagelessReadAddress(type, name, member));
    if (answer === undefined) return undefined;
    const served = slotOfRow(answer.row);
    const pairs = served === pair ? answer : await rowAt(pair);
    const base = pairs?.overrideOf ?? declaredOverrideBaseOf(pairs?.row, installedManifestsOfEngine(host.engine));
    if (base === undefined || slots.some((slot) => slot !== pair && slot !== base && slot !== null)) return undefined;
    return { pair, base, served };
}

/** The slot of `item` a door addresses, the item's sole one: the pair's holds the base's versions too. */
function slotOfOverriddenItem(item: OverriddenItem, packageId: string | null): HistorySlot {
    return {
        owner: { packageId, sole: true, ...(packageId === item.pair ? { overrides: item.base } : {}) },
        addressed: true,
        held: true,
    };
}

/**
 * [#46255, ADR-0150 D3] The slot the history and the diff naming no package
 * address where `slots` ({@link rowSlotsOf}'s, every stored one) are two or
 * more only because a disabled package's rows are among them, and exactly one
 * enabled package holds the name: that holder's.
 *
 * `undefined` where no stored row is hidden (no disabled package, or every
 * holder disabled) and where what remains is not one holder's: the refusal the
 * caller was about to throw stands. ⛔ Asked in its place only, so no request
 * answered without this is answered differently.
 */
async function slotBesideHiddenRows(
    host: Parameters<typeof historySlotOf>[0],
    type: string,
    name: string,
    member: string | undefined,
    slots: ReadonlyArray<string | null>,
): Promise<HistorySlot | undefined> {
    const counted = await withoutHiddenRows(host, type, name, member);
    if (counted === host) return undefined;
    const remaining = await rowSlotsOf(counted, type, name, member);
    if (remaining.length === slots.length) return undefined;
    const addressed = (packageId: string | null, held: boolean, overrides?: string): HistorySlot => ({
        owner: { packageId, sole: false, ...(overrides !== undefined ? { overrides } : {}) }, addressed: true, held,
    });
    const shippers = shippingPackageIds(host.shippedArtifactsOf(type, name, undefined, member ?? itemDiscriminator(type, undefined)));
    const hidden = hiddenHolderOf(host.engine, type, name, [...slots, ...shippers]);
    // A disabled package's customization pair that still counts there is no enabled holder.
    if (remaining.some((slot) => slot !== null && hidden?.(slot) !== undefined)) return undefined;
    const known = [...new Set([
        ...(hidden ? enabledHoldersOf(host.engine, type, name, hidden) : []),
        ...[...shippers].filter((id) => hidden?.(id) === undefined),
        ...remaining.filter((slot): slot is string => slot !== null),
    ])].sort();
    const installed = installedManifestsOfEngine(host.engine);
    // A customization pair's row is its base's item, not a second holder's.
    const holders = known.filter((id) => !known.some((other) => other !== id && pairsOf(other, installed).includes(id)));
    if (holders.length !== 1) return undefined;
    if (remaining.length === 0) return addressed(holders[0]!, false);
    if (remaining.length === 1) return addressed(remaining[0] ?? null, true);
    const item = await overriddenItemOf(counted, type, name, member, remaining);
    // `served` still counts the disabled package: another slot than the override's may not be the one the read serves.
    return item !== undefined && item.served === item.pair ? addressed(item.pair, true, item.base) : undefined;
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
 * [#43742] And a bare request of a name whose rows are one item, a declared
 * override beside its base's row or the package-less row
 * ({@link overriddenItemOf}), addresses the row the read naming no package
 * serves, the pair's; so does one naming the pair or the base. Either answer
 * is `addressed`, as the request naming that package is.
 *
 * @throws a `404 RESOURCE_NOT_FOUND` for a bare `read` of a name only
 *   disabled packages hold ({@link refuseDisabledHoldersOnlyRead}), before
 *   any refusal below.
 * @throws {PackageScopedNameRefusedError} `ambiguous-in-environment` for a
 *   bare request of a name two or more row slots hold (other than a row-held
 *   base's or a declared override's, above, and, for the history and the diff,
 *   one enabled holder's beside a disabled package's), or, for a type stored per `(package, name)`, the bare
 *   plain read's own refusal; `not-held-by-qualifier` for a package that neither
 *   holds a row of the name nor ships it, while any slot holds one (the
 *   package-less row included, which such a package never addresses).
 */
export async function historySlotOf(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'findServedOverlayRow' | 'packagelessAddress' | 'packagelessReadAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>,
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
        /**
         * [#46255] The door is the history or the diff: named bare, a name
         * refused only because a disabled package's rows are counted is its
         * one enabled holder's. Omitted by the rollback, which refuses it.
         */
        enabledHolder?: boolean;
    },
): Promise<HistorySlot | undefined> {
    const { type, name, member, packageId } = request;
    refusePackageSelectorOutsideSlottedTypes(type, packageId);
    if (!ADDRESSED_TYPES.has(type)) return undefined;
    const slots = await rowSlotsOf(host, type, name, member);
    const item = await overriddenItemOf(host, type, name, member, slots);
    if (packageId === undefined) {
        if (request.read === true) refuseDisabledHoldersOnlyRead(host, type, name, member, slots);
        if (item !== undefined) return slotOfOverriddenItem(item, item.served);
        if (slots.length > 1) {
            const base = await packagelessRowHeldBaseAddress(host, type, name, member);
            if (base !== undefined) return historySlotOf(host, { ...request, packageId: base });
            const beside = request.enabledHolder === true ? await slotBesideHiddenRows(host, type, name, member, slots) : undefined;
            if (beside !== undefined) return beside;
            throw slotRefusal(
                type, name, 'ambiguous-in-environment', null, slots,
                hiddenHolderOf(host.engine, type, name, slots),
            );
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
    const slot: string | null = served === undefined ? packageId : slotOfRow(served.row);
    if (item !== undefined && (packageId === item.pair || packageId === item.base)) return slotOfOverriddenItem(item, slot);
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
