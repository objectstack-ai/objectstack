// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 8] The runtime authoring gate of `ObjectStackProtocolImplementation`
 * and the restored-body doors that run it — the plugin-registered authoring
 * gate (`runAuthoringGate`), the shared runtime authoring rules with the
 * collections, package scope and host facts they are judged against
 * (`assertRuntimeAuthoringRules`), and the restore path's body derivation,
 * writer and save-door refusal (`restoredBodyDerivation`, `restoredBodyWriter`,
 * `refuseRestoredBodyTheSaveDoorRefuses`) — moved out of `protocol.ts` whole.
 * The other class members these bodies call are reached through the host
 * below and did not move: the credential channel, the stored-collection fold,
 * the package scope and the host-fact reads belong to groups of their own
 * (the save-door refusals among them already have theirs, cut 6).
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads, made as the
 * same principal, refusing exactly where they did with the same codes and
 * messages. No module-level declaration is read by these bodies alone, so
 * none moved with them.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link AuthoringGateHost} members that method reads, plus a
 * `.call`. A method is handed over as a closure that calls it on the protocol
 * at call time, so a test double or spy set on the instance is still the one
 * the body reaches, and the moved bodies that call one another do so through
 * the protocol, exactly as before.
 *
 * The fields the bodies read, `engine`, `authoringChannel` and
 * `authoringGates`, go as GETTERS, so each read happens when the body makes
 * it: tests replace them on a constructed protocol.
 *
 * The other module-level declarations the bodies read
 * (`permissionSetOwnerBindingRefusal`, `runtimeHookWithoutBodyRefusal`) stay in
 * `protocol.ts`, where code that did not move reads them too, and are imported
 * from there: the module cycle is evaluation-safe because each is read only
 * inside a function body, never while the two modules are first evaluated.
 * `index.ts` names what it publishes from `protocol.ts` one by one, so the
 * `export` they gained for this keeps them off the published surface, and
 * nothing re-exports this module, so the published surface does not move.
 */

import type { ObjectStackProtocolImplementation } from './protocol.js';
import { permissionSetOwnerBindingRefusal, runtimeHookWithoutBodyRefusal } from './protocol.js';
import { objectBodyExtensionFieldSuffixRefusal } from './protocol-extension-field-suffix.js';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import { picklistExtensionItemRefusal } from './protocol-picklist-extension-item.js';
import { positionExtensionItemRefusal, type PositionExtensionRegistry } from './protocol-position-extension-item.js';
import { permissionExtensionItemRefusal, type PermissionExtensionRegistry } from './protocol-permission-extension-item.js';
import type { PicklistExtensionRegistry } from './protocol-picklist-extension-item.js';
import { datasourceCredentialsRefSaveRefusal } from './protocol-datasource-credentials-ref.js';
import { servedTranslationsForAdvisory } from './protocol-served-translations.js';
import { storedFlowVerdictBody } from './protocol-flow-save-replay.js';
import { withoutPlatformOrigin } from '@objectstack/metadata';
import { noPendingDraftError, runtimeJobRefusal } from './protocol-authoring-refusals.js';
import { memberOption } from './protocol-bundle-members.js';
import { evaluateRuntimeAuthoringGate, flowCallsAnotherFlow } from './runtime-authoring-gate.js';
import { unreadableFlowVariableNames } from './flow-variable-names-held.js';
import { holdsCredentialReference, platformCredentialNamesOf } from './credential-names-held.js';
import { toolRecordPublishOpenings } from './protocol-tool-record-publish-openings.js';
import { toolRecordReachOf, toolRecordUnjudged } from './protocol-tool-record-targets.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { withDisabledExtensionsFolded, withDisabledRedeclarationsFolded } from './metadata-diagnostics.js';
import { isActiveWebhookThatNeverFires } from './webhook-completeness-diagnostics.js';
import { unresolvedConnectorSteps, type ProbeAutomation } from './build-probes.js';
import type { PackagedRuleCopyRefusal, RuntimeAuthoringIssue, RuntimeAuthoringVerdict, RuntimePendingDeclarations } from './runtime-authoring-gate.js';
import { savedItemNameRefusal } from '@objectstack/metadata/view-container-name';
import { isMissingTableError } from '@objectstack/metadata/errors';
import { pluralToSingular } from '@objectstack/spec/shared';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import type { IObjectQLEngine } from '@objectstack/spec/contracts';
import { heldReadSupportIn, type RuntimePackageScope, type StoredObjectExtension } from '@objectstack/lint/runtime';
import { ownPackageExtensionFieldsOf } from './object-write-own-extensions.js';
import { fieldsServedAfterWrite } from './filter-judge-over-write.js';
import { bootTenancyPostureOf } from './external-object-scope-gaps.js';
import { objectDefaultVisibilityDoorRefusal } from './protocol-object-default-visibility-judge.js';
import { accessInForce } from './adjusted-access-definitions.js';
import { datasetReadRefusals } from './protocol-dataset-read-refusals.js';
import { heldNameCreateRefusal, type HeldNameHost } from './protocol-held-name.js';
import { permissionSetAdjustmentDoorRefusal } from './protocol-permission-set-adjustment-judge.js';
import { positionAdjustmentDoorRefusal } from './protocol-position-adjustment-judge.js';
import type { PackageClosureRegistry } from '@objectstack/metadata-core';

/**
 * The metadata types whose writes judge field names against the storage fold
 * ({@link withDisabledExtensionsFolded}). Two reasons put a type here. A
 * `view`, a `dataset`, a `report` and a `dashboard` only READ their object's
 * fields when they run and write no value into them. A `form` does write the
 * fields its sections name, and is here because it left the `view` type
 * (ADR-0159 D7) with those sections intact. A `page` is here because its blocks
 * read their object's fields as a view does, and a page naming a field a disabled
 * package adds must still save (#44030). The reason for each, and for every
 * type left out, is at the call site in {@link judgeRuntimeAuthoringRules}.
 */
const JUDGED_AGAINST_STORAGE_FOLD: ReadonlySet<string> = new Set(['view', 'form', 'dataset', 'report', 'dashboard', 'page']);

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for which members are getters.
 */
export interface AuthoringGateHost {
    anonymousElevatedFlowRefusal: ObjectStackProtocolImplementation['anonymousElevatedFlowRefusal'];
    assertRuntimeAuthoringRules: ObjectStackProtocolImplementation['assertRuntimeAuthoringRules'];
    readonly authoringChannel: ObjectStackProtocolImplementation['authoringChannel'];
    readonly authoringGates: ObjectStackProtocolImplementation['authoringGates'];
    collectBatchPendingDeclarations: ObjectStackProtocolImplementation['collectBatchPendingDeclarations'];
    credentialChannelFor: ObjectStackProtocolImplementation['credentialChannelFor'];
    defaultRecordPageSaveRefusal: ObjectStackProtocolImplementation['defaultRecordPageSaveRefusal'];
    readonly engine: ObjectStackProtocolImplementation['engine'];
    externalBindingSaveRefusal: ObjectStackProtocolImplementation['externalBindingSaveRefusal'];
    foldStoredCollection: ObjectStackProtocolImplementation['foldStoredCollection'];
    getOverlayRepo: ObjectStackProtocolImplementation['getOverlayRepo'];
    objectNamespaceObjectNameClash: ObjectStackProtocolImplementation['objectNamespaceObjectNameClash'];
    objectNamespacePrefixViolation: ObjectStackProtocolImplementation['objectNamespacePrefixViolation'];
    hierarchyResolverMounted: ObjectStackProtocolImplementation['hierarchyResolverMounted'];
    isArtifactBacked: ObjectStackProtocolImplementation['isArtifactBacked'];
    objectExtensionItemRefusal: ObjectStackProtocolImplementation['objectExtensionItemRefusal'];
    readItemActiveRows: ObjectStackProtocolImplementation['readItemActiveRows'];
    orgWallEnforced: ObjectStackProtocolImplementation['orgWallEnforced'];
    permissionSetNameCollisionRefusal: ObjectStackProtocolImplementation['permissionSetNameCollisionRefusal'];
    refuseRestoredBodyTheSaveDoorRefuses: ObjectStackProtocolImplementation['refuseRestoredBodyTheSaveDoorRefuses'];
    resolveSduiManifest: ObjectStackProtocolImplementation['resolveSduiManifest'];
    resolveWritePackageScope: ObjectStackProtocolImplementation['resolveWritePackageScope'];
    restoredBodyDerivation: ObjectStackProtocolImplementation['restoredBodyDerivation'];
    rlsMembershipResolverKeys: ObjectStackProtocolImplementation['rlsMembershipResolverKeys'];
    runAuthoringGate: ObjectStackProtocolImplementation['runAuthoringGate'];
    tenancyPostureInForce: ObjectStackProtocolImplementation['tenancyPostureInForce'];
    unknownDatasourceSaveRefusal: ObjectStackProtocolImplementation['unknownDatasourceSaveRefusal'];
    unknownGrantObjectSaveRefusal: ObjectStackProtocolImplementation['unknownGrantObjectSaveRefusal'];
    unknownPicklistBindingSaveRefusal: ObjectStackProtocolImplementation['unknownPicklistBindingSaveRefusal'];
    seedExternalIdSaveRefusal: ObjectStackProtocolImplementation['seedExternalIdSaveRefusal'];
    summaryReadSaveRefusal: ObjectStackProtocolImplementation['summaryReadSaveRefusal'];
    /**
     * [ADR-0159 card ② items 5 and 7] The save door's two `form`-type
     * refusals ({@link formTypeWriteRefusal}: the package-less list over a
     * form, and the public address clash), asked of a restored body against
     * the binding it is restored into.
     */
    formRestoreRefusal: (type: string, item: unknown, name: string, binding: string | null) => Promise<Error | undefined>;
    /** [#34776] The automation engine's sealed node-type vocabulary ({@link sealedFlowNodeTypeVocabulary}). */
    sealedFlowNodeTypeVocabulary: () => readonly string[] | undefined;
    /** [#38174] The messaging service's known channels, once the boot has settled ({@link settledNotifyChannelRoster}). */
    settledNotifyChannelRoster: () => readonly string[] | undefined;
}

/** The body of `ObjectStackProtocolImplementation#restoredBodyDerivation`; the method's docblock there is its contract. */
export function restoredBodyDerivation(
    this: Pick<AuthoringGateHost, 'credentialChannelFor'>,
    type: string): ((body: unknown) => unknown) | undefined {
    const channel = this.credentialChannelFor(type);
    return channel ? (body) => channel.strip(body) : undefined;
}

