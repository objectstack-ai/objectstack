// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43184, #44156, ADR-0150 D3/D4, rulings 6893582352 and #37499] Which stored
 * rows and drafts of a name count for a request that names no package: the ONE
 * judgment, taken by the address of every door that writes there (the save, the
 * draft save, the per-item publish, the draft discard, the delete) and by the
 * draft address the draft read, the preview and `/layers` share with them.
 *
 * A disabled package holds no name. So while at least one ENABLED package holds
 * the name, the request is answered as if these were not stored
 * ({@link hiddenRowsOf}):
 *
 *  - the disabled package's rows and drafts;
 *  - those of its customization pair (`<base>.custom`), where it holds the name:
 *    by a published row or by what it ships;
 *  - of an `action`, a row or draft of no package on an object only such
 *    packages use: it customizes the disabled package's action (D4).
 *
 * One answer differs from that: where the only published rows are such ones, of
 * an item one enabled package ships, that package is the address. The save and
 * the draft save are bound to it, and a draft is published into it, never
 * stored under none ({@link shipperBesideHiddenRowsOf}).
 *
 * They stay stored, and a request that names their package reaches them as
 * before. Nothing is hidden here, and the doors' own refusals answer, where:
 *
 *  - no installed package is disabled: no row is read for this judgment;
 *  - every package holding the name is disabled. For the save of an `action`,
 *    the name is held at its key `(object, name)`: every package using the
 *    object the saved body names is disabled, though an enabled one uses the
 *    name on another object;
 *  - the item is an `object`, whose registered name belongs to one package, or
 *    a `package`, which a disable never hides.
 *
 * A package that stores only a draft does not hold the name. Beside a disabled
 * package that stores no published row its draft is still the one the draft
 * doors reach; beside one that does, today's refusals stay.
 *
 * FROM (`main` b3d02b5c): each door read the raw bindings and corrected them
 * with a refusal of its own, so beside an enabled package's item most of these
 * requests answered `409`, and some acted on a draft no read shows.
 *
 * The repository asks the same judgment of the rows it reads inside its write
 * (`resolveWriteHead`), so a draft lands where the door judged it.
 */

import { itemDiscriminator, pairsOf } from '@objectstack/metadata-core';
import { pluralToSingular } from '@objectstack/spec/shared';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import { lookupArtifactItem, shippedArtifactsOf, shippingPackagesOf } from './protocol-artifact-lookup.js';
import type { ProtocolHost } from './protocol-host.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { rowMatchesOverlayWhere } from './protocol-overlay-merge.js';
import { actionKeyHoldersOf } from './protocol-withheld-row-holder.js';
import { actionRowsBindingObjectOf, isPackageBoundRow } from './sys-metadata-repository.js';

/** A stored row, as far as the judgments here read it. */
interface StoredRow {
    readonly package_id?: unknown;
    readonly metadata?: unknown;
}

/** Whether any installed package is disabled; with none, no judgment reads a row for it. */
export function anyPackageDisabled(registry: any): boolean {
    if (typeof registry?.isPackageDisabled !== 'function' || typeof registry.packageScopedHoldersOf !== 'function') return false;
    return typeof registry.getAllPackages !== 'function'
        || (registry.getAllPackages() as ReadonlyArray<{ enabled?: unknown; status?: unknown } | undefined>)
            .some((pkg) => pkg?.enabled === false || pkg?.status === 'disabled');
}

/** Whether `packageId` is the customization pair (`<base>.custom`) of a disabled installed package. */
export function isPairOfDisabledPackage(engine: unknown, packageId: string): boolean {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    if (!anyPackageDisabled(registry)) return false;
    const installed = installedManifestsOfEngine(engine);
    return ((registry.getAllPackages?.() ?? []) as ReadonlyArray<{ manifest?: { id?: unknown } } | undefined>)
        .some((pkg) => typeof pkg?.manifest?.id === 'string' && registry.isPackageDisabled(pkg.manifest.id) === true
            && pairsOf(pkg.manifest.id, installed).includes(packageId));
}

