// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 10] The served lock state and the stored-row decline of
 * `ObjectStackProtocolImplementation` — the read envelope's lock derivation
 * (`servedLockState`), the shipped-flow-name predicate and its registry half
 * (`isShippedFlowName`, `isStoredFlowEntryOfShippedName`), the one by-name
 * decision the active reads take before they serve a stored row
 * (`declinesStoredRow`), its sealed-overlay limb (`isUnservedSealedOverlay`)
 * and its registry half (`isStoredEntryOfDeclinedName`) — moved out of
 * `protocol.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads, in the same
 * order, throwing exactly where they did with the same message.
 *
 * Edited since: [#28412, ADR-0146 D9 item 1] `declinesStoredRow` takes the
 * stored row it judges, and does not decline a shipped flow name's row that
 * the one served-override predicate (`isServedOverrideRowOf`) admits for the
 * shipping package — its declared `.custom` override, the packaged flow.
 * [#30065] The same admission holds for an `action` name's declared
 * override (ADR-0146 D9's `action` paragraph). Unlike the sealed row-served
 * types, an action's override row keeps its bare registry entry, as a flow's
 * does: the object read's `actions`, the run doors' first rung and the
 * authored-action handler resync read the registry, not the row.
 * [#41347] `servedLockState` takes the stored row the read found at its
 * address, so `deletable` is the verdict the delete door gives that row.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link LockStateHost} members that method reads, plus a
 * `.call`. A method is handed over as a closure that calls it on the protocol
 * at call time, so a test double or spy set on the instance is still the one
 * the body reaches, and the moved bodies that call one another do so through
 * the protocol, exactly as before. Every other reader of these six methods
 * keeps calling the class method, the REST and runtime published doors among
 * them.
 *
 * Two bodies read a field, `engine` (the registry the customization pair
 * lookup and the own-item predicate read). `declinesStoredRow` gets it as a
 * getter; `servedLockState`, which reads it at most once inside its call,
 * gets the value the call starts with. The field is assigned only in the
 * constructor, so the two hand-overs read the same engine.
 *
 * The one module-level declaration of `protocol.ts` the bodies read,
 * `canonicalMetaType`, stays there, where code that did not move reads it too,
 * and is imported from there: the module cycle is evaluation-safe because it
 * is read only inside a function body, never while the two modules are first
 * evaluated. Everything else is imported from the module `protocol.ts`
 * imports it from. Nothing re-exports this module, so the published surface
 * does not move.
 */

import type { ObjectStackProtocolImplementation } from './protocol.js';
import { canonicalMetaType } from './protocol.js';
import { storedRowDocument, type ItemLock } from './item-lock.js';
import { isOriginGatedType } from './packaged-base-regime.js';
import { isServedOverrideRowOf, type ServedOverrideRow } from './served-override.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { isOwnPackageItemRow } from './protocol-own-package-item.js';
import { packageSourceFilesOf } from './package-source-files.js';
import { PERMISSION_SET_ADJUSTMENT_LOCK_REASON, isSetupOnlyPermissionSetAdjustmentType } from './protocol-permission-set-adjustment-judge.js';
import { POSITION_ADJUSTMENT_LOCK_REASON, isSetupOnlyPositionAdjustmentType } from './protocol-position-adjustment-judge.js';
import { shippingPackageIds } from './protocol-environment-rows.js';
import { boundPackageOf, servesSealedOverrideRow } from './protocol-package-bindings.js';
import { isCodeArtifactBody } from '@objectstack/metadata-core';
import { boundObjectOf } from '@objectstack/metadata/stored-item-package';
import { pluralToSingular } from '@objectstack/spec/shared';
import {
    extractProtection,
    evaluateLockForWrite,
    evaluateLockForDelete,
    MetadataLockSchema,
} from '@objectstack/spec/kernel';
import type { resolveLockState } from '@objectstack/spec/kernel';

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 */
export interface LockStateHost {
    readonly engine: ObjectStackProtocolImplementation['engine'];
    declinesStoredRow: ObjectStackProtocolImplementation['declinesStoredRow'];
    isDeclaredCodeDatasource: ObjectStackProtocolImplementation['isDeclaredCodeDatasource'];
    isSealedManagedItem: ObjectStackProtocolImplementation['isSealedManagedItem'];
    isShippedFlowName: ObjectStackProtocolImplementation['isShippedFlowName'];
    isUnservedSealedOverlay: ObjectStackProtocolImplementation['isUnservedSealedOverlay'];
    packagedArtifactOwner: ObjectStackProtocolImplementation['packagedArtifactOwner'];
    packagedBaseRefusal: ObjectStackProtocolImplementation['packagedBaseRefusal'];
    shippedArtifactsOf: ObjectStackProtocolImplementation['shippedArtifactsOf'];
}

/** The body of `ObjectStackProtocolImplementation#servedLockState`; the method's docblock there is its contract. */
export function servedLockState(
    this: Pick<LockStateHost, 'engine' | 'packagedBaseRefusal'>,
    type: string,
    name: string,
    document: unknown,
    artifactBacked: boolean,
    itemLock: ItemLock,
    storedRowServed = false,
    readPackageId?: string | null,
    addressRow?: { package_id?: unknown; metadata?: unknown } | null,
): ReturnType<typeof resolveLockState> {
    const { provenance, packageId, packageVersion } = extractProtection(document);
    // [ADR-0150 D2, #34402 ruling A] The write doors judge a write by the
    // package it is addressed to: a package's own item of a name a package it
    // has no claim on ships is saved and removed at that package's address.
    // So the face of a read at a package's address reports the verdicts a
    // save and a delete addressed to that package get; a read naming no
    // package reports the name-wide verdicts, as before.
    const address = typeof readPackageId === 'string' && readPackageId !== '' ? { packageId: readPackageId } : {};
    // [ADR-0168 D3.3] An app permission set's adjustment: every generic door
    // refuses a change of the row, so the read says so, with Setup as the
    // reason (`protocol-permission-set-adjustment-judge.ts`).
    // [ADR-0168 D3.2] …and an app position's adjustment, the same way
    // (`protocol-position-adjustment-judge.ts`).
    const setupOnlyReason = isSetupOnlyPermissionSetAdjustmentType(canonicalMetaType(type))
        ? PERMISSION_SET_ADJUSTMENT_LOCK_REASON
        : isSetupOnlyPositionAdjustmentType(canonicalMetaType(type)) ? POSITION_ADJUSTMENT_LOCK_REASON : undefined;
    const setupOnly = setupOnlyReason !== undefined;
    const editable = !setupOnly && evaluateLockForWrite(itemLock.lock) === null
        && this.packagedBaseRefusal({ type, name, operation: 'save', ...address }) === null;
    // [ADR-0150 D2, #41347] …and the delete door judges the ROW it removes:
    // a stored row at that address whose body declares `overrides` is a
    // customization of a shipped item, never its package's own item
    // (`isOwnPackageItemRow`), so its removal keeps the sealed verdict the
    // name answers, which the store intent applies, while the removal seal
    // judged by the address alone lets it through. `addressRow` is the stored
    // row the read found; it is judged only when it is the row a delete at
    // this address removes, its own `package_id` the address. No row there,
    // or a row that is its package's own item: the address's verdict, as
    // before. The save door judges the body a save sends, by the address,
    // so `editable` stays the address's verdict.
    const removesCustomizationRow = 'packageId' in address
        && addressRow !== undefined && addressRow !== null
        && addressRow.package_id === address.packageId
        && !isOwnPackageItemRow(this.engine, type, name, addressRow);
    const removalRefusal = this.packagedBaseRefusal({ type, name, operation: 'delete', ...(removesCustomizationRow ? {} : address) });
    const deletable = !setupOnly && evaluateLockForDelete(itemLock.lock) === null
        && (removalRefusal === null || (storedRowServed && isOriginGatedType(type)));
    const lock = MetadataLockSchema.options.find((state) =>
        (evaluateLockForWrite(state) === null) === editable
        && (evaluateLockForDelete(state) === null) === deletable);
    if (lock === undefined) {
        // Unreachable while the lock algebra covers all four verdict pairs;
        // a state added to it without a write/delete answer must fail here,
        // loudly, not publish a guessed lock.
        throw new Error(
            `No ADR-0010 lock state answers editable=${editable}, deletable=${deletable}.`,
        );
    }
    return {
        lock,
        lockReason: itemLock.lockReason ?? setupOnlyReason,
        lockSource: itemLock.lockSource,
        lockDocsUrl: itemLock.lockDocsUrl,
        // An item whose published definition is a file of a package created on
        // this server is authored here, as a stored row of such a package is:
        // the registry's `package` says only how it was loaded.
        provenance: packageSourceFilesOf(this.engine, packageId) ? 'org' : provenance,
        packageId,
        packageVersion,
        editable,
        deletable,
        resettable: artifactBacked,
    };
}