/**
 * The body of `ObjectStackProtocolImplementation#restoredBodyWriter`, and its contract.
 *
 * [#21470] What a restore passes to `repo.restoreVersion` as
 * `deriveRestoredBody`: the divergent `name` refusal FIRST, then
 * {@link restoredBodyDerivation}. A version stored before `saveMetaItem`
 * judged every type can carry a `name` that is not its row's; written back,
 * the write-through registers the row under that `name` and under none by
 * its own. `restoreVersion` calls this on the very history body it read,
 * before it reads the active row and before `put` — so a refused version
 * writes nothing, the position the credential strip already has. The
 * refusal is the save door's judge and envelope (`VALIDATION_ERROR` / 400):
 * `rollbackMetaItem` rethrows it, `revertCommit` reports it per item in
 * `failed[]`. A body that passes comes out of the strip, or byte for byte
 * where the type has no credential channel.
 *
 * [ADR-0086 D3] …and, second, the permission set's owner judge
 * ({@link permissionSetOwnerBindingRefusal}), with the same envelope: a
 * version stored before the save door judged `packageId` can carry one that
 * disagrees with the row it is restored into, and restoring it would make it
 * active with an owner nobody reads. `binding` is the active row's
 * `package_id`, which both callers read before the restore and which
 * `restoreVersion` → `put` keeps on the row it writes, so the judge and the
 * write read one binding.
 *
 * [#25278] …and, third, the save door's refusal family that runs after its
 * schema gate ({@link AuthoringGateHost.refuseRestoredBodyTheSaveDoorRefuses}), on the same
 * body and in the same position, so a refused version writes nothing.
 *
 * [ADR-0168 D3.1] …and an `object_extension` version whose default
 * visibility differs from the published row's is refused
 * ({@link objectDefaultVisibilityDoorRefusal}): only the Setup door moves it.
 *
 * [ADR-0168 D3.3] …and a `permission_extension` version that differs from the
 * published row is refused ({@link permissionSetAdjustmentDoorRefusal}): only
 * the Setup door writes an app permission set's adjustment.
 *
 * [ADR-0168 D3.2] …and a `position_extension` version that differs from the
 * published row is refused ({@link positionAdjustmentDoorRefusal}): only the
 * Setup door writes an app position's adjustment.
 *
 * @param type The canonical (singular) type the row is restored under.
 * @param name The name the row is restored under.
 * @param binding The package binding of the active row the version is restored into (`null`: none).
 * @param source The restoring door, as the history row and the audit row record it.
 */
export function restoredBodyWriter(
    this: Pick<AuthoringGateHost, 'engine' | 'formRestoreRefusal' | 'objectExtensionItemRefusal' | 'readItemActiveRows' | 'refuseRestoredBodyTheSaveDoorRefuses' | 'restoredBodyDerivation'>,
    type: string, name: string, binding: string | null, source: string): (historyBody: unknown) => Promise<unknown> {
    const derive = this.restoredBodyDerivation(type);
    return async (historyBody) => {
        const nameRefusal = savedItemNameRefusal(type, historyBody, name, 'restore');
        if (nameRefusal) throw nameRefusal;
        const ownerRefusal = permissionSetOwnerBindingRefusal(type, historyBody, name, binding, 'restore');
        if (ownerRefusal) throw ownerRefusal;
        // [ADR-0146 D3, the note of 2026-12-29] The organization customization
        // package's type gate, with the body: a translation is taken by its keys.
        const typeRefusal = organizationCustomizationTypeRefusal(this.engine, { type, name, packageId: binding, item: historyBody }, 'rollback');
        if (typeRefusal) throw typeRefusal;
        // [ADR-0146 D10, #28564] The `__c` reservation, on the same binding.
        const suffixRefusal = objectBodyExtensionFieldSuffixRefusal(type, historyBody, name, binding);
        if (suffixRefusal) throw suffixRefusal;
        // [#28574] An `object_extension` version against its address, on the same binding.
        const extensionRefusal = this.objectExtensionItemRefusal(type, historyBody, name, binding);
        if (extensionRefusal) throw extensionRefusal;
        // [ADR-0168 D3.1] …and its default visibility, which only the Setup door moves.
        const visibilityRefusal = await objectDefaultVisibilityDoorRefusal(this, { type, name, binding, next: historyBody, door: 'restore', pass: false });
        if (visibilityRefusal) throw visibilityRefusal;
        // [#39536] …and a `picklist_extension` version, against the list as it stands now.
        const picklistRefusal = picklistExtensionItemRefusal(pluralToSingular(type), {
            item: historyBody, name, binding,
            registry: (this.engine as { registry?: PicklistExtensionRegistry } | undefined)?.registry,
        });
        if (picklistRefusal) throw picklistRefusal;
        // [ADR-0168 D3.2] …and a `position_extension` version that changes the
        // published row at all, FIRST: only the Setup door writes an app
        // position's adjustment, so the restore hears that before the item
        // judge's remedies.
        const positionAdjustmentRefusal = await positionAdjustmentDoorRefusal(this, {
            type: pluralToSingular(type), name, binding, next: historyBody, door: 'restore', pass: false,
        });
        if (positionAdjustmentRefusal) throw positionAdjustmentRefusal;
        // …and a `position_extension` version, against the app's position as it stands now.
        const positionRefusal = positionExtensionItemRefusal(pluralToSingular(type), {
            item: historyBody, name, binding,
            registry: (this.engine as { registry?: PositionExtensionRegistry } | undefined)?.registry,
        });
        if (positionRefusal) throw positionRefusal;
        // [ADR-0168 D3.3] …and a `permission_extension` version that changes the
        // published row at all, FIRST: only the Setup door writes an app set's
        // adjustment, so the restore hears that before the item judge's remedies.
        const adjustmentRefusal = await permissionSetAdjustmentDoorRefusal(this, {
            type: pluralToSingular(type), name, binding, next: historyBody, door: 'restore', pass: false,
        });
        if (adjustmentRefusal) throw adjustmentRefusal;
        // …and a `permission_extension` version, against the app's set as it stands now.
        const permissionExtensionRefusal = permissionExtensionItemRefusal(pluralToSingular(type), {
            item: historyBody, name, binding,
            registry: (this.engine as { registry?: PermissionExtensionRegistry } | undefined)?.registry,
        });
        if (permissionExtensionRefusal) throw permissionExtensionRefusal;
        // [ADR-0159 card ② items 5 and 7] …and the save door's two `form`-type
        // refusals: a package-less view whose restored body would store a list
        // at the name a read-only package authors as a `form`
        // (`VALIDATION_ERROR`, 400), and a `form` version that would be left
        // open on a public address another form holds (`FORM_ADDRESS_TAKEN`,
        // 409). A rollback or a revert restoring either is refused with the
        // save door's sentence before anything is written.
        const formRefusal = await this.formRestoreRefusal(type, historyBody, name, binding);
        if (formRefusal) throw formRefusal;
        await this.refuseRestoredBodyTheSaveDoorRefuses(type, name, historyBody, binding, source);
        // [#37013] A restore is never the platform's registration: the body is
        // written without the platform's mark, read where the store reads it.
        return withoutPlatformOrigin(derive ? derive(historyBody) : historyBody);
    };
}

/** The body of `ObjectStackProtocolImplementation#refuseRestoredBodyTheSaveDoorRefuses`; the method's docblock there is its contract. */
export async function refuseRestoredBodyTheSaveDoorRefuses(
    this: Pick<AuthoringGateHost, 'anonymousElevatedFlowRefusal' | 'assertRuntimeAuthoringRules' | 'authoringChannel' | 'credentialChannelFor' | 'defaultRecordPageSaveRefusal' | 'externalBindingSaveRefusal' | 'getOverlayRepo' | 'permissionSetNameCollisionRefusal' | 'runAuthoringGate' | 'seedExternalIdSaveRefusal' | 'summaryReadSaveRefusal' | 'unknownDatasourceSaveRefusal' | 'unknownGrantObjectSaveRefusal' | 'unknownPicklistBindingSaveRefusal'>,
    type: string,
    name: string,
    body: unknown,
    binding: string | null,
    source: string,
    /** Whether this deployment schedules a stored job: a projector is registered for the type. */
    jobsScheduled: boolean,
): Promise<void> {
    const nameCollision = await this.permissionSetNameCollisionRefusal(type, name, binding, 'restore', body);
    if (nameCollision) throw nameCollision;
    const hookRefusal = runtimeHookWithoutBodyRefusal(type, body, name);
    if (hookRefusal) throw hookRefusal;
    const jobRefusal = runtimeJobRefusal(type, body, name, jobsScheduled);
    if (jobRefusal) throw jobRefusal;
    const defaultPageRefusal = await this.defaultRecordPageSaveRefusal(type, body, name, 'restored');
    if (defaultPageRefusal) throw defaultPageRefusal;
    const bindingRefusal = await this.externalBindingSaveRefusal(type, body, name);
    if (bindingRefusal) throw bindingRefusal;
    const datasourceRefusal = await this.unknownDatasourceSaveRefusal(type, body, name);
    if (datasourceRefusal) throw datasourceRefusal;
    const grantRefusal = await this.unknownGrantObjectSaveRefusal(type, body, name, undefined, undefined, 'save', undefined, binding);
    if (grantRefusal) throw grantRefusal;
    const picklistRefusal = await this.unknownPicklistBindingSaveRefusal(type, body, name);
    if (picklistRefusal) throw picklistRefusal;
    const summaryRefusal = await this.summaryReadSaveRefusal(type, body, name);
    if (summaryRefusal) throw summaryRefusal;
    const seedKeyRefusal = await this.seedExternalIdSaveRefusal(type, body, name);
    if (seedKeyRefusal) throw seedKeyRefusal;
    const repo = this.getOverlayRepo();
    const credentialsRefRefusal = await datasourceCredentialsRefSaveRefusal({
        headAt: (...a) => repo.headAt(...a), type, name, item: body,
        mode: 'publish', packageId: binding, source: undefined, door: 'restore',
    });
    if (credentialsRefRefusal) throw credentialsRefRefusal;
    const elevatedRefusal = await this.anonymousElevatedFlowRefusal(type, body, name);
    if (elevatedRefusal) throw elevatedRefusal;
    const channel = this.credentialChannelFor(type);
    await this.assertRuntimeAuthoringRules({
        type,
        name,
        state: 'active',
        // [#29696] A flow version is judged in its D2-converted spelling, as
        // both publish doors judge a stored flow draft (#29557): a history
        // body is a row at rest. Restored as stored; the credential read below
        // reads the stored version.
        body: storedFlowVerdictBody(type, body),
        source,
        packageId: binding,
        ...(channel
            ? { restoredCredentialPaths: () => channel.heldPaths({ name, state: 'active', item: body, packageId: binding }) }
            : {}),
    });
    if (this.authoringChannel !== 'package-author') {
        await this.runAuthoringGate({ type, name, state: 'active', body, packageId: binding });
    }
}

/** The body of `ObjectStackProtocolImplementation#runAuthoringGate`; the method's docblock there is its contract. */
export async function runAuthoringGate(
    this: Pick<AuthoringGateHost, 'authoringGates' | 'engine' | 'isArtifactBacked'>,
    evt: {
    type: string; name: string; state: 'draft' | 'active'; body: unknown;
    userTextLocales?: readonly (string | undefined)[]; packageId?: string | null;
}): Promise<void> {
    const singular = pluralToSingular(evt.type);
    const gate = this.authoringGates.get(singular);
    if (!gate) return;
    const artifactBacked = this.isArtifactBacked(evt.type, evt.name);
    let declaredBody: unknown;
    if (artifactBacked && typeof this.engine.registry?.getItem === 'function') {
        const alt = otherCollectionSpelling(evt.type);
        declaredBody = this.engine.registry.getItem(evt.type, evt.name)
            ?? (alt ? this.engine.registry.getItem(alt, evt.name) : undefined);
    }
    await gate({
        type: singular,
        name: evt.name,
        state: evt.state,
        body: evt.body,
        isArtifactBacked: artifactBacked,
        ...(declaredBody !== undefined ? { declaredBody } : {}),
        ...(evt.userTextLocales !== undefined
            ? { userTextLocales: evt.userTextLocales.filter((l): l is string => typeof l === 'string' && l.length > 0) }
            : {}),
        // [ADR-0150 D2, #34226] The package the write is addressed to.
        ...(typeof evt.packageId === 'string' && evt.packageId !== '' ? { packageId: evt.packageId } : {}),
    });
}

