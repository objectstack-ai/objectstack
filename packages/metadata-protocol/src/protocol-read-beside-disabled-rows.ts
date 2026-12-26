// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44343, #44158, #44156, ADR-0150 D3, rulings 6893582352 and #37499] The
 * by-name read naming no package, beside the stored rows of a disabled
 * package: it answers what the list answers, whichever row was loaded first.
 *
 * The registry keeps one entry per name for most types, the row loaded last,
 * so judged from the registry alone a disabled package that holds the name
 * through a stored row was seen or missed by load order. The rows name every
 * holder. Three answers come from them here:
 *
 *  - {@link rowReadBesideDisabled}: the enabled package that holds the name
 *    is what the read serves, for the types the registry does not read by
 *    package. `servedRowHolderOf` answers that already for the types it does;
 *  - {@link disabledRowHolderOf}: a row of no package beside rows of disabled
 *    packages alone customizes a disabled package's item, and is withheld;
 *  - {@link servesEnvironmentObjectBesideDisabledRow}: an object the registry
 *    holds as the environment's own is served from the environment's row,
 *    never from a disabled package's.
 *
 * FROM (`main` b316e6d4): the first answered no item, or the row of no
 * package, unless the enabled package's row was loaded first; the second
 * served the row of no package when it was loaded first; the third served the
 * disabled package's body.
 */

import { pairsOf } from '@objectstack/metadata-core';
import { pluralToSingular } from '@objectstack/spec/shared';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import type { MetaItemFaceHost } from './protocol-meta-item-face.js';
import { actionKeyHoldersOf } from './protocol-withheld-row-holder.js';
import { rowMatchesOverlayWhere } from './protocol.js';
import { actionRowsBindingObjectOf, isPackageBoundRow } from './sys-metadata-repository.js';

/** The protocol reads the judgments below take, typed as the item face's. */
type DisabledRowsHost = Pick<MetaItemFaceHost,
    'engine' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'declinesStoredRow' | 'rethrowUnlessMetadataStoreUnprovisioned'>;
type ActiveRow = Awaited<ReturnType<DisabledRowsHost['readItemActiveRows']>>[number];

/** Whether any installed package is disabled; with none, no judgment here reads a row. */
function anyPackageDisabled(registry: any): boolean {
    if (typeof registry?.isPackageDisabled !== 'function' || typeof registry.packageScopedHoldersOf !== 'function') return false;
    return typeof registry.getAllPackages !== 'function'
        || (registry.getAllPackages() as ReadonlyArray<{ enabled?: unknown; status?: unknown } | undefined>)
            .some((pkg) => pkg?.enabled === false || pkg?.status === 'disabled');
}

/** The item's active rows at `member`, from `preread` when the caller read them; a store that is not provisioned holds none. */
async function activeRowsAt(
    host: DisabledRowsHost,
    type: string, name: string, member: string | undefined, preread?: readonly ActiveRow[],
): Promise<ActiveRow[]> {
    const singular = pluralToSingular(type);
    const where = { type: singular, name, state: 'active', ...overlayMemberWhere(singular, member) };
    try {
        return (preread ?? await host.readItemActiveRows(type, name)).filter((row) => rowMatchesOverlayWhere(row, where));
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return [];
    }
}

/** The body of a stored row; `undefined` when it does not parse. */
function bodyOf(row: { metadata?: unknown }): unknown {
    try {
        return typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
        return undefined;
    }
}

/**
 * The packages `rows` make a holder of the name: each package a row is bound
 * to, less a customization pair of another holder (its rows are that
 * holder's, #32354) and, among the enabled ones, a row the reads decline.
 * `pairs`: the customization pairs set aside, which the registry may count.
 */
function rowHoldersOf(host: DisabledRowsHost, type: string, name: string, rows: readonly ActiveRow[]): { enabled: string[]; disabled: string[]; pairs: string[] } {
    const registry: any = host.engine?.registry;
    const off = (id: string): boolean => registry.isPackageDisabled(id) === true;
    const bound = rows.filter(isPackageBoundRow);
    const known: string[] = [
        ...(registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? []),
        ...bound.map((row) => String(row.package_id)),
    ];
    const installed = installedManifestsOfEngine(host.engine);
    const holding = bound.filter((row) => !known.some((id) => id !== row.package_id && pairsOf(id, installed).includes(String(row.package_id))));
    return {
        pairs: bound.filter((row) => !holding.includes(row)).map((row) => String(row.package_id)),
        enabled: [...new Set(holding.filter((row) => !off(String(row.package_id)) && !host.declinesStoredRow(type, name, row)).map((row) => String(row.package_id)))],
        disabled: [...new Set(holding.filter((row) => off(String(row.package_id))).map((row) => String(row.package_id)))],
    };
}

