// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#29985 codemod] The "Save refusals, saveMetaItem, saveConflict,
 * migrateStoredMetadata" facet of `ObjectStackProtocolImplementation`: the
 * bodies of `metaTypeNamespaceExists`, `viewContainerNameCollisionRefusal`,
 * `saveMetaItem`, `saveMetaItemUnaudited`, `migrateStoredMetadata` moved out of
 * `protocol.ts` whole (split by #29998 and #30687).
 *
 * A MOVE, not a redesign. `ProtocolSaveFacet` is a stateless facet over the host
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

import { storedBatchPassPendingRefusal, storedKeysAwaitingBatchPass, storedObjectRowsBatch, withStoredBatch } from './stored-object-rows-batch.js';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import { applyOldShapeFormRowRemovals, healOldShapeFormRowRemovals, formAddressClashRefusal, packagelessListOverFormRefusal, type OldShapeFormRowRemoval } from './protocol-form-writes.js';
import { MetadataAuthoringSurfaceSchema, isPackageAddressedHistoryMetaType } from '@objectstack/spec/api';
import { stampHtmlPageRequires } from './runtime-authoring-gate.js';
import { SysMetadataRepository, actionCustomizationHoldersOf, actionHeldOnlyOnOtherObjects, actionRowsBindingObjectOf, isPackageBoundRow, packagelessAddressAmbiguityRefusal } from './sys-metadata-repository.js';
import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { ConflictError, itemDiscriminator, readLegacyOrganizationRows } from '@objectstack/metadata-core';
import { savedItemNameRefusal } from '@objectstack/metadata/view-container-name';
import { authoringClientOf } from './draft-changes.js';
import { pluralToSingular } from '@objectstack/spec/shared';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import { isAggregatedViewContainer } from '@objectstack/spec/ui';
import {
    TRANSLATED_ECHO_NOTICE_ID,
    restoreTranslatedEchoes,
    translatedEchoNotices,
} from './protocol-translated-echo.js';
import { PROTOCOL_VERSION, stripReadDecorations } from '@objectstack/spec/kernel';
import { describeAtRestFinding } from '@objectstack/spec/automation';
import { collectDecisionModeReview, collectViewAllFieldsReview } from './stored-migration.js';
import { judgeStoredViewBulkActions, servedInvalidOf } from './protocol-stored-view-selection.js';
import { withStoredPairRuleRenames } from './protocol-stored-pair-validation-rule-rename.js';
import type {
    StoredFlowCanonicalization,
    StoredMigrationNotice,
    StoredMigrationReport,
    StoredMigrationRow,
    StoredMigrationTodo,
} from './stored-migration.js';
import { droppedWithheldKeyNotices } from './protocol-credential-carry-forward.js';
import { overrideWriteRefusalError } from './protocol-packaged-base-refusal.js';
import { isNameHolderRow, isNameHolderType, isOwnPackageItem, isOwnPackageItemType, ownItemShippersOf } from './protocol-own-package-item.js';
import { objectBodyExtensionFieldSuffixRefusal } from './protocol-extension-field-suffix.js';
import { flowVerdictBody, storableFlowBody } from './protocol-flow-save-replay.js';
import { withParsedStoredActions } from './protocol-stored-action-parse.js';
import { datasourceCredentialsRefSaveRefusal } from './protocol-datasource-credentials-ref.js';
import { withNullMasterRowCounts } from './protocol-destructive-null-master.js';
import { objectExtensionLoss } from './protocol-destructive-extension.js';
import { withStillShownBy } from './destructive-still-shown-by.js';
import { canonicalMetaType, canonicalizeMetaRequestType, resolveOverlaySchema } from './protocol-meta-type-schema.js';
import {
    isObjectOfDisabledPackage,
    permissionSetOwnerBindingRefusal,
    protectionBlockRefusal,
    runtimeHookWithoutBodyRefusal,
    runtimeJobRefusal,
    withoutProtectionBlock,
} from './protocol-authoring-refusals.js';
import { zodIssuesToMetadataIssues } from './protocol-metadata-issues.js';
import {
    graftFoldedFormSections,
    graftNormalizedOperators,
    normalizeViewMetadata,
    projectStorableViewBody,
    withDeclaredPageTypeDefault,
} from './protocol-view-normalization.js';
import { isShippedViewItem, stripDerivedProvenance } from './protocol-package-bindings.js';
import { mutationEventMemberOfBody } from './protocol-bundle-members.js';
import { mutationEventPackage, projectorEventPackage } from './protocol-mutation-package.js';
import { clientFacingFailureText } from './protocol-client-failures.js';
import {
    destructiveChangeRemedy,
    detectDestructiveObjectChanges,
    specValidationFindings,
} from './protocol-write-face.js';
import { isNonCanonicalStoredType } from './protocol-stored-overlay-types.js';
import type { SaveMetaItemRequest } from './protocol-door-requests.js';
import { withRefusalAudit } from './protocol-refusal-audit.js';
import { captureStoredExpressionChange, fillStoredExpressionChange } from './protocol-stored-expression-fill.js';
import { captureSharedSyncs } from './protocol-shared-sync-notice.js';
import { reportObjectRegistryRefusal } from './protocol-registry-hydration.js';
import type { MutationProjectionOutcome } from './protocol-mutation-events.js';
import { heldNameCreateRefusal, isHeldNameExemptWrite } from './protocol-held-name.js';
import type { ProtocolHost } from './protocol-host.js';
import { packagelessCreateRefusal } from './protocol-packageless-create.js';
import type { ObjectStackProtocolImplementation } from './protocol.js';
import { saveRegistryQuestion } from './registry-question.js';
import { OBJECT_EXTENSION_TYPE, registrableObjectExtension, type ObjectExtensionRegistry } from './protocol-object-extension-item.js';
import { extensionItemSignUpVerdict, extensionSignUpNotices } from './protocol-extension-sign-up-save.js';
import { PICKLIST_EXTENSION_TYPE, picklistExtensionItemRefusal } from './protocol-picklist-extension-item.js';
import { POSITION_EXTENSION_TYPE, positionExtensionItemRefusal, type PositionExtensionRegistry } from './protocol-position-extension-item.js';
import { PERMISSION_EXTENSION_TYPE, permissionExtensionItemRefusal, type PermissionExtensionRegistry } from './protocol-permission-extension-item.js';
import type { PicklistExtensionRegistry } from './protocol-picklist-extension-item.js';
import { ownItemHoldersRefusal, rowHeldBaseAddressOf, servedAddressJudgment } from './protocol-meta-item-face.js';
import { overlayMemberValue } from './migrations/overlay-index.js';
import { packagelessContentPackage, shippingPackageIds } from './protocol-environment-rows.js';
import type { StoredOverlayRow } from './item-lock.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { soleEnabledRowHolder } from './protocol-enabled-holders.js';
import { hiddenWithDisabledHoldersRefusal } from './protocol-disabled-holders-hidden-write.js';
import { packageScopedRefusalOf } from './protocol-meta-item-reads.js';
import { pairsOf } from '@objectstack/metadata-core';
import { BatchRowHealError, canJudgeBatchObjects, isBatchObjectType, readActiveBatchRow, settleBatchObjectRows, undoBatchRowWrite, undoOutcomeForLog, type WrittenBatchRow } from './batch-object-registration.js';
import { retireOverlayCacheOnRollback } from './meta-overlay-cache.js';
import { isObjectDefaultVisibilityWrite, objectDefaultVisibilityDoorRefusal } from './protocol-object-default-visibility-judge.js';
import { isPermissionSetAdjustmentWrite, permissionSetAdjustmentDoorRefusal } from './protocol-permission-set-adjustment-judge.js';
import { isPositionAdjustmentWrite, positionAdjustmentDoorRefusal } from './protocol-position-adjustment-judge.js';
import { packageSourceFilesOf } from './package-source-files.js';
import { packageFileSideEffects, packageFilesOfItem, saveItemToPackageFiles } from './protocol-package-file-publish.js';
import { CreateOnlyTaken, createOnlyConflict, createOnlyTaken, type CreateOnlyHeadReader } from './protocol-save-conflict.js';
import { holdItemRows } from './stored-item-rows.js';
// [cloud ADR-0118 D5] The app skill text cap's save-door read; the measure is the spec's.
import { packageSkillTextCapRefusal } from './protocol-skill-text-cap.js';

export class ProtocolSaveFacet {
    /**
     * Does `sys_metadata` already carry a row under this type key?
     *
     * Reached ONLY from {@link refuseUnmintableMetaType} after the static
     * verdict has fired, so it costs nothing on the ordinary save path. Not
     * scoped by name, org or state on purpose: the question is whether the
     * NAMESPACE exists, and a residue row is exactly as real in a draft or in
     * another org's overlay as it is here.
     *
     * An UNPROVISIONED store counts as "no" and the refusal stands — a
     * deployment whose `sys_metadata` table does not exist yet has no residue to
     * protect, and is the state in which this card's own defect (minting the
     * first row of a namespace nothing serves) is at its most reachable. Any
     * OTHER read failure propagates as `503 SERVICE_UNAVAILABLE`
     * ({@link rethrowUnlessMetadataStoreUnprovisioned}): inventing "no rows"
     * from an outage would answer `400 '<type>' is not a metadata type` — an
     * existence claim about the store, stated while the store was unreachable —
     * for a write that may be perfectly legal (AGENTS.md "Absence must be loud",
     * #5186).
     */
    static async metaTypeNamespaceExists(host: Pick<ProtocolHost, 'findEnvironmentRow' | 'rethrowUnlessMetadataStoreUnprovisioned'>, type: string): Promise<boolean> {
        try {
            // [#21908, ADR-0096 D5] The explicit system opt-in: an existence
            // probe of the platform store, never a read on a caller's behalf.
            const row = await host.findEnvironmentRow('sys_metadata', { where: { type }, context: { isSystem: true } });
            return row != null;
        } catch (error) {
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            return false;
        }
    }

    /**
     * [#21639] The save door's ONE collision predicate for a view container:
     * a container is refused when its save name, or any name its expansion
     * produces, is a name already served from elsewhere — the family's rule,
     * which replaces its two one-shape checks (#21558's own expansion,
     * #21620's sibling of the same object) and adds the shapes they left open.
     *
     * Both read doors give a name with a stored row of its own that row
     * (#21510's one predicate, {@link namesWithOwnStoredRow}), and fill a
     * row-less name with an expansion, the last one read winning within a
     * package's slot and on a by-name read that names no package
     * ({@link servedViewExpansion}). So a container whose ROW name is
     * served from elsewhere hides that view on both doors and, being no view
     * itself, leaves no read answering a view under the name; a container
     * whose EXPANSION takes such a name replaces that view on both doors with
     * no word to anyone (ADR-0126: no silent override). Neither is ever what
     * the author meant, so both are refused here, at authoring (Prime
     * Directive 12), and the readers keep their one predicate: ⛔ no second
     * own-row test and no precedence rule in the readers.
     *
     * "Elsewhere" is triage's two sources, judged by the readers' own pieces,
     * never a copy of them:
     *  - another stored container's expansion, in the caller's selection,
     *    whatever that container's object: the rows
     *    {@link readActiveOverlayRows} selects (the environment's) with no
     *    package filter, parsed by
     *    {@link storedOverlayEntries} and expanded by
     *    {@link expandStoredViewContainers} with each row's own package
     *    binding. The row stored under the save name is left out: it is the
     *    row this save replaces, so a container's own re-save is never its
     *    own sibling;
     *  - a view item a package ships ({@link lookupArtifactItem}, the
     *    registry's artifact read, which never answers a tenant-authored
     *    row, holding a view item: {@link isShippedViewItem}), except the
     *    views of the shipped container this row overlays
     *    by its own name ({@link overlaidShippedContainerViewNames}): ADR-0005
     *    keys an overlay by its own name, so an overlay of a package's
     *    container stands in for that container and its views.
     * A name the container's OWN expansion produces is a third source for its
     * save name only: as the row of that name it would hide its own view.
     *
     * Every name the container would serve is its expansion as the readers
     * place it, {@link expandRuntimeViewContainer} with the request's package
     * binding (the binding the row is stored under), so every member kind,
     * the expander's de-duplication and #21334's own-name arm on another
     * package's object are judged where the readers put them. The body judged
     * is the one the author sent, with the door's own `name` stamp applied
     * first (a body with no `name` is judged under the save name), BEFORE
     * {@link normalizeViewMetadata}'s identity patch: a `form`-only container
     * under a registered view item's name would otherwise take that item's
     * `viewKind` and reach the schema as a malformed view item.
     *
     * What still saves: a view item (`viewKind` set), which is not a
     * container and under any of these names is that name's sanctioned
     * override; a container under its object's name, or under any name of
     * its own, whose expansion collides with nothing; an overlay of a
     * package's own container; #21334's own-name arm. Rows already stored in a refused shape keep
     * their bytes and are served as before; a new save of one, a re-save
     * included, is refused until its body stops colliding, and the re-savers
     * that write through this door (`migrateStoredMetadata`,
     * `duplicatePackage`) record that refusal as the row's failure.
     *
     * `VALIDATION_ERROR` / 400, the envelope of the name check it sits beside
     * (`savedItemNameRefusal`). The message names the other owner (the stored
     * container, the shipping package, or the container's own expansion) and
     * gives the family's prescription: add the view as a member of the
     * container that owns the name, or save a view item under the name. ⛔ It
     * never prescribes a save under a name another stored row holds: an
     * author (or an AI) following such an arm literally would replace that
     * row and drop the very views this refusal keeps serving. Runtime words
     * carry no tracker number.
     */
    static async viewContainerNameCollisionRefusal(host: Pick<ProtocolHost, 'expandRuntimeViewContainer' | 'expandStoredViewContainers' | 'lookupArtifactItem' | 'overlaidShippedContainerViewNames' | 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'storedOverlayEntries'>, type: string,
            item: unknown,
            saveName: string,
            packageId: string | null | undefined,): Promise<(Error & { code: 'VALIDATION_ERROR'; status: 400 }) | undefined> {
        if (pluralToSingular(type) !== 'view') return undefined;
        if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
        const body = item as Record<string, unknown>;
        const stamped = body.name ? body : { ...body, name: saveName };
        if (!isAggregatedViewContainer(stamped)) return undefined;
        const served = host.expandRuntimeViewContainer(type, stamped, { packageId });

        let records: any[] = [];
        try {
            // [ADR-0131 D6] A save lands environment-wide, so its siblings are
            // the environment-wide rows.
            records = await host.readActiveOverlayRows({ type });
        } catch (error) {
            // [#5532] The readers' rule: only an unprovisioned store means "no
            // rows". Any other failure is not answered as "no sibling".
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
        const siblings = host.expandStoredViewContainers(
            type,
            host.storedOverlayEntries({ type }, records).filter((entry) => entry.name !== saveName),
        );
        const siblingServing = (name: string) => siblings.find(({ item: expanded }) => expanded.name === name);
        const overlaid = host.overlaidShippedContainerViewNames(type, stamped, packageId);
        const shippedServing = (name: string): Record<string, unknown> | undefined => {
            if (overlaid.has(name)) return undefined;
            const artifact = host.lookupArtifactItem(type, name) as Record<string, unknown> | undefined;
            if (!artifact || !isShippedViewItem(artifact)) return undefined;
            return typeof artifact._packageId === 'string' && artifact._packageId !== '' ? artifact : undefined;
        };
        const refusal = (text: string) => {
            const err = new Error(`Invalid view container: ${text}`) as Error & { code: 'VALIDATION_ERROR'; status: 400 };
            err.code = 'VALIDATION_ERROR';
            err.status = 400;
            return err;
        };
        const kindOn = (view: Record<string, unknown>) => `${String(view.viewKind)} view on '${String(view.object)}'`;
        const viewItem = (name: string) => `a view item (name, object, viewKind and config) under '${name}'`;
        const asMemberOf = (container: string) =>
            `Add the view as a member of the container '${container}' (its list or listViews)`;
        const ofItsOwn = 'the container under a name of its own that no package ships and no stored container expands';

        // ⛔ Every message names the owner, then gives the prescription, and
        // only then explains: a 4xx message crosses the REST boundary bounded
        // at 500 characters by truncating its TAIL (`CLIENT_MESSAGE_MAX`), so
        // the explanation is the half an author can lose and still act.
        //
        // The save name: the row this container would be.
        const rowHides = 'this container would be that row, so';
        const sibling = siblingServing(saveName);
        if (sibling) {
            return refusal(
                `it is saved under '${saveName}', which is a name the stored container '${sibling.container.name}' `
                + `expands (its ${kindOn(sibling.item)}). ${asMemberOf(sibling.container.name)}, or save `
                + `${viewItem(saveName)}. An expanded view fills only a name that has no stored row of its own, and `
                + `${rowHides} that view would no longer be served and no read would answer a view under '${saveName}'.`,
            );
        }
        const shipped = shippedServing(saveName);
        if (shipped) {
            return refusal(
                `it is saved under '${saveName}', which is the name of the ${kindOn(shipped)} the package `
                + `'${String(shipped._packageId)}' ships. Save ${viewItem(saveName)} to override the packaged view, or `
                + `save ${ofItsOwn}. A stored row under a packaged view's name takes that view's place, and ${rowHides} `
                + `the packaged view would no longer be served and no read would answer a view under '${saveName}'.`,
            );
        }
        const own = served.find((expanded) => expanded.name === saveName);
        if (own) {
            const object = String(own.object);
            const objectRow = records.find((record) => record?.name === object && record?.name !== saveName);
            const firstArm = objectRow === undefined
                ? `Save the container under its object's name, '${object}'`
                : isAggregatedViewContainer(host.storedOverlayEntries({ type }, [objectRow])[0]?.data)
                    ? asMemberOf(object)
                    : `Save ${ofItsOwn}`;
            return refusal(
                `it is saved under '${saveName}', which is a name its own expansion produces (its ${kindOn(own)}). `
                + `${firstArm}, or save ${viewItem(saveName)}. An expanded view fills only a name that has no stored `
                + `row of its own, and ${rowHides} no read would answer a view under '${saveName}'.`,
            );
        }

        // Every name its expansion produces: the views this container would serve.
        for (const view of served) {
            const name = String(view.name);
            const taken = `its ${kindOn(view)} would be served as '${name}'`;
            const other = siblingServing(name);
            if (other) {
                return refusal(
                    `${taken}, a name the stored container '${other.container.name}' already expands. `
                    + `${asMemberOf(other.container.name)}, or save ${viewItem(name)}. Saved under '${saveName}', this `
                    + `container and that one would both serve '${name}': the one read last would replace the other's `
                    + `view on both doors, and nothing would say why.`,
                );
            }
            const packaged = shippedServing(name);
            if (packaged) {
                return refusal(
                    `${taken}, the name of the ${String(packaged.viewKind)} view the package `
                    + `'${String(packaged._packageId)}' ships. Save ${viewItem(name)} to override the packaged view, or `
                    + `give the member a key of its own that no package ships and no stored container expands. Saved `
                    + `under '${saveName}', this container's view would replace the packaged view on both doors, and `
                    + `nothing would say why.`,
                );
            }
        }
        return undefined;
    }

    /** The body of `ObjectStackProtocolImplementation#saveMetaItem`; the method's docblock there is its contract. */
    static async saveMetaItem(host: Pick<ProtocolHost, 'recordMetadataAudit' | 'saveMetaItemUnaudited'>, request: SaveMetaItemRequest): Promise<{
            state: "draft" | "active";
            message: string;
            advisories?: {
                rule: string;
                path: string;
                where: string;
                message: string;
                hint: string;
                severity: "error" | "info" | "warning";
            }[] | undefined;
            projectionApplied?: MutationProjectionOutcome | undefined;
            success: boolean;
            version: string;
            seq: number;
        }> {
        // [#28355] A refusal that carries no row of its own leaves its `denied` row here.
        return withRefusalAudit((entry) => host.recordMetadataAudit(entry), {
            operation: 'save', type: request.type, name: request.name, actor: request.actor,
            source: request.source ?? 'protocol.saveMetaItem',
        }, () => host.saveMetaItemUnaudited(request));
    }

    /** [#28355] The body of {@link saveMetaItem} before its refusal audit; that method's docblock is the contract. */
    static async saveMetaItemUnaudited(host: Pick<ProtocolHost, 'anonymousElevatedFlowRefusal' | 'applyRegistryWriteThrough' | 'assertLockAllowsWrite' | 'assertRuntimeAuthoringRules' | 'authoredLockFamily' | 'authoringChannel' | 'carryForwardRedactedCredentials' | 'classifyObjectContribution' | 'codeOnlyCreateError' | 'codeOnlyOverrideError' | 'credentialChannelFor' | 'declinesStoredRow' | 'defaultRecordPageSaveRefusal' | 'emitMetaItemPublished' | 'emitMetadataMutation' | 'engine' | 'ensureObjectStorage' | 'ensureOverlayIndex' | 'envWritableTypes' | 'externalBindingSaveRefusal' | 'flowCanonicalizeFallbackWarned' | 'flowSaveReplaysRetired' | 'foldObjectExtendersFromRegistry' | 'getMetaItems' | 'getOverlayRepo' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'isWritablePackage' | 'namedBaseOverlayWriteRefusal' | 'objectExtensionItemRefusal' | 'objectNamespaceObjectNameClash' | 'objectNamespacePrefixViolation' | 'objectRegistrationRefusal' | 'overlayPackageMismatchError' | 'overrideWriteVerdict' | 'packagelessAddress' | 'packagelessDraftAddress' | 'packagelessOverlayWriteRefusal' | 'permissionSetNameCollisionRefusal' | 'readItemActiveRows' | 'readMetaItem' | 'receiptVersion' | 'recordMetadataAudit' | 'refuseOrganizationScopedWrite' | 'refusePackagedBaseOverride' | 'refuseUngrammaticalMetaItemName' | 'refuseUnmintableMetaType' | 'registryAllowsOverlay' | 'resolveFlowCanonicalizer' | 'resolveSduiManifest' | 'restoreInjectedColumnEchoes' | 'restoreTranslatedObjectEchoes' | 'restoredCredentialPathsFor' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'runAuthoringGate' | 'runMutationProjector' | 'saveConflict' | 'saveWriteBinding' | 'seedExternalIdSaveRefusal' | 'summaryReadSaveRefusal' | 'shippedArtifactsOf' | 'storableViewFallbackWarned' | 'storedParentForToken' | 'stripServedObjectColumns' | 'tenantAuthoredWriteRefusal' | 'uninstalledNamedBaseRefusal' | 'unknownDatasourceSaveRefusal' | 'unknownGrantObjectSaveRefusal' | 'unknownPicklistBindingSaveRefusal' | 'viewContainerNameCollisionRefusal' | 'expandRuntimeViewContainer' | 'readFlattenedMetaItems' | 'readActiveOverlayRows' | 'storedOverlayEntries' | 'expandStoredViewContainers' | 'restoreArtifactRegistryView' | 'mutationProjectors' | 'facade' | 'overlayLockLayerAt' | 'findEnvironmentRows'>, request: SaveMetaItemRequest) {
        // [ADR-0168 D3.1] The Setup door's pass, read off the request as it
        // entered: later steps may copy the request.
        const visibilityPass = isObjectDefaultVisibilityWrite(request);
        // [ADR-0168 D3.3] …and the permission-set adjustment door's, the same way.
        const adjustmentPass = isPermissionSetAdjustmentWrite(request);
        // [ADR-0168 D3.2] …and the position adjustment door's, the same way.
        const positionAdjustmentPass = isPositionAdjustmentWrite(request);
        // [ADR-0131 D6] FIRST, before every other gate and every read: an
        // organization-scoped write is refused for every type, draft or
        // publish. See {@link organizationScopedWriteRefusal}.
        host.refuseOrganizationScopedWrite(
            `Metadata item '${request.type}/${request.name}'`, request,
        );
        // [commit fd6bdf89f] The ADR-0112 envelope this refusal always owed. Every OTHER
        // refusal in this method declares `code` AND `status`
        // (`NOT_OVERRIDABLE`/403, `NOT_CREATABLE`/403, `ITEM_LOCKED`/403,
        // `OBJECT_OVERLAY_PACKAGE_MISMATCH`/422, the org-scope and
        // destructive-change refusals, the parent-version conflict/409); this
        // one declared neither, and an undeclared throw is withheld by
        // {@link clientFacingFailureText} (a positive list keyed on 4xx
        // `status`) and rendered `500 INTERNAL_ERROR` by `handleRouteError` —
        // a SERVER FAULT for what is purely the caller's mistake, telling the
        // author less than the producer knew and inviting a pointless retry.
        //
        // MEASURED reachable from the wire — this is an AUTHORING refusal, not
        // a programming-error guard. `PUT /api/v1/meta/:type/:name` unwraps the
        // `{ item }` / `{ metadata }` envelope shapes before calling here, so
        // `{"item": null}` and `{"metadata": null}` arrive as `item: null` and
        // land exactly here (measured end to end against a live server: both
        // answered `500 INTERNAL_ERROR` before this change). ⚠️ A missing,
        // empty or literal-`null` BODY does NOT reach this guard: the route
        // folds it to `{}`, which is truthy, and the per-type Zod parse below
        // refuses it with `422 INVALID_METADATA` — so this guard's whole
        // reachable population is the explicitly-null envelope.
        //
        // `INVALID_REQUEST`/400 rather than the `INVALID_METADATA`/422 the
        // sibling refusals use, and NEITHER mints a code: both are already
        // registered to this package in the ADR-0112 ledger (D3). The 422
        // sites all describe a body that EXISTS and failed the per-type parse,
        // and every one carries structured `issues`; here there is no body to
        // validate and no issues to report, so a 422 would misdescribe the
        // failure and break that convention. The structural twin is
        // {@link rollbackMetaItem}'s own opening guard — same class, same
        // position, a malformed REQUEST ENVELOPE rather than an off-spec
        // document — which is `INVALID_REQUEST`/400.
        if (!request.item) {
            const err: any = new Error(
                `saveMetaItem requires an 'item' body for '${request.type}/${request.name}'. `
                + `Send the metadata document as the request body, or wrap it as {"item": {...}} / {"metadata": {...}}. `
                + `An explicitly null item is refused rather than persisted as an empty document.`,
            );
            err.code = 'INVALID_REQUEST';
            err.status = 400;
            throw err;
        }
        // [#24395] The authoring surface the draft save stamps on every key
        // path it changes: a value outside the closed set is refused here,
        // before any read or write, with the request-envelope refusal above —
        // never stamped as `api`, which would record a caller's mistake as
        // a fact about who wrote the draft. The HTTP doors never send
        // `copilot` or `mcp` (`metaSaveRequestOptions`); an in-process tool may.
        if (request.surface !== undefined && !MetadataAuthoringSurfaceSchema.safeParse(request.surface).success) {
            const err: any = new Error(
                `saveMetaItem 'surface' must be one of copilot, mcp, studio or api for '${request.type}/${request.name}'; `
                + `got ${JSON.stringify(request.surface)}. Omit it for a save that is none of the copilot, an MCP client or Studio (recorded as api).`,
            );
            err.code = 'INVALID_REQUEST';
            err.status = 400;
            throw err;
        }
        // [#27176] The OAuth client an `mcp` save names, stated only by the
        // MCP build door: refused beside any other surface (a client is the
        // MCP door's attribution, never a label another caller borrows) and
        // refused malformed, both before anything is read or written.
        if (request.client !== undefined
            && (request.surface !== 'mcp' || authoringClientOf(request.client) === undefined)) {
            const err: any = new Error(
                request.surface !== 'mcp'
                    ? `saveMetaItem 'client' is stated only with surface 'mcp' for '${request.type}/${request.name}'; `
                      + `got surface ${JSON.stringify(request.surface ?? null)}. Only the MCP build door names the OAuth client it verified.`
                    : `saveMetaItem 'client' must be { id, name? } with a non-empty id and, when present, a non-empty name `
                      + `for '${request.type}/${request.name}'.`,
            );
            err.code = 'INVALID_REQUEST';
            err.status = 400;
            throw err;
        }
        // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}.
        request = canonicalizeMetaRequestType(request);
        // [commit 311433f6b] The item-name grammar verdict — static, request-only, so it
        // runs before the store-backed type probe below. Closes the measured
        // slash bypass: a slash-bearing name used to skip the #8421 refusal
        // entirely. See {@link refuseUngrammaticalMetaItemName}.
        host.refuseUngrammaticalMetaItemName(request);
        // [#8421] …and the second verdict, on the door that MINTS. Kept here
        // rather than inside the fold above because it is not answerable from
        // the request alone — see {@link refuseUnmintableMetaType} for the
        // scoping, its exemption, and the measurements behind it.
        await host.refuseUnmintableMetaType(request);
        // An item defined by the files of a package has no stored row to bind a
        // save naming no package, so the files bind it, before any gate reads
        // the package the save goes into.
        if (request.packageId == null && request.source === undefined && request.writeFace !== 'package-duplicate') {
            const holder = packageFilesOfItem(host, { type: pluralToSingular(request.type), name: request.name }, null);
            if (holder) request = { ...request, packageId: holder.packageId };
        }
        // What the history row, the audit row and the watch event record as the
        // origin of this write. Defaults to this method — the ordinary Studio /
        // REST / SDK save. The only caller that overrides it is
        // {@link migrateStoredMetadata} (`'migrate-stored'`), so an operator
        // reading a diff can tell a canonicalization pass from an author's edit
        // (#4327). NOT request-derived: the REST layer builds this request field
        // by field and never forwards a client-supplied `source`, so provenance
        // stays something the server states, not something a caller claims.
        const writeSource = request.source ?? 'protocol.saveMetaItem';
        // Drop OUR OWN read decorations before anything reads the body (#4326).
        // The write path persists verbatim by design for every type but `view`
        // (ADR-0005 appendix (c), the "Addendum — 2026-05-16 (c)"), and a view
        // is gated on this same body before it is projected, so
        // the standard Studio round-trip — GET (decorated) → edit → PUT the whole
        // body — would otherwise bake a read-time verdict into the row, its
        // checksum, and every history diff. See {@link stripReadDecorations} for
        // why this is a silent strip and which underscore keys are NOT touched.
        // Placed first so the destructive-change diff, the schema gate, the
        // authoring gate and the persisted body all see the same document.
        request.item = stripReadDecorations(request.item);
        // [#16702] …and the three DERIVED protection keys, for the same reason
        // one beat later. `metadata-read-decorations.ts` deliberately does NOT
        // strip `_provenance` from a SERVED document (a served body must keep
        // its provenance on re-parse), so the very same round-trip echoed
        // `_packageId` / `_packageVersion` / `_provenance: 'package'` straight
        // back into the tenant's own row — and for every non-`object` type the
        // hydrated row's own bytes then decided it was a code artifact, closing
        // the tenant out of their own item with `NOT_OVERRIDABLE` forever. The
        // read side recomputes all three from the artifact on every read
        // ({@link mergeArtifactProtection}), so nothing is lost by not storing
        // them. See {@link DERIVED_PROVENANCE_KEYS} for why `_lock*` is NOT in
        // the set. Placed alongside the decoration strip so the
        // destructive-change diff, the schema gate, the authoring gate and the
        // persisted body all still see one document.
        //
        // [#20761, ADR-0126 §2] …except for a FLOW, which is asked the one
        // authoring rule FIRST, while the body still carries the stamps the
        // caller sent: a flow no managed package loaded, sent with stamps that
        // would classify it as code-shipped, is refused loudly rather than
        // stripped silently, and a flow the loader's set holds is a locked
        // base. [#20863] The base this save names rides along, because the
        // rule refuses one no installed package holds — a binding the
        // platform could never honour. A tenant row's own stamps echoed on a
        // round trip pass and are stripped below as for every type. Every
        // other type is untouched — {@link tenantAuthoredWriteRefusal}
        // answers `null` for it.
        //
        // Asked of AUTHORING writes only. The two server-stated rewrites of
        // rows this store already holds — {@link migrateStoredMetadata}
        // (`source: 'migrate-stored'`, the only caller that states a source)
        // and {@link duplicatePackage} (`writeFace: 'package-duplicate'`) —
        // are no caller's claim about anything: a row stored before the
        // #16702 strip may still carry stale stamps, and rewriting it keeps
        // the silent strip it always had rather than failing the rewrite.
        // [ADR-0146 D2, ruling A on #28390] The override write gate — on every
        // save, whatever its source, and ahead of the flow-only sealed check
        // below, so a declared or same-named item meets its own named
        // refusal rather than a regime sentence: only the base's paired
        // `<base>.custom` declares an override; a dependent's same-named item
        // is refused (rename, or for the pair declare-or-rename); `overrides`
        // on a dependent, on a package outside the closure or on a type with
        // no override channel is refused. An admitted declaration is the
        // pair's own row: the sealed refusal does not apply to it, and the
        // store is told a runtime-only write (both below).
        //
        // A refused DECLARATION throws here. An undeclared same name throws
        // just before the store is asked (below), after every refusal this
        // door already answered for that write, so no existing refusal's code
        // or status changes (a view container's name collision keeps its
        // 400, a lock its ITEM_LOCKED).
        //
        // [ADR-0146 D11] …and AHEAD of it, the package-less write onto a
        // packaged item, closed: an authoring save naming no package, of an
        // item a code package ships, on one of the five overlay types, whose
        // row `os migrate packageless-overlays` would move (#28576 ruling 2:
        // every row it leaves keeps this write), is refused naming the base's
        // paired `.custom` and the ceremony
        // ({@link packagelessOverlayWriteRefusal}). Ahead of the gate so the
        // writer reads that fix, not the gate's "a row bound to no package
        // carries `overrides`… rename" for the body Setup sends as it read
        // it. Every other type's packaged item is sealed further down
        // ({@link refusePackagedBaseOverride}). Registry reads first: the
        // close's one store read (the item's rows) happens only for a name
        // one read-only package ships with an ensurable pair, so #5706's lock
        // gate stays the first store reader of every other name. The
        // server-stated rewrites (`source` set, `package-duplicate`) name the
        // row they rewrite and are not asked.
        //
        // This retires the migration window's allowance (a package-less save
        // landing on a pair row the ceremony moved kept that row's
        // declaration): such a save is this refusal now.
        //
        // [#28905, ADR-0146 D1, D11] …and the save NAMING the read-only base
        // itself (`?package=<base>`, draft or active), of an item of one of the
        // five overlay types it ships: refused with the same fix, the pair
        // ({@link namedBaseOverlayWriteRefusal}; registry reads only). Before
        // it, such a save landed an undeclared row bound to the base, served
        // in place of the base's document and never seen by the ceremony.
        if (request.source === undefined && request.writeFace !== 'package-duplicate') {
            const closed = await host.packagelessOverlayWriteRefusal({
                type: request.type,
                name: request.name,
                packageId: request.packageId,
                state: request.mode === 'draft' ? 'draft' : 'active',
                item: request.item,
            }, 'save');
            if (closed) throw closed;
            const namedBase = host.namedBaseOverlayWriteRefusal({
                type: request.type,
                name: request.name,
                packageId: request.packageId,
                item: request.item,
            }, 'save');
            if (namedBase) throw namedBase;
        }
        const overrideVerdict = host.overrideWriteVerdict(request);
        if (overrideVerdict.verdict === 'refuse' && overrideVerdict.rule !== 'undeclared_same_name') {
            throw overrideWriteRefusalError(overrideVerdict);
        }
        const declaredOverride = overrideVerdict.verdict === 'admit';
        if (request.source === undefined && request.writeFace !== 'package-duplicate') {
            const authored = await host.tenantAuthoredWriteRefusal({
                type: request.type,
                name: request.name,
                item: request.item,
                ...(request.packageId ? { packageId: request.packageId } : {}),
            });
            if (authored) throw authored;
            // [#26708] …and the named-base rule for EVERY type, draft or
            // active: a base the save names must be an installed package. A
            // flow was asked it just above, at its own position; the second
            // ask answers the same. See {@link uninstalledNamedBaseRefusal}.
            const unbound = host.uninstalledNamedBaseRefusal(request);
            if (unbound) throw unbound;
            // [#40333, ADR-0146 D3 merge question 18] …and the type gate: the
            // organization customization package takes positions,
            // permission sets, views and object extensions only. Registry reads only, before any store
            // read. See {@link organizationCustomizationTypeRefusal}.
            const wrongType = organizationCustomizationTypeRefusal(host.engine, request, 'save');
            if (wrongType) throw wrongType;
        }
        request.item = stripDerivedProvenance(request.item);
        // [#6562] …and OUR OWN injected system columns, for the same reason and
        // at the same moment. `governServedItem` now serves the EFFECTIVE object
        // schema, so the very same Studio round-trip would otherwise persist
        // `created_at` / `owner_id` / `organization_id` / … into a body whose
        // author declared none of them — turning the platform's own columns into
        // a phantom customization in `sys_metadata`, in the checksum, in every
        // history diff, and in the layered read's `overlay` layer. Placed
        // alongside the decoration strip so the destructive-change diff, the
        // schema gate, the authoring gate and the persisted body all still see
        // one document. See {@link stripServedSystemColumns} for why this is a
        // separate strip from the decoration list and not another entry in it.
        //
        // [#29673] …and, one beat BEFORE that strip, the read's TRANSLATION
        // of an injected column taken back off: a label the `/meta` read served
        // in the caller's language through the built-in table is put back to
        // the platform's own text, so the column is the platform's definition
        // again and comes off with the rest. Pure — no read, so it runs before
        // the refusals. The author's own slots are compared with the stored
        // row later, beside the credential carry-forward that reads the same
        // row. See {@link restoreInjectedColumnEchoes}.
        request.item = host.restoreInjectedColumnEchoes(request);
        request.item = host.stripServedObjectColumns(request.type, request.item);
        // Per-item lifecycle (ADR-0005 §"Drafts"). Default is `'publish'`
        // (legacy semantics — save goes straight live) to keep callers
        // that predate the draft/publish split working. Studio's
        // designer surface opts into staged drafts by sending
        // `?mode=draft`; the `POST /publish` endpoint then promotes it.
        const mode: 'draft' | 'publish' = request.mode === 'draft' ? 'draft' : 'publish';

        // ADR-0005 (extended — two-tier model): project-kernel customization is
        // gated by per-item provenance, not just the type-level flag.
        //
        //  • Item exists as a packaged artifact → require `allowEnvironmentOverlay`
        //    (writing here would overlay code-shipped behaviour; gated for
        //    security on executable types like hook/trigger/validation).
        //  • Item does NOT exist as an artifact → require `allowRuntimeCreate`
        //    OR `allowEnvironmentOverlay`. This lets users author brand-new hooks /
        //    validations / triggers without unlocking the artifact-shadowing
        //    capability. Returns `not_creatable` (vs `not_overridable`) so
        //    the UI can present a tailored message.
        const overlayAllowed = host.isOverlayAllowed(request.type);
        const runtimeCreateAllowed = host.isRuntimeCreateAllowed(request.type);

        // #5086 — CODE-ONLY TYPES ARE REFUSED ON EVERY KERNEL, not only on
        // project-scoped ones. A type whose registry entry sets BOTH
        // `allowRuntimeCreate: false` AND `allowEnvironmentOverlay: false` declares
        // that it has **no runtime write channel at all** — today `job`
        // (#4509: `handler` resolves only through the compiled bundle's
        // function table, so a runtime-created job could never be scheduled)
        // and `agent` (ADR-0063 §2: platform-owned, per-org forks withdrawn).
        //
        // The rest of this block stays behind `environmentId !== undefined`
        // because ADR-0005 §"Whitelist enforcement" deliberately keeps the
        // *overlay* whitelist off single-kernel deployments ("keep their
        // existing behaviour"). That sentence predates `allowRuntimeCreate`
        // and speaks only of the overlay list — it never granted a topology
        // the right to author a type the registry declares code-only. And the
        // premise the carve-out rests on ("this kernel is the package
        // author's own bootstrap channel") is simply not true for the CLI's
        // lightweight assembler: a host config with instantiated plugins
        // (`isHostConfig` → `shouldBootWithLibrary === false`) boots
        // `new ObjectQLPlugin()` with NO environmentId, so the flagship
        // showcase — a self-hosted app server whose `PUT /api/v1/meta/*` is
        // an END-USER surface — ran with this entire gate disengaged. Keying
        // authorization off a row-scoping key is what made a type-level
        // declaration depend on deployment topology; the declaration decides
        // it here instead.
        //
        // [#22220] "The rest of this block" no longer stays behind it either:
        // the package door below now asks on every topology too — see its
        // call site for why that moves no acceptance set.
        //
        // `isOverlayAllowed` still consults `OS_METADATA_WRITABLE`, so the
        // documented operator escape hatch stays the ONE door: unlocking a
        // type there unlocks it here too — [ADR-0131 D6] for a NEW item only.
        // An item a managed package ships is sealed, so for it this refusal
        // reads the registry alone ({@link isSealedManagedItem}'s type half):
        // with the hatch open or shut it is refused here, by the same sentence,
        // instead of being carried past this gate to be refused by the package
        // door in another one. `deleteMetaItem` is deliberately NOT gated the
        // same way — removing a code-only row that predates this refusal is
        // repair, and must stay possible.
        //
        // [#6960] THAT CARVE-OUT NOW NAMES BOTH TIERS, because as written it
        // covered only the CODE-ONLY one (`allowRuntimeCreate: false` AND
        // `allowEnvironmentOverlay: false`, i.e. the `if` immediately below) while
        // the identical argument had grown a second population: an
        // ARTIFACT-BACKED item of a type that kept `allowRuntimeCreate: true`
        // and had its `allowEnvironmentOverlay` ROLLED BACK to `false` (commit
        // ee58392e1 — `permission` / `position` / `page` / `app` / `dataset` /
        // `book`). Its loader still merges the overlay at read time
        // (`supportsOverlay: true`, untouched by the rollback), so a row
        // authored before the rollback keeps shaping the effective body while
        // the ordinary "Reset to package default" answered 403 — repair
        // reachable only through the operator hatch. The maintainer ruled on
        // 2026-08-10 that the delete side moves for that tier too: the
        // removal restores the code-declared state, is strictly narrowing,
        // and cannot widen anything.
        //
        // ⛔ THE ASYMMETRY IS DELIBERATE AND DELETE-ONLY. This gate and the
        // artifact-backed refusal below it are UNCHANGED: create and update
        // on such an item stay refused exactly as today. Do not "restore
        // symmetry" in either direction — symmetrizing towards delete re-opens
        // the write door commit ee58392e1 closed, symmetrizing towards save re-traps the
        // repair. And the relaxation is keyed on `supportsOverlay`, not on
        // `allowEnvironmentOverlay`, so it stops at the tier boundary: `object`
        // (`supportsOverlay: false`, its overlay a contributor LAYER per
        // ADR-0029 D9) keeps refusing both verbs, which is D9.6's declared
        // cost and is pinned. See {@link deleteMetaItem}.
        //
        // [ADR-0150 D2, #34402] A package's own item of a name another
        // namespace's package ships overrides no shipped item
        // ({@link isOwnPackageItem}): it is a create, so it answers
        // exactly as a name no package ships does.
        if (!runtimeCreateAllowed) {
            const shipped = host.isArtifactBacked(request.type, request.name)
                && !isOwnPackageItem(host.engine, request.type, request.name, request.packageId);
            const channel = shipped
                ? host.registryAllowsOverlay(request.type)
                : overlayAllowed;
            if (!channel) {
                throw shipped
                    ? host.codeOnlyOverrideError(request.type, request.name)
                    : host.codeOnlyCreateError(request.type);
            }
        }

        // [#8184] THE PACKAGE DOOR — the refusal of a write onto an item a
        // code package ships, on a type with no per-org overlay channel.
        // The verdict and its full record live in
        // {@link refusePackagedBaseOverride}: [#20679] lifted out of this
        // method UNCHANGED, so a second write door onto the same artifact
        // asks this exact predicate and gets this exact emitter through
        // {@link packagedBaseRefusal}, rather than a copy that agrees with
        // this one only until either of them moves.
        //
        // [#22220] ON EVERY TOPOLOGY, and HERE: ahead of every check below
        // that judges the request's body or the store. It used to sit behind
        // `environmentId !== undefined`, on the ground that a host-config
        // kernel meets the same predicate one layer down, at the repository
        // write (`SysMetadataRepository.assertAllowed`, the first statement
        // of `repo.put`). It does, but `repo.put` is this method's LAST act,
        // so on that kernel every refusal in between answered first. Measured
        // on a host-config boot: a publish of a packaged `object` whose body
        // the runtime authoring gate refuses answered `422 INVALID_METADATA`
        // where an environment kernel answered `403 NOT_OVERRIDABLE` for the
        // same request, and a body the spec-conformance parse refuses did the
        // same in draft and publish mode. The author was told to repair
        // findings that no write through this door could ever land, and was
        // refused for the basic reason only after repairing them. The same
        // window held the ADR-0029 D9.9 package mismatch, the destructive
        // diff, the layered-envelope and save-name refusals, the flow
        // conversion conflict, the stored-hook body refusal and the domain
        // plugins' authoring gates; #21694 had taught the `_lock` gate below
        // to defer to this door by hand. Asked once, here, the door answers
        // before all of them — one request, one refusal, on both kernels —
        // and none of them has to learn to defer to it.
        //
        // ⛔ NO ACCEPTANCE SET MOVES. This predicate is the repository's
        // (the registry's `allowEnvironmentOverlay` — [ADR-0131 D6] never the
        // `OS_METADATA_WRITABLE` hatch for an item a managed package ships —
        // and a named read-only base through the one `isWritablePackage`),
        // and `repo.put` refuses every write it refuses, on every topology —
        // so a request refused here was refused before, and only which
        // refusal its author reads has changed: the same code and status on
        // both kernels, and this door's sentence on both. The repository's
        // check stays the store-level backstop for the doors that reach `put`
        // without passing here (draft promotion, restore, revert). Nor does
        // this retire a single-kernel carve-out: ADR-0005 §"Whitelist
        // enforcement" kept such deployments "any type writable", but the
        // repository has refused these writes on them all along; the door
        // only answers first.
        //
        // [#23577] Every write over a sealed name reads one sentence: the
        // first-write pin (`If-None-Match: *`) declares no create, so the door
        // advises neither a create nor an edit.
        // [ADR-0146 D2] An admitted declared override (see the gate above) is
        // the pair's own row: the sealed refusal judges the base's managed
        // item, so it does not apply to it.
        if (!declaredOverride) host.refusePackagedBaseOverride(request);

        // ADR-0010 L3 — per-item lock. Artifact `_lock` (or persisted
        // overlay `_lock`) blocks save independent of the L1 type-level
        // flag. Records the denial in `sys_metadata_audit` before
        // throwing so refused attempts are visible in compliance reports.
        //
        // [#21694] On EVERY topology — it used to sit inside the package
        // door's `environmentId` block, so a host-config kernel never asked
        // it (see {@link lockWriteRefusal}). Its rank is unchanged and is the
        // same on every kernel: BELOW the package door. #21694 kept that rank
        // on a host-config kernel by asking {@link packagedBaseRefusal} here,
        // because that kernel's door then answered only at the repository
        // write; [#22220] the door above now throws on every kernel whenever
        // it refuses, so that question always answered "no refusal" here and
        // is gone. One request, one refusal code, on both kernels — the
        // `_lock` gate never pre-empts `NOT_OVERRIDABLE` on either topology.
        //
        // [#44844] Before those rows are read, as a publish has it: the first
        // write of a process on a host that hydrates nothing fills the member
        // of bundled rows stored before that column existed. Held as they were
        // before the fill, such a row is not this save's parent, and the write,
        // which reads it filled, would refuse the save as a conflict with
        // itself. Once per process; a warm one asks the store nothing here.
        await host.ensureOverlayIndex();
        // [#44844] The item's stored rows are read here, once, and held for
        // this save: this gate, the lock family, the create-only check and the
        // parent below are picked from the one answer. The write judges a read
        // of its own, inside its transaction ({@link holdItemRows}).
        const held = holdItemRows(host, canonicalMetaType(request.type), request.name);
        {
            const lockErr = await held.host.assertLockAllowsWrite({
                type: request.type,
                name: request.name,
                // [#21761] The save's address carries its package, as the read's does.
                ...(request.packageId ? { packageId: request.packageId } : {}),
                operation: 'save',
                ...(request.actor ? { actor: request.actor } : {}),
                source: writeSource,
            });
            if (lockErr) throw lockErr;
        }

        // [#23165, ADR-0048] THE WRITE ADDRESS of a direct save that names no
        // package: the item's own package when its active rows are bound to
        // exactly one ({@link packagelessAddress}). It used to be the
        // package-unbound row, always, so a save of a package's item minted a
        // second row beside the package's and answered `200` while the item
        // read kept serving the package's row. The draft save already resolved
        // its address this way (#11087, `SysMetadataRepository.resolveWriteHead`).
        //
        // Resolved ONCE, here, and from here on the save IS a save naming that
        // package: every gate below that asks about the row this save writes
        // (the D9.9 object check, the stored lock family, the runtime
        // authoring gate, ADR-0070 D1's writable-base check, the lock parent,
        // the credential carry-forward, `repo.put`, the registry write-through
        // and the receipt) reads the same `packageId`, so no two of them can
        // judge different rows. A package that is read-only answers here what
        // `?package=` naming it answers.
        //
        // Below the authorization refusals on purpose: the code-only refusal,
        // the package door and the `_lock` gate judge the item, not its row,
        // and they answer before this store read, as #22220 ordered.
        //
        // Asked of a publish-mode AUTHORING save whose `packageId` is absent or
        // `null`, the two spellings of "no package" the request contract
        // states. Not asked of: a save that names a package (ADR-0048, its
        // address is its own); a draft save, whose binding the repository
        // resolves (#11087); the server-stated rewrites of a row this store
        // already holds (`source` set: the stored-metadata migration and the
        // stored flow-credential move, which pass `null` for the
        // package-unbound row they read and rewrite; `package-duplicate`,
        // which always names its target), the same two the authoring rules
        // above exempt.
        //
        // Several bindings is a name more than one package holds, and a save
        // naming none of them is refused, not guessed.
        // [#23514] Whether the CALLER named a package, read before the address
        // below may name one for it: the D9.9 refusal's prescription differs.
        const namedNoPackage = request.packageId == null;
        // [#43855] The refusal of a row or draft hidden in a disabled package's
        // customization pair: thrown below the override write gate, whose own
        // refusal of the pair's body comes first, as with the package enabled.
        let hiddenRefusal: Error | undefined;
        if (
            mode === 'publish'
            && request.packageId == null
            && request.source === undefined
            && request.writeFace !== 'package-duplicate'
        ) {
            const writeType = pluralToSingular(request.type);
            const address = await host.packagelessAddress(
                writeType, request.name, itemDiscriminator(writeType, request.item),
            );
            // [ADR-0150 D4, ruling 6902014292] An action is keyed
            // `(package, objectName, name)`: when every package that holds the
            // name binds it to an object other than the one this body binds,
            // no package holds this item, so the save writes the
            // environment's own row on this object and every package's item
            // stays where it is ({@link packagelessActionKeyedAddress}).
            const keyed = await packagelessActionKeyedAddress(
                host, writeType, request.name, request.item, address,
            );
            const environmentOwnAction = keyed === 'environment';
            // [#32605, epic ruling 6781691009] A name a disabled package also
            // holds is written where the read naming no package serves it
            // ({@link servedPackagelessSaveAddress}): never the disabled
            // package's row, never a new package-unbound row beside an
            // enabled holder, and a refusal names only the served holders.
            // [ADR-0150 D4] For an action some holder binds to another object,
            // judged over the holders at the body's object first. When no
            // holder there is disabled, that judgment declines, and the
            // name's own judgment answers as it does for every other save: a
            // disabled holder on another object is never a served holder, so
            // the one enabled holder on the body's object takes the write.
            const member = itemDiscriminator(writeType, request.item);
            // [#42324, #34402 ruling A 7666203447, ADR-0150 D3, #34348] FIRST,
            // the holders the read naming no package counts beside a
            // package's OWN stored item of a name another enabled package
            // ships ({@link ownItemHoldersRefusal}, the read's and the
            // delete's judgment): two holders, refused naming each, and
            // nothing written. The judgments below ask the registry, which
            // counts such a row only where it was laid before the shipper
            // registered, so the save took the row's package as its address
            // and rewrote that package's own item while the read refused it.
            // Beside the environment's own overlay too: the read refuses
            // there, so the save edits neither row.
            if (!environmentOwnAction) await refuseBesideOwnItemHolders(host, request.type, writeType, request.name, member);
            const served = environmentOwnAction
                ? undefined
                : (keyed !== undefined
                    ? await servedPackagelessSaveAddress(host, writeType, request.name, member, keyed, true)
                    : undefined)
                    ?? await servedPackagelessSaveAddress(host, writeType, request.name, member, address);
            if (environmentOwnAction) {
                // The package-unbound row: `packageId` stays empty.
            } else if (served !== undefined) {
                if (served.packageId !== null) request = { ...request, packageId: served.packageId };
                else {
                    // [ADR-0150 D3, the 2026-11-26 note] The package-unbound
                    // row beside a disabled package's row is the row the read
                    // serves only while an enabled package holds the name.
                    // With every holder disabled it is their customization,
                    // hidden with them, and the save is refused, never
                    // written unseen ({@link packagelessHolderRefusal}).
                    const customizationRefusal = packagelessHolderRefusal(
                        host, 'save', request.type, writeType, request.name, member, address,
                    );
                    if (customizationRefusal) throw customizationRefusal;
                }
            } else if (address.candidates.length > 1) {
                // [#34681] …where the read naming no package serves the
                // row-held base, the save writes the base's row
                // ({@link packagelessRowHeldBaseAddress}); otherwise refused
                // naming every package the rows are bound to.
                const base = await packagelessRowHeldBaseAddress(host, writeType, request.name, member);
                if (base === undefined) throw packagelessAddressAmbiguityRefusal('save', request.type, request.name, address.candidates);
                request = { ...request, packageId: base };
            } else {
                // [ADR-0150 D3/D5, red line 2, ruling A] …and the holders the
                // read naming no package counts ({@link packagelessHolderRefusal}):
                // two or more enabled holders are refused naming them, and a name
                // only disabled packages hold is refused naming none, never
                // written at one row's package or as a new package-unbound row,
                // nor over the package-unbound row stored for it (their
                // customization, hidden with them: the enable is the remedy).
                const holderRefusal = packagelessHolderRefusal(
                    host, 'save', request.type, writeType, request.name, itemDiscriminator(writeType, request.item), address,
                );
                if (holderRefusal) throw holderRefusal;
                // [#35524] …and a named non-canonical member only a dependent
                // holds, where the read naming no package takes the row-held
                // base's address: the base's row, as the save naming the base
                // writes it ({@link packagelessRowHeldBaseAddress}), never the
                // dependent's row the read does not serve there.
                const base = address.candidates.length === 1
                    ? await packagelessRowHeldBaseAddress(host, writeType, request.name, member)
                    : undefined;
                const resolved = base ?? address.packageId;
                if (resolved !== null) request = { ...request, packageId: resolved };
            }
            // [#42953, ADR-0150 D3] …and, of every type, never a row a disable
            // hides ({@link disabledRowAddressRefusal}).
            if (!environmentOwnAction) {
                const disabledRefusal = disabledRowAddressRefusal(
                    host, 'save', request.type, writeType, request.name, request.packageId ?? null, address,
                );
                if (disabledRefusal) throw disabledRefusal;
                // [#43855] …nor one hidden with its disabled holders, or a new
                // one no read would show ({@link hiddenWithDisabledHoldersRefusal}).
                hiddenRefusal = hiddenWithDisabledHoldersRefusal(host, 'save', request.type, writeType, request.name, {
                    target: request.packageId ?? null, candidates: address.candidates, unbound: address.unbound,
                });
                if (hiddenRefusal && request.packageId == null) throw hiddenRefusal;
            }
        }

        const singularType = pluralToSingular(request.type);

        // [#23712] The draft a draft save naming no package writes
        // ({@link packagelessDraftAddress}): the repository resolves its
        // binding (#11087), so `packageId` stays empty, but the address is
        // read here for the two gates below that judge the row it lands in.
        // Read once, for the same authoring saves the publish-mode address
        // above is resolved for.
        // [ADR-0150 D4] …asked of the body this save writes, so an action
        // draft the environment owns is judged as the package-unbound draft
        // the repository writes it as.
        // [#42324] …and the draft save naming no package asks the same
        // holders first: it wrote its draft at the row's package by the same
        // registration order, and publishing that draft rewrote the other
        // package's own item.
        if (
            mode === 'draft'
            && request.packageId == null
            && request.source === undefined
            && request.writeFace !== 'package-duplicate'
        ) {
            await refuseBesideOwnItemHolders(
                host, request.type, singularType, request.name, itemDiscriminator(singularType, request.item),
            );
        }
        let draftAddress = mode === 'draft'
            && request.packageId == null
            && request.source === undefined
            && request.writeFace !== 'package-duplicate'
            ? await host.packagelessDraftAddress(
                singularType, request.name, itemDiscriminator(singularType, request.item), request.item,
            )
            : undefined;
        // [#34681] An item whose active rows are bound to two or more packages
        // where the read naming no package serves the row-held base: the
        // draft save writes the base's draft, as the save naming that base
        // does ({@link packagelessRowHeldBaseAddress}). Otherwise the
        // ambiguous address is left to the repository's `409`, as before.
        // `followedBase` keeps the base for the two rules below that judge a
        // draft save's inherited package (the named-base rule and the late
        // override re-judgment): the base is judged exactly as the save
        // naming it is, an id no installed package has refused `422`.
        // [#35524] …and the same where the active rows at the member are bound
        // to the one dependent whose addition the read naming no package does
        // not serve (it takes the base's address there): the base's draft,
        // also over a stored package-unbound draft there (epic ruling
        // 6781691009, contract review S2 option (b)). The named base is passed
        // down, so the repository's orphan-draft adoption (a save naming no
        // package) does not run: the package-unbound draft stays untouched, as
        // the save naming the base leaves it, and the draft the next bare
        // draft read, publish and discard reach is the one written here.
        let followedBase: string | undefined;
        if (draftAddress !== undefined && (draftAddress.kind === 'ambiguous' || draftAddressFollowsRowHeldBase(draftAddress))) {
            const base = await packagelessRowHeldBaseAddress(
                host, singularType, request.name, itemDiscriminator(singularType, request.item),
            );
            if (base !== undefined) {
                request = { ...request, packageId: base };
                draftAddress = undefined;
                followedBase = base;
            }
        }
        // [#38753, ADR-0150 D3/D5, #32354] …or the one ENABLED holder the
        // read naming no package counts, where the ambiguous draft address's
        // rows are bound to a disabled package beside it
        // ({@link soleEnabledRowHolder}): the read serves that holder's item
        // and the bare publish save writes its row, so the draft save writes
        // its draft, as without the disabled package, and the disabled
        // package's rows stay where they are. Followed as the row-held base
        // above is, so the two rules below judge the package it inherits.
        // FROM (`main` 444dce61): refused `409` naming the disabled package
        // and the enabled one.
        if (draftAddress?.kind === 'ambiguous') {
            const sole = soleEnabledRowHolder(
                host, singularType, request.name, itemDiscriminator(singularType, request.item), draftAddress.candidates,
            );
            if (sole !== undefined) {
                request = { ...request, packageId: sole };
                draftAddress = undefined;
                followedBase = sole;
            }
        }
        // [#34346, ADR-0150 D3/D5] …and an ambiguous draft address whose
        // rows are bound to a disabled package too is refused naming the
        // holders the read naming no package counts, never the disabled one
        // ({@link disabledRowHoldersRefusal}); the repository's `409` named
        // the rows' bindings.
        if (draftAddress?.kind === 'ambiguous') {
            const besideDisabled = disabledRowHoldersRefusal(
                host, 'save', request.type, singularType, request.name, itemDiscriminator(singularType, request.item), draftAddress.candidates,
            );
            if (besideDisabled) throw besideDisabled;
        }
        // [ADR-0150 D4] The environment's own action draft is one slot per
        // name, and its per-item publish writes the one package-unbound row:
        // a holder's customization stored in either is refused, never moved
        // ({@link environmentActionDraftSlotRefusal}).
        if (draftAddress !== undefined && draftAddress.kind !== 'ambiguous' && draftAddress.key === null && draftAddress.into === null) {
            const slotRefusal = await environmentActionDraftSlotRefusal(
                host, singularType, request.name, itemDiscriminator(singularType, request.item), request.item,
            );
            if (slotRefusal) throw slotRefusal;
        }
        // [ADR-0150 D3/D5, red line 2, ruling A] The draft save naming no
        // package answers the holders as the publish-mode save above does
        // ({@link packagelessHolderRefusal}), judged over the item's active rows
        // and its drafts: the draft address alone took the one package with a
        // row, or a new package-unbound draft. An ambiguous draft address is
        // left to the repository's `409`, as before. A package-unbound row or
        // draft of a name only disabled packages hold is their customization:
        // the draft save is refused there too, with the enable as its remedy.
        if (draftAddress !== undefined && draftAddress.kind !== 'ambiguous') {
            const member = itemDiscriminator(singularType, request.item);
            const active = await host.packagelessAddress(singularType, request.name, member, 'active');
            const stored = {
                candidates: [...new Set([...active.candidates, ...draftAddress.drafts.candidates])],
                unbound: active.unbound || draftAddress.drafts.unbound,
            };
            const holderRefusal = packagelessHolderRefusal(host, 'save', request.type, singularType, request.name, member, stored);
            if (holderRefusal) throw holderRefusal;
            // [#42826] …and, of every type, a draft that would still land in
            // a disabled package ({@link disabledDraftAddressRefusal}).
            const disabledRefusal = disabledDraftAddressRefusal(host, 'save', request.type, request.name, draftAddress.into);
            if (disabledRefusal) throw disabledRefusal;
            // [#43855] …or be hidden with its disabled holders
            // ({@link hiddenWithDisabledHoldersRefusal}).
            hiddenRefusal = hiddenWithDisabledHoldersRefusal(host, 'save', request.type, singularType, request.name, {
                target: draftAddress.into, ...stored,
            });
            if (hiddenRefusal && draftAddress.into === null) throw hiddenRefusal;
        }

        // [#26921] THE NAMED-BASE RULE for the binding a save naming no
        // package INHERITS: the package its address gives (the resolved
        // `packageId` above for a publish-mode save; the draft address's
        // package for a draft save) must be installed too. Rows bound to an id
        // no installed package has were stored before the save door refused
        // naming one, and this save kept extending them. Refused, naming the
        // id and the way out, ⛔ never re-homed package-less in silence: that
        // would move the item without a word. Not asked of a save that names a
        // package (asked above as named) nor of the server-stated rewrites,
        // which resolve no address. An ambiguous draft address is left to the
        // repository's `409`, as before. See {@link uninstalledNamedBaseRefusal}.
        if (namedNoPackage && request.source === undefined && request.writeFace !== 'package-duplicate') {
            const inherited = mode === 'draft'
                ? followedBase ?? (draftAddress && draftAddress.kind !== 'ambiguous' ? draftAddress.into : null)
                : request.packageId ?? null;
            const unboundInherited = host.uninstalledNamedBaseRefusal(
                { type: singularType, name: request.name, packageId: inherited },
                { inherited: true },
            );
            if (unboundInherited) throw unboundInherited;
            // [#40333] …and the type gate on the inherited binding, so a save
            // naming no package cannot extend another type in the
            // organization customization package either.
            const wrongTypeInherited = organizationCustomizationTypeRefusal(
                host.engine, { type: singularType, name: request.name, packageId: inherited }, 'save',
            );
            if (wrongTypeInherited) throw wrongTypeInherited;
        }

        // [ADR-0029 D9.9 / #6995] The refusal that is about REPRESENTABILITY
        // rather than authorization: an `object` overlay bound to a package
        // that does not own the object. See
        // {@link overlayPackageMismatchError} for why one object name can
        // carry at most one overlay layer while `sys_metadata` can hold two
        // rows for it.
        //
        // AT THE PRODUCER, deliberately. Before D9 this row reached
        // `registerObject`, which threw `already owned by package "…"` into
        // `applyObjectRegistryMutation`'s best-effort `console.warn` — and
        // `saveMetaItem` still returned a SUCCESS RECEIPT for a write the
        // runtime had discarded (#6995, the silent write-side divergence).
        // The receipt and the registry now agree because the write never
        // happens: this precedes every `put`.
        //
        // [#23514] The same holds for an object its package-less definition
        // owns (the `'sys_metadata'` sentinel): a save naming a package beside
        // it is refused here, with the move-into-a-package prescription
        // ({@link unboundOwnerPackageRefusal}).
        //
        // [#23712] …asked of the package the write lands in. A draft save
        // naming no package keeps `packageId` empty (the repository resolves
        // its binding, #11087), but it writes the draft
        // {@link packagelessDraftAddress} names, which over a row bound to
        // `Q`, or a lone draft bound to `Q`, is `Q`'s: judged with the
        // request's empty package, the sentinel owner read `own` and the save
        // answered `200` for a draft no publish can serve. An ambiguous
        // address is left to the repository's `409`, as before. The address
        // is the one read above, before the named-base rule's inherited arm.
        // [#29673] The object layer the D9.9 block below classified, for the
        // registry's refusal asked after the spec gate.
        let objectRegistrationLayer: ReturnType<ObjectStackProtocolImplementation['classifyObjectContribution']> | undefined;
        if (singularType === 'object') {
            const writtenPackage = draftAddress && draftAddress.kind !== 'ambiguous'
                ? draftAddress.into
                : request.packageId;
            const layer = host.classifyObjectContribution(request.name, writtenPackage);
            if (layer.kind === 'mismatch') {
                // [#23514] For a sentinel owner the way out depends on the
                // state: the mode, whether the caller named a package, and
                // which packages' rows are already stored beside the
                // package-less one (any package, not only the one named).
                const storedPackages = layer.ownerPackageId === 'sys_metadata'
                    ? (await host.packagelessAddress(singularType, request.name)).candidates
                    : [];
                // [#23712] With no package-unbound draft stored, the address
                // is a package's draft once the rows are gone (`409` over
                // two), so each such draft is discarded by its package too.
                const strandedDrafts = draftAddress && draftAddress.kind !== 'ambiguous' && !draftAddress.drafts.unbound
                    ? draftAddress.drafts.candidates
                    : [];
                throw host.overlayPackageMismatchError(
                    request.name, layer.packageId, layer.ownerPackageId,
                    { mode, storedPackages, namedNoPackage, strandedDrafts },
                );
            }
            // [#29673] …and the layer the registry's own refusal of the BODY
            // is asked under, after the spec gate below.
            objectRegistrationLayer = layer;
        }

        // [#24547 · ADR-0129 D2] THE NAMESPACE-PREFIX RULE, on the door that
        // makes an object live directly. Every object a package defines MUST
        // be named `${namespace}_${shortName}`; the publish pre-flight
        // ({@link publishPackageDrafts}) refused an unprefixed object draft
        // with `NAMESPACE_PREFIX`, while this save stored the very same name
        // `active` under the very same package — an object live under a name
        // its own package's drafts could never publish again. The three doors
        // that make an object live under a package — this save, the publish
        // pre-flight and the per-item publish ({@link publishMetaItem}, asked
        // in {@link promoteDraftForPublish}) — ask one judge
        // ({@link objectNamespacePrefixViolation}) and answer its one authored
        // prescription.
        //
        // Judged against the package this save WRITES: the one it names, or
        // the one a package-less publish save resolved to above — the save IS
        // a save naming that package from there on. After the D9.9 refusal on
        // purpose: an object bound to a package that does not own it is told
        // which package does, before it is told how to rename it under the
        // wrong one. Before every gate that reads or reshapes the body, so a
        // refused name costs no parse and writes nothing.
        //
        // Asked of a publish-mode save only. A draft is not live: whichever
        // door promotes it judges it — the publish pre-flight batch-atomically
        // and in one report with every other violation, the per-item publish
        // before its promotion writes. Not asked of the
        // server-stated rewrites of a row this store already holds (`source`
        // set: the stored-metadata migration, the stored flow-credential move)
        // — they define no object, and refusing one would strand a repair of a
        // row stored before this door read the rule. The package copies write
        // new rows under their target and are asked like any author:
        // `package-duplicate` names every copied object in the target's
        // namespace by construction, and `package-unmanaged-import` keeps the
        // source's names under the source's namespace, which its plan states
        // as the condition this rule admits them on.
        //
        // `NAMESPACE_PREFIX` / 422: the code the publish pre-flight already
        // stamps for this exact violation, registered to this package in the
        // ADR-0112 ledger, at the status this method gives every other refusal
        // of a body that exists but may not be stored as authored
        // (`INVALID_METADATA`, `OBJECT_OVERLAY_PACKAGE_MISMATCH`).
        if (singularType === 'object' && mode === 'publish' && request.source === undefined) {
            const prefixViolation = host.objectNamespacePrefixViolation(request.name, request.packageId);
            if (prefixViolation) {
                const err: any = new Error(prefixViolation);
                err.code = 'NAMESPACE_PREFIX';
                err.status = 422;
                throw err;
            }
            // [ADR-0150 D6, child K] …and a namespace never equals an object
            // name: the object's name against every installed namespace and
            // its own package's `NS_custom` — the spec's predicate, the install
            // door's code (`NAMESPACE_CONFLICT` / 422).
            const nameClash = host.objectNamespaceObjectNameClash(request.name, request.packageId);
            if (nameClash) {
                const err: any = new Error(nameClash);
                err.code = 'NAMESPACE_CONFLICT';
                err.status = 422;
                throw err;
            }
        }

        // [ADR-0010 §3.5, Phase 4.3] A `protection` block is refused, on every
        // type that declares one: only a code package's loader translates it
        // into a lock, and this door writes environment-authored items, so it
        // was stored verbatim and served as a lock that bound nothing. Asked
        // after the authorization refusals above (a locked item still answers
        // `ITEM_LOCKED`, a sealed one `NOT_OVERRIDABLE`) and before every gate
        // that reads or reshapes the body, so the block is judged as authored
        // and a refused save costs no read. The server-stated rewrites — the
        // same two the flow authoring rule above exempts — strip it instead.
        // See {@link protectionBlockRefusal}.
        //
        // [#23119, ADR-0010 §3.5 and §4.1] …and the lock family, at the same
        // position: an author's write persists the family the row it writes
        // already stores. A body echoing a family a read of this item serves
        // is accepted and ignored; one that would set, change or remove the
        // lock is refused in the block's refusal family. The server-stated
        // rewrites keep the family their body carries, as before. See
        // {@link authoredLockFamily}.
        if (request.source === undefined && request.writeFace !== 'package-duplicate') {
            const protectionRefusal = protectionBlockRefusal(singularType, request.item, request.name);
            if (protectionRefusal) throw protectionRefusal;
            request.item = await held.host.authoredLockFamily({
                type: singularType,
                name: request.name,
                packageId: request.packageId,
                mode,
                item: request.item,
            });
        } else {
            request.item = withoutProtectionBlock(singularType, request.item);
        }

        // Phase 3a-destructive: for `object` writes, diff against the
        // current schema and 409 if the change would drop data — unless the
        // caller has acknowledged the risk with `force: true`. The admin UI
        // surfaces the structured `issues` payload in a confirmation dialog.
        //
        // An `object_extension` write is asked the same question about the
        // live fields it removes or retypes: a field added to an installed
        // app's object is stored there. See {@link objectExtensionLoss}.
        //
        // [commit 2d8b92ff1] ⛔ Not `field`. This condition used to read
        // `(singularType === 'object' || singularType === 'field')`, and the
        // `field` limb could not produce a finding — two independent reasons,
        // BOTH RE-MEASURED through the real `saveMetaItem` before the trim:
        //
        //  1. A `field` body has no `fields` map to diff.
        //     {@link detectDestructiveObjectChanges} reads `prev.fields` /
        //     `next.fields`; a `field` item's body IS one field definition
        //     (`FieldSchema` — a `strictObject` that declares no `fields`
        //     key), so both sides fold to `{}` and every loop in the detector
        //     iterates zero times. Measured: a `text` → `number` change on a
        //     stored `field` row — the exact edit that raises
        //     `field_type_change` INSIDE an object body — saved with no 409,
        //     while the same-shaped change on an `object` refused in the same
        //     harness.
        //  2. `field` is code-only (`allowRuntimeCreate: false` AND
        //     `allowEnvironmentOverlay: false` in the `packages/spec` kernel
        //     registry), so the #5086 refusal ABOVE this gate answers first —
        //     `NOT_CREATABLE` for a runtime-only parent, `NOT_OVERRIDABLE` for
        //     an artifact-backed one (#7743's `isNestedArtifactField` path) —
        //     before persistence and before this diff. Measured on both.
        //
        // ⚠️ Neither reason is absolute, and the trim is right BECAUSE of
        // where they stop, not in spite of it. Reason 2 stops at the
        // documented operator hatch: `OS_METADATA_WRITABLE=field` does carry a
        // `field` write past that refusal and into this gate — and reason 1
        // then holds it inert on its own. Reason 1 stops at SCHEMA-VALID
        // bodies: the detector is type-agnostic, so a stored `field` row
        // carrying a `fields` map did fire this gate. But such a body is one
        // `FieldSchema` rejects (`unrecognized_keys: ['fields']`) — corruption,
        // not authoring — and the finding it produced was a data-loss refusal
        // naming columns that DO NOT EXIST: a `field` write mints a standalone
        // `sys_metadata` row nothing composes into its parent object (#7893),
        // so no driver ever materialised those names. That double fault was
        // the limb's only reachable behaviour, and it was a false alarm.
        //
        // ⛔ Do not "restore" the limb as missing coverage — that reading is
        // precisely what this card was filed to prevent (commit 809e61221's face
        // inventory had to chase a `field` face population that does not
        // exist). Giving `field` a real destructive diff only becomes
        // meaningful if `field` ever becomes runtime-writable, and returns
        // then as a Feature with that change.
        // `protocol.destructive-gate-reachable-types.test.ts` pins the
        // reachable type set and carries the measurements above.
        if (!request.force && (singularType === 'object' || singularType === OBJECT_EXTENSION_TYPE)) {
            try {
                // The extension's row is addressed by the package this save
                // writes into; a save bound to none is refused below.
                const extensionPackage = singularType === OBJECT_EXTENSION_TYPE
                    ? await host.saveWriteBinding(singularType, request, mode)
                    : undefined;
                const extensionLoss = typeof extensionPackage === 'string' && extensionPackage !== ''
                    ? await objectExtensionLoss(host, { object: request.name, packageId: extensionPackage, item: request.item })
                    : undefined;
                // [#23291, ADR-0048] Judged against the row this save
                // overwrites: the read at the save's own address. A
                // package-less publish save has resolved `packageId` to the
                // item's one package above (#23165); a save naming a package
                // with no row of its own reads that package's address, the
                // package-unbound stand-in it overlays. Before, the read named
                // no package, so with a package-unbound row stored beside the
                // package's it judged a row no package-less save writes, and a
                // save naming a third package was judged against another
                // package's row.
                // [#24097] Read through {@link readMetaItem}, not the API face:
                // this check must still see an object of a disabled package.
                // The API face refuses one, and the `catch` below would read
                // that refusal as "skip the check", so a field drop would land
                // without its 409.
                const existing = singularType === 'object' ? await host.readMetaItem({
                    type: request.type,
                    name: request.name,
                    ...(request.packageId ? { packageId: request.packageId } : {}),
                } as any) : undefined;
                const prev = extensionLoss?.prev ?? (existing as any)?.item;
                if (prev) {
                    // [ADR-0029 D9.2] Both sides as the object is SERVED. The
                    // read above folds every enabled extension's `extend`
                    // contribution onto the owner's layer, and this body is
                    // that layer alone, so an extension's column read as one
                    // this save drops: an unchanged owner re-save was refused
                    // 409 while any extension added a stored column. The body
                    // is folded the same way before the diff, so the diff
                    // compares the object served before the save with the one
                    // served after it: a column an enabled extension still
                    // contributes keeps its data, and a column only the owner
                    // declared is still a drop. The fold judges nothing and
                    // is not persisted; the body this save writes is the
                    // owner's own.
                    const next = extensionLoss?.next ?? host.foldObjectExtendersFromRegistry(request.type, request.name, request.item);
                    // [#28665, ADR-0055 §1] The master of a `controlled_by_parent`
                    // detail made required: its finding names how many stored rows
                    // hold no master, since those stop serving everyone. One count
                    // per such finding, none on any other save; see the module.
                    const counted = extensionLoss?.findings ?? await withNullMasterRowCounts(
                        detectDestructiveObjectChanges(prev, next), next, request.name,
                        (field) => host.engine.count(request.name, { where: { [field]: { $null: true } }, context: { isSystem: true } }),
                    );
                    // A removed or retyped field names the items that still
                    // show it (`stillShownBy`), read from one served listing per
                    // type; it rides `issues`, which every door relays.
                    // Caught HERE: the enclosing `catch` reads any other throw as
                    // "skip the safety check", so a failure computing the names
                    // must leave them absent and the 409 standing.
                    let issues = counted;
                    try {
                        issues = await withStillShownBy(
                            request.name, prev, next, counted,
                            async (type) => (await host.getMetaItems({ type }))?.items ?? [],
                        );
                    } catch (error) {
                        console.warn(
                            `[Protocol] object '${request.name}': naming the items that still show a removed or `
                            + `retyped field failed (${(error as { message?: string } | null)?.message ?? String(error)}); `
                            + 'the refusal carries no `stillShownBy`.',
                        );
                    }
                    if (issues.length > 0) {
                        // [commit 809e61221] Deliberately NOT trimmed to a headline, and
                        // this is a MEASURED verdict rather than an oversight —
                        // the same one the sibling `INVALID_METADATA` message
                        // below carries, reached the same way (#10524's
                        // declare-then-trim order).
                        //
                        // The message restates what `err.issues` already
                        // carries, so a console rendering both channels shows
                        // every finding twice. The trim is nonetheless refused,
                        // because the face inventory says the message is a SOLE
                        // CARRIER on one of the faces that quote it:
                        // `duplicatePackage`'s `failed[].error`, which reports
                        // per-item failures as DATA on a **200** (`POST
                        // /packages/:id/duplicate`). No HTTP boundary is
                        // involved there, so `details.issues` never exists; the
                        // array is typed inline as `{ type, name, error }` with
                        // no `issues` slot; and unlike `publishPackageDrafts` —
                        // whose `failed[]` commit a79bd3561 could extend because it HAS a
                        // response schema — `duplicatePackage` has none in
                        // `packages/spec` at all. Declaring a channel there is a
                        // spec change, and until it lands a trim would delete
                        // the prescription from that wire.
                        //
                        // ⚠️ Reaching that face is not the obvious case: a
                        // duplicate re-namespaces objects, so the target name
                        // usually does not exist and this gate is skipped
                        // entirely. It fires on the duplicate-AGAIN workflow,
                        // where the target namespace already holds the renamed
                        // object. Measured, not argued —
                        // `protocol.destructive-409-face-inventory.test.ts`
                        // carries the whole inventory and pins this face.
                        //
                        // ⛔ Whatever else a future trim does, the remedy
                        // clause below must survive it: this is a
                        // risk-acknowledgement refusal, not a validation one,
                        // and no structured channel on any face carries the
                        // remedy.
                        //
                        // [commit 82cb6e849] Which remedy that IS depends on the face —
                        // `?force=true` names a query parameter only the
                        // single-segment REST `PUT` reads, and prescribing it
                        // to a caller who has no way to set it sends them in a
                        // circle. See {@link destructiveChangeRemedy}.
                        const summary = issues.slice(0, 3).map((i) => i.message).join('; ');
                        const err = new Error(
                            `${request.type}/${request.name} would drop or transform existing data: ${summary}`
                            + (issues.length > 3 ? ` (+${issues.length - 3} more)` : '')
                            + ` — ${destructiveChangeRemedy(request.writeFace, request.name)}`
                        );
                        (err as any).code = 'DESTRUCTIVE_CHANGE';
                        (err as any).status = 409;
                        (err as any).issues = issues;
                        throw err;
                    }
                }
            } catch (err: any) {
                if (err?.code === 'DESTRUCTIVE_CHANGE') throw err;
                // Other errors during the diff lookup are non-fatal —
                // they just skip the safety check.
            }
        }

        // Defense-in-depth: reject the layered *read* envelope as a write body.
        //
        // `getMetaItemLayered` returns a 3-state diagnostic shape
        // `{ type, name, code, overlay, overlayScope, effective, ... }` for the
        // Studio designer's `?layers=true` GET. That envelope is NOT a metadata
        // body — but a designer surface that lacks a dedicated editor for a
        // given type can accidentally PUT the envelope straight back, which (if
        // the per-type Zod schema below is unavailable — e.g. a type with no
        // registered schema, or a stale `@objectstack/spec` build that predates
        // the type being added to the registry) would persist an all-null stub
        // and surface as a metadata diagnostic error in the admin UI. The
        // simultaneous presence of `code`, `overlay`, `overlayScope`, and
        // `effective` is unique to the layered envelope and never appears in a
        // real metadata body, so we reject it here regardless of type/schema.
        {
            const it = request.item as Record<string, unknown>;
            const looksLikeLayeredEnvelope =
                it && typeof it === 'object' && !Array.isArray(it)
                && 'code' in it && 'overlay' in it && 'overlayScope' in it && 'effective' in it;
            if (looksLikeLayeredEnvelope) {
                const err = new Error(
                    `${request.type}/${request.name}: the request body is a layered read `
                    + `envelope ({ code, overlay, overlayScope, effective }), not a metadata body. `
                    + `Unwrap and send the effective/overlay document instead — the layered shape is read-only `
                    + `(GET ?layers=true) and must never be persisted.`
                );
                (err as any).code = 'INVALID_METADATA';
                (err as any).status = 422;
                throw err;
            }
        }

        // Normalize loose `view` bodies to the canonical record shape BEFORE
        // validation + persistence, so no producer (AI tools, hand-authoring,
        // Studio) can persist a view that validates but the console can't bind
        // or render (missing top-level name/object/viewKind). The registry
        // entry this overlay will shadow supplies the missing identity fields
        // (#2555 — a console personalization PUT sends only the raw config).
        // See {@link normalizeViewMetadata}.
        // [#32162] The package a `permission` save lands in, read below for
        // the name-collision refusal and again for the held-grants read of
        // {@link unknownGrantObjectSaveRefusal} (ADR-0150 D3: the set this
        // save edits is that package's, never another holder's of the name).
        let permissionLandsIn: string | null = null;
        {
            // [#21412, #21470] FIRST, before the stamp below can keep an
            // authored `name`: a body of ANY type whose own `name` disagrees
            // with the name this door files the row under is refused,
            // `VALIDATION_ERROR` / 400, through the one judge the source
            // registrars call. Accepted, it was stored under the row name and
            // registered under the body's (`hydrateOverlayIntoRegistry` keys by
            // `body.name`), so one row answered under a name nobody saved it
            // under and under none by its own. The key here is the save name,
            // not a view container's derived binding: this door keeps a
            // container saved under a name other than its object (#13407,
            // #21334), and the body it stamps for one must pass when sent back.
            // A body with no `name` passes; a view's is stamped below. What
            // counts as a set `name` per type is the judge's header.
            {
                const nameRefusal = savedItemNameRefusal(singularType, request.item, request.name, 'save');
                if (nameRefusal) throw nameRefusal;
            }
            // [ADR-0086 D3] …and a permission set whose body `packageId`
            // disagrees with the package the row is written into, with the
            // same envelope: the body against its address, the second half.
            // Judged against the binding this save RESOLVES, never the
            // request's spelling — see {@link saveWriteBinding}. Asked of every
            // writer, as the name judge is. See
            // {@link permissionSetOwnerBindingRefusal}.
            {
                const ownerRefusal = permissionSetOwnerBindingRefusal(
                    singularType, request.item, request.name,
                    await host.saveWriteBinding(singularType, request, mode),
                    'save',
                );
                if (ownerRefusal) throw ownerRefusal;
            }
            // [ADR-0146 D10, #28564] …and an object body's fields against the
            // `__c` reservation, on the same binding and with the same
            // envelope: `__c` only in a base's paired `.custom`. Asked of every
            // writer, as the owner judge is. See
            // {@link objectBodyExtensionFieldSuffixRefusal}.
            {
                const suffixRefusal = objectBodyExtensionFieldSuffixRefusal(
                    singularType, request.item, request.name,
                    await host.saveWriteBinding(singularType, request, mode),
                );
                if (suffixRefusal) throw suffixRefusal;
            }
            // [#28574, ADR-0146 D10] …and an `object_extension` body against
            // its address, on the same binding and with the same envelope: a
            // package's item, its row name its target, the target registered
            // and inside the package's closure, the registry's own `extend`
            // refusals and the `__c` reservation. Draft and publish alike. See
            // {@link objectExtensionItemRefusal}.
            {
                const extensionRefusal = host.objectExtensionItemRefusal(
                    singularType, request.item, request.name,
                    await host.saveWriteBinding(singularType, request, mode), request.requestObjectExtensions,
                );
                if (extensionRefusal) throw extensionRefusal;
                // [ADR-0168 D3.1] …and its default visibility against the published
                // row's: only the Setup door moves it. See {@link objectDefaultVisibilityDoorRefusal}.
                const visibilityRefusal = await objectDefaultVisibilityDoorRefusal(host, {
                    type: singularType, name: request.name, binding: await host.saveWriteBinding(singularType, request, mode),
                    next: request.item, door: mode === 'draft' ? 'draft' : 'save', pass: visibilityPass,
                });
                if (visibilityRefusal) throw visibilityRefusal;
                // [ADR-0144 D2 and D6, amended; #33593 ruling R1] …and, published
                // on a face that makes the one body live at once, the follow door
                // the same face asks of an `object` body: the extension judged as
                // its object will be served, with this body in its package's
                // slot. The registry answers no verdict for an object nothing
                // serves yet, and none before the cold boot sealed it.
                const registry = host.engine?.registry as { objectRegistrationRefusal?: (schema: unknown, packageId: string | undefined, ownership: string, options: { againstRegistry?: boolean }) => Error | null } | undefined;
                if (singularType === OBJECT_EXTENSION_TYPE
                    && saveRegistryQuestion({ mode, writeFace: request.writeFace }) === 'against-registry'
                    && typeof registry?.objectRegistrationRefusal === 'function') {
                    const binding = await host.saveWriteBinding(singularType, request, mode);
                    if (binding) {
                        const { extend, priority: _priority, ...contribution } = registrableObjectExtension(request.item);
                        const followRefusal = registry.objectRegistrationRefusal({ ...contribution, name: extend }, binding, 'extend', { againstRegistry: true });
                        if (followRefusal) throw followRefusal;
                    }
                }
            }
            // [#39536] …and a `picklist_extension` body against its address and
            // the list it extends, on the same binding and with the same
            // envelope: a package's item, its row name its target list, every
            // value it adds ending in `__c`, the list reachable from the package
            // and no value the list already carries. Draft and publish alike.
            // See {@link picklistExtensionItemRefusal}.
            if (singularType === PICKLIST_EXTENSION_TYPE) {
                const picklistRefusal = picklistExtensionItemRefusal(singularType, {
                    item: request.item,
                    name: request.name,
                    binding: await host.saveWriteBinding(singularType, request, mode),
                    registry: (host.engine as { registry?: PicklistExtensionRegistry } | undefined)?.registry,
                });
                if (picklistRefusal) throw picklistRefusal;
            }
            // [ADR-0168 D3.2] …and a `position_extension` body against its
            // address and the app's position: the pair writes it, its row name
            // is the position, the position is an app's (no built-in or
            // platform position), every added set resolves to exactly one set
            // the app does not declare, every removed set is one it declares,
            // and an empty body is a delete. Draft and publish alike. See
            // {@link positionExtensionItemRefusal}.
            if (singularType === POSITION_EXTENSION_TYPE) {
                // [ADR-0168 D3.2] FIRST, against the published row's, any change
                // at all: only the Setup door writes an app position's
                // adjustment, so a generic write hears that before any other
                // remedy (one of which, for an empty body, names a delete this
                // rule refuses). The Setup door's own write passes here and is
                // judged below. See {@link positionAdjustmentDoorRefusal}.
                const adjustmentRefusal = await positionAdjustmentDoorRefusal(host, {
                    type: singularType, name: request.name, binding: await host.saveWriteBinding(singularType, request, mode),
                    next: request.item, door: mode === 'draft' ? 'draft' : 'save', pass: positionAdjustmentPass,
                });
                if (adjustmentRefusal) throw adjustmentRefusal;
                const positionRefusal = positionExtensionItemRefusal(singularType, {
                    item: request.item,
                    name: request.name,
                    binding: await host.saveWriteBinding(singularType, request, mode),
                    registry: (host.engine as { registry?: PositionExtensionRegistry } | undefined)?.registry,
                });
                if (positionRefusal) throw positionRefusal;
            }
            // [ADR-0168 D3.3] …and a `permission_extension` body against its
            // address and the app's set: the pair writes it, its row name is
            // the set, `package` is the pair's base, the set is one the app
            // ships (no platform set), and an empty body is a delete. Draft and
            // publish alike. See {@link permissionExtensionItemRefusal}.
            if (singularType === PERMISSION_EXTENSION_TYPE) {
                // [ADR-0168 D3.3] FIRST, against the published row's, any change
                // at all: only the Setup door writes an app set's adjustment, so
                // a generic write hears that before any other remedy (one of
                // which, for an empty body, names a delete this rule refuses).
                // The Setup door's own write passes here and is judged below.
                // See {@link permissionSetAdjustmentDoorRefusal}.
                const adjustmentRefusal = await permissionSetAdjustmentDoorRefusal(host, {
                    type: singularType, name: request.name, binding: await host.saveWriteBinding(singularType, request, mode),
                    next: request.item, door: mode === 'draft' ? 'draft' : 'save', pass: adjustmentPass,
                });
                if (adjustmentRefusal) throw adjustmentRefusal;
                const permissionExtensionRefusal = permissionExtensionItemRefusal(singularType, {
                    item: request.item,
                    name: request.name,
                    binding: await host.saveWriteBinding(singularType, request, mode),
                    registry: (host.engine as { registry?: PermissionExtensionRegistry } | undefined)?.registry,
                });
                if (permissionExtensionRefusal) throw permissionExtensionRefusal;
            }
            // [harden] …and a permission set whose NAME another owner already
            // holds, with `NAMESPACE_CONFLICT` / 422: a set's name is its
            // identity across the deployment, and a grant resolves it by that
            // name alone. See {@link permissionSetNameCollisionRefusal}.
            //
            // Judged against the binding the write LANDS IN — ⛔ not
            // {@link saveWriteBinding}'s answer, which is the owner judge's: it
            // reads the store only when the body carries a `packageId`, so for a
            // body without one it named no package while the write went into
            // one. A save that names a package writes that package's row (for a
            // publish-mode save naming none, the package the #23165 address
            // above resolved, already on `request`); a publish-mode save that
            // names none and resolved none writes the package-unbound row. A
            // draft save that names none writes the draft
            // {@link packagelessDraftAddress} names — the address #23712 read
            // above, read here for the server-stated rewrites it is not read
            // for — whose `into` is the binding the repository stamps (#11087,
            // `SysMetadataRepository.resolveWriteHead`): over package `P`'s
            // active set it is `P`'s draft, the owning package's own edit
            // through the console's plain `?mode=draft` save. An ambiguous
            // address has no row to land in, and is refused with the refusal
            // the repository answers it with.
            // [#35157] …and a `capability` the same way: one name, one
            // holder, and never a platform capability's name — the same
            // predicate, judged against the same landing binding.
            // [ADR-0150 D7] …and a `position`: its name has one definition per
            // environment, whichever package or the environment holds it.
            // [cloud ADR-0118 D5] …and a `skill` the same landing binding is
            // judged against: a save that would put the app (package) it lands
            // in over the skill text cap is refused `422 INVALID_METADATA`,
            // naming the app's total and the cap. See
            // {@link packageSkillTextCapRefusal}.
            if (singularType === 'permission' || singularType === 'capability' || singularType === 'position' || singularType === 'skill') {
                let landsIn: string | null = null;
                if (typeof request.packageId === 'string' && request.packageId !== '') {
                    landsIn = request.packageId;
                } else if (mode === 'draft' && request.packageId == null) {
                    const address = draftAddress ?? await host.packagelessDraftAddress(
                        singularType, request.name, itemDiscriminator(singularType, request.item),
                    );
                    if (address.kind === 'ambiguous') {
                        throw packagelessAddressAmbiguityRefusal('save', request.type, request.name, address.candidates);
                    }
                    landsIn = address.into;
                }
                if (singularType === 'skill') {
                    const capRefusal = await packageSkillTextCapRefusal(host, request.item, request.name, landsIn, mode);
                    if (capRefusal) throw capRefusal;
                } else {
                    permissionLandsIn = landsIn;
                    const nameCollision = await host.permissionSetNameCollisionRefusal(
                        singularType, request.name, landsIn, 'save', request.item,
                    );
                    if (nameCollision) throw nameCollision;
                }
            }
            // …and a position or a permission set created under a name stored
            // assignments still carry (`RESOURCE_CONFLICT`, 409): a new
            // definition starts with no holders. A draft grants nothing, so it
            // is stored and its verdict says this (`draftPublishJudgement`).
            // `request.packageId` is the binding a publish-mode save lands in,
            // resolved above. See `protocol-held-name.ts`.
            if (mode === 'publish' && !isHeldNameExemptWrite(request)) {
                const heldName = await heldNameCreateRefusal(host, singularType, request.name, request.packageId, request.actor);
                if (heldName) throw heldName;
            }
            // [#21639] …and a view container whose save name, or any name its
            // expansion produces, is a name already served from elsewhere —
            // its own expansion, another stored container's expansion in the
            // caller's selection, or a view item a package ships — with the
            // same envelope. One predicate for the family, judged by the
            // readers' own row selection and expansion, and asked of the body
            // as authored, before the stamp below can take a registry entry's
            // `viewKind` onto it. See {@link viewContainerNameCollisionRefusal}.
            {
                const containerCollision = await host.viewContainerNameCollisionRefusal(
                    singularType, request.item, request.name, request.packageId,
                );
                if (containerCollision) throw containerCollision;
            }
            // [ADR-0159 D5, card ② item 5] …and a package-less `view` write
            // that would store a LIST at a name a read-only package authors
            // as a `form` item, with the same envelope. See
            // {@link packagelessListOverFormRefusal}.
            {
                const listOverForm = packagelessListOverFormRefusal(
                    host, singularType, request.item, request.name, request.packageId,
                );
                if (listOverForm) throw listOverForm;
            }
            // [ADR-0159 ruled question 3 = A] …and a `form` that would be left
            // open on a public address another form holds (the effective
            // `form` read, with the forms a stored old-shape row still holds
            // an address by), `409` `FORM_ADDRESS_TAKEN`. See
            // {@link formAddressClashRefusal}.
            {
                const clash = await formAddressClashRefusal(
                    host, singularType, request.item, request.name, request.packageId,
                );
                if (clash) throw clash;
            }
            let baseline: unknown;
            if (pluralToSingular(request.type) === 'view'
                && typeof host.engine.registry?.getItem === 'function') {
                const alt = otherCollectionSpelling(request.type);
                baseline = host.engine.registry.getItem(request.type, request.name)
                    ?? (alt ? host.engine.registry.getItem(alt, request.name) : undefined);
            }
            request.item = normalizeViewMetadata(request.type, request.item, request.name, baseline);
        }

        // Canonicalize `flow` bodies BEFORE the schema gate, so an author's
        // save heals a pre-protocol row the way it heals every other type
        // (#4542). The read path serves stored flows verbatim (a flow
        // canonicalizes at the engine — see {@link resolveFlowCanonicalizer}),
        // and `FlowNodeSchema.config` is an
        // open record, so without this pass the gate below accepts the legacy
        // dialect back and the row stays `pending` in `os migrate meta
        // --stored` forever. Persists `storable`, never the parsed shape —
        // schema defaults are deliberately excluded (ADR-0087). Copy-on-write:
        // an already-canonical body comes back reference-identical, so
        // `migrateStoredMetadata` and `duplicatePackage` re-entering here pay
        // nothing.
        //
        // [#21982] The two gates below — the schema gate and the runtime
        // authoring gate — JUDGE a flow in its canonical spelling on every path. When no canonicalizer resolved, or it threw,
        // `flowGateVerdictBody` is the raw body with the spec's ADR-0087 D2
        // conversions applied (`applyConversionsToFlow`) — for the VERDICT
        // only: what is stored stays the raw request body, exactly as before.
        // The flow parse judges an undeclared config key on the builtin node
        // types, so a D2 spelling the canonicalizer rewrites (`filters`,
        // script `functionName`, subflow `flow`, …) would otherwise be refused
        // here and accepted by `registerFlow`, which the canonicalizer is: a
        // verdict that depended on whether this host runs an automation
        // service. So the fallback replays the chain the canonicalizer replays
        // FOR THIS SAVE, minus the same default flip
        // ({@link FLOW_FALLBACK_VERDICT_NOT_REPLAYED}). This converted body is
        // never persisted. A key no conversion rewrites is judged exactly as
        // written.
        //
        // [#23775, ADR-0087 addendum 2026-07-31] Which chain that is, is the
        // ruling's predicate ({@link flowSaveReplaysRetired}). A re-save of a
        // stored row replays the FULL chain, retired entries included — the
        // row is data at rest, and a legacy row stays editable. A flow with no
        // stored row at the save's address is authored input: the
        // canonicalizer and this fallback both run WITHOUT the retired entries,
        // so a spelling retired from the authoring funnel (#23487, #23543) is
        // not lifted here either and meets the parse refusal below, with the
        // prescription `os validate` prints, on both hosts alike.
        //
        // [#23903, ruling B′] So does a re-save whose body NEWLY INTRODUCES a
        // retired spelling — a retired entry firing at a site where no stored
        // row carries it (a node added with an old spelling): authored input,
        // judged whole without the retired entries. A re-save whose retired
        // hits the stored row all carries keeps the full chain, as above.
        let flowGateVerdictBody: unknown;
        // [#4580, #23775] The fallback's warning, said once the gate below has
        // accepted the body it falls back to — never for a save it refuses.
        let flowCanonicalizeFallback: string | undefined;
        if (singularType === 'flow' && request.item) {
            const includeRetired = await host.flowSaveReplaysRetired(request, mode);
            // No automation service reachable (control-plane / metadata-only
            // host): the fallback below judges the body and it is saved as
            // written — a host must not start refusing flow writes it accepted
            // yesterday, save the retired spelling on a new flow (#23775) or one
            // a re-save newly introduces (#23903), which an engine host refuses
            // too.
            const canonicalizeFlow = host.resolveFlowCanonicalizer();
            let canonicalized = false;
            if (canonicalizeFlow) {
                let result: StoredFlowCanonicalization | undefined;
                try {
                    result = canonicalizeFlow(request.name, request.item, { includeRetired });
                } catch (e: any) {
                    // `canonicalizeStoredFlow` is STRICTER than the gate below
                    // (strict parse + cycle detection + control-flow region
                    // validation). A work-in-progress draft with a temporary
                    // cycle must stay saveable, so fall back to the raw body
                    // and let today's gate stay the arbiter — in draft AND
                    // publish mode; `registerFlow` refuses to arm a malformed
                    // flow either way.
                    //
                    // Say so (#4580). The fallback is correct but it is the one
                    // posture here with no signal of its own: a save that
                    // skipped canonicalization is otherwise indistinguishable
                    // from one that healed the row, and a body that is BOTH a
                    // legacy dialect and unparseable re-persists verbatim —
                    // the #4542 symptom, silently, against a boot warning that
                    // told the author re-saving would fix it. Every other link
                    // in the chain is loud (ADR-0087 D2): conversions emit
                    // notices, `convertStoredItem` warns on read,
                    // `migrateStoredMetadata` reports `failed`.
                    //
                    // Deduped per flow per process, like {@link
                    // storedConversionWarned} — Studio autosave writes the same
                    // draft repeatedly and this must not become a spam loop.
                    //
                    // [#23775] Said after the schema gate, not here: on a new
                    // flow the canonicalizer's own throw is often the retired
                    // spelling's refusal, which the gate then answers with a
                    // 422, and "was saved" would be false.
                    flowCanonicalizeFallback = e?.message ?? String(e);
                    result = undefined;
                }
                if (result) {
                    // Judged in the canonical spelling; stored so too, but for
                    // a setting its owner has not chosen yet.
                    flowGateVerdictBody = result.storable;
                    request.item = storableFlowBody(request.item, result.storable);
                    canonicalized = true;
                }
            }
            if (!canonicalized) {
                // [#29557] The seam both publish doors judge a stored draft through.
                flowGateVerdictBody = flowVerdictBody(request.item, { includeRetired });
            }
        }

        // Spec-conformance check: if a Zod schema is registered for this
        // overlay type (see OVERLAY_VALIDATION_SCHEMAS), validate the payload
        // before persisting. We surface invalid payloads as `422
        // invalid_metadata` with structured Zod issues so the Studio form can
        // highlight the offending field. What is then STORED depends on the
        // type (ADR-0005 appendix (c), "Addendum — 2026-05-16 (c): spec
        // validation on overlay save"): a `view` stores the parsed value of
        // every key its body carried and nothing else
        // ({@link projectStorableViewBody}, ADR-0087's `storable` rule); every
        // other type keeps its request body, with the grafts below.
        //
        // [#5364] "so the Studio form can highlight the offending field" was
        // the promise; a top-level `z.union` broke it. Mapping only the issues
        // zod raises at the TOP level sent `[{path: '', message: 'Invalid
        // input', code: 'invalid_union'}]` and nothing else — and since
        // `ViewMetadataSchema` IS a top-level union, that was every failed view
        // save. {@link zodIssuesToMetadataIssues} expands the branches that
        // explain the rejection, which is where the #4001 curated prose and the
        // real key names live.
        {
            const schema = resolveOverlaySchema(request.type, request.item);
            if (schema) {
                // [#21982] A flow on the canonicalizer's fallback is judged in
                // its D2-converted spelling (see `flowGateVerdictBody` above);
                // every other body is judged as stored.
                const parsed = schema.safeParse(flowGateVerdictBody ?? request.item);
                if (!parsed.success) {
                    // [#36594] The 422 alone carries each issue's registered
                    // refusal (`params.code` and its siblings); the read path
                    // and the seed refusal publish a closed entry shape.
                    const issues = zodIssuesToMetadataIssues(parsed.error.issues, { refusalParams: true });
                    // [#10524 → commit d806081dd] The findings clause is rendered PER
                    // FACE — see {@link specValidationFindings}. #10524's
                    // headline is applied on the faces that carry the same
                    // findings structurally beside the message (the `/meta`
                    // HTTP write doors, which declare `'meta-envelope'`), and
                    // the full prose is kept everywhere else, because on those
                    // faces this sentence is the SOLE carrier of the author's
                    // prescription — `duplicatePackage`'s `failed[].error`
                    // above all, whose three #8333 GUARD pins hold
                    // "Unrecognized key(s) …" and the `defineView(` spelling to
                    // it. A blanket trim here was tried during #10524 and
                    // reverted for exactly that reason; the face split is what
                    // lets the duplication go without the prescription going
                    // with it. `err.issues` below is unconditional — the split
                    // decides only what the SENTENCE repeats.
                    const err = new Error(
                        `${request.type}/${request.name} failed spec validation: `
                        + specValidationFindings(request.writeFace, issues)
                    );
                    (err as any).code = 'INVALID_METADATA';
                    (err as any).status = 422;
                    (err as any).issues = issues;
                    throw err;
                }
                // [#29673] The registry's own refusal of the BODY, at the
                // producer for the D9.9 refusal's reason: a body
                // `registerObject` refuses was stored, answered `200`, and
                // logged a `console.warn` at the write-through — and a draft of
                // it published as "published" and never reached the data plane.
                // Asked in both modes (#23712: a draft no publish can serve is a
                // refusal now, not later), and AFTER the spec gate, so a body
                // both refuse keeps the gate's structured `issues[]` (#5364).
                // The body is the one this save stores: the read's injected
                // columns already came off it above. See
                // {@link objectRegistrationRefusal}.
                //
                // [ADR-0144 D2 and D6, amended] A published save through the
                // `/meta` doors (`meta-envelope`, `meta-dispatch`) is one object
                // made live at once, so it also asks the doors that read the
                // registry's other objects (the record-currency roll-up and
                // follow doors), on a sealed registry: refused there, the row
                // was stored, answered `200` and left unregistered. A draft is
                // judged when it is published (the per-item publish asks the
                // same), and the batch faces (duplicate, imports, migration
                // passes) save in an order a later sibling can still complete,
                // so they keep the body-only question (#29673's reason). The
                // faces and producers are enumerated in `registry-question.ts`.
                if (objectRegistrationLayer) {
                    const registration = host.objectRegistrationRefusal(
                        request.item, objectRegistrationLayer,
                        { againstRegistry: saveRegistryQuestion({ mode, writeFace: request.writeFace }) === 'against-registry' },
                    );
                    if (registration) throw registration;
                }
                if (singularType === 'view') {
                    // [#20051] A saved view is the parsed body: the parsed
                    // value of every key the request carried, undeclared keys
                    // dropped, schema defaults left to the parse. The two
                    // grafts below are special cases of this projection, so a
                    // view does not run them. See {@link projectStorableViewBody}.
                    const storable = projectStorableViewBody(request.item, parsed.data, (body) => {
                        const again = schema.safeParse(body);
                        return again.success ? { ok: true, data: again.data } : { ok: false };
                    });
                    if (!storable.converged) {
                        // Functional, not durability: the fallback stores the
                        // whole parse output, so nothing the author wrote is
                        // lost; only this row's schema defaults are pinned.
                        const key = `${singularType}|${request.name}`;
                        if (!host.storableViewFallbackWarned.has(key)) {
                            host.storableViewFallbackWarned.add(key);
                            console.warn(
                                `[Protocol] view/${request.name}: the stored body is the whole parse output, schema `
                                + `defaults included, because no body of only the keys the request carried re-parses `
                                + `to the same view. Nothing the author wrote is lost; the defaults in this row no `
                                + `longer follow the schema's. Re-save the view after a platform upgrade to re-derive it.`,
                            );
                        }
                    }
                    request.item = storable.body;
                } else {
                    // Every other type keeps its body verbatim, but not its *legacy spellings*: the
                    // schema just folded them to canonical and the result would
                    // otherwise be discarded, so every save minted new alias rows.
                    // Two normalizations are grafted back, each by its own walk —
                    // filter `operator` values ({@link graftNormalizedOperators},
                    // objectui#2945) and the form `groups` → `sections` key move
                    // ({@link graftFoldedFormSections}, #7134). A key move is not
                    // expressible in the scalar walk, which is why there are two.
                    //
                    // The fold runs FIRST so the operator walk meets `sections`
                    // lined up with the parsed tree rather than a `groups` key the
                    // parsed side no longer has. Form sections carry no `operator`
                    // today (`visibleWhen` is a CEL string), so this ordering is
                    // structural hygiene rather than a measured fix — but it is the
                    // ordering that stays correct if one ever does.
                    request.item = graftNormalizedOperators(
                        graftFoldedFormSections(request.item, parsed.data),
                        parsed.data,
                    );
                    // [#26723] …and an action is stored as its parse, so its
                    // `requiresFeature` / `requiresMembershipReach` is lowered
                    // into `visible`. See {@link withParsedStoredActions}.
                    request.item = withParsedStoredActions(singularType, request.item, parsed.data);
                }
                // [#20101] …and a page's declared `type` default, the one
                // default that a reader of the served body selects on. It is
                // stored so that the served document and the stored row are
                // the same bytes, and a GET → PUT round-trip is a no-op. The
                // read seam fills the same default for rows stored before this
                // fix. See {@link withDeclaredPageTypeDefault}.
                request.item = withDeclaredPageTypeDefault(request.type, request.item);
            }
        }

        // [#4580, #23775] The flow canonicalizer's throw-fallback, said now that
        // the gate it fell back to has accepted the body (see the flow branch
        // above for why it is not said where the throw is caught).
        if (flowCanonicalizeFallback !== undefined) {
            const key = `${singularType}|${request.name}`;
            if (!host.flowCanonicalizeFallbackWarned.has(key)) {
                host.flowCanonicalizeFallbackWarned.add(key);
                console.warn(
                    `[Protocol] flow/${request.name} was saved WITHOUT canonicalization: `
                    + `${flowCanonicalizeFallback} The body was persisted as submitted, so a `
                    + `pre-protocol shape in it stays legacy on disk. Run `
                    + `"os migrate meta --stored" to see the row's status.`,
                );
            }
        }

        // [#21658, #21689] A hook that carries no `body` can never run once
        // stored here, whether its `handler` names a function or it has
        // neither field: a stored hook ships with no code package, so its
        // `body` is the only code it can run. Refused in draft and in publish
        // mode, after the schema (so `body` is absent or a declared body) and
        // before the authoring gate and every write. See
        // {@link runtimeHookWithoutBodyRefusal}.
        {
            const hookRefusal = runtimeHookWithoutBodyRefusal(singularType, request.item, request.name);
            if (hookRefusal) throw hookRefusal;
        }

        // [ADR-0153 D11, #32063] …and a job that runs code, or any job where no
        // bridge schedules a stored one. Same place, same reason: what is stored
        // here must be able to run. See {@link runtimeJobRefusal}.
        {
            const jobRefusal = runtimeJobRefusal(singularType, request.item, request.name, host.mutationProjectors.has('job'));
            if (jobRefusal) throw jobRefusal;
        }

        // One default record page per object per deployment (maintainer ruling
        // A on objectstack#23015): a page saved as the default record page of an
        // object another page already holds — a stored page, or a page a
        // package ships — is refused, naming both, in draft and in publish mode,
        // after the schema (the body is a page) and before the authoring gate
        // and every write. A save under the existing default's own name is an
        // overlay of that page, not a second default. See
        // {@link defaultRecordPageSaveRefusal}.
        {
            const defaultPageRefusal = await host.defaultRecordPageSaveRefusal(singularType, request.item, request.name);
            if (defaultPageRefusal) throw defaultPageRefusal;
        }

        // [ADR-0015 §4.2 · #25211] An `object` bound `external` to a datasource
        // this environment holds as managed, or a `datasource` saved as managed
        // while objects bind it with `external`, is refused, in draft and in
        // publish mode, after the schema (the body is the type it says, and the
        // parse has judged a binding on the primary datasource) and before the
        // authoring gate and every write. See {@link externalBindingSaveRefusal}.
        {
            const bindingRefusal = await host.externalBindingSaveRefusal(singularType, request.item, request.name, request.writeFace);
            if (bindingRefusal) throw bindingRefusal;
        }

        // [#26724] An `object` whose `datasource` names no datasource here is
        // refused, in draft and in publish mode, after the schema and before
        // the authoring gate and every write: stored, it never registers. A
        // draft may name a datasource that is itself still a draft. See
        // {@link unknownDatasourceSaveRefusal}.
        {
            const datasourceRefusal = await host.unknownDatasourceSaveRefusal(
                singularType, request.item, request.name, mode === 'draft' ? 'drafts' : undefined, request.writeFace,
            );
            if (datasourceRefusal) throw datasourceRefusal;
        }

        // [#28990] A `permission` set granting on an object that does not exist
        // here is refused, in draft and in publish mode, after the schema and
        // before the authoring gate and every write: stored, the grant applies
        // to nothing. A draft may grant on an object that is itself still a
        // draft. [#29279] A `migrate-stored` re-save rewrites a row the store
        // already holds and is not judged: a draft-only set has no active row
        // to hold its grants, so judging it refused the pass's own rewrite of
        // a draft whose object draft was gone; the draft is judged at its
        // publish. [#30255] Grants the item copies from a set that already
        // holds them (`inheritedGrantObjects`, the clone door's copy) are not
        // this save's either. See {@link unknownGrantObjectSaveRefusal}.
        if (writeSource !== 'migrate-stored') {
            const grantRefusal = await host.unknownGrantObjectSaveRefusal(
                singularType, request.item, request.name, mode === 'draft' ? 'drafts' : undefined, request.writeFace,
                undefined, request.inheritedGrantObjects, permissionLandsIn,
            );
            if (grantRefusal) throw grantRefusal;
        }

        // [#29898] An `object` (or an `object_extension`) whose field is bound
        // to a picklist no loaded package declares is refused, in draft and in
        // publish mode, after the schema and before the authoring gate and
        // every write: stored, the field is served with no options and every
        // write that sets it is refused. A `migrate-stored` re-save rewrites a
        // row the store already holds and is not judged; a draft-only row is
        // judged at its publish. See {@link unknownPicklistBindingSaveRefusal}.
        if (writeSource !== 'migrate-stored') {
            const picklistRefusal = await host.unknownPicklistBindingSaveRefusal(
                singularType, request.item, request.name, request.writeFace,
            );
            if (picklistRefusal) throw picklistRefusal;
        }

        // An `object` (or an `object_extension`) whose roll-up names a column
        // the platform never returns is refused, in draft and in publish mode:
        // stored, the engine does not compute it. A draft over an object that
        // is itself still a draft is judged at its publish, and an extension the
        // same request writes counts. A `migrate-stored` re-save rewrites a row
        // the store already holds and is not judged. See {@link summaryReadSaveRefusal}.
        if (writeSource !== 'migrate-stored') {
            const summaryRefusal = await host.summaryReadSaveRefusal(
                singularType, request.item, request.name, mode === 'draft' ? 'drafts' : request.requestObjectExtensions, request.writeFace,
            );
            if (summaryRefusal) throw summaryRefusal;
        }

        // [#28952] A keyed `seed` whose `externalId` names no field of its
        // object is refused, in draft and in publish mode, after the schema and
        // before the authoring gate and every write: every load of it would
        // insert each record again. A draft seed whose object is itself still a
        // draft is judged at its publish. A `migrate-stored` re-save rewrites an
        // existing row and is not judged. [#34864] This door alone (`'save'`)
        // also refuses a seed whose object nothing resolves: no draft (on a
        // draft save), no registered, stored or code-defined object. See
        // {@link seedExternalIdSaveRefusal}.
        if (writeSource !== 'migrate-stored') {
            const seedKeyRefusal = await host.seedExternalIdSaveRefusal(
                singularType, request.item, request.name, mode === 'draft' ? 'drafts' : undefined, request.writeFace,
                'save',
            );
            if (seedKeyRefusal) throw seedKeyRefusal;
        }

        // [#27762] A `datasource` body may name, in `external.credentialsRef`, only the reference its own stored row
        // holds: refused 400 before the authoring gate and every write. See {@link datasourceCredentialsRefSaveRefusal}.
        {
            const repo = host.getOverlayRepo();
            const credentialsRefRefusal = await datasourceCredentialsRefSaveRefusal({
                headAt: (...a) => repo.headAt(...a), type: singularType, name: request.name, item: request.item,
                mode, packageId: request.packageId, source: request.source, mintedCredentialsRef: request.mintedCredentialsRef, engine: host.engine,
            });
            if (credentialsRefRefusal) throw credentialsRefRefusal;
        }

        // [ADR-0138 D2b] A flow published with `runAs: 'system'` while an
        // anonymous endpoint of `type: 'flow'` names it is refused, in publish
        // mode only (a draft does not execute; its publish is judged at the
        // promotion), before the authoring gate and every write. A
        // `migrate-stored` re-save rewrites an existing row and is not judged.
        // See {@link anonymousElevatedFlowRefusal}.
        if (mode !== 'draft' && writeSource !== 'migrate-stored') {
            const elevatedRefusal = await host.anonymousElevatedFlowRefusal(singularType, request.item, request.name);
            if (elevatedRefusal) throw elevatedRefusal;
        }

        // The #4463 runtime authoring gate — the shared author-time rule
        // registry, on the write path. `active` saves only (D1): this is the
        // publish verb, and it is the same table `os build` gates on. Placed
        // immediately after the schema check because a rule reads a body the
        // schema already accepted — a Zod failure is the more basic verdict and
        // must be the one the author sees first.
        //
        // [#4717] The advisory half of D3 starts its journey here. `errors` is
        // thrown above as the 422; `advisories` never blocks anything, so it is
        // captured and rides the 2xx this write is about to earn. Held in a
        // local rather than on `this`: the gate is per-write and two concurrent
        // saves must not read each other's findings.
        const gatedItem: unknown = request.item;
        const runtimeAdvisories = await host.assertRuntimeAuthoringRules({
            type: request.type,
            name: request.name,
            state: mode === 'draft' ? 'draft' : 'active',
            // [#21982] The same verdict body as the schema gate above: a flow
            // on the canonicalizer's fallback is judged in its D2-converted
            // spelling (the lint's config judge refuses an undeclared key, so
            // the raw `filters` alias would be refused here and nowhere else).
            // Stored, and handed to the credential walk below, as written.
            body: flowGateVerdictBody ?? gatedItem,
            source: writeSource,
            // [#9612] Which package this write belongs to — the unit the gate
            // now judges it against. Same story as the line above: the request
            // has carried it all along, it just never reached the gate. Null
            // (a bare tenant overlay) narrows nothing.
            packageId: request.packageId ?? null,
            // [#32656] The locales the door stated for the findings' user
            // sentences (`advisories[].userMessage`, the 422's `issues[]`).
            ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
            // [#35143] A package copy's flows, stated by its door: a flow the
            // same copy loop writes later resolves as a `subflow` / `map`
            // target, as a batch's own flow drafts do. Names only, on a flow
            // write only, so no other rule reads them.
            ...(singularType === 'flow' && request.copyPlanFlowNames !== undefined && request.copyPlanFlowNames.length > 0
                ? { pending: { flows: request.copyPlanFlowNames.map((name) => ({ name })) } }
                : {}),
            // [#20611] The redaction context. The read path withholds a
            // credential from every served definition (a flow's start-node
            // `config.secret`), so a body saved back after a read arrives
            // without it, and the carry-forward below restores it only AFTER
            // every gate — on purpose, so no gate handles a restored credential.
            // The gate is handed WHERE it will be restored instead, computed
            // from the same stored body the carry-forward reads: a rule then
            // reads a withheld-and-stored credential as present, and one that
            // is absent and not stored as missing. The body judged is unchanged.
            restoredCredentialPaths: () => host.restoredCredentialPathsFor({
                type: singularType,
                name: request.name,
                packageId: request.packageId ?? null,
                item: gatedItem,
            }),
        });

        // [#20312] ADR-0080 §5: `requires` is derived from the source, not
        // authored. With the deployment's manifest in hand, an html page is
        // stored with the `requires` its compiled source yields — on a draft
        // too, because the stamp is a derivation, not a gate (a draft whose
        // source does not compile, or whose hand-written `requires` disagrees,
        // is left as written for its publish to refuse; see
        // `stampHtmlPageRequires`). A host with no manifest stores the body
        // exactly as before.
        request.item = stampHtmlPageRequires(singularType, request.item, host.resolveSduiManifest());

        // Pre-persistence authoring gate (#3050): a domain plugin may veto the
        // body before it persists (throws propagate to the caller with their
        // status/code). Runs for BOTH draft and publish-mode saves, so a later
        // publishMetaItem promotes an already-gated body.
        //
        // [#7674] Keyed on the DECLARED authoring channel, exactly as #6710
        // re-keyed `assertRuntimeAuthoringRules` a few hundred lines up. This
        // line used to read `if (this.environmentId !== undefined)`, and its
        // own comment reaffirmed the reasoning #6710 had already retired:
        // "control-plane bootstrap writes (environmentId undefined) are the
        // package author's own channel". They are not the only such writes.
        // The CLI's lightweight host-config assembler (`serve.ts`'s
        // `config.objects && !hasObjectQL` branch → `new ObjectQLPlugin()`
        // with no options) leaves `environmentId` undefined too, and it serves
        // an END-USER `PUT /api/v1/meta/*` — `isHostConfig` →
        // `shouldBootWithLibrary === false` is the flagship showcase's own boot
        // shape. So plugin-security's ADR-0090 D11 object posture gate — R1
        // `owd_widening_forbidden` and R2 `owd_external_wider` — ran on NO
        // self-hosted deployment at all, while `AUTHORING_RULES` deliberately
        // withheld its own `validateSecurityPosture` from the runtime surface
        // on the stated grounds that this gate already covered it
        // (`packages/lint/src/authoring-rules.ts`, `surfaceReason`). Declared,
        // not enforced, on both tables at once.
        //
        // The direction is #6710's and matters more than the mechanism: the
        // DEFAULT is the gated one, so an assembly variant nobody has thought
        // of yet gets more enforcement, never less. Only a caller that claims
        // to BE the package author is treated as one.
        if (host.authoringChannel !== 'package-author') {
            await host.runAuthoringGate({
                type: request.type,
                name: request.name,
                state: mode === 'draft' ? 'draft' : 'active',
                body: request.item,
                ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
                packageId: request.packageId,
            });
        }

        // 1. Update the in-memory registry (runtime cache) ONLY for the
        //    `object` type — schema definitions feed engine.syncSchema and
        //    must be reflected immediately for CRUD to work. For all other
        //    metadata types (view, dashboard, ...) we deliberately do NOT
        //    mutate the artifact-loaded registry — sys_metadata is the
        //    authoritative overlay store and `getMetaItem` consults it
        //    first (ADR-0005). Mutating the registry here would create a
        //    "stale overlay" hazard: `deleteMetaItem` cannot restore the
        //    original artifact value because it was overwritten in-place.
        // 1. (deferred) — Object-type runtime-registry mutation used to happen
        //    here unconditionally. Moved to AFTER successful persistence
        //    (PR-10d.3 rubber-duck #3): a failed put() — DB error, optimistic
        //    conflict, validation — must not leave a stale object schema in
        //    the in-memory registry. See `applyObjectRegistryMutation` below.

        // 2. Persist to sys_metadata as a customization overlay row.
        //    ADR-0005 (revised 2026-05): isolation key is `organization_id`
        //    (each env = its own DB, so environment_id is redundant). Org-scoped
        //    rows belong to the active organization in the request; env-wide
        //    overlays are written with organization_id = NULL. The table's
        //    indexes were made sure of before the item's rows were read, above.

        // ADR-0008 — persistence has exactly ONE route: the repository write
        // path. Every mutation appends to the change log and emits a watch
        // event with a monotonic `seq` (which Studio / browser clients consume
        // for HMR).
        //
        // #5264 — the second route is gone. A legacy raw-engine branch used to
        // sit after this block (`engine.insert`/`engine.update` straight into
        // `sys_metadata`: no history row, no watch event, no `seq`) and ran
        // whenever `isOverlayAllowed(type) || isRuntimeCreateAllowed(type)`
        // was false. #5086 (PR #5263) made that condition unreachable HERE:
        // the code-only refusal earlier in this method throws on exactly that
        // predicate, on EVERY kernel (`environmentId` no longer keys it), read
        // off the same canonical type key — `canonicalizeMetaRequestType` folds
        // plural→singular at the top, and both flag readers fold again
        // internally, so the two evaluations cannot disagree. A type that
        // reaches this line always has a repository write path.
        // `OS_METADATA_WRITABLE` is not a hole either: unlocking a type there
        // makes `isOverlayAllowed` true, which routes it right back here — one
        // door, not a bypass. The delete side's symmetric-looking branch is
        // NOT dead and was deliberately left alone; see {@link deleteMetaItem}.
        //
        // PR-10d.6 removed the `useRepositoryWritePath` flag. The repository
        // path is no longer opt-out-able for any type that gets this far.
        //
        // Callers that omit `parentVersion` get backward-compatible
        // "last-write-wins" semantics: we read the current row's checksum
        // and use it as the parent, so the conflict check tautologically
        // passes (best-effort — racy under concurrent writes; explicit
        // optimistic-lock is opt-in via `parentVersion`).
        // Callers that pass an explicit `parentVersion` (e.g. Studio after
        // reading an item) get true optimistic-lock conflict detection
        // surfaced as a 409.
        // [ADR-0146 D2] The override write gate's undeclared-same-name
        // refusal (see the gate above): the last refusal before the store.
        //
        // A save naming no package was judged above as package-less (`not
        // concerned` for an undeclared item), but its address may have given
        // it a package since: the row it lands in, as the package-less address
        // resolved it (publish) or the draft address names it (draft). Judged
        // again here for THAT package, so a package-less save cannot write a
        // dependent's undeclared same-named row the same save naming the
        // dependent is refused. A declaration never reaches this re-judgement:
        // a package-less declaration was refused above.
        let lateOverrideVerdict = overrideVerdict;
        if (
            namedNoPackage
            && overrideVerdict.verdict === 'not_concerned'
            && request.source === undefined
            && request.writeFace !== 'package-duplicate'
        ) {
            const inheritedPackage = mode === 'draft'
                ? followedBase ?? (draftAddress && draftAddress.kind !== 'ambiguous' ? draftAddress.into : null)
                : request.packageId ?? null;
            if (typeof inheritedPackage === 'string' && inheritedPackage.length > 0) {
                lateOverrideVerdict = host.overrideWriteVerdict({ ...request, packageId: inheritedPackage });
            }
        }
        if (lateOverrideVerdict.verdict === 'refuse') throw overrideWriteRefusalError(lateOverrideVerdict);
        if (hiddenRefusal) throw hiddenRefusal;
        const singularTypeForRepo = pluralToSingular(request.type);
        const artifactBacked = host.isArtifactBacked(singularTypeForRepo, request.name) && !isOwnPackageItem(host.engine, singularTypeForRepo, request.name, request.packageId);
        // [ADR-0146 D2] An admitted declared override writes the pair's own
        // row; it edits no managed item, so the store judges a runtime write.
        const intent: 'override-artifact' | 'runtime-only' = artifactBacked && !declaredOverride
            ? 'override-artifact'
            : 'runtime-only';
        // [#38174, ADR-0070 D1, ruling 7184753035] A package-less CREATE is
        // refused before anything is written: a save that still names no
        // package after its address resolved, of an item no package holds
        // (an action keyed at the body's object, ADR-0150 D4), that no loose
        // row (active or draft) carries and, in draft mode, that no package's
        // draft binds. In-place saves of an existing
        // loose row, a holder's customization (ADR-0150 D4), the kernel-item
        // overlay (W3), the external import (W4), the binding-preserving
        // migrations (W12) and the organization-ownership ceremony's
        // conversions (W5, ruling 7380917604) keep their answers. See
        // {@link packagelessCreateRefusal}.
        const createRefusal = await packagelessCreateRefusal(
            host, request, singularTypeForRepo, itemDiscriminator(singularTypeForRepo, request.item), intent, mode,
        );
        if (createRefusal) throw createRefusal;
        // D1 (ADR-0070) — a brand-new, DB-only ("runtime-only") metadata
        // item MUST resolve to a WRITABLE base. Binding it to a read-only
        // code/installed package makes it read back as "code-provided" and
        // lock read-only after publish (the #2252 bug). We used to silently
        // coerce such a binding to `null`, but that scattered orphans into a
        // package-less bucket with no container to delete; ADR-0070 replaces
        // the coercion with an actionable rejection so the authoring surface
        // (Studio / AI) redirects the user to pick or create a base first.
        //
        // Left untouched (the binding survives):
        //   • `override-artifact` writes — an org overlay OF a packaged item
        //     must keep pointing at the package it customizes (ADR-0005).
        //     [#28905, ADR-0146 D1] Of the five overlay types, an authoring
        //     write naming the READ-ONLY base that ships the item no longer
        //     reaches here: {@link namedBaseOverlayWriteRefusal} refused it
        //     above, naming the pair. What still arrives is a writable
        //     package's overlay, a server-stated rewrite, a body carrying
        //     `overrides` (the D2 gate's) and a close whose fix could not be
        //     taken.
        //   • a project-scoped base, or a bare ADR-0048 authoring-workspace
        //     id — both are writable; `isWritablePackage` returns true.
        // A `null` packageId never reaches here for a create: the
        // package-less create was refused just above (#38174). What still
        // arrives with none is an in-place save of a loose row, a holder's
        // customization, or one of the named exemptions.
        //
        // [#8361] THE SENTENCE IS THE REPOSITORY'S, the predicate is still
        // D1's. `SysMetadataRepository.readOnlyBaseCreateError` is CALLED, not
        // copied — the create-side mirror of what #8184 did four hundred lines
        // above on the override side.
        //
        // ⛔ NOTHING ABOUT THE ACCEPTANCE SET MOVES. The `if` is byte-for-byte
        // the predicate D1 has always used; only the error object it throws
        // changes. Every create D1 refused it still refuses, every create it
        // admitted it still admits — this card is about what the operator is
        // TOLD, not about what is refused.
        //
        // WHY DELEGATE RATHER THAN TEACH D1 ITS OWN `hatchOpen` CLAUSE — the
        // fork #8361 was filed on, and both of the reasons the one-emitter
        // default might NOT have applied were measured here and did not hold:
        //   • "D1 fires before the repository exists in the call." True of the
        //     INSTANCE (`getOverlayRepo` is below), irrelevant to the emitter:
        //     it is `static`, the class is imported at the top of this file,
        //     and the override-side call at the top of this same method has
        //     been calling a static sibling since #8184.
        //   • "D1 carries its own `docs` pointer." Measured identical — both
        //     sites set `docs/adr/0070-package-first-authoring.md`, because D1
        //     and this emitter implement the SAME decision. (That is what
        //     separates the create side from the override side, where the
        //     repository points at ADR-0010 and the fork was real.)
        // The one true difference was that D1's sentence names the ITEM and
        // the emitter's named only the type; the emitter took an optional
        // `name` rather than the sentence being forked.
        //
        // `hatchOpen` is COMPUTED here, and must be — unlike the override site,
        // which passes a literal `false` because reaching it proves the hatch
        // is shut. Both directions are live at D1: a type with
        // `allowRuntimeCreate` (e.g. `permission`) arrives with the hatch shut,
        // and a type with neither channel (e.g. `job`) arrives ONLY because
        // `OS_METADATA_WRITABLE` opened it — `isOverlayAllowed` folds the hatch
        // in, so an open hatch carries the write past the code-only refusal
        // straight to this gate. Read through this class's OWN memoised reader,
        // the one that admission decision used, so `hatchOpen` cannot disagree
        // with the limb that let the write through.
        if (
            intent === 'runtime-only' &&
            request.packageId != null &&
            !host.isWritablePackage(request.packageId)
        ) {
            const envWritable = host.envWritableTypes();
            const hatchOpen = envWritable.has(singularTypeForRepo) || envWritable.has(request.type);
            throw SysMetadataRepository.readOnlyBaseCreateError(
                singularTypeForRepo, request.packageId, hatchOpen, request.name,
            );
        }
        // [ADR-0131 D6] Environment-wide, always: an organization-scoped
        // request was refused at the top of this method.
        const repo = host.getOverlayRepo();
        const ref = {
            type: singularTypeForRepo,
            name: request.name,
            org: 'env',
        } as Parameters<typeof repo.put>[0];
        // [#42392] An author's save over a stored object row that still carries
        // keys only the stored pass can place is refused until the pass has run
        // ({@link storedKeysAwaitingBatchPass}): the save was built from a read
        // of the row alone, which deletes them. A draft is judged with the
        // active row it replaces on publish. The pass's own save is exempt.
        if (singularTypeForRepo === 'object' && request.source === undefined) {
            const pendingMember = itemDiscriminator(singularTypeForRepo, request.item);
            const draftHead = mode === 'draft'
                ? await held.repo.headAt(ref, { state: 'draft', packageId: request.packageId ?? null, member: pendingMember, body: request.item })
                : undefined;
            const heads = [
                ...(draftHead ? [{ state: 'draft' as const, head: draftHead.head }] : []),
                {
                    state: 'active' as const,
                    head: (await held.repo.headAt(ref, {
                        state: 'active',
                        packageId: draftHead ? draftHead.packageId : request.packageId ?? null,
                        member: pendingMember,
                        body: request.item,
                    })).head,
                },
            ];
            for (const { state, head } of heads) {
                const pending = storedKeysAwaitingBatchPass(head?.body);
                if (pending.length > 0) throw storedBatchPassPendingRefusal(request.name, state, pending);
            }
        }
        // [#39998, seat ruling D] A create (`createOnly: true`) is refused when
        // the name already has a row in the target package, published or
        // draft, before anything is written. Absent, nothing here runs and the
        // first-write pin keeps its "no row of this lifecycle" meaning.
        const createOnly = request.createOnly === true;
        const createOnlyCheck = (heads: CreateOnlyHeadReader) => createOnlyTaken(
            heads, ref, request,
            { mode: mode === 'draft' ? 'draft' : 'publish', member: itemDiscriminator(singularTypeForRepo, request.item) },
        );
        // A package kept as project files: a published item is a file there,
        // so the name is taken by it too, and a save made live is written to it.
        const packageFiles = packageSourceFilesOf(host.engine, request.packageId);
        const fileItem = { type: singularTypeForRepo, name: request.name };
        if (createOnly) {
            const taken = await createOnlyCheck(held.repo);
            if (taken) throw await createOnlyConflict(host, taken.conflict, request, taken.holder, writeSource);
            if (packageFiles?.hasItem(request.packageId!, fileItem)) {
                throw await createOnlyConflict(host, new ConflictError(ref, null, null), request, { lifecycle: 'active', packageId: request.packageId! }, writeSource);
            }
        }
        let parentVersion: string | null;
        // [#23495] The package a draft save naming no package writes into, as
        // the repository resolves it (#11087: the package of the item's active
        // rows), read off the same head read the parent comes from; the
        // receipt names it, as the direct save's names its package (#23165).
        let inheritedDraftPackageId: string | null = null;
        if (request.storedParentVersion !== undefined) {
            // [#21207] An in-process caller that read the stored hash itself.
            parentVersion = request.storedParentVersion;
        } else {
            // Parent is scoped to the lifecycle we're about to write:
            // a draft's parent is the current draft hash (or null
            // for the first draft); a publish's parent is the
            // current published hash. ADR-0048 — scope to the same
            // package the upsert targets so a collision's other-package
            // row is never read as this item's parent.
            // [#44844] Picked from the held rows: a row that moved since is
            // refused by the put's own lock, which judges what it reads inside
            // its transaction.
            // [#22114] The head the item read's `version` is the keyed form of
            // — one read for both halves (`repo.headAt`, the read
            // {@link storedHeadAt} makes for the item read). [#22128] The
            // row the repository's `put` resolves for this address and locks
            // against, the inherited draft binding included. [#23495] Read
            // whole here, since its `packageId` is the receipt's too.
            const writeHead = await held.repo.headAt(ref, {
                state: mode === 'draft' ? 'draft' : 'active',
                packageId: request.packageId ?? null,
                // [#22877] The write's bundle member, from the body it writes —
                // the member the repository's `put` keys this save by.
                member: itemDiscriminator(singularTypeForRepo, request.item),
                // [ADR-0150 D4] …and its body, so an action draft's head is
                // keyed by its object, as the put's is.
                body: request.item,
            });
            const currentStored = writeHead.head?.hash ?? null;
            if (mode === 'draft' && request.packageId == null) inheritedDraftPackageId = writeHead.packageId;
            if (request.parentVersion === undefined) {
                parentVersion = currentStored;
            } else {
                // [#21207] A caller's version token names the stored head only
                // in keyed form; the repository's own lock then runs on the
                // stored value. A token naming no current head — the raw
                // stored hash included — is answered here, in this door's own
                // conflict envelope and with its own audit row.
                //
                // [#37628] A FIRST draft — no draft row at this address yet — is
                // a pending change over the published row, and the `version` a
                // read of that row served is the token its caller holds. So the
                // token is compared with the published head the draft will
                // replace on publish (the active row at the package the draft is
                // written into), and on a match the draft is written as a first
                // draft (`null` parent, which the repository's lock still judges:
                // a draft another caller wrote in between is refused there). A
                // published row that moved since the read is refused here,
                // naming its current version; with no published row either, the
                // head stays `null`, as before.
                const firstDraft = mode === 'draft' && currentStored === null && typeof request.parentVersion === 'string';
                const comparedStored = firstDraft
                    ? (await held.repo.headAt(ref, {
                        state: 'active',
                        packageId: writeHead.packageId,
                        member: itemDiscriminator(singularTypeForRepo, request.item),
                        body: request.item,
                    })).head?.hash ?? null
                    : currentStored;
                try {
                    const matched = await host.storedParentForToken(ref, request.parentVersion, comparedStored);
                    parentVersion = firstDraft ? null : matched;
                } catch (err: unknown) {
                    if (err instanceof ConflictError) throw await host.saveConflict(err, request, writeSource);
                    throw err;
                }
            }
        }
        // [#39998] The check above found no row, so the write is pinned as a
        // first write: a row stored at this address since is refused by the
        // repository's own lock, inside the put's transaction.
        if (createOnly) parentVersion = null;
        // [#8154] THE WRITE-PATH INVERSE of the read exits' credential
        // redaction — the half without which this card's fix is a DATA-LOSS
        // bug rather than a security fix.
        //
        // Measured on `origin/main` before this change: `saveMetaItem` ACCEPTS
        // a redacted datasource body and persists the credential away. So the
        // read scrub alone converts today's loud `422` (the stored cleartext
        // `config.password` is refused by #8078's write gate) into SILENT
        // credential DELETION on the ordinary `/meta` GET → edit → PUT round
        // trip. `config.url` is what makes this unavoidable rather than a
        // masking choice: a URL-embedded password is schema-ACCEPTED, so
        // dropping it round-trips to deletion and masking it round-trips to
        // storing the mask as the literal password.
        //
        // The generic form of the carry-forward PR #8126 added to
        // `DatasourceAdminService.updateDatasource`, and placed for the same
        // reason that one is: AFTER every gate, immediately before the put.
        // The gates judge what the AUTHOR wrote, and #8078's refusal of an
        // inline credential is aimed at exactly that; this restores material
        // the author never saw, was never offered the chance to write, and is
        // not asking to change. Running the schema gate over it would refuse a
        // legacy row for the contents of its own stored config — i.e. keep
        // today's 422 — and make an ordinary label edit unreachable on exactly
        // the rows that need one.
        //
        // It also RESTORES the #4326 byte-identical round-trip invariant that
        // read-redaction alone would have broken: an untouched GET → PUT of a
        // legacy datasource now persists a body identical to the one at rest.
        //
        // ⛔ Preserves cleartext already at rest; creates none. Getting stored
        // cleartext OUT of the store is #8081 item 3's migration, deliberately
        // not attempted on a write door the author drove.
        //
        // [#20611] The runtime authoring gate above was told WHERE this graft
        // lands (`restoredCredentialPathsFor`, the same plan over the same
        // stored body), never what it restores — so a rule reads a withheld
        // credential as present without any gate handling it.
        //
        // [#28640 ②B] …except the positions the type's redactor marks withheld
        // AND not carried forward (a connector's undeclared `auth` keys, which
        // no door accepts and nothing reads): those are never re-grafted, so
        // this save drops them from the row at rest, and the answer names each
        // one on `advisories` (`droppedWithheldKeyNotices`) — loud, never silent.
        // [#29673] The author's own slots the `/meta` read translated (a field's
        // label through the catalog, the object's own label), put back to the
        // stored row's source text. After every refusal, so a refused save
        // costs no read; before the carry-forward and the put, so what is
        // stored is the source. See {@link restoreTranslatedObjectEchoes}.
        const echoes = await host.restoreTranslatedObjectEchoes(request, repo, ref, mode);
        request.item = echoes.item;
        const carried = await host.carryForwardRedactedCredentials({
            type: singularTypeForRepo,
            repo,
            ref,
            state: mode === 'draft' ? 'draft' : 'active',
            packageId: request.packageId ?? null,
            item: request.item,
            member: itemDiscriminator(singularTypeForRepo, request.item),
        });
        request.item = carried.item;
        const saveNotices = [
            ...runtimeAdvisories,
            ...droppedWithheldKeyNotices({ type: singularTypeForRepo, name: request.name, dropped: carried.dropped }),
            // [#29673] Each author slot this save put back to its source text.
            ...translatedEchoNotices(request.name, echoes.restored),
            // [#44447] A setting that may stop some people from signing up: the save's
            // gate refused every one that stops them all.
            ...(singularTypeForRepo === OBJECT_EXTENSION_TYPE && request.packageId
                ? extensionSignUpNotices(request.name, extensionItemSignUpVerdict({
                    item: request.item, packageId: request.packageId,
                    registry: host.engine?.registry as ObjectExtensionRegistry | undefined,
                }).warnings)
                : []),
        ];
        // [#20790] …and then OUT of the body: a type with a write-only
        // credential channel (`flow`, registered by the automation plugin)
        // stores every explicit credential there and persists the body without
        // it — the bytes a read serves. Last, after the carry-forward, so a
        // credential the stored row still held (one written before the channel
        // existed) moves with this save instead of being dropped. A refusal
        // (no crypto provider) throws before the put: nothing is written.
        // ⚠️ The channel write precedes the put, so a put that then fails (a
        // version conflict) leaves the new credential in the channel.
        {
            const channel = host.credentialChannelFor(singularTypeForRepo);
            if (channel) {
                request.item = await channel.store({
                    name: request.name,
                    state: mode === 'draft' ? 'draft' : 'active',
                    body: request.item,
                    packageId: request.packageId ?? null,
                });
            }
        }
        // [ADR-0159 D5, card ② item 5] A published `form` write also removes
        // the old-shape row that carries the form at its address, in the same
        // transaction (the repository's `put` joins it): a `form` write that
        // fails leaves both rows as they were. ⛔ Form content only.
        const formRowRemoval = mode === 'publish' && singularTypeForRepo === 'form';
        let removedOldShapeRows: OldShapeFormRowRemoval[] = [];
        const putFormAware = async (put: () => Promise<any>): Promise<any> => {
            if (!formRowRemoval) return put();
            const run = async () => {
                const written = await put();
                removedOldShapeRows = await applyOldShapeFormRowRemovals(host, {
                    name: request.name,
                    packageId: request.packageId ?? null,
                    actor: request.actor ?? null,
                    source: writeSource ?? 'protocol.saveMetaItem',
                });
                return written;
            };
            return typeof host.engine?.transaction === 'function' ? retireOverlayCacheOnRollback(host.engine, () => host.engine.transaction!(run)) : run();
        };
        if (packageFiles && mode === 'publish') {
            const version = await saveItemToPackageFiles(host, packageFiles, request.packageId!, { ...fileItem, body: request.item });
            await host.recordMetadataAudit({
                type: request.type, name: request.name, organizationId: null,
                operation: 'save', outcome: 'allowed', code: 'ok',
                ...(request.actor ? { actor: request.actor } : {}),
                source: writeSource, note: 'active',
            });
            const { storageRefused } = await packageFileSideEffects(host, singularTypeForRepo, request.name);
            if (storageRefused) saveNotices.push(storageRefused);
            return {
                success: true,
                version: await host.receiptVersion(version),
                seq: 0,
                ...(saveNotices.length > 0 ? { advisories: saveNotices } : {}),
                state: 'active' as const,
                message: `Saved ${singularTypeForRepo} '${request.name}' to ${packageFiles.directoryOf(request.packageId!)} (state=active)`,
            };
        }
        try {
            // [#39998] A create re-asks its question inside the put's
            // transaction (`refusalAt`), of the rows the put itself reads
            // there, so a row of the other lifecycle stored since the
            // check above is refused there too. A
            // finding leaves the transaction as the plain `CreateOnlyTaken`
            // marker; the refusal and its audit row are built in the catch
            // below, after the rollback.
            const result = await putFormAware(() => repo.put(ref, request.item, {
                parentVersion,
                // #4556 — `actor` lands in `sys_metadata_history.recorded_by`,
                // a lookup('sys_user'). No caller actor → NULL, never the
                // sentinel string 'system' (which resolves to no user row).
                actor: request.actor ?? null,
                // The change note the history event records
                // (`SaveMetaItemRequestSchema.message`); absent, none.
                ...(request.message !== undefined ? { message: request.message } : {}),
                source: writeSource,
                intent,
                state: mode === 'draft' ? 'draft' : 'active',
                ...(request.packageId !== undefined ? { packageId: request.packageId } : {}),
                // [#24395] An authoring draft save records which surface
                // changed which key path (`api` when it names none). A
                // server-stated rewrite — `migrate-stored`, the only caller
                // that states a `source` — is not authoring and records none.
                ...(mode === 'draft' && request.source === undefined
                    ? {
                        draftChangesBy: request.surface ?? 'api',
                        // [#27176] The client the MCP door verified, beside `mcp`.
                        ...(request.client !== undefined ? { draftChangesClient: authoringClientOf(request.client) } : {}),
                    }
                    : {}),
                ...(createOnly ? { refusalAt: createOnlyCheck } : {}),
            }));
            if (packageFiles) await packageFiles.draftSaved(request.packageId!, fileItem, parentVersion === null);
            // [ADR-0159 D5] The registry heal of each old-shape row the write
            // removed or re-saved, after the commit.
            await healOldShapeFormRowRemovals(host, removedOldShapeRows);
            // Persistence succeeded — NOW it's safe to mutate the
            // in-memory registry. If put() had thrown, the registry
            // would still reflect the prior state. Drafts are NOT
            // live: don't propagate them into the runtime registry
            // (would defeat the staging buffer).
            // #4521 — write through for EVERY overlay type, not just
            // `object`: the runtime dispatch path reads this registry,
            // so an item that is already listable must be dispatchable
            // in the same breath. See {@link applyRegistryWriteThrough}.
            // [#32527] The object's stored computed fields as served BEFORE this
            // save goes live: what the fill after the event below diffs against.
            const storedExpressions = mode === 'publish'
                ? captureStoredExpressionChange(host.engine, singularTypeForRepo, request.name)
                : undefined;
            // [ADR-0153 D3] Which pull jobs write the same records, as served before this save.
            const sharedSyncs = mode === 'publish' ? captureSharedSyncs(host.engine, singularTypeForRepo) : undefined;
            let storageSyncRefused = false;
            if (mode === 'publish') {
                const registryRefusal = await host.applyRegistryWriteThrough({
                    type: singularTypeForRepo,
                    name: request.name,
                    item: request.item,
                    packageId: request.packageId ?? null,
                    // [#6602] The SAME scope the row was just written with.
                    organizationId: null,
                });
                // [#33005] A registry that refused the object is told the same
                // way, ahead of the storage notice: the row is written, the
                // object is not served.
                if (registryRefusal) saveNotices.push(reportObjectRegistryRefusal(request.name, registryRefusal));
                // [#30635] A refused storage sync is told to the caller too:
                // one `warning` on this answer's `advisories`, after the
                // gate's findings and the save's own notices. The save is not
                // failed (the row is written, registered and served).
                const storageRefused = await host.ensureObjectStorage(request.type, request.name);
                if (storageRefused) saveNotices.push(storageRefused);
                storageSyncRefused = storageRefused !== undefined;
            }
            // ADR-0010 — success audit (best-effort).
            await host.recordMetadataAudit({
                type: request.type,
                name: request.name,
                organizationId: null,
                operation: 'save',
                outcome: 'allowed',
                code: 'ok',
                ...(request.actor ? { actor: request.actor } : {}),
                source: writeSource,
                note: mode === 'draft' ? 'draft' : 'active',
            });
            // [ADR-0094] Awaited projection BEFORE the fire-and-forget
            // listeners: a derived read-model (e.g. the `datasource`
            // projector's) is already consistent when this save returns.
            const projectionApplied = await host.runMutationProjector({
                type: singularTypeForRepo,
                name: request.name,
                state: mode === 'draft' ? 'draft' : 'active',
                organizationId: null,
                body: request.item,
                // [#31698] The row a set's save landed in (ADR-0150 D4); a job's is the binding `put` wrote under.
                ...projectorEventPackage(singularType, singularType === 'job' ? request.packageId ?? null : permissionLandsIn),
            });
            host.emitMetadataMutation({
                type: singularTypeForRepo,
                name: request.name,
                state: mode === 'draft' ? 'draft' : 'active',
                organizationId: null,
                // [#22877] The saved body's member — the row this save wrote.
                ...mutationEventMemberOfBody(singularTypeForRepo, request.item),
                // [#32451] …and its package: the binding `put` wrote under (a
                // draft naming none inherits the active rows' package).
                ...mutationEventPackage(mode === 'draft' && request.packageId == null ? inheritedDraftPackageId : request.packageId),
            });
            // A position saved straight to active is live the moment this
            // save lands, exactly as one promoted by the per-item publish door,
            // and its one boot-cached consumer listens only to the kernel's
            // `metadata:reloaded`: plugin-security's `renamedFrom` holder carry
            // (`position-renamed-holder-carry.ts`). So this door signals it the
            // way that door does — awaited, after the projector and the mutation
            // event, so the 2xx means the holders of a renamed position were
            // carried, not merely queued. The host turns the signal into
            // `{ changed: ['position/NAME'] }` (`ObjectQLPlugin`).
            //
            // Position only, on purpose. Every type's active save announcing
            // would cost a kernel-wide re-sync per save and per item of every
            // internal caller of this door; the types with a live consumer of a
            // direct active save (flow, connector, permission, translation)
            // already hear the mutation event above. The per-item publish and
            // publish-drafts never reach this line, so neither announces twice.
            //
            // Nor do the two BULK package doors that save every item of a
            // package through this door (`duplicatePackage`, the unmanaged
            // import): a signal per copied position would be one kernel-wide
            // re-sync per position, inside one operation. What those doors
            // carry stays as it was (the next boot); one announcement for the
            // whole package is the door's to make, never this per-item save's.
            // Their write face is server-stated, never a caller's. The signal
            // never rides the cluster channel, so only the origin node announces.
            //
            // ⛔ Nor does the package move-in's save (`carriesDefinitionOver`),
            // which runs inside the move's one transaction. The signal is
            // awaited, and `ObjectQLPlugin` answers it with a schema sync on a
            // connection of its own: on a store with one connection (SQLite)
            // the sync waits for the transaction and the transaction for the
            // sync, and no later request gets a connection either. It would
            // also announce a write that can still roll back. The move's route
            // announces once, after the move has committed.
            if (
                mode === 'publish'
                && singularTypeForRepo === 'position'
                && request.writeFace !== 'package-duplicate'
                && request.writeFace !== 'package-unmanaged-import'
                && request.carriesDefinitionOver !== true
            ) {
                await host.emitMetaItemPublished({
                    type: singularTypeForRepo,
                    name: request.name,
                    organizationId: null,
                });
            }
            // [#32527] Ruling 6816429574, letter A: a stored computed field this
            // save added, turned from a formula, or gave a new expression is
            // filled over the object's existing rows now, with the write's own
            // computation, and each such field is reported on `advisories`
            // (`protocol-stored-expression-fill.ts`). After the event, so the
            // other nodes serve the change while the rows are written; before
            // the answer, which reports the counts.
            saveNotices.push(...await fillStoredExpressionChange(storedExpressions, { storageRefused: storageSyncRefused }));
            // [ADR-0153 D3] A job this save switched on beside another that
            // writes the same records, or off, is told so.
            for (const { issue } of sharedSyncs?.notices(request.userTextLocales ?? []) ?? []) saveNotices.push(issue);
            const receiptPackageId = typeof request.packageId === 'string' && request.packageId !== ''
                ? request.packageId
                : inheritedDraftPackageId;
            const receiptPackage = receiptPackageId ? `, package=${receiptPackageId}` : '';
            return {
                success: true,
                // [#21207] The version token: the keyed form of the stored
                // content hash, never the stored value (see `receiptVersion`).
                version: await host.receiptVersion(result.version),
                seq: result.seq,
                ...(projectionApplied ? { projectionApplied } : {}),
                // [#4717] #4463 D3's advisory half, finally on the response.
                //
                // CONDITIONAL on purpose, and the condition is the contract:
                // the key is omitted — never `[]` — when the gate had nothing
                // to say, so a clean save's response bytes are exactly what
                // they were before this field existed and no existing caller
                // sees a new key. `SaveMetaItemResponseSchema.advisories` is
                // declared optional for that reason, and the conformance suite
                // pins BOTH directions (present with findings, absent without),
                // because an optional key is precisely what a conformance gate
                // built on "nothing was stripped" cannot notice on its own.
                //
                // Save door only. The gate also runs on the draft→active
                // promotion (#4463 D1, so `?mode=draft` + publish is not a
                // bypass) and that door does NOT carry this field yet — its own
                // response contract only just landed as #7294. The asymmetry is
                // deliberate and stated in the changeset.
                //
                // [#28640 ②B] The save's own notices ride the same key: a stored
                // position the carry-forward dropped is named here, after the
                // gate's findings, and the key is still omitted when both are empty.
                ...(saveNotices.length > 0 ? { advisories: saveNotices } : {}),
                // #5745 — the literal union, not `string`. An object-literal
                // property widens a two-literal ternary to `string`, which made
                // this method fail to satisfy `MetadataProtocol.saveMetaItem`
                // once the spec declared `state` as the closed set it has always
                // emitted. Type-only: the value is unchanged.
                state: (mode === 'draft' ? 'draft' : 'active') as 'draft' | 'active',
                // #5265 — the receipt says only what this write path already
                // KNOWS. `artifactBacked` (computed above, and the same fact
                // `intent` is derived from) is exactly the difference between
                // the two things a save can be:
                //
                //   • override-artifact — a code-shipped artifact exists under
                //     this (type, name), so the row we just wrote customizes
                //     it. "customization overlay" is literally true; the
                //     sentence is unchanged, verbatim, on purpose.
                //   • runtime-only — nothing is being overlaid. The row IS the
                //     item. Seven registry types declare `supportsOverlay:
                //     false` yet are writable at runtime by design (`object`,
                //     `field`, `hook`, `seed`, `mapping`, `flow`, `action`),
                //     and every one of them used to be told it had "saved a
                //     customization overlay" of nothing.
                //
                // Deliberately NOT split further into created-vs-updated. The
                // available fact is `parentVersion === null`, and that is
                // scoped to (state, packageId): the first DRAFT of an item
                // that already has a live active row reads as "no parent", so
                // a `Created …` receipt derived from it would swap one false
                // claim for another. Distinguishing it honestly needs a read
                // this path does not already make, and a receipt is not worth
                // a query — so the verb stays the neutral, true "Saved".
                //
                // [#23165] …and it names the package whose row this save wrote,
                // when the save's address names one: the package the caller
                // named, or the one a direct save naming none resolved to
                // ({@link packagelessAddress}), or [#23495] the one a draft
                // save naming none inherits from the item's active rows
                // (#11087). A save into the package-unbound row reads exactly
                // as it did.
                message: artifactBacked
                    ? `Saved customization overlay (env-wide${receiptPackage}, state=${mode === 'draft' ? 'draft' : 'active'}) — type=${request.type}, name=${request.name} [seq=${result.seq}]`
                    : `Saved ${singularTypeForRepo} '${request.name}' (env-wide${receiptPackage}, state=${mode === 'draft' ? 'draft' : 'active'}) [seq=${result.seq}]`,
            };
        } catch (err: any) {
            // [#39998] The in-transaction re-check found a row: the
            // transaction has rolled back, so the refusal's audit row is
            // written here and stays.
            if (err instanceof CreateOnlyTaken) {
                throw await createOnlyConflict(host, err.conflict, request, err.holder, writeSource);
            }
            if (err instanceof ConflictError) {
                // [#39998] A create's first-write pin refused by the store's
                // lock: a row landed at the address after the check.
                if (createOnly) {
                    throw await createOnlyConflict(host, err, request, {
                        lifecycle: mode === 'draft' ? 'draft' : 'active',
                        packageId: request.packageId ?? inheritedDraftPackageId,
                    }, writeSource);
                }
                throw await host.saveConflict(err, request, writeSource);
            }
            throw err;
        }
    }

    /** The body of `ObjectStackProtocolImplementation#migrateStoredMetadata`; the method's docblock there is its contract. */
    static async migrateStoredMetadata(host: Pick<ProtocolHost, 'applyRegistryWriteThrough' | 'classifyObjectContribution' | 'convertStoredItemDetailed' | 'engine' | 'ensureObjectStorage' | 'findEnvironmentRow' | 'getOverlayRepo' | 'isArtifactBacked' | 'isOverlayAllowed' | 'isRuntimeCreateAllowed' | 'isUnservedSealedOverlay' | 'objectRegistrationRefusal' | 'overlayPackageMismatchError' | 'registeredTranslationBundle' | 'resolveFlowCanonicalizer' | 'restoreArtifactRegistryView' | 'saveMetaItem' | 'storedRowKnownDatasources'>, request: {
            /** Write. Omitted / false = preview: reports what it would do, writes nothing. */
            apply?: boolean;
            /** Restrict to these metadata types (singular or plural spelling). */
            types?: string[];
            /**
             * The id of the user running the pass — omit it when no user is
             * (a CLI run against the database, an `isSystem` caller). It becomes
             * each rewrite's `PutOptions.actor`, so it lands in
             * `sys_metadata_history.recorded_by` and the row's `updated_by`, both
             * `lookup('sys_user')`: omitted, they record `null`, #4556's
             * "system-initiated". ⛔ Never a label naming the door or the pass —
             * that is a reference to no user, and `source: 'migrate-stored'`
             * already says where the write came from (#23068).
             */
            actor?: string;
            /**
             * Canonicalize a stored `flow` body (#4454). **Optional override** —
             * when omitted, the automation engine is resolved from the live
             * services registry (#4498, {@link resolveFlowCanonicalizer}).
             *
             * `AutomationEngine.canonicalizeStoredFlow` is the implementation.
             * A flow canonicalizes at the engine, whose registration checks need
             * the live node registry. A caller running next to a live engine (an admin route, a
             * server task) needs to pass nothing; the CLI passes its own because
             * it boots an inert engine specifically to hold one, and an explicit
             * hook is also what makes the flow branch testable without an engine.
             *
             * When neither is available — a control-plane or metadata-only host —
             * flow rows are reported `skipped` with that reason rather than
             * quietly counted done.
             *
             * Must return the **storable** shape — conversions and the schema's
             * `condition` envelopes, without schema defaults. Throwing is a valid
             * answer for a row that cannot canonicalize; the row is reported
             * `failed` with the message.
             */
            canonicalizeFlow?: (name: string, body: unknown) => StoredFlowCanonicalization;
        } = {}): Promise<StoredMigrationReport> {
        // [#39282] A stored row is data AT REST: the engine arms it past the
        // at-rest-tolerated rules (the two durable-pause rules), so this pass
        // reads it the same way — the row is listed with a TODO naming the
        // rule's D3 entry instead of `failed` as a row that "cannot register",
        // and its other conversions are still previewed. A rewrite (`--apply`)
        // still goes through the save door, which refuses the shape.
        const hostCanonicalizer = host.resolveFlowCanonicalizer();
        const canonicalizeFlow = request.canonicalizeFlow
            ?? (hostCanonicalizer
                ? (name: string, body: unknown) => hostCanonicalizer(name, body, { posture: 'at-rest' })
                : undefined);
        const apply = request.apply === true;
        // [#8957] Folded with the URL/registry map, exactly like the per-row
        // fold below — and the two MUST move together. An operator who reaches
        // for `--type fields` because that is the spelling the publish refusal
        // just quoted at them, and one who reaches for `--type field`, are
        // asking about the same rows. Folding only the row would have moved the
        // residue out of reach of the very spelling the operator was handed.
        const typeFilter = request.types && request.types.length > 0
            ? new Set(request.types.map((t) => canonicalMetaType(t)))
            : null;

        const report: StoredMigrationReport = {
            apply,
            protocol: PROTOCOL_VERSION,
            scanned: 0,
            canonical: 0,
            pending: 0,
            rewritten: 0,
            skipped: 0,
            failed: 0,
            servedInvalid: 0,
            rows: [],
            decisionModeReview: [],
            viewAllFieldsReview: [],
        };

        // Two scoped queries rather than one unfiltered scan: `state` is an
        // equality column and these are the only two states that are SERVED
        // metadata. Archived bodies are never even read.
        // [#32369] The object rows this pass rewrote and published, judged as
        // one unit once the pass is done (see the settle below the loop).
        const rewrittenObjects: Array<WrittenBatchRow & { entry: StoredMigrationRow }> = [];
        const judging = canJudgeBatchObjects(host);
        const rows: any[] = [];
        for (const state of ['active', 'draft'] as const) {
            // [#21908, ADR-0096 D5] The explicit system opt-in: the migration
            // door already authorized an operator to scan the whole store.
            rows.push(...await host.engine.find('sys_metadata', { where: { state }, context: { isSystem: true } }));
        }
        // [ADR-0131 D6/D7] The family declares no organization column, so the
        // rows above never carry one. On a database the organization-ownership
        // ceremony has not migrated, the column is still on disk and a row with
        // a value in it is an organization's: told apart here, off the physical
        // column, so the arm below still skips it. `os serve` refuses such a
        // database; `os migrate meta --stored` does not, which is why this pass
        // reads the column itself. A read that cannot answer throws.
        const legacyOrganizations = await readLegacyOrganizationRows(
            (host.engine as { getDriverForObject?: (objectName: string) => unknown }).getDriverForObject?.('sys_metadata'),
        );
        // [#41414]; [#41948] a page reads no object row the boot hydration skips (`isUnservedSealedOverlay`).
        const objectBatch = storedObjectRowsBatch(rows, (row) => !legacyOrganizations.has(String(row.id ?? '')), {
            declinesObjectRow: (name) => host.isUnservedSealedOverlay('object', name),
        });

        for (const row of rows) {
            const rawType = String(row.type ?? '');
            // [#8957] The URL/registry map, not the manifest-collection map.
            //
            // `PLURAL_TO_SINGULAR` omits the types that are not stack
            // collections, so for a row stored under one of their plural
            // spellings the fold was a NO-OP: `singular` stayed `'fields'`,
            // `convertStoredItemDetailed('fields', …)` found no conversions
            // registered under that name, `changed` was false, and the row was
            // recorded `canonical` — "nothing to do" about a row this pass had
            // never actually looked at. {@link canonicalMetaType} reads
            // `META_URL_TO_SINGULAR`, which embeds every manifest spelling
            // verbatim under a module-load agreement assertion, so this swap
            // cannot change the answer for any spelling the old fold resolved:
            // measured on this tree, the set of spellings where the two folds
            // disagree is empty, and the set the new fold NEWLY resolves is
            // exactly {@link isNonCanonicalStoredType}'s six-member class,
            // which the guard below reports instead of converting.
            const singular = canonicalMetaType(rawType);
            if (typeFilter && !typeFilter.has(singular)) continue;
            report.scanned++;

            const state: 'active' | 'draft' = row.state === 'draft' ? 'draft' : 'active';
            const organizationId: string | null = legacyOrganizations.get(String(row.id ?? '')) ?? null;
            const packageId: string | null = row.package_id ?? null;
            const base = {
                id: String(row.id ?? ''),
                type: singular,
                name: String(row.name ?? ''),
                organizationId,
                packageId,
                state,
                notices: [] as StoredMigrationNotice[],
                todos: [] as StoredMigrationTodo[],
            };
            // An already-canonical row is counted, never itemised: on a healthy
            // deployment that is every row, and a report listing all of them
            // would bury the handful that actually need something.
            const record = (entry: StoredMigrationRow): void => {
                if (entry.outcome === 'canonical') {
                    report.canonical++;
                    return;
                }
                report[entry.outcome]++;
                // [#38923] The runtime's own verdict, counted whatever the outcome.
                if (entry.servedInvalid) report.servedInvalid++;
                report.rows.push(entry);
            };

            // [#8957] A row whose STORED `type` is non-canonical is reported,
            // not converted — and reported BEFORE its body is read, because the
            // verdict is about the row's identity and is decided without it.
            //
            // ⛔ The `continue` is load-bearing, not tidiness. With the
            // canonical fold above in place, falling through would hand
            // `convertStoredItemDetailed` the CANONICAL type for a row stored
            // under a different one, and an `apply` run would then re-save it
            // through `saveMetaItem({ type: singular })` — minting or
            // overwriting the canonical row from a body that lives under
            // another key. That is the identity move (#8908's option (b)):
            // a new `(org, type, name, package_id)` key, history and audit
            // continuity to decide, and a collision question when the canonical
            // row already exists. It is explicitly NOT ruled, and this pass
            // must not reach it by accident on the way to reporting honestly.
            //
            // `skipped` (not `failed`) because nothing was refused and nothing
            // is broken about this pass; the row is outside its reach, the same
            // shape as the two carve-outs below it. It therefore does not flip
            // {@link storedMigrationClean} — see that function's doc for why a
            // pass that CANNOT fix this must not fail forever over it.
            if (isNonCanonicalStoredType(rawType)) {
                record({
                    ...base,
                    outcome: 'skipped',
                    reason: `the row is stored under the non-canonical metadata type '${rawType}' `
                        + `('${rawType}/${base.name}'), and its canonical type is '${singular}'. This pass `
                        + `canonicalizes BODIES; rewriting a stored type spelling is an identity move `
                        + `(a new (org, type, name, package_id) key), not an edit, so it is out of its `
                        + `reach. Nothing on '${singular}' can see this row — no registry read and no `
                        + `compliance query — and the batch publish refuses it for that reason `
                        + `(STORED_TYPE_NOT_CANONICAL). Re-author the item under '${singular}' `
                        + `(PUT /meta/${singular}/${base.name}) and drop the '${rawType}' row.`,
                });
                continue;
            }

            // [ADR-0131 D6] An organization-scoped row is reported, never
            // re-saved: the protocol refuses every organization-scoped write,
            // and re-saving the body environment-wide would move it — the
            // promotion ceremony's job (ADR-0131 C7), not this pass's. `skipped`
            // for the same reason as the guard above: nothing is broken about
            // this pass, the row is outside its reach.
            if (organizationId !== null) {
                record({
                    ...base,
                    outcome: 'skipped',
                    reason: `the row is stored organization-scoped (organization '${organizationId}'), and `
                        + `environment metadata no longer has a per-organization layer (ADR-0131 D6), so this `
                        + `pass does not re-save it. The promotion ceremony (ADR-0131 C7) carries it to the `
                        + `environment layer; until then it stays in sys_metadata as stored.`,
                });
                continue;
            }

            let body: unknown;
            try {
                body = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
            } catch (e: any) {
                record({
                    ...base,
                    outcome: 'failed',
                    reason: `the stored body is not valid JSON (${e?.message ?? String(e)})`,
                });
                continue;
            }

            // [#15429, ruling C] The decision review list — REPORT ONLY. A stored
            // decision with no `conditions` list, no `mode` and two or more
            // conditioned out-edges took every true branch before protocol 18
            // and takes the first one now; by ruling the row keeps that new
            // meaning (no pass rewrites it — nothing can say the row predates
            // the flip), and this names each such node so an operator can find
            // the one that MEANT every branch. Read off the stored body BEFORE
            // the canonicalizer and with no engine, so the list is the same
            // whether the row below converts, is skipped for want of an
            // engine, or fails; it touches no count, no outcome and no write.
            if (singular === 'flow') {
                for (const node of collectDecisionModeReview(body)) {
                    report.decisionModeReview.push({
                        id: base.id,
                        name: base.name,
                        organizationId,
                        packageId,
                        state,
                        ...node,
                    });
                }
            }

            // [ruling A on #36055] The View All Fields review list — REPORT ONLY,
            // the same posture as the decision list above. A stored permission
            // set's `objects` entry with View All or Modify All and no
            // `viewAllFields` read every field before protocol 19 and reads no
            // field another set hides now; by ruling the row keeps that new
            // meaning (no pass rewrites it), and this names each such entry so
            // an operator can add `viewAllFields: true` where the set meant to
            // read every field. Read off the stored body, before the chain, so
            // it touches no count, no outcome and no write.
            if (singular === 'permission') {
                for (const entry of collectViewAllFieldsReview(body)) {
                    report.viewAllFieldsReview.push({
                        id: base.id,
                        name: base.name,
                        organizationId,
                        packageId,
                        state,
                        ...entry,
                    });
                }
            }

            // Flow rows need the automation engine's canonicalizer — its
            // registration preview judges plugin nodes against the live
            // registry — supplied by the caller (#4454) or resolved from the
            // services registry (#4498), and reported `skipped` when neither
            // can reach one.
            let flowResult: StoredFlowCanonicalization | undefined;
            if (singular === 'flow') {
                if (!canonicalizeFlow) {
                    record({
                        ...base,
                        ...servedInvalidOf(singular, body),
                        outcome: 'skipped',
                        reason: 'flows canonicalize at AutomationEngine.registerFlow — its registration '
                            + 'checks need the live node registry, and no automation service '
                            + 'is reachable from this caller',
                    });
                    continue;
                }
                try {
                    flowResult = canonicalizeFlow(base.name, body);
                } catch (e: any) {
                    // `FlowSchema` is strict (#4001) and the region validator
                    // hard-fails, so this is a row that cannot register at all —
                    // already broken at runtime. Report it; never persist a guess.
                    record({
                        ...base,
                        ...servedInvalidOf(singular, body),
                        outcome: 'failed',
                        reason: `the flow does not canonicalize: ${e?.message ?? String(e)}`,
                    });
                    continue;
                }
            }

            const overlayAllowed = host.isOverlayAllowed(singular);
            const runtimeCreateAllowed = host.isRuntimeCreateAllowed(singular);
            if (!overlayAllowed && !runtimeCreateAllowed) {
                record({
                    ...base,
                    ...servedInvalidOf(singular, flowResult ? body : host.convertStoredItemDetailed(singular, body).item),
                    outcome: 'skipped',
                    reason: `type '${singular}' has no repository write path (allowEnvironmentOverlay and `
                        + 'allowRuntimeCreate are both false), so a rewrite would record no history',
                });
                continue;
            }

            // A flow's canonical body was already computed above (it needs the
            // engine); everything else converts here.
            //
            // The change signal differs by type, and the difference is real.
            // For a non-flow item every rewrite comes from a conversion, and a
            // conversion always emits a notice (ADR-0087 D2 "loud"), so notices
            // are exact. A flow additionally gains the `{dialect, source}`
            // envelope the schema derives for edge conditions — that is a
            // schema transform, not a conversion, so it emits NO notice while
            // still changing the body. Both passes are copy-on-write, so
            // identity is the precise test there: `storable === body` exactly
            // when nothing was rewritten at all.
            //
            // [#23269] A flow's TODOs come back from the canonicalizer, which
            // runs the same chain with the same sink: until they did, a stored
            // flow carrying a `{…}` token at a value slot — a CRUD filter
            // operand among them — parsed, rewrote nothing and was counted
            // `canonical`, while `registerFlow` refused it at boot.
            //
            // [#25279] A stored object's `external` binding is judged against the
            // datasource the save door reads for it, so the listing names the
            // row exactly when that door refuses its next save.
            const converted = flowResult
                ? {
                    item: flowResult.storable,
                    notices: flowResult.notices,
                    todos: [
                        ...(flowResult.todos ?? []),
                        // [#39282] Each at-rest-tolerated rule the row was read
                        // past: a D3 TODO, since the rewrite is a graph rewrite
                        // whose intended shape no artifact records.
                        ...(flowResult.findings ?? []).map((finding) => ({
                            conversionId: finding.ruleId,
                            surface: 'flow.edges',
                            from: 'a durable pause where the run cannot continue as written',
                            path: finding.path.map(String).join('.'),
                            reason: 'no lossless rewrite exists: whether every branch should run or only one is not '
                                + 'recorded (ADR-0087 D3). The row is armed and runs as stored; its next save or '
                                + 'publish is refused until it is rewritten',
                            message: describeAtRestFinding({
                                ruleId: finding.ruleId as Parameters<typeof describeAtRestFinding>[0]['ruleId'],
                                path: finding.path,
                                message: finding.message,
                            }),
                        })),
                    ],
                }
                : withStoredBatch(objectBatch, row, host.convertStoredItemDetailed(
                    singular, body, undefined, await host.storedRowKnownDatasources(singular, body),
                ));
            // [#38923] What the runtime serves for this row today (`convertStoredItem`
            // converts every type but `flow`, which is served as stored), judged
            // below by the runtime's own verdict ({@link servedInvalidVerdict}).
            const servedBody = flowResult ? body : converted.item;
            // [#38923] A stored view's `bulkActions`, re-judged by the same entry
            // with the deployment's declared actions beside the row, which the
            // stored seam does not see ({@link judgeStoredViewBulkActions}).
            const judged = !flowResult && singular === 'view'
                ? judgeStoredViewBulkActions(converted.item, converted.todos, host.engine.registry)
                : { kind: 'unchanged' as const };
            const staged: { item: unknown; notices: StoredMigrationNotice[]; todos: StoredMigrationTodo[] } =
                judged.kind === 'moves'
                    ? { item: judged.item, notices: [...converted.notices, ...judged.notices], todos: judged.todos }
                    : judged.kind === 'unchanged' ? converted : { ...converted, todos: judged.todos };
            // [ruling 7411414171 (B), term (3)] A `.custom` row's unsuffixed
            // validation rules renamed `NAME__c`, read with the row's binding,
            // which no conversion sees ({@link withStoredPairRuleRenames}).
            const { item, notices, todos } = flowResult
                ? staged
                : withStoredPairRuleRenames(staged, { type: singular, packageId }, host.engine.registry);
            const asServed = servedBody === undefined ? {} : servedInvalidOf(singular, servedBody);
            // [#29673] …and, for an `object` row, the save door's translated-echo
            // restoration ({@link restoreTranslatedObjectEchoes}), asked of the
            // row against itself and the platform's injected columns: a row a
            // zh-CN Studio session stored before that door existed carries an
            // injected column's TRANSLATED label as an author's field (a `queue`
            // the registry refuses, so the object never registers and a restart
            // does not recover it). Each slot is a notice, and the re-save below
            // goes through the door that puts it back and strips the column.
            const echoNotices: StoredMigrationNotice[] = singular === 'object' && !flowResult
                ? restoreTranslatedEchoes(item, { source: item, bundle: host.registeredTranslationBundle() })
                    .restored.map((slot) => ({
                        conversionId: TRANSLATED_ECHO_NOTICE_ID,
                        surface: 'object.field.label',
                        from: slot.from,
                        to: slot.to ?? '',
                        path: slot.path,
                        message: 'the stored text is the /meta read\'s translation of its source, stored as the '
                            + 'document by an edit that echoed a translated read; the re-save stores the source '
                            + 'text, and an injected column that is the platform\'s own again comes off the row',
                    }))
                : [];
            const changed = flowResult ? item !== body : notices.length > 0 || echoNotices.length > 0;
            // [#17321] A site the chain left as stored — no lossless rewrite
            // exists for it (ADR-0087 D3: a structured TODO, never silence) —
            // rides on the row whatever its outcome, and is what keeps a row
            // with nothing to persist from being counted `canonical` below.
            const flattenedTodos: StoredMigrationTodo[] = todos.map((t) => ({
                conversionId: t.conversionId,
                surface: t.surface,
                from: t.from,
                path: t.path,
                reason: t.reason,
                message: t.message,
            }));
            if (!changed) {
                if (flattenedTodos.length === 0 && !asServed.servedInvalid) {
                    record({ ...base, outcome: 'canonical' });
                    continue;
                }
                // [#38923] Nothing to convert, and the runtime serves the row
                // invalid: not on protocol, and outside what this pass can rewrite.
                if (flattenedTodos.length === 0) {
                    record({
                        ...base,
                        ...asServed,
                        outcome: 'skipped',
                        reason: 'the conversion chain rewrites nothing here, and the runtime serves the row invalid: '
                            + 'its body fails the current spec schema at the site named below, which no conversion '
                            + 'covers. Correct the row by hand.',
                    });
                    continue;
                }
                // Nothing to persist, and not on protocol either: every site the
                // chain recognised here is one it has no lossless rewrite for.
                // `skipped` — outside what a body-canonicalization pass can do,
                // BY RULING rather than by capability (the conversion must not
                // flatten a combinator) — so, like every skip class, it is
                // printed with each site and does not flip
                // `storedMigrationClean`: no run of this pass could ever clear it.
                record({
                    ...base,
                    ...asServed,
                    todos: flattenedTodos,
                    outcome: 'skipped',
                    reason: `the conversion chain rewrites nothing here: it left ${flattenedTodos.length} `
                        + 'site(s) of this row as stored, because no lossless rewrite exists for them — '
                        + 'each TODO below names the site and why. The row is read as stored, unchanged, '
                        + 'and each TODO says what that leaves it doing; rewrite each site by hand.',
                });
                continue;
            }
            const flattened: StoredMigrationNotice[] = [
                ...notices.map((n) => ({
                    conversionId: n.conversionId,
                    surface: n.surface,
                    from: n.from,
                    to: n.to,
                    path: n.path,
                    message: n.message,
                })),
                ...echoNotices,
            ];

            // ADR-0160 D7, seventh amendment: the chain yields no item of the
            // row — a stored `action` row of the retired action type IS the
            // action the conversion deletes. The reads serve and register
            // nothing for it already; this pass lists it on a preview and an
            // apply run alike and deletes no row, because deleting it is the
            // operator's, by name, through the metadata API's delete door.
            if (!flowResult && item === undefined) {
                record({
                    ...base,
                    notices: flattened,
                    todos: flattenedTodos,
                    outcome: 'skipped',
                    reason: 'the conversion chain leaves nothing of this row: the row is itself the item a '
                        + 'conversion removes, so the reads serve and register nothing for it and there is no '
                        + 'body to re-save. Delete the row by name through the metadata API (DELETE '
                        + `/api/v1/meta/${singular}/${base.name}) once nothing needs it.`,
                });
                continue;
            }

            if (!apply) {
                record({ ...base, ...asServed, notices: flattened, todos: flattenedTodos, outcome: 'pending' });
                continue;
            }

            try {
                await host.saveMetaItem({
                    type: singular,
                    name: base.name,
                    item,
                    mode: state === 'draft' ? 'draft' : 'publish',
                    // [#21207] The STORED hash this pass read itself — the
                    // in-process spelling, never compared in keyed form (the
                    // pass already holds the stored value; nothing to key).
                    storedParentVersion: row.checksum ?? null,
                    packageId,
                    force: true,
                    source: 'migrate-stored',
                    // [#23068] The user who ran the pass, or none — and none
                    // reaches `PutOptions.actor` as `null` (`saveMetaItem`'s
                    // #4556 default). The pass's name is on `source` above.
                    ...(request.actor ? { actor: request.actor } : {}),
                });
                const entry: StoredMigrationRow = {
                    ...base, ...servedInvalidOf(singular, item), notices: flattened, todos: flattenedTodos, outcome: 'rewritten',
                };
                // [#32369] Read back BEFORE the row is recorded rewritten: a read
                // that fails records the row failed alone (the `catch` below).
                if (judging && state === 'active' && organizationId === null && isBatchObjectType(singular)) {
                    const stored = await readActiveBatchRow(host, { type: singular, name: base.name, packageId });
                    const address = {
                        type: singular, name: base.name, packageId,
                        // The row this pass read and rewrote: an undo restores it.
                        prevVersion: typeof row.version === 'number' ? row.version : null,
                    };
                    rewrittenObjects.push({
                        type: singular, name: base.name, body: stored?.body ?? item, packageId, entry,
                        undo: async () => {
                            // ⛔ Never a delete: the row was stored before this pass.
                            if (address.prevVersion === null) {
                                throw new Error(`the row's stored version is unknown, so its rewrite cannot be restored`);
                            }
                            await undoBatchRowWrite(host, address, {
                                ...(request.actor ? { actor: request.actor } : {}),
                                source: 'migrate-stored',
                                message: `undo the rewrite of ${singular}/${base.name}: the registry refuses it (ADR-0144 D2 and D6)`,
                            });
                        },
                    });
                }
                record(entry);
            } catch (e: any) {
                // [#8333 · P13] `rows[].reason` is REPORT DATA — it rides on the
                // migration report, not on a thrown message — so no HTTP
                // boundary's 5xx withhold can reach it. Measured on
                // `origin/main`: a `sys_metadata` write failing under
                // `saveMetaItem` put `SQLITE_ERROR: no such table: sys_metadata`
                // straight onto this field.
                //
                // The authoring half is unaffected and that was checked before
                // this line changed, not assumed: every refusal this `try` can
                // receive declares 4xx — `saveMetaItem`'s spec rejection
                // (422 `INVALID_METADATA`), `SysMetadataRepository`'s
                // `ITEM_LOCKED` / `WRITABLE_PACKAGE_REQUIRED` (403 / 422) —
                // so each is still quoted verbatim and still names the fix.
                //
                // ⚠️ The old fallback was `String(e)`, which is itself a
                // disclosure (`String(err)` renders as `Error: SQLITE_ERROR:
                // …`). A stable sentence replaces it; the text goes to the log
                // below, whole.
                record({
                    ...base,
                    ...asServed,
                    notices: flattened,
                    todos: flattenedTodos,
                    outcome: 'failed',
                    reason: clientFacingFailureText(
                        e,
                        'the metadata store rejected the rewrite; the reason is in the server log',
                    ),
                });
                console.warn(
                    `[protocol.migrateStoredMetadata] rewrite failed for ${base.type}/${base.name}: ${e?.message ?? e}`,
                );
            }
        }

        // [#32369, ADR-0144 D2 and D6] The rewritten objects as ONE unit, after
        // the pass's own registrations: a rewrite the registry refuses — at its
        // registration (D6's roll-up door, only logged at the write-through) or
        // once the pass is whole (the follow door, which no registration asks)
        // — is restored to the row this pass read and reported `failed` with
        // the registry's own refusal, never `rewritten`. Judged after the loop,
        // so a row whose pair a later row of the pass completes is rewritten
        // (#29673). A restored row is what the store held before the pass; a
        // registry that refused that row too still logs it at the restore.
        for (const out of await settleBatchObjectRows(host, rewrittenObjects)) {
            const { entry } = out.row;
            entry.outcome = 'failed';
            entry.reason = clientFacingFailureText(out.refusal, 'the registry refused the rewrite')
                + (out.undoError === undefined
                    ? ' The rewrite was taken back: the row is stored as it was before this pass.'
                    : out.undoError instanceof BatchRowHealError
                        ? ' The rewrite was taken back: the row is stored as it was before this pass, but the registry '
                            + `could not be put back to it (${clientFacingFailureText(out.undoError.healError, 'heal failed')}) `
                            + 'and may serve the refused rewrite until the server restarts.'
                        : ` The rewrite could NOT be taken back (${clientFacingFailureText(out.undoError, 'undo failed')}): `
                            + 'the row is stored rewritten although the registry refuses it; correct it by hand.');
            report.rewritten--;
            report.failed++;
            console.warn(
                `[protocol.migrateStoredMetadata] the rewrite of ${entry.type}/${entry.name} was refused by the registry and `
                + `${undoOutcomeForLog(out.undoError)}: `
                + `${out.refusal.message}`,
            );
        }

        return report;
    }
}

/**
 * [#32605, epic ruling 6781691009 on #32354, ADR-0150 D3/D4/D5] THE WRITE
 * ADDRESS of a publish-mode save naming no package, for a name a DISABLED
 * package also holds: in the cells below, the address the read naming no
 * package serves, so the save writes the row the next read answers. A
 * disabled package holds nothing an address reaches, so it is never the
 * address and never named.
 *
 *  - The read's own judgment first ({@link servedAddressJudgment}, the one
 *    #32183 and #32354 gave the reads): its served holder is the address; its
 *    refusal (two or more served holders) is the save's refusal, naming only
 *    the served holders.
 *  - Otherwise, when a disabled package is among the packages the stored rows
 *    are bound to (`address.candidates`, {@link packagelessAddress}), the
 *    address is judged over the enabled bindings: one is the address, two or
 *    more are refused naming them. With none left, the row the read serves:
 *    the package-unbound row when one is stored (the save edits it, as the
 *    read serves it), else the one enabled package that ships the name (the
 *    read's content package, {@link packagelessContentPackage}).
 *  - `undefined` leaves the address to {@link packagelessAddress} and
 *    {@link packagelessHolderRefusal}: no disabled holder, or one only
 *    disabled packages hold (no served holder to take the write; that judgment
 *    refuses it naming no package).
 *
 * [#34346] Two or more ENABLED packages hold the name and the stored rows
 * are bound to a disabled package and to exactly one of them: refused naming
 * the enabled holders, as the read refuses it. The enabled binding picked
 * that one package (the save answered 200).
 *
 * Without it the save door counted the disabled holder as a holder: over no
 * stored row it wrote a package-unbound row (an environment-own item that
 * shadows both holders once the package is enabled again), over the disabled
 * package's row alone it updated that row (the read kept serving the enabled
 * holder's item, so the edit never showed), and over a row of each it refused
 * `409` naming the disabled package while the read served the enabled one.
 */
async function servedPackagelessSaveAddress(
    host: Pick<ProtocolHost, 'engine' | 'packagelessAddress' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'declinesStoredRow' | 'rethrowUnlessMetadataStoreUnprovisioned'>,
    type: string, name: string, member: string | undefined,
    address: { readonly packageId: string | null; readonly candidates: readonly string[]; readonly unbound: boolean },
    /**
     * [ADR-0150 D4, ruling 6902014292] `address` is an action's address at
     * the body's object ({@link packagelessActionKeyedAddress}): some holder
     * binds the name to another object. The read's by-name judgment and the
     * by-name content package are not asked (they key the name, not the
     * item), and with only disabled holders at the object the address is
     * theirs, as `packagelessAddress` answers a name only disabled packages
     * hold.
     */
    atObject = false,
): Promise<{ packageId: string | null } | undefined> {
    const registry = host.engine?.registry as { isPackageDisabled?: (id: string) => boolean } | undefined;
    if (typeof registry?.isPackageDisabled !== 'function') return undefined;
    const disabled = (id: string): boolean => registry.isPackageDisabled?.(id) === true;
    const judged = atObject ? undefined : await servedAddressJudgment(host, type, name, member);
    if (judged?.kind === 'served') {
        // [#44110] An own `dashboard`, `report` or `email_template` of a
        // disabled package is a holder the registry counts. Beside it the
        // served holder may store no row of its own, and the read then serves
        // the package-unbound row at that holder's address: the save edits
        // that row, and never writes the holder a new one.
        //
        // [#44110 R1] Only beside a disabled package's OWN item
        // ({@link disabledCandidateHoldsOwnItem}, {@link isNameHolderRow}).
        // The cell where two packages SHIP the name, the disabled one stores
        // its shipped item (no name holder) and a package-unbound row exists
        // is not this guard's: there the read serves the enabled shipper and
        // the save binds the row to that holder, as on `main`. Without the
        // own-item check the guard also moved that write onto the unbound row.
        const editsUnbound = address.unbound && isNameHolderType(type) && !isOwnPackageItemType(type)
            && !address.candidates.includes(judged.packageId)
            && await disabledCandidateHoldsOwnItem(host, type, name, address.candidates, disabled);
        return { packageId: editsUnbound ? null : judged.packageId };
    }
    if (judged?.kind === 'refused') {
        const served = judged.error.refusal.candidates
            .map((candidate) => (candidate as { packageId?: unknown }).packageId)
            .filter((id): id is string => typeof id === 'string');
        throw packagelessAddressAmbiguityRefusal('save', type, name, served);
    }
    if (!address.candidates.some(disabled)) return undefined;
    const enabled = address.candidates.filter((id) => !disabled(id));
    if (enabled.length > 1) throw packagelessAddressAmbiguityRefusal('save', type, name, enabled);
    // [#34346, ADR-0150 D5] …and where the rows name one enabled package but
    // two or more enabled packages hold the name (they ship it), the bare
    // read refuses naming those, so the save does too: the one row's binding
    // wrote that package's row. A package-unbound row at the address is the
    // row the write edits, as with no disabled holder.
    if (!address.unbound && !atObject) {
        const enabledHolders = enabledHoldersRefusal(registry as HolderRegistry, 'save', type, type, name, member);
        if (enabledHolders) throw enabledHolders;
    }
    if (enabled.length === 1) return { packageId: enabled[0] ?? null };
    if (address.unbound) return { packageId: null };
    if (atObject) {
        if (address.candidates.length > 1) throw packagelessAddressAmbiguityRefusal('save', type, name, address.candidates);
        return { packageId: address.candidates[0] ?? null };
    }
    const shippers = [...shippingPackageIds(host.shippedArtifactsOf(type, name, undefined, member))].filter((id) => !disabled(id));
    const content = packagelessContentPackage({ packageId: null, candidates: [] }, shippers.map((id) => ({ _packageId: id })));
    return typeof content === 'string' ? { packageId: content } : undefined;
}

/**
 * [#44110 R1] Beside the served holder, does a DISABLED candidate hold the
 * name as its OWN item — a name holder row ({@link isNameHolderRow}) — rather
 * than as its shipped item? The `editsUnbound` guard in
 * {@link servedPackagelessSaveAddress} moves the save onto the
 * package-unbound row only there. Where two packages ship the name and the
 * disabled candidate's stored row is its shipped item, the row is no name
 * holder, so the save binds the row to the served holder, as on `main`.
 */
async function disabledCandidateHoldsOwnItem(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned'>,
    type: string, name: string, candidates: readonly string[], disabled: (id: string) => boolean,
): Promise<boolean> {
    if (!candidates.some(disabled)) return false;
    let activeRows: readonly StoredOverlayRow[];
    try {
        activeRows = await host.readItemActiveRows(type, name);
    } catch (error) {
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return false;
    }
    const shippers = ownItemShippersOf(host.engine, type, name);
    return activeRows.some((row) => {
        const packageId = typeof row.package_id === 'string' ? row.package_id : undefined;
        return packageId !== undefined && disabled(packageId) && candidates.includes(packageId)
            && isNameHolderRow(host.engine, type, name, row, shippers);
    });
}

/**
 * [ADR-0150 D4, ruling 6902014292] The address of a publish-mode save of an
 * `action` naming no package, keyed `(package, objectName, name)`:
 *
 *  - `'environment'` — the ENVIRONMENT'S OWN item: the package-less address
 *    has a holder (`address.candidates`, {@link packagelessAddress}) and the
 *    one owner-key rule, {@link actionHeldOnlyOnOtherObjects}, reads the
 *    item's active rows as holding the name only on objects other than the
 *    one `item` binds. The draft save and the per-item publish read the same
 *    rule. The save writes the package-unbound row; every package's row stays.
 *    That row is one slot per name: the environment's own row bound to
 *    another object is rewritten onto `item`'s, and a holder's customization
 *    stored there is refused ({@link environmentActionSlotRefusal}), never
 *    moved.
 *  - the address over the rows at `item`'s object
 *    ({@link actionRowsBindingObjectOf}) — some holder binds the name to
 *    `item`'s object and another binds it to another object: the served
 *    step ({@link servedPackagelessSaveAddress}) judges the holders at the
 *    object first, so a disabled holder there is never answered by an enabled
 *    holder's item on another object; with no disabled holder there that
 *    judgment declines and the save falls back to the name's own served
 *    judgment.
 *  - `undefined` — the address stands, as before: every other type, a name
 *    no package's row holds, and an action every holder binds to `item`'s
 *    object.
 */
async function packagelessActionKeyedAddress(
    host: Pick<ProtocolHost, 'packagelessAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned'>,
    type: string, name: string, item: unknown,
    address: { readonly candidates: readonly string[] },
): Promise<'environment' | Awaited<ReturnType<ProtocolHost['packagelessAddress']>> | undefined> {
    if (type !== 'action' || address.candidates.length === 0) return undefined;
    let activeRows: readonly StoredOverlayRow[];
    try {
        activeRows = await host.readItemActiveRows(type, name);
    } catch (error) {
        // [#5532] An unprovisioned store holds no row; any other failure is a
        // read that did not happen, never "no holder on this object".
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        activeRows = [];
    }
    if (actionHeldOnlyOnOtherObjects(type, item, activeRows)) {
        // The one package-unbound row is the slot this save writes: a
        // holder's customization there is refused, never moved.
        const slot = activeRows.filter((row) => !isPackageBoundRow(row));
        for (const row of slot) {
            const refusal = environmentActionSlotRefusal('active', type, name, item, storedBodyOf(row.metadata), activeRows);
            if (refusal) throw refusal;
        }
        return 'environment';
    }
    const atObject = actionRowsBindingObjectOf(item, activeRows);
    const held = activeRows.filter(isPackageBoundRow);
    if (actionRowsBindingObjectOf(item, held).length === held.length) return undefined;
    return host.packagelessAddress(type, name, undefined, 'active', atObject);
}

/** A stored row's `metadata` as a body: parsed when a string, `undefined` when it does not parse. */
function storedBodyOf(metadata: unknown): unknown {
    if (typeof metadata !== 'string') return metadata ?? undefined;
    try {
        return JSON.parse(metadata) as unknown;
    } catch {
        return undefined;
    }
}

/**
 * [ADR-0150 D4, ruling 6902014292] The refusal of a write of the
 * environment's own action ({@link actionHeldOnlyOnOtherObjects}) over the one
 * package-unbound row (`active`) or draft (`draft`) of the name when that
 * stored row or draft is a holder's customization: it binds an object a
 * package's active row binds ({@link actionCustomizationHoldersOf}). The
 * environment keeps one package-unbound row and one draft per action name, so
 * the write would move that customization off the holder's object, which the
 * ruling forbids ("P's item on A is untouched"). `409 RESOURCE_CONFLICT`,
 * with no new code. `undefined` when the stored row or draft is the
 * environment's own (bound to an object no holder binds): the write rewrites
 * it onto the body's object, as a save of a name no package holds does.
 */
export function environmentActionSlotRefusal(
    state: 'active' | 'draft',
    type: string,
    name: string,
    item: unknown,
    storedBody: unknown,
    activeRows: ReadonlyArray<{ package_id?: unknown; metadata?: unknown }>,
    verb: 'save' | 'publish' | 'draft-save' = 'save',
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    const holders = actionCustomizationHoldersOf(storedBody, activeRows);
    if (holders.length === 0) return undefined;
    const where = (object: string | undefined): string => (object === undefined ? 'bound to no object' : `on object '${object}'`);
    const stored = storedBody === undefined ? 'unreadable' : where(boundObjectOf(storedBody));
    const slot = state === 'draft' ? 'draft' : 'row';
    const door = verb === 'publish' ? 'publish' : 'save';
    const mover = verb === 'draft-save' ? 'publishing this draft' : `this ${verb}`;
    const err = new Error(
        `Cannot ${door} ${type} '${name}' naming no package ${where(boundObjectOf(item))}: the environment keeps one `
        + `package-less ${slot} of this name, and the stored one (${stored}) is the customization of `
        + `${holders.map((id) => `'${id}'`).join(', ')}, so ${mover} would move it. Nothing was written. `
        + `To edit that customization, save it ${stored === 'unreadable' ? 'naming the package' : stored}; for the `
        + `environment's own ${type} ${where(boundObjectOf(item))}, `
        + `${verb === 'publish' ? 'discard this draft and save it under another name' : 'use another name'}.`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}

/**
 * [ADR-0150 D4] {@link environmentActionSlotRefusal} for a DRAFT save naming
 * no package whose draft address is the environment's own package-unbound
 * draft (`key` and `into` both `null`): the stored package-unbound draft it
 * would rewrite, then the stored package-unbound active row its per-item
 * publish would rewrite, each judged against the item's active rows.
 * `undefined` for every other type, when the body is not the environment's
 * own, and when neither is a holder's customization.
 */
async function environmentActionDraftSlotRefusal(
    host: Pick<ProtocolHost, 'getOverlayRepo' | 'readItemActiveRows'>,
    type: string, name: string, member: string | undefined, item: unknown,
): Promise<(Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined> {
    if (type !== 'action') return undefined;
    const activeRows = await host.readItemActiveRows(type, name);
    if (!actionHeldOnlyOnOtherObjects(type, item, activeRows)) return undefined;
    const repo = host.getOverlayRepo();
    const stored = await repo.get(
        { type, name, org: 'env' } as Parameters<typeof repo.get>[0],
        { state: 'draft', packageId: null, ...(member !== undefined ? { member } : {}) },
    );
    if (stored) {
        const draftRefusal = environmentActionSlotRefusal('draft', type, name, item, stored.body, activeRows);
        if (draftRefusal) return draftRefusal;
    }
    for (const row of activeRows.filter((candidate) => !isPackageBoundRow(candidate))) {
        const rowRefusal = environmentActionSlotRefusal('active', type, name, item, storedBodyOf(row.metadata), activeRows, 'draft-save');
        if (rowRefusal) return rowRefusal;
    }
    return undefined;
}

/**
 * [ADR-0150 D4] {@link environmentActionSlotRefusal} at the PER-ITEM PUBLISH
 * naming no package of the environment's own action draft: the promotion
 * writes the one package-unbound active row, so when that row is a holder's
 * customization the publish is refused, never moved. Asked where the publish
 * resolved the environment's own draft (`key` and `into` both `null`), of the
 * draft it would promote. `undefined` for every other type, with no draft, and
 * when the stored package-unbound row is the environment's own.
 */
export async function environmentActionPublishSlotRefusal(
    host: Pick<ProtocolHost, 'readItemActiveRows'>,
    type: string, name: string, draftBody: unknown,
): Promise<(Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined> {
    if (type !== 'action' || draftBody === undefined) return undefined;
    const activeRows = await host.readItemActiveRows(type, name);
    if (!actionHeldOnlyOnOtherObjects(type, draftBody, activeRows)) return undefined;
    for (const row of activeRows.filter((candidate) => !isPackageBoundRow(candidate))) {
        const refusal = environmentActionSlotRefusal('active', type, name, draftBody, storedBodyOf(row.metadata), activeRows, 'publish');
        if (refusal) return refusal;
    }
    return undefined;
}

/**
 * The writes naming no package that ask the disabled-holders judgment
 * ({@link packagelessHolderRefusal}): the save (publish and draft mode), the
 * delete and the draft discard, and [ADR-0150 D3, the 2026-11-26 note] the
 * per-item publish and the per-item rollback. Every verb but `delete` writes a
 * row, so its refusal says nothing was written.
 */
export type DisabledHoldersWriteVerb = 'save' | 'delete' | 'publish' | 'rollback';

/**
 * [ADR-0150 D3, ruling A on the disabled-only name] The refusal of a write
 * naming no package of a name every holder of which is disabled. A disabled
 * package holds no name, so the read naming no package answers the missing
 * name; the write names no package either, and points to the one way to act
 * on that package's item. `409 RESOURCE_CONFLICT`, the refusal family of
 * {@link packagelessAddressAmbiguityRefusal}, with no new code.
 */
export function disabledHoldersOnlyRefusal(
    verb: DisabledHoldersWriteVerb,
    type: string,
    name: string,
): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
    const [nothing, single] = verb !== 'delete'
        ? ['Nothing was written.', 'no row to write']
        : ['Nothing was deleted.', 'no row to remove'];
    const err = new Error(
        `Name the package this ${verb} is for, then send it again: on the REST door add ?package= with the package id, `
        + `in process pass packageId. ${nothing} ${type} '${name}' is held by no enabled package, and a ${verb} `
        + `that names none has ${single}.`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}

/**
 * [ADR-0150 D3, the 2026-11-26 note under it] The refusal of a write naming
 * no package of a name every holder of which is disabled, where a
 * PACKAGE-UNBOUND row or draft is stored for the name. That row is the
 * holder's customization (a package-less row over a held name is never a
 * second item), so it is hidden with its holder: the reads withhold it, and
 * the writes naming no package that ask {@link packagelessHolderRefusal} leave
 * it alone. The save edited it unseen, the draft save stored a draft no read
 * reaches, the delete and the draft discard removed what the next enable
 * would have served, and the per-item publish and rollback rewrote it.
 *
 * `409 RESOURCE_CONFLICT`, the refusal family of
 * {@link disabledHoldersOnlyRefusal}, with no new code, and naming no package
 * as that one does. Its remedy is the enable, never `?package=`: a write
 * naming the package addresses that package's own row, so it leaves the
 * hidden row where it is and stores a second row beside it.
 */
export function disabledHoldersCustomizationRefusal(
    verb: DisabledHoldersWriteVerb,
    type: string,
    name: string,
): Error & { code: 'RESOURCE_CONFLICT'; status: 409 } {
    const nothing = verb !== 'delete' ? 'Nothing was written.' : 'Nothing was deleted.';
    // Kept well under the 500 characters a door's client message is cut at
    // (`truncateClientMessage`), so the remedy's last sentence arrives.
    const err = new Error(
        `Enable the package that holds ${type} '${name}' first, then send this ${verb} again (GET /api/v1/packages `
        + `shows which packages are disabled; PATCH /api/v1/packages/:id/enable enables one). ${nothing} Every package `
        + `holding the name is disabled, and the row stored for it under no package is that package's customization, `
        + `hidden with it. Naming the package (?package=) does not reach that row.`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}

/**
 * [#34681, epic ruling 6781691009, #34348 ruling (b), ADR-0150 D3/D5] THE
 * ROW-HELD BASE a write naming no package takes, where the stored rows at the
 * member are bound to two or more packages: the base whose dependents' rows
 * there are bundle additions to it ({@link rowHeldBaseAddressOf}), the one
 * holder the read naming no package serves at that address (the plain read,
 * `/layers` and the execution read, since the read half of #34441 cell 2).
 * "A write resolves its address exactly as the read at the same address
 * resolves it", so the bare save (publish and draft mode), the bare delete
 * and draft discard, the bare per-item publish, and the bare history, diff
 * and rollback (through `historySlotOf`) answer as the same request naming
 * that base does, and every dependent's row stays where it is, read and
 * written at its own `?package=`.
 *
 * Asked where those doors would refuse naming two or more packages, and
 * [#35524] by the save (publish and draft mode) and the draft doors'
 * address ({@link packagelessRowHeldBaseDraftAddress}) where the rows are
 * bound to one package; answered over the item's ACTIVE rows at `member`, as
 * the read judges them:
 *
 *  - the base, when two or more packages hold a row there, none of them
 *    package-less (#33210: a package-less row beside them is a customization
 *    of no one holder, and the refusal stands), and one is the row-held base;
 *  - [#35524] the base, when one dependent holds the only row there, at a
 *    named non-canonical member the base holds no row of: the read takes the
 *    base's address there (and answers 404 until the base holds a row), so
 *    the bare save writes the base's row or draft, as the save naming the
 *    base does, and the next bare read serves it. The canonical member stays
 *    the dependent's, as the read serves it (#33210 contract review S1);
 *  - `undefined` otherwise, and the door answers as before: a type with no
 *    members (#34441 contract review M1: no bundle additions), a name a
 *    package ships, holders with no base relation, a disabled holder (the
 *    served-holder judgment's), and, of the one-holder cell, the base's own
 *    row. The bare delete, history, diff and rollback ask only with two or
 *    more holders, so at the one-holder cell they still act on the
 *    dependent's row.
 *
 * FROM (`main` 8596c80eda): each of those doors refused `409
 * RESOURCE_CONFLICT` naming the base and the dependent while the read
 * naming no package served the base's row (`200`); the diff and the rollback
 * refused the same way (measured on branch head 90d943c7f5).
 */
export async function packagelessRowHeldBaseAddress(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'packagelessAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
    member: string | undefined,
): Promise<string | undefined> {
    const singular = pluralToSingular(type);
    const registry = host.engine?.registry as { readsByPackage?: (type: string) => boolean } | undefined;
    // The judgment's own first two exclusions, asked before any row is read.
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(singular) !== true) return undefined;
    if (overlayMemberValue(singular, member) === undefined) return undefined;
    let activeRows: Awaited<ReturnType<ProtocolHost['readItemActiveRows']>>;
    try {
        activeRows = await host.readItemActiveRows(singular, name);
    } catch (error) {
        // [#5532] An unprovisioned store holds no row, so no holder.
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return undefined;
    }
    const address = await host.packagelessAddress(singular, name, member, 'active', activeRows);
    if (address.candidates.length === 0 || address.unbound) return undefined;
    const base = await rowHeldBaseAddressOf(host, singular, name, member, activeRows);
    if (base === undefined) return undefined;
    // [#35524] Two or more holders at the member: the base is one of them. One
    // holder: a dependent's addition the base holds no row of, where the read
    // takes the base's address (`rowHeldBaseAddressOf`'s S1-guarded arm).
    return address.candidates.includes(base) === address.candidates.length > 1 ? base : undefined;
}

/**
 * [#35524] Whether a non-ambiguous draft address naming no package is one the
 * row-held base's address may replace ({@link packagelessRowHeldBaseAddress}):
 * bound to a package by the active rows (`into !== null`), whatever draft it
 * names, the dependent's or [contract review S2 option (b)] the
 * package-unbound one (`key === null`). Epic ruling 6781691009, "a write
 * resolves its address exactly as the read at the same address resolves it":
 * the read naming no package takes the base's address at that member however
 * the drafts there are stored, so the draft save and the other draft doors
 * take it too. Keeping the package-unbound draft's own address there (the
 * contract review S1 option (a) this replaces) let the bare draft save adopt
 * that draft into the dependent, after which the bare draft read missed the
 * draft just saved. The one predicate the draft doors' address
 * ({@link packagelessRowHeldBaseDraftAddress}) and the draft save's follow
 * ask, so they cannot part.
 */
export function draftAddressFollowsRowHeldBase(address: { into: string | null }): boolean {
    return address.into !== null;
}

/**
 * [#35524, epic ruling 6781691009, #34348 ruling (b)] THE DRAFT ADDRESS the
 * draft doors naming no package take (the draft save, the strict draft read,
 * the per-item publish and the draft discard, through
 * `packagelessDraftAddress`), at a named non-canonical member whose active
 * rows are bound to one dependent only, where the read naming no package
 * takes the row-held base's address ({@link packagelessRowHeldBaseAddress}):
 * that base's draft, promoted into the base's row, as the same request naming
 * the base addresses it. So the draft a bare draft save writes there is the
 * draft the bare draft read, publish and discard act on, and the dependent's
 * draft is read, published and discarded at its own `?package=`.
 *
 * [#35524 contract review S2 option (b), epic ruling 6781691009] That
 * includes a PACKAGE-UNBOUND draft stored at the member (`key === null`: no
 * draft of the dependent beside it, as a bare draft save at the member writes
 * it while no package holds that member): the address is still the base's
 * (`none` until the base holds a draft there), because the read naming no
 * package takes the base's address there however the drafts are stored. So
 * the bare draft save writes the base's draft (the package-unbound draft is
 * left untouched, as the save naming the base leaves it), the bare draft read
 * reads back what it saved, the bare per-item publish promotes the base's
 * draft, and the bare draft discard with no base draft answers as the discard
 * naming the base does, naming the remaining package-unbound draft
 * (`protocol-diff-delete-load.ts`). With no base draft there, the bare draft
 * read still serves the package-unbound draft, as the draft read naming the
 * base does, while the bare publish and discard leave it stored, as the
 * requests naming the base do.
 *
 * `pending` (the draft address the stored rows give) itself otherwise: an
 * ambiguous address (the doors ask {@link packagelessRowHeldBaseAddress} for
 * it themselves, #34681), an address not bound to a package by the active
 * rows ({@link draftAddressFollowsRowHeldBase}), and every cell that judgment
 * declines.
 *
 * FROM (`main` a73edb3cd7): the bare draft save wrote the dependent's draft
 * there (or adopted a stored package-unbound draft into the dependent) and
 * the bare publish promoted it into the dependent's row, while the bare read
 * at the member answered 404 (the base's address).
 */
export async function packagelessRowHeldBaseDraftAddress(
    host: Pick<ProtocolHost, 'declinesStoredRow' | 'engine' | 'packagelessAddress' | 'readItemActiveRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
    member: string | undefined,
    pending: ReturnType<ProtocolHost['packagelessDraftAddress']>,
): Promise<Awaited<ReturnType<ProtocolHost['packagelessDraftAddress']>>> {
    const address = await pending;
    if (address.kind === 'ambiguous' || !draftAddressFollowsRowHeldBase(address)) return address;
    const base = await packagelessRowHeldBaseAddress(host, type, name, member);
    if (base === undefined) return address;
    return { kind: address.drafts.candidates.includes(base) ? 'draft' : 'none', key: base, into: base, drafts: address.drafts };
}

/**
 * [#42324, #34402 ruling A 7666203447, ADR-0150 D3, #34348] Throws the
 * refusal a save naming no package answers beside a package's OWN stored
 * item of a name another enabled package ships
 * ({@link besideOwnItemHoldersRefusal}), nothing written. Returns when there
 * is no such second holder, leaving the save's own address judgment as it was.
 */
export async function refuseBesideOwnItemHolders(
    host: OwnItemHoldersHost, requestType: string, type: string, name: string, member: string | undefined,
): Promise<void> {
    const refusal = await besideOwnItemHoldersRefusal(host, 'save', requestType, type, name, member);
    if (refusal) throw refusal;
}

type OwnItemHoldersHost = Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf' | 'readItemActiveRows' | 'declinesStoredRow' | 'rethrowUnlessMetadataStoreUnprovisioned'>;

/**
 * [#42324, #42531] The refusal a save or a per-item publish naming no package
 * answers beside a package's OWN stored item of a name another enabled package
 * ships: the holders the read and the delete naming no package count
 * ({@link ownItemHoldersRefusal}), named each, `409 RESOURCE_CONFLICT`.
 * `undefined` when there is no such second holder.
 */
export async function besideOwnItemHoldersRefusal(
    host: OwnItemHoldersHost, verb: 'save' | 'publish',
    requestType: string, type: string, name: string, member: string | undefined,
): Promise<(Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined> {
    const ownItems = await ownItemHoldersRefusal(host, type, name, member);
    if (!ownItems) return undefined;
    return packagelessAddressAmbiguityRefusal(
        verb, requestType, name,
        ownItems.refusal.candidates.flatMap((candidate) => (candidate.kind === 'package' ? [candidate.packageId] : [])),
    );
}

/**
 * [ADR-0150 D3, ruling A] Whether packages hold `(type, name)` and every one
 * of them is disabled: a registry holder, a code shipper or a stored row's
 * binding (`candidates`); a row bound to a disabled holder's customization
 * pair is that holder's. `false` for a name no package holds, and over a
 * registry without the reads.
 */
export function everyHolderDisabled(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    type: string,
    name: string,
    candidates: readonly string[],
): boolean {
    const registry = host.engine?.registry as HolderRegistry | undefined;
    if (typeof registry?.packageScopedHoldersOf !== 'function' || typeof registry.isPackageDisabled !== 'function') return false;
    const disabled = (id: string): boolean => registry.isPackageDisabled?.(id) === true;
    const known = [...new Set([
        ...(registry.packageScopedHoldersOf(type, name, null, { includeDisabledPackages: true }) ?? []),
        ...shippingPackageIds(host.shippedArtifactsOf(type, name)),
    ])];
    const installed = installedManifestsOfEngine(host.engine);
    const disabledHoldersPair = (id: string): boolean => known.some((holder) => disabled(holder) && pairsOf(holder, installed).includes(id));
    const every = [...new Set([...known, ...candidates])];
    return every.length > 0 && every.every((id) => disabled(id) || disabledHoldersPair(id));
}

/**
 * [ADR-0150 D3/D5 and red line 2] THE HOLDERS a write naming no package
 * counts before it takes its address from the stored rows' bindings
 * ({@link packagelessAddress}): the holders the read naming no package
 * counts, so the bare save (publish and draft mode), the bare delete and the
 * bare draft discard answer as the bare read does in the two states below,
 * whether or not a row is stored at the address (over none, the delete and
 * the discard are refused too, not answered the no-op receipt).
 * [ADR-0150 D3, the 2026-11-26 note] The bare per-item publish and the bare
 * per-item rollback ask the disabled-holders judgment only
 * (`arms: 'disabled-holders'`), after the ADR-0146 D11 close, so they write
 * nothing a disabled holder hides: [#37851 ruling A] its first state where
 * they write a package's own row (the publish of its own draft, the rollback
 * of its own row), its second where they write the package-unbound row,
 * stored or not.
 * Asked after {@link servedPackagelessSaveAddress} (a name an enabled and a
 * disabled package both hold) and after the rows' own refusal (two or more
 * bindings), so neither answer moves.
 *
 *  - Two or more ENABLED packages hold the name: the package-scoped
 *    resolver's own refusal (`resolveItem` naming no package, the judgment
 *    the by-name read asks before any layer), restated as the write's
 *    refusal naming those packages. The rows' bindings alone picked the one
 *    package with a row, or wrote a package-unbound row beside both.
 *  - Every package holding the name is disabled (a registry holder, a code
 *    shipper or a stored row's binding; a row bound to a disabled holder's
 *    customization pair is that holder's): {@link disabledHoldersOnlyRefusal},
 *    naming no package. The write edited the disabled package's row, or
 *    stored a row every read then withholds.
 *  - …and a package-unbound row or draft is stored for the name
 *    (`address.unbound`, or `address.customized` for a door whose own rows
 *    are another state's): that row is the disabled holder's customization,
 *    hidden with it, so the write is refused all the same, with the enable
 *    as its remedy ({@link disabledHoldersCustomizationRefusal}; the dated
 *    note under ADR-0150 D3). The bare save edited the hidden row, the bare
 *    draft save stored a draft no read reaches, and the bare delete and the
 *    bare draft discard removed what the next enable would have served.
 *  - `undefined` otherwise: no holder (a name the environment alone holds,
 *    whatever row is stored for it), one enabled holder, the environment's
 *    own item (ADR-0150 D3 (a): the row the write edits), a package-unbound
 *    row at the address of a name some ENABLED package holds (the row the
 *    read serves, or the customization of no one holder two enabled holders
 *    leave to the write), a type the registry does not read by package, or a
 *    registry without the reads.
 *
 * [#34346] With two or more ENABLED shippers and a disabled holder, the draft
 * save, the delete and the draft discard take their address from the rows, so
 * their refusal of rows bound to two or more packages is judged by
 * {@link disabledRowHoldersRefusal}, which never names the disabled package.
 *
 * [#38753] With ONE enabled holder and the rows bound to it and to a disabled
 * package, the draft save, the delete and the draft discard act at that
 * holder's address first (`soleEnabledRowHolder`), where the read serves it
 * and the publish save writes its row, so none of them reaches that refusal
 * or names the disabled package.
 */
export function packagelessHolderRefusal(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    verb: DisabledHoldersWriteVerb,
    shownType: string,
    type: string,
    name: string,
    member: string | undefined,
    address: {
        readonly candidates: readonly string[];
        readonly unbound: boolean;
        /**
         * A package-unbound row is stored for the name in a state other than
         * the one `candidates` and `unbound` were read from (the draft
         * discard's: its own rows are the drafts, and the customization may
         * be the active row). Read by the disabled-holders judgment only.
         */
        readonly customized?: boolean;
    },
    /**
     * `'disabled-holders'`: the disabled-holders judgment only, never the
     * two-enabled-holders refusal. The per-item publish and rollback ask it
     * so (ADR-0150 D3, the 2026-11-26 note); each has its own refusal of
     * two holders' rows (`packagelessAddressAmbiguityRefusal`, `historySlotOf`).
     */
    arms: 'all' | 'disabled-holders' = 'all',
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    const registry = host.engine?.registry as HolderRegistry | undefined;
    if (typeof registry?.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return undefined;
    if (typeof registry.getEnvironmentScopedItem === 'function' && registry.getEnvironmentScopedItem(type, name, member) !== undefined) {
        return undefined;
    }
    // A package-unbound row at the address leaves the ENABLED holders' answer
    // as it was (the write edits that row); only the disabled-holders
    // judgment below reads past it.
    if (arms === 'all' && verb !== 'rollback' && !address.unbound) {
        const enabledHolders = enabledHoldersRefusal(registry, verb, shownType, type, name, member);
        if (enabledHolders) return enabledHolders;
    }
    if (!everyHolderDisabled(host, type, name, address.candidates)) return undefined;
    // [ADR-0150 D3, the 2026-11-26 note] A package-unbound row of a name only
    // disabled packages hold is their customization, hidden with them: the
    // write is refused with the enable as its remedy, never `?package=`.
    return address.unbound || address.customized === true
        ? disabledHoldersCustomizationRefusal(verb, shownType, name)
        : disabledHoldersOnlyRefusal(verb, shownType, name);
}

/**
 * [#42826, ADR-0150 D3] The refusal of a draft save or draft discard naming
 * no package whose draft address is a DISABLED package's
 * ({@link packagelessDraftAddress}): the reads withhold that package's draft,
 * so the write would land on a draft nobody naming no package can see.
 * `packageId` is the package the save writes under, or the binding of the
 * draft the discard removes; `undefined` for any other address.
 *
 * Asked of EVERY type, after {@link packagelessHolderRefusal}, wherever that
 * one answered `undefined`:
 *  - a type the registry does not read by package (`view`, `action`,
 *    `position`, `translation`, `doc` and others), which it never judges;
 *  - a type it does read by package (`app`, `skill`, `dashboard` and others),
 *    where the registry holds the environment's own item beside the disabled
 *    package's published row, or an enabled package's item with no stored
 *    row: that one finds a holder to serve, but the draft address is still
 *    the disabled package's. (Beside an enabled holder the discard acts at
 *    that holder's address and never asks this, `soleEnabledRowHolder`; an
 *    item a managed package ships is refused earlier, `NOT_OVERRIDABLE`.)
 *
 * A package-unbound draft beside the disabled package's published row is
 * served by the draft read, but the save adopts it into that package, so the
 * save is refused by where the draft would be stored, and says so. A `package`
 * item is exempt, as the reads never hide one (`withheldByDisable`).
 *
 * The same family (`409 RESOURCE_CONFLICT`, the `?package=` remedy), and like
 * it names no disabled package. FROM (`main` a9696c4d): wherever this now
 * answers, the save wrote the disabled package's draft and the discard
 * removed it.
 */
export function disabledDraftAddressRefusal(
    host: Pick<ProtocolHost, 'engine'>,
    verb: 'save' | 'delete',
    shownType: string,
    name: string,
    packageId: string | null,
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    const registry = host.engine?.registry as HolderRegistry | undefined;
    if (packageId === null || pluralToSingular(shownType) === 'package' || registry?.isPackageDisabled?.(packageId) !== true) return undefined;
    const outcome = verb === 'save'
        ? `Nothing was written. A save naming no package would store the draft of ${shownType} '${name}' in a disabled package, where no read shows it until that package is enabled.`
        : `Nothing was deleted. The draft of ${shownType} '${name}' that a delete naming no package reaches belongs to a disabled package, and no read shows it until that package is enabled.`;
    const err = new Error(
        `Name the package this ${verb} is for, then send it again: on the REST door add ?package= with the package id, `
        + `in process pass packageId. ${outcome}`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}

/**
 * [#42953, ADR-0150 D3] The refusal of a publish-mode save naming no package
 * whose resolved row a disable hides, so the save would change what no read
 * shows; `undefined` for any other row. Asked of every type, after
 * {@link packagelessHolderRefusal}, which judges only the types the registry
 * reads by package and passes a name the registry also holds as the
 * environment's own item. A `package` item is exempt, as the reads never hide
 * one (`withheldByDisable`). Two rows:
 *
 *  - a DISABLED package's row (`packageId`): the `?package=` remedy, which
 *    reaches that row. FROM (`main` 9ff8a754): the save rewrote it;
 *  - the stored package-unbound row beside a disabled package's row, while
 *    every package holding the name is disabled ({@link everyHolderDisabled},
 *    {@link packagelessHolderRefusal}'s own judgment): the by-name read and
 *    the list show neither row, so the remedy is the enable, as naming the
 *    package leaves the unbound row where it is. While an enabled package
 *    holds the name, by code alone too, the read serves that row and the save
 *    edits it. An `object` is judged as its read is, by the package its
 *    registered name belongs to. FROM: the save rewrote the hidden row and
 *    answered success.
 *
 * Neither names the disabled package.
 *
 * [#44182] The rollback naming no package asks it too, of the row it would
 * restore into. That door takes `?package=` only for the types in
 * `PACKAGE_ADDRESSED_HISTORY_META_TYPES` and answers `400` for the rest
 * (`object`, `view`, `position` and others), so for those the disabled
 * package's own row has the enable as its remedy. FROM (`main` 3bcb7849): the
 * rollback rewrote the hidden row and answered success.
 */
export function disabledRowAddressRefusal(
    host: Pick<ProtocolHost, 'engine' | 'shippedArtifactsOf'>,
    verb: 'save' | 'rollback',
    shownType: string,
    type: string,
    name: string,
    packageId: string | null,
    address: { readonly candidates: readonly string[]; readonly unbound: boolean },
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    if (type === 'package') return undefined;
    const registry = host.engine?.registry as HolderRegistry | undefined;
    if (packageId === null) {
        return address.unbound && address.candidates.some((id) => registry?.isPackageDisabled?.(id) === true)
            && everyHolderDisabled(host, type, name, address.candidates)
            && (type !== 'object' || isObjectOfDisabledPackage(registry, name))
            ? disabledHoldersCustomizationRefusal(verb, shownType, name)
            : undefined;
    }
    if (registry?.isPackageDisabled?.(packageId) !== true) return undefined;
    const outcome = `Nothing was written. The row of ${shownType} '${name}' that a ${verb} naming no package `
        + `reaches belongs to a disabled package, and no read shows it until that package is enabled.`;
    const err = new Error(verb === 'rollback' && !isPackageAddressedHistoryMetaType(type)
        ? `Enable the disabled package that holds ${shownType} '${name}' first, then send this rollback again `
            + `(GET /api/v1/packages shows which packages are disabled; PATCH /api/v1/packages/:id/enable enables one). `
            + `${outcome} A rollback of this type cannot name a package.`
        : `Name the package this ${verb} is for, then send it again: on the REST door add ?package= with the package id, `
            + `in process pass packageId. ${outcome}`,
    ) as Error & { code: 'RESOURCE_CONFLICT'; status: 409 };
    err.code = 'RESOURCE_CONFLICT';
    err.status = 409;
    return err;
}

/**
 * The package-scoped resolver's own refusal of a name two or more ENABLED
 * packages hold (`resolveItem` naming no package, the judgment the by-name
 * read asks before any layer), restated as the write's refusal naming those
 * packages; `undefined` when the resolver serves the name or the registry
 * cannot judge it. A disabled package is never among them (ADR-0150 D3).
 */
function enabledHoldersRefusal(
    registry: HolderRegistry,
    verb: Exclude<DisabledHoldersWriteVerb, 'rollback'>,
    shownType: string,
    type: string,
    name: string,
    member: string | undefined,
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    if (typeof registry.resolveItem !== 'function') return undefined;
    try {
        registry.resolveItem(type, name, null, member);
    } catch (error) {
        const refusal = packageScopedRefusalOf(error);
        if (refusal === undefined) throw error;
        const held = refusal.reason === 'ambiguous-in-environment'
            ? refusal.candidates.flatMap((candidate) => (candidate.kind === 'package' ? [candidate.packageId] : []))
            : [];
        if (held.length > 1) return packagelessAddressAmbiguityRefusal(verb, shownType, name, held);
    }
    return undefined;
}

/**
 * [#34346, ADR-0150 D3/D5] The refusal a write naming no package gives where
 * the item's stored rows are bound to a disabled package and its address is
 * otherwise judged from those rows alone (the draft save's ambiguous draft
 * address, the delete's and the draft discard's rows). The holders are the
 * ones the read naming no package counts, never the disabled package:
 *
 *  - two or more ENABLED packages hold the name in the registry: the
 *    package-scoped resolver's refusal naming them
 *    ({@link enabledHoldersRefusal}), as the bare read refuses it;
 *  - else two or more enabled packages the rows are bound to: refused
 *    naming only those;
 *  - `undefined` otherwise (no row bound to a disabled package, a type the
 *    registry does not read by package, the environment's own item, or one
 *    enabled holder or none): the door answers as before.
 *
 * The refusal named the rows' bindings, the disabled package among them,
 * while the read refused naming the enabled holders.
 */
export function disabledRowHoldersRefusal(
    host: Pick<ProtocolHost, 'engine'>,
    verb: Exclude<DisabledHoldersWriteVerb, 'rollback'>,
    shownType: string,
    type: string,
    name: string,
    member: string | undefined,
    candidates: readonly string[],
): (Error & { code: 'RESOURCE_CONFLICT'; status: 409 }) | undefined {
    const registry = host.engine?.registry as HolderRegistry | undefined;
    if (typeof registry?.isPackageDisabled !== 'function') return undefined;
    if (typeof registry.readsByPackage !== 'function' || registry.readsByPackage(type) !== true) return undefined;
    const disabled = (id: string): boolean => registry.isPackageDisabled?.(id) === true;
    if (!candidates.some(disabled)) return undefined;
    if (typeof registry.getEnvironmentScopedItem === 'function' && registry.getEnvironmentScopedItem(type, name, member) !== undefined) {
        return undefined;
    }
    const enabledHolders = enabledHoldersRefusal(registry, verb, shownType, type, name, member);
    if (enabledHolders) return enabledHolders;
    const enabled = candidates.filter((id) => !disabled(id));
    return enabled.length > 1 ? packagelessAddressAmbiguityRefusal(verb, shownType, name, enabled) : undefined;
}

/** The registry reads {@link packagelessHolderRefusal} and the two refusals above ask, each optional-called. */
interface HolderRegistry {
    readsByPackage?(type: string): boolean;
    getEnvironmentScopedItem?(type: string, name: string, member?: string): unknown;
    resolveItem?(type: string, name: string, callerPackageId: null, member?: string): unknown;
    packageScopedHoldersOf?(type: string, name: string, callerPackageId?: string | null, options?: { includeDisabledPackages?: boolean }): readonly string[] | undefined;
    isPackageDisabled?(id: string): boolean;
}