/**
 * [#33072] What an `object_extension` write's object universe leaves out: the
 * WRITTEN package's own extensions of the extended target (`options`, the
 * registry's existing `withoutExtensionsOf` fold option), on that target only
 * (`target`, the body's `extend`, else the row's name, which the item gate
 * holds equal to it). A package holds one extension per target, so the written
 * entry replaces the stored one; the gate folds the written entry in itself
 * (`objectsAsServed` in `@objectstack/lint`), so the candidate is the target as
 * it will be served after the write. The package's extensions of OTHER objects
 * are not being written and stay served. `undefined` (the ordinary fold) for
 * every other write type, and for a write naming no package or no target.
 *
 * [#33152] A package-wide draft publish (`publishPackageDrafts`) carries its
 * other extension drafts in its pending set, and the gate folds them onto
 * their targets (`foldPendingObjectExtensions`), so a draft that depends on a
 * sibling extension draft is judged against the target as the batch serves it.
 */
export function objectExtensionWriteFold(
    singularType: string,
    name: string,
    body: unknown,
    packageId: string | null | undefined,
): { options: { withoutExtensionsOf: string }; target: string } | undefined {
    if (singularType !== 'object_extension') return undefined;
    if (typeof packageId !== 'string' || packageId === '') return undefined;
    const extend = body !== null && typeof body === 'object' ? (body as { extend?: unknown }).extend : undefined;
    const target = typeof extend === 'string' && extend !== '' ? extend : name;
    if (typeof target !== 'string' || target === '') return undefined;
    return { options: { withoutExtensionsOf: packageId }, target };
}

/**
 * [#33494] The OTHER packages' published extensions of an `object_extension`
 * write's target, as the registry holds them: each `extend` contribution
 * (`getObjectContributors`) of a package other than `writtenPackage`, with its
 * package, its merge priority, its fields and patches, in the registry's order
 * (ascending priority, equal priorities in registration order). A disabled
 * package's is left out, as every served fold withholds it
 * (`isPackageDisabled`). The target as served carries their fields as plain
 * fields with no priority; the gate folds the written entry among these by
 * priority instead (`objectsAsServed` in `@objectstack/lint`, the build's own
 * fold), so it judges the definition the build judges. `[]` for a registry
 * that cannot answer (a metadata-only host, a test double): the write is then
 * judged over the target as served, as before.
 */
export function otherPackagesExtensionsOf(
    registry: unknown,
    target: string,
    writtenPackage: string,
): StoredObjectExtension[] {
    return publishedExtensionsOf(registry, target, (packageId) => packageId !== writtenPackage);
}

/**
 * [#42541] The WRITTEN package's own published extension of an
 * `object_extension` write's target: the entry the write replaces, which
 * {@link objectExtensionWriteFold} leaves out of the target. The same registry
 * read as {@link otherPackagesExtensionsOf}. `undefined` for a first
 * extension, a disabled package, or a registry that cannot answer. A package
 * holds one extension per target.
 */
export function ownPublishedExtensionOf(
    registry: unknown,
    target: string,
    writtenPackage: string,
): StoredObjectExtension | undefined {
    return publishedExtensionsOf(registry, target, (packageId) => packageId === writtenPackage)[0];
}

/** The published `extend` contributions of `target` whose package `keep` admits, a disabled package's left out. */
function publishedExtensionsOf(
    registry: unknown,
    target: string,
    keep: (packageId: string | undefined) => boolean,
): StoredObjectExtension[] {
    const reg = registry as {
        getObjectContributors?: (fqn: string) => readonly unknown[];
        isPackageDisabled?: (packageId?: string) => boolean;
    } | null | undefined;
    if (typeof reg?.getObjectContributors !== 'function') return [];
    const disabled = (packageId: string | undefined): boolean =>
        typeof reg.isPackageDisabled === 'function' && reg.isPackageDisabled(packageId) === true;
    const out: StoredObjectExtension[] = [];
    try {
        for (const contributor of reg.getObjectContributors(target)) {
            if (contributor === null || typeof contributor !== 'object') continue;
            const c = contributor as { ownership?: unknown; packageId?: unknown; priority?: unknown; definition?: unknown };
            if (c.ownership !== 'extend') continue;
            const packageId = typeof c.packageId === 'string' ? c.packageId : undefined;
            if (!keep(packageId) || disabled(packageId)) continue;
            const definition = c.definition !== null && typeof c.definition === 'object'
                ? c.definition as { fields?: unknown; fieldPatches?: unknown }
                : {};
            out.push({
                extend: target,
                ...(typeof c.priority === 'number' ? { priority: c.priority } : {}),
                fields: definition.fields,
                // [#44107] …and its display patches: at which priority a label
                // the target already serves was decided.
                ...(definition.fieldPatches !== undefined ? { fieldPatches: definition.fieldPatches } : {}),
                ...(packageId !== undefined ? { packageId } : {}),
            });
        }
    } catch {
        return [];
    }
    return out;
}

/**
 * [#33072] `served` with the entry named `target` taken from `withoutWritten`
 * (the same registry list, folded without the written package's extensions):
 * two answers of the registry's own fold, composed by name, no fold of its
 * own. Positions are kept, so every other entry is the served one, unchanged.
 * A target absent from `withoutWritten` keeps its served entry.
 */
export function withTargetFoldedWithout(
    served: readonly unknown[],
    withoutWritten: readonly unknown[],
    target: string,
): unknown[] {
    const nameOf = (o: unknown): unknown => (o !== null && typeof o === 'object' ? (o as { name?: unknown }).name : undefined);
    const replacement = withoutWritten.find((o) => nameOf(o) === target);
    if (replacement === undefined) return [...served];
    return served.map((o) => (nameOf(o) === target ? replacement : o));
}

/**
 * The members {@link judgeRuntimeAuthoringRules} reads: the host facts and
 * collections every judgement of the shared rules is made against.
 */
type RuntimeRulesHost = Pick<AuthoringGateHost, 'authoringChannel' | 'engine' | 'foldStoredCollection' | 'getOverlayRepo' | 'hierarchyResolverMounted' | 'orgWallEnforced' | 'resolveSduiManifest' | 'resolveWritePackageScope' | 'rlsMembershipResolverKeys' | 'sealedFlowNodeTypeVocabulary' | 'settledNotifyChannelRoster' | 'tenancyPostureInForce'> & {
    /**
     * [#35143] The protocol's services registry reader, read per call and
     * recorded nowhere: {@link deploymentFlowNamesOf} asks its `automation`
     * service for the flows the engine holds, and {@link bootTenancyPostureOf}
     * the services the boot reads its posture from. Optional: a host that does
     * not state it gets neither a `subflow` / `map` target judgement nor an
     * external object's scope judgement at the publish gate.
     */
    servicesRegistry?: () => (() => Map<string, any>) | undefined;
    /**
     * [cloud#5879] The platform's own skill rows, unfolded
     * ({@link platformSkillHolderRows}): read beside the served skill list on
     * an agent write, so a platform skill the list folds into a package's slot
     * still holds its name for the agent-skill check. Optional: a host that
     * does not state it judges against the served list alone.
     */
    platformSkillRows?: () => Promise<unknown[]>;
};

/** The body of `ObjectStackProtocolImplementation#assertRuntimeAuthoringRules`; the method's docblock there is its contract. */
export async function assertRuntimeAuthoringRules(
    this: RuntimeRulesHost,
    evt: Parameters<typeof judgeRuntimeAuthoringRules>[0],
): Promise<RuntimeAuthoringIssue[]> {
    const verdict = await judgeRuntimeAuthoringRules.call(this, evt);
    if (verdict.error) throw verdict.error;
    return verdict.advisories;
}

/**
 * [#26707] The judgement {@link assertRuntimeAuthoringRules} enforces, handed
 * back instead of thrown: the gate's {@link RuntimeAuthoringVerdict}, its
 * refusal (`error`) beside its advisories. The assert above is this function
 * plus the throw, so a caller that only needs to KNOW the verdict — the draft
 * read's publish verdict ({@link draftPublishVerdict}) — reads the same
 * collections, the same host facts and the same early returns as the publish
 * that enforces it, and there is no second account of either.
 */
