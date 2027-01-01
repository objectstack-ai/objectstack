// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 E2 cut 1b] The item reads of `ObjectStackProtocolImplementation`:
 * `getMetaItem` and `getMetaItemForExecution` (one item, as the `/meta` item
 * route and the runtime read it) and `readMetaItem`, the private read both
 * share.
 *
 * A MOVE, not a redesign. Each function below is the body of the class method
 * of the same name as it stood, re-indented one level, with `this.<member>`
 * read as `host.<member>` and nothing else changed
 * (`node scripts/host-split.mjs check <base> <member> protocol-meta-item-reads.ts`
 * proves it). Each method stays on the class with its docblock and signature,
 * which the published `.d.ts` prints, and hands its body the host
 * (`protocol-host.ts`).
 *
 * What a body reads from elsewhere, it imports from where `protocol.ts`
 * imports it. Nothing re-exports this module, so the published surface does
 * not move.
 */

import { lockedObjectOf } from './action-lock-object.js';
import { isPairAdjustmentType, readStoredPairRowBody, unreadablePairRowItem } from './protocol-unreadable-pair-row.js';
import { storedPairRowDocument } from './unreadable-pair-row-body.js';
import {
    PackageScopedNameRefusedError,
    packageScopedActionOwnersSentence,
    packageScopedRefusalMessage,
    type PackageScopedRefusal,
} from '@objectstack/core';
import { isPairOf, isSecurityCatalogType, isTenantAuthored, itemDiscriminator } from '@objectstack/metadata-core';
import { boundObjectOf, storedItemPackageId } from '@objectstack/metadata/stored-item-package';
import { isOwnPackageItem, isOwnViewRow } from './protocol-own-package-item.js';
import type { FlowRegistration } from '@objectstack/spec/api';
import { otherCollectionSpelling } from './collection-spelling-own-key.js';
import { pluralToSingular } from '@objectstack/spec/shared';
// [#24395] The draft row's per-key provenance, read back for the strict draft read.
import { storedDraftChanges } from './draft-changes.js';
import { judgeAmbiguousDraftHolders } from './protocol-draft-holders.js';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { type StoredOverlayRow, resolveItemLock, storedRowDocument } from './item-lock.js';
import {
    type MetadataDiagnostics,
    computeViewReferenceDiagnostics,
    decorateMetadataItem,
    withPublishAdvisories,
    withPublishVerdict,
    viewLintObjectLookup,
    withViewLintWarnings,
} from './metadata-diagnostics.js';
import { withServedItemReadAdvisories } from './metadata-read-advisor.js';
import { noPendingDraftError } from './protocol-authoring-refusals.js';
import type { RuntimePendingDeclarations } from './runtime-authoring-gate.js';
import {
    bundleMemberDiscriminator,
    memberOption,
    resolveBundleMemberSelector,
} from './protocol-bundle-members.js';
import { packagelessContentPackage } from './protocol-environment-rows.js';
import { packagelessSaveBinding } from './protocol-lock-version-gates.js';
import type { ProtocolHost } from './protocol-host.js';
import { servedVersionToken } from './protocol-stored-overlay-reads.js';
import { readEffectiveForms, type FormReadHost } from './protocol-form-reads.js';
import { PROJECTED_FORM_SOURCE_KEY } from '@objectstack/spec/ui';
import {
    admitExactQualifier,
    declinedCopyReplaced,
    declinesPackageLessRowAt,
    exactQualifierItem,
    isPackageLessRow,
    notHeldByQualifierRefusal,
    refuseUnjudgeableByNameRead,
} from './protocol-exact-qualifier.js';
import { readThroughMetaCompileCache } from './meta-compile-cache.js';
import { canonicalizeMetaRequestType } from './protocol-meta-type-schema.js';
import {
    bundleMemberOf,
    envelopePackageId,
    exactAddressArtifact,
    mergeArtifactProtection,
    servesEnvironmentOwnItem,
    withRowBinding,
} from './protocol-package-bindings.js';
import type { ServedOverrideRow } from './served-override.js';
import { withServedRowChangedAt } from './served-row-changed-at.js';
import { countedRowsOf } from './protocol-read-beside-disabled-rows.js';
import { servedInPlaceOfDisabledRow } from './protocol-slot-beside-disabled-rows.js';
import { type ServedStoredRow, withServedStoredRow } from './served-stored-row.js';
import { canonicalIsoInstant, holdsEnvironmentOwnAction } from './sys-metadata-repository.js';

/**
 * [ADR-0150 D3, #32244] The package-scoped refusal `error` carries — the
 * `PackageScopedNameRefusedError` every package-scoped by-name reader throws,
 * recognised by class or, across a bundle boundary that copies the class, by
 * shape (`code: 'RESOURCE_CONFLICT'` and `refusal.status: 'refused'`) —
 * else `undefined`. The ONE recogniser the by-name reads' catches ask, so a
 * read that refused is never answered as a read that missed.
 */
export function packageScopedRefusalOf(error: unknown): PackageScopedRefusal | undefined {
    if (error instanceof PackageScopedNameRefusedError) return error.refusal;
    const shaped = error as { code?: unknown; refusal?: { status?: unknown } } | null | undefined;
    return shaped?.code === 'RESOURCE_CONFLICT' && shaped.refusal?.status === 'refused'
        ? shaped.refusal as PackageScopedRefusal
        : undefined;
}

/** The registry reads {@link refuseActionHeldByPackages} counts an action name's holders with. */
interface ActionHolderRegistry {
    /** [#32183] The served holders; `options.includeDisabledPackages` asks for every holder. */
    packageScopedHoldersOf(
        type: string,
        name: string,
        callerPackageId?: string | null,
        options?: { includeDisabledPackages?: boolean },
    ): string[];
    getPackageScopedItem(type: string, name: string, packageId: string): unknown;
    isPackageDisabled?(packageId: string): boolean;
    getArtifactItem?(type: string, name: string, currentPackageId?: string): unknown;
}

/** The engine registry's action-holder reads; `undefined` when it lacks them. */
function actionHolderRegistry(host: Pick<ProtocolHost, 'engine'>): ActionHolderRegistry | undefined {
    const registry = (host.engine as { registry?: Partial<ActionHolderRegistry> } | undefined)?.registry;
    return typeof registry?.packageScopedHoldersOf === 'function' && typeof registry.getPackageScopedItem === 'function'
        ? registry as ActionHolderRegistry
        : undefined;
}

/**
 * The object an action item is bound to; `undefined` for an object-less one.
 * The owner-key ladder (`objectName`, then `object`, the object-less `global`
 * and legacy `*` read as none) is objectql's `standaloneActionOwnerKey`, which
 * this package cannot import: objectql depends on it.
 */
function actionObjectOf(item: unknown): string | undefined {
    const body = item as { objectName?: unknown; object?: unknown } | null | undefined;
    if (!body || typeof body !== 'object') return undefined;
    for (const owner of [body.objectName, body.object]) {
        if (typeof owner === 'string' && owner !== '') return owner === 'global' || owner === '*' ? undefined : owner;
    }
    return undefined;
}

/**
 * [ADR-0150 D4, #33456] The owner key a served `action` item's artifact
 * envelope is looked up at (`lookupArtifactItem`'s `owner`): the object the
 * item binds its name to, `undefined` for an object-less one. `undefined`
 * (look up by name) for every other type, and for no item.
 */
function artifactOwnerKeyOf(type: string, item: unknown): { object: string | undefined } | undefined {
    return type === 'action' && item !== null && typeof item === 'object' ? { object: boundObjectOf(item) } : undefined;
}

/**
 * Is `packageId` a package the registry has switched off? A disabled package
 * holds nothing to a by-name action read (#25308), as
 * `refuseAmbiguousObjectLessAction` counts it.
 */
function isDisabledHolder(registry: ActionHolderRegistry | undefined, packageId: string): boolean {
    return typeof registry?.isPackageDisabled === 'function' && registry.isPackageDisabled(packageId) === true;
}

/**
 * [ADR-0150 D3, #32244] A read of an action naming no package, of a name two
 * or more enabled packages hold on ANY object key (each on its own object, one
 * on an object and one object-less, or both on one object), is refused naming
 * each package with the object it binds the name to (`409 RESOURCE_CONFLICT`,
 * `ambiguous-in-environment`). It served the first registered: the read
 * cannot see the object, so it picked one package's action over another's.
 *
 * Judged from the REGISTRY's holders (it keys an action by package and name,
 * whatever its object), so the answer does not depend on which layer below
 * holds the item. One package binding the name to two objects is one holder,
 * and reads as before; so does a package-less item beside one package's.
 *
 * `objectLessRefused` is what the narrower object-less judge
 * (`refuseAmbiguousObjectLessAction`, #31697) threw for the same read, if it
 * refused. Its refusal names only the object-less holders, so it is merged in
 * (review 6781770671 S5): with two object-less packages and a third bound to
 * an object, the 409 names all three, and the third's own `/actions` route can
 * find its holder among the candidates. A holder the narrower judge names that
 * is not a package (the platform's item) is kept. Where the packages alone are
 * fewer than two, the narrower refusal is thrown as it was.
 *
 * @throws {PackageScopedNameRefusedError} when two or more enabled packages hold the name.
 * @throws `objectLessRefused` when it is set and the packages alone are fewer than two.
 */
export function refuseActionHeldByPackages(
    host: Pick<ProtocolHost, 'engine'>,
    name: string,
    objectLessRefused?: unknown,
    packageless?: PackagelessActionHolder,
): void {
    const registry = actionHolderRegistry(host);
    const holders = enabledActionHolders(registry, name);
    // [#32365] A package-less item the bare read may not answer beside a
    // package holder is one more holder ({@link judgeBareActionRead}).
    const packagelessHolds = packageless !== undefined && holders.length > 0;
    if (!registry || (holders.length < 2 && !packagelessHolds)) {
        if (objectLessRefused !== undefined) throw objectLessRefused;
        return;
    }
    const narrower = objectLessRefused === undefined ? undefined : packageScopedRefusalOf(objectLessRefused);
    const extra = (narrower?.candidates ?? []).filter((candidate) => candidate.kind === 'package'
        ? !holders.includes(candidate.packageId)
        : !(packagelessHolds && candidate.kind === packageless.candidate.kind));
    const objectsByPackage = new Map(holders.map((id) => [id, [actionObjectOf(holderOwnItem(registry, name, id))]] as const));
    const base: Omit<PackageScopedRefusal, 'message'> = {
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: 'action',
        name,
        callerPackageId: null,
        candidates: [
            ...holders.map((packageId) => ({ kind: 'package' as const, packageId })),
            ...extra,
            ...(packagelessHolds ? [packageless.candidate] : []),
        ],
    };
    const owners = [packageScopedActionOwnersSentence(objectsByPackage)];
    if (packagelessHolds) owners.push(packagelessOwnerSentence(packageless));
    throw new PackageScopedNameRefusedError({
        ...base,
        message: `${packageScopedRefusalMessage(base)} ${owners.join(' ')}`,
    });
}

/**
 * [ADR-0150 D3, #32365] The package-less item of an action name the bare read
 * weighs beside its package holders: whose it is (the environment's own, or
 * the platform's), as a refusal names it, and the object it binds the name to.
 */
export interface PackagelessActionHolder {
    readonly candidate: { readonly kind: 'environment' } | { readonly kind: 'platform' };
    readonly object: string | undefined;
    readonly item: unknown;
}

/** The sentence a refusal appends for the package-less holder it names. */
function packagelessOwnerSentence(packageless: PackagelessActionHolder): string {
    const whose = packageless.candidate.kind === 'environment' ? 'The environment\'s own item' : 'The platform\'s item';
    return `${whose} binds it to ${packageless.object === undefined ? 'no object' : `object "${packageless.object}"`}.`;
}

/**
 * [#32365] A package holder's own item of an action name, as a refusal names
 * its object: its package-scoped item when that carries the package, else its
 * own artifact (`getArtifactItem` at the package, which reads the composite
 * slot before the bare one) — never a package-less entry the registry binds
 * to it.
 */
function holderOwnItem(registry: ActionHolderRegistry, name: string, packageId: string): unknown {
    const scoped = registry.getPackageScopedItem('action', name, packageId);
    if ((scoped as { _packageId?: unknown } | null | undefined)?._packageId === packageId) return scoped;
    const artifact = typeof registry.getArtifactItem === 'function' ? registry.getArtifactItem('action', name, packageId) : undefined;
    return (artifact as { _packageId?: unknown } | null | undefined)?._packageId === packageId ? artifact : scoped;
}

/** The enabled packages holding an action name in the registry, in its order (#25308: a disabled package holds nothing). */
function enabledActionHolders(registry: ActionHolderRegistry | undefined, name: string): string[] {
    return registry ? (registry.packageScopedHoldersOf('action', name) ?? []).filter((id) => !isDisabledHolder(registry, id)) : [];
}