/** The body of `ObjectStackProtocolImplementation#isShippedFlowName`; the method's docblock there is its contract. */
export function isShippedFlowName(
    this: Pick<LockStateHost, 'packagedArtifactOwner'>,
    type: string, name: unknown): boolean {
    if (pluralToSingular(type) !== 'flow') return false;
    if (typeof name !== 'string' || name === '') return false;
    return this.packagedArtifactOwner({ type: 'flow', name }) !== undefined;
}

/** The body of `ObjectStackProtocolImplementation#isStoredFlowEntryOfShippedName`; the method's docblock there is its contract. */
export function isStoredFlowEntryOfShippedName(
    this: Pick<LockStateHost, 'isShippedFlowName'>,
    type: string, item: unknown): boolean {
    return this.isShippedFlowName(type, (item as { name?: unknown } | null | undefined)?.name)
        && !isCodeArtifactBody(item);
}

/** The body of `ObjectStackProtocolImplementation#declinesStoredRow`; the method's docblock there is its contract. */
export function declinesStoredRow(
    this: Pick<LockStateHost, 'engine' | 'isDeclaredCodeDatasource' | 'isShippedFlowName' | 'isUnservedSealedOverlay' | 'packagedArtifactOwner' | 'shippedArtifactsOf'>,
    type: string, name: unknown, row?: ServedOverrideRow): boolean {
    // [#34402 ruling A, ADR-0150 D2, ADR-0146 D2] A stored row that is its
    // package's OWN item of the name (`isOwnPackageItemRow`: a package that
    // is no shipper, no shipper's pair, meets no shipper, is no dependent
    // taking an overridable base item's name, and whose row declares no
    // `overrides`) overrides nothing a package ships: it is served at its
    // package's address, as a permission set's is (#34224), never declined
    // as an overlay of the shipped item. Asked only where the row would
    // otherwise be declined, after the cheaper early outs below, so a row of a
    // name no package ships costs what it did.
    const ownPackageItem = (): boolean => row !== undefined && row !== null && isOwnPackageItemRow(this.engine, type, name, row);
    const installed = installedManifestsOfEngine(this.engine);
    // [ADR-0150 D4, #31696, #32613] Whether `row` is the declared override of
    // a package that ships `(type, name)`, judged against EVERY such package:
    // two packages' items of one name are two items, each with its own
    // declared override, so the read serves each in its package's slot —
    // never only the override of whichever shipper the by-name lookup happens
    // to find first (the first holder to register), which made the answer
    // depend on registration order (red line 2).
    // Used for a flow, an action and [#33131] the six sealed types below.
    // No row, no override: the shippers are not read for a name-only question.
    const servedOverrideOfAShipper = (shippedType: string, shippedName: string): boolean => row !== undefined && row !== null
        && (isServedOverrideRowOf(row, this.packagedArtifactOwner({ type: shippedType, name: shippedName }), installed)
        || [...shippingPackageIds(this.shippedArtifactsOf(shippedType, shippedName))]
            .some((shipper) => isServedOverrideRowOf(row, shipper, installed)));
    if (this.isShippedFlowName(type, name)) {
        // [#28412, ADR-0146 D9 item 1] …except the one row that IS the
        // packaged flow now: the shipping package's declared override, judged
        // on the row's own `package_id` and body by the one served-override
        // predicate. Every other stored row of the name stays declined.
        return !servedOverrideOfAShipper('flow', name as string) && !ownPackageItem();
    }
    if (typeof name !== 'string' || name === '') return false;
    if (this.isDeclaredCodeDatasource(type, name)) return true;
    const environmentActionHeld = packageHoldsEnvironmentActionKey(this, type, name, row);
    if (!this.isUnservedSealedOverlay(type, name)) return environmentActionHeld === true;
    if (ownPackageItem()) return false;
    if (environmentActionHeld === false) return false;
    // [#29613, ADR-0146 D8 item 2] …except, for a page, app, dataset, doc,
    // book or [#30062] mapping, the shipping package's declared override: judged as the flow's
    // above, on the row's own `package_id` and body, against the package
    // that ships the name. The reads then serve it from its row, as they
    // serve a dashboard's. Every other sealed row of the name stays declined.
    // [#30065, ADR-0146 D9 `action`] …and for an `action`, judged the same
    // way: its declared override is served over the base's name from its
    // row, so the layered read's `effective` and a by-name read answered by
    // the metadata service see it as the registry's readers do.
    // [#32613] …for an `action`, against every package that ships the name,
    // as the flow's above: with two holders of an action name, the second
    // holder's declared override was judged against the first's package and
    // declined at its own address, in the served list and in the execution
    // view, so which holder's override ran depended on which package
    // registered first.
    // [#33131] …and for the six sealed types the same way: the second
    // holder's declared override of a page, app, dataset, doc, book or
    // mapping was judged against the first holder's package and declined at
    // its own address (its shipped item served), so a customization of the
    // second-registered namespace's item did nothing.
    if (canonicalMetaType(type) === 'action' || servesSealedOverrideRow(type)) return !servedOverrideOfAShipper(type, name);
    return true;
}