export async function judgeRuntimeAuthoringRules(
    this: RuntimeRulesHost,
    evt: {
    type: string; name: string; state: 'draft' | 'active'; body: unknown; source?: string;
    /**
     * [#9612] The package this write belongs to (`saveMetaItem`'s
     * `packageId`, or the promoted draft row's). It decides the CLOSURE the
     * write is judged against — see {@link resolveWritePackageScope}.
     * Absent, unknown to the registry, or the `sys_metadata` overlay
     * sentinel ⇒ nothing is narrowed.
     */
    packageId?: string | null;
    /**
     * [#43823] The package binding of the ACTIVE row this write replaces, where
     * it differs from what the caller stated as `packageId`: a publish that names
     * no package promotes into the package it resolved. Read to find that row,
     * never to decide the closure. Absent, it is `packageId`.
     */
    replacesPackageId?: string | null;
    /**
     * [#10377] The declarations this write's own BATCH is publishing
     * alongside it, when the caller HAS a batch: `publishPackageDrafts`, and a
     * package copy's flow write, its copy's flow names only (#35143). Every other
     * door writes one item, so its closure is the live universe: it states none.
     *
     * Threaded rather than gathered: the batch's pending drafts are
     * `sys_metadata` rows the caller has already listed and is about to
     * consume, and re-deriving them from this side would mean guessing
     * WHICH batch a write belongs to — which is the question the caller is
     * the only one holding the answer to.
     */
    pending?: RuntimePendingDeclarations;
    /**
     * [#48246] The datasets the same install writes, and those a carried body
     * binds already (`protocol-door-requests.ts`).
     */
    plannedDatasetNames?: readonly string[];
    carriedDatasetNames?: readonly string[];
    /**
     * [#20611] How to learn the positions in `body` that this write's
     * carry-forward will fill from the stored row — the credentials the read
     * path withheld, which a body saved back after a read arrives without.
     * Stated by `saveMetaItem`, the one door whose body can arrive that way,
     * and [#20790] by the draft→active promotion for a type with a
     * write-only credential channel: the stored draft row holds what its own
     * save carried forward, but not what that save moved into the channel.
     *
     * A function, called only once the gate is known to run (after the
     * early returns below): a draft save, the package-author channel and
     * the `migrate-stored` pass pay no stored-row read for it. ⛔ It is NOT
     * wrapped in the best-effort guard the collections get: a stored-row read
     * that fails fails this save, as the carry-forward's own read does —
     * answering "nothing is stored" instead would refuse a signed flow's
     * round trip for a secret it still holds.
     */
    restoredCredentialPaths?: () => Promise<readonly string[]>;
    /**
     * [#32656] The locales the findings' user-facing sentences are composed in
     * (the write request's `userTextLocales`: the request's locale, then the
     * workspace default). Absent ⇒ `en`. Selects a language, never a verdict.
     */
    userTextLocales?: readonly (string | undefined)[];
}): Promise<RuntimeAuthoringVerdict> {
    const clean: RuntimeAuthoringVerdict = { error: null, advisories: [] };
    // [#6710] The ADR-0005 carve-out, now DECLARED instead of inferred.
    //
    // This line used to read `if (this.environmentId === undefined)
    // return;` — the carve-out keyed off a ROW-SCOPING key. #6285 measured
    // that short-circuit and found every *regular* serving path safely on
    // the gated side (`os dev` / `os start` and the standalone artifact
    // stack bind `env_local`, a cloud per-project kernel its own), and
    // concluded the only thing behind it was the
    // control-plane bootstrap kernel. That conclusion was incomplete, and
    // #6710 measured the counter-example at boot level: the CLI's
    // lightweight host-config assembler (`serve.ts`'s
    // `config.objects && !hasObjectQL` branch → `new ObjectQLPlugin()`
    // with no options) ALSO leaves `environmentId` undefined, and it
    // serves an end-user `PUT /api/v1/meta/*`. `isHostConfig` →
    // `shouldBootWithLibrary === false` is the flagship showcase's own
    // boot shape, so a self-hosted app server ran all the shared
    // `AUTHORING_RULES` on exactly nothing — and for a Studio tenant or an
    // MCP/AI author this gate is not the weakest of four doors, it is the
    // ONLY one (#4463's filing reason).
    //
    // Two topologies, one key, opposite intents: that is the definition of
    // a proxy signal, and #5086 had already retired the same proxy for the
    // code-only refusal a few hundred lines below. So the channel is now
    // stated by the assembly (`assembleMetadataProtocol` ← the plugin
    // option) rather than guessed from row scope, and the DEFAULT is the
    // gated one. An assembly that forgets to declare gets more
    // enforcement, never less — the direction matters more than the
    // mechanism, because the failure mode being designed out is precisely
    // "a new assembly variant nobody thought about".
    //
    // `environmentId` keeps its topology jobs — the ADR-0005
    // overlay-whitelist gate and the registry / provisioning postures. It
    // never stamps or filters an `environment_id` column: ADR-0005 (revised
    // 2026-05) retired that job when each environment got its own database.
    // [#7674] It no longer keys the #3050 authoring gate below either:
    // #6710 re-keyed this activation and left that one on the retired
    // proxy, which cost the ADR-0090 D11 object posture gate every
    // host-config deployment until #7674 finished the move.
    if (this.authoringChannel === 'package-author') return clean;
    if (evt.state !== 'active') {
        // [#26188] D1: no rule gates a draft. The one finding a draft does hear
        // is a hierarchy scope this runtime cannot enforce, as a warning on the
        // 2xx; it needs no collection read, so the draft keeps paying none.
        // A `migrate-stored` pass heals storage and hears nothing (see below).
        if (evt.source === 'migrate-stored') return clean;
        const hierarchyResolverMounted = this.hierarchyResolverMounted();
        return {
            error: null,
            advisories: evaluateRuntimeAuthoringGate({
                type: pluralToSingular(evt.type),
                name: evt.name,
                state: evt.state,
                body: evt.body,
                ...(hierarchyResolverMounted !== undefined ? { hierarchyResolverMounted } : {}),
                ...(evt.userTextLocales !== undefined ? { userTextLocales: evt.userTextLocales } : {}),
            }).advisories,
        };
    }
    // `os migrate meta --stored --apply` rewrites rows that ALREADY EXIST
    // into the current dialect. It is not an author publishing anything —
    // it is the platform healing its own storage — and #4463 D4 is explicit
    // that the gate blocks new writes while stored rows keep their
    // ADR-0087 path. Gating it would invert the tool: a tenant with one
    // pre-existing violation could never canonicalize that row, and the
    // migration would report `failed` while leaving the body in the OLDER
    // dialect — strictly worse than the state it was asked to improve.
    //
    // Safe as a carve-out because `source` is stated by the SERVER, never
    // forwarded from a request (see the note at the top of `saveMetaItem`):
    // no caller can spell its way past the gate. `duplicatePackage` is
    // deliberately NOT here — it mints brand-new rows under new names, and
    // a copy of a broken flow is a new broken flow.
    if (evt.source === 'migrate-stored') return clean;
    const singular = pluralToSingular(evt.type);

    // Resolution context. Best-effort: a host without a registry (a
    // metadata-only test double) still writes, it just gets the rules that
    // need no object universe. Never let context-gathering fail a write.
    //
    // [#8309] `permissions`/`books` join `objects` — the sibling
    // collections the three cross-collection security rules compare
    // against (RuntimeStackContext's own docblock carries the 38-vs-4
    // measurement). Gathered PER WRITE like `objects` always was, never
    // cached: it runs only on an `active`-state publish (D1), and a cache
    // would need invalidation across every org's overlay writes.
    // Each collection is guarded independently so a registry that can
    // answer one question still answers the others.
    //
    // [#15950] The cost sentence that stood here — "a registry map walk
    // plus one array copy of item references" — described only the FIRST
    // of the two halves below, and it was the reason the second one was
    // never taken. It now reads: a registry map walk plus one array copy,
    // PLUS one indexed `sys_metadata` read per collection, all five issued
    // together. That is a real added cost and it is paid deliberately: the
    // cheaper gather was answering with a universe the platform's own read
    // API contradicts, and a per-write snapshot that is cheap and wrong
    // refuses legitimate writes (the phantom this whole context exists to
    // prevent). It is still bounded by the number of TENANT-AUTHORED rows
    // of one type — code-package metadata lives in the registry and never
    // reaches this read — and it never runs on a draft.
    //
    // [#33072] On an `object_extension` write the extended TARGET is listed
    // without the written package's own extensions (the registry's
    // `withoutExtensionsOf` fold option, which the disable door reads too):
    // the written entry REPLACES that package's stored extension of its
    // target, so the stored one must not stay folded beneath it. Left in, a
    // republish was judged against the target as served BEFORE the write: a
    // field the write drops still resolved, and a reference the write
    // re-targets still resolved to its old target. Every other object, and
    // every other package's extensions of the target, stay as served.
    const extensionWrite = objectExtensionWriteFold(singular, evt.name, evt.body, evt.packageId);
    const listRegisteredCollection = (singularType: string, pluralType: string): unknown[] => {
        try {
            if (typeof this.engine.registry?.listItems !== 'function') return [];
            // Keyed on the singular, so the plural retry below narrows too.
            const narrow = extensionWrite !== undefined && singularType === 'object' ? extensionWrite : undefined;
            const list = (type: string): unknown[] => {
                const items = [...this.engine.registry.listItems(type)];
                if (narrow === undefined) return items;
                return withTargetFoldedWithout(
                    items,
                    [...this.engine.registry.listItems(type, undefined, narrow.options)],
                    narrow.target,
                );
            };
            const items = list(singularType);
            return items.length > 0 ? items : list(pluralType);
        } catch {
            return [];
        }
    };
    // [#15950] …and the STORED half folded on top of it. The registry is
    // only ONE of the two homes live metadata has; see
    // {@link foldStoredCollection} for the measured disagreement, and
    // [#16224] for why the fold is the read API's own merge rather than a
    // second account of it.
    const listCollection = (singularType: string, pluralType: string): Promise<unknown[]> =>
        this.foldStoredCollection(
            listRegisteredCollection(singularType, pluralType),
            singularType,
            pluralType,
            // [#33072] The stored half of the same narrowing: a target that
            // has its own stored `object` row is folded without the written
            // package's extension too. Objects only; undefined otherwise.
            extensionWrite !== undefined && singularType === 'object'
                ? { target: extensionWrite.target, withoutExtensionsOf: extensionWrite.options.withoutExtensionsOf }
                : undefined,
        );
    // Resolved together rather than in sequence: each is one indexed
    // `sys_metadata` read and they do not depend on one another, so the
    // store leg costs one round trip of latency for the whole context
    // instead of five.
    // [#38649] On a TRANSLATION write, the apps the environment serves: the
    // same registry-plus-stored read as the collections here, each app then
    // given its navigation contributions by the registry's own fold — the one
    // `GET /meta/app` applies, so an item a platform package contributes into
    // an app resolves exactly where the menu shows it. Read only when the
    // registry can list at all: a host that cannot answer states nothing, and
    // the translation rule then leaves the `apps` family unjudged rather than
    // calling every key an orphan. Every other write type pays nothing for it.
    const registry = this.engine?.registry;
    const readsServedApps = singular === 'translation' && typeof registry?.listItems === 'function';
    const servedAppOf = (app: unknown): unknown => {
        if (typeof registry?.applyNavContributions !== 'function' || app === null || typeof app !== 'object') return app;
        try {
            return registry.applyNavContributions(app);
        } catch {
            // The fold failing leaves the app as authored: its own navigation
            // still resolves, and a contributed id reads as an advisory only.
            return app;
        }
    };
    // [ADR-0109 M2 publish half, ruled A′ on objectstack#40552] On a TOOL write,
    // the live actions and flows (every package's, registry and stored rows
    // folded): with the objects above they are the packages' targets the
    // record's binding is judged against ({@link toolRecordReachOf}). Two more
    // indexed reads in this same batch, on a tool write only; every other write
    // type pays nothing for them.
    const readsToolTargets = singular === 'tool';
    // [ADR-0164 D1, point 1] On an AGENT write, every skill the deployment
    // holds (registry and stored rows folded: the platform's skills are
    // registered into the stored half at boot): the catalog the agent's
    // `skills[]` is judged against. One more indexed read, on an agent write
    // only. `complete` only when the registry could list, so a host that
    // cannot states nothing and an unknown name is not judged.
    const readsAgentSkills = singular === 'agent';
    const [restoredCredentialPaths, objects, permissions, books, datasets, flows, hooks, servedApps, toolActions, toolFlows, agentSkillRows, servedPositions] = await Promise.all([
        // [#20611] The host's half of the redaction context — positions
        // only, read from the row at rest; see the evt field.
        evt.restoredCredentialPaths?.(),
        listCollection('object', 'objects'),
        listCollection('permission', 'permissions'),
        listCollection('book', 'books'),
        // [#7529] The resolution universe validateWidgetBindings needs for a
        // dashboard publish — without it every legitimate board reads as
        // dangling (see RuntimeStackContext.datasets).
        listCollection('dataset', 'datasets'),
        // [#17063] A fifth read, `listCollection('page', 'pages')`, stood
        // here for `validateViewPageRefs`. Both it and the `type: 'page'`
        // view mount it resolved were retired under ADR-0049
        // enforce-or-remove, so no runtime-crossed rule reads `stack.pages`
        // and this publish no longer pays a `sys_metadata` round trip for a
        // collection nothing would consult.
        //
        // [#32666] The written package's live flows, on an OBJECT write: the
        // subjects `flow-update-readonly-field` judges against the object
        // (RuntimeStackContext.flows); and on a PERMISSION-SET write, whose
        // subjects `flow-decider-write-ungranted` judges against the set. Every other write type pays nothing for
        // it, and a flow write is handed none, so its findings stay positional.
        // Flows of other packages are out of scope (the ruling's own bound).
        singular === 'object' || singular === 'permission'
            ? listCollection('flow', 'flows').then((all) => itemsOfWrittenPackage(all, evt.packageId))
            : undefined,
        // [#41954] The written package's live hooks, on an OBJECT write only: a
        // hook whose condition reads through a field this write makes a
        // reference is judged against the object (RuntimeStackContext.hooks).
        singular === 'object'
            ? listCollection('hook', 'hooks').then((all) => itemsOfWrittenPackage(all, evt.packageId))
            : undefined,
        // [#38649] The served apps, on a translation write only (see above).
        readsServedApps
            ? listCollection('app', 'apps').then((all) => all.map(servedAppOf))
            : undefined,
        // [ADR-0109 M2 publish half] The packages' actions and flows, on a tool write only.
        readsToolTargets ? listCollection('action', 'actions') : undefined,
        readsToolTargets ? listCollection('flow', 'flows') : undefined,
        // [ADR-0164 D1] The deployment's skills, on an agent write only.
        // [cloud#5879] …and the platform's own rows beside them, unfolded: the
        // served list folds a package-less row into a package's slot of the
        // same name, where the run still reads the platform's skill.
        readsAgentSkills
            ? Promise.all([listCollection('skill', 'skills'), this.platformSkillRows?.() ?? []])
                .then(([served, platform]) => [...served, ...platform])
            : undefined,
        // The positions an approval names, on the two writes that read them.
        singular === 'flow' || singular === 'permission' ? listCollection('position', 'positions') : undefined,
    ]);
    // What an administrator changed in Setup on an installed app's sets and
    // positions, joined to the lists above for the one rule that asks what a
    // person may write (`flow-decider-write-ungranted`). No store read: the
    // registry holds the changes, as it does for the run. A flow write is
    // judged by the joined sets alone, since no other rule of that door reads
    // sets. A set write keeps `permissions` as listed for its other rules.
    const inForce = servedPositions !== undefined
        ? await accessInForce(registry, { permissions, positions: servedPositions }, singular === 'permission' ? { name: evt.name, packageId: evt.packageId } : undefined)
        : undefined;
    // [ADR-0150 D3] With the agent's package and the registry its closure is
    // read from, the rules judge each skill name by the rule the run resolves
    // it with — not only whether some skill carries it.
    const agentSkills = agentSkillRows !== undefined
        ? {
            skills: agentSkillRows,
            complete: typeof registry?.listItems === 'function',
            ...(registry !== undefined && registry !== null
                ? { packages: { callerPackageId: evt.packageId, registry: registry as PackageClosureRegistry } }
                : {}),
        }
        : undefined;
    // [#38649] The batch's own app drafts get the same fold, so a translation
    // published beside them judges them as they will be served.
    const pending = servedApps !== undefined && evt.pending?.apps !== undefined
        ? { ...evt.pending, apps: evt.pending.apps.map(servedAppOf) }
        : evt.pending;

    // [#9612] The closure this write is judged against. Resolved from the
    // package registry — the impure read — and handed to the pure gate as
    // an argument, the same shape `orgWallEnforced` uses below.
    const packageScope = this.resolveWritePackageScope(evt.packageId);

    // [#20158] The live engine's judge-only filter admission — the third
    // host fact of the #6285 kind, probed here and passed in so the gate
    // stays pure. OPTIONAL on `IObjectQLEngine` by ruling (#19995 C): a host
    // whose engine lacks it (a metadata-only store, a test double) passes
    // nothing and the rules skip the engine's judgement. Bound, because
    // `judgeFilter` reads the engine's own registry through `this`.
    //
    // The method itself reads the LIVE registry. [#46713] The gate states to
    // it the definitions of the objects this write changes (the batch's
    // object and extension drafts, the written object:
    // `filter-judge-over-write.ts`), each with the fields the registry will
    // serve it with once the write lands, so a row rule on an object that is
    // itself a draft is judged on that, and every other object on its live
    // definition.
    //
    // ⚠️ What stays unjudged is an object in neither: one only an organization
    // overlay row holds, or a draft this write does not carry. The field-map
    // doors answer nothing there and the schema-free doors still judge; the
    // runtime read-scope withhold (#5367) stays the backstop.
    const engineJudge: IObjectQLEngine['judgeFilter'] =
        typeof this.engine.judgeFilter === 'function'
            ? (objectName, where, options) => this.engine.judgeFilter(objectName, where, options)
            : undefined;
    // [#45489] The same engine's answer to why it does not compute a roll-up,
    // probed the same way: an object save that hides a column a roll-up reads
    // is stored, and its answer names the roll-up.
    const summaryJudge: ObjectStackProtocolImplementation['engine']['summaryReadRefusal'] =
        typeof this.engine.summaryReadRefusal === 'function'
            ? (parent, field, operations, declared) => this.engine.summaryReadRefusal!(parent, field, operations, declared)
            : undefined;

    // [#46713] …and those fields, a host fact of the same kind: the registry
    // folds this write's drafted layers among the ones it holds. Asked on the
    // two write types whose row rules are judged, and only where the write
    // changes an object.
    const servedFields = singular === 'object' || (singular === 'permission' && pending !== undefined)
        ? fieldsServedAfterWrite(this.engine, { type: singular, name: evt.name, body: evt.body, packageId: evt.packageId, pending })
        : undefined;

    // [#20312] The host's SDUI component manifest — a host fact of the
    // #6285 kind, read here per publish and passed in so the gate stays pure.
    const sduiManifest = this.resolveSduiManifest();

    // [#21476] The tenancy posture in force — a host fact of the same kind,
    // read here per publish and passed in so the gate stays pure.
    const tenancyPostureInForce = this.tenancyPostureInForce();

    // [ADR-0015 §10] The posture the next boot judges external objects by — a
    // host fact of the same kind, read here on an object write only.
    const bootTenancyPosture = singular === 'object' ? bootTenancyPostureOf(this.servicesRegistry?.()?.()) : undefined;

    // [#25234] The keys the registered membership resolver owns — a host
    // fact of the same kind, read here per publish and passed in so the
    // gate stays pure.
    const rlsMembershipResolverKeys = this.rlsMembershipResolverKeys();

    // The automation engine's node-type vocabulary, stated only once the engine
    // has sealed it — a host fact of the same kind, read here per publish, on a
    // flow write only, and passed in so the gate stays pure.
    const flowNodeTypeVocabulary = singular === 'flow' ? this.sealedFlowNodeTypeVocabulary() : undefined;

    // [#38174] The channels the deployment's messaging service knows, stated
    // only once the boot has settled — a host fact of the same kind, read here
    // per publish, on a flow write only, and passed in so the gate stays pure.
    const notifyChannelRoster = singular === 'flow' ? this.settledNotifyChannelRoster() : undefined;

    // [#35143] Every flow the deployment holds, by name, on a flow write whose
    // body calls another flow only: the universe a `subflow` / `map` call is
    // judged against, since the gate's own snapshot holds just the written
    // flow. A flow with no such call pays no read for it. `undefined` when one
    // source could not be read, and then no call is judged.
    const deploymentFlowNames = singular === 'flow' && flowCallsAnotherFlow(evt.body, evt.name)
        ? await deploymentFlowNamesOf.call(this, registeredFlowsWithDisabled(this.engine?.registry))
        : undefined;

    // The package of the live row this write replaces.
    const replacedPackageId = (evt.replacesPackageId !== undefined ? evt.replacesPackageId : evt.packageId) ?? null;

    // [#43647] On a flow write that binds a variable no `{{ }}` hole reads: the
    // names the live flow this write replaces already binds so. It was published
    // before the rule and may read them another way, so its edit stays possible.
    // Any other flow write pays no read. A read that fails fails the write.
    const heldFlowVariableNames = singular === 'flow' && unreadableFlowVariableNames(evt.body).size > 0
        ? unreadableFlowVariableNames(await liveServedBody.call(this, { type: 'flow', name: evt.name, body: evt.body, packageId: replacedPackageId }))
        : undefined;

    // On a connector or flow write that names a platform setting as its
    // credential: the names the live item this write replaces already holds, so
    // its other keys stay editable. Any other write pays no read.
    const heldCredentialNames = holdsCredentialReference(singular) && platformCredentialNamesOf(singular, evt.body).size > 0
        ? platformCredentialNamesOf(singular, await liveServedBody.call(this, { type: singular, name: evt.name, body: evt.body, packageId: replacedPackageId }))
        : undefined;

    // [#48246] The datasets this item newly binds and its reader is refused,
    // asked of the resolution the dataset doors answer by.
    const readRefusals = await datasetReadRefusals(this, {
        type: singular,
        body: evt.body,
        packageId: evt.packageId ?? null,
        batchDatasets: evt.pending?.datasets,
        planned: evt.plannedDatasetNames,
        carried: evt.carriedDatasetNames,
        liveBody: () => liveServedBody.call(this, { type: singular, name: evt.name, body: evt.body, packageId: replacedPackageId }),
    });

    // [#26188] Is a hierarchy resolver mounted — a host fact of the same kind,
    // read here per publish and passed in so the gate stays pure.
    const hierarchyResolverMounted = this.hierarchyResolverMounted();

    // [#28448] The registry's verdict on an object body's copies of packaged
    // validation rules — a host fact of the same kind, read here per publish
    // and passed in so the gate stays pure.
    const packagedRuleCopyRefusal = singular === 'object'
        ? packagedRuleCopyRefusalOf(this.engine, evt.name, evt.body)
        : undefined;

    // [#33494] On an `object_extension` write, the target's other packages'
    // published extensions with their priorities: the gate folds the written
    // entry among them as the build does (see {@link otherPackagesExtensionsOf}).
    const storedObjectExtensions = extensionWrite !== undefined
        ? otherPackagesExtensionsOf(this.engine.registry, extensionWrite.target, extensionWrite.options.withoutExtensionsOf)
        : undefined;
    // [#42541] …and the written package's own, the entry this write replaces.
    const liveObjectExtension = extensionWrite !== undefined
        ? ownPublishedExtensionOf(this.engine.registry, extensionWrite.target, extensionWrite.options.withoutExtensionsOf)
        : undefined;

    // [#33378] On an `object` write, the fields the written package's own
    // published extension of that object adds: the gate judges the body with
    // them folded on, as the build does (see {@link ownPackageExtensionFieldsOf}).
    const ownObjectExtensionFields = singular === 'object'
        ? ownPackageExtensionFieldsOf(this.engine?.registry, evt.name, evt.packageId)
        : undefined;

    // [ADR-0109 M2 publish half] The packages' targets a tool write is judged
    // against, read once and handed to both the shared rule and G-f below.
    // `undefined` for a write bound to no package, or a host that cannot list.
    const toolRecordReach = readsToolTargets
        ? toolRecordReachOf({
            packageId: evt.packageId,
            canList: typeof registry?.listItems === 'function',
            objects,
            actions: toolActions ?? [],
            flows: toolFlows ?? [],
            ...(evt.pending !== undefined
                ? { pending: { objects: evt.pending.objects, actions: evt.pending.actions, flows: evt.pending.flows } }
                : {}),
            installed: installedManifestsOfEngine(this.engine),
        })
        : undefined;

    // [#43823] On the write of an active webhook that can never fire: whether
    // the live row this write replaces is one too. It was published before the
    // rule reached this door, so editing it stays possible. Any other webhook
    // write pays no read. A read that fails fails the write.
    const replacesNeverFiringWebhook = singular === 'webhook' && isActiveWebhookThatNeverFires(evt.body)
        ? isActiveWebhookThatNeverFires(await liveBodyAt.call(this, { type: singular, name: evt.name, packageId: replacedPackageId }))
        : false;

    const judgeAgainst = (judgedObjects: unknown[], scope: RuntimePackageScope | undefined = packageScope) => evaluateRuntimeAuthoringGate({
        type: singular,
        name: evt.name,
        state: evt.state,
        body: evt.body,
        // [#34901] A `view` write, and [ADR-0159 D7] a `form` write (a form
        // left the `view` type, its sections still name the object's fields),
        // judges its field names against the STORAGE fold
        // ({@link withDisabledExtensionsFolded}), and [#44030] so does a `page`
        // write; a type {@link JUDGED_AGAINST_STORAGE_FOLD} leaves out keeps the
        // served objects.
        //
        // A `dataset`, a `report` and a `dashboard` write are judged against
        // the same fold. Like a view, each READS its object's fields at query
        // time and writes no value into them: a dataset's dimensions,
        // measures, filters and `include`, a report's runtime filter and a
        // dashboard's widget and dashboard-level filters name the field, and
        // while the package that adds it is off the analytics query over it is
        // refused, and re-enabling the package serves the field again with no
        // write. Judged against the served objects, every save of such a body
        // (a label rename) was refused as a typo for as long as the package
        // stayed off: `dataset-field-unknown` (a dimension or measure field,
        // or a duration measure's `from` / `to`),
        // `dataset-filter-field-unknown` (a dataset or measure filter key),
        // `dataset-include-unknown` (an `include` path),
        // `report-filter-field-unknown`, `widget-filter-field-unknown` and
        // `dashboard-filter-field-unknown` (a `dateRange`, `globalFilters` or
        // `filterBindings` field). Through the fold those names resolve, so
        // the rules asked only of a resolved name
        // (`dataset-field-not-included`, `widget-filter-field-not-included`,
        // `dashboard-filter-field-not-included`,
        // `dashboard-filter-field-unprovisioned`) now judge them as they do
        // with the package on. A name no contributor declares is still
        // unknown, except a leaf past a hop into an object this snapshot does
        // not carry (the disabled package's own object), which the path
        // resolver leaves unjudged, as it does for any such hop. A duration
        // measure's `from` / `to` is judged at the analytics query door as a
        // measure's `field` is. The fold's own
        // reason for leaving every other type out stands: a flow, a formula or
        // a validation rule written while the package is off would read or
        // write a value the served object does not carry.
        //
        // [#42179] The fold comes in two readings, which differ only in a field
        // the disabled package REDECLARES, and the verdict below asks both.
        objects: judgedObjects,
        permissions: singular === 'flow' && inForce !== undefined ? inForce.permissions : permissions,
        ...(singular === 'permission' && inForce !== undefined ? { permissionsInForce: inForce.permissions } : {}),
        books,
        datasets,
        ...(flows !== undefined ? { flows } : {}),
        ...(hooks !== undefined ? { hooks } : {}),
        // [#10377] The batch's own pending drafts join the
        // collections above. Absent on every non-batch door (a package copy's
        // flow write states its copy's flow names here, #35143).
        ...(pending !== undefined ? { pending } : {}),
        // [#38649] With them the translation rule judges the `apps` family.
        ...(servedApps !== undefined ? { servedApps } : {}),
        ...(inForce !== undefined ? { servedPositions: inForce.positions } : {}),
        ...(scope !== undefined ? { packageScope: scope } : {}),
        ...(summaryJudge !== undefined ? { summaryReadRefusal: summaryJudge } : {}),
        ...(readRefusals !== undefined ? { datasetReadRefusals: readRefusals } : {}),
        orgWallEnforced: this.orgWallEnforced(),
        // [#21476] The posture IN FORCE, for the public-form intake
        // advisory — a separate input from the requested one above, on
        // purpose: see `tenancyPostureInForce()`.
        ...(tenancyPostureInForce !== undefined ? { tenancyPostureInForce } : {}),
        // [ADR-0015 §10] With it the gate refuses an external object that states no organization scope.
        ...(bootTenancyPosture !== undefined ? { bootTenancyPosture } : {}),
        ...(engineJudge !== undefined ? { judgeFilter: engineJudge } : {}),
        // [#46713] With them a row rule is judged on the fields the write will leave.
        ...(servedFields !== undefined ? { servedFields } : {}),
        ...(restoredCredentialPaths !== undefined ? { restoredCredentialPaths } : {}),
        ...(evt.userTextLocales !== undefined ? { userTextLocales: evt.userTextLocales } : {}),
        // [#20312] The deployment's component manifest, read per publish;
        // with it the gate compiles an html page's source (ADR-0080 §5).
        ...(sduiManifest !== undefined ? { sduiManifest } : {}),
        // [#25234] The resolver's keys, read per publish; with them the
        // gate judges who owns each membership key.
        ...(rlsMembershipResolverKeys !== undefined ? { rlsMembershipResolverKeys } : {}),
        // With it the gate refuses a flow node no executor of this deployment runs.
        ...(flowNodeTypeVocabulary !== undefined ? { flowNodeTypeVocabulary } : {}),
        // [#38174] With it the gate refuses a notify node naming a channel no plugin registers.
        ...(notifyChannelRoster !== undefined ? { notifyChannelRoster } : {}),
        // [#35143] With it the gate refuses a subflow / map call to a flow the deployment does not hold.
        ...(deploymentFlowNames !== undefined ? { deploymentFlowNames } : {}),
        // [#43647] With it an unreadable variable name the live flow already binds is an advisory.
        ...(heldFlowVariableNames !== undefined ? { heldFlowVariableNames } : {}),
        // With it a platform name the live item already holds is an advisory.
        ...(heldCredentialNames !== undefined ? { heldCredentialNames } : {}),
        // [#26188] With it the gate refuses a hierarchy scope no resolver enforces.
        ...(hierarchyResolverMounted !== undefined ? { hierarchyResolverMounted } : {}),
        // [#28448] With it the gate refuses a rule copy that changes what the package owns.
        ...(packagedRuleCopyRefusal !== undefined ? { packagedRuleCopyRefusal } : {}),
        // [#33494] With them the extension walk folds the written entry by priority.
        ...(storedObjectExtensions !== undefined ? { storedObjectExtensions } : {}),
        // [#42541] With it a dataset already ungrouped before the write is not charged to it.
        ...(liveObjectExtension !== undefined ? { liveObjectExtension } : {}),
        // [#33378] With them an object's own formula reads its package's extension fields.
        ...(ownObjectExtensionFields !== undefined ? { ownObjectExtensionFields } : {}),
        // [ADR-0109 M2 publish half] With it the gate judges a tool record's binding against its target.
        ...(toolRecordReach !== undefined ? { toolRecordReach } : {}),
        // [ADR-0164 D1] With it the gate refuses an agent naming a skill that does not exist.
        ...(agentSkills !== undefined ? { agentSkills } : {}),
        // [#48415] The catalog a dataset write's synonyms are compared with.
        ...(singular === 'dataset' ? { servedTranslations: servedTranslationsForAdvisory(this.servicesRegistry?.()?.()) } : {}),
        // [#43823] With it the finding the live webhook already has is an advisory.
        ...(replacesNeverFiringWebhook ? { replacesNeverFiringWebhook } : {}),
        // [#48213] With it a body that holds records its database cannot hold is an advisory.
        heldReadSupport: heldReadSupportIn(this.engine, [...judgedObjects, ...(pending?.objects ?? [])]),
    });
    // [#42179] Judged first with every served field as the object serves it.
    // Refused there, and only where a disabled package redeclares a field of
    // these objects, the same body is judged once more with that package's
    // definitions: a body saved while the package was on is right by those, and
    // it must still save (a rename) while the package is off. A pass there is
    // the answer, its advisories included. Wrong by both is refused, with the
    // FIRST refusal: the one about the fields the object serves now. A body is
    // read whole by one reading or the other, never half by each.
    const foldsStorage = JUDGED_AGAINST_STORAGE_FOLD.has(singular);
    const servedObjects = foldsStorage ? withDisabledExtensionsFolded(this.engine?.registry, objects) : objects;
    const served = judgeAgainst(servedObjects);
    const redeclared = foldsStorage && served.error !== null
        ? withDisabledRedeclarationsFolded(this.engine?.registry, objects)
        : undefined;
    const asEnabled = redeclared !== undefined ? judgeAgainst(redeclared) : undefined;
    const verdict = asEnabled?.error === null ? asEnabled : served;
    // [#47982] Refused for an object outside the package: the object may be the
    // package's own draft, and the fix is then to publish it. Judged again with
    // the names of those drafts, which reword that refusal and let nothing
    // through. Only a write refused so pays the read.
    if (packageScope !== undefined && verdict.error !== null
        && (verdict.error as { issues?: readonly RuntimeAuthoringIssue[] }).issues?.some(({ rule }) => REFUSED_OUTSIDE_CLOSURE.has(rule))) {
        const ownDraftObjects = await draftObjectNamesOf.call(this, packageScope.packageId);
        if (ownDraftObjects.length > 0) return judgeAgainst(servedObjects, { ...packageScope, ownDraftObjects });
    }
    // [ADR-0109 A9 G-f] A tool write's verdict lists what the publish opens to
    // AI, from the same read; and says so when the binding was not judged.
    if (singular === 'tool') {
        const extra = [
            ...(toolRecordReach === undefined ? toolRecordUnjudged(evt.name, evt.packageId) : []),
            ...toolRecordPublishOpenings({
                name: evt.name, body: evt.body, packageId: evt.packageId,
                reach: toolRecordReach, installed: installedManifestsOfEngine(this.engine),
            }),
        ];
        if (extra.length > 0) return { ...verdict, advisories: [...verdict.advisories, ...extra] };
    }
    return verdict;
}