/**
 * The registry's package-less entry of an action name: the bare slot's item
 * (which `getItem` answers first) when it carries no package — none, `''` or
 * the `sys_metadata` provenance sentinel — else `undefined`.
 */
function packagelessActionEntry(host: Pick<ProtocolHost, 'engine'>, name: string): unknown {
    const registry = (host.engine as { registry?: { getItem?(type: string, name: string): unknown } } | undefined)?.registry;
    if (typeof registry?.getItem !== 'function') return undefined;
    const item = registry.getItem('action', name);
    if (item === null || typeof item !== 'object') return undefined;
    const stamped = (item as { _packageId?: unknown })._packageId;
    return typeof stamped === 'string' && stamped !== '' && stamped !== 'sys_metadata' ? undefined : item;
}

/**
 * [ADR-0150 D3/D5, #32365] The bare by-name read of an action (`GET
 * /meta/action/NAME`, its `/layers`): judged over EVERY holder of the name,
 * the package-less one included, before any layer is read. Answers the item
 * the read serves when the rule picks one, `undefined` when it leaves the
 * layers' own answer standing, and throws the refusal otherwise:
 *
 *  - **the environment's own item** (a package-less registry entry the
 *    environment's store holds an active package-less row of, on the same
 *    object or none) answers first beside ONE package holder (D3), whatever
 *    object each binds the name to. Beside two or more it is refused, naming
 *    every package AND the environment: the refusal names every candidate.
 *  - **the platform's item** (a package-less entry the store holds no row
 *    of: host code or a plugin) beside any package holder is refused naming
 *    both — the rule #31697 applies to an object-less one, now on any object.
 *  - **one enabled package holder and no package-less item**: that holder's
 *    item ({@link ActionHolderRegistry.getPackageScopedItem}), never the
 *    registry's first composite, which is a DISABLED package's when it
 *    registered first (the face would then withhold it, and the read answered
 *    no item though an enabled package holds the name).
 *  - two or more enabled package holders: refused, as {@link refuseActionHeldByPackages}.
 *
 * The store is read only when a package-less item stands beside a package
 * holder, and a read that throws travels to the caller (ADR-0110 D3).
 *
 * @throws {PackageScopedNameRefusedError} as above.
 * @throws `objectLessRefused` when it is set and nothing wider refuses.
 */
export async function judgeBareActionRead(
    host: Pick<ProtocolHost, 'engine' | 'readItemActiveRows'>,
    name: string,
    objectLessRefused?: unknown,
    face: 'served' | 'execution' = 'served',
): Promise<{ item: unknown } | undefined> {
    const registry = actionHolderRegistry(host);
    const holders = enabledActionHolders(registry, name);
    const entry = holders.length > 0 ? packagelessActionEntry(host, name) : undefined;
    let packageless: PackagelessActionHolder | undefined;
    if (entry !== undefined && face === 'execution') {
        // The execution face (the `/actions/:object/NAME` route's declaration
        // read) keeps main's answer beside a package-less item: the route
        // sees the object and judges the declaration it gets by it. Aligning
        // it with the served face is followed up separately by its owner seat.
        refuseActionHeldByPackages(host, name, objectLessRefused);
        return undefined;
    }
    if (entry !== undefined) {
        const object = actionObjectOf(entry);
        const environment = storesPackagelessActionRow(await host.readItemActiveRows('action', name), object);
        if (environment && holders.length === 1 && objectLessRefused === undefined) return { item: entry };
        packageless = { candidate: environment ? { kind: 'environment' } : { kind: 'platform' }, object, item: entry };
    }
    refuseActionHeldByPackages(host, name, objectLessRefused, packageless);
    if (registry && holders.length === 1 && entry === undefined) {
        const item = registry.getPackageScopedItem('action', name, holders[0]!);
        if (item !== undefined) return { item };
    }
    return undefined;
}

/**
 * [ADR-0150 D1 bucket 1, ruling 6893582352 option A] The bare by-name read of
 * a `doc` (`GET /meta/doc/NAME`, both faces, and the doors that read through
 * it), judged before any layer is read by the registry's own read of it
 * (`resolveItem` naming no package, which `MetadataFacade.get` asks too): a
 * name two or more enabled packages hold is refused naming every holder
 * (`409 RESOURCE_CONFLICT`). It served one holder by registration order: the
 * MetadataService's copy (kept by name alone, the holder registered last) or
 * the registry's first composite.
 *
 * Judge only: any answer the registry gives leaves the read to its layers,
 * exactly as before. A package-less row only the store holds is no
 * exemption, because the layers below do not serve it for a `doc` and would
 * answer a holder by registration order again.
 *
 * [#34248, ruling 6893582352] A package-less entry in the registry's bare
 * slot (a stamp-less registration, or a hydrated or saved row stamped with
 * the store's sentinel) exempts the name: it is the environment's own item,
 * which answers first, as the registry and `MetadataFacade.get` serve it.
 * That entry is returned when one or more enabled packages hold the name,
 * because the layers must then serve it: the MetadataService keeps a doc by
 * name alone, so its copy is a holder's (the one registered last), and it
 * answered first ({@link bareDocServiceCopyDisplacesEntry}).
 *
 * [#34452, #38952, #40387, rulings 6942962369, 7380913307 (B), 7520215027 (A)]
 * Beside ONE enabled holder, a stamp-less registration (no stored row) is
 * still the environment's entry and answers first. A package-less STORED row
 * is not: it is that holder's unserved leftover, and the registry does not
 * hold it there. The hydration declines it, and a late install, enable,
 * [#40496] disable or uninstall that leaves one enabled holder takes a
 * hydrated copy down inside the registry verb (`protocol-leftover-doc-heal.ts`;
 * a refused artifact run puts it back still recorded), so after those
 * transitions this judge never meets it and the holder's doc answers.
 *
 * @returns the environment's entry beside one or more enabled holders, else
 *   `undefined` (no such entry, or a name no enabled package holds).
 * @throws {PackageScopedNameRefusedError} two or more enabled package holders.
 */
export function refuseAmbiguousBareDocRead(host: Pick<ProtocolHost, 'engine'>, name: string, member: string | undefined): unknown {
    const registry = host.engine?.registry as {
        resolveItem?(type: string, name: string, caller: null, member?: string): unknown;
        packageScopedHoldersOf?(type: string, name: string): string[] | undefined;
    } | undefined;
    if (typeof registry?.resolveItem !== 'function') return undefined;
    const answer = registry.resolveItem('doc', name, null, member);
    // The registry's answer naming no package is the exempting entry (or a
    // name no enabled package holds, which the count below leaves alone).
    if (answer === undefined || answer === null || storedItemPackageId(answer) !== undefined) return undefined;
    return (registry.packageScopedHoldersOf?.('doc', name) ?? []).length >= 1 ? answer : undefined;
}

/**
 * [#34248, ruling 6893582352] Is the MetadataService's answer to a bare doc
 * read a package's copy where the environment's own entry answers
 * ({@link refuseAmbiguousBareDocRead}'s return)? Such a copy is declined at
 * the service step, so the registry's bare slot, read first by `getItem`,
 * serves the environment's entry. A package-less service copy is the
 * environment's own and is kept.
 */
export function bareDocServiceCopyDisplacesEntry(environmentEntry: unknown, serviceCopy: unknown): boolean {
    return environmentEntry !== undefined && serviceCopy !== undefined && serviceCopy !== null
        && storedItemPackageId(serviceCopy) !== undefined;
}

/**
 * [ADR-0150 D3, #32365] Does the MetadataService's answer to a bare action
 * read agree with the judged answer ({@link judgeBareActionRead})? The
 * service is read before the registry, and holds its own copies, so its bare
 * answer may be another holder's item (a disabled package's, the one
 * package's beside the environment's own item, or a package's customization
 * the store keeps in that package's slot) where the rule answers otherwise.
 *
 * Both items are read the way the store reads them
 * ({@link storedItemPackageId}: the stored envelope's `packageId`, flat or
 * under the publish envelope, else the body's stamp). The answer fits when it
 * carries the judged holder's package; a package-less answer fits a judged
 * package holder (its customization, or the environment's item the registry
 * does not hold), and fits a package-less judged answer only when it binds
 * the same object ({@link boundObjectOf}) — a package-less body on a
 * package's object is that package's customization, never the environment's
 * item. Anything else is not this read's answer, and the judged answer is
 * served in its place.
 */
export function serviceAnswerFitsBareAction(judged: { item: unknown }, data: unknown): boolean {
    const served = storedItemPackageId(data);
    const holder = storedItemPackageId(judged.item);
    if (served !== undefined) return served === holder;
    return holder !== undefined || boundObjectOf(data) === boundObjectOf(judged.item);
}

/**
 * [ADR-0150 D3, #32560] Is the MetadataService's package-less answer to a bare
 * action read a DISABLED package's customization? The store keeps a
 * package-less body written under a name one package holds in that package's
 * slot (D4), so a service holding no enabled holder's slot answers the
 * disabled package's customization, which {@link serviceAnswerFitsBareAction}
 * cannot tell from the environment's own item by its body. It is that
 * package's when the service, asked at a disabled holder the registry names,
 * answers the same item. A disabled package holds nothing to a by-name action
 * read (#25308), so such an answer is not this read's.
 */
export async function servedFromDisabledHolder(
    host: Pick<ProtocolHost, 'engine' | 'readItemFromMetadataService'>,
    name: string,
    data: unknown,
): Promise<boolean> {
    if (storedItemPackageId(data) !== undefined) return false;
    const registry = actionHolderRegistry(host);
    // [#32183] Every holder, a disabled package's included: the served
    // holders leave a disabled package out, and this read asks which disabled
    // holder's slot the answer came from.
    const disabled = (registry?.packageScopedHoldersOf('action', name, null, { includeDisabledPackages: true }) ?? [])
        .filter((id) => isDisabledHolder(registry, id));
    for (const packageId of disabled) {
        const atHolder = (await host.readItemFromMetadataService('action', name, packageId)).data;
        if (atHolder !== undefined && atHolder !== null && sameStoredItem(atHolder, data)) return true;
    }
    return false;
}

/**
 * [ADR-0150 D3, red line 2] Is the MetadataService's answer to a read that
 * names a package (`?package=X`) another package's item? Asked only where the
 * exact qualifier admitted no address ({@link admitExactQualifier}: a type
 * outside the set ADR-0150 addresses by `(package, name)`, a `doc` among
 * them), so no check below the layers replaces such an answer.
 *
 * The service keeps such a type by name alone: the item of the package
 * registered last. Served at step 2, it answered X's address with that
 * package's body whenever two packages ship the name, in the order that put
 * the other package last. Not served, the read falls through to the
 * registry, whose read naming X answers X's own item first.
 *
 * Another package's item is one stamped with a package the registry holds
 * that is neither X nor a customization pair of X or of which X is the pair.
 * A copy bound to no package (no stamp, `''`, the `sys_metadata` sentinel), a
 * copy stamped X, and a stamp the registry does not know are served as before.
 * ⛔ Not an `object`: one package owns an object name, and the registry's read
 * of it (`getObject`) does not read by package, so it has no item of X's to
 * answer in its place.
 */
export function serviceCopyOfAnotherPackage(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; packageId?: string },
    data: unknown,
): boolean {
    const packageId = request.packageId;
    if (!packageId || request.type === 'object') return false;
    const served = storedItemPackageId(data);
    if (served === undefined || served === packageId) return false;
    const registry = host.engine?.registry as { getPackage?(id: string): unknown } | undefined;
    if (typeof registry?.getPackage !== 'function' || registry.getPackage(served) === undefined) return false;
    const installed = installedManifestsOfEngine(host.engine);
    return !isPairOf(served, packageId, installed) && !isPairOf(packageId, served, installed);
}

/**
 * [ADR-0150 D3/D5, red line 2] The item the code layers (the artifact lookup
 * and the registry) answer at an address naming a package (`?package=X`) of
 * a type the exact qualifier does not judge: X's own item. Another package's
 * item ({@link serviceCopyOfAnotherPackage}'s test, applied to the code
 * layers' answer) is replaced by the registry's package slot for X.
 *
 * When X holds no item of the name, a read (`options.refuse`) is refused
 * `409 not-held-by-qualifier` naming each package that holds it (ruling
 * 6917064203 on #34398), as the exact qualifier refuses the covered types; X
 * need not be an installed package.
 *
 * The read's history: before this rule, a read naming a package that holds
 * no item of the name answered `getItem`'s last tier, the first composite
 * across packages: another package's item, under X's envelope. Unchanged for
 * a read: an item bound to no package (the environment's entry, which answers
 * first), an item stamped X, a customization pair's item, a stamp the
 * registry does not know, and an `object`.
 *
 * The save's credential carry-forward asks it too, at a package address of
 * any type, with no `options.refuse`: where X holds no item of the name it
 * gets nothing, so it carries nothing. It then applies its own stricter test
 * (`codeLayerOfAnotherPackage`), under which a stamp the registry does not
 * know counts as another package's.
 *
 * ⛔ Not a security catalog type (`position`, `capability`; ADR-0131 D3):
 * the registry keeps one package holder of such a name, resolved by name
 * for the whole environment, so another package's address has no slot of
 * its own to answer with. Its answer there stays the code layers' own.
 *
 * @throws {PackageScopedNameRefusedError} `not-held-by-qualifier` (with
 *   `options.refuse`), when X holds no item of the name and another package does.
 */