/**
 * The packages the published `rows` make a holder of the name: each package a
 * row is bound to, less a customization pair of another holder (its rows are
 * that holder's, #32354) and, among the enabled ones, a row the reads decline
 * (`declines`). `pairs`: the customization pairs set aside, which the registry
 * may count.
 */
export function rowHoldersOf<R extends StoredRow>(
    engine: unknown, type: string, name: string, rows: readonly R[], declines?: (row: R) => boolean,
): { enabled: string[]; disabled: string[]; pairs: string[] } {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    const off = (id: string): boolean => registry.isPackageDisabled(id) === true;
    const bound = rows.filter(isPackageBoundRow);
    const known: string[] = [
        ...(registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? []),
        ...bound.map((row) => String(row.package_id)),
    ];
    const installed = installedManifestsOfEngine(engine);
    const holding = bound.filter((row) => !known.some((id) => id !== row.package_id && pairsOf(id, installed).includes(String(row.package_id))));
    return {
        pairs: bound.filter((row) => !holding.includes(row)).map((row) => String(row.package_id)),
        enabled: [...new Set(holding.filter((row) => !off(String(row.package_id)) && declines?.(row) !== true).map((row) => String(row.package_id)))],
        disabled: [...new Set(holding.filter((row) => off(String(row.package_id))).map((row) => String(row.package_id)))],
    };
}

/** What a package hidden with a disabled one is: that package, or its customization pair. */
export type HiddenHolderKind = 'disabled' | 'customization';

/**
 * Which packages a request naming no package may not reach through a disabled
 * one: the ONE judgment, over the `disabled` holders of a name and the enabled
 * ones (`holding`). A disabled package is hidden, and so is its customization
 * pair, whose rows are the disabled package's items, unless an enabled holder
 * has the same pair (two members of one App). `besidePairs`: `holding` without
 * the pairs of the disabled holders.
 */
function hiddenHoldersOf(engine: unknown, disabled: readonly string[], holding: readonly string[]): {
    readonly besidePairs: string[];
    readonly enabledPairs: (ids: readonly string[]) => Set<string>;
    readonly hiddenAs: (id: string, enabledPairs: ReadonlySet<string>) => HiddenHolderKind | undefined;
} {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    const installed = installedManifestsOfEngine(engine);
    const pairsOfAny = (ids: readonly string[]): Set<string> => new Set(ids.flatMap((id) => pairsOf(id, installed)));
    const disabledPairs = pairsOfAny(disabled);
    return {
        besidePairs: holding.filter((id) => !disabledPairs.has(id)),
        enabledPairs: pairsOfAny,
        hiddenAs: (id, enabledPairs) => (registry.isPackageDisabled(id) === true ? 'disabled'
            : disabledPairs.has(id) && !enabledPairs.has(id) ? 'customization' : undefined),
    };
}

/** What a refusal may call a package it would name: the kind of hidden package it is, `undefined` for one it names. */
export type HiddenHolderOf = (packageId: string) => HiddenHolderKind | undefined;

/**
 * [ADR-0150 D3] The packages a refusal of a request that names NO package may
 * not name: the disabled ones, and the customization pair of a disabled one
 * that holds the name ({@link hiddenHoldersOf}, the judgment the address of
 * such a request takes). `stored`: the packages the refusal knows a row or a
 * draft of the item is bound to, or would name; the registry's holders are
 * read here. `undefined` when no package is disabled, and for a `package`
 * item, whose name is a package id: every package is then named.
 *
 * ⛔ Never handed to the refusal of a request that names a package: that one
 * may be answered about it. Nor to the by-name read's or the list's, which count
 * the enabled holders alone. The history and the diff ask it, as the rollback does.
 */