/** [#47982, #48266] The refusals that name a draft of the written package as what it is (`ownDraftObjectWords` in `@objectstack/lint`). */
const REFUSED_OUTSIDE_CLOSURE: ReadonlySet<string> = new Set([
    'list-view-object-outside-closure', 'form-object-outside-closure', 'page-object-outside-closure',
    'flow-trigger-unknown-object', 'flow-input-unknown-object', 'object-reference-unknown',
]);

/**
 * [#47982] The names of a package's objects that are still drafts. It only
 * words a refusal already made, so a read that fails is said at `warn` and
 * leaves the refusal as it was.
 */
async function draftObjectNamesOf(this: Pick<RuntimeRulesHost, 'getOverlayRepo'>, packageId: string): Promise<readonly string[]> {
    try {
        return (await this.getOverlayRepo().listDrafts({ type: 'object', packageId })).map((draft) => draft.name);
    } catch (error) {
        console.warn(
            `[Protocol] the runtime authoring gate could not read the draft objects of package '${packageId}': `
            + `${(error as { message?: string } | null)?.message ?? String(error)}. `
            + `The write is still refused; the refusal does not say whether the object is a draft of that package.`,
        );
        return [];
    }
}

/**
 * [#43823] [#43647] The body of the live stored row at a write address: what an
 * active write there replaces. `undefined` where there is none (a new item, a
 * draft that was never published).
 */
