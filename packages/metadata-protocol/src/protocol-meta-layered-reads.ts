// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 E2 cut 1b] The layered reads of `ObjectStackProtocolImplementation`:
 * `packagelessLayeredReadRefusal` (the refusal the layered route answers
 * before it reads) and `getMetaItemLayered` (one item's code, overlay and
 * effective layers).
 *
 * A MOVE, not a redesign. Each function below is the body of the class method
 * of the same name as it stood, re-indented one level, with `this.<member>`
 * read as `host.<member>` and nothing else changed
 * (`node scripts/host-split.mjs check <base> <member> protocol-meta-layered-reads.ts`
 * proves it at the cut). Since then, [#32183] added one step to each body: a
 * name a disabled package also holds is read at the served holder's address.
 * Each method stays on the class with its docblock and signature,
 * which the published `.d.ts` prints, and hands its body the host
 * (`protocol-host.ts`).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { lockedObjectOf } from './action-lock-object.js';
import { judgeAmbiguousDraftHolders } from './protocol-draft-holders.js';
import {
    itemDiscriminator,
    // [#21059] The tenant marker the hydrator writes on every stored row it
    // registers (ADR-0010 `_provenance: 'org'`) — read by
    // {@link ObjectStackProtocolImplementation.getMetaItemLayered}'s code-layer
    // fallback so a hydrated row is never answered as the code layer.
    isTenantAuthored,
    isPairOf,
    pairsOf,
} from '@objectstack/metadata-core';
import {
    type MetadataLock,
    type MetadataLockSource,
    type MetadataProvenance,
} from '@objectstack/spec/kernel';
import { pluralToSingular } from '@objectstack/spec/shared';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import {
    type StoredOverlayRow,
    resolveItemLock,
    storedRowDocument,
    withItemLockFamily,
} from './item-lock.js';
import { type MetadataDiagnostics, computeMetadataDiagnostics, viewLintObjectLookup, withViewLintWarnings } from './metadata-diagnostics.js';
import { withWebhookCompletenessFindings } from './webhook-completeness-diagnostics.js';
import { redactMetadataItem } from './metadata-redaction.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import {
    isObjectOfDisabledPackage,
    objectPackageDisabledError,
} from './protocol-authoring-refusals.js';
import {
    bundleMemberDiscriminator,
    memberOption,
    resolveBundleMemberSelector,
} from './protocol-bundle-members.js';
import { withoutHiddenRows } from './protocol-hidden-rows.js';
import type { ProtocolHost } from './protocol-host.js';
import { packagelessReadAddress, packagelessSaveBinding } from './protocol-lock-version-gates.js';
import {
    admitExactQualifier,
    declinedCopyReplaced,
    declinesPackageLessRowAt,
    exactQualifierItem,
    isPackageLessRow,
    refuseUnjudgeableByNameRead,
} from './protocol-exact-qualifier.js';
import { withOldShapeFormLayers } from './protocol-form-reads.js';
import { canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';
import {
    bareDocServiceCopyDisplacesEntry,
    judgeBareActionRead,
    judgeDroppedServiceRefusal,
    packageScopedRefusalOf,
    refuseAmbiguousBareDocRead,
    rethrowPackageScopedRefusal,
    registryAnswerAtAddress,
    servedFromDisabledHolder,
    serviceAnswerFitsBareAction,
    serviceCopyOfAnotherPackage,
} from './protocol-meta-item-reads.js';
import { rowMatchesOverlayWhere } from './protocol-overlay-merge.js';
import { boundPackageOf, withRowBinding } from './protocol-package-bindings.js';
import type { RowlessExpandedView } from './protocol-stored-overlay-types.js';
import { isPairAdjustmentType, isUnreadablePairRowItem, readStoredPairRowBody, unreadablePairRowItem } from './protocol-unreadable-pair-row.js';
import { type ServedOverrideRow, isServedOverrideRowOf } from './served-override.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { declaredMemberOverrideAddressOf, isAnotherHoldersCopy, ownItemHoldersRefusal, rowHeldBaseAddressOf, servedAddressJudgment, servedHolderAddressOf, withheldByDisable } from './protocol-meta-item-face.js';
import { servesEnvironmentRow } from './protocol-environment-row-beside-shippers.js';
import { countedRowsOf } from './protocol-read-beside-disabled-rows.js';
import { packagelessAddressAmbiguityRefusal } from './sys-metadata-repository.js';
import { withLayeredReadAdvisories } from './metadata-read-advisor.js';

/** The body of `ObjectStackProtocolImplementation#packagelessLayeredReadRefusal`; the method's docblock there is its contract. */
export async function packagelessLayeredReadRefusal(host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'packagelessAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>, request: {
        type: string;
        name: string;
        /** The bundle member the layered read addresses ({@link resolveBundleMemberSelector}); omitted, the canonical one. */
        member?: string;
    }): Promise<(Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined> {
    const { type, name } = canonicalizeMetaRequestType(request);
    // [#32183] A name a disabled package also holds is read at the served
    // holder's address ({@link getMetaItemLayered}), so the read names its
    // package and the stored rows of other packages (the disabled holder's
    // among them) leave it no ambiguity to refuse.
    // [#32354] …and so does a name a disabled package holds through a stored
    // row ({@link servedAddressJudgment}), whose served holders the rows name;
    // two or more of them are this door's refusal, naming only those, never
    // the disabled one. Answered, not thrown (contract review S1).
    const member = resolveBundleMemberSelector(type, request.member);
    // [#34402 ruling A] …and a name a package ships beside another package's
    // own stored item of it is two holders, refused naming each, as the plain
    // read refuses it ({@link ownItemHoldersRefusal}).
    if (!await servesEnvironmentRow(host, pluralToSingular(type), name, member)) {
        const ownItems = await ownItemHoldersRefusal(host, pluralToSingular(type), name, member);
        if (ownItems !== undefined) return ownItems as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    }
    const judged = await servedAddressJudgment(host, pluralToSingular(type), name, member);
    if (judged?.kind === 'refused') return judged.error;
    if (judged !== undefined) return undefined;
    // [ADR-0150 D3] Beside an enabled package that ships the name, a disabled
    // package's stored row is no address either, nor its pair's: the door
    // answers as without them, and never names them ({@link withoutHiddenRows}).
    const counted = await withoutHiddenRows(host, pluralToSingular(type), name, member);
    const address = await counted.packagelessAddress(pluralToSingular(type), name, member);
    // [#34441 cell 2] …and a base whose dependents' rows at the member are
    // bundle additions to it is the one holder, read at its address by
    // {@link getMetaItemLayered} ({@link rowHeldBaseAddressOf}), as the plain
    // read serves it: no ambiguity to refuse. Beside a package-less row the
    // refusal stands (#33210).
    if (address.candidates.length > 1 && !address.unbound) {
        const base = await rowHeldBaseAddressOf(host, type, name, member);
        if (base !== undefined && address.candidates.includes(base)) return undefined;
    }
    return address.candidates.length > 1
        ? withPackageCandidates(
            packagelessAddressAmbiguityRefusal('layered read', type, name, address.candidates),
            pluralToSingular(type), name, address.candidates,
        )
        : undefined;
}

/**
 * [#32622, ADR-0150 D5] The package-less writes' refusal, as the layered door
 * answers it (#28337: its sentence, code, status and `?package=` remedy,
 * unchanged), with the holders it names carried as a package-scoped refusal's
 * `refusal.candidates` (`[{ kind: 'package', packageId }, …]`, the `/actions`
 * shape), so each transport answers them as `details.candidates`, as for every
 * other `/layers` refusal. Carried by SHAPE (`refusal.status: 'refused'`),
 * which the one recogniser reads (`packageScopedRefusalCandidates` in
 * `@objectstack/types`), because the type this refusal judges need not be one
 * the package-scoped resolver covers. The save and delete doors' answer of
 * the same rows does not move.
 */
function withPackageCandidates(
    error: Error & { code: 'RESOURCE_CONFLICT'; status: 409 },
    type: string,
    name: string,
    packageIds: readonly string[],
): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
    return Object.assign(error, {
        refusal: {
            status: 'refused' as const,
            reason: 'ambiguous-in-environment' as const,
            type,
            name,
            callerPackageId: null,
            candidates: packageIds.map((packageId) => ({ kind: 'package' as const, packageId })),
            message: error.message,
        },
    });
}