export function hiddenHolderOf(
    engine: unknown, requestType: string, name: string, stored: readonly (string | null | undefined)[] = [],
): HiddenHolderOf | undefined {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    const type = pluralToSingular(requestType);
    if (type === 'package' || !anyPackageDisabled(registry)) return undefined;
    const holders = new Set<string>([
        ...(registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? []),
        ...stored.filter((id): id is string => typeof id === 'string' && id !== ''),
    ]);
    const off = [...holders].filter((id) => registry.isPackageDisabled(id) === true);
    const { besidePairs, enabledPairs, hiddenAs } = hiddenHoldersOf(engine, off, [...holders].filter((id) => !off.includes(id)));
    const pairs = enabledPairs(besidePairs);
    return (id) => hiddenAs(id, pairs);
}

/** The enabled packages the registry holds `(type, name)` by, sorted: the ones a refusal that hides the disabled holder names in its place. */
export function enabledHoldersOf(engine: unknown, requestType: string, name: string, hidden: HiddenHolderOf): string[] {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    const holders: readonly string[] = registry?.packageScopedHoldersOf?.(pluralToSingular(requestType), name, null) ?? [];
    return holders.filter((id) => hidden(id) === undefined).sort();
}

/** The enabled packages that ship `(type, name)` in code, sorted: what a refusal over a disabled shipper prescribes for. */
export function enabledShippersOf(engine: any, requestType: string, name: string): string[] {
    const artifacts: ThisParameterType<typeof shippedArtifactsOf> = {
        lookupArtifactItem: (...a) => lookupArtifactItem.call({ engine }, ...a),
        shippingPackagesOf: (...a) => shippingPackagesOf.call({ engine }, ...a),
    };
    return [...shippingPackageIds(shippedArtifactsOf.call(artifacts, pluralToSingular(requestType), name))]
        .filter((id) => engine?.registry?.isPackageDisabled?.(id) !== true).sort();
}

/** `packageId` as a refusal calls it: `named`, or what it is where `hidden` hides it. */
export function holderPhrase(packageId: string, hidden: HiddenHolderOf | undefined, named = `'${packageId}'`): string {
    switch (hidden?.(packageId)) {
        case 'disabled':
            return 'a disabled package';
        case 'customization':
            return 'the customization package of a disabled package';
        default:
            return named;
    }
}

/** `packageIds` as a refusal lists them: the named ones (at most five), then how many others are hidden. */
export function holdersPhrase(packageIds: readonly string[], hidden: HiddenHolderOf | undefined): string {
    const named = packageIds.filter((id) => hidden?.(id) === undefined);
    const count = (kind: HiddenHolderKind): number => packageIds.filter((id) => hidden?.(id) === kind).length;
    const disabled = count('disabled');
    const pairs = count('customization');
    const more = named.length > 5 ? ` and ${named.length - 5} more` : '';
    return [
        ...(named.length > 0 ? [`${named.slice(0, 5).map((id) => `'${id}'`).join(', ')}${more}`] : []),
        ...(disabled > 0 ? [disabled === 1 ? 'a disabled package' : `${disabled} disabled packages`] : []),
        ...(pairs > 0 ? [pairs === 1 ? 'the customization package of a disabled package' : `the customization packages of ${pairs} disabled packages`] : []),
    ].join(' and ');
}

/** Where a caller finds the package a refusal does not name, and what enables it. */
export const FIND_DISABLED_PACKAGE = 'GET /api/v1/packages shows which packages are disabled';
export const ENABLE_PACKAGE = 'PATCH /api/v1/packages/:id/enable';

/** The rows and drafts of one name a request naming no package does not count ({@link hiddenRowsOf}). */
export interface HiddenRows {
    /** Whether a row or draft bound to `packageId` is one. */
    hidesPackage(packageId: string): boolean;
    /** Whether `row`, a stored row or draft of the name, is one. */
    hidesRow(row: StoredRow): boolean;
}

/** What {@link hiddenRowsOf} judges: one name, its stored rows and the request. */
export interface NameRows<R extends StoredRow> {
    readonly type: string;
    readonly name: string;
    /** The published rows, at the bundle member the request addresses. */
    readonly published: readonly R[];
    /** The packages the drafts there are bound to. */
    readonly draftPackages: readonly string[];
    /** The body a save writes: an `action` is judged at the object it names. */
    readonly body?: unknown;
}