async function liveBodyAt(
    this: Pick<RuntimeRulesHost, 'getOverlayRepo'>,
    address: { readonly type: string; readonly name: string; readonly packageId: string | null },
): Promise<unknown> {
    const repo = this.getOverlayRepo();
    const live = await repo.get(
        { type: address.type, name: address.name, org: 'env' } as Parameters<typeof repo.get>[0],
        { state: 'active', packageId: address.packageId },
    );
    return live?.body;
}

/**
 * [#43647] The body of the live item a write replaces: its live stored row, else
 * the item the registry holds for the package that ships it (the package an
 * override declares, or the one written into).
 */
async function liveServedBody(
    this: Pick<RuntimeRulesHost, 'engine' | 'getOverlayRepo'>,
    write: { readonly type: string; readonly name: string; readonly body: unknown; readonly packageId: string | null },
): Promise<unknown> {
    const live = await liveBodyAt.call(this, { type: write.type, name: write.name, packageId: write.packageId });
    if (live !== undefined) return live;
    const overridden = (write.body as { overrides?: { package?: unknown } } | null | undefined)?.overrides?.package;
    const shippedBy = typeof overridden === 'string' ? overridden : write.packageId;
    if (!shippedBy || typeof this.engine?.registry?.getItem !== 'function') return undefined;
    const shipped = this.engine.registry.getItem(write.type, write.name, shippedBy) as { _packageId?: unknown } | undefined;
    return shipped?._packageId === shippedBy ? shipped : undefined;
}