export function registryAnswerAtAddress(
    host: Pick<ProtocolHost, 'engine'>,
    request: { type: string; name: string; packageId?: string },
    item: unknown,
    member: string | undefined,
    isWantedMember: (candidate: unknown) => boolean,
    options: { readonly refuse?: boolean } = {},
): unknown {
    if (!request.packageId || item === undefined || item === null || isSecurityCatalogType(request.type)) return item;
    if (!serviceCopyOfAnotherPackage(host, request, item)) return item;
    const scoped = host.engine?.registry as {
        getPackageScopedItem?(type: string, name: string, packageId: string, member?: string): unknown;
        packageScopedHoldersOf?(type: string, name: string): string[] | undefined;
    } | undefined;
    const own = typeof scoped?.getPackageScopedItem === 'function'
        ? scoped.getPackageScopedItem(request.type, request.name, request.packageId, member)
        : undefined;
    if (own !== undefined && own !== null && isWantedMember(own)) return own;
    if (options.refuse === true) {
        const holders = (scoped?.packageScopedHoldersOf?.(request.type, request.name) ?? []).filter((holder) => holder !== request.packageId);
        if (holders.length > 0) throw notHeldByQualifierRefusal(request.type, request.name, request.packageId, holders);
    }
    return undefined;
}

/** The same item: one object, or (a loader's fresh copy) the same JSON. */
function sameStoredItem(left: unknown, right: unknown): boolean {
    if (left === right) return true;
    try {
        return JSON.stringify(left) === JSON.stringify(right);
    } catch {
        return false;
    }
}

/**
 * Does the environment's store hold an active package-less row of the action
 * that binds its name to `object` (`undefined`: none)? Such a row is the
 * environment's own item; a package-less registry entry with none behind it
 * is the platform's (objectql's `storesObjectLessPackagelessRow`, on any
 * object).
 */
function storesPackagelessActionRow(
    rows: readonly { package_id?: string | null; metadata?: unknown }[] | undefined,
    object: string | undefined,
): boolean {
    return (rows ?? []).some((row) => {
        if (row?.package_id !== null && row?.package_id !== undefined && row?.package_id !== '') return false;
        let body: unknown;
        try {
            body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
        } catch {
            return false;
        }
        return body !== null && typeof body === 'object' && actionObjectOf(body) === object;
    });
}

/**
 * [ADR-0150 D3, #32244] The code layer's catch (the MetadataService read of a
 * by-name read): rethrow a package-scoped refusal ({@link packageScopedRefusalOf}),
 * and let anything else fall through as before. The store refuses a name it
 * cannot resolve to one holder; swallowed, that refusal was read as a miss and
 * the registry below served the first registered.
 *
 * For an `action` the store counts every package holding a slot, the disabled
 * ones too, while a disabled package holds nothing to a by-name action read
 * ({@link refuseActionHeldByPackages} has already judged the enabled ones): a
 * refusal that names fewer than two enabled packages falls through as before,
 * [#32365] the environment's item it may name beside them included — that one
 * is the bare read's own judge's ({@link judgeBareActionRead}).
 */
export function rethrowPackageScopedRefusal(
    host: Pick<ProtocolHost, 'engine'>,
    type: string,
    error: unknown,
): PackageScopedRefusal | undefined {
    const refusal = packageScopedRefusalOf(error);
    if (refusal === undefined) return undefined;
    if (type === 'action') {
        const registry = actionHolderRegistry(host);
        // [#32365] Counted over the packages alone: the environment's item the
        // store names beside them refuses only with two enabled packages, and
        // with fewer the bare read's own judge answers it.
        // [#32560] The refusal so dropped is handed back: the package-less
        // item it names is the store's, which the registry's judge may not
        // see ({@link judgeDroppedServiceRefusal}).
        const live = refusal.candidates.filter((c) => c.kind === 'package' && !isDisabledHolder(registry, c.packageId));
        if (live.length < 2) return refusal;
    }
    throw error;
}

/**
 * [ADR-0150 D3, #32560] The bare served read of an action whose
 * MetadataService refusal {@link rethrowPackageScopedRefusal} dropped (it
 * named fewer than two ENABLED packages) and named a package-less holder:
 * the service holds that item, and the registry the judge counts may not
 * ({@link judgeBareActionRead} sees only the registry's holders), so the read
 * would fall through to the one enabled package's item.
 *
 * Judged as the judge judges a package-less item, over the service's own
 * package-less item of the name: with no enabled package beside it, it
 * answers; beside one, it answers when the environment's store holds an
 * active package-less row of it on the same object (the environment's own
 * item answers first, D3), and is refused naming the package and the
 * platform otherwise (host code or a plugin: seat ruling Q1 on the bare
 * action read). `undefined` — the read goes on as before — when the refusal
 * names no package-less holder, the service lists no such item, or lists
 * more than one (nothing here picks one).
 *
 * @throws {PackageScopedNameRefusedError} the platform's item beside an enabled package.
 */
export async function judgeDroppedServiceRefusal(
    host: Pick<ProtocolHost, 'engine' | 'getServicesRegistry' | 'readItemActiveRows'>,
    name: string,
    dropped: PackageScopedRefusal,
): Promise<{ item: unknown } | undefined> {
    if (!dropped.candidates.some((c) => c.kind === 'environment' || c.kind === 'platform')) return undefined;
    const service = host.getServicesRegistry?.()?.get('metadata') as { list?(type: string): Promise<unknown[]> } | undefined;
    if (typeof service?.list !== 'function') return undefined;
    const packageless = ((await service.list('action')) ?? []).filter((item) =>
        (item as { name?: unknown } | null | undefined)?.name === name && storedItemPackageId(item) === undefined);
    if (packageless.length !== 1) return undefined;
    const entry = packageless[0];
    const registry = actionHolderRegistry(host);
    const live = dropped.candidates.filter((c): c is Extract<typeof c, { kind: 'package' }> =>
        c.kind === 'package' && !isDisabledHolder(registry, c.packageId));
    if (live.length === 0) return { item: entry };
    const object = actionObjectOf(entry);
    if (storesPackagelessActionRow(await host.readItemActiveRows('action', name), object)) return { item: entry };
    const platform: PackagelessActionHolder = { candidate: { kind: 'platform' }, object, item: entry };
    // Named with each package's object where the registry holds it…
    refuseActionHeldByPackages(host, name, undefined, platform);
    // …else with the packages the service named.
    const base: Omit<PackageScopedRefusal, 'message'> = {
        status: 'refused',
        reason: 'ambiguous-in-environment',
        type: 'action',
        name,
        callerPackageId: null,
        candidates: [...live, platform.candidate],
    };
    throw new PackageScopedNameRefusedError({
        ...base,
        message: `${packageScopedRefusalMessage(base)} ${packagelessOwnerSentence(platform)}`,
    });
}

/** The body of `ObjectStackProtocolImplementation#getMetaItem`; the method's docblock there is its contract. */
export async function getMetaItem(host: Pick<ProtocolHost, 'engine' | 'getServicesRegistry' | 'readMetaItemFace' | 'resolveCascadeDeleteObjects' | 'resolveDisabledActionsReader' | 'resolveFlowRegistrationReader'> & FormReadHost, request: {
        type: string, name: string, packageId?: string, state?: 'active' | 'draft', previewDrafts?: boolean,
        /** [#22877] The bundle member to read — {@link resolveBundleMemberSelector}; omitted, the canonical one. */
        member?: string,
        /** [#34818, #42072] The user-sentence locales of the draft read's findings and of a host read advisor's advisories, active read included (`GetMetaItemRequestSchema.userTextLocales`). */
        userTextLocales?: readonly string[],
        /** [#39001] In-process only: the caller's per-pass publish closures (see {@link readMetaItem}). */
        packageClosures?: Map<string, Promise<RuntimePendingDeclarations | undefined>>,
    }) {
    // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}. Folded
    // HERE, at each face's boundary, as {@link getMetaItems} folds.
    const canonical = canonicalizeMetaRequestType(request);
    // [ADR-0159 D5] The active `form` read is resolved over both types, as
    // the list resolves it: the item the list serves at the address. It is
    // never cached (`META_COMPILE_CACHE_TYPES` holds no `form`): its answer
    // moves with the stored `view` rows too.
    // [#34206, ADR-0156] Through the compiled-answer cache, which answers
    // only a read naming a bundle member type and a name, and only while
    // every source it reads counts its own changes; otherwise, and at
    // `OS_METADATA_COMPILE_CACHE_TTL_MS=0`, this is the uncached read.
    const served = canonical.type === 'form' && canonical.state !== 'draft' && canonical.previewDrafts !== true
        ? await readEffectiveFormItem(host, canonical)
        : await readThroughMetaCompileCache({
            get engine() { return host.engine; },
            getServicesRegistry: () => host.getServicesRegistry?.(),
            liveTrailers: (type, name, item) => liveItemTrailers(host, type, name, item),
            liveTrailerKeys: LIVE_ITEM_TRAILER_KEYS,
        }, canonical, () => host.readMetaItemFace(canonical, 'served'));
    // A host's read advisor ({@link withServedItemReadAdvisories}), asked per
    // call and outside the compiled-answer cache, for the served face only:
    // its advisories ride `item._diagnostics.warnings`, the draft read's
    // included. Every caller of this face asks it, the in-process ones (a
    // seed publish's object lookups, the build probes, MCP) as much as REST;
    // none of their verdicts reads it. The execution face
    // ({@link getMetaItemForExecution}) never reaches here.
    return withServedItemReadAdvisories(host.getServicesRegistry?.(), canonical, served);
}

/**
 * [ADR-0159 D5] The active by-name `form` read: the generic read's answer (its
 * envelope, lock, trailers and the layer it chose), unless the effective
 * `form` list resolves the address across the types.
 *
 * - The list serves the address's form from a stored `view` row (the old shape
 *   still replacing it, or a base that ships the name only as an old shape):
 *   that projected item is served.
 * - The list serves the generic read's own holder, or serves the name at all
 *   (a copy bound to no package), or serves the holder elsewhere (a pair's
 *   address the base answers): the
 *   generic read's item stands, as every type's does.
 * - The list serves the name nowhere (a `view` row with no form replaced it):
 *   no `item` is served, which both transports answer `404`.
 */
async function readEffectiveFormItem(
    host: Pick<ProtocolHost, 'readMetaItemFace'> & FormReadHost,
    request: { type: string; name: string; packageId?: string; member?: string; userTextLocales?: readonly string[] },
): Promise<any> {
    const generic: any = await host.readMetaItemFace(request, 'served');
    // ONE effective read of the name, unscoped: the list scoped to a package
    // is the same resolution filtered to that address (`readEffectiveFormList`),
    // so the address's answer and every address's are both read off it. It
    // reads the `view` list once and each type's stored rows once (its request
    // scope, `formRequestScope`); the generic read above reads only the rows
    // of the name.
    const everywhere = await readEffectiveForms(host, { type: 'form', names: [request.name] }, 'served');
    const pkgOf = (item: unknown): unknown => (item as { _packageId?: unknown } | null)?._packageId;
    const listed = request.packageId === undefined
        ? everywhere
        : everywhere.filter((item) => pkgOf(item) === request.packageId);
    const fromView = (item: unknown): boolean => (item as Record<string, unknown> | null)?.[PROJECTED_FORM_SOURCE_KEY] === 'view';
    const envelope = generic && typeof generic === 'object' ? generic : { type: 'form', name: request.name };
    const genericItem = generic?.item;
    if (genericItem === undefined) return listed.length > 0 ? { ...envelope, item: listed[0] } : generic;
    const matching = listed.find((item) => pkgOf(item) === pkgOf(genericItem));
    const projected = (matching !== undefined && fromView(matching) ? matching : undefined)
        ?? (request.packageId !== undefined ? listed.find(fromView) : undefined);
    if (projected !== undefined) return { ...envelope, item: projected };
    if (matching !== undefined || listed.length > 0) return generic;
    if (request.packageId !== undefined && everywhere.some((item) => pkgOf(item) === pkgOf(genericItem))) return generic;
    const { item: _item, ...rest } = envelope;
    return rest;
}

