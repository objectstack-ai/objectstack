// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42323, ADR-0150 D3/D4, ADR-0048] A delete removes the row the read at the
 * same address serves, where that row is the environment's own package-less
 * one. Two addresses reached another row, or none:
 *
 *  - **naming no package**, beside a stored row of a DISABLED package: the
 *    read serves the environment's row (a disabled package holds no name),
 *    and the delete removed the disabled package's row, the one package the
 *    stored rows are bound to. Enabling the package again did not bring its
 *    item back ({@link bareRemovalTakesEnvironmentRow}).
 *  - **naming the package that ships the item**, which stores no row of its
 *    own: the read serves the environment's row as that package's
 *    customization, and the delete answered that nothing was deleted, so no
 *    request naming the package could reset it ({@link environmentRowServedAt}).
 *
 * Both ask the read itself ({@link ProtocolHost.readMetaItemFace}) which stored
 * row it serves ({@link servedStoredRowOf}). At the shipping package's address
 * nothing is removed where the read refuses or serves anything else. Naming no
 * package, two more cases remove the package-less row though the read serves
 * another item or none: only disabled packages hold rows beside it, and an
 * enabled package ships the item; or two or more enabled packages hold the
 * name, so that no one of them is meant ({@link bareRemovalTakesEnvironmentRow}).
 *
 * The removal at the shipping package's address runs the delete door once more
 * on the environment's row ({@link asEnvironmentRowRemoval}), so the version
 * compare, the history tombstone, the registry heal, the projection and the
 * mutation event all name the row that is removed.
 */

import type { DeleteMetaItemRequest } from './protocol-door-requests.js';
import { countedRowHolders } from './protocol-enabled-holders.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { isPackageLessRow } from './protocol-exact-qualifier.js';
import type { ProtocolHost } from './protocol-host.js';
import { remainingRowsPhrase } from './protocol-authoring-refusals.js';
import { memberOption } from './protocol-bundle-members.js';
import { packagelessHolderRefusal } from './protocol-save.js';
import { servedStoredRowOf } from './served-stored-row.js';

/** The item, and the lifecycle state of the row, a delete addresses. */
interface RemovalAddress {
    readonly type: string;
    readonly name: string;
    readonly state: 'active' | 'draft';
    readonly member?: string;
}

/**
 * Is `error` the read's own refusal, so it serves no row here: a declared 4xx
 * (two holders, not held by the package named, no pending draft), or the `501`
 * of an engine whose registry cannot judge the address? Anything else is a
 * read that did not happen.
 */
function readRefused(error: unknown): boolean {
    const status = (error as { status?: unknown } | null | undefined)?.status;
    return typeof status === 'number' && ((status >= 400 && status < 500) || status === 501);
}

/**
 * Whether the read of `address` naming `packageId` (none: `undefined`) serves
 * the environment's package-less row. A read that failed travels to the
 * caller: it is never an answer about which row is served.
 */
async function readServesPackageLessRow(
    host: Pick<ProtocolHost, 'readMetaItemFace'>,
    address: RemovalAddress,
    packageId: string | undefined,
): Promise<boolean> {
    let answer: unknown;
    try {
        answer = await host.readMetaItemFace({
            type: address.type,
            name: address.name,
            ...(packageId !== undefined ? { packageId } : {}),
            ...(address.state === 'draft' ? { state: 'draft' as const } : {}),
            ...memberOption(address.member),
        }, 'served');
    } catch (error) {
        if (!readRefused(error)) throw error;
        return false;
    }
    const row = servedStoredRowOf(answer);
    return row !== undefined && isPackageLessRow(row);
}

/**
 * Whether a delete (or a draft discard) naming no package removes the
 * environment's package-less row though other rows of the item are bound to
 * packages (`holders`). Answered only where a package-less row is stored.
 *
 * [#48176] First, a delete of the published row beside the row of ONE package,
 * of a name two or more enabled packages hold: without the package-less row
 * the delete is refused naming them ({@link packagelessHolderRefusal}), so the
 * one package the stored rows happen to be bound to is not what it addresses.
 * It removes the package-less row, which no other address reaches. FROM
 * (`main` 5e32d64d): it removed that package's row, the customization in use,
 * and left the unserved one the start-up line `metadata_sealed_overlay_unserved`
 * had told the administrator to delete. A name one enabled package holds is
 * not such a name: there the read naming no package serves that package's item
 * as customized, and the delete resets what the read shows, as before.
 *
 * Otherwise it is asked only where one of the `holders` counts for nothing (a
 * disabled package, {@link countedRowHolders}); with every holder enabled the
 * delete's address is the read's already. Nor does a delete of the published row ask it where
 * two or more holders count: it refuses that name, naming no package, as it
 * does without the disabled ones ([#44158]). A draft discard still asks: a
 * published row in the disabled package's own `.custom` package counts, and
 * the draft of no package is the one the read shows there. Otherwise:
 *
 *  - the read naming no package serves the package-less row; or
 *  - every one of the `holders` counts for nothing and an enabled package
 *    ships the item, so without the disabled packages the package-less row is
 *    the one row stored ([#38753]: each door answers as it answers without the
 *    disabled package). That read serves another item, or none, there: a
 *    sealed type's package-less row is declined, and the draft read may
 *    withhold the disabled package's draft instead of reaching the
 *    environment's.
 *
 * A name only disabled packages hold is neither: its package-less row is
 * hidden with them, and the delete's own refusal answers it. [#44158] Nor is
 * an `object` whose holders are all disabled, though the read serves the
 * environment's own row of it: no write lands on a hidden item while only
 * disabled packages hold the name (ADR-0150 D3, its 2026-12-18 note).
 */