/**
 * [#35143] Every flow the registry holds, a DISABLED package's included
 * (`includeDisabledPackages`): the served listing drops a disabled package's
 * items, and after a restart neither the stored rows nor the engine hold a
 * disabled code package's flow, so a call to it would read as a call to
 * nothing. Such a flow is held and not runnable, as a draft is, and it runs
 * again once its package is enabled. Same singular-then-plural read as the
 * gate's other registry collections; a registry that cannot list answers none.
 */
function registeredFlowsWithDisabled(registry: unknown): unknown[] {
    const listItems = (registry as { listItems?: (type: string, packageId?: string, options?: { includeDisabledPackages?: boolean }) => unknown[] } | undefined)?.listItems;
    if (typeof listItems !== 'function') return [];
    try {
        const list = (type: string): unknown[] => [...listItems.call(registry, type, undefined, { includeDisabledPackages: true })];
        const items = list('flow');
        return items.length > 0 ? items : list('flows');
    } catch {
        return [];
    }
}

/**
 * [#35143] The names of every flow this deployment holds, the universe the
 * publish gate judges a `subflow` / `map` node's `config.flowName` against
 * (`validateFlowSubflowTargets`): the registry's flows (`registered`, every
 * installed package's, a disabled package's included:
 * {@link registeredFlowsWithDisabled}), the stored flow rows of EVERY state (a
 * draft counts, so two new flows that call each other can be published one at
 * a time), and every flow the automation engine holds (a flow registered
 * straight into the engine has no metadata row). The flows of the write's
 * publish batch or package install (`pending.flows`) are added by the gate
 * ({@link evaluateRuntimeAuthoringGate}).
 *
 * Union only: every source can only make more names resolvable, never fewer.
 * `undefined`, and so no judgement, when the host cannot state one of the
 * sources: no store or no automation service, or a read that fails (said
 * once, at `warn`). Judging against a partial universe would refuse a call to
 * a flow the missing source holds.
 */
async function deploymentFlowNamesOf(
    this: Pick<RuntimeRulesHost, 'engine' | 'servicesRegistry'>,
    registered: readonly unknown[],
): Promise<readonly string[] | undefined> {
    if (typeof this.engine?.find !== 'function') return undefined;
    const engineNames = await automationFlowNames.call({ getServicesRegistry: this.servicesRegistry?.() });
    if (engineNames === undefined) return undefined;
    const names = new Set<string>(engineNames);
    for (const item of registered) {
        const name = (item as { name?: unknown } | null)?.name;
        if (typeof name === 'string' && name !== '') names.add(name);
    }
    try {
        // One read, both type spellings, projected to `name`: only the names
        // are asked, so no stored body is carried through the process for
        // them (the `STORE_MARK_FIELDS` rule, `meta-compile-cache.ts`). Every
        // state (the stored-collection fold reads `active` only). Unfiltered
        // for legacy organization rows: a name too many can only let a call
        // through, never refuse one.
        const rows = await this.engine.find('sys_metadata', {
            where: { type: { $in: ['flow', 'flows'] } },
            fields: ['name'],
            context: { isSystem: true },
        } as never);
        for (const row of (rows ?? []) as Array<{ name?: unknown }>) {
            if (typeof row?.name === 'string' && row.name !== '') names.add(row.name);
        }
    } catch (error) {
        if (!isMissingTableError(error, 'sys_metadata')) {
            console.warn(
                `[Protocol] the runtime authoring gate could not read the stored flows: `
                + `${(error as { message?: string } | null)?.message ?? String(error)}. `
                + `This write is NOT blocked; a subflow or map step's called flow is not judged for it.`,
            );
            return undefined;
        }
    }
    return [...names];
}

/**
 * [#32666] The flows, and (#41954) the hooks, of the package an object write
 * belongs to — the subjects the object write is judged against
 * (`RuntimeStackContext.flows`, `RuntimeStackContext.hooks`).
 *
 * An item belongs to the package its `_packageId` provenance names, the stamp
 * the registry and the stored-row fold both put on a package's items. An
 * object write with no package (absent, empty, or the `sys_metadata` overlay
 * sentinel) belongs to the package-less overlay, and so does an item carrying
 * none of those: the two meet there, so a tenant authoring without packages is
 * judged too. Items of any OTHER package are out of scope, by ruling.
 */
function itemsOfWrittenPackage(items: readonly unknown[], packageId: string | null | undefined): unknown[] {
    const ownerOf = (id: unknown): string | undefined =>
        typeof id === 'string' && id !== '' && id !== 'sys_metadata' ? id : undefined;
    const written = ownerOf(packageId);
    return items.filter((item) =>
        item !== null && typeof item === 'object'
        && ownerOf((item as { _packageId?: unknown })._packageId) === written);
}

/**
 * [#28448 · ADR-0029 D9.2a, 2026-10-30 note; rulings of record 6524229156
 * (letter C′) and 6545641964 (letter B)] Ask the live registry whether a tenant
 * `object` body carries a copy of a packaged validation rule that changes what
 * the package owns — `SchemaRegistry.tenantRuleCopyRefusal`. It judges against
 * the rules the served object enforces, as the registry's load report does, so
 * the save door and the load judge one way; a rule name only a switched-off
 * package ships stays reserved for it and is judged against that package's
 * rule (ruling of record 7302979086, letter B). Its refusal is reduced to the
 * fields the gate locates it with.
 *
 * `undefined` when the engine's registry carries no such predicate (a
 * metadata-only host, a test double): nothing is judged, as on the CLI.
 */
function packagedRuleCopyRefusalOf(
    engine: { registry?: unknown } | undefined,
    name: string,
    body: unknown,
): PackagedRuleCopyRefusal | null | undefined {
    const registry = engine?.registry as { tenantRuleCopyRefusal?: unknown } | null | undefined;
    if (!registry || typeof registry.tenantRuleCopyRefusal !== 'function') return undefined;
    const refusal = (registry.tenantRuleCopyRefusal as (name: string, body: unknown) => unknown)
        .call(registry, name, body) as { ruleName?: unknown; changedKeys?: unknown; message?: unknown } | null;
    if (!refusal) return null;
    return {
        ruleName: typeof refusal.ruleName === 'string' ? refusal.ruleName : '',
        changedKeys: Array.isArray(refusal.changedKeys)
            ? refusal.changedKeys.filter((key): key is string => typeof key === 'string')
            : [],
        message: typeof refusal.message === 'string' ? refusal.message : String(refusal),
    };
}

/** The members {@link draftPublishJudgement} and {@link draftPublishVerdict} read. */
type DraftVerdictHost = RuntimeRulesHost & Pick<AuthoringGateHost, 'collectBatchPendingDeclarations' | 'credentialChannelFor' | 'getOverlayRepo' | 'objectNamespaceObjectNameClash' | 'objectNamespacePrefixViolation'> & {
    /** What the held-name refusal reads (`protocol-held-name.ts`). */
    heldNameHost: () => HeldNameHost;
    /**
     * [#35256] The protocol's services registry reader, read per call and
     * recorded nowhere: {@link draftConnectorAdvisories} asks its `automation`
     * service, as {@link sealedFlowNodeTypeVocabulary} does.
     */
    servicesRegistry: () => (() => Map<string, any>) | undefined;
    /** [#43823] Where the publish of a package-unbound draft lands: the address its door resolves. */
    packagelessDraftAddress: ObjectStackProtocolImplementation['packagelessDraftAddress'];
};

/**
 * [#34818] What publishing a stored draft would answer: the refusal's issues
 * ({@link draftPublishVerdict}'s answer) and, beside them, the gate's
 * ADVISORIES — the findings a publish that passes returns on its 2xx, which the
 * console otherwise sees only after the publish, in a toast. One judgement, so
 * the two halves come from the same run of the same rules.
 *
 * [#35256] A flow draft's `advisories` also carry one member that is not the
 * gate's: the build probe's `flow_connector_action_unresolved` finding
 * ({@link draftConnectorAdvisories}), which a publish reports as a build-probe
 * finding (`PublishPackageDraftsResponse.probes.issues[]`) rather than under
 * `advisories`, and which stays a warning.
 */
export interface DraftPublishJudgement {
    refusals: RuntimeAuthoringIssue[];
    advisories: RuntimeAuthoringIssue[];
}

/** The body of `ObjectStackProtocolImplementation#draftPublishVerdict`; the method's docblock there is its contract. */
export async function draftPublishVerdict(
    this: DraftVerdictHost,
    draft: { type: string; name: string; body: unknown; packageId: string | null },
): Promise<RuntimeAuthoringIssue[]> {
    return (await draftPublishJudgement.call(this, draft)).refusals;
}

/**
 * The body of `ObjectStackProtocolImplementation#draftPublishJudgement` (#34818):
 * {@link draftPublishVerdict}'s judgement with the gate's ADVISORIES beside its
 * refusal — what a publish that passes would still say about the draft, which
 * the publish returns on its 2xx and the draft read folds into
 * `_diagnostics.warnings` (`withPublishAdvisories`), so a flow designer shows the
 * publish checks before Publish is pressed. One run of the same rules;
 * `userTextLocales` picks the language of the advisories' user sentences and
 * nothing else.
 *
 * [#35256] For a flow draft, `advisories` also carry the build probe's
 * `flow_connector_action_unresolved` finding ({@link draftConnectorAdvisories}):
 * a publish reports it as a build-probe finding
 * (`PublishPackageDraftsResponse.probes.issues[]`), never under `advisories`,
 * and it stays a warning.
 *
 * [#34766] The class method is PUBLIC: it is the publish verdict a door that
 * cannot publish answers with (the open MCP draft door's save and its draft
 * list), so its caller can tell its author what a publish would refuse before
 * a person presses Publish. Each issue keeps every member the publish 422
 * carries (`rule`, `path`, `where`, `message`, `hint`, `severity`); the draft
 * read's `_diagnostics` folds them and drops the `hint`, the next step.
 *
 * Such a door holds no stored row, so `body` may be omitted: the judgement
 * then reads the stored draft itself, at the address `packageId` (`null` = the
 * package-unbound draft) and `member` name, exactly as the draft read hands
 * the row it serves (the bytes as stored, never a served or redacted copy),
 * and an address that holds no draft is refused `404 NO_DRAFT`, the strict
 * draft read's own refusal ({@link noPendingDraftError}). Never a second
 * judgement: the same rules, on the same body, as the draft read's verdict.
 */