/**
 * [ADR-0150 D4, ruling 6902014292] For `row` a stored action bound to no
 * package: does a package ship an action of its name on its key? The key is the
 * object, and an action on no object is its own key; a package ships an action
 * as an item, or inside its own object's `actions`. Where one does, the row is
 * that package's leftover and stays declined; elsewhere it is the environment's
 * own item beside the package's, and the reads serve it. `undefined` for any
 * other row, and for a question asked by name alone.
 */
function packageHoldsEnvironmentActionKey(
    host: Pick<LockStateHost, 'shippedArtifactsOf'>,
    type: string, name: string, row: ServedOverrideRow | undefined): boolean | undefined {
    if (canonicalMetaType(type) !== 'action' || row === undefined || row === null) return undefined;
    if (boundPackageOf(row.package_id) !== undefined) return undefined;
    let body: unknown;
    try {
        body = storedRowDocument(row);
    } catch {
        return undefined;
    }
    if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
    const object = boundObjectOf(body);
    if (host.shippedArtifactsOf(type, name).some((artifact) => boundObjectOf(artifact) === object)) return true;
    return object !== undefined && host.shippedArtifactsOf('object', object).some((artifact) => {
        const actions = (artifact as { actions?: unknown }).actions;
        return Array.isArray(actions) && actions.some((action) => (action as { name?: unknown } | null)?.name === name);
    });
}

/** The body of `ObjectStackProtocolImplementation#isUnservedSealedOverlay`; the method's docblock there is its contract. */
export function isUnservedSealedOverlay(
    this: Pick<LockStateHost, 'isSealedManagedItem'>,
    type: string, name: string): boolean {
    if (canonicalMetaType(type) === 'permission') return false;
    return this.isSealedManagedItem(type, name);
}

/** The body of `ObjectStackProtocolImplementation#isStoredEntryOfDeclinedName`; the method's docblock there is its contract. */
export function isStoredEntryOfDeclinedName(
    this: Pick<LockStateHost, 'declinesStoredRow'>,
    type: string, item: unknown): boolean {
    return this.declinesStoredRow(type, (item as { name?: unknown } | null | undefined)?.name)
        && !isCodeArtifactBody(item);
}