export async function bareRemovalTakesEnvironmentRow(
    host: Pick<ProtocolHost, 'engine' | 'readMetaItemFace' | 'shippedArtifactsOf'>,
    address: RemovalAddress,
    rows: { readonly unbound: boolean },
    holders: readonly string[],
): Promise<boolean> {
    if (!rows.unbound) return false;
    if (address.state === 'active' && holders.length === 1 && heldByTwoEnabledPackages(host, address, holders)) return true;
    const counted = countedRowHolders(host, address.type, address.name, holders);
    if (counted.length === holders.length || (address.state === 'active' && counted.length > 1)) return false;
    const hiddenObject = address.type === 'object' && counted.length === 0;
    if (!hiddenObject && await readServesPackageLessRow(host, address, undefined)) return true;
    const shippers = shippingPackageIds(host.shippedArtifactsOf(address.type, address.name, undefined, address.member));
    return counted.length === 0 && countedRowHolders(host, address.type, address.name, [...shippers]).length > 0;
}

/**
 * [#48176] Whether the delete naming no package would be refused for two
 * enabled holders of the name were the package-less row not stored: the door's
 * own refusal, asked as if it were not, less its disabled-holders judgment.
 */
function heldByTwoEnabledPackages(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    address: RemovalAddress,
    holders: readonly string[],
): boolean {
    const refusal = (arms: 'all' | 'disabled-holders') => packagelessHolderRefusal(
        host, 'delete', address.type, address.type, address.name, address.member,
        { candidates: holders, unbound: false }, arms,
    );
    return refusal('all') !== undefined && refusal('disabled-holders') === undefined;
}

/** The requests of {@link asEnvironmentRowRemoval}, by identity: no member of the request shape, so no transport can send it. */
const ENVIRONMENT_ROW_REMOVALS = new WeakSet<object>();

/** Whether `request` is the delete of the environment's own row that {@link asEnvironmentRowRemoval} built. */
export function isEnvironmentRowRemoval(request: object): boolean {
    return ENVIRONMENT_ROW_REMOVALS.has(request);
}

/** `request`, addressed to the environment's own row instead of the package it names. */
function asEnvironmentRowRemoval(request: DeleteMetaItemRequest): DeleteMetaItemRequest {
    const { packageId: _named, ...rest } = request;
    ENVIRONMENT_ROW_REMOVALS.add(rest);
    return rest;
}

/** The deletes that remove a package's own stored rows and nothing else, by identity. */
const OWN_ROW_REMOVALS = new WeakSet<object>();

/**
 * Mark `request` as the removal of the named package's OWN stored row: the
 * uninstall of a package, which deletes each row it read under that package.
 * Where such a row is already gone it removes nothing, never the
 * environment's row beside it.
 */
export function asOwnRowRemoval<T extends object>(request: T): T {
    OWN_ROW_REMOVALS.add(request);
    return request;
}

/** Whether `request` is one {@link asOwnRowRemoval} marked. */
export function isOwnRowRemoval(request: object): boolean {
    return OWN_ROW_REMOVALS.has(request);
}

/**
 * Whether a delete naming `packageId`, which stores no row of the item,
 * removes the environment's package-less row: `packageId` ships the item, the
 * type takes an environment's customization, and the read naming `packageId`
 * serves that row at this moment. `false` keeps the delete's answer that
 * nothing was deleted: a package that does not ship the item, a sealed type,
 * a disabled package, or a name the read refuses (`409`, two holders).
 *
 * `false` too where a delete naming no package is closed for this row
 * ({@link ProtocolHost.packagelessOverlayWriteRefusal}, ADR-0146 D11): there
 * the row moves into the package's customization pair, and naming the
 * shipping package is no way around that close. The receipt then says so
 * ({@link closedEnvironmentRowRemedy}).
 */
export async function environmentRowServedAt(
    host: Pick<ProtocolHost, 'isOverlayAllowed' | 'packagelessOverlayWriteRefusal' | 'readMetaItemFace' | 'shippedArtifactsOf'>,
    address: CustomizationAddress,
    packageId: string,
): Promise<boolean> {
    if (!shipsCustomizableItem(host, address, packageId)) return false;
    if (await packagelessDeleteClose(host, address)) return false;
    return readServesPackageLessRow(host, { ...address, state: 'active' }, packageId);
}

/** The item, and its bundle member, whose environment customization a delete naming the shipping package asks about. */
type CustomizationAddress = Pick<RemovalAddress, 'type' | 'name' | 'member'>;