/** What holds a name beside a disabled package's stored row ({@link rowReadBesideDisabled}). */
export interface RowReadBesideDisabled {
    /** The enabled packages that hold the name, sorted; never empty. */
    readonly packageIds: readonly string[];
    /**
     * Of two or more, or of one and its own customization pair, whose row is
     * stored first: a package's, or that of no package (`null`). `undefined`
     * for one holder alone, and for an `action` two or more hold, which no
     * read serves one of.
     */
    readonly first?: string | null;
    /**
     * The one holder's own customization pair stores a row too. The reads
     * serve the row stored first (`first`); every other door is left as it
     * was, since it cannot say which of the two is meant.
     */
    readonly besideOwnPair?: true;
}

/**
 * What the read of `(type, name)` naming no package takes beside a disabled
 * package's stored row, for a type the registry does not read by package. It
 * is what the read takes when the disabled package's row is not stored:
 *
 *  - one enabled package holds the name: that package's address, or, where
 *    its own customization pair stores a row too, the row stored first
 *    ({@link RowReadBesideDisabled.besideOwnPair});
 *  - two or more do: the item read serves the row stored first, of an enabled
 *    package or of no package ({@link RowReadBesideDisabled.first}). The
 *    layered door and the save refuse the name, naming the enabled holders,
 *    and so does every read of an `action`.
 *
 * `undefined` leaves the read as it was: no disabled package's row is stored,
 * no enabled package holds the name, or a package ships the name in code (the
 * code layers are judged by the reads themselves), an `action` that package
 * ships beside its own pair's row included.
 *
 * An `action` is judged at its key, `(object, name)` (ADR-0150 D4). The
 * environment's own action, on an object no package binds the name to,
 * answers first and is left as it was. Otherwise the enabled holders are
 * counted on every object, those that ship the action in code included: a row
 * of no package on the disabled package's object is hidden with that package,
 * and the name is then the enabled packages'.
 *
 * `draft`: the read is a draft read or a preview. A draft follows the draft
 * address, which the published rows of two or more holders, or of a holder and
 * its pair, do not decide: those answer `undefined` where a draft is stored
 * that no disable hides. With none, the preview is the published read, and is
 * judged as one. An action the holder ships
 * in code has no stored row of the holder's to bind a draft to, so a draft of
 * no package, or of the holder's own customization pair, is read at no
 * package's address, as it is with no disabled package's row stored.
 */
export async function rowReadBesideDisabled(
    host: DisabledRowsHost & Pick<MetaItemFaceHost, 'packagelessAddress'>,
    type: string, name: string, member: string | undefined, draft = false,
): Promise<RowReadBesideDisabled | undefined> {
    const registry: any = host.engine?.registry;
    if (type === 'object' || type === 'package' || registry?.readsByPackage?.(type) !== false || !anyPackageDisabled(registry)) return undefined;
    const isAction = type === 'action';
    if (!isAction && shippingPackageIds(host.shippedArtifactsOf(type, name)).size > 0) return undefined;
    const rows = await activeRowsAt(host, type, name, member);
    const holders = rowHoldersOf(host, type, name, rows);
    if (holders.disabled.length === 0) return undefined;
    if (isAction && rows.some((row) => {
        if (isPackageBoundRow(row)) return false;
        const body = bodyOf(row);
        return body !== undefined && actionRowsBindingObjectOf(body, rows.filter(isPackageBoundRow)).length === 0
            && actionKeyHoldersOf(registry, name, body).length === 0;
    })) return undefined;
    const registered: readonly string[] = isAction ? registry.packageScopedHoldersOf(type, name, null) ?? [] : [];
    const packageIds = [...new Set([...holders.enabled, ...registered.filter((id) => !holders.pairs.includes(id))])].sort();
    if (packageIds.length === 0) return undefined;
    const installed = installedManifestsOfEngine(host.engine);
    const drafts = draft ? await host.packagelessAddress(type, name, member, 'draft') : undefined;
    const hidden = holders.disabled.flatMap((id) => [id, ...pairsOf(id, installed)]);
    const showsDraft = drafts !== undefined && (drafts.unbound || drafts.candidates.some((id) => !hidden.includes(id)));
    if (packageIds.length === 1) {
        const [holder] = packageIds;
        const ownPairs = pairsOf(holder, installed);
        const ships = isAction && shippingPackageIds(host.shippedArtifactsOf(type, name)).has(holder);
        if (holders.pairs.some((id) => ownPairs.includes(id))) {
            return showsDraft || ships ? undefined : { packageIds, besideOwnPair: true, first: firstStoredOf(host, type, name, rows, [holder, ...ownPairs]) };
        }
        if (ships && drafts !== undefined
            && (drafts.unbound || drafts.candidates.some((id) => ownPairs.includes(id)))) return undefined;
        return { packageIds };
    }
    if (isAction) return { packageIds };
    return showsDraft ? undefined : { packageIds, first: firstStoredOf(host, type, name, rows, holders.enabled) };
}

