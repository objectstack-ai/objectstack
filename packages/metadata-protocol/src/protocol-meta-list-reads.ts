// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 E2 cut 1a] The metadata LIST reads of `ObjectStackProtocolImplementation`:
 * `getMetaItems`, its execution and per-package faces, and the flattened read
 * the three share (`readFlattenedMetaItems`).
 *
 * A MOVE, not a redesign. Each function below is the body of the class method
 * of the same name as it stood, re-indented one level, with `this.<member>`
 * read as `host.<member>` and nothing else changed
 * (`node scripts/host-split.mjs check <base> <member> protocol-meta-list-reads.ts`
 * proves it). Each method stays on the class with its docblock and signature,
 * which the published `.d.ts` prints, and hands its body the host
 * (`protocol-host.ts`).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { ITEM_KEY_DISCRIMINATORS, isCodeArtifactBody, isTenantAuthored, packageDependencyClosure, pairsOf } from '@objectstack/metadata-core';
import { storedItemPackageId } from '@objectstack/metadata/stored-item-package';
import { lockedObjectOf } from './action-lock-object.js';
import { isListedOwnItemRow, shippedItemsFirst } from './protocol-own-package-item.js';
import { pluralToSingular } from '@objectstack/spec/shared';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import { isAggregatedViewContainer, isServedViewItem } from '@objectstack/spec/ui';
import {
    type ItemAddress,
    type ItemLock,
    resolveItemLock,
    resolveOverlayLockLayer,
    storedRowDocument,
} from './item-lock.js';
import { decorateMetadataItem } from './metadata-diagnostics.js';
import { redactMetadataItem } from './metadata-redaction.js';
import {
    isPairAdjustmentType,
    isUnreadablePairRowItem,
    readStoredPairRowBody,
    serveUnreadablePairRowClosed,
    unreadablePairRowItem,
    unreadablePairRowNames,
    unreadablePairRowReason,
    type UnreadablePairRowRegistry,
} from './protocol-unreadable-pair-row.js';
import {
    isActionWithheldByDisabledPackage,
    isItemOfDisabledPackage,
} from './protocol-authoring-refusals.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import type { ProtocolHost } from './protocol-host.js';
import { declinedFormWithdrawals, formRequestScope, inFormRequestScope, readEffectiveFormList, servedViewItemAnswer, withProjectedPerPackageForms, type FormReadHost } from './protocol-form-reads.js';
import { getMetaItem, refuseAmbiguousBareDocRead } from './protocol-meta-item-reads.js';
import { canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';
import { mergePackageAwareOverlay, servedViewExpansion, withoutServedRowName } from './protocol-overlay-merge.js';
import {
    type ShippingPackages,
    boundPackageOf,
    bundleMemberOf,
    envelopePackageId,
    mergeArtifactProtection,
    perPackageLayerEnvelope,
    servesEnvironmentOwnItem,
    withRowBinding,
} from './protocol-package-bindings.js';
import { withoutDisabledRowsInSlots, withoutHiddenPairEntries, withoutHiddenPairRows } from './protocol-slot-beside-disabled-rows.js';
import { storedEntryRow } from './protocol-stored-overlay-types.js';
import { storedContainerFormsUnderShippedNames } from './protocol-view-expansion-names.js';
import { viewIdentityPatch } from './protocol-view-normalization.js';
import { isServedOverrideRowOf, type ServedOverrideRow } from './served-override.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { listedPackageBoundItems, withoutUnshippedStandInBases } from './listed-package-bindings.js';
import { listedChangedAt, storedEntryChangedAt, storedRowChangedAt, takeListedRowChangedAt, withListedRowChangedAt } from './listed-row-changed-at.js';
import { packagelessRowWithheld, withServedObjectDecorations } from './protocol-meta-item-face.js';
import {
    declinesPackageLessRowAt,
    disabledExactAddressHolder,
    holdsNameForExactRead,
    packageLessRowWithheld,
    pairMemberWithheldAt,
} from './protocol-exact-qualifier.js';

/**
 * [ADR-0159 D5] The `form` list face: the items {@link readEffectiveFormList}
 * resolves, in the envelope of the generic list of the same request. Unscoped,
 * that is the envelope the resolution itself read; a list scoped to a package
 * takes the scoped generic list's envelope, as before.
 */
async function effectiveFormList(
    host: FormReadHost,
    request: { type: string; packageId?: string; names?: readonly string[]; previewDrafts?: boolean },
    audience: 'served' | 'execution',
) {
    // One request scope: the scoped list's envelope reads the stored rows the resolution read.
    const scoped = formRequestScope(host);
    const resolved = await readEffectiveFormList(scoped, request, audience);
    if (request.packageId === undefined) return resolved;
    return { ...(await scoped.readFlattenedMetaItems(request, audience)), items: resolved.items };
}

/**
 * [#45509] How an in-process reader asks for the served list. `diagnostics:
 * false`: the same items, merged, hidden, governed and redacted the same way,
 * without the `_diagnostics` verdict on each, for a reader that judges only
 * what the items declare. ⛔ Never set by a door that answers a caller with
 * the list. A `form` or `view` list ignores it.
 */
export interface ServedListOptions {
    readonly diagnostics?: boolean;
    /**
     * [#46003] For a reader that can say which items it needs only once it sees
     * them: it is handed the merged items and answers the names to keep. It is
     * asked where `names` is applied, once every source is merged and before
     * any item is hidden, locked, governed or redacted, so those steps run for
     * the kept names alone and every kept item is the whole list's item. Every
     * item of a kept name is kept, whoever holds it.
     *
     * The items are to be read, never changed or served: nothing is hidden or
     * redacted yet. A throw fails the read. ⛔ Never set from a request: it is
     * code of this process. A `form` or `view` list, and the `skill` list at the
     * platform's own address, ignore it and answer every item, as a protocol
     * that does not know it does; a `doc` list adds the environment's own docs
     * to the kept ones, as it does with `names`.
     */
    readonly namesOf?: (merged: readonly unknown[]) => ReadonlySet<string>;
}

/** The body of `ObjectStackProtocolImplementation#getMetaItems`; the method's docblock there is its contract. */
export async function getMetaItems(host: FormReadHost, request: { type: string; packageId?: string; names?: readonly string[]; previewDrafts?: boolean }, options?: ServedListOptions) {
    // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}. This one
    // is load-bearing twice over: the SchemaRegistry indexes code-authored
    // items under the SINGULAR type, and the overlay-hydration branch below
    // registers overlay rows back into it under `request.type`. Called with
    // the plural spelling, that branch minted a PLURAL registry entry — and
    // once `listItems('actions')` was non-empty, the singular fallback that
    // had been supplying the 11 code-authored actions stopped running. One
    // overlay row shadowed the entire code-authored listing. Folded HERE, at
    // each face's boundary, so the shared body only ever sees the canonical
    // key.
    const canonical = canonicalizeMetaRequestType(request);
    // [ADR-0159 D5] The `form` list is resolved over both types, in one
    // generic read where the list names no package (`readEffectiveFormList`).
    if (canonical.type === 'form') return effectiveFormList(host, canonical, 'served');
    // Inside a form request's reading (`readInFormRequest`), through its scope.
    // [#45509] …except a list read without its verdicts, or [#46003] narrowed
    // by its reader, which the scope (it keeps each list once per request)
    // must not hand to a reader of the whole.
    const answer = (options?.diagnostics === false || options?.namesOf !== undefined) && canonical.type !== 'view'
        ? await host.readFlattenedMetaItems(canonical, 'served', 'effective', undefined, options)
        : await inFormRequestScope(host).readFlattenedMetaItems(canonical, 'served');
    // [ADR-0159 D7] A `view` read serves lists only.
    return canonical.type === 'view' ? servedViewList(answer) : answer;
}

/**
 * [ADR-0159 D7] The `view` list a `view` read serves: lists only. A stored
 * old-shape row is not rewritten and not refused (constraint: the stored seam
 * stays on STORED_ROWS_NOT_REWRITTEN): its form items are left out of the
 * served answer, and every reader of stored forms reads them raw
 * ({@link getViewItemsWithStoredForms}, the stored-row reads of
 * `protocol-form-reads.ts`). A new envelope; the scoped read it came from is
 * shared by the request's other readings and is never mutated.
 */
function servedViewList<T extends { items: unknown[] }>(answer: T): T {
    const items = answer.items.filter(isServedViewItem);
    return items.length === answer.items.length ? answer : { ...answer, items };
}

/**
 * [ADR-0159 D7] The body of `ObjectStackProtocolImplementation#getMetaItem`:
 * the by-name read of any type (`getMetaItem`, `protocol-meta-item-reads.ts`),
 * and at a `view` name the lists-only answer (`servedViewItemAnswer`), in
 * every state the read serves. The filter sits here, at the one door every
 * transport reads through; the read under it stays raw for the readers of
 * stored forms.
 */
export async function getServedMetaItem(host: Parameters<typeof getMetaItem>[0], request: Parameters<typeof getMetaItem>[1]) {
    // #4432 — CANONICAL TYPE KEY, folded HERE as {@link getMetaItems} folds: the
    // filter below asks the canonical type, never a spelling of it.
    const canonical = canonicalizeMetaRequestType(request);
    const answer = await getMetaItem(host, canonical);
    return canonical.type === 'view' ? servedViewItemAnswer(answer) : answer;
}

/**
 * The body of `ObjectStackProtocolImplementation#getViewItemsWithStoredForms`;
 * the method's docblock there is its contract.
 */
export async function getViewItemsWithStoredForms(
    host: FormReadHost & Pick<ProtocolHost, 'runtimeViewContainerObject' | 'shippedArtifactsOf'>,
    request: { type?: string; packageId?: string; previewDrafts?: boolean },
) {
    // Inside a form request's reading (`readInFormRequest`), through its scope:
    // the same read the served `view` list filters. Outside one, through this
    // call's own scope, so the list and the stored containers below read the
    // `view` rows once.
    const scoped = formRequestScope(host);
    const answer = await scoped.readFlattenedMetaItems({ ...request, type: 'view' }, 'served');
    // [ADR-0159 D6 rule 10, D7] …and every package-bound stored container's
    // form members under the names their package's forms are served under
    // (`storedContainerFormsUnderShippedNames`), read through the same scope's
    // stored rows. Only added, never served; a name the read already holds at
    // the same package is not added twice.
    const heldKey = (item: any): string => `${typeof item?._packageId === 'string' ? item._packageId : ''}\u0000${String(item?.name)}`;
    const held = new Set(answer.items.map(heldKey));
    const more = (await storedContainerFormsUnderShippedNames(scoped, request)).filter((item) => !held.has(heldKey(item)));
    return more.length === 0 ? answer : { ...answer, items: [...answer.items, ...more] };
}

/** The body of `ObjectStackProtocolImplementation#getMetaItemsForExecution`; the method's docblock there is its contract. */
export async function getMetaItemsForExecution(host: FormReadHost, request: { type: string; packageId?: string; previewDrafts?: boolean }) {
    // The same #4432 fold {@link getMetaItems} applies, for the same reason.
    const canonical = canonicalizeMetaRequestType(request);
    if (canonical.type === 'form') return effectiveFormList(host, canonical, 'execution');
    return host.readFlattenedMetaItems(canonical, 'execution');
}

/** The body of `ObjectStackProtocolImplementation#getMetaItemsPerPackage`; the method's docblock there is its contract. */
export async function getMetaItemsPerPackage(host: FormReadHost & Pick<ProtocolHost, 'declinesStoredRow' | 'getServicesRegistry' | 'shippedArtifactsOf'>, request: { type: string; packageId?: string; previewDrafts?: boolean }) {
    // The same #4432 fold {@link getMetaItems} applies, for the same reason.
    // Inside a form request's reading (`readInFormRequest`), through its scope.
    const scoped = inFormRequestScope(host);
    const canonical = canonicalizeMetaRequestType(request);
    const answer = await scoped.readFlattenedMetaItems(canonical, 'served', 'per-package');
    if (canonical.type !== 'form') return answer;
    // [ADR-0159 D5, #38437] …and a `form` layer over both types: a package
    // that still authors the name as an old shape in its `views:` holds it
    // here as the projection of its per-package `view` item
    // ({@link withProjectedPerPackageForms}).
    const views = await scoped.readFlattenedMetaItems({ ...canonical, type: 'view' }, 'served', 'per-package');
    const items = withProjectedPerPackageForms(answer.items, views.items);
    // [#43916, ADR-0159 D6 rules 4, 6 and 11] The layer naming no package is the
    // public form doors' withdrawal layer: it also holds each stored row the
    // reads decline that closes the form of its name ({@link declinedFormWithdrawals}).
    // A layer scoped to a package (the export's) lists that package's items alone.
    return { ...answer, items: canonical.packageId === undefined ? [...items, ...(await declinedFormWithdrawals(scoped))] : items };
}

/** {@link decorateMetadataItem} without the verdict: the type's redaction, on a copy. */
function redactedCopy<T>(type: string, item: T): T {
    return item && typeof item === 'object' ? { ...redactMetadataItem(type, item) } : item;
}

/**
 * [#31399] One listed item, decorated for the served face. An item the merge
 * served its row's `name` (a body that states none, a `seed`) is judged as the
 * row stores it, without that `name` its schema does not declare, which is the
 * verdict the by-name read gives the same row; it is served with the name.
 * Every other item is decorated as before ({@link decorateMetadataItem}).
 * [#45509] With `diagnosed` false the verdict is not computed; the redaction
 * always runs.
 */
function decorateListedItem(type: string, item: unknown, diagnosed: boolean): unknown {
    const decorate = diagnosed ? decorateMetadataItem : redactedCopy;
    const stored = withoutServedRowName(item);
    if (stored === undefined) return decorate(type, item);
    const { _diagnostics, ...served } = decorate(type, stored);
    return { ...served, name: (item as { name: string }).name, ...(_diagnostics !== undefined ? { _diagnostics } : {}) };
}

/**
 * [#32354, ADR-0150 D3] Whether the effective or execution list withholds an
 * item of `name` it serves at `packageId` because the item belongs to a
 * disabled holder: a disabled package holds no name, and the list hides what
 * the by-name read naming the same address hides, independent of the order
 * things were registered or saved. `undefined` (nothing withheld) for a type
 * the registry does not read by package, a registry that cannot answer, and
 * while no package is disabled, so no list moves then.
 *
 *  - `'address'` (a list scoped to `packageId`): the exact read of the name at
 *    that address is the disabled package's withheld item
 *    ({@link disabledExactAddressHolder}: the package is disabled, or it is a
 *    customization pair whose every base holding the name is). Before, the
 *    list scoped to a disabled base, or to its pair, listed the pair's row at
 *    a member the base does not ship while both exact reads answered 404.
 *  - `'unscoped'` (the list naming no package, `packageId` the item's own
 *    binding): the same, which leaves out a disabled holder's pair row; and,
 *    for a bundle (`ITEM_KEY_DISCRIMINATORS`), an addition to a disabled
 *    holder's bundle: `packageId` holds the name only as an addition (the
 *    registry's served holders leave it out for every other reader) and each
 *    holder in its declared dependency closure is disabled. Both were listed,
 *    so a send naming no package, which reads this list, sent them. The
 *    dependent's own address keeps serving its addition, as its exact read
 *    does.
 *
 * Every holder is read with `includeDisabledPackages`, so a disable never
 * promotes a dependent's addition to a holder. Answers are cached per call.
 */
function disabledHolderListing(
    host: Pick<ProtocolHost, 'engine'>,
    type: string,
): ((name: string, packageId: string, naming: 'address' | 'unscoped') => boolean) | undefined {
    const registry: any = host.engine?.registry;
    if (typeof registry?.packageScopedHoldersOf !== 'function' || typeof registry.isPackageDisabled !== 'function'
        || typeof registry.getAllPackages !== 'function') return undefined;
    if (!(registry.getAllPackages() as ReadonlyArray<{ enabled?: unknown; status?: unknown } | undefined>)
        .some((pkg) => pkg?.enabled === false || pkg?.status === 'disabled')) return undefined;
    const disabled = (id: string): boolean => registry.isPackageDisabled(id) === true;
    const isBundle = ITEM_KEY_DISCRIMINATORS[type] !== undefined;
    const answers = new Map<string, boolean>();
    const judge = (name: string, packageId: string, naming: 'address' | 'unscoped'): boolean => {
        if (disabledExactAddressHolder(host, { type, name, packageId }) !== undefined) return true;
        if (naming !== 'unscoped' || !isBundle) return false;
        const every: readonly string[] = registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? [];
        if (every.includes(packageId)) return false;
        const own: readonly string[] = registry.packageScopedHoldersOf(type, name, packageId, { includeDisabledPackages: true }) ?? [];
        if (!own.includes(packageId)) return false;
        const reach = new Set(packageDependencyClosure(packageId, registry)?.dependencies ?? []);
        const bases = every.filter((holder) => holder !== packageId && reach.has(holder));
        return bases.length > 0 && bases.every(disabled);
    };
    return (name, packageId, naming) => {
        const key = `${naming}\u0000${packageId}\u0000${name}`;
        let answer = answers.get(key);
        if (answer === undefined) {
            answer = judge(name, packageId, naming);
            answers.set(key, answer);
        }
        return answer;
    };
}

/**
 * [#46003] The types whose list may leave the stored rows of other names out
 * before it parses and merges them: each item comes from one name's code item
 * and rows. ⛔ Never `view`, whose containers expand into items of other names.
 */
const NARROWED_AT_THE_ROWS: ReadonlySet<string> = new Set(['object', 'action']);

/**
 * [#46003] The stored rows that can hold an item of `names`: the merge lists a
 * row under the `name` its body states, else under the row's own, and keeps
 * its lock by the row's own. A body that cannot be parsed throws, whatever its
 * name, as the whole list does: which item it holds is unknown. A row of
 * another name whose body parses is left out before it is converted, so a
 * conversion that fails on it fails the whole list and not this one.
 */
function rowsNaming(rows: readonly any[], names: ReadonlySet<string>): any[] {
    return rows.filter((row) => {
        const body = storedRowDocument(row) as { name?: unknown } | null | undefined;
        return names.has(row?.name) || names.has(body?.name as string);
    });
}

/** The body of `ObjectStackProtocolImplementation#readFlattenedMetaItems`; the method's docblock there is its contract. */
export async function readFlattenedMetaItems(host: Pick<ProtocolHost, 'artifactLockLayerAt' | 'baseServesBundleMember' | 'convertStoredItem' | 'declinesStoredRow' | 'disabledActionsOf' | 'engine' | 'environmentId' | 'expandStoredViewContainers' | 'findEnvironmentRows' | 'flowRegistrationsOf' | 'foldObjectExtendersFromRegistry' | 'getServicesRegistry' | 'governServedObject' | 'hydrateOverlayIntoRegistry' | 'isStoredEntryOfDeclinedName' | 'isUnservedSealedOverlay' | 'isWritablePackage' | 'lookupArtifactItem' | 'namesWithOwnStoredRow' | 'readActiveOverlayRows' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf' | 'shippingPackagesOf' | 'shipsBundleName' | 'storedOverlayEntries'>, request: { type: string; packageId?: string; names?: readonly string[]; previewDrafts?: boolean },
        audience: 'served' | 'execution',
        layer: 'effective' | 'per-package' = 'effective',
        /** [ADR-0159 D5] One request's stored-row reader (`formRequestScope`); omitted, the host's. */
        rows?: (request: { type: string; packageId?: string }) => Promise<any[]>,
        options?: ServedListOptions,) {
    const { packageId } = request;
    const readRows = rows ?? ((r: { type: string; packageId?: string }) => host.readActiveOverlayRows(r));
    // The type's rows of every package, read once for the steps below that take them.
    let typeRows: Promise<any[]> | undefined;
    const readTypeRows = (): Promise<any[]> => (typeRows ??= readRows({ type: request.type }));
    const servedOverride = layer === 'effective';
    // The registry's installed manifests: a package's declared override is
    // its App's pair's (`pairOf`, `isServedOverrideRowOf`).
    const installed = installedManifestsOfEngine(host.engine);
    // [#29871] The per-package layer is each package's own address, and a
    // disable empties none: a disabled package's items stay stored and come
    // back on enable. So this layer keeps them (the package export reads it,
    // and exports every package, enabled or not); the effective and the
    // execution reads hide them, at the registry and after the merges below.
    const keepDisabledPackages = layer === 'per-package';
    // [#29903, #29872, ADR-0146 D8 item 3] …and it serves a package's objects
    // as the package declares them: another package's extension of one (the
    // `.custom` pair's, or any other installed package's) is that package's,
    // exported as its own `objectExtensions` entry, never folded into the
    // owner's object for the owner's export (a field and its patches would
    // travel twice, the second time as the owner's). Only the package's own
    // extensions fold, and the effective and execution reads keep every
    // extension in the object they serve.
    const onlyExtensionsOf = layer === 'per-package' && packageId ? packageId : undefined;
    const listRegistry = (type: string): unknown[] => (keepDisabledPackages
        ? host.engine.registry.listItems(type, packageId, {
            includeDisabledPackages: true,
            ...(onlyExtensionsOf !== undefined ? { onlyExtensionsOf } : {}),
        })
        : host.engine.registry.listItems(type, packageId));
    // ── [ADR-0131 D6] The environment → code read ──────────────────────
    //
    // The list serves the environment's stored rows over the code
    // packages' definitions, and no organization's: a legacy
    // organization-scoped row is refused at boot
    // (the v18 boot refusal, ADR-0131 D10 item 5) and never served — the
    // anonymous form doors included: their read of the Default
    // Organization's legacy `view` layer was deleted when the v18
    // migration ceremony (ADR-0131 C7) began carrying its withdrawals into
    // the environment, fail-closed.
    let items: unknown[] = [];

    // Unscoped kernels (control plane): read everything from SchemaRegistry.
    // Scoped (project) kernels: skip user-project entries in SchemaRegistry to
    // prevent cross-project leakage, but DO include scope:'system' packages
    // (plugin-auth, plugin-security, plugin-audit, …) — those are globally
    // shared and must be visible at every project's meta endpoint.
    if (host.environmentId === undefined) {
        items = [...listRegistry(request.type)];
        // Normalize singular/plural using explicit mapping
        if (items.length === 0) {
            const alt = otherCollectionSpelling(request.type);
            if (alt) items = [...listRegistry(alt)];
        }
    } else {
        // For project kernels: the SchemaRegistry is owned by THIS
        // kernel's ObjectQL instance (not shared across projects in the
        // process), so we can safely include every package — system
        // plugins (auth/security/audit) and the project's own app
        // package alike. The `_packageId` tag added by `listItems`
        // (registry.ts) is preserved for the sidebar to compute the
        // correct navigation URL.
        items = [...listRegistry(request.type)];
        if (items.length === 0) {
            const alt = otherCollectionSpelling(request.type);
            if (alt) items = [...listRegistry(alt)];
        }
    }
    // [ADR-0150 D3] …and beside an enabled package that ships the name, the
    // stored row of a disabled package in the bare slot is not listed: the list
    // answers as without it. ⛔ Not the per-package layer, which keeps the
    // items of a disabled package.
    // The rows it judges are the ones the merge below lays over the items, read
    // once for both ({@link readTypeRows}).
    if (!keepDisabledPackages) items = await withoutDisabledRowsInSlots(host, request, items, readTypeRows);

    // [#20913] A shipped flow name serves the loader's entries only — see
    // {@link isShippedFlowName}. This is the registry half: a stored row
    // the hydration registered under the bare key is not one of them.
    // [#21922] …and a code-defined datasource name serves the
    // MetadataService's code definition, merged in below. One predicate
    // for both: {@link declinesStoredRow}, whose registry half this is.
    // [#38977, ruling 6942962369] …except the environment's own `doc` entry
    // (the registry's package-less bare-slot item) beside one or more enabled
    // holders of its name, on the effective list that names no package: the
    // bare by-name read serves that entry first ({@link
    // refuseAmbiguousBareDocRead}), so the list lists it too. Judged by the
    // by-name read's own verdict, so the two doors cannot disagree on which
    // entry is the environment's; every other type and name keeps the
    // decline, and a list scoped to a package never lists the entry. The
    // entry is held out of every merge below and listed after them: in a
    // merge, a package-less item STANDS IN for each package's item of its
    // name (ADR-0048), which would serve the entry's body in every holder's
    // slot, under that holder's `_packageId`, in place of the holder's doc.
    const environmentOwnDocNames = new Set<string>();
    if (!packageId && layer === 'effective' && pluralToSingular(request.type) === 'doc') {
        for (const it of items) {
            const name = (it as { name?: unknown } | null | undefined)?.name;
            if (typeof name === 'string' && host.isStoredEntryOfDeclinedName(request.type, it)
                && servesEnvironmentOwnItem(refuseAmbiguousBareDocRead(host, name, bundleMemberOf('doc', it)), it)) {
                environmentOwnDocNames.add(name);
            }
        }
    }
    const servesEnvironmentOwnDoc = (it: unknown): boolean => {
        const name = (it as { name?: unknown } | null | undefined)?.name;
        return typeof name === 'string' && environmentOwnDocNames.has(name)
            && it !== null && typeof it === 'object' && storedItemPackageId(it) === undefined;
    };
    const environmentOwnDocs = environmentOwnDocNames.size > 0 ? items.filter(servesEnvironmentOwnDoc) : [];
    // [#46003] A code artifact is never such an entry, and that is asked of the
    // item alone, so it is asked first: the name's half looks each name up.
    items = items.filter((it) => isCodeArtifactBody(it) || !host.isStoredEntryOfDeclinedName(request.type, it));

    // Always consult the DB so metadata persisted by the seeder /
    // bulkRegister shows up even when the registry already has unrelated
    // entries (the previous fallback-only logic meant per-env metadata
    // was never surfaced whenever system-bridged items populated the
    // registry). Deduplicate against whatever the registry returned.
    //
    // [ADR-0131 D6/D7] The environment's rows: a legacy organization's are
    // left out at the read ({@link readActiveOverlayRows}).
    // [#21761] Every active row of the type in this caller's scopes,
    // whichever package each is bound to: what each listed item's lock is
    // selected from ({@link overlayLockLayerAt}'s selection, below). A list
    // scoped to a package reads its rows with that package only, so it
    // reads the package-agnostic set too (the overlay cache answers it).
    let lockRows: readonly any[] = [];
    // [#21817] A list scoped to a package serves, in each slot the package
    // seats, the row `getMetaItem` naming that package serves: the
    // package's own row, else the package-less row (ADR-0048), by the one
    // candidate order ({@link servedOverlayRowCandidates}). Its row read
    // names the package, so the package-less rows come from the
    // package-agnostic read above, filtered back to the package-less ones.
    // They enter each merge as stand-ins ({@link mergePackageAwareOverlay}):
    // a stand-in serves a slot the package seats and never seats one, so
    // the list's membership stays the items the package ships. A stand-in
    // no layer seated is recorded here and dropped after the last merge.
    const unseated = packageId ? new WeakSet<object>() : undefined;
    // [#32606] A moved edit's former owner is asked whether it ships any
    // member of the name over the registry the list serves, not over the
    // merge's base items, which a scoped list draws from one package alone.
    const shipsName = (name: string, shipper: string): boolean =>
        shippingPackageIds(host.shippedArtifactsOf(request.type, name)).has(shipper);
    try {
        // [#21442] The row set this read consults — the overlay cache
        // included — is {@link readActiveOverlayRows}, and each row is
        // parsed by {@link storedOverlayEntries}. The by-name read selects
        // the view containers it expands through the same two calls, so
        // the two doors cannot disagree about which containers are in
        // scope for one caller.
        const read = await (packageId ? readRows(request) : readTypeRows());
        // [#46003] A list of named objects or actions parses and merges the
        // rows of those names alone ({@link rowsNaming}) where the rows go no
        // further. On a kernel with no `environmentId` every row read here is
        // also registered below, so there the list keeps them all. Whether
        // the merge runs is asked of the rows read, not of the rows kept: it
        // also folds the package-less code items of one name into one.
        const stored = request.names !== undefined && !packageId && host.environmentId !== undefined
            && NARROWED_AT_THE_ROWS.has(request.type)
            ? rowsNaming(read, new Set(request.names))
            : read;
        lockRows = packageId ? await readTypeRows() : stored;
        // [ADR-0150 D3] What is laid over the items leaves out a row hidden with
        // a disabled package in that package's customization pair
        // ({@link withoutHiddenPairRows}). The lock and the registry below take
        // every row: an enable of the package serves it again.
        const records = packageId || keepDisabledPackages ? stored : withoutHiddenPairRows(host, request.type, stored);
        items = withoutHiddenPairEntries(request.type, items, stored, records);
        const standInRows = packageId ? lockRows.filter((row) => (row?.package_id ?? null) === null) : [];
        // [#28409, ADR-0146 D8 item 2] …and a list scoped to a package
        // serves, in each slot the package seats, the package's declared
        // override: a row of the package's pair (`<package>.custom`) that
        // declares it ({@link servedOverlayRowCandidates}' first
        // candidate). Its row read names the package, so the pair's rows
        // come from the package-agnostic read too. They stand in like the
        // package-less rows: a pair's item of a name the package does not
        // ship is the pair's own, and never listed in the package's list.
        // [ADR-0146 D3 merge question 12] The App's pair, and a per-package
        // pair an earlier version created while it is installed (`pairsOf`).
        const pairsOfScope = servedOverride && packageId ? pairsOf(packageId, installed) : [];
        const overrideRows = pairsOfScope.length > 0
            ? lockRows.filter((row) => pairsOfScope.includes(row?.package_id))
            : [];
        if ((read && read.length > 0) || standInRows.length > 0 || overrideRows.length > 0) {
            const isView = pluralToSingular(request.type) === 'view';
            const entries = host.storedOverlayEntries(request, stored);
            // Parsed one-to-one and in order: the entries of `records`.
            const laid = new Set<unknown>(records);
            const overlays = records === stored ? entries : entries.filter((_, i) => laid.has(stored[i]));
            // [#36894] Each parsed row's change time, carried into the merge
            // with its body ({@link storedEntryChangedAt}): the item a slot
            // serves answers the time of the row whose content it is.
            const changedAtOf = storedEntryChangedAt(records, overlays);

            // ADR-0048 (#1828) — package-aware merge: a package-scoped row
            // overlays ONLY its own package's entry, so two installed
            // packages shipping the same `type/name` (e.g. `page/home`) are
            // not collapsed to one. #2555 — heal identity-less view overlays
            // from the entry they shadow (a raw-config row would otherwise
            // drop viewKind/object and vanish the view from switcher/list
            // consumers); the overlay's own fields still win. [#7774] The
            // merge slot carries the bundle discriminator, so an
            // `email_template` overlay lands on its own locale member
            // instead of flattening every member of the bundle onto it.
            // [#20913] …and the stored-row half: a row of a shipped flow name
            // is not merged into the package's slot. It is still hydrated
            // below, as the tenant row it is, so the boot pull reports it.
            // [#21922] The same for a row under a code-defined datasource
            // name ({@link declinesStoredRow}): the MetadataService's code
            // definition, merged in below, is the item the list serves.
            // [#28412, ADR-0146 D9 item 1] …except the shipping package's
            // declared override of a shipped flow name, judged on the row's
            // own binding (the entry's `packageId`, its `package_id`
            // column) and body: it is the packaged flow now, and the merge
            // serves it in the package's slot (`servedOverride`).
            const mergeable = overlays.filter(
                (entry) => !host.declinesStoredRow(request.type, (entry.data as { name?: unknown } | null)?.name, storedEntryRow(entry)),
            );
            // [#21804] Each row travels with its place (its stored
            // spelling), so the merge picks a package's slot by the
            // served-row resolution the by-name read takes
            // ({@link servedOverlayRowCandidates}), not by row order.
            // [#31399] …and its row's `name`, which slots a body that states
            // none ({@link mergePackageAwareOverlay}).
            const placed = mergeable.map((entry) => ({
                data: entry.data, packageId: entry.packageId, stored: { type: entry.type, name: entry.name },
                changedAt: changedAtOf(entry),
            }));
            // [#21817] The package-less rows, placed the same way, as
            // stand-ins: the same parse and the same stored-row rule.
            // [epic ruling 6761802819 on #31699] …except one of a name two or
            // more packages hold: it is no holder's own, so no holder's list
            // serves it ({@link packageLessRowWithheld}).
            const standInEntries = host.storedOverlayEntries(request, standInRows);
            const standInChangedAtOf = storedEntryChangedAt(standInRows, standInEntries);
            const standIns = standInEntries
                .filter((entry) => !host.declinesStoredRow(request.type, (entry.data as { name?: unknown } | null)?.name, storedEntryRow(entry)))
                .filter((entry) => !packageLessRowWithheld(host, request.type, entry.name ?? (entry.data as { name?: unknown } | null)?.name))
                .map((entry) => ({
                    data: entry.data, packageId: undefined, stored: { type: entry.type, name: entry.name }, standIn: true,
                    changedAt: standInChangedAtOf(entry),
                }));
            // [#28409] The pair's rows, placed the same way and bound to
            // the pair, as stand-ins: the merge serves one only where it
            // declares the override of the slot's package.
            const overrideEntries = host.storedOverlayEntries(request, overrideRows);
            const overrideChangedAtOf = storedEntryChangedAt(overrideRows, overrideEntries);
            const overrideStandIns = overrideEntries
                .filter((entry) => !host.declinesStoredRow(request.type, (entry.data as { name?: unknown } | null)?.name, storedEntryRow(entry)))
                .map((entry) => ({
                    data: entry.data, packageId: entry.packageId, stored: { type: entry.type, name: entry.name }, standIn: true,
                    changedAt: overrideChangedAtOf(entry),
                }));
            items = mergePackageAwareOverlay(request.type, items, [...placed, ...standIns, ...overrideStandIns], (data, prev) => {
                if (isView && data && typeof data === 'object') {
                    const patch = viewIdentityPatch(data as Record<string, unknown>, prev);
                    if (patch) Object.assign(data as Record<string, unknown>, patch);
                }
                // [#8027] The list half of the same rule the by-name read
                // applies to its own overlay adoption. This merge REPLACES a
                // base item with the overlay body wholesale (it is a
                // per-slot layer pick, not a field merge), so for `object` —
                // whose resolved schema is D9.2's base-plus-extenders — the
                // winning row has to be resolved the same way `resolveObject`
                // resolves the base it displaced, or the two reads of one
                // object disagree the moment a row exists. Both routes were
                // wrong here together, which is why #7556's byName===listed
                // pin stayed green through this defect.
                // [#29903, #29872] …with only the package's own extensions on
                // the per-package layer, as its registry items are listed.
                return host.foldObjectExtendersFromRegistry(
                    request.type, (data as { name?: unknown } | null)?.name, data, onlyExtensionsOf,
                );
            }, unseated, { servedOverride, installed, shipsName });

            // [#13407] Expand any aggregated `defineView` container this
            // READ just merged in, INLINE into this response's own `items`
            // — never into the SchemaRegistry. This is what actually closes
            // the card: {@link hydrateExpandedViewItems} below is
            // registry-mutating and is therefore gated off for exactly the
            // rows the card's own repro used (an org-scoped write, on any
            // kernel; ANY write on a real environment-scoped kernel) — see
            // that method's "#13407 scope boundary" note for why widening
            // those gates was rejected rather than attempted. This pass
            // has no such gate to worry about: `overlays` is already this
            // request's own correctly org/environment-scoped read (the
            // `queryActive` read above), so expanding it into the RETURNED
            // list — and only the returned list — cannot leak one
            // org/environment's container into another's.
            //
            // Upserted by name (not appended) so this stays idempotent
            // against the registry-hydration path below: on an unscoped,
            // env-wide kernel that path may have ALREADY registered the
            // same expansion (from this or an earlier write's write-
            // through), and re-deriving here from the row this call just
            // read is a byte-identical, never-stale restatement of the
            // same items — not a duplicate.
            //
            // [#21334] An upsert by name replaces whatever the merge seated
            // under that name, so the name has to be one the container may
            // write. {@link expandRuntimeViewContainer} decides it: on
            // another package's object every name a container expands
            // derives from the container's own name, never one of that
            // package's `<object>.<key>` names.
            //
            // [#21510] …and it never replaces a STORED ROW of that name.
            // A row stored under exactly the name is the sanctioned
            // override for it (ADR-0005 keys an overlay by its own name);
            // an expansion fills only a name with no row of its own. The
            // test is {@link namesWithOwnStoredRow} over this caller's
            // `records` at the slot's package ([#21967]), the one the
            // by-name read asks, so the two doors answer the same row for
            // the name. An item the registry or a package supplies under the
            // name is still replaced, as before.
            //
            // [#21817] In a list scoped to a package, a package-less row
            // of the name stands in ahead of the expansion too: the by-name
            // read naming the package serves that row before it asks any
            // expansion. The expansion still seats the slot, so a stand-in
            // held back by the merge is served there, as the package's.
            //
            // [#21934] Only a name an expansion writes is upserted. Every
            // other name keeps what the package-aware merge seated for it:
            // one item per package that ships the name (ADR-0048), as the
            // list serves it when no row is stored. The env-wide list is the
            // layer the anonymous form doors judge a withdrawal against, so
            // it holds every package's body of a name.
            //
            // [#21967] …and a name an expansion writes is upserted per
            // package, never over every package's item of the name. Each
            // slot of the name (the package of an item listed under it, or
            // of a container row that expands it) serves
            // {@link servedViewExpansion} for that package: the expansion of
            // the package's own container row, else of a package-less one,
            // which stands in for every package with no container row of its
            // own (ADR-0048), as the by-name read naming the package serves
            // it. A slot neither reaches keeps its item. Before, the last
            // expansion of the name replaced every package's item of it, so
            // one package's stored copy of a container displaced another
            // package's item of each name the copy expands, and the
            // anonymous form doors could miss that package's withdrawal of a
            // form, shipped or saved. In a list scoped to a package the
            // package-less container rows stand in the same way, in the
            // slots the package seats only: a stand-in never seats a slot
            // ([#21817]).
            if (isView && (records.length > 0 || standInRows.length > 0)) {
                // [#21510, #21967] The names a stored row of its own holds
                // at a slot's package ({@link namesWithOwnStoredRow}, the
                // predicate the by-name read asks for the package it
                // names): an expansion never displaces such a row, and a
                // row of one package keeps no other package's slot.
                const ownRowNamesAt = new Map<string | undefined, ReadonlySet<string>>();
                const ownRowNames = (pkg: string | undefined): ReadonlySet<string> => {
                    let names = ownRowNamesAt.get(pkg);
                    if (names === undefined) {
                        names = host.namesWithOwnStoredRow(records, pkg);
                        // [#28409] …and a name the package's declared
                        // override holds ({@link isServedOverrideRowOf}):
                        // the by-name read naming the package serves that
                        // override before it asks any expansion.
                        if (servedOverride && pkg !== undefined) {
                            const overridden = [...records, ...overrideRows]
                                .filter((row) => typeof row?.name === 'string' && isServedOverrideRowOf(row, pkg, installed))
                                .map((row) => row.name as string);
                            if (overridden.length > 0) names = new Set([...names, ...overridden]);
                        }
                        ownRowNamesAt.set(pkg, names);
                    }
                    return names;
                };
                const standInNames = host.namesWithOwnStoredRow(standInRows);
                const expansions = host.expandStoredViewContainers(
                    request.type,
                    packageId ? [...overlays, ...host.storedOverlayEntries(request, standInRows)] : overlays,
                );
                const written = new Set(expansions.map(({ item: vi }) => vi.name as string));
                const boundNames = new Set(expansions
                    .filter(({ container }) => container.packageId !== undefined)
                    .map(({ item: vi }) => vi.name as string));
                // The package of an item's slot, as the package-aware merge
                // keys it; a list scoped to a package seats every item in
                // that package's slot.
                const slotPackage = (it: Record<string, unknown>): string | undefined => packageId
                    ?? (typeof it._packageId === 'string' && it._packageId !== '' ? it._packageId : undefined);
                const slotKey = (name: string, pkg: string | undefined) => `${name}\u0000${pkg ?? ''}`;
                const filled = new Set<string>();
                const filledNames = new Set<string>();
                const serve = (
                    name: string,
                    pkg: string | undefined,
                    held: Record<string, unknown> | undefined,
                ): Record<string, unknown> | undefined => {
                    filled.add(slotKey(name, pkg));
                    filledNames.add(name);
                    const served = servedViewExpansion(expansions, name, pkg);
                    // [#21817] In a list scoped to a package, a package-less
                    // row of the name stands in ahead of the expansion too:
                    // the by-name read naming the package serves that row
                    // before it asks any expansion. The package's own
                    // expansion still seats the slot, so a stand-in held back
                    // by the merge is served there, as the package's: a copy
                    // the `unseated` record does not hold, stamped as the
                    // merge stamps a stand-in.
                    if (held !== undefined && standInNames.has(name)) {
                        if (unseated?.has(held) && served !== undefined && served.container.packageId !== undefined) {
                            return held._packageId === undefined ? { ...held, _packageId: pkg } : { ...held };
                        }
                        return held;
                    }
                    if (served === undefined || ownRowNames(pkg).has(name)) return held;
                    const own = served.container.packageId;
                    if (own !== undefined) filled.add(slotKey(name, own));
                    // A package-less container's expansion standing in for a
                    // package carries that package's provenance, as a
                    // package-less row standing in does
                    // ({@link mergePackageAwareOverlay}), so the last pass
                    // below grafts that package's artifact envelope on it, as
                    // the by-name read naming the package does.
                    return pkg !== undefined && own === undefined ? { ...served.item, _packageId: pkg } : served.item;
                };
                const merged: unknown[] = [];
                for (const it of items as any[]) {
                    if (!it || typeof it !== 'object' || typeof it.name !== 'string') continue;
                    if (!written.has(it.name)) {
                        merged.push(it);
                        continue;
                    }
                    const pkg = slotPackage(it);
                    if (filled.has(slotKey(it.name, pkg))) continue;
                    merged.push(serve(it.name, pkg, it));
                }
                // A slot no listed item holds. A package's own container
                // row's expansion seats that package's slot of the name. A
                // package-less container's expansion of a name nothing else
                // serves is listed on its own, in a list scoped to no package
                // only.
                for (const { item: vi, container } of expansions) {
                    const name = vi.name as string;
                    const own = container.packageId;
                    if (own !== undefined) {
                        if (filled.has(slotKey(name, own))) continue;
                    } else if (packageId !== undefined || filledNames.has(name) || boundNames.has(name)) {
                        continue;
                    }
                    const out = serve(name, own, undefined);
                    if (out !== undefined) merged.push(out);
                }
                items = merged;
            }

            // Only hydrate the global registry for unscoped (control-plane)
            // calls — scoped project entries must not leak process-wide.
            // #4521 — this loop is no longer the ONLY way an overlay reaches
            // the registry (the write writes through as well), so it is the
            // shared {@link hydrateOverlayIntoRegistry} that both callers
            // use: a read and a write that register differently would put
            // the registry in two different states for the same row.
            //
            // [#6602] The kernel gate below is only half the rule, and the
            // half that was missing is the ROW's: `overlays` is the MERGED
            // env-wide + org-scoped set, so this loop used to graft this
            // caller's org bodies into the registry every other org in the
            // process reads from — one listing call was enough, and it also
            // undid the write-side gate for anything already saved. The
            // per-row verdict now lives in the shared hydrator, which each
            // row's own `organizationId` answers to.
            //
            // [ADR-0131 D6] An `object` overlay of a sealed managed item is
            // not served ({@link isUnservedSealedOverlay}), so it is not
            // registered either: an object row registers as a LAYER the
            // engine resolves the object through, not as a bare copy the
            // reads decline, so the registry keeps the package's
            // definition. Every other type's row is hydrated as before
            // (#20913: the bare copy is the tenant row, which the reads
            // decline through {@link isStoredEntryOfDeclinedName}).
            if (host.environmentId === undefined) {
                for (const { name, data, packageId: recPkg, organizationId: recOrg } of entries) {
                    if (request.type === 'object' && host.isUnservedSealedOverlay(request.type, name)) continue;
                    // [ADR-0168 D4.7] An unreadable pair row is registered as
                    // the boot registers it: closed, never the app's value.
                    if (isUnreadablePairRowItem(data)) {
                        const reason = unreadablePairRowReason(data);
                        serveUnreadablePairRowClosed((host.engine as { registry?: UnreadablePairRowRegistry } | undefined)?.registry,
                            pluralToSingular(request.type), name, recPkg, reason, unreadablePairRowNames(data));
                        continue;
                    }
                    await host.hydrateOverlayIntoRegistry(request.type, data, {
                        packageId: recPkg,
                        organizationId: recOrg,
                    });
                }
            }
        }
    } catch (error) {
        // [#5532] Only "sys_metadata not provisioned yet" licenses us to
        // answer with whatever we already have. Any other read failure
        // means overlay rows may exist and were not seen — serving the
        // registry-only set would report them as never declared.
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }

    // ADR-0033 draft-overlay preview: when the caller opts in (admin-gated
    // upstream — see http-dispatcher), overlay `state='draft'` rows on top of
    // the active result so the rendered console can preview pending changes
    // BEFORE publish (instead of only reading them as a JSON diff). Draft rows
    // WIN over active on name collision, and draft-only items (e.g. a brand-new
    // AI-authored object) surface too. Each overlaid item is tagged `_draft:true`
    // so the UI can badge it and show the "PREVIEW — drafts" banner. We do NOT
    // hydrate the SchemaRegistry from drafts — drafts must never leak into the
    // process-wide registry or to non-preview reads.
    if (request.previewDrafts) {
        try {
            const queryDrafts = async (pkg: string | undefined): Promise<any[]> => {
                const whereClause: Record<string, unknown> = { type: request.type, state: 'draft' };
                if (pkg) whereClause.package_id = pkg;
                // [#21911] The explicit system opt-in — see findServedOverlayRow.
                // [ADR-0131 D6/D7] The environment's drafts only — see
                // {@link findEnvironmentRows}.
                let rs = await host.findEnvironmentRows('sys_metadata', { where: whereClause, context: { isSystem: true } });
                if (!rs || rs.length === 0) {
                    const alt = otherCollectionSpelling(request.type);
                    if (alt) {
                        const altWhere: Record<string, unknown> = { type: alt, state: 'draft' };
                        if (pkg) altWhere.package_id = pkg;
                        rs = await host.findEnvironmentRows('sys_metadata', { where: altWhere, context: { isSystem: true } });
                    }
                }
                return rs ?? [];
            };
            // [ADR-0131 D6] The environment's drafts, whoever asks.
            const draftRecords = await queryDrafts(packageId);
            // [#21817] A list scoped to a package previews the package-less
            // drafts as stand-ins, as its active arm does: the
            // package-agnostic draft read, filtered back to the
            // package-less rows. The by-name preview arm naming the
            // package serves that draft when the package has none.
            const packageAgnosticDrafts = packageId ? await queryDrafts(undefined) : [];
            // [#32568] …except one the by-name preview naming the package
            // does not serve there: an overlay type's draft of a name two or
            // more packages hold ({@link packageLessRowWithheld}, as the
            // active arm leaves it out), and a sealed type's, which is
            // declined ({@link declinesPackageLessRowAt}, as the active arm
            // declines its row).
            const standInDraftRecords = packageAgnosticDrafts
                .filter((record) => (record?.package_id ?? null) === null)
                .filter((record) => !packageLessRowWithheld(host, request.type, record?.name)
                    && !declinesPackageLessRowAt(host, request.type, String(record?.name ?? ''), record as ServedOverrideRow));
            // [#28409] …and the pair's drafts, as stand-ins, as its active
            // arm previews the pair's rows: the pending edit of the
            // package's declared override previews over its slot.
            const pairsOfDraftScope = servedOverride && packageId ? pairsOf(packageId, installed) : [];
            const overrideDraftRecords = pairsOfDraftScope.length > 0
                ? packageAgnosticDrafts.filter((record) => pairsOfDraftScope.includes(record?.package_id))
                : [];
            if (draftRecords.length > 0 || standInDraftRecords.length > 0 || overrideDraftRecords.length > 0) {
                // ADR-0048 (#1828) — package-aware draft overlay (parity with
                // the active-overlay merge above): a package-scoped draft
                // previews only its own package's entry, so two packages'
                // same-name drafts stay distinct. Draft rows win over active.
                const placeDraft = (record: any) => {
                    const recPkg = (record as { package_id?: string | null }).package_id ?? undefined;
                    // [#28673] The draft's package is its column's ({@link withRowBinding}).
                    // [ADR-0168 D4.7] A pair adjustment draft whose body cannot
                    // be read previews as unreadable, as the active arm lists
                    // its row, never a failed list.
                    const recType = String(record.type ?? request.type);
                    const pairDraft = isPairAdjustmentType(recType) ? readStoredPairRowBody(recType, record.metadata) : undefined;
                    const data = withRowBinding(pairDraft?.readable === false
                        ? unreadablePairRowItem(recType, String(record.name), recPkg, pairDraft.reason)
                        : host.convertStoredItem(
                            recType,
                            typeof record.metadata === 'string' ? JSON.parse(record.metadata) : record.metadata,
                        ), recPkg) as any;
                    // [#21804] The draft's place, as for the active rows:
                    // a package's previewed slot is the draft the
                    // by-name read's preview arm serves, in any row order.
                    // [ADR-0131 D6/D7] Every row read here is the
                    // environment's (filtered at the read).
                    // [#31399] …with its row's `name` (see the active arm).
                    const stored = {
                        type: String(record.type ?? request.type),
                        ...(typeof record.name === 'string' ? { name: record.name } : {}),
                    };
                    // [#36894] …and the draft row's change time: on the
                    // preview, the draft is the content its slot serves.
                    return { data, packageId: recPkg, stored, changedAt: storedRowChangedAt(record) };
                };
                const drafts = [
                    ...draftRecords.map(placeDraft),
                    ...standInDraftRecords.map((record) => ({ ...placeDraft(record), standIn: true })),
                    ...overrideDraftRecords.map((record) => ({ ...placeDraft(record), standIn: true })),
                    // The stored seam yields no item of this row (ADR-0160 D7: a stored action
                    // row of the retired type): nothing is registered or served for it.
                ].filter((draft) => draft.data !== undefined);
                // [#7774] Same bundle slot as the active merge above — a
                // draft of one locale must preview over that locale, not
                // over the whole bundle.
                items = mergePackageAwareOverlay(request.type, items, drafts, (data) => {
                    if (data && typeof data === 'object') (data as any)._draft = true;
                    return data;
                }, unseated, { servedOverride, installed, shipsName });
            }
        } catch (error) {
            // [#5532] Same rule as the active-overlay read above. Serving
            // the active result "unchanged" is a lie to a caller that asked
            // for a draft preview: it renders the published world while the
            // pending edits it asked to see were never read.
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
    }

    // Merge with MetadataService (runtime-registered items: agents, tools, etc.)
    try {
        const services = host.getServicesRegistry?.();
        const metadataService = services?.get('metadata');
        if (metadataService && typeof metadataService.list === 'function') {
            // [#38573, #37039] A stored row's copy the service holds (a hosted
            // kernel's primed `MetadataManager`) is filed under its row's
            // package column, as the stored rows above are ({@link withRowBinding}),
            // ⛔ never under the `_packageId` its body carries: that stamp put
            // the copy in another package's slot (the row listed twice, and
            // under the stamp's package in a list scoped to it) and a legacy
            // row with no column under the stamp's package. Read on the
            // service's `list` footing ({@link listedPackageBoundItems}).
            let runtimeItems = await listedPackageBoundItems(metadataService, request.type);
            // [#23645] The service's copy of a stored object row is not the
            // base this merge lays the stored rows over: the rows above
            // already serve every live one, and a copy of a deleted one
            // would list it until a restart. `object` only, as in
            // {@link readItemFromMetadataService}.
            if (request.type === 'object' && Array.isArray(runtimeItems)) {
                runtimeItems = runtimeItems.filter((item: unknown) => !isTenantAuthored(item));
            }
            // When filtering by packageId, only include runtime items that
            // belong to the requested package. MetadataService.list() returns
            // items from ALL packages, so we must filter here to respect the
            // package scope requested by the caller (e.g., Studio sidebar).
            if (packageId && runtimeItems && runtimeItems.length > 0) {
                runtimeItems = runtimeItems.filter((item: any) => item?._packageId === packageId);
            }
            // [#44485] …and no item a package-less stored item would stand in
            // for under a package that no longer ships the name.
            if (Array.isArray(runtimeItems) && runtimeItems.length > 0) {
                runtimeItems = withoutUnshippedStandInBases(request.type, runtimeItems, items as unknown[], () => host.shippingPackagesOf(request.type));
            }
            if (runtimeItems && runtimeItems.length > 0) {
                // Merge, avoiding duplicates. ADR-0048 (#1828) — resolution
                // is per `(slot, package)` and never by bare `name`, so a
                // runtime item from one package does not collapse a
                // same-name item from another.
                //
                // [#7774] …and the slot carries the bundle discriminator
                // for a type whose identity the spec declares as a pair.
                // This merge is where the i18n bundle actually died:
                // `items` already held both members (the registry keeps
                // them since #7730), the second write overwrote the first,
                // and `GET /meta/email_template` served one locale. It only
                // ever runs with a `metadata` service installed AND
                // answering non-empty for the type — which is why that
                // regression was invisible to every suite that omits one.
                //
                // [#7654] THE RESOLUTION IS THE OVERLAY MERGE'S, and it is
                // now literally that function instead of a second
                // implementation of the same idea. As a hand-rolled `Map`
                // keyed on `(package, name)` with STRICT equality, this step
                // disagreed with {@link mergePackageAwareOverlay} — which
                // runs one layer above it on the very same list — about the
                // package-LESS row, and the disagreement reached the wire as
                // a duplicate. A package-less row does not merely occupy a
                // slot of its own: it STANDS IN for each package's row of
                // that name, which is how `getMetaItem(name, packageId=P)`
                // resolves and what the overlay merge already implements.
                //
                // A runtime `PUT /api/v1/meta/<type>/<name>` carries no
                // `?package=`, so `sys_metadata` takes a
                // `package_id IS NULL` row. For a type the SchemaRegistry
                // has nothing for — `skill`, `agent` and `tool` reach the
                // MetadataService through its own loaders, so the registry
                // listing is empty and this baseline is the only package row
                // there is — that overlay leaves the merge above UNSTAMPED
                // (it stamps `_packageId` from the base row it displaced,
                // and there was none). Its key then missed the
                // package-bearing baseline row here, the "already present"
                // guard below never fired, and `GET /api/v1/meta/skill`
                // listed the override row AND the package row after a 200
                // PUT. The mirrored attribution — a package-less runtime
                // baseline under a package-bearing higher row — duplicated
                // for the same reason and is closed by the same call.
                //
                // Layer order is the one the guard this replaces stated:
                // entries from `sys_metadata` (customization overlays) or
                // the SchemaRegistry WIN over the MetadataService's artifact
                // baseline — without that, saved per-org dashboard / view
                // overlays disappeared from list endpoints on refresh while
                // the detail endpoint kept showing them. So `items` is the
                // higher layer (`records`) and the runtime listing is the
                // base, and "latest contribution wins" reproduces the guard
                // rather than reversing it.
                items = mergePackageAwareOverlay(
                    request.type,
                    runtimeItems as unknown[],
                    (items as any[]).map((it) => ({
                        data: it,
                        packageId: ((it as any)?._packageId ?? undefined) as string | undefined,
                    })),
                );
                // [#21817] A stand-in still held back here takes the
                // package's runtime item of its slot as the item it serves
                // (the latest contribution, stamped as the package's): a
                // seated copy, which `unseated` does not hold.
            }
        }
    } catch {
        // MetadataService not available or doesn't support this type
    }

    // [#28802, #28390 ruling A] …except, for a bundle the package ships
    // (`ITEM_KEY_DISCRIMINATORS`), its pair's row at a member the package
    // does not ship: the pair's own added member, which the package's
    // address serves beside the package's members
    // ({@link baseServesBundleMember}), as the env-wide list below does.
    if (unseated && servedOverride && packageId && ITEM_KEY_DISCRIMINATORS[request.type] !== undefined) {
        const pairsOfList = pairsOf(packageId, installed);
        const typeShipping = host.shippingPackagesOf(request.type);
        for (const it of items as any[]) {
            if (!(it && typeof it === 'object' && unseated.has(it))) continue;
            const bound = boundPackageOf(it._packageId);
            if (bound === undefined || !pairsOfList.includes(bound) || typeof it.name !== 'string') continue;
            // [#33131 item 5] …or holds it for the exact read: a package
            // holding the name only through its own stored row (no code
            // artifact) is the holder its exact read serves the pair's added
            // member at, so its list and execution list carry that member too.
            if ((host.shipsBundleName(request.type, it.name, packageId, typeShipping)
                || holdsNameForExactRead(host, request.type, it.name, packageId))
                && host.baseServesBundleMember(request.type, it.name, packageId, it, typeShipping)
                // [#31699 F2] …unless the row could be two holders' member.
                && !pairMemberWithheldAt(host, request.type, it.name, packageId, bound, it)) {
                unseated.delete(it);
            }
        }
    }

    // [#21817] A stand-in no layer seated is a package-less row of an item
    // the package does not ship: it is not in the package's list.
    if (unseated) {
        items = (items as any[]).filter((it) => !(it && typeof it === 'object' && unseated.has(it)));
    }

    // [#29236, ruling 6580261740 letter A] `GetMetaItemsRequest.names` — the
    // list door's `?names=a,b`, pushed down: only the items of those names,
    // kept HERE, once every source is merged and before any step below, so the
    // narrowing, the hiding, the lock selection, the governance and the
    // serving decorations all run on the named items alone. Every step below
    // judges an item by its own name and rows, so the named items are served
    // exactly as the whole list would serve them. A name that matches nothing
    // is simply absent. Absent, every item (the list as before); the door
    // refuses an empty filter before it reads, so an empty one never names
    // "every item" here either: it keeps none.
    if (request.names !== undefined) {
        const wanted = new Set(request.names);
        items = (items as any[]).filter((it) => it && typeof it === 'object' && wanted.has((it as any).name));
    }
    // [#46003] …and the names an in-process reader picks from the merged items
    // ({@link ServedListOptions.namesOf}), here for the reason above.
    if (options?.namesOf !== undefined) {
        const wanted = options.namesOf(items as readonly unknown[]);
        items = (items as any[]).filter((it) => it && typeof it === 'object' && wanted.has((it as any).name));
    }

    // [#28409, ADR-0146 D8 items 1–2, #28238's list half] THE ENV-WIDE
    // LIST JOINS THE ONE EFFECTIVE READ. Naming no package, a name exactly
    // one code package ships is listed once, as that package's item
    // ({@link soleShippingPackage}): the item the by-name read naming no
    // package serves, which since #28238 takes its content from that
    // package's address ({@link packagelessContentPackage}) — its declared
    // override, else its own row, else the package-unbound row, which the
    // merges above have already served in its slot, else its code item.
    // An item bound to another package under that name is dropped here: a
    // dependent package's same-named row, a `.custom` item that does not
    // declare the override, the pair's row itself (its body is the slot's
    // when it declares). Each is still served under its own address — the
    // by-name read naming its package, and the list scoped to it.
    //
    // Before, the merge kept one item per package of the name (the
    // [#21934] rule), and a console keying items by name rendered the last
    // one, so the base app showed a dependent package's copy. That list is
    // still read where a narrower one is not allowed:
    // {@link getMetaItemsPerPackage}, the anonymous form doors' withdrawal
    // layer and the package export (`layer: 'per-package'`).
    //
    // An item bound to no package is kept (the merges seat a package-less
    // row in its package's slot, so none is left beside it), and so is
    // every item of a name no package or several packages ship (ADR-0048
    // §3.3). The `package` type is never narrowed: its items are the
    // packages themselves.
    //
    // [#28802, #28390 ruling A] A bundle's name (`ITEM_KEY_DISCRIMINATORS`)
    // is narrowed at MEMBER grain: the sole shipper's list also keeps its
    // pair's own added members, a member the base does not ship
    // ({@link baseServesBundleMember}), so a locale the customer adds in
    // `.custom` is listed and executed (the email loader reads this list).
    // A dependent's member under the name is still dropped here.
    //
    // [#32613, ADR-0150 D4] …and a name two or more packages ship drops the
    // pair's own slot of a row that declares one shipper's override: the
    // merges above have served that row in its shipper's slot, under its
    // shipper's provenance, so its pair's slot is the same row a second time.
    // Kept, it was enveloped by the name's first shipper
    // ({@link lookupArtifactItem} with the pair's id finds no own artifact), so
    // the list served one holder's override under another holder's package,
    // by registration order (red line 2). Judged by the one served-override
    // predicate on the item's own binding (the pair, its `package_id` column)
    // and body, against each shipper. Every other item of such a name is kept
    // as before (ADR-0048 §3.3), and a name one package ships is narrowed
    // above as before, which already drops the pair's slot.
    // [#33131] …for every type, not `flow` and `action` alone: measured for
    // the six sealed types and a dashboard, report and email template, the
    // pair's slot of the second holder's declared override was listed under
    // the FIRST holder's package beside its own slot. A bundle's row is
    // dropped only at a member its declared base ships, where the base's slot
    // serves it; a pair's added member is kept, as the sole-shipper rule keeps
    // it ({@link baseServesBundleMember}).
    if (servedOverride && !packageId && request.type !== 'package') {
        const typeShipping = host.shippingPackagesOf(request.type);
        const isBundle = ITEM_KEY_DISCRIMINATORS[request.type] !== undefined;
        const shippersOf = new Map<string, ReadonlySet<string>>();
        items = (items as any[]).filter((it) => {
            const itemName = it?.name;
            const bound = boundPackageOf(it?._packageId);
            if (typeof itemName !== 'string' || bound === undefined) return true;
            if (!shippersOf.has(itemName)) {
                shippersOf.set(itemName, shippingPackageIds(host.shippedArtifactsOf(request.type, itemName, typeShipping)));
            }
            const shippers = shippersOf.get(itemName)!;
            if (shippers.has(bound)) return true;
            // [#34402 ruling A, ADR-0150 D2] …and a package's OWN item of the
            // name ({@link isNameHolderRow}) is a holder of its own beside
            // the shippers, listed as a second shipper's item is (ADR-0048
            // §3.3), never dropped as a dependent's copy of the shipper's.
            // [#44111] …and so is a package's own published `view`
            // ({@link isListedOwnItemRow}), judged by its literal name's rule.
            if (isListedOwnItemRow(host.engine, request.type, itemName, { package_id: bound, metadata: it })) return true;
            if (shippers.size > 1) {
                return ![...shippers].some((shipper) =>
                    isServedOverrideRowOf({ type: request.type, package_id: bound, metadata: it }, shipper, installed)
                    && (!isBundle || !host.baseServesBundleMember(request.type, itemName, shipper, it, typeShipping)));
            }
            if (shippers.size === 0) return true;
            const [soleShipper] = shippers;
            return isBundle && host.baseServesBundleMember(request.type, itemName, soleShipper, it, typeShipping);
        });
    }

    // Hide metadata owned by a disabled package. `listItems` already drops
    // disabled-package items from the SchemaRegistry, but the DB overlay and
    // MetadataService merges above can re-introduce them (e.g. an app/view
    // persisted in sys_metadata). Re-apply the filter on the final merged
    // set so a disabled package's metadata stops surfacing in the console.
    //
    // Never filter `package`: the Packages page must list disabled packages
    // to re-enable them, so filtering it would make disable irreversible.
    //
    // [#7557] `object` USED to be exempt here too, on the reasoning that
    // "filtering objects would break data queries that depend on their
    // schema". That conflated two different readers. Data queries resolve
    // schema through `registry.getObject` / `listItems('object')` — the
    // registry primitives, which this filter does not touch and which
    // deliberately keep serving a disabled package's objects so migrations,
    // cross-package references and the runtime authoring gate (`protocol.ts`
    // resolution context) still see a complete object universe. NOTHING
    // resolves a query's schema through `getMetaItems`, which is the API
    // READ surface. So the exemption bought no safety and cost the
    // enforcement: `/meta/objects` kept listing a disabled package's objects
    // while its nav and views correctly vanished.
    //
    // The data plane is refused separately and loudly, in
    // `assertObjectRegistered` (`OBJECT_PACKAGE_DISABLED`) — absence here
    // and refusal there are the two halves of one answer, pinned together
    // by `protocol.package-disable-enforcement.test.ts`.
    //
    // [#24210] The predicate is {@link isItemOfDisabledPackage}, the one the
    // by-name read asks, so the list and the by-name read hide the same items.
    //
    // [#29871] …on the effective and execution reads. The per-package layer
    // keeps them (see `keepDisabledPackages` above): a package's export is
    // what the package holds, and an export that dropped a disabled
    // package's items installed elsewhere as an empty package.
    if (request.type !== 'package' && !keepDisabledPackages) {
        items = (items as any[]).filter((it) => !isItemOfDisabledPackage(host.engine.registry, it));
        // [#32354, ADR-0150 D3] …and an item another package carries for a
        // disabled holder ({@link disabledHolderListing}): the list scoped to
        // a package serves no name its exact read withholds as a disabled
        // package's, and the list naming no package leaves out a disabled
        // holder's pair row and a dependent's addition to its bundle.
        const withheld = disabledHolderListing(host, request.type);
        if (withheld) {
            items = (items as any[]).filter((it) => {
                const itemName = (it as { name?: unknown } | null)?.name;
                if (typeof itemName !== 'string') return true;
                if (packageId) return !withheld(itemName, packageId, 'address');
                const bound = boundPackageOf((it as { _packageId?: unknown })._packageId);
                return bound === undefined || !withheld(itemName, bound, 'unscoped');
            });
            // [#33401, review#2 S1] …and the list naming no package leaves out a
            // package-less item whose key only disabled packages hold, as the
            // by-name read withholds it ({@link packagelessRowWithheld}): that
            // holder's customization, never served while it is disabled. The
            // environment's own item stays listed, and so does the row while an
            // enabled package holds the name through a stored row.
            if (!packageId) {
                const kept: unknown[] = [];
                for (const it of items as any[]) {
                    const itemName = (it as { name?: unknown } | null)?.name;
                    if (typeof itemName === 'string' && boundPackageOf((it as { _packageId?: unknown })._packageId) === undefined
                        && await packagelessRowWithheld(host, request.type, itemName, it) !== undefined) continue;
                    kept.push(it);
                }
                items = kept as typeof items;
            }
        }
    }
    // [#28877] …and, on the effective served list, an action that launches
    // into a disabled package ({@link isActionWithheldByDisabledPackage}),
    // as the served object read withholds it from the object's actions.
    if (request.type === 'action' && audience === 'served' && servedOverride) {
        items = (items as any[]).filter((it) => !isActionWithheldByDisabledPackage(host.engine.registry, it));
    }

    // Canonical-shape exposure (ADR-0017, "Object has-many View"): a
    // `defineView` document is kept in the registry under the bare
    // `<object>` key for defensive single-item reads, but it is NOT a
    // first-class, independently addressable view — the registrar expands
    // it into independent ViewItems (each carrying `viewKind` + `config`).
    // Never surface the aggregated `{ list, form, listViews }` container
    // through enumeration so every list consumer (Studio metadata list,
    // REST `GET /meta/view`, AI schema retriever) sees exactly one
    // canonical entry per named view and never the legacy wrapper shape.
    if (request.type === 'view' || request.type === 'views') {
        items = (items as any[]).filter((it) => !isAggregatedViewContainer(it));
    }

    // Merge registered navigation contributions into each served app
    // (ADR-0029 D7). The setup app is a shell of empty group anchors;
    // platform-objects and capability plugins inject their menu entries as
    // contributions, merged lazily on read. REST app endpoints read through
    // this path (not registry.getAllApps), so the merge must happen here too
    // or every contributed group renders empty.
    if (request.type === 'app' || request.type === 'apps') {
        // [#36894] The fold answers a `structuredClone` when the app has
        // contributions, which drops the symbol-keyed row time: it is taken
        // off before the fold and put back on what the fold answers
        // ({@link takeListedRowChangedAt}).
        items = (items as any[]).map((app) => {
            const { item, changedAt } = takeListedRowChangedAt(app);
            return withListedRowChangedAt(host.engine.registry.applyNavContributions(item), changedAt);
        });
    }

    // [#14375 / ADR-0130 Consequences row 6] A package row carries the
    // server's OWN writability verdict. The REST `GET /packages` door is
    // this producer with the durable rows spread over it, and Studio's
    // package switcher reads that list; it used to derive "writable"
    // client-side from `manifest.scope` alone, which is not this server's
    // rule — ADR-0070 D2 (`isWritablePackage`) reads `engine.manifests`
    // FIRST, so a scope-less BOOTED package — a marketplace install / offline
    // file import, which reaches the registry through `ql.registerApp` with no
    // `ManifestSchema` parse — is read-only while a scope-less Studio-created
    // base (`POST /api/v1/packages`) is writable, and only the server can tell
    // the two apart. ⛔ Neither is a module carried by a multi-package
    // artifact: `defineStack` parses every `packages[]` entry through
    // `ManifestSchema`, whose `scope` is `.default('project')`, so no package
    // of a compiled artifact is ever scope-less. Same predicate the authoring and
    // lifecycle gates use (#8146: one answer), computed on a spread COPY:
    // the registry record is never mutated and the verdict is never stored.
    // The runtime dispatcher door decorates its own read of the same
    // records the same way (`withWritableVerdict` in
    // `packages/runtime/src/domains/packages.ts`).
    if (request.type === 'package' || request.type === 'packages') {
        items = (items as any[]).map((pkg) => {
            const manifestId = pkg?.manifest?.id;
            const id = typeof manifestId === 'string' ? manifestId : (typeof pkg?.id === 'string' ? pkg.id : undefined);
            return { ...pkg, writable: host.isWritablePackage(id) };
        });
    }

    // [#38977] The environment's own doc entries held out of the merges
    // above, listed beside the holders' docs, in place of any package-less
    // copy of their names a merge served.
    if (environmentOwnDocs.length > 0) {
        items = [...(items as unknown[]).filter((it) => !servesEnvironmentOwnDoc(it)), ...environmentOwnDocs];
    }

    // [#44110] A package's own item is listed after the shipped one of its name.
    items = shippedItemsFirst(host.engine, request.type, items as unknown[]);

    // [#21761] Each listed item's lock is selected from ITS address, by the
    // selection the by-name reads and the `_lock` gate make
    // ({@link overlayLockLayerAt}), over the rows read above: the strictest
    // lock among the item's rows in scope. The list still SERVES the body
    // its own merge chose; only the lock family on it follows the binding
    // layer, so the body and the directory tile ({@link getMetaDiagnostics}
    // counts these bodies) state the lock the item's envelope reports. A
    // previewed draft keeps its own family: it is the pending edit, not
    // the item the doors gate. [#21803] The artifact layer likewise: every
    // installed package that ships the item's name
    // ({@link artifactLockLayerAt}), the packages read once for the type.
    const otherType = otherCollectionSpelling(request.type);
    const lockRowsByName = new Map<string, any[]>();
    for (const row of lockRows) {
        const name = String(row?.name);
        const list = lockRowsByName.get(name);
        if (list) list.push(row);
        else lockRowsByName.set(name, [row]);
    }
    let shipping: ShippingPackages | undefined;
    const governed: any[] = [];
    // [#36894] The served effective list's `changedAt`: each listed item's
    // name and the time of the stored row it serves, taken off the item here
    // on every face ({@link takeListedRowChangedAt}), so no returned item
    // carries it.
    const timed: Array<readonly [string, string]> = [];
    for (const listed of items as any[]) {
        const { item: it, changedAt } = takeListedRowChangedAt(listed) as { item: any; changedAt: string | undefined };
        if (changedAt !== undefined && typeof it?.name === 'string') timed.push([it.name, changedAt]);
        const itemName = (it as any)?.name;
        // ADR-0048 — scope the artifact lookup to THIS item's owning
        // package so a same-name collision grafts each item's own
        // provenance envelope, not the first-registered package's.
        // (`requested` packageId, when the whole list is scoped,
        // takes priority; else the item's own `_packageId`.) [#22024]
        // The by-name read takes the same rule ({@link envelopePackageId}).
        const itemPackageId = envelopePackageId(packageId, it);
        // [#23074] …and to the item's own bundle member, whose artifact
        // alone may lend it an envelope ({@link mergeArtifactProtection}).
        // [#38977, ruling 6942962369] …and the environment's own doc entry
        // wears none ({@link servesEnvironmentOwnItem}, the same verdict), as the bare by-name
        // read serves it: the package-less lookup would answer the first
        // registered holder's artifact.
        let a = servesEnvironmentOwnDoc(it)
            ? undefined
            : host.lookupArtifactItem(request.type, itemName, itemPackageId, bundleMemberOf(request.type, it));
        // [#28831] …and on the per-package layer, an item bound to a
        // package wears ITS OWN package's artifact envelope, or none
        // ({@link perPackageLayerEnvelope}): never another package's, which
        // the lookup falls back to when the item's package ships no
        // artifact of the name.
        if (layer === 'per-package') {
            a = perPackageLayerEnvelope(request.type, it, itemPackageId, a, lockRowsByName.get(String(itemName)) ?? [], installed);
        }
        // [#34402 ruling A, ADR-0150 D2] …and a package's OWN item of a name
        // another package ships ({@link isNameHolderRow}) wears no other
        // package's envelope on any layer: the lookup's fallback is the
        // shipper's artifact, which would serve the item under the shipper's
        // package and lock, where the by-name read at its address serves it
        // under its own. [#44111] …and a package's own published `view`
        // ({@link isListedOwnItemRow}): a list naming that package served it
        // under the shipper's stamp.
        if (a !== undefined && typeof itemName === 'string' && typeof itemPackageId === 'string'
            && (a as { _packageId?: unknown })._packageId !== itemPackageId
            && isListedOwnItemRow(host.engine, request.type, itemName, { package_id: itemPackageId, metadata: it })) {
            a = undefined;
        }
        // [#43741] …and in a list read by package, a DRAFT of that package
        // keeps its own stamp, whatever the type: another package that ships
        // the name lends it no package, version, provenance or lock, as in
        // the by-name preview. `POST /email/render` asks the publish verdict
        // at this stamp, so a borrowed one answered another draft's verdict.
        if (a !== undefined && packageId && (it as { _draft?: unknown } | null)?._draft === true
            && (it as { _packageId?: unknown })._packageId === packageId
            && (a as { _packageId?: unknown })._packageId !== packageId) {
            a = undefined;
        }
        let itemLock: ItemLock | undefined;
        if (typeof itemName === 'string' && (it as any)?._draft !== true) {
            const address: ItemAddress = {
                type: request.type,
                name: itemName,
                packageId: itemPackageId,
                object: lockedObjectOf(request.type, it),
            };
            shipping ??= host.shippingPackagesOf(request.type);
            itemLock = resolveItemLock({
                artifact: host.artifactLockLayerAt(address, shipping),
                overlay: await resolveOverlayLockLayer(address, (spelling) =>
                    // [ADR-0131 D6/D7] Every row is the environment's
                    // (filtered at the read), so only the spelling selects.
                    (lockRowsByName.get(itemName) ?? []).filter((row) =>
                        row.type === (spelling === 'canonical' ? request.type : otherType)), { otherSpelling: true }),
            });
        }
        // [#4513] Same governance as the single-item read — the list
        // is the other exit a client reads field metadata from, and
        // an overlay row wins over the (already-governed) registry
        // entry in the merge above, so it carries the same lie.
        governed.push(host.governServedObject(request.type, mergeArtifactProtection(request.type, it, a, itemLock)));
    }
    return {
        type: request.type,
        // [#20552] Served: diagnostics + per-type credential redaction.
        // Execution: the stored bodies — see `getMetaItemsForExecution`.
        // [#31399] An item served its row's `name` (a body that states none)
        // is judged as stored, without it, then served with it.
        //
        // [#34901] …and, on the EFFECTIVE served list of objects only, the
        // fields a disabled package withholds and [ADR-0146 D10] what the
        // paired `.custom` tab list says beside `relatedLists`
        // ({@link withServedObjectDecorations}); never the per-package layer
        // (a package's export) or the execution face.
        items: audience === 'served'
            ? governed.map((it) => {
                const listed = decorateListedItem(request.type, it, options?.diagnostics !== false);
                return request.type === 'object' && layer === 'effective'
                    ? withServedObjectDecorations(host.engine?.registry, listed)
                    : listed;
            })
            : governed,
        // [#23316] Served only: the engine's verdict on each listed flow —
        // see {@link flowRegistrationsOf}. The execution face is the
        // engine's own read, so it carries none.
        ...(audience === 'served' ? host.flowRegistrationsOf(request.type, governed) : {}),
        // [#27842] Served only, likewise: the packaged actions the
        // activation ledger switches off, per listed object — see
        // {@link disabledActionsOf}.
        ...(audience === 'served' ? host.disabledActionsOf(request.type, governed) : {}),
        // [#36894] The served EFFECTIVE list only: when the stored row each
        // listed item serves last changed, by name ({@link listedChangedAt}).
        // The per-package layer (a package's export, the form doors'
        // withdrawal layer) and the execution face answer none.
        ...(audience === 'served' && layer === 'effective' ? listedChangedAt(timed) : {}),
    };
}