/** Whether `packageId` ships the item, of a type that takes an environment's customization. */
function shipsCustomizableItem(
    host: Pick<ProtocolHost, 'isOverlayAllowed' | 'shippedArtifactsOf'>,
    address: CustomizationAddress,
    packageId: string,
): boolean {
    return host.isOverlayAllowed(address.type)
        && shippingPackageIds(host.shippedArtifactsOf(address.type, address.name, undefined, address.member)).has(packageId);
}

/** The refusal a delete naming no package answers for the item (ADR-0146 D11), or `null` where that delete is open. */
function packagelessDeleteClose(
    host: Pick<ProtocolHost, 'packagelessOverlayWriteRefusal'>,
    address: CustomizationAddress,
): Promise<Error | null> {
    return host.packagelessOverlayWriteRefusal({
        type: address.type, name: address.name, state: 'active', ...memberOption(address.member),
    }, 'delete');
}

/**
 * [#43367, ADR-0146 D11] What the receipt of a delete naming `packageId` says
 * after "nothing was deleted", where the read naming `packageId` serves the
 * environment's package-less row and that row was kept because the delete
 * naming no package is closed for it: that refusal's own sentence, so both
 * deletes say where the customization is removed in one spelling. For a
 * package with a customization pair it names the pair and the command that
 * moves the row there; for a kernel package, which has no pair, it says so and
 * names none.
 *
 * Empty everywhere else: a package that does not ship the item, a type or a
 * package whose package-less row the same delete removes
 * ({@link environmentRowServedAt}), or a read that serves another item or
 * refuses, where no customization is served at this address.
 */
export async function closedEnvironmentRowRemedy(
    host: Pick<ProtocolHost, 'isOverlayAllowed' | 'packagelessOverlayWriteRefusal' | 'readMetaItemFace' | 'shippedArtifactsOf'>,
    address: CustomizationAddress,
    packageId: string,
): Promise<string> {
    if (!shipsCustomizableItem(host, address, packageId)) return '';
    const closed = await packagelessDeleteClose(host, address);
    if (closed === null) return '';
    return await readServesPackageLessRow(host, { ...address, state: 'active' }, packageId) ? ` ${closed.message}` : '';
}

/**
 * [#44202, ADR-0146 D11] What the receipt of a delete that removed a package's
 * row says where the environment's older package-less row is stored beside it
 * and the read naming no package serves that row from now on: that an older
 * customization shows again, and how to remove it. Asked AFTER the removal, of
 * the read itself, so a row no read serves (two packages ship the name) is
 * never said to show. Nor is a row that read declines and a hydrated registry
 * copy still shows (`datasource`, `position`). `shipped`: whether an artifact
 * of the item remains beneath; without one, that row is no customization.
 *
 * How it is removed is what the delete naming no package answers now. Closed
 * ({@link packagelessDeleteClose}): that refusal's own sentence, which names
 * the package's customization pair and the command that moves the row there.
 * Open: the same delete, sent naming no package.
 *
 * FROM (`main` fc1962f7): the receipt ended at "its package-less row remains",
 * and the item the administrator had reset showed an older customization.
 *
 * ⛔ The removal is done when this is asked, so a read that fails never fails
 * the delete: the receipt then says that what shows now was not read.
 */
export async function olderCustomizationShownAgain(
    host: Pick<ProtocolHost, 'packagelessOverlayWriteRefusal' | 'readMetaItemFace'>,
    address: CustomizationAddress,
    shipped: boolean,
): Promise<string> {
    const older = shipped ? 'an older customization' : 'an older version of the item';
    try {
        if (!await readServesPackageLessRow(host, { ...address, state: 'active' }, undefined)) return '';
        const closed = await packagelessDeleteClose(host, address);
        return ` That row is ${older}, and it is in effect again. To remove it too: ${closed !== null
            ? closed.message
            : 'send this delete once more, naming no package.'}`;
    } catch {
        return ` That row is ${older}; whether it is in effect again could not be read, so open the item to see.`;
    }
}

/**
 * Remove the environment's row a delete naming the shipping package reached
 * ({@link environmentRowServedAt}), and say so: the receipt is the delete of
 * that row's own, with a message naming the environment's customization and
 * what is still stored (`countedHolders`, the enabled packages' rows).
 */
export async function removeEnvironmentRowServedAt(
    host: Pick<ProtocolHost, 'deleteMetaItemUnaudited'>,
    request: DeleteMetaItemRequest,
    packageId: string,
    countedHolders: readonly string[],
): ReturnType<ProtocolHost['deleteMetaItemUnaudited']> {
    const receipt = await host.deleteMetaItemUnaudited(asEnvironmentRowRemoval(request));
    if (receipt.reset !== true) return receipt;
    const remains = countedHolders.length > 0 ? `; ${remainingRowsPhrase(countedHolders, false, 'row')}` : '';
    return {
        ...receipt,
        message: `The environment's customization of ${request.type}/${request.name} was removed: package '${packageId}' ships the item, `
            + `stores no row of its own, and served that customization${remains}. [seq=${receipt.seq}]`,
    };
}