/** The host {@link getMetaItemLayered} reads. */
type LayeredReadHost = Pick<ProtocolHost, 'artifactLockLayerAt' | 'convertStoredItem' | 'declinesStoredRow' | 'engine' | 'findPairAddedMemberRow' | 'findServedOverlayRow' | 'foldObjectExtendersFromRegistry' | 'getServicesRegistry' | 'governServedObject' | 'isArtifactBacked' | 'isStoredEntryOfDeclinedName' | 'lookupArtifactItem' | 'overlayLockLayerAt' | 'packagelessAddress' | 'packagelessReadAddress' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'readItemFromMetadataService' | 'resolveRowlessExpandedView' | 'readVersionToken' | 'resolveWritePackageScope' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'servedLockState' | 'strictDraftReadAddress' | 'throwMetadataServiceUnavailable'>;

/**
 * The body of `ObjectStackProtocolImplementation#getMetaItemLayered`; the method's docblock there is its contract.
 *
 * [ADR-0159 D5, #38437] A `form` name is read over both types while the
 * package that ships it still authors it as an old shape: when the generic
 * `form` layers answer no `code`, or no `effective` and no stored `form` row,
 * the same address's `view` layers are read and projected
 * ({@link withOldShapeFormLayers}), the way the by-name read and the list
 * already serve the form. Every other field is the generic `form` answer.
 * A `view` read that refuses leaves the generic answer as it was: the arm
 * only fills layers that answered `null`.
 */
export async function getMetaItemLayered(host: LayeredReadHost, request: Parameters<typeof getGenericMetaItemLayered>[1], opts: Parameters<typeof getGenericMetaItemLayered>[2] = {}): ReturnType<typeof getGenericMetaItemLayered> {
    // #4432 — the request boundary's fold, before the type is judged (the
    // generic body folds again, a no-op on a canonical type).
    request = canonicalizeMetaRequestType(request);
    const form = await getGenericMetaItemLayered(host, request, opts);
    if (request.type !== 'form') return form;
    const needsView = form.code === null || (form.effective === null && form.overlay === null);
    if (!needsView) return form;
    let view: Awaited<ReturnType<typeof getGenericMetaItemLayered>>;
    try {
        view = await getGenericMetaItemLayered(host, {
            type: 'view',
            name: request.name,
            ...(request.packageId !== undefined ? { packageId: request.packageId } : {}),
            ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
        }, {});
    } catch {
        return form;
    }
    return withOldShapeFormLayers(form.name, form, view, view.packageId ?? form.packageId ?? request.packageId);
}

/**
 * The item a layer serves for a stored row: its body through the conversion
 * chain, `undefined` where the stored seam yields none (ADR-0160 D7).
 * [ADR-0168 D4.7] A pair adjustment row whose body cannot be read is served as
 * unreadable ({@link unreadablePairRowItem}), as the item read serves it:
 * never a failed read, and never the body it cannot read.
 */
function storedLayerItem(
    host: Pick<ProtocolHost, 'convertStoredItem'>,
    request: { type: string; name: string },
    row: { type?: unknown; metadata?: unknown; package_id?: unknown },
): unknown {
    const rowType = String(row.type ?? request.type);
    if (isPairAdjustmentType(rowType)) {
        const reading = readStoredPairRowBody(rowType, row.metadata);
        if (!reading.readable) return unreadablePairRowItem(rowType, request.name, boundPackageOf(row.package_id), reading.reason);
    }
    return host.convertStoredItem(rowType, storedRowDocument(row));
}