/** The judgment in the module docblock; `undefined` when every row counts. */
export function hiddenRowsOf<R extends StoredRow>(engine: unknown, at: NameRows<R>): HiddenRows | undefined {
    const registry: any = (engine as { registry?: unknown } | null | undefined)?.registry;
    const type = pluralToSingular(at.type);
    if (type === 'object' || type === 'package' || !anyPackageDisabled(registry)) return undefined;
    const off = (id: string): boolean => registry.isPackageDisabled(id) === true;
    const rows = rowHoldersOf(engine, type, at.name, at.published);
    const registered: readonly string[] = registry.packageScopedHoldersOf(type, at.name, null, { includeDisabledPackages: true }) ?? [];
    const disabled = [...new Set([...registered.filter(off), ...rows.disabled])];
    if (disabled.length === 0 && !at.draftPackages.some(off)) return undefined;
    const holding = [...new Set([...registered.filter((id) => !off(id)), ...rows.enabled])];
    const { besidePairs, enabledPairs: pairsOfEnabled, hiddenAs } = hiddenHoldersOf(engine, disabled, holding);
    // Of a type read by package, the registry may name the disabled package's
    // pair as the one holder, by load order: the reads then serve the pair's
    // row, so it counts, and the doors act on what the reads show.
    const enabled = besidePairs.length === 0 && registry.readsByPackage?.(type) === true ? holding : besidePairs;
    // No enabled package holds the name: one that only drafts it is counted
    // beside a disabled package that stores no row of it, as ADR-0048's note
    // of 2026-12-22 counts it (the disabled package's pair with it, of a type
    // not read by package).
    if (enabled.length === 0 && rows.disabled.length > 0) return undefined;
    const enabledPairs = pairsOfEnabled(enabled);
    const ofDisabled = (id: string): boolean => hiddenAs(id, enabledPairs) !== undefined && !enabled.includes(id);
    if (enabled.length === 0 && at.draftPackages.every(ofDisabled)) return undefined;
    const pairCounts = enabled.length === 0 && registry.readsByPackage?.(type) !== true;
    const hidesPackage = (id: string): boolean => (pairCounts ? off(id) : ofDisabled(id));
    /** Whether an enabled holder uses the action's name on the object `item` binds; `undefined` where no package does. */
    const usedByEnabled = (item: unknown): boolean | undefined => {
        const here = [
            ...actionKeyHoldersOf(registry, at.name, item),
            ...actionRowsBindingObjectOf(item, at.published.filter(isPackageBoundRow)).map((row) => String(row.package_id)),
        ];
        return here.length === 0 ? undefined : here.some((id) => enabled.includes(id) || (enabledPairs.has(id) && !off(id)));
    };
    if (type === 'action' && at.body !== undefined
        && (usedByEnabled(at.body) ?? (enabled.length === 0 && disabled.length === 0)) === false) return undefined;
    return {
        hidesPackage,
        hidesRow: (row) => (isPackageBoundRow(row)
            ? hidesPackage(String(row.package_id))
            : type === 'action' && usedByEnabled(bodyOf(row)) === false),
    };
}

/** The body of a stored row; `undefined` when it does not parse. */
export function bodyOf(row: { metadata?: unknown }): unknown {
    try {
        return typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
    } catch {
        return undefined;
    }
}

/** The protocol reads the address of a request naming no package is taken from; the repository, where the door has one, reads the draft of no package. */
type AddressHost = Pick<ProtocolHost, 'engine' | 'packagelessAddress' | 'readItemActiveRows'> & Partial<Pick<ProtocolHost, 'getOverlayRepo'>>;

