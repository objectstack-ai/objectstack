// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29985 codemod] The "Package revert, duplicate, import, commits,
 * revertCommit, rollback" facet of `ObjectStackProtocolImplementation`: the
 * bodies of `revertStoredPackage`, `duplicatePackage`,
 * `importUnmanagedPackage`, `listCommits`,
 * `readRevertableCommit`, `revertCommit`, `rollbackToPackageCommit`,
 * `rollbackMetaItem`, `rollbackMetaItemUnaudited` moved out of `protocol.ts`
 * whole (split by #29998 and #30687).
 *
 * A MOVE, not a redesign. `ProtocolPackageCommitsFacet` is a stateless facet over the host
 * (ruling 6624345766): each static method below is the body of the class
 * member of the same name as `packages/metadata-protocol/scripts/host-split.mjs`
 * moves one (ruling E, item E1), with `this.<member>` read as `host.<member>`
 * and nothing else changed. The facet holds no state: the fields stay on the
 * class, and a body reaches them through the host (`protocol-host.ts`).
 *
 * The class keeps every member as a one-line delegation. A public member
 * keeps its docblock there, which the published `.d.ts` prints; a private
 * member's docblock moved here with its body (docblock ownership).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { touchedByRollback } from './action-lock-object.js';
import { carriedFieldTargets } from './carried-field-targets.js';
import { datasetReferencesOf, plannedDatasetsOf } from './planned-datasets.js';
import { boundDatasetNames } from './protocol-dataset-read-refusals.js';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import { isOwnPackageItemRow } from './protocol-own-package-item.js';
import { ImportUnmanagedPackageRequestSchema } from '@objectstack/spec/api';
import type {
    ImportUnmanagedPackageRequest,
    InstallPackageRequest,
} from '@objectstack/spec/api';
import { packageScopedRowWhere } from './sys-metadata-repository.js';
import { overlayMemberWhere } from './migrations/overlay-index.js';
import type { SysMetadataRepository } from './sys-metadata-repository.js';
import {
    ConflictError,
    assertPlatformRelease,
    assertProtocolCompat,
    isInstalledOrganizationCustomizationPackage,
    organizationCustomizationRefusalError,
    platformReservedMarkerError,
    platformReservedMarkerRefusal,
} from '@objectstack/metadata-core';
import {
    planUnmanagedImport,
    UNMANAGED_SEED_TYPE,
    unmanagedInstallPostureRefusal,
    unmanagedInstallRenameRefusal,
    type UnmanagedImportRenameRefusal,
} from './package-unmanaged-install.js';
import { PLURAL_TO_SINGULAR } from '@objectstack/spec/shared';
import { FLOW_REGION_SLOTS_BY_TYPE } from '@objectstack/spec/automation';
import {
    DEFAULT_METADATA_TYPE_REGISTRY,
    ManifestSchema,
    deriveNamespaceFromPackageId,
    manifestIdRefusal,
} from '@objectstack/spec/kernel';
import { sharedObjectOfCopiedJob } from './protocol-shared-sync-notice.js';
import { besideOriginal, copiedAppNaming, heldPublicFormSlugs, labelledAsSaved, withoutHeldPublicLinks, type DuplicatePackageNote } from './package-duplicate-notes.js';
import type { FormReadHost } from './protocol-form-reads.js';
import { flowReferencesOf, permissionSetReferencesOf, planNamespaceRename } from './package-namespace-rename.js';
import {
    BatchRowHealError,
    canJudgeBatchObjects,
    isBatchObjectType,
    judgeBatchObjectRegistrations,
    readActiveBatchRow,
    registerAdmittedBatchRows,
    settleBatchObjectRows,
    syncAdmittedBatchStorage,
    undoBatchRowWrite,
    undoOutcomeForLog,
    type BatchObjectRow,
    type WrittenBatchRow,
} from './batch-object-registration.js';
import { extensionFieldSuffixRefusalError, judgeExtensionFieldSuffix } from './protocol-extension-field-suffix.js';
import { customizationPairManifestRefusal } from './protocol-customization-package.js';
import {
    canonicalMetaType,
    canonicalizeMetaRequestType,
    overlaySchemaDeclaredKey,
} from './protocol-meta-type-schema.js';
import { zodIssuesToMetadataIssues } from './protocol-metadata-issues.js';
import {
    bundleMemberDiscriminator,
    commitPlanKey,
    memberOption,
    mutationEventMember,
    resolveBundleMemberSelector,
    type CommitPlanItem,
} from './protocol-bundle-members.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import { captureStoredExpressionChange, fillStoredExpressionChange, type StoredExpressionFillCapture } from './protocol-stored-expression-fill.js';
import { captureFlowBareAddresses } from './protocol-flow-address-advisory.js';
import type { RuntimeAuthoringIssue } from './runtime-authoring-gate.js';
import { compareAuditInstants, isoFromValidDate } from './protocol-version-tokens.js';
import {
    clientFacingFailureCode,
    clientFacingFailureText,
    declaresClientRefusal,
    metadataIssueHeadline,
} from './protocol-client-failures.js';
import { isNonCanonicalStoredType } from './protocol-stored-overlay-types.js';
import type { RollbackMetaItemRequest } from './protocol-door-requests.js';
import { carriedObjectBody } from './protocol-write-face.js';
import { historySlotOf, refusePackageSelectorOutsideSlottedTypes, refuseRollbackBesideOwnItemHolders } from './protocol-history-slots.js';
import { disabledRowAddressRefusal, everyHolderDisabled, packagelessHolderRefusal } from './protocol-save.js';
import { hiddenWithDisabledHoldersRefusal } from './protocol-disabled-holders-hidden-write.js';
import { withRefusalAudit } from './protocol-refusal-audit.js';
import type { ProtocolHost } from './protocol-host.js';
import { heldNameCreateRefusal, heldNameDeleteRefusal } from './protocol-held-name.js';
import type { ImportUnmanagedPackageAnswer, InstallPackageStoredRowHook, StoredPackageRow } from './protocol-package-install.js';
import { EXTENSION_WRITER_RECORDED_TYPES, deletedExtensionRollbackRefusal, refuseAmbiguousExtensionRollback } from './protocol-extension-rollback-refusal.js';
import { claimUnmanagedImportBase } from './unmanaged-import-base-claim.js';
import { asOneAuditBatch, ImportedObjectStorage, readImportedObjects } from './unmanaged-import-saves.js';
import { objectDefaultVisibilityAppDefault, objectDefaultVisibilityChange, objectDefaultVisibilityChangeRefusal } from './protocol-object-default-visibility-judge.js';
import { permissionSetAdjustmentChanges, permissionSetAdjustmentDoorRefusalError } from './protocol-permission-set-adjustment-judge.js';
import { positionAdjustmentChanges, positionAdjustmentDoorRefusalError } from './protocol-position-adjustment-judge.js';
import { hiddenHolderOf } from './protocol-hidden-rows.js';
import { historyRowAttribution } from '@objectstack/metadata';
import { revertWalk, type LiftableRefusal } from './protocol-commit-revert-walk.js';
import { isMoveInCommit, isMoveInRevertCommit, ProtocolPackageMoveInFacet } from './protocol-package-move-in.js';
import {
    commitRevertConfirmationRequired,
    compareCommitWithLive,
    refuseRowCreatedSinceComparison,
    REVERT_COMMIT_SOURCE,
    withWrittenVersions,
    type ChangedSinceItem,
    type RevertCommitChangedSince,
    type RevertCommitChoice,
    type RollbackReplacedLaterEdits,
} from './protocol-commit-changed-since.js';
// [ADR-0067 D3] Declared beside the rule, and named here for the facade's own signatures (`protocol.ts`).
export type { RevertCommitChangedSince, RevertCommitChoice, RollbackReplacedLaterEdits } from './protocol-commit-changed-since.js';

/**
 * [#30319] The grant keys of a stored permission set's `objects` map: what a
 * copy of that row holds because the source does (the save request's
 * `inheritedGrantObjects`). The same derivation as the permission-set clone
 * door's `inheritedGrantObjectsOf` (`@objectstack/runtime`, which depends on
 * this package, so it is restated, not imported).
 */
/**
 * [#33563] What `revertCommit` says, in an item's `failed[]` entry, when the
 * mutation projector (ADR-0094) failed after the item's row write: the derived
 * read-model still holds the state the revert moved away from. The projector's
 * own text is driver-shaped and stays on the operator's log line
 * (`runMutationProjector` warns it), never on the answer.
 */
const REVERT_PROJECTION_NOT_APPLIED =
    'its mutation projector failed, so the record derived from it still holds the state before the revert';

function storedGrantObjectKeys(stored: unknown): string[] {
    const objects = stored && typeof stored === 'object' ? (stored as { objects?: unknown }).objects : undefined;
    return objects && typeof objects === 'object' && !Array.isArray(objects) ? Object.keys(objects) : [];
}

/** A plan item's type as the registry keys it: `views` and `view` are one type. */
const singularPlanType = (item: { type: string }): string => PLURAL_TO_SINGULAR[item.type] ?? item.type;

/** A `view` row the commit edited (it stood before the commit): the revert restores it. */
const isEditedViewItem = (item: CommitPlanItem): boolean => singularPlanType(item) === 'view' && item.existedBefore;

/**
 * [ADR-0159 D5, ADR-0067 D3] The order `revertCommit` walks a commit's plan
 * in: newest first, with every `form` item walked after every `view` row the
 * commit edited. A `form` publish records each old-shape `view` row it
 * removed or re-saved as an edited row of the same commit, and the plan does
 * not say which form a row carried, so a `form` item is taken back only once
 * all of them have been walked ({@link editedViewsNotPutBack}). Every other
 * item keeps its place.
 */
export function revertWalkOrder(items: readonly CommitPlanItem[]): CommitPlanItem[] {
    const reversed = [...items].reverse();
    let lastEditedView = -1;
    reversed.forEach((item, at) => { if (isEditedViewItem(item)) lastEditedView = at; });
    if (lastEditedView < 0) return reversed;
    const head = reversed.slice(0, lastEditedView + 1);
    return [
        ...head.filter((item) => singularPlanType(item) !== 'form'),
        ...head.filter((item) => singularPlanType(item) === 'form'),
        ...reversed.slice(lastEditedView + 1),
    ];
}

/**
 * [ADR-0159 D5, ADR-0067 D3] The `view` rows of a commit's plan that the
 * commit edited and that this revert has reported in `failed[]`: rows that do
 * not stand again as they stood before the commit. While one does, no `form`
 * item of the commit is taken back: the form stays as published, so an undo
 * never leaves an address with neither the form nor the row that carried it.
 */
export function editedViewsNotPutBack(
    items: readonly CommitPlanItem[],
    failed: ReadonlyArray<{ type: string; name: string }>,
): string[] {
    const edited = new Set(items.filter(isEditedViewItem).map((item) => item.name));
    return [...new Set(failed.filter((f) => singularPlanType(f) === 'view' && edited.has(f.name)).map((f) => f.name))];
}

/** The namespace declaration's ceiling (`ManifestSchema.shape.namespace`); the parse after the derivation holds it. */
const NAMESPACE_MAX_LENGTH = 20;
const COPY_NAMESPACE_SUFFIX = '_copy';

/**
 * [#44947] The namespace a duplicate takes by default when the one derived
 * from its id is the source's own: the source's namespace with `_copy`, held
 * to the namespace's 20 characters. The source part is cut the way
 * `deriveNamespaceFromPackageId` cuts a long segment — at the end of a word, so
 * the prefix of every copied object name does not read as a typo — and inside
 * a word only when no whole word fits (`customer_success_hub` →
 * `customer_copy`, `abcdefghijklmnopqrst` → `abcdefghijklmno_copy`).
 */
export function copyNamespaceOf(sourceNamespace: string): string {
    const room = NAMESPACE_MAX_LENGTH - COPY_NAMESPACE_SUFFIX.length;
    if (sourceNamespace.length <= room) return `${sourceNamespace}${COPY_NAMESPACE_SUFFIX}`;
    const cut = sourceNamespace.slice(0, room);
    const words = sourceNamespace[room] === '_' ? cut : cut.replace(/_+[^_]*$/, '');
    const base = (words.length > 0 ? words : cut).replace(/_+$/, '');
    return `${base}${COPY_NAMESPACE_SUFFIX}`;
}

export class ProtocolPackageCommitsFacet {
    /** The body of `ObjectStackProtocolImplementation#revertStoredPackage`; the method's docblock there is its contract. */
    static async revertStoredPackage(host: Pick<ProtocolHost, 'discardDraftInItsScope' | 'ensureOverlayIndex' | 'findEnvironmentRows' | 'getOverlayRepo' | 'refuseOrganizationScopedWrite' | 'rethrowUnlessMetadataStoreUnprovisioned'>, request: {
            packageId: string;
            actor?: string;
        }): Promise<{
            stored: boolean;
            discarded: Array<{ type: string; name: string }>;
        }> {
        // [ADR-0131 D6] FIRST: an organization-scoped revert is refused.
        host.refuseOrganizationScopedWrite(
            `Package '${request.packageId}'`, request,
        );
        await host.ensureOverlayIndex();
        let drafts: Awaited<ReturnType<SysMetadataRepository['listDrafts']>>;
        let publishedRows: unknown[];
        try {
            drafts = await host.getOverlayRepo().listDrafts({ packageId: request.packageId });
            // [#21911] The explicit system opt-in — see findServedOverlayRow.
            publishedRows = (await host.findEnvironmentRows('sys_metadata', {
                where: packageScopedRowWhere('active', { packageId: request.packageId }),
                limit: 1,
                context: { isSystem: true },
            })) as unknown[];
        } catch (error) {
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            return { stored: false, discarded: [] };
        }

        if (drafts.length === 0 && publishedRows.length === 0) return { stored: false, discarded: [] };

        if (publishedRows.length === 0) {
            const err = new Error(
                `Package '${request.packageId}' has never been published, so there is no published version to `
                + 'revert to. Publish the package first, or discard its drafts to drop them.',
            ) as Error & { code?: string; status?: number };
            err.code = 'RESOURCE_CONFLICT';
            err.status = 409;
            throw err;
        }

        const discarded: Array<{ type: string; name: string }> = [];
        for (const d of drafts) {
            await host.discardDraftInItsScope(d, request.actor);
            discarded.push({ type: d.type, name: d.name });
        }
        return { stored: true, discarded };
    }

    /** The body of `ObjectStackProtocolImplementation#duplicatePackage`; the method's docblock there is its contract. */
    static async duplicatePackage(host: Pick<ProtocolHost, 'applyRegistryWriteThrough' | 'classifyObjectContribution' | 'convertStoredItem' | 'emitMetadataMutation' | 'engine' | 'ensureObjectStorage' | 'findEnvironmentRow' | 'findEnvironmentRows' | 'getOverlayRepo' | 'installPackage' | 'isArtifactBacked' | 'objectRegistrationRefusal' | 'overlayPackageMismatchError' | 'refuseOrganizationScopedWrite' | 'resolveFlowCanonicalizer' | 'restoreArtifactRegistryView' | 'runMutationProjector' | 'saveMetaItem'>, request: {
            sourcePackageId: string;
            targetPackageId: string;
            targetName?: string;
            targetNamespace?: string;
            actor?: string;
        }): Promise<{
            success: boolean;
            copiedCount: number;
            failedCount: number;
            targetPackageId: string;
            copied: Array<{ type: string; name: string }>;
            failed: Array<{ type: string; name: string; error: string }>;
            notes?: DuplicatePackageNote[];
        }> {
        // [ADR-0131 D6] FIRST: an organization-scoped duplicate is refused.
        host.refuseOrganizationScopedWrite(
            `Package '${request.targetPackageId}'`, request,
        );
        // [#19417] ⭐ THE TARGET ID IS PARSED BEFORE ANYTHING IS MINTED — same
        // declaration, same surfaced sentence, one key over.
        //
        // This door builds `dupManifest` with `id: request.targetPackageId` and
        // writes it through {@link installPackage}, so the gate there already
        // covers the WRITE. It does not cover this method, for two reasons that
        // are both about where the refusal lands:
        //
        //   ① a refusal of the `installPackage` call below is rethrown before
        //     any item is copied, so it would not be lost — but it names
        //     `manifest.id`, the key of a manifest this door builds, never the
        //     `targetPackageId` the caller wrote (the closing paragraph below);
        //   ② the refusal has to precede the MUTATIONS, and the manifest write
        //     is not the first of them. #14451 already established the position
        //     for this door's other precondition: `duplicatePackage` mints the
        //     target package record ahead of its copy loop, so a refusal any
        //     later leaves the empty shell behind.
        //
        // The key named is `targetPackageId`, because that is the authoring
        // path the caller actually wrote — `manifestIdRefusal` takes the key so
        // one declaration can name itself correctly at every door.
        const declaredTargetId = ManifestSchema.shape.id.safeParse(request.targetPackageId);
        if (!declaredTargetId.success) {
            throw Object.assign(
                new Error(manifestIdRefusal('targetPackageId', request.targetPackageId)),
                { statusCode: 400 },
            );
        }

        const registry: any = (host.engine as any).registry;
        // [#40333, ADR-0146 D3 merge question 21] One per deployment: the
        // organization customization package is never a duplicate's source.
        // The verb's own refusal, so an in-process caller meets it as the
        // HTTP door's caller does — before anything is read or minted.
        if (isInstalledOrganizationCustomizationPackage(request.sourcePackageId, (id) => registry?.getPackage?.(id))) {
            throw organizationCustomizationRefusalError('duplicate');
        }
        const srcPkg = registry?.getPackage?.(request.sourcePackageId);
        // [#19417] ⭐ ONE ASSUMPTION, ONE IMPLEMENTATION. Both namespaces were
        // derived here by a RAW `id.split('.').pop()`, while
        // {@link installPackage} derives the very same default with the spec
        // helper `deriveNamespaceFromPackageId` — which sanitises to the
        // namespace charset, truncates to 20 and answers `null` when nothing
        // valid comes out. The raw copy did none of that, and `targetNs` is not
        // a label: it is spliced into every copied OBJECT name as
        // `${targetNs}_${short}`, and an object name is
        // `/^[a-z_][a-z0-9_]*$/` (`packages/spec/src/data/object.zod.ts`).
        //
        // So the Studio's own default duplicate id — `<sourceId>-copy`, the
        // value both objectui duplicate dialogs prefill — derived the namespace
        // `leave-copy` and minted object names `leave-copy_ticket`, which the
        // object declaration refuses. The helper answers `leave_copy`. The
        // source side is the same rule read backwards: the prefix these rows
        // actually carry is the one `installPackage` stamped, i.e. the helper's,
        // so matching them with the raw split found nothing and the copy landed
        // under the SOURCE's names — the collision the re-namespacing exists to
        // prevent.
        //
        // [#19577] ⭐ AN EXPLICIT `targetNamespace` STILL WINS OVER THE DEFAULT,
        // BUT IT IS PARSED, NOT TAKEN RAW. Whichever branch answered, the value
        // becomes the copy's `manifest.namespace` AND the prefix of every copied
        // object name, so both branches pass ONE parse before anything is
        // minted — `ManifestSchema.shape.namespace`, the declaration itself,
        // never a hand-copied regex. An explicit value was the more reachable
        // hole of the two: it is pure caller input, and `targetNamespace:
        // 'my-ns'` minted `my-ns_ticket`, a name the object declaration refuses.
        //
        // ⛔ A refused explicit value is REFUSED, never sanitised the way the
        // derivation sanitises an id: it is what the caller wrote, and a copy
        // quietly landing under a namespace nobody wrote is the silent rewrite
        // this door exists not to perform.
        //
        // The sentence is the DECLARATION's, surfaced — the discipline the id
        // gate above follows — and this door adds only the key it read and the
        // value that arrived. The throw carries `statusCode: 400` and no `code`,
        // exactly like the id refusal above, so an HTTP boundary answers the
        // status-derived `VALIDATION_ERROR` on both branches (`resolveThrownHttpError`).
        const sourceNs: string =
            (srcPkg?.manifest?.namespace as string) ?? (deriveNamespaceFromPackageId(request.sourcePackageId) ?? '');
        const explicitNs = request.targetNamespace;
        // [#44947] ⭐ A DERIVED DEFAULT IS THE COPY'S OWN, NEVER THE SOURCE'S.
        // The derivation holds a namespace to 20 characters, so for a long
        // source the `-copy` both duplicate dialogs append falls past the cut
        // and the copy derived the source's own namespace — which the install
        // then refused (`422 NAMESPACE_CONFLICT`) on the id the dialog
        // prefilled. Only the DERIVED branch is redirected: an explicit
        // `targetNamespace` still wins as written, and a redirected namespace
        // that another package really holds is still refused by the install.
        const derivedNs = explicitNs == null ? deriveNamespaceFromPackageId(request.targetPackageId) : null;
        const targetNs: string | null = explicitNs
            ?? (derivedNs !== null && derivedNs === sourceNs ? copyNamespaceOf(sourceNs) : derivedNs);
        // `?? ''` because the declaration is `.optional()`: an ABSENT value
        // passes it, and a derivation that produced nothing must not.
        const declaredTargetNs = ManifestSchema.shape.namespace.safeParse(targetNs ?? '');
        if (targetNs == null || !declaredTargetNs.success) {
            const rule = declaredTargetNs.error?.issues[0]?.message ?? 'See `manifest.namespace`';
            throw Object.assign(
                new Error(
                    explicitNs != null
                        ? `Invalid package namespace '${String(explicitNs)}' on \`targetNamespace\`. ${rule}. `
                            + 'It becomes the copy\'s `manifest.namespace` and the prefix of every copied object name.'
                        // Reachable only for an id the pattern admits but the
                        // namespace charset cannot carry (a single-letter final
                        // segment) — never a copy renamed with an empty prefix.
                        : `Cannot derive a package namespace from '${request.targetPackageId}'. `
                            + `Pass \`targetNamespace\` explicitly. ${rule}.`,
                ),
                { statusCode: 400 },
            );
        }

        // [ADR-0146 D3] A copy into a paired customization package id must carry
        // what the pair's ensure door writes — the base's pair namespace and the
        // dependency on the base — judged on the record this verb WOULD install,
        // before a row is read. `installPackage` asks the same predicate of the
        // record it is handed; asking here as well covers a source with no
        // registered manifest, whose copy mints no record for that gate to judge
        // and would otherwise land items under a pair id no package holds.
        const pairRefusal = customizationPairManifestRefusal(
            { id: request.targetPackageId, namespace: targetNs, dependencies: srcPkg?.manifest?.dependencies },
            (id) => registry?.getPackage?.(id),
        );
        if (pairRefusal !== undefined) throw Object.assign(new Error(pairRefusal), { statusCode: 400 });

        // [#40601] The platform's markers, judged the same way and for the same
        // reason: on the id and namespace this verb WOULD install, before a row
        // is read, so every source meets the predicate `installPackage` asks.
        const reservedRefusal = platformReservedMarkerRefusal(
            { id: request.targetPackageId, namespace: targetNs },
            { packageId: request.targetPackageId, installed: (id) => registry?.getPackage?.(id) },
        );
        if (reservedRefusal !== undefined) throw platformReservedMarkerError(reservedRefusal);

        // [ADR-0131 D6] The source's ENVIRONMENT rows — the ones every `/meta`
        // read serves. A legacy organization-scoped row is served by none of
        // them and waits for the promotion ceremony (ADR-0131 C7); copying it
        // would write its body environment-wide under the new package, a
        // promotion this verb has no business performing, and — beside the
        // environment row of the same item — land two bodies on one target key.
        const where: Record<string, unknown> = {
            package_id: request.sourcePackageId,
            state: 'active',
        };
        // [#21911] The explicit system opt-in — see findServedOverlayRow.
        const rows = (await host.findEnvironmentRows('sys_metadata', { where, context: { isSystem: true } })) as any[];

        // [#30794] ⭐ ONE RENAME ENGINE, TWO CALLERS. Every rule that names the
        // copy — the object renames and the refusal of a claimed name, the
        // whole-identifier free-text rewrite, a view item following its
        // object, a name rewritten whole at an object-reference property, a
        // record entry's `name` following its key, a permission set's field
        // rules following the renamed objects, and the refusal of every
        // collision those rewrites meet — lives in `package-namespace-rename.ts`,
        // which the unmanaged import's `targetNamespace` calls too. This door
        // hands it the source's rows, parsed; an unparseable row is left to the
        // copy loop, which reports it at its own name.
        const rename = planNamespaceRename({
            sourcePackageId: request.sourcePackageId,
            sourceNamespace: sourceNs,
            targetNamespace: targetNs,
            items: rows.map((row) => {
                let body: unknown;
                try {
                    body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
                } catch {
                    body = undefined;
                }
                return { type: row?.type, name: row?.name, body };
            }),
            retryVerb: 'duplicate',
            // [#35157] The source base stays installed beside its duplicate.
            sourceStaysInstalled: true,
        });

        // [ADR-0146 D10, #28564] ⭐ THE `__c` RESERVATION, JUDGED AGAINST THE
        // TARGET, before the copy's first mutation (the package record below):
        // every object the copy would write is the target's own object, so a
        // copy of a `.custom` pair's objects into a plain id carries their
        // `__c` fields into a package that may not declare one. Refused whole,
        // with the save door's judge and envelope (`VALIDATION_ERROR` / 400),
        // so no half-copied app is left behind; a copy into a pair id writes
        // the pair's own objects, which are not judged. An unparseable row is
        // left to the copy loop, which reports it. See
        // {@link judgeExtensionFieldSuffix}.
        {
            const copiedObjects: Record<string, unknown> = {};
            for (const row of rows) {
                if (row?.type !== 'object' || typeof row.name !== 'string') continue;
                let body: unknown;
                try {
                    body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
                } catch {
                    continue;
                }
                if (body && typeof body === 'object' && !Array.isArray(body)) {
                    copiedObjects[row.name] = { ...(body as Record<string, unknown>), name: rename.copyName(row.type, row.name) };
                }
            }
            const suffixRefusals = judgeExtensionFieldSuffix({ packageId: request.targetPackageId, objects: copiedObjects });
            if (suffixRefusals.length > 0) throw extensionFieldSuffixRefusalError(suffixRefusals);
        }

        if (srcPkg?.manifest && typeof registry?.installPackage === 'function') {
            try {
                // Route through installPackage (not a bare registry write) so the
                // duplicated base ALSO lands in sys_packages — otherwise the copy
                // would vanish from GET /packages on the next restart (#2532).
                // Spread-then-strip: the source may carry `scope` (e.g. 'project'
                // on a code package) — copying it would brand the duplicate as
                // read-only in every writability heuristic, when the whole point
                // of a duplicate is a WRITABLE base. The copy is scope-less.
                const dupManifest: Record<string, unknown> = {
                    ...srcPkg.manifest,
                    id: request.targetPackageId,
                    name: request.targetName ?? `${srcPkg.manifest.name ?? request.sourcePackageId} (copy)`,
                    namespace: targetNs,
                };
                delete dupManifest.scope;
                await host.installPackage({ manifest: dupManifest } as InstallPackageRequest);
            } catch (e: any) {
                // [#24041] ⭐ A REFUSED PACKAGE RECORD REFUSES THE DUPLICATE —
                // the refusal itself, rethrown unchanged, before any item is
                // copied (ruling B, claim amendment 6227008947).
                //
                // This catch used to drop it and copy anyway. A refused install
                // leaves no registry record and no `sys_packages` row, so the
                // copy's items were live, bound to an id no package record
                // holds, absent from `GET /packages`. After a namespace conflict
                // they also sat inside a namespace another package owns — the
                // very state ADR-0048 Phase 1's install-time gate in
                // `SchemaRegistry.installPackage` exists to refuse. The sibling
                // verb {@link importUnmanagedPackage} states the rule this door
                // now keeps: "There is no half-copied app."
                //
                // Nothing needs undoing: this call is the duplicate's FIRST
                // mutation (everything above it reads), and a refused install
                // leaves nothing behind — the registry judges before it writes,
                // and a failed persist undoes the registry write before it
                // throws (#21243). So the door answers the refusal's own status:
                // `422 NAMESPACE_CONFLICT` with the registry's remedy (choose
                // another namespace), or the primitive's `500` for a store fault.
                //
                // Logged once, because neither the primitive nor the HTTP door
                // logs it. A store fault's driver text rides only on the error's
                // `cause`, which no answer quotes, so the error itself is handed
                // to the log for that one; a client refusal's sentence is
                // already the whole story.
                console.warn(
                    `[protocol.duplicatePackage] refused: the package record for '${request.targetPackageId}' `
                    + `(copy of '${request.sourcePackageId}') was not installed, so nothing was copied: `
                    + `${typeof e?.code === 'string' ? `${e.code}: ` : ''}${e?.message ?? e}`,
                    ...(declaresClientRefusal(e) ? [] : [e]),
                );
                throw e;
            }
        }

        const copied: Array<{ type: string; name: string }> = [];
        const failed: Array<{ type: string; name: string; error: string }> = [];
        // [#43598] What the copy changes in an item, and the name its app takes.
        const notes: DuplicatePackageNote[] = [];
        // [ADR-0153 D3] Asked after the loop, when the mapping each copied job pulls is live.
        const switchedOffJobs: Array<{ note: DuplicatePackageNote; original: { name: string; body: unknown }; body: unknown }> = [];
        const nameApp = copiedAppNaming({ rows, targetName: request.targetName, copyName: rename.copyName });
        // [#32369] The object rows this copy wrote, judged as one unit once the
        // loop is done (see the settle below the loop).
        const writtenObjects: Array<WrittenBatchRow & { source: { type: string; name: string } }> = [];
        const judging = canJudgeBatchObjects(host);
        // Resolved once for the whole copy: every flow row in this package needs
        // the same engine, and a package with fifty flows should not walk the
        // service table fifty times.
        const canonicalizeFlow = host.resolveFlowCanonicalizer();
        // [#35143, #38595] The copy's flow plan: every flow row this copy plans
        // to write, under its copy name, and the copy name back to its source
        // row. The publish gate is told the plan on each flow write (the
        // `saveMetaItem` call below), so a caller stored before its callee
        // passes; the close below withdraws every caller whose planned callee
        // the copy did not, in the end, write.
        const planFlowSources = new Map<string, string>();
        for (const r of rows) {
            if ((PLURAL_TO_SINGULAR[String(r?.type)] ?? String(r?.type)) !== 'flow' || typeof r?.name !== 'string') continue;
            planFlowSources.set(rename.copyName(String(r.type), r.name), r.name);
        }
        const copyPlanFlowNames = [...planFlowSources.keys()];
        // [#46730] Every object this copy plans to write, under its copy name:
        // two that point at each other are copied in either order.
        const plannedObjectNames = rows
            .filter((r) => (PLURAL_TO_SINGULAR[String(r?.type)] ?? String(r?.type)) === 'object' && typeof r?.name === 'string')
            .map((r) => rename.copyName(String(r.type), r.name));
        // [#44489] The same plan for the permission sets this copy renames:
        // a copied position, allowlist or book audience names the planned
        // set, so it is taken back too when that set is not written.
        const planSetSources = new Map<string, string>();
        for (const r of rows) {
            if ((PLURAL_TO_SINGULAR[String(r?.type)] ?? String(r?.type)) !== 'permission' || typeof r?.name !== 'string') continue;
            const copyName = rename.copyName(String(r.type), r.name);
            if (copyName !== r.name) planSetSources.set(copyName, r.name);
        }
        // [#48282] …and for its datasets, whole: a copied object may chart one
        // that stands on the object itself, so neither can wait for the other.
        // A row that cannot be renamed or converted is left out, and is
        // reported at its own turn. Only an object is told the plan: every other
        // row refused for a dataset is tried again once the dataset is in.
        const planDatasetSources = new Map<string, string>();
        const plannedDatasets = plannedDatasetsOf(rows.flatMap((r) => {
            if ((PLURAL_TO_SINGULAR[String(r?.type)] ?? String(r?.type)) !== 'dataset' || typeof r?.name !== 'string') return [];
            const copyName = rename.copyName(String(r.type), r.name);
            planDatasetSources.set(copyName, r.name);
            try {
                const stored = typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata;
                const copy = rename.rewrite(r.type, r.name, host.convertStoredItem('dataset', stored));
                return 'refusal' in copy ? [] : [{ type: 'dataset', name: copyName, item: copy.item }];
            } catch {
                return [];
            }
        }));
        // The planned flows a copied body calls through a `subflow` / `map`
        // step, at any depth of its regions (the publish gate's walk, over the
        // spec's region table), other than itself.
        const plannedCalleesOf = (flowBody: unknown, ownName: string): string[] => {
            const out = new Set<string>();
            const visit = (nodes: unknown, depth: number): void => {
                if (!Array.isArray(nodes) || depth > 16) return;
                for (const node of nodes) {
                    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
                    const config = (node as { config?: unknown }).config;
                    const configRec = config && typeof config === 'object' && !Array.isArray(config) ? config as Record<string, unknown> : undefined;
                    const type = (node as { type?: unknown }).type;
                    if ((type === 'subflow' || type === 'map') && typeof configRec?.flowName === 'string') {
                        const called = configRec.flowName.trim();
                        if (called !== ownName && planFlowSources.has(called)) out.add(called);
                    }
                    const slots = typeof type === 'string' ? FLOW_REGION_SLOTS_BY_TYPE.get(type) : undefined;
                    if (!slots || !configRec) continue;
                    for (const slot of slots) {
                        const value = configRec[slot.key];
                        const regions = slot.arity === 'many' ? (Array.isArray(value) ? value : []) : [value];
                        for (const region of regions) {
                            if (region && typeof region === 'object' && !Array.isArray(region)) visit((region as { nodes?: unknown }).nodes, depth + 1);
                        }
                    }
                }
            };
            if (flowBody && typeof flowBody === 'object' && !Array.isArray(flowBody)) visit((flowBody as { nodes?: unknown }).nodes, 0);
            return [...out];
        };
        // [#38685] The planned flows a copied body names, and where: through a
        // `subflow` / `map` step (a flow's calls, above), and at every other
        // flow reference site the rename engine rewrites — a flow action's
        // `target`, an inline flow action in a view or page, an
        // `action:button` whose `actionType` is `'flow'`, at any depth
        // (`flowReferencesOf`, the rename's own site answer). A flow's own
        // name is never its callee.
        type PlannedCall = { flow: string; via: 'step' | 'target' | 'site' | 'set' | 'chart'; at: string };
        const plannedCallsOf = (singular: string, body: unknown, ownName: string): PlannedCall[] => {
            const calls = new Map<string, PlannedCall>();
            if (singular === 'flow') {
                for (const flow of plannedCalleesOf(body, ownName)) calls.set(flow, { flow, via: 'step', at: '' });
            }
            for (const ref of flowReferencesOf(body)) {
                if (calls.has(ref.flow) || !planFlowSources.has(ref.flow)) continue;
                if (singular === 'flow' && ref.flow === ownName) continue;
                const via = ref.at === 'target' || ref.at.endsWith('.target') ? 'target' : 'site';
                calls.set(ref.flow, { flow: ref.flow, via, at: ref.at });
            }
            return [...calls.values()];
        };
        // [#44489] The planned sets a renamed item names, read off the SOURCE
        // body, so a name the rename did not write is never one of them.
        const plannedSetsOf = (rawType: string, sourceBody: unknown): PlannedCall[] => permissionSetReferencesOf(rawType, sourceBody)
            .map((ref) => ({ ...ref, copy: rename.copyName('permission', ref.set) }))
            .filter((ref) => planSetSources.get(ref.copy) === ref.set)
            .map((ref) => ({ flow: ref.copy, via: 'set', at: ref.at }));
        // [#48282] The planned datasets a copied object charts.
        const plannedChartsOf = (singular: string, body: unknown): PlannedCall[] => (singular !== 'object' ? [] : datasetReferencesOf(body)
            .filter((ref) => planDatasetSources.has(ref.dataset))
            .map((ref) => ({ flow: ref.dataset, via: 'chart', at: ref.at })));
        // The copied items that name a planned flow, with how to take each back.
        const writtenCallers: Array<{
            name: string; source: { type: string; name: string }; calls: readonly PlannedCall[]; undo: () => Promise<void>;
        }> = [];

        // [#44031] The pages go in last, the other rows in stored order. The
        // page save refuses a block on an object the target does not hold, and
        // a page can be stored before an object it shows; the unmanaged import
        // and the move into a package write their objects first too. No other
        // row waits on a page. A page whose object the copy could not write is
        // then judged without it, and is in `failed[]` with the save's reason.
        const isPageRow = (row: any): boolean => (PLURAL_TO_SINGULAR[String(row?.type)] ?? String(row?.type)) === 'page';
        // [#44817] The save refuses a row naming an item the target does not hold
        // yet: a list view, dataset, action, flow or permission set on an object,
        // a report or dashboard on a dataset. The stored order need not hold the
        // named item first, and no order by type does it either (an object's own
        // list view may chart a dataset, which is over an object). So a row
        // refused as INVALID_METADATA is in `failed[]` and also goes back to the
        // end of its queue: it is tried again if anything was copied since, and
        // otherwise stays in `failed[]` with its last refusal. A growing array's
        // iterator reaches what is pushed onto it.
        const otherRows = rows.filter((r) => !isPageRow(r));
        const pageRows = rows.filter(isPageRow);
        const writeOrder = function* (): Generator<any> {
            yield* otherRows;
            yield* pageRows;
        };
        // The first try's order, which `failed[]` is answered in whenever a row is given up.
        const firstTry = new Map([...writeOrder()].map((r, i) => [`${r?.type}/${r?.name}`, i]));
        const firstTryOf = (f: { type: string; name: string }): number => firstTry.get(`${f.type}/${f.name}`) ?? 0;
        /** Each refused row's `failed[]` entry, and how many items were copied by then. */
        const lastRefusal = new Map<unknown, { entry: (typeof failed)[number]; copiedByThen: number }>();
        /** The save's own message behind a `failed[]` entry, logged once the row is given up. */
        const saveFailures = new Map<(typeof failed)[number], unknown>();
        for (const row of writeOrder()) {
            const refused = lastRefusal.get(row);
            if (refused) {
                if (refused.copiedByThen === copied.length) continue;
                failed.splice(failed.indexOf(refused.entry), 1);
            }
            const refusal = row?.type === 'object' ? rename.objectRefusal(row.name) : undefined;
            if (refusal !== undefined) {
                failed.push({ type: row.type, name: row.name, error: refusal });
                continue;
            }
            const newName = rename.copyName(row.type, row.name);
            const rawType = String(row.type);
            const singular = PLURAL_TO_SINGULAR[rawType] ?? rawType;
            let body: unknown;
            try {
                body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : (row.metadata ?? {});
            } catch {
                failed.push({ type: row.type, name: row.name, error: 'unparseable metadata' });
                continue;
            }

            // Canonicalize the source row before re-saving (#3903): the copy is
            // a NEW write and must pass today's schema gate, so a legacy shape
            // the chain owns is lifted rather than failing the copy —
            // duplication never mints new rows in a pre-protocol dialect.
            //
            // For `flow` that guarantee was false until #4498: `convertStoredItem`
            // returns flows untouched, and `FlowNodeSchema.config` is an open
            // `z.record`, so a pre-17 body (`delete_record` with `config.filters`)
            // sailed through `saveMetaItem` and landed verbatim in a brand-new
            // row. ADR-0087 justifies the whole stored-metadata design on new
            // writes being canonical — "a strictly shrinking concern" — and this
            // was the one live producer contradicting it.
            let item: any;
            if (singular === 'flow') {
                if (!canonicalizeFlow) {
                    // No engine in this process (control-plane / metadata-only
                    // host). Copy the source body as-is — the honest behaviour,
                    // and no worse than the source row already is — rather than
                    // failing a duplication that has nothing to do with flows.
                    // `os migrate meta --stored --apply` is the finish line for
                    // both rows, and it reports what it could not canonicalize.
                    item = body;
                } else {
                    try {
                        const result = canonicalizeFlow(String(row.name ?? ''), body);
                        item = result.storable;
                    } catch (e: any) {
                        // `FlowSchema` is strict (#4001) and the region validator
                        // hard-fails: this source row cannot register at all, so
                        // the copy would be broken the same way. Report it.
                        failed.push({
                            type: row.type,
                            name: row.name,
                            error: `the flow does not canonicalize: ${e?.message ?? String(e)}`,
                        });
                        continue;
                    }
                }
            } else {
                try {
                    item = host.convertStoredItem(rawType, body);
                } catch (e: any) {
                    // A tombstoned key throws here (ADR-0087 D2) — a genuine
                    // contract violation in the source, not a parse failure.
                    failed.push({
                        type: row.type,
                        name: row.name,
                        error: `the source item does not convert: ${e?.message ?? String(e)}`,
                    });
                    continue;
                }
            }
            // The engine names the copy: every renamed name rewritten, `name`
            // set to `newName`, a permission set's field rules following the
            // renamed objects — or the collision that refuses the item, before
            // anything is written for it.
            // The stored seam yields no item of this row (ADR-0160 D7: a stored
            // action row of the retired type): the copy carries nothing for it.
            if (item === undefined) continue;
            // [#43598, #43631, #43947] A form without its public link, a webhook or
            // a flow that starts by itself switched off. Off the SOURCE body, before
            // the rename: the rename follows an object's name into any text, so a
            // link spelled with it would be noted as an address the source form does
            // not hold. Only the note's label is read after it (`labelledAsSaved`).
            const changed = besideOriginal({ type: row.type, name: newName, body: item });
            // [#39358] A seed is data: its records are copied as stored, and
            // only its `object` and `dependsOn` follow the copied objects
            // (`rewriteSeed`), as the unmanaged import copies one. The
            // free-text rewrite renamed any record value spelled like an
            // object name, and left a `dependsOn` name it does not reach as
            // the source's, so the copy's seed load refused it. No `name` is
            // stamped on the copy (#39341): `SeedSchema` refuses one.
            const outcome: { item: unknown } | { refusal: string } = singular === 'seed'
                ? { item: rename.rewriteSeed(item) }
                : rename.rewrite(row.type, row.name, changed?.body ?? item);
            if ('refusal' in outcome) {
                failed.push({ type: row.type, name: row.name, error: outcome.refusal });
                continue;
            }
            const rewritten: any = nameApp(row.type, newName, outcome.item);
            if (rewritten && typeof rewritten === 'object' && !Array.isArray(rewritten)) {
                // [ADR-0086 D3] A permission set that declares its SOURCE
                // package as its owner is copied declaring the target, the
                // package the copy is saved into: the save door refuses a
                // `packageId` that disagrees with that binding
                // ({@link permissionSetOwnerBindingRefusal}), and the copy's
                // owner is the target. Any other declared value is left as
                // stored, so a source row that already disagreed with its own
                // binding is reported in `failed[]` with the door's remedy.
                if (singular === 'permission' && rewritten.packageId === request.sourcePackageId) {
                    rewritten.packageId = request.targetPackageId;
                }
            }
            try {
                // [#32369] The copy's own address before it writes there: what an
                // undo puts back if the registry refuses the row (a duplicate
                // again writes over its earlier copy).
                // [#38595, #38685] A copied item that names a planned flow — a
                // flow calling it, an action running it — is withdrawn by the
                // close below if that flow is not written, so its address is
                // read for the same undo.
                const calls = [
                    ...plannedCallsOf(singular, rewritten, newName),
                    ...(newName === row.name ? [] : plannedSetsOf(rawType, item)),
                    ...plannedChartsOf(singular, rewritten),
                ];
                const before = (judging && isBatchObjectType(singular)) || calls.length > 0
                    ? await readActiveBatchRow(host, { type: singular, name: newName, packageId: request.targetPackageId })
                    : null;
                await host.saveMetaItem({
                    type: row.type,
                    name: newName,
                    item: rewritten,
                    mode: 'publish',
                    packageId: request.targetPackageId,
                    // [commit 82cb6e849] Which door the refusal below will be prescribing
                    // a remedy FOR. Stated by the server, never by the caller —
                    // `duplicatePackage`'s own request type has no such field,
                    // exactly as `source` is server-stated one gate down. The
                    // Phase 3a-destructive gate reaches this call on the
                    // duplicate-AGAIN workflow, and its `?force=true` default
                    // would name a parameter this door does not accept.
                    writeFace: 'package-duplicate',
                    ...carriedObjectBody(singular),
                    // [#30319] A copied permission set's grants are the SOURCE
                    // row's, so the unknown-object refusal does not judge the
                    // keys that row holds as stored — the clone door's rule
                    // (#30255) for this door's copy. A platform set may grant on
                    // an optional plugin's object this deployment does not
                    // install (`sys_comment`, `@objectstack/plugin-audit`).
                    // Derived from the stored row, never from the request; a key
                    // the rewrite above renamed is not the source's, and is judged.
                    ...(singular === 'permission' ? { inheritedGrantObjects: storedGrantObjectKeys(body) } : {}),
                    // [#35143, #38595] Every flow this copy plans to write, under
                    // its copy name: the rows go in one at a time, in stored
                    // order, and the rename engine points a copied `subflow` /
                    // `map` step at the COPY's flow, so a caller stored before
                    // its callee would meet a publish gate that holds no such
                    // flow yet. Stated on a flow write only, as the unmanaged
                    // install leg states its own (`copyPlanFlowNames`). The
                    // plan is the gate's word only until the loop ends: the
                    // close below withdraws a caller whose callee failed.
                    ...(singular === 'flow' ? { copyPlanFlowNames } : {}),
                    // [#46730] …and every object it plans to write. A field whose
                    // target is gone is copied as the source holds it.
                    ...(singular === 'object' || singular === 'object_extension'
                        ? { plannedObjectNames: [...plannedObjectNames, ...carriedFieldTargets(rewritten)] }
                        : {}),
                    // [#48282] …and, for an object's own charts, every dataset.
                    ...(singular === 'object' ? { plannedDatasets } : {}),
                    // [#48246] A dataset the source binds is copied as it stands.
                    carriedDatasetNames: boundDatasetNames(rewritten),
                    ...(request.actor ? { actor: request.actor } : {}),
                });
                if (calls.length > 0) {
                    const stored = await readActiveBatchRow(host, { type: singular, name: newName, packageId: request.targetPackageId });
                    const address = {
                        type: singular, name: newName, packageId: request.targetPackageId,
                        prevVersion: before?.version ?? null,
                        writtenHash: stored?.hash ?? null,
                    };
                    writtenCallers.push({
                        name: newName, source: { type: row.type, name: row.name }, calls,
                        undo: async () => {
                            let healError: BatchRowHealError | undefined;
                            try {
                                await undoBatchRowWrite(host, address, {
                                    ...(request.actor ? { actor: request.actor } : {}),
                                    source: 'protocol.duplicatePackage',
                                    message: `undo the copy of ${row.type}/${row.name}: ${calls.every((c) => c.via === 'set') ? 'a permission set' : 'a flow'} it ${singular === 'flow' ? 'calls' : 'names'} was not copied`,
                                });
                            } catch (e) {
                                if (!(e instanceof BatchRowHealError)) throw e;
                                healError = e;
                            }
                            // [#44489] The save ran the mutation projector and the signal for this
                            // address, and an undo rolls neither back: on an environment kernel the
                            // security catalog serves a position or a set from the projector's echo
                            // alone, and would go on resolving the copy. Told as a revert tells them.
                            if (singular !== 'position' && singular !== 'permission') {
                                if (healError) throw healError;
                                return;
                            }
                            const event = {
                                type: singular, name: newName, state: address.prevVersion === null ? 'deleted' as const : 'active' as const, organizationId: null,
                            };
                            const projection = await host.runMutationProjector({ ...event, ...projectorEventPackage(singular, request.targetPackageId) });
                            host.emitMetadataMutation({ ...event, ...mutationEventPackage(request.targetPackageId) });
                            if (healError) throw healError;
                            if (projection && !projection.success) throw new BatchRowHealError(new Error(projection.error ?? 'the projector failed'));
                        },
                    });
                }
                // [#32369] Read back BEFORE the row is answered copied: a read
                // that fails lands the row in `failed[]` alone (the `catch`
                // below), never in both lists.
                if (judging && isBatchObjectType(singular)) {
                    const stored = await readActiveBatchRow(host, { type: singular, name: newName, packageId: request.targetPackageId });
                    const address = {
                        type: singular, name: newName, packageId: request.targetPackageId,
                        prevVersion: before?.version ?? null,
                        // The stamp this copy wrote: an undo of a row it created locks on it.
                        writtenHash: stored?.hash ?? null,
                    };
                    writtenObjects.push({
                        type: singular, name: newName, body: stored?.body ?? rewritten, packageId: request.targetPackageId,
                        source: { type: row.type, name: row.name },
                        undo: () => undoBatchRowWrite(host, address, {
                            ...(request.actor ? { actor: request.actor } : {}),
                            source: 'protocol.duplicatePackage',
                            message: `undo the copy of ${row.type}/${row.name}: the registry refuses it (ADR-0144 D2 and D6)`,
                        }),
                    });
                }
                copied.push({ type: row.type, name: newName });
                if (changed) {
                    const note = labelledAsSaved(changed.note, rewritten);
                    notes.push(note);
                    if (note.code === 'job_switched_off') {
                        switchedOffJobs.push({ note, original: { name: row.name, body: item }, body: rewritten });
                    }
                }
            } catch (e: any) {
                // [#8333 · P10] `failed[].error` is copy-response DATA.
                // Measured on `origin/main` by failing the `sys_metadata`
                // insert under `saveMetaItem`: the field carried `SQLITE_ERROR:
                // no such table: sys_metadata` verbatim.
                //
                // This `try` wraps exactly one call, and `saveMetaItem`'s
                // authored refusals all declare 4xx — the spec rejection is
                // `422 INVALID_METADATA` (measured: the whole "Unrecognized
                // key(s) on this view container … Wrap it: `defineView({ … })`"
                // prescription comes through unchanged), the author-time gate
                // likewise 422, the org/overridability refusals 403. Nothing an
                // author needs is blanked.
                //
                // ⛔ The two sibling `failed[]` pushes ABOVE this one (`the flow
                // does not canonicalize` / `the source item does not convert`)
                // are deliberately untouched: they interpolate authored
                // schema-validation text, not driver text, and #8333 records
                // them as examined-and-left.
                const entry = {
                    type: row.type, name: row.name,
                    error: clientFacingFailureText(e, 'copy failed'),
                };
                failed.push(entry);
                saveFailures.set(entry, e?.message ?? e);
                // [#44817] What it names may still be on its way in.
                if (e?.code === 'INVALID_METADATA') {
                    lastRefusal.set(row, { entry, copiedByThen: copied.length });
                    (isPageRow(row) ? pageRows : otherRows).push(row);
                }
            }
        }
        failed.sort((a, b) => firstTryOf(a) - firstTryOf(b));
        for (const entry of failed) {
            if (!saveFailures.has(entry)) continue;
            console.warn(
                `[protocol.duplicatePackage] copy failed for ${entry.type}/${entry.name} → `
                + `'${request.targetPackageId}': ${saveFailures.get(entry)}`,
            );
        }
        // [#38595] The flow plan, settled. The publish gate passed every
        // copied caller on the plan's word, but this copy is best-effort: a
        // planned flow can still land in `failed[]` (it does not canonicalize,
        // does not convert, its rename collides, or the save door refuses it).
        // A caller of such a flow would be copied calling a flow that exists
        // nowhere, which is what the gate refuses, and whether it was copied
        // would depend on the stored order. So every copied caller of a planned
        // flow that was not written is taken back out of the copy, through the
        // same undo the object settle uses, and reported in `failed[]` naming
        // that callee. Transitive: a caller taken back is itself not written,
        // so its own callers go too, until nothing changes.
        //
        // [#38685] A caller is every copied item that names a planned flow at
        // a flow reference site, not only a flow: a flow action whose `target`
        // the rename pointed at the copy's flow was otherwise stored running a
        // flow that exists nowhere, and answered 404 "flow not found" at run
        // time. Only a withdrawn FLOW makes its own callers go; a withdrawn
        // action names no flow anyone calls.
        //
        // [#44489] The permission sets the copy renames, settled the same way:
        // an item that names a set this copy did not write is taken back, or
        // it would hand out whatever set another owner holds under that name.
        // A withdrawn set (its allowlist named one) makes its own namers go.
        //
        // [#48282] So is an object that charts a dataset this copy did not write.
        {
            // A flow and a set may share a name, so each is kept under its type.
            const keyOf = (type: string, name: string) => `${type}/${name}`;
            const calledKey = (c: PlannedCall) => keyOf(c.via === 'set' ? 'permission' : c.via === 'chart' ? 'dataset' : 'flow', c.flow);
            const written = new Set(copied.map((c) => keyOf(PLURAL_TO_SINGULAR[c.type] ?? c.type, c.name)));
            const notWritten = new Map<string, string>();
            for (const [type, noun, plan] of [
                ['flow', 'flow', planFlowSources], ['permission', 'permission set', planSetSources], ['dataset', 'dataset', planDatasetSources],
            ] as const) {
                for (const [copyName, sourceName] of plan) {
                    if (!written.has(keyOf(type, copyName))) notWritten.set(keyOf(type, copyName), `the copy of ${noun} '${sourceName}' is in failed[]`);
                }
            }
            let live = writtenCallers;
            for (;;) {
                const withdrawn = live.filter((w) => w.calls.some((c) => notWritten.has(calledKey(c))));
                if (withdrawn.length === 0) break;
                live = live.filter((w) => !withdrawn.includes(w));
                for (const w of withdrawn) {
                    const call = w.calls.find((c) => notWritten.has(calledKey(c)))!;
                    const callee = call.flow;
                    const sourceType = PLURAL_TO_SINGULAR[w.source.type] ?? w.source.type;
                    const isFlow = sourceType === 'flow';
                    const calledNoun = call.via === 'set' ? 'permission set' : call.via === 'chart' ? 'dataset' : 'flow';
                    const at = copied.findIndex((c) => c.name === w.name && c.type === w.source.type);
                    if (at !== -1) copied.splice(at, 1);
                    // Taken back here, so the object settle below never judges or undoes it again.
                    const asObject = writtenObjects.findIndex((o) => o.name === w.name && o.source.type === w.source.type);
                    if (asObject !== -1) writtenObjects.splice(asObject, 1);
                    const names = call.via === 'step'
                        ? `calls flow '${callee}' through a subflow or map step`
                        : call.via === 'target'
                            ? `runs flow '${callee}' through its flow action \`${call.at}\``
                            : call.via === 'set'
                                ? `names permission set '${callee}' at \`${call.at}\``
                                : call.via === 'chart'
                                    ? `charts dataset '${callee}' at \`${call.at}\``
                                    : `names flow '${callee}' at its flow reference \`${call.at}\``;
                    const reason = `the copy '${w.name}' ${names}, but this `
                        + `duplicate did not write '${callee}' (${notWritten.get(calledKey(call))}), so the copy was withdrawn with it; `
                        + `fix that ${calledNoun}, then copy again.`;
                    let undoError: unknown;
                    try {
                        await w.undo();
                    } catch (e) {
                        undoError = e;
                    }
                    failed.push({
                        type: w.source.type,
                        name: w.source.name,
                        error: undoError === undefined
                            ? reason
                            : undoError instanceof BatchRowHealError
                                ? `${reason} The copy '${w.name}' was taken back, but the registry could not be put back `
                                    + `(${clientFacingFailureText(undoError.healError, 'heal failed')}) and may serve it until the server restarts.`
                                : `${reason} The copy '${w.name}' could not be taken back `
                                    + `(${clientFacingFailureText(undoError, 'undo failed')}): it is stored although it ${isFlow ? 'calls' : 'names'} a ${calledNoun} that was not copied; `
                                    + 'delete it, then copy the corrected source again.',
                    });
                    console.warn(
                        `[protocol.duplicatePackage] the copy of ${w.source.type}/${w.source.name} → `
                        + `'${request.targetPackageId}' ${isFlow ? 'calls' : 'names'} '${callee}', which was not copied, and `
                        + `${undoOutcomeForLog(undoError)}`,
                    );
                    if (isFlow) notWritten.set(keyOf('flow', w.name), `the copy of flow '${w.source.name}' was withdrawn`);
                    if (sourceType === 'permission') notWritten.set(keyOf('permission', w.name), `the copy of permission set '${w.source.name}' was withdrawn`);
                }
            }
        }
        // [#32369, ADR-0144 D2 and D6] The copied objects as ONE unit, after the
        // copy's own registrations: a row whose pair the registry refuses — at
        // its registration (D6's roll-up door, only logged at the write-through)
        // or once the whole copy is in (the follow door, which no registration
        // asks) — is taken back out of the copy, its address put back as it was,
        // and reported here in `failed[]` with the registry's own refusal, never
        // in `copied[]`. Judged after the loop, not per row, so a row whose pair
        // a later sibling of this copy completes is copied (#29673). See
        // `batch-object-registration.ts`.
        for (const out of await settleBatchObjectRows(host, writtenObjects)) {
            const at = copied.findIndex((c) => c.name === out.row.name && c.type === out.row.source.type);
            if (at !== -1) copied.splice(at, 1);
            const refusal = clientFacingFailureText(out.refusal, 'copy failed');
            failed.push({
                type: out.row.source.type,
                name: out.row.source.name,
                error: out.undoError === undefined
                    ? refusal
                    : out.undoError instanceof BatchRowHealError
                        ? `${refusal} The copy '${out.row.name}' was taken back, but the registry could not be put back `
                            + `(${clientFacingFailureText(out.undoError.healError, 'heal failed')}) and may serve it until the server restarts.`
                        : `${refusal} The copy '${out.row.name}' could not be taken back `
                            + `(${clientFacingFailureText(out.undoError, 'undo failed')}): it is stored although the registry refuses it; `
                            + 'delete it, then copy the corrected source again.',
            });
            console.warn(
                `[protocol.duplicatePackage] the copy of ${out.row.source.type}/${out.row.source.name} → `
                + `'${request.targetPackageId}' was refused by the registry and `
                + `${undoOutcomeForLog(out.undoError)}: `
                + `${out.refusal.message}`,
            );
        }
        // A copy taken back above is in `failed[]`, and nothing is noted of it.
        const standing = notes.filter((note) => copied.some((c) => c.type === note.type && c.name === note.name));
        // [ADR-0153 D3] A copied job that writes its original's records is said
        // so: switched on, the two run into one object.
        for (const { note, original, body } of switchedOffJobs) {
            const sharedObject = sharedObjectOfCopiedJob(
                host.engine,
                { packageId: request.sourcePackageId, ...original },
                { packageId: request.targetPackageId, name: note.name, body },
            );
            if (sharedObject) note.sharedObject = sharedObject;
        }
        return {
            success: failed.length === 0 && copied.length > 0,
            copiedCount: copied.length,
            failedCount: failed.length,
            targetPackageId: request.targetPackageId,
            copied,
            failed,
            ...(standing.length > 0 ? { notes: standing } : {}),
        };
    }

    /** The body of `ObjectStackProtocolImplementation#importUnmanagedPackage`; the method's docblock there is its contract. */
    static async importUnmanagedPackage(host: Pick<ProtocolHost, 'applyRegistryWriteThrough' | 'classifyObjectContribution' | 'convertStoredItem' | 'engine' | 'ensureObjectStorage' | 'findEnvironmentRows' | 'installPackage' | 'isRuntimeCreateAllowed' | 'objectRegistrationRefusal' | 'overlayPackageMismatchError' | 'refuseOrganizationScopedWrite' | 'resolveFlowCanonicalizer' | 'rollBackUnmanagedImport' | 'saveMetaItem' | 'unmanagedImportCollisions'> & FormReadHost, request: ImportUnmanagedPackageRequest & { actor?: string; seedData?: boolean },): Promise<ImportUnmanagedPackageAnswer> {
        const rawSourceId = (request as { manifest?: { id?: unknown } } | undefined)?.manifest?.id;
        const sourceLabel = typeof rawSourceId === 'string' && rawSourceId !== '' ? rawSourceId : '(unnamed)';
        // 1. FIRST, as on every package write verb.
        host.refuseOrganizationScopedWrite(`Package '${sourceLabel}'`, request);

        // 2. The request, through its published declaration. The keys that
        //    are never a body's — the door's `actor`, the door's `seedData`
        //    (#30808: the installer asked for the sample data), and the
        //    organization the refusal above has already judged — are read off
        //    before the parse.
        const { actor, seedData, organizationId: _scopeJudgedAbove, ...body } =
            (request ?? {}) as ImportUnmanagedPackageRequest & { actor?: string; seedData?: boolean; organizationId?: unknown };
        const declared = ImportUnmanagedPackageRequestSchema.safeParse(body);
        if (!declared.success) {
            const issues = zodIssuesToMetadataIssues(declared.error.issues);
            throw Object.assign(
                new Error(`Invalid unmanaged install request: ${metadataIssueHeadline(issues)}.`),
                { statusCode: 400, issues },
            );
        }

        // 3. The deployment walls organizations: nothing is read or written.
        const walled = unmanagedInstallPostureRefusal(sourceLabel);
        if (walled) throw walled;

        // 4. Everything the body alone can answer.
        const plan = planUnmanagedImport(declared.data.manifest, {
            ...(declared.data.targetPackageId !== undefined ? { targetPackageId: declared.data.targetPackageId } : {}),
            ...(declared.data.targetName !== undefined ? { targetName: declared.data.targetName } : {}),
            // [#30794] Rename-on-install: judged by the plan, applied by the
            // duplicate's own engine (`package-namespace-rename.ts`).
            ...(declared.data.targetNamespace !== undefined ? { targetNamespace: declared.data.targetNamespace } : {}),
            // [#30808] Each dataset as a `seed` item of the base: the receipt.
            ...(seedData === true ? { seedData: true } : {}),
            // The save door's own predicate — registry-only, the hatch unread.
            isRuntimeCreatable: (type) => host.isRuntimeCreateAllowed(type),
            // The save door's own schema, asked which types declare the
            // `protection` block the copy strips (ADR-0010 Phase 4.3).
            protectionDeclarationOf: (type) => overlaySchemaDeclaredKey(type, 'protection'),
            loadOrderOf: (type) =>
                DEFAULT_METADATA_TYPE_REGISTRY.find((entry) => entry.type === type)?.loadOrder ?? Number.MAX_SAFE_INTEGER,
        });
        const { sourcePackageId, targetPackageId, namespace, rename } = plan;

        // 5. The handshake `installPackage` asks too — asked here so a refusal
        //    precedes the base.
        assertProtocolCompat(declared.data.manifest);
        assertPlatformRelease(declared.data.manifest);

        // 6. A NEW base, under a namespace nobody owns.
        const registry: any = (host.engine as any).registry;
        if (registry?.getPackage?.(targetPackageId) || (host.engine as any).manifests?.has?.(targetPackageId)) {
            throw Object.assign(new Error(
                `Package '${targetPackageId}' already exists. An unmanaged install of '${sourcePackageId}' writes into a `
                + 'NEW base, never into an existing one. Name another `targetPackageId`, or uninstall '
                + `'${targetPackageId}' first.`,
            ), { code: 'RESOURCE_CONFLICT', status: 409, details: { targetPackageId } });
        }
        const owners: unknown = registry?.getNamespaceOwners?.(namespace);
        if (Array.isArray(owners) && owners.length > 0) {
            const named = owners.map((o) => `'${String(o)}'`).join(', ');
            throw Object.assign(new Error(
                rename
                    // [#30794] The namespace the request named is someone else's.
                    ? `The namespace '${namespace}' named by \`targetNamespace\` is already owned by ${named}, so the `
                        + `unmanaged copy of '${sourcePackageId}' cannot take it. Name another \`targetNamespace\`, or `
                        + 'uninstall that package first.'
                    : `The namespace '${namespace}' of package '${sourcePackageId}' is already owned by `
                        + `${named}. The unmanaged copy keeps the source namespace, `
                        + 'so it cannot sit beside a package that owns it — a managed install of this same package '
                        + 'included. Uninstall that package first, keep the managed install, or install the copy '
                        + 'under a namespace of its own with `targetNamespace`.',
            ), { code: 'RESOURCE_CONFLICT', status: 409, details: { namespace, owners } });
        }

        // 7. Today's protocol, item by item — the conversion a managed install
        //    applies to an artifact, so an older package imports as it installs.
        //    Converted under the name the package declares it, as the duplicate
        //    converts a source row; then, when the copy is renamed, rewritten by
        //    the duplicate's own engine — after the conversion, as the duplicate
        //    rewrites — every refusal it meets raised before the base exists.
        const canonicalizeFlow = plan.items.some((i) => i.type === 'flow') ? host.resolveFlowCanonicalizer() : undefined;
        let prepared: Array<{ type: string; name: string; item: unknown }> = [];
        const unconvertible: string[] = [];
        const unrenamable: UnmanagedImportRenameRefusal[] = [];
        for (const planned of plan.items) {
            const declaredName = planned.sourceName ?? planned.name;
            let converted: unknown;
            try {
                if (planned.type !== 'flow') {
                    converted = host.convertStoredItem(planned.type, planned.body);
                } else if (!canonicalizeFlow) {
                    // No engine in this process: the body as declared, exactly as
                    // `duplicatePackage` copies it; the save door still judges it.
                    converted = planned.body;
                } else {
                    converted = canonicalizeFlow(declaredName, planned.body).storable;
                }
            } catch (e: any) {
                unconvertible.push(`${planned.type} '${declaredName}': ${e?.message ?? String(e)}`);
                continue;
            }
            // The stored seam yields no item of this body (ADR-0160 D7: an
            // action of the retired type): nothing is imported for it.
            if (converted === undefined) continue;
            // [#30808] A seed item's records are data: the plan already named
            // its object as the copy names it, and the free-text rewrite below
            // would turn any record value spelled like an object name.
            // [#39358] Its `dependsOn` names objects too, and follows the
            // rename (`rewriteSeed`, the duplicate's own seed rule): left as the
            // source spelled it, the copy's seed load refused every name.
            if (rename === undefined) {
                prepared.push({ type: planned.type, name: planned.name, item: converted });
                continue;
            }
            if (planned.type === UNMANAGED_SEED_TYPE) {
                prepared.push({ type: planned.type, name: planned.name, item: rename.rewriteSeed(converted, { objectNamed: true }) });
                continue;
            }
            const outcome = rename.rewrite(planned.type, declaredName, converted);
            if ('refusal' in outcome) {
                unrenamable.push({ type: planned.type, name: declaredName, reason: outcome.refusal });
                continue;
            }
            prepared.push({ type: planned.type, name: planned.name, item: outcome.item });
        }
        if (unconvertible.length > 0) {
            throw Object.assign(new Error(
                `Package '${sourcePackageId}' cannot be installed unmanaged: ${unconvertible.length} item(s) do not convert `
                + `to this runtime's protocol — ${unconvertible.slice(0, 3).join('; ')}`
                + `${unconvertible.length > 3 ? ` (+${unconvertible.length - 3} more)` : ''}. Rebuild the package against `
                + 'this protocol, then install again.',
            ), { code: 'INVALID_METADATA', status: 422 });
        }
        if (unrenamable.length > 0) throw unmanagedInstallRenameRefusal(sourcePackageId, namespace, unrenamable);
        // 8. Every name the copy would take, against the environment and the
        //    managed packages — the save door would refuse or overlay them.
        const collisions = await host.unmanagedImportCollisions(plan.items);
        if (collisions.length > 0) {
            throw Object.assign(new Error(
                `Package '${sourcePackageId}' cannot be installed unmanaged: ${collisions.length} of its names are already `
                + `taken — ${collisions.slice(0, 3).map((c) => `${c.type} '${c.name}' (${c.heldBy})`).join('; ')}`
                + `${collisions.length > 3 ? ` (+${collisions.length - 3} more)` : ''}. `
                + (rename
                    ? `The copy takes every name the package declares, renamed into namespace '${namespace}', so remove `
                        + 'or rename the items that hold them, or name another `targetNamespace`, then install again.'
                    : 'The copy keeps every name the package declares, so remove or rename the items that hold them, '
                        + 'or install it under a namespace of its own with `targetNamespace`, then install again.'),
            ), { code: 'RESOURCE_CONFLICT', status: 409, details: { collisions } });
        }

        // 9. [#43630, ADR-0159 ruled question 3] A public address is one form's:
        //    a copied form whose address another form holds, or an earlier form
        //    of this package, is written without its link and named in `notes`,
        //    never refused whole. Judged on the occupancy before the first save
        //    (`package-duplicate-notes.ts`), so a refusal of any other cause
        //    still rolls the copy back.
        const addressed = await withoutHeldPublicLinks(prepared, () => heldPublicFormSlugs(host));
        prepared = addressed.items;
        const { notes } = addressed;

        // [#40347] The base, claimed for this copy alone: the id is judged
        // again at the write, in the same turn as the claim, because the checks
        // above awaited — a concurrent copy of the same package may have
        // written it meanwhile, or be writing it now. The loser is refused
        // `409 RESOURCE_CONFLICT` with nothing written; the claim is held until
        // this copy has settled, its rollback included, and the rollback
        // removes the base only while it is still the row this copy wrote
        // (`unmanaged-import-base-claim.ts`).
        const claim = claimUnmanagedImportBase(registry, { sourcePackageId, targetPackageId });
        try {
            // The base. Not best-effort: a refusal here is the import's, and
            // `installPackage` leaves nothing behind when it refuses.
            // [#31530] The base row as its own write answered it, door-only beside
            // the published request: the answer's `baseInstance`, so a caller that
            // ties a record to the row instance never reads the row back.
            let baseInstance: StoredPackageRow | undefined;
            const onStoredRow = (row: StoredPackageRow): void => { baseInstance = row; };
            const installed = await host.installPackage({ manifest: plan.baseManifest, onStoredRow } as InstallPackageRequest & InstallPackageStoredRowHook);
            claim.recordBase(installed?.package);

            const copied: Array<{ type: string; name: string }> = [];
            // [#35143] Every flow this install writes: the items go in one at a
            // time, in the package's order, so a flow whose `subflow` / `map` step
            // calls a sibling declared after it would meet a publish gate that
            // holds no such flow yet. Stated on each flow write
            // (`copyPlanFlowNames`), the sibling resolves, as a flow of a
            // `publishPackageDrafts` batch does.
            const copyPlanFlowNames = prepared
                .filter((p) => (PLURAL_TO_SINGULAR[p.type] ?? p.type) === 'flow')
                .map((p) => p.name);
            // [#46730] …and every object, for the fields that point at one
            // written after them. The import is all-or-nothing, so each name is
            // an object once it ends.
            const plannedObjectNames = prepared
                .filter((p) => (PLURAL_TO_SINGULAR[p.type] ?? p.type) === 'object')
                .map((p) => p.name);
            // [#48282] …and every dataset, for the charts of an item written before it.
            const plannedDatasets = plannedDatasetsOf(prepared);
            // [#45379] The items are saved as one batch of audit rows, and each
            // object's table is asked for once (`unmanaged-import-saves.ts`).
            const storage = new ImportedObjectStorage(host.engine);
            await asOneAuditBatch(host.engine, async () => {
                for (const item of prepared) {
                    try {
                        const saved = await host.saveMetaItem({
                            type: item.type,
                            name: item.name,
                            item: item.item,
                            mode: 'publish',
                            packageId: targetPackageId,
                            // Server-stated, as on every face: no body reaches this field.
                            writeFace: 'package-unmanaged-import',
                            ...carriedObjectBody(PLURAL_TO_SINGULAR[item.type] ?? item.type),
                            // [#30319] No `inheritedGrantObjects`, deliberately: the
                            // package is the request's body, not a stored row, so its
                            // permission sets are new writes and every grant is judged.
                            ...((PLURAL_TO_SINGULAR[item.type] ?? item.type) === 'flow' ? { copyPlanFlowNames } : {}),
                            plannedObjectNames,
                            plannedDatasets,
                            ...(actor ? { actor } : {}),
                        });
                        copied.push({ type: item.type, name: item.name });
                        if (isBatchObjectType(PLURAL_TO_SINGULAR[item.type] ?? item.type)) storage.recordSave(item.name, saved?.advisories);
                    } catch (e: any) {
                        throw await host.rollBackUnmanagedImport(e, {
                            sourcePackageId, targetPackageId, failed: item, copiedCount: copied.length, actor,
                            ownsBase: claim.ownsBase,
                        });
                    }
                }
            });

            // [#32369, ADR-0144 D2 and D6] The copied objects as ONE unit, once all
            // of them are in: a row whose pair the registry refuses — at its
            // registration (D6's roll-up door, only logged at the write-through) or
            // once the whole copy is in (the follow door, which no registration
            // asks) — fails the import as a write refusal of that row does, and the
            // same rollback removes the base, so nothing of the package remains
            // stored unregistered. Judged after the loop, so a row whose pair a
            // later item of the package completes installs (#29673). The rows that
            // pass are registered again in package order, so a row the write-through
            // refused only because its sibling was not in yet is served.
            const objectRows: BatchObjectRow[] = [];
            const objects = canJudgeBatchObjects(host)
                ? prepared
                    .map((item) => ({ ...item, type: PLURAL_TO_SINGULAR[item.type] ?? item.type }))
                    .filter((item) => isBatchObjectType(item.type))
                : [];
            const stored = objects.length > 0 ? await readImportedObjects(host, targetPackageId) : undefined;
            for (const { type, name, item } of objects) {
                const body = stored?.bodyOf(type, name);
                // Another writer removed the row since: its table may be gone too.
                if (body === undefined) storage.forget(name);
                objectRows.push({ type, name, body: body ?? item, packageId: targetPackageId });
            }
            const verdict = judgeBatchObjectRegistrations(host, objectRows);
            const [refusedAt, refusal] = [...verdict.refused][0] ?? [];
            if (refusedAt !== undefined && refusal !== undefined) {
                const failedRow = objectRows[refusedAt]!;
                throw await host.rollBackUnmanagedImport(refusal, {
                    sourcePackageId,
                    targetPackageId,
                    failed: prepared.find((p) => p.name === failedRow.name && (PLURAL_TO_SINGULAR[p.type] ?? p.type) === failedRow.type) ?? failedRow,
                    copiedCount: copied.length,
                    actor,
                    ownsBase: claim.ownsBase,
                });
            }
            await registerAdmittedBatchRows(host, objectRows, verdict.order);
            await syncAdmittedBatchStorage(host, objectRows, verdict.order.filter((i) => !storage.isCurrent(objectRows[i]!.name)));

            return {
                sourcePackageId,
                ...(plan.sourceVersion !== undefined ? { sourceVersion: plan.sourceVersion } : {}),
                targetPackageId,
                namespace,
                // [#30794] The provenance of every renamed name.
                ...(rename !== undefined ? { sourceNamespace: plan.sourceNamespace } : {}),
                copiedCount: copied.length,
                copied,
                // Planned before the base existed; every item was written, so every
                // lock listed was dropped from a copy that now exists.
                strippedLocks: plan.strippedLocks,
                // Every form named was written, without the link it names.
                ...(notes.length > 0 ? { notes } : {}),
                ...(baseInstance !== undefined ? { baseInstance } : {}),
            };
        } finally {
            claim.release();
        }
    }

    /** The body of `ObjectStackProtocolImplementation#listCommits`; the method's docblock there is its contract. */
    static async listCommits(host: Pick<ProtocolHost, 'findEnvironmentRows' | 'parseCommitItems' | 'rethrowUnlessMetadataStoreUnprovisioned'>, request: {
            packageId: string;
            limit?: number;
        }): Promise<Array<{
            id: string;
            operation: 'apply' | 'revert';
            message?: string;
            actor?: string;
            aiModel?: string;
            parentCommitId?: string;
            itemCount: number;
            /**
             * [#23073] `member` — the bundle member the item is (`'zh-CN'`, the
             * canonical `'en-US'`), as the stored revert plan records it; absent
             * for a type with no members.
             */
            items: Array<{ type: string; name: string; member?: string; existedBefore: boolean; prevVersion: number | null; writtenVersion?: number | null }>;
            createdAt?: string;
        }>> {
        try {
            // [ADR-0131 D6] The environment's timeline, whoever asks. A legacy organization-scoped commit row is
            // refused at boot (the v18 boot refusal, ADR-0131 D10 item 5) and
            // never served — the same rule as the legacy `sys_metadata` rows
            // it recorded, which no read serves either. So the timeline an
            // operator reverts from ({@link rollbackToPackageCommit} filters
            // this list) holds exactly the commits whose changes the reads
            // serve, and no organization's history is shown to another
            // organization's operator.
            const where: Record<string, unknown> = { package_id: request.packageId };
            // [#21908, ADR-0096 D5] The explicit system opt-in: the commit ledger is a
            // platform store the door already authorized. Principal-less, the
            // engine refuses it.
            const rows = (await host.findEnvironmentRows('sys_metadata_commit', {
                where,
                ...(request.limit ? { limit: request.limit } : {}),
                context: { isSystem: true },
            })) as any[];
            const mapped = rows.map((r) => ({
                id: r.id,
                operation: (r.operation ?? 'apply') as 'apply' | 'revert',
                ...(r.message ? { message: r.message } : {}),
                ...(r.actor ? { actor: r.actor } : {}),
                ...(r.ai_model ? { aiModel: r.ai_model } : {}),
                ...(r.parent_commit_id ? { parentCommitId: r.parent_commit_id } : {}),
                itemCount: typeof r.item_count === 'number' ? r.item_count : 0,
                // [#23073] The declared item (`ListPackageCommitsResponseSchema`),
                // with the plan item's stored member — the one `revertCommit`
                // acts on — on every item of a bundled type: absent there means
                // the canonical member, which is spelled out here.
                items: host.parseCommitItems(r.items).map(({ member: stored, ...item }) => {
                    const member = bundleMemberDiscriminator(item.type, stored);
                    return member === undefined ? item : { ...item, member };
                }),
                // [#14038] Canonicalise the ONE driver materialisation this
                // column is measured to produce (a valid JS `Date`, on
                // Postgres/MySQL); every other shape — including an
                // Invalid `Date` — passes through unchanged. See {@link
                // isoFromValidDate}.
                ...(r.created_at ? { createdAt: isoFromValidDate(r.created_at) as string } : {}),
            }));
            // Newest-first; tolerate drivers that don't order by returning
            // insertion order, then sort by the audit instant.
            //
            // [#13995] The comparison is on INSTANTS, not on the raw column's
            // `String()` spelling.
            // The comment here used to say "sort by the ISO timestamp" - an
            // assumption written down and never verified, and false on the
            // production default driver: Postgres and MySQL materialise this
            // column as a JS `Date`, whose string spelling LEADS WITH THE WEEKDAY
            // NAME, so this timeline was ordered `Fri < Mon < Sat < ...` while
            // claiming newest-first. See {@link compareAuditInstants}.
            mapped.sort((a, b) => compareAuditInstants(b.createdAt, a.createdAt));
            return mapped;
        } catch (error) {
            // [#5980] Benign (the table has not been provisioned) falls through;
            // everything else is a read that did not happen and leaves as a 503.
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata_commit');
            return [];
        }
    }

    /**
     * The commit {@link revertCommit} reverts and {@link rollbackToPackageCommit}
     * rolls back to, read by its id: `COMMIT_NOT_FOUND` (404) when there is
     * none.
     *
     * [ADR-0131 D6] A commit recorded in a legacy organization's layer
     * describes organization-scoped rows; reverting it, or rolling back to it,
     * would write them. [ADR-0131 D7] The commit ledger declares no
     * organization column, so the engine row never carries one: the commit's
     * organization is read off the physical column, on a database the
     * ceremony has not migrated, and such a commit is refused by name
     * (`NOT_OVERRIDABLE`, 403). [#23609] Both doors read it here: the rollback
     * used to read it through {@link findEnvironmentRow}, which leaves the
     * legacy commit out, and answered `COMMIT_NOT_FOUND` for a commit that is
     * there.
     *
     * [ADR-0067] With `packageId`, a commit of ANOTHER package is not found
     * either: the package a caller names (the REST doors' path id) decides
     * which commits it can act on, so a commit id copied from the wrong
     * package is answered `COMMIT_NOT_FOUND` naming that package, before
     * anything is written. Without it (an in-process caller that names no
     * package) any commit is read, as before.
     */
    static async readRevertableCommit(host: Pick<ProtocolHost, 'engine' | 'legacyOrganizationRowsOf' | 'organizationScopedWriteRefusal'>, commitId: string, packageId?: string): Promise<any> {
        // [#21908, ADR-0096 D5] The explicit system opt-in: the commit ledger is a
        // platform store the door already authorized; the protocol scopes the
        // `where` by organization itself. Principal-less, the engine refuses it.
        const row = (await host.engine.findOne('sys_metadata_commit', { where: { id: commitId }, context: { isSystem: true } })) as any;
        if (!row) {
            const err: any = new Error(`No commit '${commitId}'.`);
            err.code = 'COMMIT_NOT_FOUND';
            err.status = 404;
            throw err;
        }
        if (packageId !== undefined && String(row.package_id) !== packageId) {
            const err: any = new Error(`No commit '${commitId}' in package '${packageId}'.`);
            err.code = 'COMMIT_NOT_FOUND';
            err.status = 404;
            throw err;
        }
        const legacyCommits = await host.legacyOrganizationRowsOf('sys_metadata_commit');
        const legacy = host.organizationScopedWriteRefusal(
            `Commit '${commitId}'`,
            legacyCommits.get(String(row.id)) ?? null,
            'It records a change to that organization\'s legacy layer, which no write reaches any more.',
        );
        if (legacy) throw legacy;
        return row;
    }

    /**
     * The body of `ObjectStackProtocolImplementation#revertCommit`; the
     * method's docblock there is its contract, and three of its rules are
     * stated here, where they run:
     *
     * - **The walk order** ({@link revertWalkOrder}): the plan's items newest
     *   first, so an item is taken back before an item it depends on (a view
     *   before the new object it binds), except that every `form` item is
     *   walked after every `view` row the commit edited (ADR-0159 D5). Each
     *   other item keeps its newest-first place. A restore whose body
     *   a judge refused is asked again once the revert has changed another
     *   row ({@link revertWalk}): a view that names a field again is judged
     *   with the object that holds the field back in place. So is a removal
     *   refused because something still holds the item: what holds it can be of
     *   the same commit.
     * - **The hold** ({@link editedViewsNotPutBack}, ADR-0067 D3): a `form`
     *   item is taken back only once every `view` row the commit edited stands
     *   again. While one is in `failed[]`, the form goes into `failed[]` too,
     *   nothing written, and stays as published; the commit's other items,
     *   of every other type, are still reverted. A `view` row the caller kept
     *   (below) is such a row.
     * - **The question** (ADR-0067 D3, amendment of 2026-12-24): the revert
     *   compares every item with the version the commit wrote before it
     *   writes anything (`protocol-commit-changed-since.ts` holds the rule).
     *   An item edited, deleted or created again since, or one the commit
     *   records no written version for, refuses the whole revert `409
     *   COMMIT_REVERT_CONFIRMATION_REQUIRED` with nothing written, naming
     *   each such item, unless the request carries `laterEdits`: `'keep'`
     *   leaves those items as they are and reverts the rest (`kept[]`),
     *   `'replace'` reverts them too (`replaced[]`). A
     *   `findingSet` that is not the set standing now is refused the same
     *   way. When every item is kept, nothing is written, no revert commit is
     *   recorded and `success` is true. Each write is pinned to the row
     *   version that was compared: a save that lands in between is reported
     *   in `failed[]` (`METADATA_CONFLICT`) and is not overwritten. An item
     *   whose restore is refused by a judge that no other item of the commit
     *   can lift is not asked about: `'keep'` keeps it (`kept[]`), otherwise its
     *   refusal is in `failed[]`. The items of one revert are still not one transaction.
     */
    static async revertCommit(host: Pick<ProtocolHost, 'authoringChannel' | 'facade' | 'getServicesRegistry' | 'receiptVersion' | 'storedOverlayEntries' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'applyRegistryWriteThrough' | 'emitMetadataMutation' | 'engine' | 'ensureObjectStorage' | 'ensureOverlayIndex' | 'findEnvironmentRow' | 'findEnvironmentRows' | 'getOverlayRepo' | 'isArtifactBacked' | 'namedBaseOverlayWriteRefusal' | 'parseCommitItems' | 'permissionSetNameCollisionRefusal' | 'readRevertableCommit' | 'recordPackageCommit' | 'refuseOrganizationScopedWrite' | 'restoreArtifactRegistryView' | 'restoreWriteFor' | 'runMutationProjector'>, request: {
            commitId: string;
            /**
             * The package the commit must belong to (ADR-0067): a commit of any
             * other package is refused `COMMIT_NOT_FOUND` (404) and nothing is
             * written. Optional for in-process callers that name no package.
             */
            packageId?: string;
            actor?: string;
        } & RevertCommitChoice): Promise<{
            success: boolean;
            revertedCount: number;
            failedCount: number;
            reverted: Array<{ type: string; name: string; action: 'removed' | 'restored' }>;
            failed: Array<{ type: string; name: string; error: string; code?: string }>;
            revertCommitId?: string;
            advisories?: RuntimeAuthoringIssue[];
        } & RevertCommitChangedSince> {
        // [ADR-0131 D6] FIRST: an organization-scoped revert is refused.
        host.refuseOrganizationScopedWrite(
            `Commit '${request.commitId}'`, request,
        );
        await host.ensureOverlayIndex();
        const row = await host.readRevertableCommit(request.commitId, request.packageId);
        // [#29414] The package whose rows this commit's plan describes: every
        // item's rows are read, removed and restored under it below.
        const commitPackageId: string = row.package_id;
        const items = host.parseCommitItems(row.items);
        // [#44491] A commit of the move door: each item it records as created
        // stood before it, loose, and is moved back out rather than removed.
        const movedIn = isMoveInCommit(row);
        // [ADR-0067 D3] Every item is compared with what stands now BEFORE
        // the first write (`protocol-commit-changed-since.ts`). One changed
        // since, or one the commit cannot be compared for, refuses the whole
        // revert until the caller chooses; so does a choice that names a set
        // of findings other than the one standing now.
        // …except an item whose restore is refused whatever else this revert
        // does ({@link standingRestoreRefusal}): no question, `keep` keeps it, otherwise its refusal is
        // in `failed[]`. Any other refusal of a restore stays a finding: an
        // earlier item of the walk can lift it.
        const restoreWrite = (it: CommitPlanItem) => host.restoreWriteFor(
            PLURAL_TO_SINGULAR[it.type] ?? it.type, it.name, commitPackageId,
            host.isArtifactBacked(it.type, it.name), 'protocol.revertCommit', request.actor,
        );
        /** The restore's refusal of the row it writes (the named base, the type gate): one text for the comparison and the walk. */
        const restoreTargetRefusal = (it: CommitPlanItem): Error | null => {
            const target = { type: PLURAL_TO_SINGULAR[it.type] ?? it.type, name: it.name, packageId: commitPackageId };
            return host.namedBaseOverlayWriteRefusal({ ...target, ...memberOption(it.member) }, 'rollback')
                ?? organizationCustomizationTypeRefusal(host.engine, target, 'rollback');
        };
        // The refusals of a restore that no other item of this commit can lift, each asked of the judge
        // the restore itself asks: the row it writes, a name another package defines now, a name people hold.
        const standingRestoreRefusal = async (it: CommitPlanItem, body: unknown): Promise<Error | null | undefined> => {
            const singular = PLURAL_TO_SINGULAR[it.type] ?? it.type;
            return restoreTargetRefusal(it)
                ?? await host.permissionSetNameCollisionRefusal(singular, it.name, commitPackageId, 'restore', body)
                ?? await heldNameCreateRefusal(host, singular, it.name, commitPackageId, request.actor);
        };
        const compared = await compareCommitWithLive(host, row, items, standingRestoreRefusal);
        const staleFindingSet = request.findingSet !== undefined && request.findingSet !== compared.findingSet;
        if (compared.findings.length > 0 && (request.laterEdits === undefined || staleFindingSet)) {
            throw commitRevertConfirmationRequired(request.commitId, compared, staleFindingSet);
        }
        // The items changed since that the caller kept or had reverted: named on the answer, omitted when empty.
        const kept: ChangedSinceItem[] = [];
        const replaced: ChangedSinceItem[] = [];
        // #4556 — threaded into repo.put/delete → `recorded_by`; NULL when the
        // revert carries no human actor.
        const actor = request.actor ?? null;
        const reverted: Array<{ type: string; name: string; action: 'removed' | 'restored' }> = [];
        const failed: Array<{ type: string; name: string; error: string; code?: string }> = [];
        // [#33563] The revert's own plan, one item per row the walk changed —
        // whether or not that item then reached `reverted[]`. An item whose row
        // was written and whose registry, storage or projection step failed is
        // reported in `failed[]`, and its row change is still recorded here, so
        // the append-only history holds every row the revert moved.
        // [#22877] Each item carries the member it changed; the response keeps
        // its declared keys.
        const revertPlan: CommitPlanItem[] = [];
        // [#32700] Each object whose stored computed fields an item changes,
        // captured as served BEFORE the revert's first registry change of it, and
        // filled once after the loop and the commit row (one walk an object, as the package
        // publish door fills its batch); the objects whose storage sync was
        // refused; and what the answer reports on `advisories`.
        const storedExpressions = new Map<string, StoredExpressionFillCapture>();
        const storageRefusedObjects = new Set<string>();
        const advisories: RuntimeAuthoringIssue[] = [];
        // [#44414] Which of the commit's flows answer at their bare address, as served before the revert.
        const flowAddresses = captureFlowBareAddresses(host.engine, items.flatMap((it) => (singularPlanType(it) === 'flow' ? [it.name] : [])));

        // Reverse apply order so artifacts that depend on others (e.g. a view on
        // a new object) are removed before the thing they reference; every
        // `form` item after the `view` rows the commit edited (ADR-0159 D5).
        // A refusal another item can lift is asked again ({@link revertWalk}).
        const liftable = new Map<CommitPlanItem, LiftableRefusal>();
        const refusedForNow = (it: CommitPlanItem, entry: (typeof failed)[number], warning?: string): void => {
            failed.push(entry);
            liftable.set(it, { entry, rowsChanged: revertPlan.length, ...(warning !== undefined ? { warning } : {}) });
        };
        for (const it of revertWalk(revertWalkOrder(items), failed, liftable, () => revertPlan.length)) {
            // [ADR-0067 D3] What the comparison found for this item, and the
            // live version it was compared at: each write below is pinned to it.
            const planKey = commitPlanKey(it);
            // An item the question left out is asked about again here, by the
            // same judge: a refusal kept from before the walk is never thrown.
            // Refused still, that is its outcome in `failed[]`; refused no
            // longer, it is the finding it was. `keep` keeps it unasked: what is kept needs no restore.
            const leftOut = compared.leftOut.get(planKey);
            const refusedNow: unknown = leftOut && request.laterEdits !== 'keep' && await standingRestoreRefusal(it, leftOut.body).catch((error: unknown) => error);
            const changedSince = compared.changed.get(planKey) ?? (leftOut && !refusedNow ? leftOut.change : undefined);
            const changedItem = (): ChangedSinceItem => ({
                type: it.type, name: it.name, ...(it.member !== undefined ? { member: it.member } : {}), change: changedSince!,
            });
            if (changedSince !== undefined && request.laterEdits === 'keep') { kept.push(changedItem()); continue; }
            // Only such an item reaches the walk with no choice made: nothing is written, and the caller is told to ask.
            if (changedSince !== undefined && request.laterEdits === undefined) {
                failed.push({
                    type: it.type, name: it.name,
                    error: `Commit item '${it.type}/${it.name}' was changed since the commit and was not reverted: its restore, refused when `
                        + 'the revert compared the items, is refused no longer. Nothing was written for it. Send the request again: the revert then asks.',
                });
                continue;
            }
            // [ADR-0159 D5, ADR-0067 D3] A `form` item is taken back only once
            // every `view` row the commit edited stands again: one that could
            // not be put back, or that the caller kept, keeps the form as
            // published, reported here with nothing written for it.
            const notPutBack = singularPlanType(it) === 'form' ? editedViewsNotPutBack(items, [...failed, ...kept]) : [];
            if (notPutBack.length > 0) {
                const keptView = notPutBack.some((n) => kept.some((k) => singularPlanType(k) === 'view' && k.name === n));
                refusedForNow(it, {
                    type: it.type,
                    name: it.name,
                    error: `Commit item '${it.type}/${it.name}' was not reverted: the view row${notPutBack.length > 1 ? 's' : ''} `
                        + `${notPutBack.map((n) => `'${n}'`).join(', ')} this commit also edited `
                        + `${keptView ? (notPutBack.length > 1 ? 'were not put back' : 'was not put back') : 'could not be put back'}, and a `
                        + 'form is taken back only once every view row its commit edited stands again. Nothing was written '
                        + 'for it, so the form stays as published. '
                        + (keptView
                            ? 'Each such row is named in `kept` or `failed` here, with why it was not put back.'
                            : 'The entry for each such row here says why it was not put back.'),
                });
                continue;
            }
            // The version this item restores to, or `null` when it does not take
            // the restore limb at all — bound ONCE (#9174), because the pre-flight
            // below and the `else if` further down must never drift apart: a gate
            // that guards a limb it no longer describes is worse than no gate,
            // since it reads as covered.
            //
            // A `const` local rather than a hoisted boolean, deliberately, and this
            // is a compiler fact rather than taste: `it.prevVersion` is a MUTABLE
            // property, so TypeScript does not carry a narrowing on it through an
            // aliased boolean, and `repo.restoreVersion(ref, it.prevVersion, …)`
            // below stops compiling (`TS2345: 'number | null' is not assignable to
            // 'number'`). Measured — the DTS build caught it while all 1651 package
            // tests stayed green, because vitest transpiles without type-checking.
            const restoreToVersion: number | null =
                it.existedBefore && it.prevVersion !== null && it.prevVersion !== undefined
                    ? it.prevVersion
                    : null;

            // ═══ [#9174] The AT-REST spelling pre-flight, on the RESTORE limb ══
            //
            // The third consumer of an at-rest `type` in this file, and the last
            // one without this gate. `publishPackageDrafts` refuses the class by
            // name (`STORED_TYPE_NOT_CANONICAL`, #8908) and `migrateStoredMetadata`
            // reports it `skipped` with the same reason (#8957); this door gave it
            // a server-side `console.warn` and a receipt that said `restored`.
            //
            // ── What was MEASURED at HEAD, per limb, before choosing a shape ───
            //
            // Driven end to end over the real `SysMetadataRepository` with a
            // `fields/showcase_task.title` row at rest (`protocol.revert-stored-
            // type-canonical.test.ts` carries the harness):
            //
            //   RESTORE limb — `{success: true, revertedCount: 1, failed: []}`,
            //   `reverted[0].action === 'restored'`, `registerItem` called ZERO
            //   times, and the only trace anywhere is
            //   `[Protocol] registry write-through failed for fields/… :
            //    Refusing to register a SchemaRegistry overlay entry …`
            //   (`REGISTRY_TYPE_NOT_CANONICAL`) on the server's stderr. The
            //   receipt claims the pre-commit body is what the platform now
            //   serves. It is not, and for this class it cannot be: #9111's mint
            //   door refuses the entry and boot refuses it too, so the restored
            //   body reaches no reader at all.
            //
            //   SOFT-REMOVE limb — `{success: true, action: 'removed'}`, the row
            //   is GONE from `sys_metadata`, no warning is emitted and no registry
            //   key is touched (`restoreArtifactRegistryView` folds through the
            //   manifest map, a no-op for this class, and addresses only the
            //   phantom namespace). Nothing about that outcome is wrong.
            //
            // ── Which sibling this matches, and why it is REFUSE not DECLINE ───
            //
            // `saveMetaItem`'s: a wire-visible coded refusal, carried on THIS
            // door's existing per-item `failed[]` channel — the same channel every
            // other refusal here already uses (`VERSION_NOT_FOUND`, `ITEM_LOCKED`,
            // `NOT_OVERRIDABLE`). No new receipt surface, no new error code.
            //
            // The test that separates the two siblings is whether the door can do
            // what it promises for this row. `migrateStoredMetadata` DECLINES
            // because rewriting a stored type spelling is an identity move and is
            // out of that pass's reach entirely — nothing is refused, so `skipped`
            // must not poison `storedMigrationClean` for a scan that runs forever.
            // Here the write is squarely IN reach: the restore would succeed at the
            // row and still deliver none of what `restored` promises. That is
            // `saveMetaItem`'s case — a write this door is able to perform and must
            // not — so it is refused, and `success` goes false because the commit
            // the operator asked to undo was not undone. A one-shot operator action
            // has no forever to poison; answering `success: true` over a
            // deliberately untouched item is the #5980 class of lie this file keeps
            // paying for.
            //
            // ⛔ Deliberately NOT on the soft-remove limb, and this is a scope
            // decision rather than a softened gate. That limb performs, exactly and
            // completely, the one action that improves this residue: the row goes
            // away. Refusing it would answer `success: false` for a revert that
            // fully succeeded, and would hand the operator an instruction ("drop
            // the '<plural>' row") naming the very operation it had just declined
            // to perform. #8908's own predicate is scoped the same way for the same
            // reason — it excludes the manifest-PRESENT plurals because those are
            // already fail-closed, since "widening this gate would change a
            // wire-visible `failed[].code` for rows that are NOT this defect".
            //
            // ⛔ NO fold, anywhere. The refusal writes no audit row and no commit
            // record, and `it.type` is carried into `failed[]` verbatim, so #9161's
            // ruling — the caller's spelling reaches the ledger keys unfolded, and
            // #8908's `AUDIT_TYPE_NOT_CANONICAL` fires loudly when it is wrong — is
            // untouched in both directions. The refused item is simply absent from
            // `reverted[]` and wrote no row, so the append-only revert commit
            // built below (from the rows the walk changed) does not claim to
            // have reverted what it did not.
            //
            // ⛔ And NOT an audit row either, unlike the publish pre-flight's.
            // That door audits because every other refusal on that route audits;
            // this one writes no audit row for ANY of its per-item failures, so a
            // row minted only for this class would be a lone entry in a ledger the
            // function otherwise never writes — and it would need the type FOLDED
            // to be readable, which is the one thing the card rules out.
            //
            // The predicate is `isNonCanonicalStoredType`, NOT the complete
            // `canonicalMetaType(t) !== t`: `objects` folds in the manifest map, so
            // the restore limb hands the write-through the canonical key and the
            // registry entry lands correctly (pinned, one file over, in
            // `protocol.object-registry-write-through-spelling.test.ts`). Refusing
            // it would be a wire-visible change for rows that are not this defect.
            if (restoreToVersion !== null && isNonCanonicalStoredType(it.type)) {
                const canonical = canonicalMetaType(it.type);
                failed.push({
                    type: it.type,
                    name: it.name,
                    error: `Commit item '${it.type}/${it.name}' is stored under the non-canonical `
                        + `metadata type '${it.type}'; the canonical type for this item is `
                        + `'${canonical}'. Restoring it would write the pre-commit body back into a `
                        + `second namespace that no registry read and no compliance query on `
                        + `'${canonical}' can see (the '/meta' URL door now folds a type to its canonical `
                        + `spelling before it writes; this row predates that), and the registry refuses to serve it `
                        + `(REGISTRY_TYPE_NOT_CANONICAL), so the restored body would reach no reader. `
                        + `Re-author the item under '${canonical}' (PUT /meta/${canonical}/${it.name}) `
                        + `and drop the '${it.type}' row. Note that POST /meta/_migrate-stored does NOT `
                        + `rewrite a stored type spelling — it canonicalizes bodies, and reports rows `
                        + `of this class as 'skipped' with that same reason.`,
                    code: 'STORED_TYPE_NOT_CANONICAL',
                });
                continue;
            }

            // [#33564, ADR-0067 D3] An item recorded as existing before the
            // commit but with no version to restore takes neither limb below.
            // It used to land in neither `reverted[]` nor `failed[]`, so the
            // revert of a revert commit recorded before every revert carried
            // its versions restored nothing and said nothing. It is named here,
            // with nothing written.
            if (it.existedBefore && restoreToVersion === null) {
                const singular = PLURAL_TO_SINGULAR[it.type] ?? it.type;
                // [#44491] The revert of a move commit moved this item back out
                // of the package and records no version for it: moving it in
                // again is the move door's, which judges it as a move.
                if (isMoveInRevertCommit(row)) {
                    failed.push({
                        type: it.type,
                        name: it.name,
                        error: `Commit item '${it.type}/${it.name}' was moved back out of package '${commitPackageId}' by this `
                            + 'revert, so reverting it would move the item into the package again. A revert does not move '
                            + `items; nothing was written for it. Move it with the move door instead: POST /api/v1/packages/${commitPackageId}/move-in.`,
                    });
                    continue;
                }
                failed.push({
                    type: it.type,
                    name: it.name,
                    error: `Commit item '${it.type}/${it.name}' is recorded as existing before the commit, but the `
                        + 'commit records no version to restore it to, so nothing was written for it. A revert '
                        + 'commit recorded by an earlier release records every item it restored this way. Restore '
                        + `the item from its own version history instead: GET /api/v1/meta/${singular}/${it.name}/history `
                        + `lists its versions, and POST /api/v1/meta/${singular}/${it.name}/rollback restores one.`,
                });
                continue;
            }

            // [ADR-0131 D6] Every item reverts environment-wide: the commit row
            // is environment-wide (a legacy organization's was refused above).
            const repo = host.getOverlayRepo();
            const ref = { type: it.type, name: it.name, org: 'env' } as unknown as Parameters<typeof repo.get>[0];
            // [#22877] The plan item's bundle member: every row read, write
            // and heal below addresses it, so reverting a commit that changed
            // one locale of a template leaves the other locale's row alone.
            // Absent (the canonical member) on every other item, as before.
            const member = it.member;
            // [#33564, ADR-0067 D3] The history version of the committing
            // package's active row as it stands BEFORE this item's write: what
            // the revert's own commit records as the item's `prevVersion`, so
            // that reverting the revert restores it. The read the publish door
            // makes for its own plan (`publishPackageDrafts`), on the same
            // address. Asked before the write, so a read failure fails this
            // item cleanly into `failed[]` with nothing written.
            const replacedVersion = async (): Promise<number | null> => {
                const activeRow = (await host.findEnvironmentRow('sys_metadata', {
                    where: {
                        type: it.type, name: it.name, state: 'active', package_id: commitPackageId,
                        ...overlayMemberWhere(it.type, member),
                    },
                    context: { isSystem: true },
                })) as { version?: unknown } | null;
                return activeRow && typeof activeRow.version === 'number' ? activeRow.version : null;
            };
            // [#33563] What this item's row write did, once it has done it:
            // every step after it (the registry write-through or heal, the
            // storage sync, the projector) acts on a row that is already
            // changed, so a fault there is reported with the row state named,
            // never as a revert the process acted on, and never as one that
            // wrote nothing. `notApplied` holds each such step's failure.
            let rowWritten: string | undefined;
            // What a judge refused this item's restored body with, if one did:
            // `restoreVersion` asks the judges before it writes anything.
            let judgeRefusal: unknown;
            const notApplied: string[] = [];
            let notAppliedCode: string | undefined;
            // A revert that answers `success: true` is one the running process
            // has already acted on (the docblock on `protocol.ts`): an item
            // with any `notApplied` step goes into `failed[]`, not `reverted[]`.
            const settle = (action: 'removed' | 'restored'): void => {
                if (notApplied.length === 0) {
                    reverted.push({ type: it.type, name: it.name, action });
                    return;
                }
                failed.push({
                    type: it.type,
                    name: it.name,
                    error: `Commit item '${it.type}/${it.name}': ${rowWritten}, but the running process did not `
                        + `take the change: ${notApplied.join('; ')}. The stored row and what the process serves `
                        + 'disagree until those steps run: resolve the cause, then publish the item again, which '
                        + 're-runs them.',
                    ...(notAppliedCode ? { code: notAppliedCode } : {}),
                });
            };
            try {
                // [#29414] The committing package's own row, and no other
                // package's: the plan describes the rows this package's publish
                // promoted into, so every read, removal and restore below names
                // `commitPackageId`. Read package-agnostically, a pair commit
                // beside a row bound to its read-only base addressed whichever
                // row the driver returned first — the base row, refused below
                // or restored in the pair's name.
                // [ADR-0067 D3] A row the comparison could not read is this
                // item's failure, as its read here always was; so is a
                // restore refused at this item's turn (above).
                if (compared.unread.has(planKey)) throw compared.unread.get(planKey);
                if (refusedNow) throw refusedNow;
                const pinned = compared.pins.get(planKey) ?? null;
                const current = await repo.get(ref, { state: 'active', packageId: commitPackageId, ...memberOption(member) });
                // …and a row that stands where the comparison read none was
                // created in between: refused, nothing written for it.
                refuseRowCreatedSinceComparison(ref, pinned, current);
                if (!it.existedBefore && movedIn && current) {
                    // [#44491] An item the move door moved in from the
                    // environment goes back where it stood: loose, with the
                    // body the package holds, its draft with it and an
                    // object's records untouched. Refused, nothing written,
                    // where it cannot; never removed instead.
                    const back = await ProtocolPackageMoveInFacet.moveBackOut(host, {
                        type: it.type, name: it.name, ...memberOption(member), target: commitPackageId,
                        commitId: request.commitId, ...(request.actor ? { actor: request.actor } : {}),
                        activeVersion: pinned ?? current.hash,
                    });
                    if (back.outcome === 'refused') {
                        failed.push({ type: it.type, name: it.name, error: back.error });
                        continue;
                    }
                    const activeBack = back.states.includes('active');
                    if (activeBack) {
                        // The package's row is gone and no version of it is restored by a
                        // revert of this revert: moving it in again is the move door's.
                        revertPlan.push({
                            type: it.type, name: it.name, existedBefore: true, prevVersion: null,
                            ...(member !== undefined ? { member } : {}),
                            writtenVersion: null,
                        });
                        if (changedSince !== undefined) replaced.push(changedItem());
                    }
                    if (back.outcome === 'failed') {
                        const failureCode = clientFacingFailureCode(back.error);
                        failed.push({
                            type: it.type,
                            name: it.name,
                            error: `Commit item '${it.type}/${it.name}': moving it back out of package '${commitPackageId}' failed `
                                + `(${clientFacingFailureText(back.error, 'no detail can be quoted')}). `
                                + (activeBack
                                    ? 'Its published row is loose again; its draft stays in the package.'
                                    : 'It may still be stored in the package, or, where the failure came after its removal, in '
                                        + 'neither place: read it, and re-save it from its history '
                                        + `(GET /api/v1/meta/${singularPlanType(it)}/${it.name}/history) where it is missing.`),
                            ...(failureCode ? { code: failureCode } : {}),
                        });
                        continue;
                    }
                    reverted.push({ type: it.type, name: it.name, action: 'restored' });
                    continue;
                }
                if (!it.existedBefore) {
                    // [ADR-0168 D3.1] Removing an object extension's row takes its
                    // default visibility with it, and only the Setup door moves
                    // that: the item is refused into `failed[]` with the other
                    // doors' sentence, and nothing is written for it.
                    const visibilityChange = current && singularPlanType(it) === 'object_extension'
                        ? objectDefaultVisibilityChange(undefined, current.body) : undefined;
                    if (visibilityChange) {
                        const refusal = objectDefaultVisibilityChangeRefusal('revert', it.name, commitPackageId, visibilityChange,
                            objectDefaultVisibilityAppDefault((host.engine as { registry?: unknown } | undefined)?.registry, it.name));
                        failed.push({ type: it.type, name: it.name, error: refusal.message, code: refusal.code });
                        continue;
                    }
                    // [ADR-0168 D3.3] …and removing a permission extension's row
                    // removes an app permission set's adjustment, which only the
                    // Setup door writes: refused the same way.
                    if (current && singularPlanType(it) === 'permission_extension' && permissionSetAdjustmentChanges(undefined, current.body)) {
                        const refusal = permissionSetAdjustmentDoorRefusalError('revert', it.name, commitPackageId);
                        failed.push({ type: it.type, name: it.name, error: refusal.message, code: refusal.code });
                        continue;
                    }
                    // [ADR-0168 D3.2] …and so is removing a position
                    // extension's row: only the Setup door writes an app
                    // position's adjustment.
                    if (current && singularPlanType(it) === 'position_extension' && positionAdjustmentChanges(undefined, current.body)) {
                        const refusal = positionAdjustmentDoorRefusalError('revert', it.name, commitPackageId);
                        failed.push({ type: it.type, name: it.name, error: refusal.message, code: refusal.code });
                        continue;
                    }
                    // …and a position or permission set people still hold, or a
                    // datasource with objects on it, is not removed, as the delete door refuses it (`protocol-held-name.ts`).
                    const heldName = current ? await heldNameDeleteRefusal(host, {
                        singularType: singularPlanType(it), name: it.name, packageId: commitPackageId,
                        stillShipped: host.isArtifactBacked(it.type, it.name)
                            && !isOwnPackageItemRow(host.engine, it.type, it.name, { package_id: commitPackageId, metadata: current.body }),
                        ...(request.actor ? { actor: request.actor } : {}),
                    }) : undefined;
                    if (heldName) {
                        // What holds it can be of this commit, and not taken back yet.
                        refusedForNow(it, { type: it.type, name: it.name, error: heldName.message, code: heldName.code });
                        continue;
                    }
                    // Created by this commit → soft-remove (metadata only; table stays).
                    //
                    // [#6620] The write INTENT is derived per item, exactly as
                    // the sibling DELETE caller {@link deleteMetaItem} derives
                    // it (and as the sibling revert caller
                    // {@link rollbackMetaItem} derives its own) — all three now
                    // agree. Stated as the CONSTANT `'override-artifact'` this
                    // limb used to carry, `SysMetadataRepository.delete` opened
                    // with `assertAllowed(ref.type, opts.intent)` — the same
                    // gate `put` uses — which refuses every type that is not
                    // `allowEnvironmentOverlay`, `object` among them. So a commit that
                    // CREATED an object could not be reverted at all: the
                    // first-build undo (publish a brand-new app, then undo it)
                    // left every created object behind, answered `success:
                    // false` with a populated `failed[]`, and left the package
                    // half-reverted — its overlay-allowed items removed, its
                    // objects not.
                    //
                    // Per ITEM, not per call: one first-build commit routinely
                    // creates a runtime object beside a packaged-artifact name,
                    // so a hoisted intent has to pick one and be wrong about
                    // the other. A genuinely artifact-backed item still
                    // resolves to `'override-artifact'` and is still refused
                    // with `NOT_OVERRIDABLE` — the derivation states the
                    // caller's case, it does not widen the repository's gate,
                    // which is unchanged and right.
                    //
                    // Sibling limb: #6563 (PR #6642) did the same for the
                    // restore branch below, where the intent was UNSTATED and
                    // fell through to `restoreVersion`'s `?? 'override-artifact'`
                    // default. The registry half of both limbs is #6621, fixed
                    // here and below.
                    //
                    // [ADR-0150 D2, #34402] A package's own item of a name a
                    // package it has no claim on ships is removed as a runtime
                    // row, as `deleteMetaItem` removes it: judged on the row
                    // (`isOwnPackageItemRow`), so a row declaring `overrides`
                    // keeps the sealed removal (#32552).
                    const intent: 'override-artifact' | 'runtime-only' =
                        host.isArtifactBacked(it.type, it.name)
                            && !(current && isOwnPackageItemRow(host.engine, it.type, it.name,
                                { package_id: commitPackageId, metadata: current.body }))
                            ? 'override-artifact' : 'runtime-only';
                    // [#33564] The version this removal replaces: reverting the
                    // revert restores it (the restore limb, which writes the
                    // row again when it is deleted).
                    const removedVersion = current ? await replacedVersion() : null;
                    if (current) {
                        await repo.delete(ref, {
                            // [ADR-0067 D3] The version that was compared: a save in between is refused by the
                            // store's lock (`METADATA_CONFLICT`). A row the comparison did not read was refused above.
                            parentVersion: pinned ?? current.hash,
                            actor,
                            source: REVERT_COMMIT_SOURCE,
                            intent,
                            state: 'active',
                            packageId: commitPackageId,
                            ...memberOption(member),
                        });
                        rowWritten = 'its row was removed from sys_metadata';
                        if (changedSince !== undefined) replaced.push(changedItem());
                    }
                    revertPlan.push({
                        type: it.type, name: it.name, existedBefore: current !== null, prevVersion: removedVersion,
                        ...(member !== undefined ? { member } : {}),
                        // The revert left no row.
                        writtenVersion: null,
                    });
                    // [#6621] The registry must stop serving what the revert
                    // just removed — the #4521 rule on the DELETE side of it.
                    //
                    // Measured on `origin/main` before this line existed: a
                    // first-build undo of a created `object` answered
                    // `success: true`, left `sys_metadata` with zero rows for
                    // the name, and `SchemaRegistry` kept serving the body —
                    // the same split the restore limb below showed, one limb
                    // over. Same for an overlay `view` on a control-plane
                    // kernel, where the plain-key entry `saveMetaItem`'s
                    // write-through had put there simply stayed.
                    //
                    // WHICH heal, and why not a bare unregister: this is the
                    // #6687 three-tier walk the sibling delete caller
                    // {@link deleteMetaItem} runs after its own `repo.delete`,
                    // and the tiers are the point. A soft-removed overlay that
                    // shadows a packaged artifact must fall BACK to the
                    // artifact (tier 1, ADR-0005 reset), not vanish; only when
                    // no layer serves the name at all is the plain-key entry
                    // retired (tier 3, #5079). A flat `removeOverlayEntry`
                    // here would delete names a code package still ships. Both
                    // delete/revert callers now run the same walk, exactly as
                    // both now derive the same per-item intent.
                    //
                    // Run for the no-row case too, deliberately: that is the
                    // self-heal branch `deleteMetaItem` documents — a stale
                    // shadow can outlive the row it came from, and this limb's
                    // contract is "this artifact is not here after the revert",
                    // not "a row was deleted".
                    //
                    // [#6602] ORG GATE, and it is asymmetric ON PURPOSE. Only
                    // an env-wide revert may mutate the process-wide registry:
                    // an org-scoped row never entered it (ADR-0005, the rule
                    // {@link hydrateOverlayIntoRegistry} owns), so healing on
                    // its behalf would un-shadow or retire an entry that
                    // belongs to the env-wide row every other org reads. The
                    // write-through's object branch is deliberately NOT
                    // org-gated, and that carve-out does not transfer here: it
                    // is argued from `assertObjectRegistered` failing CLOSED,
                    // which licenses registering broadly and never retiring
                    // broadly. Register wide, retire narrow.
                    //
                    // [#6780] The verdict this comment argues now lives INSIDE
                    // {@link restoreArtifactRegistryView} as a REQUIRED
                    // parameter, so the organization is handed over rather than
                    // tested here: PR #6807's call-site `if (orgId === null)` guarded
                    // this ONE caller while the sibling `deleteMetaItem` — the
                    // caller this limb was modelled on — had the same hole on
                    // all three of its own call sites. The gate moved to the
                    // choke point every caller shares; the pin below this
                    // comment is unchanged and still covers the batch path.
                    // [#7559] The ITEM's resolved scope, not the request's — the
                    // #6602 gate this parameter carries asks "is this row
                    // env-wide?", and an env-wide row reverted by an org-scoped
                    // caller skipped the heal entirely while answering success.
                    // [#32366] For the package whose commit is reverted.
                    // [#32700] The capture the fill after the commit row diffs
                    // against, taken before this object's first registry change:
                    // removing an `object_extension` the commit created hands the
                    // extended object back its owner's fields, which can give a
                    // stored computed field another expression. A removed
                    // `object` serves no field afterwards, so it changes none.
                    const removedCapture = captureStoredExpressionChange(host.engine, PLURAL_TO_SINGULAR[it.type] ?? it.type, it.name);
                    if (removedCapture && !storedExpressions.has(removedCapture.object)) storedExpressions.set(removedCapture.object, removedCapture);
                    // [#33851] The heal's stop is this item's outcome too, the way
                    // the restore limb reports the write-through's refusal: the
                    // row is removed and the registry may still serve it. Only
                    // where a row was removed; with none, the heal is a
                    // self-heal of nothing this revert wrote, and stays logged.
                    const healStop = await host.restoreArtifactRegistryView(it.type, it.name, null, commitPackageId, member);
                    if (healStop && current) {
                        notApplied.push(
                            'the runtime registry was not healed after the removal, so it may still serve the removed row ('
                            + `${clientFacingFailureText(healStop.error, 'the reason is in the server log')})`,
                        );
                        notAppliedCode = clientFacingFailureCode(healStop.error);
                    }
                    // [#14179] …and announce it on the ONE choke point,
                    // {@link emitMetadataMutation}, exactly as the sibling
                    // delete caller {@link deleteMetaItem} does after its own
                    // `repo.delete` + heal. GATED ON `current` for the same
                    // reason that sibling's row-absent exit is silent: with no
                    // row to remove nothing mutated, and a `deleted` signal
                    // there would wake every peer to converge on a no-op. The
                    // heal above still runs unconditionally — it is a
                    // self-heal, not a mutation.
                    if (current) {
                        // [ADR-0094] Awaited projection BEFORE the
                        // fire-and-forget emit below — same order
                        // `saveMetaItem`'s comment establishes, and the same
                        // `state: 'deleted'` shape {@link deleteMetaItem}'s
                        // repository branch already sends: the row is gone,
                        // and the projector re-reads the layered state to
                        // decide whether the derived record retires or falls
                        // back to the artifact baseline. No `body` — a
                        // soft-remove has none to hand over, exactly as the
                        // sibling delete call passes none.
                        // [#33563] A projector that failed left the derived
                        // record on the removed row: named, not discarded.
                        const projection = await host.runMutationProjector({
                            type: PLURAL_TO_SINGULAR[it.type] ?? it.type,
                            name: it.name,
                            state: 'deleted',
                            organizationId: null,
                            // [#31698] The commit's row (ADR-0150 D4).
                            ...projectorEventPackage(PLURAL_TO_SINGULAR[it.type] ?? it.type, commitPackageId),
                        });
                        if (projection && !projection.success) notApplied.push(REVERT_PROJECTION_NOT_APPLIED);
                        host.emitMetadataMutation({
                            type: PLURAL_TO_SINGULAR[it.type] ?? it.type,
                            name: it.name,
                            state: 'deleted',
                            organizationId: null,
                            ...mutationEventMember(it.type, member),
                            // [#32451] The commit's package: the row this revert removed.
                            ...mutationEventPackage(commitPackageId),
                        });
                    }
                    settle('removed');
                } else if (restoreToVersion !== null) {
                    // Edited an existing artifact → restore the pre-commit body.
                    //
                    // [#6563] The write INTENT is derived per item, exactly as the
                    // sibling caller {@link rollbackMetaItem} derives it. Left
                    // unstated, `SysMetadataRepository.restoreVersion` defaults to
                    // `'override-artifact'` and `put`'s `assertAllowed` refuses every
                    // type that is not `allowEnvironmentOverlay` — `object` among them — so
                    // each `object` item of a reverted commit came back in `failed[]`
                    // as `NOT_OVERRIDABLE` while the same edit reverted fine one
                    // artifact at a time through the version-history revert. The
                    // repository's default is right for callers that genuinely mean
                    // "override a packaged artifact"; the defect was this caller never
                    // saying which of the two cases it is.
                    //
                    // Per ITEM, not per call: `revertCommit` reverts a batch, and a
                    // commit routinely mixes a runtime-created object with an overlay
                    // on a packaged view. A genuinely artifact-backed item still
                    // resolves to `'override-artifact'` and is still refused — the
                    // derivation states the case, it does not widen the gate.
                    //
                    // The soft-remove limb above stated the same intent as a
                    // CONSTANT and was fixed the same way (#6620), so both limbs now
                    // derive it. The registry half of both is #6621, below.
                    //
                    // [#29414, ADR-0146 D2] …and a restore into the base's paired
                    // `.custom` row is the pair's declared override, judged by the
                    // override write gate exactly as {@link rollbackMetaItem}
                    // judges it ({@link restoreWriteFor}, one derivation): a
                    // version that declares no override — the base row's body a
                    // plan recorded before #29414 names as the pair's pre-commit
                    // version — is refused into `failed[]`, nothing written.
                    const { intent, deriveRestoredBody } = restoreWrite(it);
                    // [#6621 / #4636] The ownership key the write-through needs,
                    // read from the ROW rather than from the request — the sibling
                    // revert caller {@link rollbackMetaItem} reads it exactly this
                    // way, and for the same reason: `revertCommit` has no
                    // `packageId` parameter either, and inventing one would let a
                    // caller re-key an artifact it does not own. Left unpassed, a
                    // row bound to `app.<slug>` re-registers under the
                    // `'sys_metadata'` sentinel and `registerObject` throws
                    // `already owned by package "app.<slug>"` into a best-effort
                    // `console.warn` — a revert that reports success while the
                    // registry keeps the body it was supposed to revert.
                    //
                    // Read BEFORE the restore, deliberately (#4636 again): the row
                    // exists at this point and a read failure still fails this ITEM
                    // cleanly into `failed[]`. Read afterwards it would be a
                    // fallible query downstream of a write that already succeeded —
                    // the shape that ends in a `catch {}` swallowing a real outage
                    // (#4867). Per ITEM, because a batch mixes bindings.
                    //
                    // [#29414, ADR-0048, ADR-0067 D3] The binding is the
                    // committing package's, never another package's row's: the
                    // restore writes the committing package's own row, in place
                    // when it is stored and created again when it was deleted
                    // since (`restoreVersion` is handed `commitPackageId` and
                    // writes it either way). So this door never writes the
                    // package-less row, and the package-less close has nothing
                    // here to judge (every commit names its package); the write
                    // naming the read-only base itself is closed below.
                    const restorePackageId: string = commitPackageId;
                    // [#29390, ADR-0146 D1, D11] A restore writes the row this
                    // binding names, so a restore into a row bound to the
                    // read-only base itself (a commit recorded before #28905
                    // closed the write naming the base) is refused exactly as
                    // {@link rollbackMetaItem} refuses it, on the same key and
                    // with the same sentence ({@link namedBaseOverlayWriteRefusal}),
                    // into `failed[]` with nothing written. The commit's other
                    // items still revert. The soft-remove limb above stays open:
                    // removing a row bound to the base writes nothing.
                    // [#40333] …and the type gate, as {@link rollbackMetaItem}
                    // asks it: into `failed[]`, nothing written, the commit's
                    // other items still revert.
                    const targetRefusal = restoreTargetRefusal(it);
                    if (targetRefusal) throw targetRefusal;
                    // [#33564] The version this restore replaces, or none when
                    // the row was deleted since and the restore writes it
                    // again: reverting the revert then removes it.
                    const restoreReplaces = current ? await replacedVersion() : null;
                    const restored = await repo.restoreVersion(ref, restoreToVersion, {
                        actor,
                        source: REVERT_COMMIT_SOURCE,
                        // [ADR-0067 D3] The version that was compared (`null`: no row stood): a save in
                        // between is refused by the store's lock (`METADATA_CONFLICT`), never overwritten.
                        expectedActiveHash: pinned,
                        // [#29414] The row restored is the committing package's.
                        packageId: commitPackageId,
                        message: `revert commit ${request.commitId}`,
                        intent,
                        // [#21470] The divergent `name` refusal, [ADR-0086 D3]
                        // the permission set's owner judge against the binding
                        // read above, [#25278] the save door's refusal family,
                        // then [#20790] R2's credential-channel
                        // strip. A refused version lands
                        // in `failed[]` below, with nothing written. Judged under
                        // the SINGULAR type, the spelling the write-through
                        // registers under. See {@link restoredBodyWriter}.
                        // [ADR-0146 D2] …and, for the pair's row, the override write gate.
                        deriveRestoredBody: async (historyBody) => {
                            try {
                                return await deriveRestoredBody(historyBody);
                            } catch (refusal) {
                                judgeRefusal = refusal;
                                throw refusal;
                            }
                        },
                        ...memberOption(member),
                        // [#37130] The platform's own record is never restored:
                        // refused into `failed[]` as {@link rollbackMetaItem}
                        // refuses it, nothing written; the commit's other items
                        // still revert (ADR-0067 D3), except its `form` items,
                        // which wait for every `view` row the commit edited and
                        // stay as published while one is not put back (ADR-0159 D5).
                        refusePlatformRecord: true,
                    });
                    rowWritten = `its row was restored to the body of version ${restoreToVersion}`;
                    if (changedSince !== undefined) replaced.push(changedItem());
                    const planned: CommitPlanItem = {
                        type: it.type, name: it.name, existedBefore: current !== null, prevVersion: restoreReplaces,
                        ...(member !== undefined ? { member } : {}),
                    };
                    revertPlan.push(planned);
                    // [ADR-0067 D3] The version the restore left the row at, read back: what a revert of
                    // this revert compares with. Recorded only while the row still is the version the restore
                    // answered: a save in between is no version this revert wrote, and with none it asks.
                    const [readBack] = await withWrittenVersions(host, commitPackageId, [planned], { versions: new Map([[planKey, restored.version]]) });
                    if (typeof readBack?.writtenVersion === 'number') planned.writtenVersion = readBack.writtenVersion;
                    // [#6621] #4521 — a revert is a live write like any other: the
                    // restored body must be the one the runtime dispatches on
                    // immediately, not after someone lists the type.
                    //
                    // Measured on `origin/main` before this call existed, with the
                    // real `SysMetadataRepository`: an `object` saved twice and then
                    // reverted answered `{ success: true, revertedCount: 1,
                    // failed: [] }`, the stored row came back to `["name","amount"]`
                    // — and `SchemaRegistry.getObject(...)` still carried
                    // `due_date`. `success: true` while CRUD dispatches on the body
                    // the operator just reverted away, healing only at the next
                    // restart. Type-agnostic: an overlay `view` on a control-plane
                    // kernel showed the same split (`stored 'Cases'` vs
                    // `registry 'Renamed'`).
                    //
                    // The registry key is the SINGULAR type — the spelling
                    // `saveMetaItem`'s own write-through registered under — while
                    // the repo-facing reads above keep `it.type`, which is the
                    // spelling the row is stored with. Two different keys, on
                    // purpose.
                    // [#32700] The capture the fill after the loop diffs against,
                    // taken before this object's first write-through.
                    const capture = captureStoredExpressionChange(host.engine, PLURAL_TO_SINGULAR[it.type] ?? it.type, it.name);
                    if (capture && !storedExpressions.has(capture.object)) storedExpressions.set(capture.object, capture);
                    // [#33563] The registry's refusal of the restored object is
                    // this item's outcome, not a line on stderr: the row holds
                    // the pre-commit body and the registry does not serve it.
                    // [#33851] …and so is a fault of any other type's branch
                    // (the overlay hydration, the `object_extension`
                    // registration), which the write-through answers only to a
                    // caller that asks (`answerFaults`).
                    const registryRefusal = await host.applyRegistryWriteThrough({
                        type: PLURAL_TO_SINGULAR[it.type] ?? it.type,
                        name: it.name,
                        item: restored.item.body,
                        packageId: restorePackageId,
                        // [#6602] The row's OWN scope, per item. An org-scoped row
                        // is refused by {@link hydrateOverlayIntoRegistry} and never
                        // reaches the registry every org in this process shares —
                        // inherited, not re-decided here.
                        // [#7559] …and now that is what it actually IS. This line
                        // said "the row's OWN scope" while passing the REQUEST's
                        // org; the resolution above is what makes the comment true.
                        organizationId: null,
                        answerFaults: true,
                    });
                    if (registryRefusal) {
                        notApplied.push(
                            'the runtime registry refused to serve the restored body ('
                            + `${clientFacingFailureText(registryRefusal.error, 'the registry refused it')})`,
                        );
                        notAppliedCode = clientFacingFailureCode(registryRefusal.error);
                    }
                    // [#32700] …and its storage synced, as the save and publish
                    // doors sync it: a restored body that brings a field back
                    // needs its column. The refusal rides `advisories`, whole.
                    // [#33563] …and the item is not reverted: its row is
                    // written, but the table it is served over does not match
                    // it, so the process has not acted on the restore.
                    const storageRefused = await host.ensureObjectStorage(PLURAL_TO_SINGULAR[it.type] ?? it.type, it.name);
                    if (storageRefused) {
                        advisories.push(storageRefused);
                        if (capture) storageRefusedObjects.add(capture.object);
                        notApplied.push(
                            `its storage did not follow the restored body (the '${storageRefused.rule}' advisory `
                            + 'on this answer says why)',
                        );
                    }
                    // [ADR-0094] Awaited projection BEFORE the
                    // fire-and-forget emit below — the order `saveMetaItem`'s
                    // comment establishes. This limb restores an existing
                    // artifact's pre-commit body, so the derived read-model
                    // gets exactly that body, the same one the write-through
                    // just registered under the same singular key and scope.
                    // [#33563] A failed projection is named, not discarded.
                    const projection = await host.runMutationProjector({
                        type: PLURAL_TO_SINGULAR[it.type] ?? it.type,
                        name: it.name,
                        state: 'active',
                        organizationId: null,
                        body: restored.item.body,
                        // [#31698] The row this restore wrote (ADR-0150 D4).
                        ...projectorEventPackage(PLURAL_TO_SINGULAR[it.type] ?? it.type, restorePackageId),
                    });
                    if (projection && !projection.success) notApplied.push(REVERT_PROJECTION_NOT_APPLIED);
                    // [#14179] The restore limb's half of the same repair: a
                    // revert is a live write, so it funnels through the ONE
                    // choke point {@link emitMetadataMutation} like every
                    // other authoring surface. Same singular key the
                    // write-through just registered under, same per-item
                    // scope, `state: 'active'` for a restored row.
                    host.emitMetadataMutation({
                        type: PLURAL_TO_SINGULAR[it.type] ?? it.type,
                        name: it.name,
                        state: 'active',
                        organizationId: null,
                        ...mutationEventMember(it.type, member),
                        // [#32451] The commit's package: the row this revert restored.
                        ...mutationEventPackage(commitPackageId),
                    });
                    settle('restored');
                }
            } catch (e: any) {
                // [#8333 · P11] `failed[].error` is revert-response DATA.
                // Measured on `origin/main` by failing the
                // `sys_metadata_history` read under `repo.restoreVersion`: the
                // field carried `SQLITE_ERROR: no such table: sys_metadata`.
                //
                // Every authored refusal this `try` can receive declares 4xx —
                // `SysMetadataRepository`'s `VERSION_NOT_FOUND` 404 (measured
                // end to end and still quoted whole), `NO_DRAFT` 404,
                // `VERSION_NOT_RESTORABLE` 409, `ITEM_LOCKED` 403,
                // `WRITABLE_PACKAGE_REQUIRED` 422 — so the self-correcting
                // sentences survive and only the driver line is withheld.
                // [#8441] …and the `code` limb beside it, which #8333 left
                // alone as a different field with a different rule. Measured
                // after that fix landed, this row still answered
                // `{ error: 'revert failed', code: 'SQLITE_ERROR' }`. The rule
                // here is CATALOG MEMBERSHIP, so the repository's declared
                // refusals — `VERSION_NOT_FOUND`, `ITEM_LOCKED`, `NO_DRAFT`,
                // `VERSION_NOT_RESTORABLE` — pass through untouched and only a
                // driver's dialect is replaced. See {@link
                // clientFacingFailureCode}.
                const failureCode = clientFacingFailureCode(e);
                // [#33563] A throw AFTER the row write (the heal's store
                // re-read, a write-through that throws) leaves the row changed:
                // the entry says so, so a caller never reads it as a revert
                // that wrote nothing. Its row change is in `revertPlan`.
                const failureText = clientFacingFailureText(e, 'revert failed');
                const entry = {
                    type: it.type,
                    name: it.name,
                    error: rowWritten === undefined
                        ? failureText
                        : `Commit item '${it.type}/${it.name}': ${rowWritten}, but the revert did not finish: `
                            + `${failureText}. The stored row and what the process serves may disagree: resolve `
                            + 'the cause, then publish the item again.',
                    ...(failureCode ? { code: failureCode } : {}),
                };
                const warning = `[protocol.revertCommit] revert of ${it.type}/${it.name} failed for commit `
                    + `'${request.commitId}': ${e?.message ?? e}`;
                // Only what a judge said of the restored body may be lifted by
                // an item walked later, so it is logged only if it stands after
                // the walk. Every other refusal is final here: the store's own
                // can come after its row write (`CONCURRENT_UPDATE` on a
                // connection with no transaction), and says what is stored.
                if (judgeRefusal !== undefined && judgeRefusal === e && declaresClientRefusal(e)) {
                    refusedForNow(it, entry, warning);
                } else {
                    failed.push(entry);
                    console.warn(warning);
                }
            }
        }

        for (const { warning } of liftable.values()) if (warning !== undefined) console.warn(warning);

        // Record the revert as its own commit (append-only history),
        // environment-wide like the commit it reverts (ADR-0131 D6/D7).
        // [ADR-0067 D3] A revert that kept items and changed no row wrote nothing: it records no commit.
        const revertCommit = kept.length > 0 && revertPlan.length === 0 ? null : await host.recordPackageCommit({
            packageId: row.package_id,
            operation: 'revert',
            message: `Revert: ${row.message ?? request.commitId}`,
            ...(request.actor ? { actor: request.actor } : {}),
            parentCommitId: request.commitId,
            // [#33563] Every row the walk changed, not only what `reverted[]`
            // reports: a row restored or removed under an item that then failed
            // its registry, storage or projection step is still a row change.
            items: revertPlan,
        });

        // [#32700] A stored computed field the revert made compute something new
        // (a restore added it back, turned it from a formula or gave it another
        // expression; a removed extension handed its owner's expression back)
        // is filled over the object's existing rows, as the save and publish
        // doors fill it after #32527 (`protocol-stored-expression-fill.ts`, the
        // one fill path), and reported per field on the omitted-when-empty
        // `advisories`. AFTER the revert's own commit row, as the save door
        // writes its audit row before its fill: the walk is unbounded, and a
        // process that stops during it must not leave a live revert missing
        // from the commit timeline.
        for (const capture of storedExpressions.values()) {
            advisories.push(...await fillStoredExpressionChange(capture, { storageRefused: storageRefusedObjects.has(capture.object) }));
        }
        advisories.push(...flowAddresses.ended([]).map(({ issue }) => issue));

        return {
            // [ADR-0067 D3] A revert that kept every item changed since, with nothing else to revert, did what was asked.
            success: failed.length === 0 && (reverted.length > 0 || kept.length > 0),
            revertedCount: reverted.length,
            failedCount: failed.length,
            reverted,
            failed,
            ...(kept.length > 0 ? { kept } : {}),
            ...(replaced.length > 0 ? { replaced } : {}),
            ...(revertCommit ? { revertCommitId: revertCommit.commitId } : {}),
            // Omitted, never `[]`, when there is nothing to report: a clean
            // revert's answer bytes are unchanged.
            ...(advisories.length > 0 ? { advisories } : {}),
        };
    }

    /**
     * The body of `ObjectStackProtocolImplementation#rollbackToPackageCommit`;
     * the method's docblock there is its contract. One rule is stated here,
     * where it runs (ADR-0067 D3, amendment of 2026-12-24): a rollback takes
     * later edits back. Each step reverts with `laterEdits: 'replace'`, which
     * this method states itself, and `replaced[]` names every item whose later
     * edit a step replaced, with the step's commit; omitted when none. An item
     * saved without a commit, and in no commit newer than the target, is not reached.
     */
    static async rollbackToPackageCommit(host: Pick<ProtocolHost, 'listCommits' | 'readRevertableCommit' | 'refuseOrganizationScopedWrite' | 'revertCommit'>, request: {
            commitId: string;
            /**
             * The package being rolled back (ADR-0067): a target commit of any
             * other package is refused `COMMIT_NOT_FOUND` (404) and nothing is
             * written. Optional for in-process callers that name no package.
             */
            packageId?: string;
            actor?: string;
        }): Promise<{
            success: boolean;
            revertedCommits: string[];
            failed: Array<{ commitId: string; error: string }>;
            advisories?: RuntimeAuthoringIssue[];
        } & RollbackReplacedLaterEdits> {
        // [ADR-0131 D6] FIRST: an organization-scoped rollback is refused.
        host.refuseOrganizationScopedWrite(
            `Commit '${request.commitId}'`, request,
        );
        const target = await host.readRevertableCommit(request.commitId, request.packageId);
        const all = await host.listCommits({ packageId: target.package_id });
        // listCommits is newest-first; revert every `apply` commit strictly newer
        // than the target (by created_at). Revert commits are skipped (their
        // effect is already captured by re-reverting the apply they undid).
        //
        // [#13995] "Strictly newer" is an INSTANT comparison. This site both
        // CONSUMES {@link listCommits}' ordering and re-derives the same
        // comparison itself, so neither site could correct the other: with
        // the raw column's `String()` spelling over a `Date`-materialising driver
        // the predicate
        // ranked by weekday NAME, and this rollback then reverted `apply` commits
        // OLDER than the target while skipping the newer ones it exists to undo -
        // a destructive operation planning off a wrong predicate, on every run and
        // in the same way. See {@link compareAuditInstants}.
        const targetCreatedAt = target.created_at;
        const toRevert = all.filter(
            (c) => compareAuditInstants(c.createdAt, targetCreatedAt) > 0 && c.operation === 'apply',
        );
        const revertedCommits: string[] = [];
        const failed: Array<{ commitId: string; error: string }> = [];
        // [#32700] Every step's `advisories` (the fill each revert ran, a
        // refused storage sync), in step order: dropped here, a fill a step
        // could not finish would be told to nobody.
        const advisories: RuntimeAuthoringIssue[] = [];
        // [ADR-0067 D3] Each step reverts with `replace`, stated here and by no caller; the answer names what it replaced.
        const replaced: Array<ChangedSinceItem & { commitId: string }> = [];
        for (const c of toRevert) {
            try {
                const step = await host.revertCommit({
                    commitId: c.id,
                    laterEdits: 'replace',
                    ...(request.actor ? { actor: request.actor } : {}),
                });
                revertedCommits.push(c.id);
                if (step.advisories) advisories.push(...step.advisories);
                for (const item of step.replaced ?? []) replaced.push({ commitId: c.id, ...item });
                // An item the step refused is returned, never thrown; its
                // `error` is already client-facing (P11).
                for (const item of step.failed) {
                    failed.push({
                        commitId: c.id,
                        error: `Item '${item.type}/${item.name}' was not reverted: ${item.error}`,
                    });
                }
            } catch (e: any) {
                // [#8333 · P12] The derivative of P11 — `failed[].error` on the
                // rollback response. Measured on `origin/main` by failing the
                // `sys_metadata_commit` lookup inside the inner
                // {@link revertCommit}: `SQLITE_ERROR: no such table:
                // sys_metadata` reached the field.
                //
                // This `try` wraps exactly one call, and `revertCommit` throws
                // only refusals it declared — `COMMIT_NOT_FOUND` 404
                // (measured, still quoted whole) and the lock/authorization
                // 4xx above it; its PER-ITEM failures never throw at all, they
                // are collected into its own `failed[]` (P11).
                failed.push({
                    commitId: c.id,
                    error: clientFacingFailureText(e, 'revert failed'),
                });
                console.warn(
                    `[protocol.rollbackToPackageCommit] revert of commit '${c.id}' failed: ${e?.message ?? e}`,
                );
            }
        }
        // Omitted, never `[]`, when no step had anything to report.
        return { success: failed.length === 0, revertedCommits, failed, ...(replaced.length > 0 ? { replaced } : {}), ...(advisories.length > 0 ? { advisories } : {}) };
    }

    /** The body of `ObjectStackProtocolImplementation#rollbackMetaItem`; the method's docblock there is its contract. */
    static async rollbackMetaItem(host: Pick<ProtocolHost, 'recordMetadataAudit' | 'rollbackMetaItemUnaudited'>, request: RollbackMetaItemRequest): Promise<{
            success: boolean;
            version: string;
            seq: number;
            restoredFromVersion: number;
            message?: string;
            advisories?: RuntimeAuthoringIssue[];
        }> {
        // [#28355] A refusal that carries no row of its own leaves its `denied` row here.
        return withRefusalAudit((entry) => host.recordMetadataAudit(entry), {
            operation: 'rollback', type: request.type, name: request.name, packageId: request.packageId, actor: request.actor,
            source: 'protocol.rollbackMetaItem',
        }, () => host.rollbackMetaItemUnaudited(request));
    }

    /** [#28355] The body of {@link rollbackMetaItem} before its refusal audit; that method's docblock is the contract. */
    static async rollbackMetaItemUnaudited(host: Pick<ProtocolHost, 'applyRegistryWriteThrough' | 'assertLockAllowsWrite' | 'declinesStoredRow' | 'emitMetadataMutation' | 'engine' | 'ensureObjectStorage' | 'ensureOverlayIndex' | 'findEnvironmentRows' | 'findServedOverlayRow' | 'getOverlayRepo' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'isWritablePackage' | 'metadataConflictRefusal' | 'namedBaseOverlayWriteRefusal' | 'optimisticConflictAuditEntry' | 'packagelessAddress' | 'packagelessOverlayWriteRefusal' | 'packagelessReadAddress' | 'readItemActiveRows' | 'receiptVersion' | 'recordMetadataAudit' | 'refuseOrganizationScopedWrite' | 'registryAllowsOverlay' | 'resolveOverlayPackageBinding' | 'restoreWriteFor' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'runMutationProjector' | 'shippedArtifactsOf' | 'uninstalledNamedBaseRefusal'>, request: RollbackMetaItemRequest): Promise<{
            success: boolean;
            version: string;
            seq: number;
            restoredFromVersion: number;
            message?: string;
            advisories?: RuntimeAuthoringIssue[];
        }> {
        // [ADR-0131 D6] FIRST: an organization-scoped rollback is refused.
        // See {@link organizationScopedWriteRefusal}.
        host.refuseOrganizationScopedWrite(
            `Metadata item '${request.type}/${request.name}'`, request,
        );
        if (!Number.isFinite(request.toVersion) || request.toVersion < 1) {
            const err: any = new Error(
                `rollbackMetaItem requires a positive integer 'toVersion' (got ${request.toVersion}).`,
            );
            err.code = 'INVALID_REQUEST';
            err.status = 400;
            throw err;
        }
        // #4432 / #7894 — CANONICAL TYPE KEY. See {@link canonicalMetaType}.
        // `rollbackMetaItem` is the EIGHTH `/meta` entry point on this URL
        // family (`POST /api/v1/meta/:type/:name/rollback`, caller-supplied
        // `:type`) and was the last one still deriving its type key from
        // `PLURAL_TO_SINGULAR` — the MANIFEST-COLLECTION map #7894 moved this
        // boundary off. Placed AFTER the envelope guard above rather than at
        // the very top: that is the position {@link saveMetaItem} documents for
        // this exact pair, calling this method's opening guard its structural
        // twin — a malformed request envelope is refused before its type key is
        // canonicalised, and both refusals are `INVALID_REQUEST`/400 anyway.
        //
        // What the fold reaches here, measured rather than assumed:
        //
        //  • `getEffectiveLock`'s OVERLAY limb, which queries `sys_metadata`
        //    with the raw `type`. Its artifact limb folds; the overlay limb
        //    does not. So an ADR-0010 `_lock` carried by the stored ACTIVE row
        //    was looked up under a `type` no row carries and came back `'none'`
        //    — not a neutral value but the verdict "the author declared no
        //    protection" (#5706) — while the restore below read the folded key
        //    and resolved the protected row perfectly. A lock addressable
        //    around from the wire; the one limb of this verb that was not
        //    fail-closed, and the reason this card exists.
        //  • the revertability tier (`isOverlayAllowed` / `isRuntimeCreateAllowed`)
        //    for the four MANIFEST-ABSENT types (`field`, `seed`,
        //    `external_catalog`, `translation`), which stayed plural through
        //    the manifest map and so took the PERMISSIVE PLUGIN branch — the
        //    #7894 shape, one verb over.
        //  • the `NOT_OVERRIDABLE` refusal, the two ADR-0010 audit rows and
        //    both receipt sentences, which read `request.type` and so reported
        //    the CALLER's spelling for a row written under the canonical one.
        //    `recordMetadataAudit` re-folds through `PLURAL_TO_SINGULAR`
        //    internally, which covers a manifest-present plural and misses the
        //    four manifest-absent ones; folding here is what makes the audit
        //    trail agree with the write for BOTH classes.
        //
        // [#9009] The first bullet is now HISTORY, and the residue this comment
        // used to hold open is closed. It read: "⛔ This does NOT close the class
        // at its producer … Folding there instead is the contract-first shape and
        // is deliberately left open as its own card" — a card that was never
        // filed, so the residue was invisible to the backlog for as long as the
        // sentence claimed it was tracked. {@link getEffectiveLock} now folds its
        // own type key, so this fold no longer carries the lock limb; the other
        // three bullets are still exactly what it reaches. Kept rather than
        // deleted because a reader arriving here still needs to know which of
        // these effects belong to THIS boundary and which moved to the producer.
        request = canonicalizeMetaRequestType(request);
        // [#22877] Ruling 6116165299 (Q2 i): the revert addresses ONE member
        // of a bundled type — the selector's, else the canonical one.
        const member = resolveBundleMemberSelector(request.type, request.member);
        // Canonical by construction from the fold above. NOT a second fold: the
        // `PLURAL_TO_SINGULAR` lookup that used to stand here is exactly what
        // #7894 removed from this boundary. The binding survives under its own
        // name because the row operations below read it as "the key the row is
        // stored under" — the same shape {@link deleteMetaItem} keeps for
        // `singularTypeForRepo`.
        const singularType = request.type;
        // [#32905] `?package=` addresses a holder of a type stored per
        // `(package, name)` only; on any other type it is refused first,
        // never accepted and dropped ({@link historySlotOf}).
        refusePackageSelectorOutsideSlottedTypes(singularType, request.packageId);
        // [#39536 L2 S2, #39698] An extension name (`object_extension`,
        // `picklist_extension`) two packages hold: refused, never slotted.
        // [#40349] One holder: the version must be that holder's
        // (`versionOf` below), never a deleted holder's restored into its row.
        const extensionOwner = await refuseAmbiguousExtensionRollback(host, singularType, request.name);
        if (!host.isOverlayAllowed(singularType)
            && !host.isRuntimeCreateAllowed(singularType)) {
            const err: any = new Error(
                `Metadata type '${request.type}' is not revertable — no overlay/runtime-create permission.`,
            );
            err.code = 'NOT_OVERRIDABLE';
            err.status = 403;
            throw err;
        }
        // [ADR-0150 D3/D4, #32905] For a type this door addresses by package,
        // the row slot this rollback writes ({@link historySlotOf}): a name
        // two holders' rows hold is refused naming both when no package is
        // named, before anything is read or written; `?package=` names the
        // holder whose row is restored. The version must be that slot's
        // (`versionOf` below): ⛔ never another holder's version written into
        // this holder's row.
        const slot = await historySlotOf(host, {
            type: singularType, name: request.name, ...memberOption(member),
            ...(request.packageId !== undefined ? { packageId: request.packageId } : {}),
        });
        // ADR-0010 L3 — lock blocks rollback (writes a new active row).
        // `request.type` is the CANONICAL spelling by the time it gets here
        // (fold above), which is what makes this gate read the same row the
        // restore below writes. It was the raw caller spelling until #8819.
        const _rollbackLockErr = await host.assertLockAllowsWrite({
            type: request.type,
            name: request.name,
            // [#44363] The rollback's address carries its package, as the
            // save's, the publish's and the delete's do.
            ...(request.packageId ? { packageId: request.packageId } : {}),
            operation: 'rollback',
            ...(request.actor ? { actor: request.actor } : {}),
            source: 'protocol.rollbackMetaItem',
            touched: touchedByRollback(host, request),
        });
        if (_rollbackLockErr) throw _rollbackLockErr;
        // [#42948] Named bare, two holders the row slots above do not show:
        // the package that ships the name in code, beside another package's
        // own row. After the lock, as the save and the publish ask it.
        if (request.packageId === undefined) {
            await refuseRollbackBesideOwnItemHolders(host, singularType, request.name, member);
        }
        await host.ensureOverlayIndex();
        // [ADR-0131 D6] The environment's lineage: an organization-scoped
        // request was refused above.
        const repo = host.getOverlayRepo();
        const artifactBacked = host.isArtifactBacked(singularType, request.name);
        const ref = {
            type: singularType,
            name: request.name,
            org: 'env',
        } as Parameters<typeof repo.restoreVersion>[0];
        // [#4636] The ownership key the write-through below needs, read from
        // the ROW rather than from the request — `rollbackMetaItem` has no
        // `packageId` parameter, and inventing one would let a caller re-key
        // an object it does not own. `restoreVersion` → `put` preserves an
        // existing non-null `package_id` on update, so the binding read here
        // is the binding the restored row still carries.
        //
        // Read BEFORE the restore, deliberately: the row exists at this point
        // and a read failure can still fail the whole rollback cleanly. Reading
        // it afterwards would put a fallible query downstream of a write that
        // already succeeded — the shape that ends in a `catch {}` swallowing a
        // real outage (#4867).
        //
        // [#29848, ADR-0146 D8 item 2] The row is the one the by-name read
        // naming no package SERVES ({@link findServedOverlayRow} at
        // {@link packagelessReadAddress}, its declared override first), so a
        // rollback restores the item the caller sees. Beside a row bound to the
        // read-only base (stored before #28905's close), the base's paired
        // `.custom` row that declares the override is served, and its rollback
        // restores it; the package-agnostic binding read answered whichever
        // active row of the name the store returned first, so the pair's
        // rollback addressed the base row and the named-base close below
        // refused it, naming a row the caller never meant. No row served (a
        // row only another package binds under the name): that row's binding,
        // as before.
        // [#32905] Named by the request, the slot {@link historySlotOf} resolved.
        let rollbackPackageId: string | null;
        if (slot?.addressed) {
            rollbackPackageId = slot.owner.packageId;
            // [#32905] A slot no stored row holds is the package's own (it
            // ships the name, or no row of the name is stored at all): never
            // minted for an id no installed package has, as the save door
            // refuses one ({@link uninstalledNamedBaseRefusal}).
            if (!slot.held) {
                const unbound = host.uninstalledNamedBaseRefusal(
                    { type: singularType, name: request.name, packageId: rollbackPackageId },
                    { verb: 'rollback' },
                );
                if (unbound) throw unbound;
            }
        } else {
            const servedPackage = await host.packagelessReadAddress(singularType, request.name, member);
            const served = await host.findServedOverlayRow({
                type: singularType,
                name: request.name,
                state: 'active',
                ...(servedPackage !== undefined ? { packageId: servedPackage } : {}),
                ...memberOption(member),
                servedOverride: true,
            });
            rollbackPackageId = served !== undefined
                ? ((served.row as { package_id?: string | null } | null)?.package_id ?? null)
                : await host.resolveOverlayPackageBinding(singularType, request.name, member);
            // [#44182, ADR-0150 D3] A disabled package's row is never the
            // address while exactly one enabled package has a row of the name:
            // that row is, as the save naming no package takes it. The row the
            // store returned first decided it.
            const disabled = (id: string): boolean => host.engine.registry?.isPackageDisabled?.(id) === true;
            if (rollbackPackageId !== null && singularType !== 'package' && disabled(rollbackPackageId)) {
                const { candidates } = await host.packagelessAddress(singularType, request.name, member, 'active');
                const enabled = candidates.filter((id) => !disabled(id));
                if (enabled.length === 1) rollbackPackageId = enabled[0] ?? null;
            }
        }
        // [ADR-0146 D11, D1] A rollback writes the row its binding names, so
        // a rollback of a packaged item's package-less row (an overlay type's
        // row the ceremony has not moved, or none stored, whose restore writes
        // the package-unbound row) is the package-less write, closed
        // ({@link packagelessOverlayWriteRefusal}): rollback, like source save
        // and reset, is offered on the writable package — the base's paired
        // `.custom`, where `os migrate packageless-overlays` moves the row.
        //
        // [#28905, ADR-0146 D1, D11] …and so is the rollback of a row bound to
        // the read-only base itself (a save naming the base stored it before
        // that save was closed): the restore writes the base-bound row again,
        // so it is refused as that save is ({@link namedBaseOverlayWriteRefusal}),
        // naming the pair a version's body is saved into. The row stays
        // served; a delete naming the base removes it.
        // [ADR-0150 D3] What a refusal of a rollback that named no package may not name.
        const hiddenPart = request.packageId === undefined
            ? { hidden: hiddenHolderOf(host.engine, singularType, request.name, [rollbackPackageId]) } : {};
        {
            const closed = await host.packagelessOverlayWriteRefusal(
                { type: singularType, name: request.name, packageId: rollbackPackageId, state: 'active', ...memberOption(member) },
                'rollback',
            );
            if (closed) throw closed;
            const namedBase = host.namedBaseOverlayWriteRefusal(
                { type: singularType, name: request.name, packageId: rollbackPackageId, ...memberOption(member), ...hiddenPart },
                'rollback',
            );
            if (namedBase) throw namedBase;
            // [#40333, ADR-0146 D3 merge question 18] …and the type gate: a
            // rollback writes the row its binding names, so a leftover item of
            // another type in the organization customization package is not
            // restored there — it stays delete-only. See
            // `organizationCustomizationTypeRefusal`.
            const wrongType = organizationCustomizationTypeRefusal(
                host.engine, { type: singularType, name: request.name, packageId: rollbackPackageId }, 'rollback',
            );
            if (wrongType) throw wrongType;
        }
        // [ADR-0150 D3, the 2026-11-26 note] A rollback naming no package
        // that restores the package-unbound row of a name only disabled
        // packages hold rewrote their customization, hidden with them, so the
        // next enable served the restored body. It asks the judgment the
        // save and the delete ask ({@link packagelessHolderRefusal}, its
        // disabled-holders judgment only), after the D11 close above, and is
        // refused with the enable as the remedy, nothing written.
        //
        // [#37851 ruling A] Whether or not a package-unbound row is stored
        // now: with none stored but its history kept, the restore inserted
        // the package-unbound row again, the same customization, so it is
        // refused with the same remedy. And a rollback naming no package that
        // restores a disabled package's OWN row (the binding read above names
        // it) wrote that row, which the next enable served, while the bare
        // save of the item is refused: it is asked the judgment's first state
        // ({@link disabledHoldersOnlyRefusal}, the `?package=` remedy, which
        // the rollback naming that package reaches).
        let recordedPackageId: string | null = null;
        let hiddenRowRefusal: ReturnType<typeof disabledRowAddressRefusal>;
        if (request.packageId === undefined) {
            const active = await host.packagelessAddress(singularType, request.name, member, 'active');
            const holderRefusal = packagelessHolderRefusal(
                host, 'rollback', request.type, singularType, request.name, member,
                {
                    candidates: [...new Set([...active.candidates, ...(rollbackPackageId !== null ? [rollbackPackageId] : [])])],
                    unbound: rollbackPackageId === null,
                },
                'disabled-holders',
            );
            if (holderRefusal) throw holderRefusal;
            // [#44182, ADR-0150 D3] …and, of every type, never into a row a
            // disable hides, the save's own judgment
            // ({@link disabledRowAddressRefusal}). Thrown below, once the
            // version and its body have passed every other check: a rollback
            // refused for another reason (no such version, a body refused, an
            // item sealed) keeps that answer, since neither enabling nor
            // naming the package would let it through.
            hiddenRowRefusal = disabledRowAddressRefusal(
                host, 'rollback', request.type, singularType, request.name, rollbackPackageId, active,
            )
                // [#43855] …nor into one hidden with its disabled holders, or
                // a new one no read would show
                // ({@link hiddenWithDisabledHoldersRefusal}).
                ?? hiddenWithDisabledHoldersRefusal(host, 'rollback', request.type, singularType, request.name, {
                    target: rollbackPackageId, candidates: active.candidates, unbound: rollbackPackageId === null,
                });
            // [#43600, ADR-0070 D1] No row of the name is stored: the item was
            // deleted, so no row says whose it is, but the version records the
            // package it was written for. It goes back there, as the rollback
            // naming that package restores it, while the package can take it:
            // installed, enabled, writable and open to the type. Any other
            // version is restored into no package, as before.
            if (rollbackPackageId === null && active.candidates.length === 0 && !active.unbound) {
                const version = await host.engine.findOne('sys_metadata_history', {
                    where: { type: singularType, name: request.name, version: request.toVersion },
                    context: { isSystem: true },
                }) as Record<string, unknown> | null;
                const recorded = version && version.metadata != null ? historyRowAttribution(version) : undefined;
                const target = { type: singularType, name: request.name, packageId: recorded };
                // [#43919] An extension is always a package's item: there is
                // no restore into no package to fall back to, so its recorded
                // package is the binding, or the rollback is refused saying
                // why that package cannot take it.
                if (recorded && EXTENSION_WRITER_RECORDED_TYPES.has(singularType)) {
                    const refused = deletedExtensionRollbackRefusal(host, singularType, request.name, request.toVersion, recorded);
                    if (refused) throw refused;
                    rollbackPackageId = recorded;
                } else if (recorded && host.isWritablePackage(recorded)
                    && !host.uninstalledNamedBaseRefusal(target, { verb: 'rollback' })
                    && !organizationCustomizationTypeRefusal(host.engine, target, 'rollback')
                    && host.engine.registry?.isPackageDisabled?.(recorded) !== true
                    // [#43855] …and no package whose row is hidden with the
                    // name's disabled holders: the customization pair of one
                    // is never disabled itself, and the restore there would
                    // store a row no read shows. Refused below instead.
                    && !(hiddenRowRefusal && everyHolderDisabled(host, singularType, request.name, [recorded]))) {
                    recordedPackageId = recorded;
                }
            }
        }
        // [ADR-0146 D2] A rollback of the base's paired `.custom` row is the
        // pair's declared override, as its save is: it edits no managed item,
        // so the store is told a runtime-only write — never judged an artifact
        // override from `isArtifactBacked` alone, which seals it on a type with
        // no overlay channel (a page, a flow). The restored body is judged by
        // the override write gate as that save is ({@link overrideWriteVerdict}
        // into the pair): a version that declares no override is refused as
        // the save is, with nothing written.
        // [#29414] The derivation a commit revert's restore limb shares ({@link restoreWriteFor}).
        const { intent, deriveRestoredBody } = host.restoreWriteFor(
            singularType, request.name, rollbackPackageId, artifactBacked, 'protocol.rollbackMetaItem', request.actor, hiddenPart.hidden,
        );
        try {
            const restoreInto = (packageId: string | null, derive: typeof deriveRestoredBody) => repo.restoreVersion(ref, request.toVersion, {
                // #4556 — NULL, not 'system', for an actor-less rollback.
                actor: request.actor ?? null,
                source: 'protocol.rollbackMetaItem',
                ...(request.message ? { message: request.message } : {}),
                intent,
                // [#21470] The divergent `name` refusal, [ADR-0086 D3] the
                // permission set's owner judge against the binding read above
                // and [#25278] the save door's refusal family, each
                // rethrown below with nothing written; then [#20790] R2 — a rollback past the
                // credential move keeps the write-only channel's current
                // credential and stores none. See {@link restoredBodyWriter}.
                // [ADR-0146 D2] …and, for the pair's row, the override write gate.
                deriveRestoredBody: async (historyBody) => {
                    const body = await derive(historyBody);
                    // [#44182] An edit of a shipped item whose type takes no
                    // overlay is left to the store, which refuses it as sealed.
                    const sealed = intent === 'override-artifact' && !host.registryAllowsOverlay(singularType);
                    // [#43855] The package the version records takes the
                    // restore only where its row is no hidden one (above).
                    if (hiddenRowRefusal && !sealed && (packageId === null || packageId !== recordedPackageId)) throw hiddenRowRefusal;
                    return body;
                },
                // [#22877] The member whose lineage `toVersion` is taken from.
                ...memberOption(member),
                // [#29848, #29414] The row the binding above names, and no other
                // package's row of the name: its parent hash, and the write.
                packageId,
                // [#32905] …and only a version of that row's slot: named by
                // the request, or, named bare, the name's one remaining slot
                // ({@link historySlotOf}'s sole owner), so a version recorded
                // as a deleted holder's is refused `404 VERSION_NOT_FOUND`
                // naming that holder, never written into the remaining row.
                ...(slot !== undefined ? { versionOf: slot.owner } : {}),
                ...(request.packageId === undefined ? { namesNoPackage: true } : {}),
                // [#40349] …and, for an extension name one package holds, only
                // a version that package wrote (or one recorded before the
                // writer was), refused with the type's remedy.
                ...(extensionOwner !== undefined
                    ? { versionOf: extensionOwner.versionOf, versionOfRemedy: extensionOwner.remedy }
                    : {}),
                // [#37130] The platform's own record is never restored: refused
                // as the metadata service's `rollback` refuses it, nothing written.
                refusePlatformRecord: true,
            });
            // [#43600] Into the recorded package first. No answer moves but the
            // package: the body passes what a restore into no package asks,
            // then what one into that package asks, and a body only the second
            // refuses (the package dropped a dependency since) is restored
            // into no package, as before.
            let result: Awaited<ReturnType<typeof restoreInto>> | undefined;
            let refusedByRecorded: unknown;
            if (recordedPackageId !== null) {
                const own = host.restoreWriteFor(
                    singularType, request.name, recordedPackageId, artifactBacked, 'protocol.rollbackMetaItem', request.actor, hiddenPart.hidden,
                );
                try {
                    result = await restoreInto(recordedPackageId, async (historyBody) => {
                        await deriveRestoredBody(historyBody);
                        return own.deriveRestoredBody(historyBody);
                    });
                    rollbackPackageId = recordedPackageId;
                } catch (error) {
                    if (error instanceof ConflictError || !declaresClientRefusal(error)) throw error;
                    refusedByRecorded = error;
                }
            }
            result ??= await restoreInto(rollbackPackageId, deriveRestoredBody);
            if (refusedByRecorded !== undefined) {
                console.warn(
                    `[protocol.rollbackMetaItem] ${request.type}/${request.name} version ${request.toVersion} was written for package `
                    + `'${recordedPackageId}', which refuses it now, so it is restored into no package: `
                    + `${(refusedByRecorded as Error).message}`,
                );
            }
            // #4521 — a rollback is a live write like any other: the restored
            // body must be the one the runtime dispatches on immediately, not
            // after someone lists the type.
            // #4636 — …under the SAME ownership key `saveMetaItem` used. Left
            // unpassed, an object row bound to `app.<slug>` re-registered here
            // under the `'sys_metadata'` sentinel and `registerObject` threw
            // `already owned by package "app.<slug>"` into the best-effort
            // `console.warn` — a rollback that reported success while the
            // registry kept serving the body it was supposed to revert.
            //
            // [#32700] The object's stored computed fields as served BEFORE the
            // restored body goes live: what the fill below diffs against, as
            // the save door captures before its own write-through.
            const storedExpressions = captureStoredExpressionChange(host.engine, singularType, request.name);
            // [#44414] Whether the flow answers at its bare address, as served before the restore.
            const flowAddress = captureFlowBareAddresses(host.engine, singularType === 'flow' ? [request.name] : []);
            await host.applyRegistryWriteThrough({
                type: singularType,
                name: request.name,
                item: result.item.body,
                packageId: rollbackPackageId,
                // [#6602] A rollback restores the row IN ITS OWN SCOPE — an
                // org-scoped restore must not graft the body process-wide.
                organizationId: null,
            });
            // [#32700] …and its storage synced, as the save door syncs it: a
            // restored body that brings a field back needs its column. A refused
            // sync is told to the caller on `advisories` and fails nothing (the
            // row is written, registered and served).
            const advisories: RuntimeAuthoringIssue[] = [];
            const storageRefused = await host.ensureObjectStorage(singularType, request.name);
            if (storageRefused) advisories.push(storageRefused);
            // [#7748] ADR-0010 — success audit (best-effort). Same position as
            // `saveMetaItem`'s: persistence committed, registry write-through
            // done, before the receipt. A rollback reached `recordMetadataAudit`
            // only through `assertLockAllowsWrite`'s DENY path before this, so a
            // refused rollback was recorded and a performed one was not.
            await host.recordMetadataAudit({
                type: request.type,
                name: request.name,
                organizationId: null,
                // [#44363] The package of the row the restore wrote.
                packageId: rollbackPackageId,
                operation: 'rollback',
                outcome: 'allowed',
                code: 'ok',
                ...(request.actor ? { actor: request.actor } : {}),
                source: 'protocol.rollbackMetaItem',
                note: `restored from version ${request.toVersion}`,
            });
            // [ADR-0094] Awaited projection BEFORE the fire-and-forget
            // listener below — the order `saveMetaItem`'s comment
            // establishes. A rollback restores the row and the in-memory
            // registry to the target version; a derived read-model (e.g. the
            // `datasource` projector's) must be just as current
            // when this call returns, not only after the next unrelated
            // write or boot reconciliation (ADR-0094 D4) eventually heals it.
            // `body` is the restored version's own — the same value the
            // write-through above registered.
            await host.runMutationProjector({
                type: singularType,
                name: request.name,
                state: 'active',
                organizationId: null,
                body: result.item.body,
                // [#31698] The row this rollback wrote (ADR-0150 D4).
                ...projectorEventPackage(singularType, rollbackPackageId),
            });
            // [#14179] A rollback is a live write like any other (#4521, the
            // line the write-through above is made under) — so it announces
            // itself on the ONE choke point, {@link emitMetadataMutation}, the
            // way its emitting siblings do. Boot-cached consumers wired to
            // `onMetadataMutation` re-bind on the RESTORED body, and the
            // #13331 cluster leg fans the same signal out to peers; without
            // this line both halves saw a rollback as nothing at all. `state`
            // is `'active'` because the restore leaves an active row, and the
            // scope is the row's own — the same one the write-through got.
            host.emitMetadataMutation({
                type: singularType,
                name: request.name,
                state: 'active',
                organizationId: null,
                ...mutationEventMember(singularType, member),
                // [#32451] The binding of the row the rollback restored.
                ...mutationEventPackage(rollbackPackageId),
            });
            // [#32700] A stored computed field the restored body adds, turns
            // from a formula, or gives another expression is filled over the
            // object's existing rows, as the save door fills it after #32527
            // (`protocol-stored-expression-fill.ts`, the one fill path), and
            // reported per field on the same omitted-when-empty `advisories`.
            // After the event, before the answer, as the save door orders it.
            advisories.push(...await fillStoredExpressionChange(storedExpressions, { storageRefused: storageRefused !== undefined }));
            advisories.push(...flowAddress.ended([]).map(({ issue }) => issue));
            return {
                success: true,
                // [#21207] Keyed, never the stored content hash (`receiptVersion`).
                version: await host.receiptVersion(result.version),
                seq: result.seq,
                restoredFromVersion: request.toVersion,
                // [#34681 rider 1] Naming the package of the row it restored,
                // as the delete's receipt names the row it removed.
                message: `Reverted to version ${request.toVersion}${rollbackPackageId !== null ? ` (package=${rollbackPackageId})` : ''} — type=${request.type}, name=${request.name} [seq=${result.seq}]`,
                // Omitted, never `[]`, when there is nothing to report: a clean
                // rollback's answer bytes are unchanged.
                ...(advisories.length > 0 ? { advisories } : {}),
            };
        } catch (err: any) {
            if (err instanceof ConflictError) {
                // [#21207] Keyed values or none in the text and attributes.
                const conflict = await host.metadataConflictRefusal(
                    err,
                    `${request.type}/${request.name}`,
                    `${request.type}/${request.name} advanced during rollback.`,
                );
                // [#44363] The entry with the package of the row the restore addressed.
                await host.recordMetadataAudit({
                    ...host.optimisticConflictAuditEntry({
                        type: request.type,
                        name: request.name,
                        operation: 'rollback',
                        ...(request.actor ? { actor: request.actor } : {}),
                        source: 'protocol.rollbackMetaItem',
                        expectedParent: err.expectedParent,
                        actualHead: err.actualHead,
                    }),
                    packageId: rollbackPackageId,
                });
                throw conflict;
            }
            throw err;
        }
    }
}