async function getGenericMetaItemLayered(host: LayeredReadHost, request: {
        type: string;
        name: string;
        packageId?: string;
        /** [#26699] The bundle member whose layers to read — {@link resolveBundleMemberSelector}; omitted, the canonical one. */
        member?: string;
        /** [#42072] The locales a host's read advisor answers in (`GetMetaItemLayeredRequestSchema.userTextLocales`). */
        userTextLocales?: readonly string[];
    }, opts: { withDraft?: boolean; withVersion?: boolean } = {}): Promise<{
        type: string;
        name: string;
        code: unknown | null;
        overlay: unknown | null;
        /**
         * [#36601] The keyed version token of the active row at this read's
         * address — present only when the caller asked for it
         * (`opts.withVersion`); `null` when no active row is stored there.
         */
        overlayVersion?: string | null;
        overlayScope: 'env' | null;
        effective: unknown | null;
        /**
         * [#29814] The pending draft row as stored — present only when the
         * caller asked for it (`opts.withDraft`); `null` when no draft is
         * pending. See the class method's docblock.
         */
        draft?: unknown | null;
        /**
         * Load-time validation result for the effective payload — same
         * shape attached to getMetaItems/getMetaItem by
         * decorateMetadataItem. Undefined for types without a registered
         * Zod schema (function/service/router). Lets the Studio edit
         * page surface invalid-metadata banners + inline field errors
         * without a second round-trip.
         */
        _diagnostics?: MetadataDiagnostics;
        // ── ADR-0010 protection envelope ──
        lock: MetadataLock;
        lockReason?: string;
        // `MetadataLockSource` (artifact | package | env-forced) — the only
        // producer feeding this field on this path is the item-lock
        // resolution's `lockSource` ([#21738] {@link resolveItemLock}: the
        // binding layer's declared `_lockSource`), typed
        // `MetadataLockSource | undefined`. The `'overlay'` arm this annotation
        // used to carry was dead: the door's `'artifact' | 'overlay'` is the
        // resolution's `layer`, which `getEffectiveLock` reports in its refusal
        // text and which never feeds this response (commit 11b779e0f).
        lockSource?: MetadataLockSource;
        lockDocsUrl?: string;
        provenance?: MetadataProvenance;
        packageId?: string;
        packageVersion?: string;
        editable: boolean;
        deletable: boolean;
        resettable: boolean;
    }> {
    // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}. The
    // three-layer diagnostic must answer for ONE namespace, or `code` and
    // `overlay` can be read from two.
    request = canonicalizeMetaRequestType(request);
    // [#7557, #24097] A by-name API face of its own (`?layers=true`), which
    // reads its layers without going through {@link getMetaItem}, so it
    // refuses a disabled package's object itself: one answer per door.
    if (request.type === 'object' && isObjectOfDisabledPackage(host.engine?.registry, request.name)) {
        throw objectPackageDisabledError(request.name);
    }
    // [#32183] Naming no package, a name a disabled package also holds is read
    // at the served holder's address, the one the by-name read serves
    // ({@link servedHolderAddressOf}): its code layer, its overlay rows and its
    // lock. The code layer is otherwise the first composite in registration
    // order, which can be the disabled holder's.
    // [#32354] …judged over the stored rows too ({@link servedAddressJudgment}).
    // [contract review S1] ⛔ Never the refusal here: two or more served row
    // holders leave this read as it was, so its in-process resolution readers
    // (the security catalog echo, the packaged-permission-set lock gate) keep
    // the answer they had; the door refuses through
    // {@link packagelessLayeredReadRefusal}, its step 1c.
    const judged = request.packageId
        ? undefined
        : await servedAddressJudgment(host, request.type, request.name, resolveBundleMemberSelector(request.type, request.member), { layers: true });
    // [#44158] The rows' refusal of a name the registry counts one enabled
    // holder of leaves the read at that holder, where it was.
    const servedAddress = judged?.kind === 'served'
        ? judged.packageId
        : judged?.kind === 'refused' ? servedHolderAddressOf(host.engine?.registry, request.type, request.name) : undefined;
    if (servedAddress !== undefined) request = { ...request, packageId: servedAddress };
    // [#32849, ADR-0150 D4, ADR-0146 D8 item 2] …and, judged neither way, a
    // member whose one shipper's declared override is stored is read at that
    // shipper, as the plain read takes it ({@link declaredMemberOverrideAddressOf}):
    // `effective` is then the override `?package=<shipper>` serves, never the
    // shipper's own member beside it. The draft layer stays at the address the
    // strict draft read takes, which this arm does not move (the plain read
    // leaves its strict draft read where it was).
    // [#33210 (c)] …and a member only a dependent's addition holds, over a
    // row-held base, at that base, as the plain read takes it ({@link rowHeldBaseAddressOf}).
    const declaredOverrideAt = request.packageId || judged !== undefined
        ? undefined
        : await declaredMemberOverrideAddressOf(host, request.type, request.name, resolveBundleMemberSelector(request.type, request.member))
            ?? await rowHeldBaseAddressOf(host, request.type, request.name, resolveBundleMemberSelector(request.type, request.member));
    // [#43523] …nor does the environment's customization of the served holder's
    // item (`kind: 'environment'`): the draft layer stays at that holder.
    const draftPackageId = request.packageId ?? (judged?.kind === 'environment' ? judged.holder : undefined);
    const callerPackageId = servedAddress === undefined ? request.packageId : undefined;
    if (declaredOverrideAt !== undefined) request = { ...request, packageId: declaredOverrideAt };
    // [#26699] Ruling 6116165299 (Q2 i), extended to this read by the
    // option-A ruling on #26649: ONE member of a bundled type, the
    // selector's or else the canonical one, read exactly as
    // {@link getMetaItem} reads it. Every layer below is that member's or
    // nothing — the code layer's service copy, artifact and registry entry,
    // and the stored row — so a named member nothing holds answers no
    // layer, which the door answers as an absent item, ⛔ never with the
    // canonical member's layers.
    const member = resolveBundleMemberSelector(request.type, request.member);
    const wantedMember = bundleMemberDiscriminator(request.type, member);
    const isWantedMember = (candidate: unknown): boolean =>
        wantedMember === undefined || itemDiscriminator(request.type, candidate) === wantedMember;
    // [ADR-0150 D3/D5, #32076] Judged as the plain read judges it
    // ({@link getMetaItem}), before any layer is read: a read naming no
    // package that the engine cannot judge is refused 501
    // ({@link refuseUnjudgeableByNameRead}), and a read naming a package is
    // the exact qualifier's, refused 409 naming every holder when the package
    // holds no item of the name ({@link admitExactQualifier}).
    if (!request.packageId) refuseUnjudgeableByNameRead(host, request, { kind: 'none' });
    // [ADR-0150 D3, #32244] …and, as there, an action name two enabled
    // packages hold on any object key is refused naming each with its object
    // ({@link refuseActionHeldByPackages}).
    // [ADR-0150 D3, #32365] …judged over every holder, the package-less item
    // included, as the plain read judges it ({@link judgeBareActionRead}).
    // The code layer below follows the judged answer: the MetadataService's
    // copy when it is package-less or the judged holder's own, else the one
    // enabled holder's artifact (looked up at that holder) or the
    // environment's runtime item — never the registry's first composite (a
    // disabled package's, when it registered first), nor a package's item
    // beside the environment's own.
    const bareActionAnswer = !request.packageId && request.type === 'action'
        ? await judgeBareActionRead(host, request.name)
        : undefined;
    const exactAddress = await admitExactQualifier(host, { type: request.type, name: request.name, packageId: request.packageId, member });
    // [#34248, #34452, ruling 6893582352] …and a bare doc read of a name one
    // or more enabled packages hold, beside the environment's own entry, reads that entry as
    // {@link getMetaItem} serves it ({@link refuseAmbiguousBareDocRead}): as
    // its code layer, never the package copy the service kept.
    // [#34190, ADR-0150 D3/D5] Without such an entry, a name two or more
    // enabled packages hold is refused here as the plain read refuses it
    // (`409 RESOURCE_CONFLICT` naming each holder), before any layer is read.
    // The refusal was dropped and left to the doors, so an in-process caller
    // (`getMetaItemLayered` naming no package) read the layers of the holder
    // the metadata service registered last while `getMetaItem` refused.
    const bareDocEnvironmentEntry: unknown = !request.packageId && request.type === 'doc'
        ? refuseAmbiguousBareDocRead(host, request.name, member)
        : undefined;
    // [ADR-0150 D3, #32914] …and, naming no package, a type addressed by
    // package is judged by the registry's package-scoped resolver, as the
    // plain read judges it ({@link getMetaItem}, its `packagelessScopedRead`):
    // a name two or more served packages hold is refused naming each
    // (`PackageScopedNameRefusedError`, `409 RESOURCE_CONFLICT` with its
    // candidates), before any layer is read and whatever the metadata service
    // holds. The code layer below otherwise fell back to the artifact lookup's
    // first composite, so the read answered the holder that registered first.
    // Asked for the judgment only: a name one holder holds keeps the layers
    // below as they were. [contract review S1] Stored-row holders are not
    // this judgment's: the door refuses them through
    // {@link packagelessLayeredReadRefusal}, its step 1c.
    // [#34348, ruling 6942981052 (b)] …except the environment's own
    // package-unbound row of a name two or more enabled packages ship, which
    // the plain read serves ({@link servesEnvironmentRow}): it
    // is no package's item, so it has no code layer, and the row is its
    // overlay and effective layer, read at no package's address.
    const environmentRow = !request.packageId
        && await servesEnvironmentRow(host, request.type, request.name, member);
    if (!request.packageId && !environmentRow && host.engine?.registry?.readsByPackage?.(request.type) === true) {
        host.engine.registry.resolveItem(request.type, request.name, null, member);
    }

    // [ADR-0131 D6] Environment → code: the overlay layer is the
    // environment's stored row; no organization's row is read.

    // ── code layer: MetadataService.get + registry, BYPASSING overlay ──
    let code: unknown | null = null;
    let codeDegraded: { degraded: boolean; errors: string[] } | undefined;
    try {
        // ADR-0048 — package-scope the code layer so a same-name
        // collision resolves to the requested package's artifact.
        const fromService = environmentRow
            ? { data: undefined, degraded: false, errors: [] as string[] }
            : await host.readItemFromMetadataService(
                request.type,
                request.name,
                request.packageId,
            );
        // [#32365] …unless a bare action read's judged answer says it is
        // another holder's ({@link serviceAnswerFitsBareAction}), [#32560]
        // or a disabled package's customization ({@link servedFromDisabledHolder}),
        // as in {@link getMetaItem}.
        // [ADR-0150 D3, red line 2] …or, at an address naming a package the
        // exact qualifier does not judge, another package's item, as in
        // {@link getMetaItem} ({@link serviceCopyOfAnotherPackage}): the
        // lookups below read the package's own.
        if (fromService.data !== undefined && fromService.data !== null
            && !(bareActionAnswer && (!serviceAnswerFitsBareAction(bareActionAnswer, fromService.data)
                || await servedFromDisabledHolder(host, request.name, fromService.data)))
            && !(exactAddress === undefined && serviceCopyOfAnotherPackage(host, request, fromService.data))
            && !bareDocServiceCopyDisplacesEntry(bareDocEnvironmentEntry, fromService.data)) {
            // [#26699] …when it is the member this read addresses, as in
            // {@link getMetaItem}: the service keys a type's items by name
            // alone, so for a bundle it holds whichever member it
            // registered last. Another member's copy is no layer of this
            // one; the artifact and registry lookups below ask for it.
            // [#7556] The CODE layer of an object is D9.6's "owner's
            // declaration with its extenders folded on", so the
            // MetadataService copy is its base, not the layer itself.
            // `effective` is `overlay ?? code`, so an object with no
            // overlay row — the ordinary shape — is corrected by this
            // single fold on both layers the diagnostic reports.
            // [#32183, contract review M4] …and, read at the served holder's
            // address, when it is that holder's: the service keys most types
            // by name alone, so its copy can be the body a disabled holder
            // registered last ({@link isAnotherHoldersCopy}). The artifact
            // lookup below reads the served holder's.
            if (isWantedMember(fromService.data)
                && !(servedAddress !== undefined
                    && isAnotherHoldersCopy(host.engine?.registry, request.type, request.name, servedAddress, fromService.data))) {
                code = host.foldObjectExtendersFromRegistry(
                    request.type, request.name, fromService.data,
                );
            }
        } else if (fromService.degraded) {
            // [#5840] Kept, not swallowed — acted on after the registry
            // fallback below, which may still produce a real code layer.
            codeDegraded = fromService;
        }
    } catch (error) {
        // [ADR-0150 D3, #32244] The store's package-scoped refusal is an
        // answer, never "no code layer" ({@link rethrowPackageScopedRefusal});
        // anything else is ignored, as before.
        const dropped = rethrowPackageScopedRefusal(host, request.type, error);
        // [ADR-0150 D3, #32560] …and a dropped one naming the service's
        // package-less item is judged as the plain read judges it
        // ({@link judgeDroppedServiceRefusal}).
        if (dropped !== undefined && !request.packageId && request.type === 'action') {
            const answer = await judgeDroppedServiceRefusal(host, request.name, dropped);
            if (answer !== undefined) code = answer.item;
        }
    }
    if (code === null && !environmentRow) {
        // Prefer the artifact-only lookup so an overlay row hydrated
        // into the registry's plain key can't masquerade as the "code
        // default" layer; fall back to getItem for runtime-only items.
        //
        // [#21059] …and "runtime-only" is held to what it says. The plain
        // key is one slot for two populations: an item registered at
        // runtime with no package, and a stored row the hydrator put there
        // ({@link hydrateOverlayIntoRegistry}, the boot `object` limb of
        // {@link loadMetaFromDb}). For a name no package ships the
        // artifact lookup misses, so `getItem` answered the hydrated row
        // and the code layer became the stored body — but only once a
        // hydration had run, so the same read answered `code: null` before
        // it. The spec's layer 1 is "`null` when no artifact ships this
        // item (it exists only as an overlay)", and #5707 / #5840 allow a
        // layer only from a read that happened: a stored row is the overlay
        // read below, never an artifact read.
        //
        // The discriminator is the tenant marker the hydrator ALREADY
        // writes on every row it registers — ADR-0010 `_provenance: 'org'`,
        // read through {@link isTenantAuthored}. ⛔ No new marker. A body
        // that carries package-provenance stamps under a name no package
        // ships is the same row: the hydrator restates its authorship over
        // whatever its bytes claim, and a stamp is not an artifact read, so
        // the envelope's provenance fields below read this item's code
        // layer as `null` too (triage's ruling, overturnable by the
        // maintainer); its lock reads no code layer at all ([#21738], the
        // item-lock resolution below). A
        // runtime-registered item with no package carries no tenant marker
        // and keeps its code layer.
        //
        //
        // [#26699] Each lookup is asked for the addressed member, exactly
        // as {@link getMetaItem}'s are: the artifact at the member (the
        // canonical one when none was named), and the registry for the
        // member named. A registry that does not narrow by member can answer
        // another one for a NAMED member, and that answer is not this
        // member's layer. [#34682] Nor, naming none, is the member the
        // registry's bare-name read answers for a bundle with no canonical
        // member: this read addresses the canonical member, as
        // `?member=<canonical>` does, and that bundle has no layer of it.
        const runtimeOnly = (item: unknown): unknown =>
            item !== undefined && isTenantAuthored(item) ? undefined : item;
        const namedMemberOnly = (item: unknown): unknown =>
            wantedMember !== undefined && item !== undefined && !isWantedMember(item) ? undefined : item;
        // [#32365] The bare action read's judged answer: the one enabled
        // holder's artifact (looked up at that holder), or the environment's
        // own item (a runtime registration; a stored row is the overlay layer).
        const judgedPackageId = typeof (bareActionAnswer?.item as { _packageId?: unknown } | undefined)?._packageId === 'string'
            ? (bareActionAnswer!.item as { _packageId: string })._packageId
            : undefined;
        // [#34248] …and so is a bare doc read's environment entry: no
        // package's artifact is its code layer; the entry is, as the plain
        // read's code step serves it.
        const artifact = (bareActionAnswer !== undefined && judgedPackageId === undefined) || bareDocEnvironmentEntry !== undefined
            ? undefined
            : host.lookupArtifactItem(request.type, request.name, request.packageId || judgedPackageId, wantedMember);
        let regItem = (artifact !== undefined && isWantedMember(artifact) ? artifact : undefined)
            ?? namedMemberOnly(runtimeOnly(bareActionAnswer !== undefined
                ? bareActionAnswer.item
                : bareDocEnvironmentEntry !== undefined
                    ? bareDocEnvironmentEntry
                    : host.engine.registry.getItem(request.type, request.name, request.packageId, member)));
        if (regItem === undefined && bareDocEnvironmentEntry === undefined) {
            const alt = otherCollectionSpelling(request.type);
            if (alt) regItem = namedMemberOnly(runtimeOnly(host.engine.registry.getItem(alt, request.name, request.packageId, member)));
        }
        // [ADR-0150 D3/D5, red line 2] …and at such an address, the package's
        // own item, as {@link getMetaItem}'s code step answers there
        // ({@link registryAnswerAtAddress}): a package that holds no item of
        // the name read another package's artifact or first composite, and is
        // now refused naming the holders (ruling 6917064203 on #34398).
        if (exactAddress === undefined) regItem = namedMemberOnly(runtimeOnly(registryAnswerAtAddress(host, request, regItem, member, isWantedMember, { refuse: true })));
        if (regItem !== undefined) code = regItem;
        // [#34682] Naming no member, the code layer is the canonical member's
        // artifact (asked above) or none: no lookup by name alone follows.
    }

    // [#5840] The code half of the rule #5707 wrote for the overlay half,
    // eleven lines below. `code: null` is not a shrug — this method states
    // it positively ("no packaged/code-layer definition exists"), and the
    // response then DERIVES from it: `effective` and the envelope's
    // provenance fields. (It used to derive the lock too, from
    // `code ?? overlay`, so an item whose code layer declared `_lock:
    // 'full'` was rendered `editable: true, deletable: true` when the read
    // that would have found that lock failed. [#21738] The lock is now the
    // item-lock resolution's, over the registry's artifact lookup, which
    // this read cannot lose.) An availability failure stated as an
    // authorship fact is precisely what ADR-0110 D3 forbids, and the
    // overlay half of this very method already refuses to do it — the two
    // halves were asymmetric only because the loader failure was invisible
    // on this side.
    //
    // Same narrow shape as the overlay half: the benign "nothing there"
    // still returns `code: null` normally (a clean miss is not degraded),
    // and a registry hit above is a real code layer, so this fires only
    // when the null would otherwise be an unfounded authorship claim.
    // [ADR-0150 D4/D5, #32407] The code layer at an exact address is what
    // the plain read's own code step answers there, judged as it judges it
    // ({@link exactQualifierItem}): another package's item is replaced by the
    // admitted holder's, and a package-less item of a name two or more
    // packages hold is refused naming every holder. Admission alone left both
    // to whichever layer answered first.
    // [#32568, contract review S1 on #32741] …and a registry or service copy
    // of a package-less row the address declines is replaced by the holder's
    // own item first, as the plain read's code step does
    // ({@link declinedCopyReplaced}): a `metadata` service keying the type by
    // name alone answered the declined row as the holder's code layer.
    if (exactAddress && code !== null) {
        code = exactQualifierItem(host, request, exactAddress,
            declinedCopyReplaced(host, request, exactAddress, code, wantedMember), member) ?? null;
    }

    if (code === null && codeDegraded?.degraded) {
        host.throwMetadataServiceUnavailable(codeDegraded.errors);
    }

    // [ADR-0150 D3] The stored rows every layer below is picked from, where the
    // read names no package: less the ones hidden with a disabled package, as
    // the door's refusal counts them ({@link packagelessLayeredReadRefusal}) and
    // the by-name read picks. The door counting them so while this read picked
    // from every row answered the disabled package's row, the first one stored,
    // where two enabled packages ship the name. ⛔ Not the lock's rows.
    const counted = request.packageId || environmentRow ? host : await withoutHiddenRows(host, request.type, request.name, member);

    // ── [#36601] The published layer's version, only when the caller asked ──
    //
    // The keyed token of the stored ACTIVE row at this read's address
    // (`?package=`, the bundle member): the row a per-item publish at the same
    // address replaces, and the token that publish takes as `If-Match`
    // (`PublishMetaItemRequestSchema.parentVersion`). The one producer the
    // plain read's `version` and a save receipt's `version` use
    // ({@link readVersionToken}), so the three agree byte for byte. `null`
    // when no active row is stored there (code or a package artifact alone).
    // Asked for by the doors; in-process readers of this method pay no read.
    //
    // [#36601, contract review S1] Read BEFORE the overlay body, never after:
    // the two are separate reads, and a publish landing between them must
    // not pair the OLD body with the NEW token (a Save built on that buffer
    // would pass its pin and overwrite the publish without a word). Read
    // first, a publish in between pairs an old token with the new body,
    // and the Save's publish is refused `409`, the safe direction.
    let overlayVersion: string | null | undefined;
    if (opts.withVersion === true) {
        try {
            overlayVersion = await host.readVersionToken({
                type: request.type,
                name: request.name,
                ...(request.packageId ? { packageId: request.packageId } : {}),
                ...memberOption(member),
            }, 'active', request.packageId
                ? undefined
                // [#43523] …at the row a save naming no package writes, as the
                // plain read's ({@link packagelessSaveBinding}).
                : packagelessSaveBinding(host, request.type, request.name, member, await counted.packagelessAddress(pluralToSingular(request.type), request.name, member)));
        } catch (error) {
            // [#5707] The overlay read's rule: an unprovisioned store holds
            // no active row (`null` is then the truth); any other failure is
            // a read that did not happen, never "no row".
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            overlayVersion = null;
        }
    }

    // ── overlay layer: the environment's sys_metadata row (ADR-0131 D6) ──
    let overlay: unknown | null = null;
    let overlayScope: 'env' | null = null;
    // [#28412] The stored row `overlay` was read from, when the served-row
    // resolution read one: what {@link declinesStoredRow} judges a shipped
    // flow name's declared override on.
    let overlayRow: ServedOverrideRow | undefined;
    // [#41347] …and kept when the exact-address step below stops serving it:
    // the row a delete at this read's address removes, when it stands there
    // ({@link servedLockState}).
    let storedRow: ServedOverrideRow | undefined;
    // [#32407] The package the served-row resolution read `overlay` as: the
    // declared override's base, else the row's own column.
    let overlayBinding: unknown;
    // [#21761] The `overlay` layer of the one item-lock resolution below,
    // selected from this read's address as in {@link getMetaItem}: the
    // strictest lock among the item's stored rows in scope, never only the
    // row this layer reports.
    let overlayLockLayer: unknown;
    // [#23291] Naming no package, the overlay comes from the address
    // {@link getMetaItem} serves its content from
    // ({@link packagelessReadAddress}), so `effective` is what that read
    // returns and `/published` serves the same document. Content only: the
    // lock stays at the request's address, as the `_lock` gate judges it.
    // Asked outside the `try` below: its own failed read already answers
    // the #5532 envelope, with the driver's error as `cause`.
    const contentPackageId = request.packageId || (environmentRow ? null : counted === host
        ? await host.packagelessReadAddress(request.type, request.name, member)
        : await packagelessReadAddress.call(counted, request.type, request.name, member));
    try {
        // Read here, after the version above and never before it, for its reason.
        const countedRows = counted === host ? undefined : await counted.readItemActiveRows(request.type, request.name);
        // ADR-0048 prefer-local. [#21716] The ONE served-row resolution
        // {@link getMetaItem} calls too — see {@link findServedOverlayRow}.
        // [#26699] At the addressed member, as that read asks it.
        // [#28409, ADR-0146 D8 item 2] …with the package's declared
        // override first, as {@link getMetaItem} serves it: `overlay` is
        // then the `.custom` item, `code` the base's document and
        // `effective` the override (the base's document stays reachable
        // here, ADR-0146 "Decided here" item 5).
        let served: { row: any; overrideOf?: string } | undefined = await host.findServedOverlayRow({
            type: request.type,
            name: request.name,
            state: 'active',
            ...(contentPackageId !== undefined ? { packageId: contentPackageId } : {}),
            ...memberOption(member),
            servedOverride: true,
        }, countedRows);
        // [#28830, #28390 ruling A] The pair's own added member is the
        // overlay on the base's address, as the by-name read serves it
        // ({@link findPairAddedMemberRow}); another package's never is.
        if (!served && wantedMember !== undefined && typeof contentPackageId === 'string') {
            const row = await host.findPairAddedMemberRow(request.type, request.name, contentPackageId, member, wantedMember, countedRows);
            if (row) served = { row };
        }
        overlayLockLayer = await host.overlayLockLayerAt({
            type: request.type,
            name: request.name,
            packageId: request.packageId,
            object: undefined,
        }, { otherSpelling: true });
        // ADR-0160 D7: a row the stored seam yields no item of (an action row
        // of the retired type) is no overlay: the read answers as with no row.
        const servedItem = served
            ? storedLayerItem(host, request, served.row)
            : undefined;
        if (served && servedItem !== undefined) {
            const rec = served.row;
            overlayRow = rec as ServedOverrideRow;
            storedRow = overlayRow;
            overlayBinding = served.overrideOf ?? (rec as { package_id?: unknown }).package_id;
            overlay = servedItem;
            overlayScope = 'env';
        }
    } catch (error) {
        // [#5707] The same rule as the four overlay reads in
        // `getMetaItems` / `getMetaItem` (#5532), on the one overlay read
        // PR #5705 deliberately did not reach.
        //
        // Swallowing here does not answer 404 — it answers something this
        // method states positively in THREE fields at once: `overlay: null`
        // ("nothing was ever customised"), `overlayScope: null` ("no row
        // is stored"), and `effective = code` ("what runs today is the
        // packaged artifact, verbatim"). The whole point of the layered
        // read is to show an author what they changed; during an outage it
        // told them they had changed nothing, which is the #5532 error —
        // an availability failure reported as an authorship fact — landing
        // in the diff view instead of on a 404.
        //
        // The benign case is unchanged and is why this is not a bare
        // rethrow: an unprovisioned `sys_metadata` genuinely holds no
        // overlay row, so `overlay: null` / `effective = code` IS the truth
        // and first boot still renders the code layer.
        // See {@link rethrowUnlessMetadataStoreUnprovisioned}.
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    // [#34348 contract review S1] Judged to serve the environment's own
    // package-unbound row, the layered read must have read it at no
    // package's address. Where it did not, it answers the resolver's refusal
    // naming the shippers, as before the judgment, never three empty layers.
    if (environmentRow && overlay == null) {
        host.engine.registry.resolveItem(request.type, request.name, null, member);
        throw new Error(`the environment's row of ${request.type} '${request.name}' was judged served and was not read`);
    }

    // ── [ADR-0150 D4, #32407] The stored row at an exact address ──
    //
    // Judged as the plain read judges the row it serves: under the binding
    // that read states for it ({@link withRowBinding}, the declared override's
    // base for an override), through {@link exactQualifierItem}. A
    // package-less row of a name two or more packages hold is no holder's own
    // (epic ruling 6761802819 on #31699): refused naming every holder, never
    // reported as this holder's overlay. A pair's row the address does not own
    // is not its served layer here; the orphan step below may still report
    // it as a shadowed layer beside the effective one (#28409), which a
    // package-less row never is (it is bound to no package). Where the row
    // stays, `overlay` reports it raw, without the stamp.
    // [#32568, epic ruling 6817768147] A sealed type's package-less row is
    // declined at the address ({@link declinesPackageLessRowAt}): it is no
    // holder's customization, so it is not this holder's overlay either, with
    // one holder or two. Only an overlay type's is judged by D4.
    if (exactAddress && overlay !== null) {
        const stamped = withRowBinding(overlay, overlayBinding);
        const declined = isPackageLessRow({ package_id: overlayBinding })
            && declinesPackageLessRowAt(host, request.type, request.name, overlayRow);
        if (declined || exactQualifierItem(host, request, exactAddress, stamped, member) !== stamped) {
            overlay = null;
            overlayScope = null;
            overlayRow = undefined;
        }
    }
    // [#43523, #21059] …and the package's own stored item is the overlay layer
    // alone. Hydrated into the registry (the tenant marker, as `runtimeOnly`
    // above reads it), it answered the code step at this address in place of
    // the shipper's artifact ({@link exactQualifierItem}), so `code` held it or
    // nothing by the order of registration, under a contract that says `null`
    // when no artifact ships the item. Only while that row is the effective
    // layer: `effective` is the same document with or without this. A `flow`
    // and an `action` keep their code layer, which their own arms above judge.
    if (exactAddress && overlayRow !== undefined && request.type !== 'flow' && request.type !== 'action'
        && isTenantAuthored(code) && !host.declinesStoredRow(request.type, request.name, overlayRow)) {
        code = null;
    }

    // ── [#21442] A row-less name a stored view container expands ──
    //
    // No row of this name was read above. When a stored view container in
    // this caller's scope expands the name ({@link resolveRowlessExpandedView},
    // the list read's own selection and expansion), `effective` is the
    // expanded item — what {@link getMetaItem} answers for the name — and
    // the layers say where it came from in the fields that already say it:
    // `overlay` is the container's own stored row, the one stored layer
    // behind this name (its `name` is the container's, its `_packageId` the
    // package its row is bound to), and `overlayScope` `'env'`. `code` keeps its own read: the item a package ships
    // under this name (a tenant overlay of that package's container), else
    // `null`.
    let expandedFrom: RowlessExpandedView | undefined;
    if (overlay === null) {
        expandedFrom = await host.resolveRowlessExpandedView(request);
        if (expandedFrom !== undefined) {
            overlay = expandedFrom.container.data;
            overlayScope = 'env';
        }
    }

    // ── [#28409, ADR-0146 D8; N-09 rider gap 3] An ORPHANED row of the name ──
    //
    // Nothing stored is served at the address of a name its package X
    // ships (`code` is X's document), and yet a row of the name is stored in X's pair
    // (`<X>.custom`) without the override declaration, or in a package
    // that depends on X (X is in its manifest's dependency closure,
    // {@link resolveWritePackageScope}). The shape a base upgrade leaves:
    // the dependent or the pair saved the name before a later version of
    // X shipped it. Since the effective read serves X's document under
    // X's name (D8 item 1), that row is no longer served there, and the
    // env-wide list lists the name once, as X's. It is still the
    // package's own item, under its own address. The layered read of X's
    // name REPORTS it, so it is never silently dropped: `overlay` holds
    // the row as stored, a shadowed layer beside the effective one, as for
    // a shipped flow name's stored row (#21002), and `effective` stays the
    // code layer the by-name read serves. The flags below are the address's
    // as before: the orphan is not this address's row.
    //
    // A row of a package outside X's closure is not an orphan of X's name:
    // it is that package's own item (ADR-0048 §3.3), and not reported here.
    // With several such rows, the pair's is reported, else the first
    // package's in id order. [ADR-0150 D3] A row hidden with a disabled package
    // is none of them ({@link countedRowsOf}), whether or not the read names X:
    // FROM (`main` c1ee52aa) a disabled dependent's row was the `overlay` here,
    // and `/published`'s document.
    let orphaned = false;
    // [#34441 cell 1] …and only over a code layer of the member this read
    // addresses: a dependent's row of a member the base does not ship is no
    // row the base's document shadows but the dependent's addition (#28802
    // R2), and reported as an orphan it became `/published`'s document.
    // FROM (`main` 31096af83d): A ships `fr-FR` only, D stores `en-US`:
    // `/published` served D's row (200), where with no D row it answers 404.
    // [#34682] Naming no member, the code layer is the canonical member's
    // alone (above), so this guard now also holds by that construction.
    if (overlay === null && code !== null && isWantedMember(code) && typeof contentPackageId === 'string' && contentPackageId !== '') {
        const base = contentPackageId;
        let rows: readonly StoredOverlayRow[] = [];
        try {
            rows = countedRowsOf(host.engine, request.type, request.name, member, await host.readItemActiveRows(request.type, request.name));
        } catch (error) {
            // [#5707] The same rule as the overlay read above: a read that
            // did not happen is not an item with no orphan.
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
        const memberWhere = overlayMemberWhere(request.type, member);
        const boundTo = (row: StoredOverlayRow): string | undefined => boundPackageOf(row.package_id);
        const installed = installedManifestsOfEngine(host.engine);
        const orphan = rows
            .filter((row) => rowMatchesOverlayWhere(row, memberWhere))
            .filter((row) => {
                const owner = boundTo(row);
                if (owner === undefined || owner === base) return false;
                if (isServedOverrideRowOf(row, base, installed)) return false;
                if (isPairOf(owner, base, installed)) return true;
                return host.resolveWritePackageScope(owner)?.dependencies.includes(base) === true;
            })
            .sort((a, b) => {
                const pairs = pairsOf(base, installed);
                const rank = (row: StoredOverlayRow) => {
                    const at = pairs.indexOf(boundTo(row) ?? '');
                    return at === -1 ? pairs.length : at;
                };
                return rank(a) - rank(b) || String(boundTo(a)).localeCompare(String(boundTo(b)));
            })[0];
        const orphanItem = orphan !== undefined
            ? storedLayerItem(host, request, orphan)
            : undefined;
        if (orphanItem !== undefined) {
            overlay = orphanItem;
            overlayScope = 'env';
            orphaned = true;
        }
    }

    // ── [#29814] The pending DRAFT layer, only when the caller asked ──
    //
    // The row the strict `state: 'draft'` read of {@link getMetaItem} serves,
    // at the same address: the requested package's draft when one is named,
    // else the draft {@link strictDraftReadAddress} names (the address the
    // draft save, the per-item publish and the discard naming none act on),
    // judged as that read judges it when two or more packages hold drafts and
    // none is package-unbound ({@link judgeAmbiguousDraftHolders}). Read as the `overlay` layer is read:
    // the stored body through the conversion chain and nothing else. ⛔ Not
    // governed (no injected columns), not translated, no `_packageId` stamp:
    // an edit buffer built from it and saved back writes what the author
    // wrote. The strict read decorates and governs; this layer is the draft
    // as stored, which is the whole reason it exists.
    //
    // Asked for by the DOOR, never by default: a door asks only for a caller
    // its draft-read admission admits (`mayReadPendingDrafts`), so no
    // in-process resolution reader of this method (the security catalog echo,
    // the packaged-permission-set lock gate, `/published`) reads drafts.
    let draft: unknown | null | undefined;
    if (opts.withDraft === true) {
        draft = null;
        const draftAddress = draftPackageId
            ? undefined
            : await host.strictDraftReadAddress(request.type, request.name, member);
        try {
            let draftRow = (await host.findServedOverlayRow({
                type: request.type,
                name: request.name,
                state: 'draft',
                ...(draftPackageId
                    ? { packageId: draftPackageId }
                    : draftAddress ? { packageId: draftAddress.packageId } : {}),
                ...memberOption(member),
            }))?.row;
            // [#42667] Two or more packages and no package-unbound draft:
            // the strict draft read's judgment ({@link
            // judgeAmbiguousDraftHolders}): two or more enabled draft
            // holders refused naming them, one served at its address, none
            // (only disabled packages hold drafts) no pending draft. Before,
            // the layer took the first draft row of any package.
            if (!draftRow && draftAddress?.bestEffort) {
                const judged = await judgeAmbiguousDraftHolders(host, request.type, request.name, member);
                if (judged.kind === 'refused') throw judged.error;
                if (judged.kind === 'served') {
                    draftRow = (await host.findServedOverlayRow({
                        type: request.type,
                        name: request.name,
                        state: 'draft',
                        packageId: judged.packageId,
                        ...memberOption(member),
                    }))?.row;
                }
            }
            // ADR-0160 D7: a draft row the stored seam yields no item of (an
            // action row of the retired type) is no pending draft.
            const draftItem = draftRow
                ? storedLayerItem(host, request, draftRow)
                : undefined;
            if (draftRow && draftItem !== undefined) {
                draft = draftItem;
                // [#32568, ADR-0150 D4, epic ruling 6817768147] At an exact
                // address the layer is the draft the strict draft read serves
                // there, judged as that read judges it: a sealed type's
                // package-less draft is declined, an overlay type's
                // package-less draft of a name two or more packages hold is
                // refused naming every holder, and another holder's draft is
                // no draft here. The layer itself stays the draft as stored.
                // [#32849] A draft read at the address the strict draft read
                // takes is no exact address's.
                const stamped = withRowBinding(draft, (draftRow as { package_id?: unknown }).package_id);
                if (exactAddress && draftPackageId) {
                    if ((isPackageLessRow(draftRow) && declinesPackageLessRowAt(host, request.type, request.name, draftRow as ServedOverrideRow))
                        || exactQualifierItem(host, request, exactAddress, stamped, member) !== stamped) {
                        draft = null;
                    }
                }
                // [#42708] A draft a disable withholds is no pending draft, as
                // the strict draft read answers it ({@link withheldByDisable}),
                // judged for the package the caller named, if any.
                if (draft !== null && await withheldByDisable(host, {
                    type: request.type, name: request.name, state: 'draft',
                    ...(callerPackageId ? { packageId: callerPackageId } : {}),
                }, stamped, 'served') !== undefined) {
                    draft = null;
                }
            }
        } catch (error) {
            // [#5707] A read that did not happen is not "no draft pending".
            // [#32568] The exact address's refusal is an answer, never a store outage.
            if (packageScopedRefusalOf(error) !== undefined) throw error;
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
    }

    // [#4513] `effective` is documented above as "what `getMetaItem` would
    // return", and the response's `_diagnostics` is computed from it — so it
    // carries the same audit-family governance that read now applies, or the
    // sentence stops being true the moment the overlay declares a writable
    // `created_at`. `code` and `overlay` are deliberately left RAW: they are
    // the diagnostic's whole point (what the package shipped vs what was
    // customised), and a Studio diff showing `code`'s declaration next to
    // `effective`'s governed value is the platform override made visible,
    // not a defect.
    // [#8027] …and `effective` is "what `getMetaItem` would return", so when
    // the overlay wins it is that read's BASE LAYER, resolved the same way:
    // D9.2's base-plus-extenders. Without this the single `?layers=true`
    // response contradicted itself — `code` carried the extension fields
    // (#7556 folds it) and `effective` did not, with the `overlay` layer
    // showing a customisation that explained none of the difference.
    //
    // ⛔ The fold lands on the EFFECTIVE base only. `overlay` stays the row
    // the tenant actually stored: a code-declared extension is not a tenant
    // customisation, and #7556 drew that boundary deliberately (the same
    // reason `governServedItem` is called here and never on `overlay`).
    //
    // ── [#21002, #20761 ruling rule 1, ADR-0126 §2 / §3] A shipped FLOW name ──
    //
    // `flow` is Regime C: the packaged base is locked, "⛔ Never silent
    // override, never an overlay read path". For a flow name the loader's
    // set holds, the flattened view (#20913) and {@link getMetaItem}
    // (#20946) serve the loader's body, and a stored row of that name is
    // neither merged into the package's slot nor lets it stand in for it.
    // `effective` is "what `getMetaItem` would return", so for such a name
    // it is the CODE layer, decided by the SAME stored-row predicate,
    // {@link isShippedFlowName}, judged by NAME — ⛔ no fourth precedence
    // path of this method's own. Overlay-wins here served the stored body
    // as the effective layer while the lock and provenance flags (resolved
    // from `code` first, below) named the package.
    //
    // The stored row is still REPORTED: `overlay` / `overlayScope` keep the
    // row as stored, a shadowed layer of its own scope beside the effective
    // one, never the effective layer itself. The code layer needs no
    // registry-half call ({@link isStoredFlowEntryOfShippedName}): it reads
    // the loader's set (`lookupArtifactItem`, blind to tenant-authored rows)
    // before the registry's bare slot, and a shipped name is by definition
    // one that set holds. Every other type, and a flow name no managed
    // package ships, keeps overlay-wins. What becomes of the stored rows
    // themselves (keep, refuse, migrate) is not decided here.
    //
    // [#21922] The same holds for a code-defined DATASOURCE name, through
    // the one predicate both name classes share ({@link declinesStoredRow}):
    // `getMetaItem` serves the MetadataService's code definition, so that is
    // `effective` here (the code layer above reads the MetadataService
    // first), and the stored row stays reported in `overlay` — the residue
    // the `/meta` DELETE removes as repair.
    //
    // [#21442] A name a stored container expands (above) takes the expanded
    // item as its effective layer: the container row in `overlay` is the
    // layer it derives from, not the value the by-name read serves.
    // [#28409] …and an orphaned row (above) is a shadowed layer of the
    // same kind: `effective` is the code layer the by-name read serves.
    // [#34248, ruling 6893582352] …but not the package-less row behind a bare
    // doc read's environment entry, beside one or more enabled holders: the entry the
    // hydrator lays for it is tenant-authored, so it is no code layer (#21059,
    // above), and the row it came from is the environment's own item, which
    // answers first. Declined, `effective` was the empty code layer while the
    // plain read served the row. Only that entry: a stamp-less runtime
    // registration is a code layer (`code` holds it), and beside a different
    // package-less stored row it stays the effective layer, as the plain read
    // serves it.
    const environmentRowAnswers = bareDocEnvironmentEntry !== undefined
        && code === null
        && isTenantAuthored(bareDocEnvironmentEntry)
        && isPackageLessRow({ package_id: overlayBinding });
    const effectiveBase: unknown | null = expandedFrom !== undefined
        ? expandedFrom.item
        : overlay !== null && !orphaned && (environmentRowAnswers || !host.declinesStoredRow(request.type, request.name, overlayRow))
            ? host.foldObjectExtendersFromRegistry(request.type, request.name, overlay)
            : code;
    // [#21738] The lock is the one item-lock resolution's — the
    // `getMetaItem` call over [#21803] every installed package that ships
    // the name ({@link artifactLockLayerAt}) and [#21761] the rows in
    // scope for its address — never `code ?? overlay`, which took the code
    // layer's (absent) lock over a stored row's `_lock`. A row-less name a
    // stored container expands contributes no `overlay` layer: the
    // container's row is not this name's row, and the `_lock` gate does not
    // read it. The provenance fields still come from the layer the
    // response reports first.
    const itemLock = resolveItemLock({
        artifact: host.artifactLockLayerAt({
            type: request.type,
            name: request.name,
            packageId: request.packageId,
            // [#44622] …the action served, of two one package ships under the name.
            object: lockedObjectOf(request.type, effectiveBase),
        }),
        overlay: overlayLockLayer,
    });
    // [#21761, #21803] `effective` is what {@link getMetaItem} would
    // return, and that read's body carries the resolution's lock family
    // (the binding row's or the binding package's, which need not be the
    // layer `effective` was taken from). So this one does too. `code` and
    // `overlay` stay the layers as shipped and as stored.
    const effective: unknown | null = withItemLockFamily(
        host.governServedObject(request.type, effectiveBase),
        itemLock,
    );

    // [ADR-0168 D4.7] An unreadable pair row's stand-in states its own verdict
    // (no schema judges it), which is the response's, as the item read's.
    const schemaDiagnostics = isUnreadablePairRowItem(effectiveBase)
        ? (effectiveBase as { _diagnostics?: MetadataDiagnostics })._diagnostics
        : effective !== null && effective !== undefined
            ? withWebhookCompletenessFindings(request.type, effective, computeMetadataDiagnostics(request.type, effective))
            : undefined;
    // [#29435] …plus the form-layout warnings `getMetaItem` serves for the
    // same effective body ({@link withFormLayoutWarnings}: `form-field-unknown`
    // and `form-section-group-unknown`, judged against the object the registry
    // serves for each name the view spells). Warnings only, so `valid` stays
    // the schema's answer. This door has no execution face: it is the
    // `?layers=true` authoring read, the one Studio's item editor takes when
    // no draft is pending, so the pass runs unconditionally here. [#31866]
    // The list-view field warnings ({@link withListViewFieldWarnings}) ride
    // the same pass, as `getMetaItem` serves them, [#34901] over the same
    // disabled-package fold ({@link viewLintObjectLookup}).
    const _diagnostics = effective !== null && typeof effective === 'object' && !Array.isArray(effective)
        ? (await withViewLintWarnings(
            request.type,
            { ...(effective as Record<string, unknown>), _diagnostics: schemaDiagnostics },
            viewLintObjectLookup(host.engine?.registry),
        ))._diagnostics as MetadataDiagnostics | undefined
        : schemaDiagnostics;

    // ADR-0010 — surface lock/provenance flags so the Studio editor
    // can render the correct affordances without a second round trip.
    const artifactBacked = host.isArtifactBacked(request.type, request.name);
    // [#21670] …joined with the locked-packaged-base verdict the write
    // doors answer — the same derivation `getMetaItem` publishes.
    // [#34402] …at the address this read names ({@link servedLockState}).
    const lockState = host.servedLockState(
        request.type, request.name, code ?? overlay ?? {}, artifactBacked, itemLock,
        overlay !== null && overlay !== undefined && !orphaned, request.packageId, storedRow,
    );

    // [#8154] The per-type credential redaction, on the ONE read exit
    // `decorateMetadataItem` does not reach — this method never calls it
    // (it computes `_diagnostics` directly, above) and serves its three
    // layers raw. Measured on `origin/main` before this change: a legacy
    // `datasource` row came back with `config.password` in cleartext in
    // BOTH `overlay` and `effective`, so a hook that covered only the
    // decorated exits would have left this door open while the report said
    // "the read path is closed" — the exact shape this card exists to end.
    //
    // ⚠️ ALL THREE LAYERS, `code` and `overlay` included, and that is a
    // reading of ANOTHER lane's ruling rather than an inference from this
    // one. #7556 keeps `code` / `overlay` deliberately RAW — ungoverned,
    // uninjected, unfolded — so that a Studio diff shows what the tenant
    // actually customised and nothing else. That reason does not extend to
    // credentials, and redacting the key on BOTH sides leaves the diff
    // itself unchanged: the key is absent from both layers, so "what was
    // customised" reads exactly as before. Stated here, and in the PR body,
    // so `domain:engine-core` / `domain:spec` reviewers can contest it
    // rather than discover it. ⛔ It is NOT a licence to fold, govern or
    // inject on these layers — redaction subtracts, and only a credential.
    //
    // Placed AFTER `_diagnostics` and AFTER `servedLockState`, both of
    // which must read the raw bodies: the diagnostics ordering is the
    // migration-inventory badge (see `decorateMetadataItem`), and a lock
    // resolved from a redacted body would be a lock resolved from a
    // document this method is not serving.
    const servedCode = redactMetadataItem(request.type, code);
    const servedOverlay = redactMetadataItem(request.type, overlay);
    const servedEffective = redactMetadataItem(request.type, effective);
    // [#29814] …and the draft layer, by the same reasoning: redaction
    // subtracts a credential and nothing else.
    const servedDraft = draft === undefined ? undefined : redactMetadataItem(request.type, draft);
    // A host's read advisor ({@link withLayeredReadAdvisories}), asked per call
    // on the body served as `effective`, at the package the envelope names:
    // warnings only, as `getMetaItem` serves them for the same item, in the
    // request's `userTextLocales` when the reader states them (#42072).
    const advisedDiagnostics = await withLayeredReadAdvisories(
        host.getServicesRegistry?.(),
        request,
        servedEffective,
        lockState.packageId ?? request.packageId ?? null,
        _diagnostics,
    );

    return {
        type: request.type,
        name: request.name,
        code: servedCode,
        overlay: servedOverlay,
        ...(overlayVersion !== undefined ? { overlayVersion } : {}),
        overlayScope,
        effective: servedEffective,
        ...(servedDraft !== undefined ? { draft: servedDraft } : {}),
        ...(advisedDiagnostics ? { _diagnostics: advisedDiagnostics } : {}),
        lock: lockState.lock,
        ...(lockState.lockReason !== undefined ? { lockReason: lockState.lockReason } : {}),
        ...(lockState.lockSource !== undefined ? { lockSource: lockState.lockSource } : {}),
        ...(lockState.lockDocsUrl !== undefined ? { lockDocsUrl: lockState.lockDocsUrl } : {}),
        ...(lockState.provenance !== undefined ? { provenance: lockState.provenance } : {}),
        ...(lockState.packageId !== undefined ? { packageId: lockState.packageId } : {}),
        ...(lockState.packageVersion !== undefined ? { packageVersion: lockState.packageVersion } : {}),
        editable: lockState.editable,
        deletable: lockState.deletable,
        resettable: lockState.resettable,
    };
}