/** {@link hiddenRowsOf} of the name's stored rows, as `host` reads them. */
async function hiddenRowsAt(host: AddressHost, type: string, name: string, member: string | undefined, body?: unknown): Promise<HiddenRows | undefined> {
    if (type === 'object' || type === 'package' || !anyPackageDisabled(host.engine?.registry)) return undefined;
    // Asked first: it answers for a store that is not provisioned, which holds no row.
    const drafts = await host.packagelessAddress(type, name, member, 'draft');
    const published = await host.packagelessAddress(type, name, member, 'active');
    if (published.candidates.length === 0 && drafts.candidates.length === 0) return undefined;
    const where = { type, name, state: 'active', ...overlayMemberWhere(type, member) };
    return hiddenRowsOf(host.engine, {
        type, name, body,
        published: (await host.readItemActiveRows(type, name)).filter((row) => rowMatchesOverlayWhere(row, where)),
        draftPackages: drafts.candidates,
    });
}

/**
 * `host`, its two reads of the item's stored rows without the rows
 * {@link hiddenRowsOf} hides: what a door that names no package takes its
 * address from. `host` itself when every row counts.
 *
 * ⛔ For the address alone. What counts every stored row keeps the raw `host`:
 * the table drop, the registry heal after a removal, and the receipts.
 */
export async function withoutHiddenRows<H extends AddressHost>(
    host: H, requestType: string, name: string, member: string | undefined, body?: unknown,
): Promise<H> {
    const hidden = await hiddenRowsAt(host, pluralToSingular(requestType), name, member, body);
    return hidden === undefined ? host : hiding(host, hidden);
}

/** `host`, its two reads of the item's stored rows without the rows `hidden` hides. */
function hiding<H extends AddressHost>(host: H, hidden: HiddenRows): H {
    const readItemActiveRows: AddressHost['readItemActiveRows'] = async (...at) => (await host.readItemActiveRows(...at)).filter((row) => !hidden.hidesRow(row));
    const packagelessAddress: AddressHost['packagelessAddress'] = async (type, itemName, itemMember, state = 'active', activeRows) => {
        if (state === 'active') {
            const rows = (activeRows ?? await host.readItemActiveRows(type, itemName)).filter((row) => !hidden.hidesRow(row));
            return host.packagelessAddress(type, itemName, itemMember, state, rows);
        }
        const all = await host.packagelessAddress(type, itemName, itemMember, state);
        const candidates = all.candidates.filter((id) => !hidden.hidesPackage(id));
        let unbound = all.unbound;
        if (unbound && pluralToSingular(type) === 'action' && host.getOverlayRepo !== undefined) {
            const repo = host.getOverlayRepo();
            const draft = await repo.get(
                { type: 'action', name: itemName, org: 'env' } as Parameters<typeof repo.get>[0],
                { state: 'draft', packageId: null, ...(itemMember !== undefined ? { member: itemMember } : {}) },
            );
            unbound = draft === null || !hidden.hidesRow({ metadata: draft.body });
        }
        return { packageId: candidates.length === 1 ? candidates[0] ?? null : null, candidates, unbound };
    };
    return Object.create(host, { readItemActiveRows: { value: readItemActiveRows }, packagelessAddress: { value: packagelessAddress } }) as H;
}

/**
 * [Epic ruling 6781691009] What a save or a draft save naming no package is
 * bound to where the only published rows at its address are ones
 * {@link hiddenRowsOf} hides (`published`, every stored one, at the bundle
 * member the request addresses): the one enabled package that ships the item,
 * whose customization it is. The draft is the address of the per-item publish,
 * the discard, the draft read and the preview too, and one already stored
 * under no package is published into that package. A row of no package there
 * would stand beside both holders once the disabled package is enabled again,
 * and a save naming no package would then edit it instead of being refused.
 *
 * `null`, and the address stands, where no package's row is there or not
 * exactly one enabled package ships the item, a bundled type's at that member
 * (with none named, the canonical one). An `action` is judged at its
 * key: the rows and the shipped actions on the object `body` names, and with
 * no body those that use the name on one object.
 *
 * ⛔ Asked where a row was hidden and no row that counts is at the address, a
 * row of no package included.
 */