export async function draftPublishJudgement(
    this: DraftVerdictHost,
    draft: {
        /** [#34766] Omitted ⇒ the stored draft at (`type`, `name`, `packageId`, `member`) is read and judged. */
        type: string; name: string; body?: unknown; packageId: string | null;
        /** [#34766] The bundle member whose stored draft to read when `body` is omitted; omitted, the canonical member. */
        member?: string;
        /**
         * [#34818] The locales the advisories' user sentences are composed in
         * (`GetMetaItemRequestSchema.userTextLocales`, stated by the draft read
         * doors). Absent ⇒ `en`. Selects a language, never a verdict.
         */
        userTextLocales?: readonly (string | undefined)[];
        /**
         * [#34766] One map per pass, for a caller that judges several drafts in
         * one answer (the open MCP door's draft list): a package's closure is
         * collected on its first draft and reused for the rest, since it is a
         * function of the package alone, never of the draft judged. Absent ⇒
         * collected on this call, as before.
         */
        packageClosures?: Map<string, Promise<RuntimePendingDeclarations | undefined>>;
    },
): Promise<DraftPublishJudgement> {
    const singular = pluralToSingular(draft.type);
    // [#34766] No body handed: the stored draft at the address, as stored.
    let body = draft.body;
    if (body === undefined) {
        const repo = this.getOverlayRepo();
        const stored = await repo.get(
            { type: singular, name: draft.name, org: 'env' } as Parameters<typeof repo.get>[0],
            { state: 'draft', packageId: draft.packageId, ...memberOption(draft.member) },
        );
        if (!stored) throw noPendingDraftError(draft.type, draft.name);
        body = stored.body;
    }
    // The closure "Publish all" judges this draft against: its package's other
    // drafts, collected by the batch door's own collector from the batch door's
    // own listing. A package-unbound draft has no batch; its publish is the
    // per-item door's, which states none.
    let pending: RuntimePendingDeclarations | undefined;
    if (draft.packageId) {
        const repo = this.getOverlayRepo();
        if (typeof repo.listDrafts === 'function') {
            const packageId = draft.packageId;
            let closure = draft.packageClosures?.get(packageId);
            if (!closure) {
                closure = repo.listDrafts({ packageId }).then((drafts) => this.collectBatchPendingDeclarations(drafts));
                draft.packageClosures?.set(packageId, closure);
            }
            pending = await closure;
        }
    }
    // The promotion's restored-credential read: the stored draft holds no
    // credential the write-only channel holds, so the gate is told where one is.
    const channel = this.credentialChannelFor(singular);
    // [#29557] The body the promotion judges: a flow draft in its
    // D2-converted spelling, every other draft as stored.
    const judged = storedFlowVerdictBody(singular, body);
    // [#43823] A package-unbound draft of an item that is live in a package is
    // promoted into that package, so that row is the one it replaces. Resolved
    // only for a webhook that never fires, ([#43647]) a flow with a variable
    // name no hole reads and a connector or flow whose credential names a
    // platform setting, whose verdict turns on it.
    const turnsOnReplaced = (singular === 'webhook' && isActiveWebhookThatNeverFires(body))
        || (singular === 'flow' && unreadableFlowVariableNames(judged).size > 0)
        || platformCredentialNamesOf(singular, judged).size > 0;
    const landsAt = turnsOnReplaced && draft.packageId === null
        ? await this.packagelessDraftAddress(singular, draft.name)
        : undefined;
    const verdict = await judgeRuntimeAuthoringRules.call(this, {
        type: singular,
        name: draft.name,
        state: 'active',
        body: judged,
        packageId: draft.packageId,
        ...(landsAt !== undefined && landsAt.kind !== 'ambiguous' ? { replacesPackageId: landsAt.into } : {}),
        ...(pending !== undefined ? { pending } : {}),
        ...(channel
            ? { restoredCredentialPaths: () => channel.heldPaths({ name: draft.name, state: 'draft', item: body, packageId: draft.packageId }) }
            : {}),
        ...(draft.userTextLocales !== undefined ? { userTextLocales: draft.userTextLocales } : {}),
    });
    const issues = (verdict.error as { issues?: RuntimeAuthoringIssue[] } | null)?.issues ?? [];
    // [#27444 · ADR-0129 D2] The namespace-prefix rule is not a gate rule: the
    // doors that make an object live under a package ask it on their own
    // (the publish pre-flight, the per-item publish), so the draft verdict
    // asks the same judge, on the package the draft is staged into — the one
    // "Publish all" promotes it under — and answers its code and sentence.
    const prefixViolation = singular === 'object'
        ? this.objectNamespacePrefixViolation(draft.name, draft.packageId)
        : null;
    // [ADR-0150 D6, child K] …and the namespace/object-name verdict the same
    // promotion doors refuse on, told the same way.
    const nameClash = singular === 'object'
        ? this.objectNamespaceObjectNameClash(draft.name, draft.packageId)
        : null;
    const told: RuntimeAuthoringIssue[] = [];
    if (prefixViolation) {
        told.push({
            rule: 'NAMESPACE_PREFIX',
            path: 'name',
            where: `object "${draft.name}"`,
            message: prefixViolation,
            hint: prefixViolation,
            severity: 'error',
        });
    }
    if (nameClash) {
        told.push({
            rule: 'NAMESPACE_CONFLICT',
            path: 'name',
            where: `object "${draft.name}"`,
            message: nameClash,
            hint: nameClash,
            severity: 'error',
        });
    }
    // …and the refusal of a create whose name stored assignments still carry,
    // which both publish doors ask (`protocol-held-name.ts`): the author reads
    // it on the draft, not first at Publish.
    const heldName = await heldNameCreateRefusal(this.heldNameHost(), singular, draft.name, draft.packageId);
    if (heldName) {
        told.push({
            rule: heldName.code,
            path: 'name',
            where: `${singular} "${draft.name}"`,
            message: heldName.message,
            hint: heldName.message,
            severity: 'error',
        });
    }
    const connectorAdvisories = singular === 'flow'
        ? draftConnectorAdvisories(this, draft.name, judged, draft.packageId, draft.userTextLocales)
        : [];
    return {
        refusals: told.length > 0 ? [...told, ...issues] : issues,
        advisories: connectorAdvisories.length > 0 ? [...verdict.advisories, ...connectorAdvisories] : verdict.advisories,
    };
}

/**
 * [#35256] What the publish's build probe `flow_connector_action_unresolved`
 * will report for this flow draft, said on the draft verdict first: one
 * ADVISORY per `connector_action` step no connector this environment serves
 * can dispatch, in the gate-issue shape Studio's draft read and the MCP draft
 * tools read (`verdict.advisories`). Never a refusal: the probe never fails a
 * publish, so the draft verdict does not either.
 *
 * One judgement, {@link unresolvedConnectorSteps}, the probe's own: the same
 * lookups for the draft's package, the same `message`, the probe's `fix` as
 * the `hint` and its user sentence in the read's locales; the rule id is the
 * probe's code. Only the draft door asks it: the publish's gate
 * (`assertRuntimeAuthoringRules`) does not, since its probe reports it. The
 * lookups are in-memory registry reads with no storage read, so a draft list
 * judging many drafts pays no per-pass cache. No automation service, or one
 * without the lookups, judges nothing, as the probe does.
 */
function draftConnectorAdvisories(
    host: Pick<DraftVerdictHost, 'servicesRegistry'>,
    name: string,
    body: unknown,
    packageId: string | null,
    userTextLocales: readonly (string | undefined)[] | undefined,
): RuntimeAuthoringIssue[] {
    let automation: unknown;
    try {
        automation = host.servicesRegistry()?.().get('automation');
    } catch {
        return [];
    }
    if (!automation || typeof (automation as ProbeAutomation).resolveConnectorAction !== 'function') return [];
    return unresolvedConnectorSteps(name, body, automation as ProbeAutomation, packageId, userTextLocales ?? [])
        .map((step) => ({
            rule: 'flow_connector_action_unresolved',
            // A flow write is the sole member of its snapshot collection, so `flows[0]` IS this draft.
            path: `flows[0].${step.path}.connectorConfig`,
            where: `flow "${name}" · node "${step.nodeId}"`,
            message: step.message,
            hint: step.fix,
            severity: 'warning' as const,
            userMessage: step.userMessage,
        }));
}

/**
 * [#35143] The names of every flow the automation engine holds
 * (`IAutomationService.listFlows`), read per publish and recorded nowhere.
 * `undefined` when no automation service is registered (no flow runs here at
 * all) or its read fails; then no `subflow` / `map` call is judged.
 */
async function automationFlowNames(
    this: { readonly getServicesRegistry?: () => Map<string, any> },
): Promise<readonly string[] | undefined> {
    let automation: unknown;
    try {
        automation = this.getServicesRegistry?.().get('automation');
    } catch {
        return undefined;
    }
    const list = (automation as { listFlows?: () => unknown } | undefined)?.listFlows;
    if (typeof list !== 'function') return undefined;
    let names: unknown;
    try {
        names = await list.call(automation);
    } catch (error) {
        console.warn(
            `[Protocol] the runtime authoring gate could not list the automation engine's flows: `
            + `${(error as { message?: string } | null)?.message ?? String(error)}. `
            + `This write is NOT blocked; a subflow or map step's called flow is not judged for it.`,
        );
        return undefined;
    }
    return Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : undefined;
}

/**
 * [#34776] The node types the registered automation engine runs, read through
 * its `getSealedNodeTypeVocabulary()`: the input the runtime publish gate
 * refuses a flow node no executor runs with (`flow-node-type-no-executor`).
 *
 * Read per write, as the posture probes read their services, and recorded
 * nowhere. `undefined` (the CLI's reading, under which no node type is judged)
 * when the host has no registry, no automation service, or an engine that has
 * not sealed its vocabulary yet: before the seal a plugin may still contribute
 * a type, so "no executor" is not a verdict anyone may act on (AGENTS.md
 * "Startup registry reads").
 */
export function sealedFlowNodeTypeVocabulary(
    this: { readonly getServicesRegistry?: () => Map<string, any> },
): readonly string[] | undefined {
    let automation: unknown;
    try {
        automation = this.getServicesRegistry?.().get('automation');
    } catch {
        return undefined;
    }
    const read = (automation as { getSealedNodeTypeVocabulary?: () => unknown } | undefined)?.getSealedNodeTypeVocabulary;
    if (typeof read !== 'function') return undefined;
    let vocabulary: unknown;
    try {
        vocabulary = read.call(automation);
    } catch {
        return undefined;
    }
    return Array.isArray(vocabulary) && vocabulary.length > 0 && vocabulary.every((t) => typeof t === 'string')
        ? (vocabulary as readonly string[])
        : undefined;
}

/**
 * [#38174, ruling 6810493176 B] The channels the deployment's messaging
 * service knows (`getKnownChannels()`), read per write: the roster the runtime
 * publish gate refuses a `notify` node naming any other channel against
 * (`flow-notify-channel-unregistered`), the predicate the `/automation`
 * definition doors ask too.
 *
 * Stated only once the boot has SETTLED, because plugins register channels
 * while it runs (the messaging plugin registers `email`, `sms` and `push` from
 * its own `kernel:ready` handler), and "no plugin registers it" read earlier is
 * a verdict the boot can contradict (AGENTS.md "Startup registry reads"). The
 * settled signal is the automation engine's sealed node-type vocabulary
 * ({@link sealedFlowNodeTypeVocabulary}): it is sealed at `kernel:bootstrapped`,
 * which the kernel raises only after every `kernel:ready` handler has run, and
 * a deployment with no automation engine runs no `notify` node at all.
 *
 * `undefined` (nothing judged) when the boot has not settled, when there is no
 * messaging service or it cannot list its channels, or when the list is not a
 * list of `{ id: string }`: an unreadable registry gives no verdict, as at the
 * `/automation` doors.
 */
export function settledNotifyChannelRoster(
    this: { readonly getServicesRegistry?: () => Map<string, any> },
): readonly string[] | undefined {
    if (sealedFlowNodeTypeVocabulary.call(this) === undefined) return undefined;
    let messaging: unknown;
    try {
        messaging = this.getServicesRegistry?.().get('messaging');
    } catch {
        return undefined;
    }
    const read = (messaging as { getKnownChannels?: () => unknown } | undefined)?.getKnownChannels;
    if (typeof read !== 'function') return undefined;
    let listed: unknown;
    try {
        listed = read.call(messaging);
    } catch {
        return undefined;
    }
    if (!Array.isArray(listed)) return undefined;
    const isChannel = (entry: unknown): entry is { id: string } =>
        !!entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string';
    if (!listed.every(isChannel)) return undefined;
    return listed.map((entry) => entry.id);
}