/** Whose row is stored first of those bound to one of `packageIds` or to no package (`null`), less the rows the reads decline; `undefined` for none. */
function firstStoredOf(host: DisabledRowsHost, type: string, name: string, rows: readonly ActiveRow[], packageIds: readonly string[]): string | null | undefined {
    const first = rows.find((row) => !host.declinesStoredRow(type, name, row)
        && (!isPackageBoundRow(row) || packageIds.includes(String(row.package_id))));
    if (first === undefined) return undefined;
    return isPackageBoundRow(first) ? String(first.package_id) : null;
}

/**
 * The disabled package a row of no package (`item`, which the read naming no
 * package reached) is withheld with, judged over the stored rows: every
 * package holding the name at the row's key is disabled, and one of them
 * holds it through a stored row the registry did not count. `undefined` when
 * the row is served. The registry's own answer for the holders it does count
 * is `packagelessRowWithheldHolder`.
 */
export async function disabledRowHolderOf(
    host: DisabledRowsHost,
    request: { readonly type: string; readonly name: string; readonly member?: string },
    item: unknown,
    preread?: readonly ActiveRow[],
): Promise<string | undefined> {
    const { type, name, member } = request;
    const registry: any = host.engine?.registry;
    if (type === 'object' || type === 'package' || item === null || typeof item !== 'object' || !anyPackageDisabled(registry)) return undefined;
    const stamp = (item as { _packageId?: unknown })._packageId;
    if (typeof stamp === 'string' && stamp !== '' && stamp !== 'sys_metadata') return undefined;
    const off = (id: string): boolean => registry.isPackageDisabled(id) === true;
    const registered: readonly string[] = type === 'action'
        ? actionKeyHoldersOf(registry, name, item)
        : registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? [];
    if (registered.some((id) => !off(id))) return undefined;
    const rows = await activeRowsAt(host, type, name, member, preread);
    const holders = rowHoldersOf(host, type, name, type === 'action' ? actionRowsBindingObjectOf(item, rows) : rows);
    return holders.enabled.length === 0 ? holders.disabled[0] : undefined;
}

/**
 * Whether the read of the object `name` naming no package serves the
 * environment's own row: a row of no package is stored, and every package
 * that stores the object beside it is disabled. An object whose registered
 * name is a disabled package's never reaches this, it is refused
 * `404 OBJECT_PACKAGE_DISABLED` first, so the registry holds the object as the
 * environment's, as the list shows it. Nor is an object a package ships in
 * code the environment's; the name rules refuse that arrangement today, so no
 * test reaches the check.
 */
export async function servesEnvironmentObjectBesideDisabledRow(host: DisabledRowsHost, name: string): Promise<boolean> {
    if (!anyPackageDisabled(host.engine?.registry) || shippingPackageIds(host.shippedArtifactsOf('object', name)).size > 0) return false;
    const rows = (await activeRowsAt(host, 'object', name, undefined)).filter((row) => !host.declinesStoredRow('object', name, row));
    const bound = rows.filter(isPackageBoundRow);
    const registry: any = host.engine?.registry;
    return bound.length > 0 && bound.length < rows.length
        && bound.every((row) => registry.isPackageDisabled(String(row.package_id)) === true);
}