export function shipperBesideHiddenRowsOf<R extends StoredRow>(
    engine: any, at: Pick<NameRows<R>, 'type' | 'name' | 'published' | 'body'> & { readonly member?: string | null },
): string | null {
    const type = pluralToSingular(at.type);
    const isAction = type === 'action';
    const rows = (isAction && at.body !== undefined ? actionRowsBindingObjectOf(at.body, at.published) : at.published).filter(isPackageBoundRow);
    if (rows.length === 0) return null;
    const artifacts: ThisParameterType<typeof shippedArtifactsOf> = {
        lookupArtifactItem: (...a) => lookupArtifactItem.call({ engine }, ...a),
        shippingPackagesOf: (...a) => shippingPackagesOf.call({ engine }, ...a),
    };
    const shipped = shippedArtifactsOf.call(artifacts, type, at.name, undefined, at.member ?? itemDiscriminator(type, undefined))
        .filter((artifact) => !isAction || actionRowsBindingObjectOf(artifact, rows).length > 0);
    const shippers = [...shippingPackageIds(shipped)].filter((id) => engine?.registry?.isPackageDisabled?.(id) !== true);
    return shippers.length === 1 ? shippers[0] ?? null : null;
}

/** {@link shipperBesideHiddenRowsOf} over the name's stored rows, as `host` reads them: ⛔ the raw `host`, not {@link withoutHiddenRows}'s. */
export async function shipperBesideHiddenRows(
    host: Pick<ProtocolHost, 'engine' | 'readItemActiveRows'>,
    type: string, name: string, member: string | undefined, body?: unknown,
): Promise<string | null> {
    const where = { type, name, state: 'active', ...overlayMemberWhere(type, member) };
    return shipperBesideHiddenRowsOf(host.engine, {
        type, name, member, body,
        published: (await host.readItemActiveRows(type, name)).filter((row) => rowMatchesOverlayWhere(row, where)),
    });
}

/** Whether `draft`, the action draft of no package a read reached, is one {@link hiddenRowsOf} hides. */
export async function hidesActionDraft(host: AddressHost, name: string, member: string | undefined, draft: unknown): Promise<boolean> {
    return (await hiddenRowsAt(host, 'action', name, member))?.hidesRow({ metadata: draft }) === true;
}

/**
 * Where the draft read naming no package, beside rows {@link hiddenRowsOf}
 * hides, reads its draft: at the address the draft doors take, as without
 * those rows, never at the enabled holder's address, where a draft of no
 * package or of another one is not the holder's. `packageId` is the package
 * the draft is bound to, `null` where none or several are, and `hidden` what
 * is left out; `undefined` where nothing is hidden or no draft is at that
 * address.
 */
export async function draftBesideHidden(
    host: AddressHost, requestType: string, name: string, member: string | undefined,
): Promise<{ packageId: string | null; hidden: HiddenRows } | undefined> {
    const type = pluralToSingular(requestType);
    const hidden = await hiddenRowsAt(host, type, name, member);
    if (hidden === undefined) return undefined;
    const counted = hiding(host, hidden);
    const drafts = await counted.packagelessAddress(type, name, member, 'draft');
    const active = await counted.packagelessAddress(type, name, member, 'active');
    const own = active.packageId
        ?? (active.candidates.length > 0 || active.unbound ? null : await shipperBesideHiddenRows(host, type, name, member));
    if (own !== null && drafts.candidates.includes(own)) return { packageId: own, hidden };
    if (drafts.unbound) return { packageId: null, hidden };
    return own === null && drafts.candidates.length > 0 ? { packageId: drafts.packageId, hidden } : undefined;
}

/** Whether a disabled package ships `(type, name)` in code, at any bundle member, so it holds the name whatever rows are stored. */
export function shippedByDisabledPackage(host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>, type: string, name: string): boolean {
    const registry = host.engine?.registry as { isPackageDisabled?(id: string): boolean } | undefined;
    return [...shippingPackageIds(host.shippedArtifactsOf(type, name))].some((id) => registry?.isPackageDisabled?.(id) === true);
}