/** The body of `ObjectStackProtocolImplementation#getMetaItemForExecution`; the method's docblock there is its contract. */
export async function getMetaItemForExecution(host: Pick<ProtocolHost, 'readMetaItemFace'>, request: {
        type: string, name: string, packageId?: string, state?: 'active' | 'draft', previewDrafts?: boolean,
        /** [#22877] The bundle member to read — {@link resolveBundleMemberSelector}; omitted, the canonical one. */
        member?: string,
    }) {
    // The same #4432 fold {@link getMetaItem} applies, for the same reason.
    return host.readMetaItemFace(canonicalizeMetaRequestType(request), 'execution');
}

/** The keys {@link liveItemTrailers} answers: read live on every served read, never cached. */
export const LIVE_ITEM_TRAILER_KEYS: readonly string[] = Object.freeze(['registration', 'disabledActions', 'cascadeDeleteObjects']);

/**
 * [#34206] What a served item read carries beside `item` that is read live,
 * in this key order: the automation engine's verdict on a flow
 * (`registration`, [#23316]), the packaged actions the activation ledger
 * switches off on an object (`disabledActions`, [#27842]) and the objects a
 * delete can cascade into (`cascadeDeleteObjects`, [#28001]). A key is
 * present only where its reader answers, exactly as {@link readMetaItem}
 * always spread them. `item` is the served item; it is read, never changed.
 *
 * ONE function for both callers: {@link readMetaItem}'s served exit and the
 * compiled-answer cache's hit (`meta-compile-cache.ts`), so a hit carries
 * what a miss carries, read now (ADR-0156 D3: none of these has a change
 * counter, so none of them is cached).
 */
export function liveItemTrailers(
    host: Pick<ProtocolHost, 'resolveCascadeDeleteObjects' | 'resolveDisabledActionsReader' | 'resolveFlowRegistrationReader'>,
    type: string, name: string, item: unknown,
): { registration?: FlowRegistration; disabledActions?: string[]; cascadeDeleteObjects?: string[] } {
    const readRegistration = host.resolveFlowRegistrationReader(type);
    const readDisabledActions = host.resolveDisabledActionsReader(type);
    const cascadeDeleteObjects = host.resolveCascadeDeleteObjects(type, name);
    return {
        ...(readRegistration ? { registration: readRegistration(name) } : {}),
        ...(readDisabledActions ? { disabledActions: readDisabledActions(item) } : {}),
        ...(cascadeDeleteObjects !== undefined ? { cascadeDeleteObjects } : {}),
    };
}

/**
 * [#43523, ADR-0150 D4, epic ruling 6817768147] The code step's item of a read
 * that names no package, when the registry answered a stored row the name
 * declines: a sealed type's package-less row (a page's, an app's) customizes
 * nothing, so the one enabled package that ships the name serves its own item.
 * The hydrated copy of the row sits in the registry's bare slot only when the
 * package registered after the hydration, so serving that copy answered the
 * same read by the order of registration; the read naming the shipper already
 * declines it by the same rule ({@link declinedCopyReplaced}).
 *
 * `item` is returned unchanged when it is no stored row (no tenant marker),
 * when no package or two or more hold the name (a disabled shipper's name is
 * withheld, two are refused, each by its own judgment), and when the lookup at
 * the holder answers another package's artifact. ⛔ Never a refusal, never
 * nothing in place of an item. A `flow` has its own half in the caller.
 */
function declinedStoredEntryReplaced(
    host: Pick<ProtocolHost, 'engine' | 'isStoredEntryOfDeclinedName' | 'lookupArtifactItem'>,
    request: { type: string; name: string },
    item: unknown,
    wantedMember: string | undefined,
): unknown {
    if (request.type === 'flow' || !isTenantAuthored(item)) return item;
    const registry = host.engine?.registry as { packageScopedHoldersOf?(type: string, name: string): readonly string[] | undefined } | undefined;
    const [holder, ...others] = registry?.packageScopedHoldersOf?.(request.type, request.name) ?? [];
    if (holder === undefined || others.length > 0) return item;
    const shipped = declinedCopyReplaced(host, request, { packageId: holder, registryHolders: [holder] }, item, wantedMember);
    return (shipped as { _packageId?: unknown } | null | undefined)?._packageId === holder ? shipped : item;
}

/** The body of `ObjectStackProtocolImplementation#readMetaItem`; the method's docblock there is its contract. */
/**
 * [#32607] The item's active rows a face read before {@link readMetaItem}
 * (`readItemActiveRows`, on the face's cache key), named by the type and name
 * they were read for: the read takes them only for that same item.
 */
export interface PrereadActiveRows {
    readonly type: string;
    readonly name: string;
    readonly rows: readonly StoredOverlayRow[];
}

export async function readMetaItem(host: Pick<ProtocolHost, 'artifactLockLayerAt' | 'convertStoredItem' | 'declinesStoredRow' | 'draftPublishJudgement' | 'engine' | 'findPairAddedMemberRow' | 'findServedOverlayRow' | 'foldObjectExtendersFromRegistry' | 'getServicesRegistry' | 'governServedObject' | 'isArtifactBacked' | 'isStoredEntryOfDeclinedName' | 'isStoredFlowEntryOfShippedName' | 'lookupArtifactItem' | 'overlayLockLayerAt' | 'packagelessAddress' | 'readItemActiveRows' | 'readItemFromMetadataService' | 'readVersionToken' | 'receiptVersion' | 'registryMemberServedAt' | 'resolveAppPackageIdKey' | 'resolveCascadeDeleteObjects' | 'resolveDisabledActionsReader' | 'resolveFlowRegistrationReader' | 'resolveRowlessExpandedView' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'servedLockState' | 'shippedArtifactsOf' | 'strictDraftReadAddress' | 'throwMetadataServiceUnavailable'>, request: {
        type: string, name: string, packageId?: string, state?: 'active' | 'draft', previewDrafts?: boolean,
        member?: string,
        /** [#34818] The draft read's user-sentence locales (`GetMetaItemRequestSchema.userTextLocales`). */
        userTextLocales?: readonly string[],
        /**
         * [#39001] One map per pass, for an in-process caller that reads several
         * drafts in one answer (the open MCP door's draft list): the strict
         * draft read's folded publish verdict takes its package's closure from
         * it, collected on the first draft and reused for the rest, exactly as
         * the caller's own judgements do (`draftPublishJudgement`'s
         * `packageClosures`). Absent ⇒ collected on this read, as before. No
         * wire door states it: every `/meta` and MCP read builds its request
         * from named keys, and only a `Map` is honoured, which no JSON body or
         * query string decodes to.
         */
        packageClosures?: Map<string, Promise<RuntimePendingDeclarations | undefined>>,
    }, opts: {
        face?: 'served' | 'execution'; activeRows?: PrereadActiveRows;
        /**
         * [#34348] The item face judged the read naming no package to serve
         * the environment's own package-unbound row beside two or more
         * enabled shippers (`servesEnvironmentRowBesideShippers`): the
         * package-scoped resolver's refusal of the shippers is not asked, the
         * row is read at no package's address, and no shipper lends it an
         * envelope.
         */
        environmentRow?: boolean;
        /**
         * [#42708] The item face's judgment of a draft a disable withholds
         * (`withheldByDisable`): the draft-overlay preview serves no draft it
         * withholds and answers the published read, as when none is stored.
         */
        withholdsDraft?: (draft: unknown) => Promise<boolean>;
    } = {}) {
    // #4432 — CANONICAL TYPE KEY. See {@link canonicalMetaType}.
    request = canonicalizeMetaRequestType(request);
    // [#23183] ADR-0048 §3.1: the app read keyed by PACKAGE ID, resolved
    // ONCE, here, to the package's one app read by its own name in that
    // package, so every step below (the stored row, the lock, the version
    // token) reads the app exactly as its by-name read does. See
    // {@link resolveAppPackageIdKey}.
    request = await host.resolveAppPackageIdKey(request);
    // [#22877] Ruling 6116165299 (Q2 i): ONE member of a bundled type is
    // addressed by name, the selector's or else the canonical one. Every
    // layer below answers that member or nothing — the stored row, the
    // code layer's member and the registry's.
    const member = resolveBundleMemberSelector(request.type, request.member);
    const wantedMember = bundleMemberDiscriminator(request.type, member);
    const isWantedMember = (candidate: unknown): boolean =>
        wantedMember === undefined || itemDiscriminator(request.type, candidate) === wantedMember;
    // [ADR-0150 D3, #31680 child E8] A read that names no package is a caller
    // with no package. For a type whose by-name readers consult
    // `(package, name)` (the registry's `readsByPackage`), the registry's
    // answer is the ONE package-scoped resolver's (`resolveItem`): the
    // environment's own item, else the unique package holder. A name two
    // packages hold is refused HERE, before any layer below is read, naming
    // both (a thrown `409 RESOURCE_CONFLICT`); it served the first registered.
    // Step 3 serves this answer in place of `getItem`'s, and nothing else
    // below changes. A read that names a package (`?package=`) is not a
    // caller: that address is the exact qualifier of child G1 (ADR-0150 D5),
    // judged below for every covered type.
    // [ADR-0150 D3, epic #31527] The read that names no package of a type
    // ADR-0150 addresses by `(package, name)` cannot be judged on an engine
    // whose registry cannot say how it reads the type, or reads it by
    // package with no resolver, or reads through `getItem` a type whose
    // names are scoped to the namespace (two packages may hold one): nothing
    // can count its holders, and `getItem` would serve the first match.
    // Refused here, before any layer is read ({@link refuseUnjudgeableByNameRead}).
    // Any other type the registry reads through `getItem` keeps that read,
    // as on `main` (seat ruling (a)): it narrows in its own reader card.
    if (!request.packageId) refuseUnjudgeableByNameRead(host, request, { kind: 'none' });
    const registry = host.engine?.registry;
    // [ADR-0150 D5, #31697] An object-less action two packages hold — two
    // namespaces may, once the action's one-holder rule narrowed to the
    // namespace — is refused here when the read names no package, naming
    // each (a thrown `409 RESOURCE_CONFLICT`), before any layer is read; it
    // served the first registered. So is a package's beside a package-less
    // item the environment's store does not hold (the platform's: host code
    // or a plugin), as the action doors refuse it; the store's own row is the
    // environment's and answers first. A disabled package holds nothing here.
    // [ADR-0150 D3, #32244] An action bound to an object is judged with it:
    // a name two enabled packages hold on ANY object key — two objects, an
    // object and none, or one object — is refused the same way, naming each
    // package with its object ({@link refuseActionHeldByPackages}). The
    // object-less judge's refusal is merged into that one (review 6781770671
    // S5), so a third package bound to an object is named beside two
    // object-less holders; alone, it is thrown as before.
    // [ADR-0150 D3, #32365] …over every holder, the package-less item
    // included: the environment's own answers first beside one package, the
    // platform's is refused beside any, and one enabled package's answers
    // even when a disabled package's registered first ({@link judgeBareActionRead}).
    // Step 3 serves that answer in place of `getItem`'s.
    let bareActionAnswer: { item: unknown } | undefined;
    if (!request.packageId && request.type === 'action') {
        let objectLessRefused: unknown;
        if (typeof registry?.refuseAmbiguousObjectLessAction === 'function') {
            try {
                await registry.refuseAmbiguousObjectLessAction(request.name, () => host.readItemActiveRows('action', request.name));
            } catch (error) {
                if (packageScopedRefusalOf(error) === undefined) throw error;
                objectLessRefused = error;
            }
        }
        bareActionAnswer = await judgeBareActionRead(host, request.name, objectLessRefused, opts.face);
    }
    // [ADR-0150 D1 bucket 1, ruling 6893582352 option A] A `doc` name two or
    // more enabled packages hold is refused here when the read names no
    // package, naming each, before any layer is read; the environment's own
    // item still answers first ({@link refuseAmbiguousBareDocRead}), [#34248]
    // and the service step below declines a package's copy in its place.
    const bareDocEnvironmentEntry = !request.packageId && request.type === 'doc'
        ? refuseAmbiguousBareDocRead(host, request.name, member)
        : undefined;
    const packagelessScopedRead: { item: unknown } | undefined =
        !request.packageId && opts.environmentRow !== true && typeof registry?.readsByPackage === 'function' && registry.readsByPackage(request.type)
            ? { item: registry.resolveItem(request.type, request.name, null, member) }
            : undefined;
    // [ADR-0150 D5, epic #31527 child G1] A read that names a package
    // (`?package=X`, and the qualified path `/meta/:type/:ns/:name` the doors
    // translate to it) is the EXACT qualifier: X's item with its bound
    // overlay, or a refusal naming every holder (`409 RESOURCE_CONFLICT`),
    // never another package's item. Judged before any layer is read
    // ({@link admitExactQualifier}); the answer the layers below reach is
    // checked against it once they have ({@link exactQualifierItem}).
    const exactAddress = await admitExactQualifier(host, {
        type: request.type, name: request.name, packageId: request.packageId, member,
    }, { storedRowBases: true });
    let item: unknown;
    // [ADR-0131 D6] Environment → code: the environment's stored row,
    // else the code packages' definition. No organization's row is read —
    // a legacy organization-scoped row is refused at boot
    // (the v18 boot refusal, ADR-0131 D10 item 5) and never served.
    // Studio's editor opens a draft buffer with `state: 'draft'`;
    // runtime loaders omit it and get the live published row.
    const readState: 'active' | 'draft' = request.state === 'draft' ? 'draft' : 'active';
    // [#24535] The serving decorations at this read's exits are the ONE
    // thing the two API faces do not share. The served face (and an
    // authoring caller) decorates as before; the execution face hands the
    // governed item back as resolved ({@link getMetaItemForExecution}).
    // Every read of `execution` below is one of those exits.
    const execution = opts.face === 'execution';
    const serveItem = <T>(resolved: T): T => (execution ? resolved : decorateMetadataItem(request.type, resolved));
    // [#29196] A served VIEW's `_diagnostics` also carries the lint's
    // `form-field-unknown` warnings ({@link withFormLayoutWarnings}), judged
    // against the object the registry serves for each name the view spells.
    // [#31866] …and its list views' `list-view-field-unknown` warnings
    // ({@link withListViewFieldWarnings}), against the same objects.
    // Applied at every served exit of this read, the draft ones included; a
    // warning, so `valid` is left as the schema answered it. The execution
    // face serves no `_diagnostics`. [#34901] Each object is folded with
    // every disabled package's `extend` contribution, as the save door folds
    // it ({@link viewLintObjectLookup}): a name such a package adds is a
    // stored field, not an unknown one.
    const serveViewLint = <T>(served: T): Promise<T> => (execution
        ? Promise.resolve(served)
        : withViewLintWarnings(request.type, served, viewLintObjectLookup(host.engine?.registry)));
    // [#26707] A served DRAFT is decorated as above and then told what its
    // publish would refuse: the runtime gate's verdict on the stored draft
    // body ({@link draftPublishVerdict}), folded into `_diagnostics`
    // ({@link withPublishVerdict}). Handed the row as stored — the body the
    // promotion reads, and [#29557] converts for its verdict exactly as the
    // promotion does — never the governed, converted or redacted copy this
    // read serves. The execution face serves no `_diagnostics`.
    // [#34818] …and, for a type whose editor shows them, what that publish
    // would still SAY: the gate's advisories, folded into
    // `_diagnostics.warnings` ({@link withPublishAdvisories}) in the user
    // sentence the request's locales pick, from the same single judgement.
    // [#39001] …against the package closure the caller's map holds, when an
    // in-process caller that judges several drafts in one pass hands one:
    // the closure is a function of the package alone, so the verdict is the
    // one this read folds without it, at one collection per package per pass
    // instead of one per draft read.
    const packageClosures = request.packageClosures instanceof Map ? request.packageClosures : undefined;
    const serveDraft = async <T>(resolved: T, row: { type?: unknown; metadata?: unknown; package_id?: string | null }): Promise<T> => {
        const served = await serveViewLint(serveItem(resolved));
        if (execution || !served || typeof served !== 'object') return served;
        const judgement = await host.draftPublishJudgement({
            type: request.type,
            name: request.name,
            // [ADR-0168 D4.7] A pair adjustment draft that cannot be read is judged as
            // the unreadable body; its bytes do not fail the read that names it.
            body: storedPairRowDocument(String(row.type ?? request.type), row),
            packageId: row.package_id ?? null,
            ...(request.userTextLocales !== undefined ? { userTextLocales: request.userTextLocales } : {}),
            ...(packageClosures ? { packageClosures } : {}),
        });
        const before = (served as { _diagnostics?: MetadataDiagnostics })._diagnostics;
        const refused = withPublishVerdict(request.type, request.name, before, judgement.refusals);
        const after = withPublishAdvisories(request.type, request.name, refused, judgement.advisories);
        return after === before ? served : { ...served, _diagnostics: after };
    };
    // ── [#20946, #20761 ruling rule 1, ADR-0126 §2 / §3] A shipped FLOW name ──
    //
    // `flow` is Regime C: the packaged base is locked, "⛔ Never silent
    // override, never an overlay read path". Since #20913 the flattened view
    // ({@link readFlattenedMetaItems}, both faces) serves a flow name the
    // loader's set holds from the loader's own entries alone, with two
    // predicates. This read applies the SAME two, and ⛔ no third precedence
    // path of its own:
    //  • the stored-row half, {@link isShippedFlowName}, judged by NAME —
    //    step 1 below does not adopt the stored row of such a name, whatever
    //    its package binding or the stamps its own body carries;
    //  • the registry half, {@link isStoredFlowEntryOfShippedName} — step 3
    //    does not serve the registry's bare copy of that row (the hydrated
    //    tenant row `getItem` answers first); the loader's entry is served.
    // Adopted, the row was served with the artifact's protection envelope
    // grafted over it (the merge at the end of this method): a stored body
    // answered as the package's definition by name, while the list answered
    // the loader's body for the same name.
    //
    // Scoped to the ACTIVE read. A draft is answered as a draft (the strict
    // `state: 'draft'` read and the `previewDrafts` arm), never under the
    // artifact's envelope, and the list's own preview arm is equally
    // unfiltered. Organization-scoped rows never reach this read
    // (ADR-0131 D6). What becomes of the stored rows themselves (keep, refuse, migrate) is
    // not decided here.
    //
    // ── [#21922, ADR-0062 D4, ADR-0126 §3] A code-defined DATASOURCE name ──
    //
    // The stored-row half covers a second name class, through the same
    // predicate ({@link declinesStoredRow}): a datasource name the host
    // registers from code ({@link isDeclaredCodeDatasource}). "Code wins on
    // collision": its code definition is the MetadataService's in-memory
    // registration, which step 2 serves, and a stored row under the name is
    // residue, never a layer of it. Adopted, the row was served here while
    // the list, the admin door and the boot restore all served the code
    // definition. This read needs no registry half for it: step 2 answers
    // before step 3's bare registry slot, which is where a hydrated copy of
    // the row sits. The row is still FOUND (`storedRowServed` below), so the
    // `/meta` DELETE that removes it as repair stays `deletable`. A draft
    // is answered as a draft, as above.
    const storedRowDeclined = readState === 'active' && host.declinesStoredRow(request.type, request.name);

    // [#23291, ADR-0048 §3.3, ADR-0070 TL;DR 1] The package whose stored
    // content a read that names no package serves: the address a save or
    // a delete naming none writes ({@link packagelessAddress}), read from
    // the item's ACTIVE rows at both states, as the draft save inherits
    // its package from them (#11087). For an item bound to exactly one
    // package, the read then serves what the read naming that package
    // serves (its own row, else the package-less one); otherwise any row,
    // the best-effort first match ADR-0048 §3.3 states.
    //
    // Before, it took the first row of any package. A save naming the
    // package beside the item's package-unbound row mints the package's
    // row and leaves the unbound one stored first, so this read kept
    // serving the unbound body while the package-less save wrote the
    // package's row, the package-less delete removed it, the list served
    // it, and this read's own `version` named it (#23165). The package-less
    // row is not converted or removed: ADR-0070 keeps it as a read-side
    // detail and a migration source, and it still stands in for every
    // package with no row of its own (ADR-0048 prefer-local).
    //
    // Content only: the lock is selected from the item's rows at the
    // address the `_lock` gate judges a package-less save at, below.
    //
    // [#23715, ADR-0048, ADR-0070 TL;DR 1] The strict draft read that names
    // no package takes its content from the draft its `version` names
    // ({@link strictDraftReadAddress}), the address the draft save, the
    // per-item publish and the draft discard naming none act on. The
    // active rows above say nothing about an item never published into a
    // package, so with drafts `[package-unbound, Q]` this read served the
    // first draft row the store returned under the package-unbound
    // draft's token, and a save pinned to that token wrote a row other
    // than the one read (#8907). The draft-overlay preview below shares
    // the address: it serves the draft the strict read serves.
    const draftContentAddress = !request.packageId && (readState === 'draft' || request.previewDrafts)
        ? await host.strictDraftReadAddress(request.type, request.name, member)
        : undefined;
    // [#24371] The item's ACTIVE rows, both spellings, read ONCE
    // ({@link readItemActiveRows}): the package-less binding, the served
    // row and the lock below each select from them by the `where` it would
    // have sent the store. They were five serial reads of the same rows,
    // on every `/data` request. [#10757 leg 6] On the API faces (served and,
    // [#24535], execution) the read goes through the overlay cache; an
    // authoring read is never kept.
    let activeRows: StoredOverlayRow[] | undefined;
    // [#32607] …or taken from the face that already read them for its
    // served-holder judgment, when they are this item's: still one read.
    const preread = opts.activeRows;
    if (readState === 'active' && preread !== undefined && preread.type === request.type && preread.name === request.name) {
        activeRows = [...preread.rows];
    } else if (readState === 'active') {
        try {
            activeRows = await host.readItemActiveRows(request.type, request.name, opts.face !== undefined);
        } catch (error) {
            // [#5532] Only an unprovisioned store holds no row; any other
            // failure is a read that did not happen, never "no row".
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
            activeRows = [];
        }
    }
    // [ADR-0150 D3] …less the rows hidden with a disabled package, where the
    // read names no package ({@link countedRowsOf}): its content and its
    // `version` come from the rows that count. The lock below keeps them all.
    const countedRows = activeRows === undefined || request.packageId
        ? activeRows
        : countedRowsOf(host.engine, request.type, request.name, member, activeRows);
    // The package-less binding ({@link packagelessReadAddress}'s), selected
    // from those rows; the `version` below ({@link readVersionToken})
    // takes the same binding instead of reading it again, [#43523] over the
    // enabled packages, as the save does ({@link packagelessSaveBinding}).
    const packagelessRows = readState === 'active' && !request.packageId
        ? await host.packagelessAddress(
            pluralToSingular(request.type), request.name, member, 'active', countedRows,
        )
        : undefined;
    // [#33904, ADR-0150 D4, ruling 6942962369] …except that the
    // environment's own action, a package-unbound row on an object no
    // package's row binds ({@link holdsEnvironmentOwnAction}), is a second
    // item of the name, never a package's customization: the read naming no
    // package serves it, and its `version`, where it served the one package
    // the rows are bound to.
    // [#34348] …and so is the environment's own package-unbound row of a name
    // two or more enabled packages ship, as the item face judged it.
    const environmentAction = packagelessRows !== undefined
        && (opts.environmentRow === true || holdsEnvironmentOwnAction(request.type, countedRows ?? []));
    const packagelessAddressed = environmentAction ? { ...packagelessRows, packageId: null } : packagelessRows;
    const packagelessBinding = packagelessRows === undefined || environmentAction
        ? packagelessAddressed?.packageId
        : packagelessSaveBinding(host, request.type, request.name, member, packagelessRows);
    // [#28238] The content, though, is {@link packagelessContentPackage}'s:
    // the code package that ships the name is a candidate too, so a row
    // another package stored under the name is not served for it.
    // [#32662] A pair address admitted at the one base whose stored row holds
    // the name serves that base's stored content ({@link admitExactQualifier}).
    const contentPackageId = exactAddress?.storedRowBase ?? (request.packageId || (environmentAction ? null : packagelessAddressed
        ? packagelessContentPackage(packagelessAddressed, host.shippedArtifactsOf(request.type, request.name))
        : undefined));

    // ADR-0033 draft-overlay preview (non-strict): when the caller opts in
    // (admin-gated upstream), prefer a `state='draft'` row if one exists, else
    // fall back to the active read below. This differs from the strict
    // `state:'draft'` mode, which 404s (`no_draft`) when no draft exists — the
    // render path must degrade to the published value, not error. The draft
    // item is tagged `_draft:true` so the UI can badge it.
    if (request.previewDrafts && readState !== 'draft') {
        try {
            // [#21716] The served-row resolution, on the draft partition
            // (ADR-0048 prefer-local, parity with the row read below) — see
            // {@link findServedOverlayRow}.
            // [#28409] A preview serves the package's name, so the
            // pending edit of its declared override is a candidate
            // ({@link servedOverlayRowCandidates}' `servedOverride`), as
            // in the list's draft-preview merge.
            const servedDraft = await host.findServedOverlayRow({
                type: request.type,
                name: request.name,
                state: 'draft',
                ...(draftContentAddress
                    ? { packageId: draftContentAddress.packageId }
                    : contentPackageId !== undefined ? { packageId: contentPackageId } : {}),
                ...memberOption(member),
                servedOverride: true,
            });
            let draftRec = servedDraft?.row;
            // [#23715, #42667] Two or more packages and no package-unbound
            // draft: the strict read's judgment ({@link
            // judgeAmbiguousDraftHolders}): two or more enabled draft holders
            // refused naming them, one served at its address, none (only
            // disabled packages hold drafts) no draft, so the active read
            // below answers.
            if (!draftRec && draftContentAddress?.bestEffort) {
                const judged = await judgeAmbiguousDraftHolders(host, request.type, request.name, member);
                if (judged.kind === 'refused') throw judged.error;
                draftRec = judged.kind === 'served'
                    ? (await host.findServedOverlayRow({
                        type: request.type, name: request.name, state: 'draft', packageId: judged.packageId, ...memberOption(member),
                    }))?.row
                    : undefined;
            }
            // [#32568, epic ruling 6817768147] At an exact address a sealed
            // type's package-less draft is declined, as the active row is
            // ({@link declinesPackageLessRowAt}): the active read below answers.
            if (draftRec && exactAddress && servedDraft?.overrideOf === undefined
                && isPackageLessRow(draftRec)
                && declinesPackageLessRowAt(host, request.type, request.name, draftRec as ServedOverrideRow)) {
                draftRec = undefined;
            }
            // [ADR-0168 D4.7] A pair adjustment draft whose body cannot be read
            // previews as unreadable, as the strict draft read serves it.
            const draftType = String(draftRec?.type ?? request.type);
            const pairDraft = draftRec && isPairAdjustmentType(draftType) ? readStoredPairRowBody(draftType, draftRec.metadata) : undefined;
            const draftItem = draftRec
                ? (pairDraft?.readable === false
                    ? unreadablePairRowItem(draftType, request.name, (draftRec as { package_id?: string | null }).package_id ?? undefined, pairDraft.reason)
                    : host.convertStoredItem(draftType, storedRowDocument(draftRec))) as any
                : undefined;
            // ADR-0160 D7: the stored seam yields no item of a draft row of the
            // retired action type, so there is no draft to preview and the
            // active read below answers, as the list read's draft arm does.
            if (draftItem === undefined) draftRec = undefined;
            if (draftRec) {
                let previewed = draftItem;
                if (previewed && typeof previewed === 'object') {
                    const recPkg = (draftRec as { package_id?: string | null }).package_id ?? undefined;
                    // [#28409] A declared override's draft previews as the
                    // overridden package's item, as its active row serves.
                    if (servedDraft?.overrideOf !== undefined && servedDraft.row === draftRec) {
                        previewed = { ...previewed, _packageId: servedDraft.overrideOf };
                    } else previewed = withRowBinding(previewed, recPkg); // [#28673] the column's package
                    (previewed as any)._draft = true;
                }
                // [#32568] …and the draft is judged at the address as the
                // strict draft read judges it ({@link exactQualifierItem}): an
                // overlay type's package-less draft of a name two or more
                // packages hold is refused naming every holder. A draft that
                // is not the address's own falls through to the active read.
                // [#42708] …and so does a draft a disable withholds, which the
                // strict draft read answers `404 NO_DRAFT` for.
                if ((!exactAddress || exactQualifierItem(host, request, exactAddress, previewed, member) === previewed)
                    && await opts.withholdsDraft?.(previewed) !== true) {
                    return {
                        type: request.type,
                        name: request.name,
                        item: await serveDraft(host.governServedObject(request.type, previewed), draftRec),
                    };
                }
            }
        } catch (error) {
            // [#5532] Falling through to the active read here would answer
            // "there is no draft for this item" from a read that never
            // reached the table the drafts live in.
            // [#32568] The exact address's refusal is an answer, never a store outage.
            if (packageScopedRefusalOf(error) !== undefined) throw error;
            host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
    }

    // 1. Customization overlay lookup (sys_metadata): the environment's
    //    row (ADR-0131 D6/D7: {@link findEnvironmentRow}) before falling
    //    through to the in-memory registry / MetadataService.
    //    ADR-0048 prefer-local (a package id prefers that
    //    package's row, then the package-less one, mirroring
    //    `SchemaRegistry.getItem(type, name, pkg)`). [#21716] The ONE
    //    served-row resolution — see {@link findServedOverlayRow}. It
    //    decides the CONTENT only; the lock is selected below from this
    //    read's address ([#21761]).
    // [#21899] Whether a stored row was found — the fact the origin-gated
    // repair's `deletable` reads ({@link servedLockState}).
    let storedRowServed = false;
    // [#41347] The stored row found, served or declined: the row a delete at
    // this read's address removes, when it stands there ({@link servedLockState}).
    let storedRow: { package_id?: unknown; metadata?: unknown } | undefined;
    // [#24395] The served draft row's per-key provenance — read off the
    // row this read serves, so it can never describe another body.
    let draftChanges: ReturnType<typeof storedDraftChanges>;
    // [#26707] The draft row this read serves, for its publish verdict.
    let servedDraftRow: { type?: unknown; metadata?: unknown; package_id?: string | null } | undefined;
    // [#42621] The one enabled package whose draft the strict draft read
    // naming no package serves beside disabled packages' drafts: the
    // address its `version` is read at.
    let draftServedAt: string | undefined;
    // [#31196] When the stored row whose content the active read adopts last
    // changed: the item's own `Last-Modified` ({@link withServedRowChangedAt}).
    // Unset for an item no stored row serves.
    let servedRowChangedAt: string | undefined;
    // [#42323] The stored row whose content the active read adopts, for the
    // delete at this read's address ({@link withServedStoredRow}).
    let adoptedRow: ServedStoredRow | undefined;
    try {
        // [#28409, ADR-0146 D8 item 2] The active read serves the
        // package's name, so its declared override is the first candidate
        // ({@link servedOverlayRowCandidates}' `servedOverride`). The
        // strict draft read answers the address a draft save writes, never
        // the pair's: it asks without it.
        const served = await host.findServedOverlayRow({
            type: request.type,
            name: request.name,
            state: readState,
            ...(readState === 'draft' && draftContentAddress
                ? { packageId: draftContentAddress.packageId }
                : contentPackageId !== undefined ? { packageId: contentPackageId } : {}),
            ...memberOption(member),
            ...(readState === 'active' ? { servedOverride: true } : {}),
        }, countedRows);
        let record = served?.row;
        // [#28802, #28390 ruling A] A member of a bundle the address's
        // package ships and does not ship at that member: the pair's own
        // added member is the address's, served from the pair's row under
        // the pair's binding (a dependent's member never is).
        if (!record && readState === 'active' && wantedMember !== undefined && typeof contentPackageId === 'string') {
            record = await host.findPairAddedMemberRow(request.type, request.name, contentPackageId, member, wantedMember, countedRows);
        }
        // [#23715] Two or more packages and no package-unbound draft: no
        // row stands at the address the save naming none resolves, and
        // that save is refused there.
        // [#42621, #42667] Whose draft is then served is
        // {@link judgeAmbiguousDraftHolders}' judgment, the one the preview
        // above and the layered draft layer take: two or more enabled draft
        // holders are refused naming them, one is served at its address
        // (the `version` below is read there), and none (only disabled
        // packages hold drafts) is no pending draft.
        if (!record && readState === 'draft' && draftContentAddress?.bestEffort) {
            const judged = await judgeAmbiguousDraftHolders(host, request.type, request.name, member);
            if (judged.kind === 'refused') throw judged.error;
            if (judged.kind === 'served') {
                draftServedAt = judged.packageId;
                record = (await host.findServedOverlayRow({
                    type: request.type,
                    name: request.name,
                    state: readState,
                    packageId: judged.packageId,
                    ...memberOption(member),
                }))?.row;
            }
        }
        storedRowServed = record !== undefined && record !== null;
        storedRow = storedRowServed ? record : undefined;
        // [#20946, #21922] The stored-row half — see `storedRowDeclined` above.
        // [#28412, ADR-0146 D9 item 1] Judged again on the row itself when
        // the name declines: a shipped flow name's declared override, the
        // row {@link findServedOverlayRow} serves first, is the packaged
        // flow, served as the list's slot serves it ({@link declinesStoredRow}).
        // [ADR-0150 D4] …and at an exact address for the row the address
        // declines ({@link declinesPackageLessRowAt}) under a name that does
        // not: an environment's action on the key of an action a package
        // ships inside its own object. It is no item of the package's.
        // [ADR-0150 D4] …and with no address, the same row on that key: the
        // name does not decline, the row does, as at the address. What runs
        // there is the package's action, which is no item of its own.
        const declinedAtAddress = isPackageLessRow(record) && (exactAddress !== undefined
            ? declinesPackageLessRowAt(host, request.type, request.name, record as ServedOverrideRow)
            : readState === 'active' && request.type === 'action' && !storedRowDeclined
                && host.declinesStoredRow(request.type, request.name, record as ServedOverrideRow));
        if (record && !declinedAtAddress && !(storedRowDeclined && host.declinesStoredRow(request.type, request.name, record as ServedOverrideRow))) {
            // [ADR-0168 D4.7] A pair adjustment row whose body cannot be read
            // is served as unreadable ({@link unreadablePairRowItem}), never a
            // failed read and never as the body it cannot read.
            const rowType = String(record.type ?? request.type);
            const pairReading = isPairAdjustmentType(rowType) ? readStoredPairRowBody(rowType, record.metadata) : undefined;
            const unreadableReason = pairReading !== undefined && !pairReading.readable ? pairReading.reason : undefined;
            const rowPkg = (record as { package_id?: string | null }).package_id ?? undefined;
            item = unreadableReason !== undefined
                ? unreadablePairRowItem(rowType, request.name, rowPkg, unreadableReason)
                : host.convertStoredItem(rowType, storedRowDocument(record));
            // Surface the persisted software-package binding (parity with
            // the list path in getMetaItems) so provenance/UI can read it.
            const recPkg = (record as { package_id?: string | null }).package_id ?? undefined;
            if (served?.overrideOf !== undefined && served.row === record && item && typeof item === 'object') {
                // [#28409] A declared override is served as the package's
                // item it overrides, as the list's slot serves it: under
                // that package's provenance, so the envelope below is the
                // overridden package's artifact's ({@link envelopePackageId}).
                item = { ...(item as Record<string, unknown>), _packageId: served.overrideOf };
            } else {
                // [#28673] The column's package, and only the column's ({@link withRowBinding}).
                item = withRowBinding(item, recPkg);
            }
            if (readState === 'draft') {
                draftChanges = storedDraftChanges((record as { draft_changes?: unknown }).draft_changes);
                servedDraftRow = record as { type?: unknown; metadata?: unknown; package_id?: string | null };
                // [#32568, ADR-0150 D4, epic ruling 6817768147] The strict draft
                // read at an exact address is judged as the active read judges
                // what it serves there: a sealed type's package-less draft is
                // declined ({@link declinesPackageLessRowAt}), an overlay type's
                // package-less draft of a name two or more packages hold is
                // refused naming every holder ({@link exactQualifierItem}), and
                // a draft that is not the address's own is no draft here.
                if (exactAddress && (
                    (served?.overrideOf === undefined && isPackageLessRow(record)
                        && declinesPackageLessRowAt(host, request.type, request.name, record as ServedOverrideRow))
                    || exactQualifierItem(host, request, exactAddress, item, member) !== item)) {
                    item = undefined;
                    draftChanges = undefined;
                    servedDraftRow = undefined;
                }
            } else {
                const stamped = record as { updated_at?: unknown; created_at?: unknown };
                servedRowChangedAt = canonicalIsoInstant(stamped.updated_at ?? stamped.created_at);
                adoptedRow = record as ServedStoredRow;
            }
        }
    } catch (error) {
        // [#5532] THE site this issue was raised on. Falling through to the
        // registry / MetadataService with `item` still `undefined` is what
        // let a storage outage arrive at the client as `not found` (active
        // read) or `NO_DRAFT` (draft read) — both of them claims about
        // authorship, made from a read that never happened.
        // [#32568] The exact address's refusal is an answer, never a store outage.
        if (packageScopedRefusalOf(error) !== undefined) throw error;
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }

    // Draft reads stop here — they intentionally do NOT fall through
    // to the runtime registry / MetadataService (which only know
    // about published values). When the draft row is missing we
    // throw `no_draft` (HTTP 404) so the REST contract is identical
    // to `POST /publish` on an empty slot: clients use a single
    // status code to decide "no pending edit" without sniffing
    // envelope shape. See ADR-0005 §draft-lifecycle.
    if (readState === 'draft') {
        if (item === undefined) throw noPendingDraftError(request.type, request.name);
        const governedDraft = host.governServedObject(request.type, item);
        return withServedStoredRow({
            type: request.type,
            name: request.name,
            item: servedDraftRow ? await serveDraft(governedDraft, servedDraftRow) : await serveViewLint(serveItem(governedDraft)),
            // [#22114] The draft row's version token — the one a draft save
            // (`?mode=draft`) at this address accepts as `If-Match`.
            // [#22877] The member's own row's, as a save of that member's
            // body addresses it.
            // [#43283] None where that save addresses another draft than the one served.
            version: draftContentAddress?.saveAddressesAnotherDraft ? null : await host.readVersionToken({ ...request, ...(draftServedAt !== undefined ? { packageId: draftServedAt } : {}), member }, 'draft'),
            // [#24395] `GetMetaItemResponseSchema.draftChanges`: present
            // only when the draft row's saves recorded at least one entry
            // — ⛔ never `[]` for a row that recorded none.
            ...(draftChanges ? { draftChanges } : {}),
        }, servedDraftRow);
    }

    // [#21761] The item-lock resolution's `overlay` layer, selected from
    // this read's ADDRESS ({@link overlayLockLayerAt}) by the selection
    // the `_lock` gate makes: the strictest lock among the item's stored
    // rows in scope, whichever package each is bound to. Not the row served
    // above, which is the address's preferred CONTENT (ADR-0048), and read
    // whether or not that row is adopted (a shipped flow name, #20946, and a
    // code-defined datasource name, #21922, do not serve their stored row,
    // and the gate binds it all the same).
    let overlayLockLayer: unknown;
    try {
        overlayLockLayer = await host.overlayLockLayerAt({
            type: request.type,
            name: request.name,
            packageId: request.packageId,
            object: undefined,
        }, { otherSpelling: true }, activeRows);
    } catch (error) {
        // [#5532] The same rule as the row read above: a lock read that did
        // not happen is not an unlocked item.
        host.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }

    // [#8027] An OBJECT's overlay row is a BASE LAYER, not a resolved
    // schema. ADR-0029 D9.2 defines the resolution as `overlay ?? own` with
    // the `extend` contributors folded ON — which is what
    // `SchemaRegistry.resolveObject` does for an overlay it knows about, and
    // what step 2 below already does (#7556) for the MetadataService copy.
    // Step 1 was the one adopter that served its layer verbatim, so a single
    // customisation row — an admin renaming the object's label in Studio —
    // silently dropped every extension-contributed field from this read, and
    // therefore from every writable form derived from it, while the data API
    // kept accepting and persisting those same fields.
    //
    // Placed AFTER the draft return on purpose: a draft is a pending edit of
    // the base layer, and folding it would show an author extension fields
    // inside the document they are editing and about to PUT back. Drafts were
    // never folded (before #7556 nothing was), so this leaves that asymmetry
    // exactly where it already was rather than widening this fix into it.
    //
    // No-op for every type but `object`, for an object nothing extends, and
    // for an item with no overlay row (`item` is still undefined here, and
    // step 2 / step 3 fold their own sources).
    if (item !== undefined) {
        item = host.foldObjectExtendersFromRegistry(request.type, request.name, item);
    }

    // [#34348 contract review S1] The item face judged this read to serve the
    // environment's own package-unbound row, so step 1 must have served it.
    // Where it did not (no such row read at no package's address), the read
    // never reaches the code layers, whose answer for a name two packages
    // ship follows registration order: it gives the resolver's refusal
    // naming the shippers, as it did before the judgment.
    if (opts.environmentRow === true && (item === undefined || storedItemPackageId(item) !== undefined)) {
        registry.resolveItem(request.type, request.name, null, member);
        throw new Error(`the environment's row of ${request.type} '${request.name}' was judged served and was not read`);
    }

    // 1b. [#21442] A view name with no stored row of its own that a stored
    //     view container in this caller's scope EXPANDS — the item the
    //     object door (`GET /meta/view?object=`) lists under this name,
    //     resolved by {@link resolveRowlessExpandedView} through the list
    //     read's own selection and expansion. Placed before steps 2 and 3
    //     because the list read's expansion wins over the MetadataService
    //     and registry items of the same name too; there, a name a package
    //     ships (`<object>.default` under a tenant overlay of that package's
    //     container) answered the packaged row while the list served the
    //     expansion, and on an unscoped kernel a hydrated registry copy
    //     answered only for an environment-wide container. ⛔ No
    //     kernel-specific branch: every kernel answers here.
    if (item === undefined) {
        const expanded = await host.resolveRowlessExpandedView(request);
        if (expanded !== undefined) item = expanded.item;
    }

    // 2. MetadataService (runtime-registered items: HMR-updated view/page/
    //    dashboard/agent/tool, plus FilesystemLoader-sourced items). This
    //    is consulted BEFORE the in-memory SchemaRegistry because the
    //    registry is a boot-time cache populated by `loadMetadataFromService`
    //    and is NOT invalidated on `MetadataManager.register()` (which is
    //    how the CLI dev watcher pushes recompiled metadata into the
    //    running server). Without this ordering, edits to `*.view.ts`
    //    source files appear to take effect (MetadataManager learns the
    //    new value) but reads continue to return the stale registry copy.
    // [#5840] `serviceDegraded` survives past the registry step below on
    // purpose — see the branch that reads it after step 3 for why the
    // verdict cannot be acted on here.
    let serviceDegraded: { degraded: boolean; errors: string[] } | undefined;
    if (item === undefined) {
        try {
            // Threads the caller's package id (ADR-0048) so a single-item
            // fetch is package-scoped: when two installed packages ship the
            // same type/name, the facade prefers the requester's own item.
            const fromService = await host.readItemFromMetadataService(
                request.type,
                request.name,
                request.packageId,
            );
            // [#32365] …unless a bare action read's judged answer says it is
            // another holder's ({@link serviceAnswerFitsBareAction}), [#32560]
            // or it is a disabled package's customization
            // ({@link servedFromDisabledHolder}).
            // [ADR-0150 D3, red line 2] …or, at an address naming a package
            // the exact qualifier does not judge, it is another package's item
            // ({@link serviceCopyOfAnotherPackage}): step 3 answers the
            // package's own item from the registry.
            const anotherPackagesCopy = exactAddress === undefined && fromService.data !== undefined && fromService.data !== null
                && serviceCopyOfAnotherPackage(host, request, fromService.data);
            if (fromService.data !== undefined && fromService.data !== null
                && !(bareActionAnswer && (!serviceAnswerFitsBareAction(bareActionAnswer, fromService.data)
                    || await servedFromDisabledHolder(host, request.name, fromService.data)))
                && !anotherPackagesCopy
                // [#34248, #34452] …or, at a bare doc read the environment's own
                // entry answers beside one or more holders, a package's copy
                // ({@link bareDocServiceCopyDisplacesEntry}): step 3 serves the entry.
                && !bareDocServiceCopyDisplacesEntry(bareDocEnvironmentEntry, fromService.data)) {
                // [#22877] …when it is the member this read addresses. The
                // service keys a type's items by name alone, so for a
                // bundle it holds whichever member it registered last, and
                // that one answered every member's read.
                // [#7556] A layer, not a resolved schema — see
                // {@link foldObjectExtendersFromRegistry}. No-op for every
                // type but `object`, and for an object nothing extends.
                if (isWantedMember(fromService.data)) {
                    item = host.foldObjectExtendersFromRegistry(
                        request.type, request.name, fromService.data,
                    );
                }
            } else if (fromService.degraded) {
                serviceDegraded = fromService;
            }
        } catch (error) {
            // [ADR-0150 D3, #32244] A package-scoped refusal is the store's
            // answer, naming every holder ({@link rethrowPackageScopedRefusal});
            // anything else is a MetadataService not available — fall through.
            const dropped = rethrowPackageScopedRefusal(host, request.type, error);
            // [ADR-0150 D3, #32560] …and a dropped one naming the service's
            // package-less item is judged here, on the served face
            // ({@link judgeDroppedServiceRefusal}).
            if (dropped !== undefined && !execution && !request.packageId && request.type === 'action') {
                const answer = await judgeDroppedServiceRefusal(host, request.name, dropped);
                if (answer !== undefined) item = answer.item;
            }
        }
    }

    // 3. In-memory SchemaRegistry (artifact-loaded out-of-box values, and
    //    items that bypass MetadataService — e.g. some object-schema
    //    extension chains registered by AppPlugin directly).
    //    Both control-plane (unscoped) and project kernels consult the
    //    registry. The previous guard that skipped the registry for
    //    project kernels was meant to prevent cross-project leakage at
    //    the LIST level — but for a single-item lookup the kernel's own
    //    `engine.registry` is project-local (each ObjectQL instance has
    //    its own SchemaRegistry), so reading from it is safe and
    //    necessary. Without this, project-kernel callers of
    //    `GET /api/v1/meta/object/<name>` 404 even though the object is
    //    registered and visible via the list endpoint.
    // [#22877] A bundled type's name addresses ONE member (ruling A, Q2 i):
    // the selector's, else the CANONICAL one. Step 1 read only that
    // member's stored row; when there is none, the member is the code
    // layer's — the artifact that ships it — and then the registry's, asked
    // for that member. The registry's bare-name read answers the canonical
    // member wherever it sits (its own [#22877] note); a member that no
    // layer holds answers nothing, so the door answers it as absent.
    // [#34682] …the canonical member included: naming no member is the
    // request that names it (the selector's contract), so a bundle that
    // ships or stores no canonical member answers this read as absent, as
    // `?member=<canonical>` and `/published` answer it.
    // [ADR-0150 D3/D5] Whether the answer below is the code layers' (the
    // artifact lookup and the registry), judged at the end of step 3.
    const reachedCodeLayers = item === undefined;
    if (item === undefined && wantedMember !== undefined) {
        const artifact = host.lookupArtifactItem(request.type, request.name, request.packageId, wantedMember);
        if (artifact !== undefined && isWantedMember(artifact)) item = artifact;
    }
    if (item === undefined) {
        // [ADR-0150 D3, #31680] The package-scoped resolver's answer, read
        // once above, for a caller with no package of a type it covers; no
        // first-composite read and no plural-spelling retry beside it.
        if (packagelessScopedRead) {
            item = declinedStoredEntryReplaced(host, request, packagelessScopedRead.item, wantedMember);
        } else if (bareActionAnswer) {
            item = bareActionAnswer.item;
        } else {
            // [ADR-0150 D3/D5, red line 2, #43611] The package named answers its
            // own item: the registry's package slot, never `getItem`'s bare slot
            // first, which a package-less entry of a name two packages hold
            // fills. Asked whether or not step 2 declined another package's copy
            // ({@link serviceCopyOfAnotherPackage}): the service holds the items
            // of the booted artifact alone, so of two packages installed on the
            // running server it holds none to decline, and the bare slot's
            // entry answered at both addresses. A package-less entry of a name
            // the package holds alone is bound to it, and answers here as it
            // did. A package that holds no item of the name reads `getItem`, as
            // before. Not an exact address (judged below) and ⛔ not an
            // `object`, whose definition `getItem` resolves over its contributors.
            if (request.packageId && exactAddress === undefined && request.type !== 'object') {
                const scoped = host.engine.registry as { getPackageScopedItem?(type: string, name: string, packageId: string, member?: string): unknown };
                if (typeof scoped.getPackageScopedItem === 'function') {
                    item = scoped.getPackageScopedItem(request.type, request.name, request.packageId, member);
                }
            }
            if (item === undefined) item = host.engine.registry.getItem(request.type, request.name, request.packageId, member);
            if (item === undefined) {
                const alt = otherCollectionSpelling(request.type);
                if (alt) item = host.engine.registry.getItem(alt, request.name, request.packageId, member);
            }
            // [ADR-0150 D3] …and beside an enabled package that ships the name,
            // a disabled package's stored row in the bare slot answers nothing:
            // the read answers what it answers without that row.
            item = servedInPlaceOfDisabledRow(host, request, item, activeRows ?? []);
        }
        // [#22877] A registry that does not narrow by member (a host
        // double, an older registry) can answer another member of the
        // bundle for a named one; that answer is not this member.
        // [#34682] …nor is the member the registry's bare-name read answers
        // for a bundle with no canonical member, when none was named: this
        // read addresses the canonical member ({@link resolveBundleMemberSelector}).
        if (wantedMember !== undefined && item !== undefined && !isWantedMember(item)) item = undefined;
        // [#20946] The registry half — see `storedRowDeclined` above.
        // `getItem` answers the bare slot first, and for a shipped flow name
        // that slot holds the hydrated stored row, which is not one of the
        // loader's entries; the loader's entry is the one the list serves.
        // [#21922] Flow-only: a code-defined datasource's definition is not
        // in the registry, and step 2 has already served it.
        if (host.isStoredFlowEntryOfShippedName(request.type, item)) {
            item = host.lookupArtifactItem(request.type, request.name, request.packageId);
        }
        // [#28802, #28390 ruling A] A bundle member on a base's address
        // (the package named, else the one whose content a read naming
        // none serves) is one that address serves: the registry's last
        // tier, the first composite match across packages (ADR-0048 §3.3),
        // no longer answers a dependent's member under the base's name.
        const memberAddress = request.packageId || (typeof contentPackageId === 'string' ? contentPackageId : undefined);
        if (item !== undefined && wantedMember !== undefined && memberAddress !== undefined) {
            item = host.registryMemberServedAt(request.type, request.name, memberAddress, item, member);
        }
    }
    // [#43523, epic ruling 6817768147] Whether the package-less stored row this
    // read found is declined and another body is served: the `version` below is
    // then `null`, never that row's token beside the shipped item. Judged here,
    // before the artifact's envelope restates the served item's provenance. A
    // row bound to the shipper keeps its token (the registry serves its body),
    // and so do a `flow` and an `action`, whose reads are judged above.
    const servesInPlaceOfDeclinedRow = packagelessScopedRead !== undefined && request.type !== 'flow'
        && storedRowDeclined && adoptedRow === undefined && isPackageLessRow(storedRow) && !isTenantAuthored(item);
    // [ADR-0150 D3/D5, red line 2] …and the code layers' answer at such an
    // address is the package's own item or nothing
    // ({@link registryAnswerAtAddress}): a package that holds no item of the
    // name answered `getItem`'s first composite, another package's item.
    if (reachedCodeLayers && exactAddress === undefined) {
        item = registryAnswerAtAddress(host, request, item, member, isWantedMember, { refuse: true });
    }

    // [#5840] The MetadataService half of the #5532 rule, and the last
    // moment it can be applied. The cached-read wrapper below this method
    // documents its 404 as "reaching here now means a real miss —
    // `getMetaItem` throws 503 rather than answering `undefined` when the
    // store could not be read". That was true of the overlay read only: a
    // metadata database the LOADERS could not reach was warn-logged inside
    // `MetadataManager` and arrived at step 2 as a plain `undefined`, so
    // the outage was served as `404 RESOURCE_NOT_FOUND` — a claim about
    // what the author declared, made from a read that never happened.
    //
    // Deliberately narrow, and deliberately after step 3: a registry hit is
    // a real declaration, so the answer contains no false claim and is
    // served exactly as before (possibly staler than the service copy — the
    // pre-existing ordering trade-off, not this issue's). Only when the
    // WHOLE chain resolved nothing does the degraded read change anything,
    // because only then would this method answer "no such item".
    // [ADR-0150 D5, child G1] An exact read never serves another package's
    // item: a layer above that answered one (the registry's first-composite
    // tier, a by-name service read) is replaced by the admitted holder's.
    // [#32568, epic ruling 6817768147] …and a registry or service copy of a
    // package-less row the address declines (a hydration put it in the bare
    // slot) is that declined row: the admitted holder's own item is served,
    // as before the hydration ({@link declinedCopyReplaced}).
    if (exactAddress) {
        const layered = item;
        item = exactQualifierItem(host, request, exactAddress,
            declinedCopyReplaced(host, request, exactAddress, item, wantedMember), member);
        if (item !== layered) adoptedRow = undefined;
    }

    if (item === undefined && serviceDegraded?.degraded) {
        host.throwMetadataServiceUnavailable(serviceDegraded.errors);
    }

    // Merge registered navigation contributions into a served app
    // (ADR-0029 D7) — parity with the getMetaItems list path so a
    // single-app fetch (GET /meta/app/<name>) also sees the contributed
    // menu entries, not just the empty group-anchor shell.
    if ((request.type === 'app' || request.type === 'apps') && item) {
        item = host.engine.registry.applyNavContributions(item);
    }

    // ADR-0010 §3.3 — artifact-level protection (lock/packageId) always
    // wins over any overlay row. The metadata service may return a
    // persisted overlay copy that pre-dates the artifact's `_lock`
    // declaration; we must consult the in-memory artifact registry
    // directly and let its protection envelope override.
    // ADR-0048 — scope the artifact lookup to the requested package so a
    // same-name collision grafts the OWNING package's provenance envelope
    // (`_packageId`), not whichever package registered first.
    // [#22024] …and, naming no package, to the package of the item served
    // above ({@link envelopePackageId}, the list's own rule), so the answer
    // wears the envelope of the package whose row, expansion or item it
    // serves. Before, a read naming no package took the first-registered
    // package's envelope, so a name two packages ship answered one
    // package's stored copy under the other package's `_packageId`.
    // [#23074] …and at the served item's own bundle member, whose artifact
    // alone may lend it an envelope ({@link mergeArtifactProtection}): a
    // member the package does not ship is served as the environment's own.
    // [#32501] …and, at an admitted exact address, at the package that
    // address reads, strictly ({@link exactAddressArtifact}): never the
    // first registered holder the pair id's lookup fell back to.
    // [ADR-0150 D4, #33456] …and, for an action, at the served item's own
    // owner key: an artifact another object binds the name to is another
    // item, and lends this one no envelope ({@link artifactOwnerKeyOf}).
    // [#38659, ruling 6942962369] …and the environment's own entry, served
    // first beside one or more holders, wears none at all
    // ({@link servesEnvironmentOwnItem}): never the first registered holder's.
    const artifactOwner = artifactOwnerKeyOf(request.type, item);
    const artifactItem = exactAddress
        ? exactAddressArtifact(exactAddress, (packageId) => host.lookupArtifactItem(
            request.type, request.name, packageId, bundleMemberOf(request.type, item), artifactOwner,
        ))
        : servesEnvironmentOwnItem(bareDocEnvironmentEntry, item)
            || (opts.environmentRow === true && storedRowServed && storedItemPackageId(item) === undefined)
        ? undefined
        : host.lookupArtifactItem(
            request.type, request.name, envelopePackageId(request.packageId, item), bundleMemberOf(request.type, item),
            artifactOwner,
        );
    // [#34402 ruling A, R2] …and a package's own item of a name another
    // package ships ({@link isOwnPackageItem}) wears no other package's
    // envelope. An action read naming no package that serves hr's own item
    // (crm, the shipper, disabled) asked the artifact lookup at hr, whose
    // by-name fallback answers crm's artifact; the item went out under crm's
    // `_packageId` and the served face withheld it as a disabled package's.
    // [#44111] …and a package's own published `view` ({@link isOwnViewRow}),
    // whose literal name keeps it out of {@link isOwnPackageItem}: the read
    // naming hr served hr's own view under crm's stamp, where the list naming
    // hr serves it under hr's.
    const ownItemPackage = exactAddress === undefined ? storedItemPackageId(item) : undefined;
    const envelopeArtifact = artifactItem !== undefined && ownItemPackage !== undefined
        && (artifactItem as { _packageId?: unknown } | null)?._packageId !== ownItemPackage
        && (isOwnPackageItem(host.engine, request.type, request.name, ownItemPackage, item)
            || isOwnViewRow(host.engine, request.type, request.name, { package_id: ownItemPackage, metadata: item }))
        ? undefined
        : artifactItem;
    // [#21738] The lock is the one item-lock resolution's, over the layers
    // this read resolved from its address: [#21803] every installed
    // package that ships the name ({@link artifactLockLayerAt}), never the
    // one artifact the content above came from, and [#21761] the rows in
    // scope.
    const itemLock = resolveItemLock({
        artifact: host.artifactLockLayerAt({
            type: request.type,
            name: request.name,
            packageId: request.packageId,
            // [#44622] …the action served, of two one package ships under the name.
            object: lockedObjectOf(request.type, item),
        }),
        overlay: overlayLockLayer,
    });
    // [#21761, #21803] …and the body carries that answer's lock family, so
    // it states the lock the envelope below reports. [#24535] On the
    // execution face `decorated` is that governed body undecorated.
    let decorated = serveItem(
        host.governServedObject(
            request.type,
            mergeArtifactProtection(request.type, item, envelopeArtifact, itemLock),
        ),
    );
    // ADR-0047 — list views additionally get reference-integrity
    // diagnostics (userFilters/tabs fields must exist on the source
    // object, kanban groupBy must be select-like). Zod cannot see
    // across documents; merge the cross-document errors into the
    // same `_diagnostics` envelope. Defensive: a failed lookup must
    // never break a read. [#24535] Served only: a serving decoration.
    if (!execution && (request.type === 'view' || request.type === 'views') && decorated && typeof decorated === 'object') {
        try {
            const viewDoc = decorated as Record<string, any>;
            const sourceObject = viewDoc?.object
                ?? viewDoc?.data?.object
                ?? viewDoc?.objectName
                ?? viewDoc?.list?.data?.object;
            const objectDef = typeof sourceObject === 'string'
                ? host.engine.registry.getObject(sourceObject)
                : undefined;
            if (objectDef) {
                const refs = computeViewReferenceDiagnostics(viewDoc, objectDef as any);
                if (!refs.valid) {
                    const prior = viewDoc._diagnostics;
                    decorated = {
                        ...viewDoc,
                        _diagnostics: {
                            valid: false,
                            errors: [
                                ...(prior && prior.valid === false && Array.isArray(prior.errors) ? prior.errors : []),
                                ...(refs.errors ?? []),
                            ],
                        },
                    } as typeof decorated;
                }
            }
        } catch { /* reference diagnostics are best-effort */ }
    }
    // [#29196] …and the lint's form-layout warnings, [#31866] and list-view
    // field warnings, after the reference merge above (which rebuilds
    // `_diagnostics` from its errors alone).
    decorated = await serveViewLint(decorated);
    // ADR-0010 — surface lock/provenance flags so Studio can render
    // the correct affordances without a second round trip. [#21670] They
    // report the write doors' verdicts — see {@link servedLockState}.
    // [#21738] The lock is the one item-lock resolution's (above), over the
    // layers this read resolved — never the served document's `_lock`.
    const artifactBacked = host.isArtifactBacked(request.type, request.name);
    // [#34402] …at the address this read names ({@link servedLockState}).
    const lockState = host.servedLockState(
        request.type, request.name, decorated, artifactBacked, itemLock, storedRowServed, request.packageId, storedRow,
    );
    // [#23316] Beside `lock`, never inside `item`: the automation engine's
    // verdict on this flow ({@link resolveFlowRegistrationReader}), for an
    // item this read serves. The draft returns above carry none — a
    // pending body is not what the engine holds. [#24535] Served only, as
    // the list's `registrations` are: the execution face carries none.
    // [#27842] …and, on an `object` read, the names in `item.actions` the
    // activation ledger switches off ({@link resolveDisabledActionsReader}),
    // beside the item on the same terms: served face only, none on the
    // draft returns above, `item` untouched.
    // [#28001] …and the objects a delete of one of its records can cascade
    // into ({@link resolveCascadeDeleteObjects}), on the same terms.
    // [#34206] The three are read by ONE function, {@link liveItemTrailers},
    // which the compiled-answer cache (`meta-compile-cache.ts`) also calls on
    // every hit: they are live per call, never part of a cached answer.
    const trailers = !execution && decorated !== undefined && decorated !== null
        ? liveItemTrailers(host, request.type, request.name, decorated)
        : {};
    // [#31196] …and, off the record, when the stored row it serves last
    // changed ({@link withServedRowChangedAt}), for the cached read's
    // `lastModified`. [#42323] …and which stored row that is, off the record
    // too ({@link withServedStoredRow}), for the delete at this address.
    return withServedStoredRow(withServedRowChangedAt({
        type: request.type,
        name: request.name,
        item: decorated,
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
        // [#22114] The active row's version token ({@link readVersionToken}),
        // [#44842] on the API faces made of the rows read above ({@link servedVersionToken}).
        // No row was found at any candidate this read consults — which
        // include the save's own address — so `null` needs no second read.
        // [#43523] …nor where another body is served in place of the row found.
        // ABSENT on a `previewDrafts` read: it serves a pending draft where
        // one exists and the active item where none does, so no single
        // lifecycle's token describes it, and it is a render path — an
        // editor reads `state: 'draft'` or the plain read.
        ...(request.previewDrafts
            ? {}
            : {
                version: storedRowServed && !servesInPlaceOfDeclinedRow
                    ? await servedVersionToken(host, { ...request, member }, packagelessBinding, opts.face === undefined ? undefined : activeRows)
                    : null,
            }),
        ...trailers,
    }, servedRowChangedAt), adoptedRow);
}
