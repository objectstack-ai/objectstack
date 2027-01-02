// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#25467 cut 6] The save door's refusals of `ObjectStackProtocolImplementation`
 * — the item-name grammar (`refuseUngrammaticalMetaItemName`), the default
 * record page and external-binding refusals (`defaultRecordPageSaveRefusal`,
 * `externalBindingSaveRefusal` with `externalBindingDatasourceDefinition` and
 * `objectsBoundExternallyTo`), the anonymous elevated-flow pair
 * (`anonymousElevatedFlowRefusal`), the authored lock family
 * (`authoredLockFamily`), the write binding (`saveWriteBinding`) and the
 * namespace-prefix check (`objectNamespacePrefixViolation`) — moved out of
 * `protocol.ts` whole. Three members between them stay in the class:
 * `refuseUnmintableMetaType` and `metaTypeNamespaceExists`, whose
 * environment-row read `check-durability-degradation-log-level` follows through
 * `saveMetaItem`, and `viewContainerNameCollisionRefusal` (with its one helper,
 * `overlaidShippedContainerViewNames`), a `lookupArtifactItem(` site that
 * `protocol.lookup-artifact-item-call-sites.test.ts` reads in `protocol.ts`.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `ObjectStackProtocolImplementation` method of the same name as it stood,
 * re-indented one level and otherwise unedited: the same reads, made as the
 * same principal, refusing exactly where they did with the same codes and
 * messages. The module-level declarations only these bodies read
 * (`LOCK_FAMILY_KEYS`, `lockFamilyOf`, `sameLockFamily`, `withLockFamily`,
 * `authoredLockFamilyRefusal`) moved with them, also unedited.
 *
 * ## How the moved bodies reach the class
 *
 * The shape #23050 set for `rest-server.ts` (its `data-action-routes.ts`
 * header carries the full reasoning), as `protocol-batch-data.ts` applies it.
 * The class keeps every method — the published `dist/*.d.ts` lists each one's
 * name, docblock and declared signature — and each body is one literal of
 * exactly the {@link SaveDoorRefusalHost} members that method reads, plus a
 * `.call`. A method is handed over as a closure that calls it on the protocol
 * at call time, so a test double or spy set on the instance is still the one
 * the body reaches, and the moved bodies that call one another do so through
 * the protocol, exactly as before.
 *
 * The fields the bodies read, `engine` and `getServicesRegistry`, go as
 * GETTERS, so each read happens when the body makes it: tests replace them on
 * a constructed protocol.
 *
 * The other module-level declarations the bodies read stay in `protocol.ts`,
 * where code that did not move reads them too, and are imported from there:
 * the module cycle is evaluation-safe because every one of them is read only
 * inside a function body, never while the two modules are first evaluated.
 * `index.ts` names what it publishes from `protocol.ts` one by one, so the
 * `export` they gained for this keeps them off the published surface, and
 * nothing re-exports this module, so the published surface does not move.
 */

import { lockedObjectOf } from './action-lock-object.js';
import type { ObjectStackProtocolImplementation, MetadataIssueEntry, MetadataWriteFace } from './protocol.js';
import { overlaySchemaDeclaredKey, specValidationFindings } from './protocol.js';
// [ADR-0138 D2b] The one cross-item judge of the anonymous flow endpoint ×
// `runAs: 'system'` flow pair, and the flow-direction refusal it words — see
// `anonymousElevatedFlowRefusal`.
import {
    anonymousElevatedFlowPairs,
    elevatedFlowAnonymousEndpointsMessage,
    type AnonymousFlowDoorCandidate,
} from '@objectstack/spec/api';
import { resolveItemLock, withItemLockFamily } from './item-lock.js';
import type { ItemAddress } from './item-lock.js';
import { describeCallerlessPermissionSetUses, isFederatedObject, packagelessRowStandsAgainst, PackageScopedNameRefusedError, permissionSetHoldersMeet } from '@objectstack/core';
import type { CallerlessPermissionSetUse } from '@objectstack/core';
import { isPairOf, itemDiscriminator } from '@objectstack/metadata-core';
import { installedManifestsOfEngine } from './installed-manifests.js';
import { externalBindingDatasourceRefusal, injectedSystemColumnDefs, resolveInjectedSystemColumns, SeedSchema } from '@objectstack/spec/data';
import { METADATA_ITEM_NAME_PATTERN } from '@objectstack/spec/shared';
import { PLATFORM_CAPABILITY_NAMES } from '@objectstack/spec/security';
import { defaultRecordPageObject } from '@objectstack/spec/ui';
import { MetadataProtectionFields, findNamespaceObjectNameClashes, validateObjectNamespacePrefix, type NamespaceHolder } from '@objectstack/spec/kernel';
// [#29898] The one walk of which picklists an object body's fields name — the
// boot audit's. (The `os validate` door reads the parsed artifact with its own
// walk and agrees with this door by pin, not by sharing it.) ⛔ Never a second
// walk here.
import { collectPicklistReferences } from '@objectstack/metadata/picklist-references';
import { otherPackagesExtensionsOf } from './protocol-authoring-gate.js';
import { OBJECT_EXTENSION_TYPE } from './protocol-object-extension-item.js';

/** The lock family `body` carries: each member with a value, and nothing else. */
function lockFamilyOf(body: unknown): Record<string, unknown> {
    const family: Record<string, unknown> = {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) return family;
    for (const key of LOCK_FAMILY_KEYS) {
        const value = (body as Record<string, unknown>)[key];
        if (value !== undefined) family[key] = value;
    }
    return family;
}

/** Do two lock families state the same members with the same values? */
function sameLockFamily(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
    return LOCK_FAMILY_KEYS.every((key) => a[key] === b[key]);
}

/**
 * [ADR-0010 §3.5 and §4.1] The save door's refusal of a body whose lock family
 * would set, change or remove the item's lock: an author's write never does
 * any of the three. See {@link ObjectStackProtocolImplementation.authoredLockFamily}
 * for what is judged against what, and for the echo it accepts.
 *
 * The refusal family {@link protectionBlockRefusal} gives the `protection`
 * block, at the same position: `VALIDATION_ERROR` / 400, no code minted, the
 * prescription first because a 4xx message crosses the REST boundary bounded
 * at 500 characters with its tail truncated. It is located twice: the message
 * names every `_lock*` key the body sent, and `issues[]` carries each as a
 * path, the shape the Studio designer keys on. The remedy is to remove them —
 * a body that sends no `_lock*` key keeps the lock the item has — and the
 * door it names for a lock is the one ADR-0010 states: a code package's
 * loader, translating `protection` (Phase 4.3).
 */
function authoredLockFamilyRefusal(
    type: string,
    saveName: string,
    sent: Record<string, unknown>,
    served: Record<string, unknown>,
): Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] } {
    const keys = LOCK_FAMILY_KEYS.filter((key) => sent[key] !== undefined);
    const servedLock = served._lock ?? 'none';
    const sentLock = sent._lock ?? 'none';
    const effect = servedLock === 'none'
        ? (sentLock === 'none' ? 'add lock keys to it' : 'set a lock on it')
        : sentLock === 'none' ? 'remove its lock' : 'change its lock';
    const err = new Error(
        `Remove ${keys.map((key) => `\`${key}\``).join(', ')} from ${type} '${saveName}' and send it again. `
        + `Nothing was written. They would ${effect}, and the metadata API never sets, changes or removes a lock: `
        + 'an item saved here is authored in this system (ADR-0010 §3.5). To lock an item, declare `protection` '
        + "on it in a code package's source, where the package loader translates it into the item's lock "
        + '(ADR-0010 Phase 4.3).',
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.issues = keys.map((key) => ({
        path: key,
        message: "Not accepted through the metadata API: only a code package's loader sets an item's lock. "
            + 'Sent back exactly as a read of this item serves it, the key is accepted and ignored.',
        code: 'custom',
    }));
    return err;
}

/**
 * `body` carrying exactly `family` as its lock family: every member `family`
 * states, and no other `_lock*` key. Returns `body` itself when nothing
 * changes, and a copy otherwise, so a caller's own body is never mutated.
 */
function withLockFamily(body: Record<string, unknown>, family: Record<string, unknown>): Record<string, unknown> {
    const unchanged = LOCK_FAMILY_KEYS.every((key) =>
        family[key] === undefined ? !Object.prototype.hasOwnProperty.call(body, key) : body[key] === family[key]);
    if (unchanged) return body;
    const out: Record<string, unknown> = { ...body };
    for (const key of LOCK_FAMILY_KEYS) {
        if (family[key] === undefined) delete out[key];
        else out[key] = family[key];
    }
    return out;
}

/**
 * [ADR-0010 §3.3] The lock family: the `_lock*` members of the protection
 * envelope every metadata type spreads (`MetadataProtectionFields`), read off
 * that declaration so this file keeps no list of its own.
 */
const LOCK_FAMILY_KEYS: readonly string[] = Object.freeze(
    Object.keys(MetadataProtectionFields).filter((key) => key.startsWith('_lock')),
);

/**
 * The `ObjectStackProtocolImplementation` members the functions below read —
 * every one of them, and no other; each function's `this` is the `Pick` of the
 * members IT reads. Each is typed AS the class member (an indexed access on
 * the class), so a change to a member's signature on the class is a change
 * here too, and naming a member the class does not have is a compile error.
 * See the module header for which members are getters.
 */
export interface SaveDoorRefusalHost {
    artifactLockLayerAt: ObjectStackProtocolImplementation['artifactLockLayerAt'];
    readonly engine: ObjectStackProtocolImplementation['engine'];
    externalBindingDatasourceDefinition: ObjectStackProtocolImplementation['externalBindingDatasourceDefinition'];
    getOverlayRepo: ObjectStackProtocolImplementation['getOverlayRepo'];
    readonly getServicesRegistry: ObjectStackProtocolImplementation['getServicesRegistry'];
    listDrafts: ObjectStackProtocolImplementation['listDrafts'];
    objectsBoundExternallyTo: ObjectStackProtocolImplementation['objectsBoundExternallyTo'];
    overlayLockLayerAt: ObjectStackProtocolImplementation['overlayLockLayerAt'];
    readActiveOverlayRows: ObjectStackProtocolImplementation['readActiveOverlayRows'];
    readMetaItem: ObjectStackProtocolImplementation['readMetaItem'];
    rethrowUnlessMetadataStoreUnprovisioned: ObjectStackProtocolImplementation['rethrowUnlessMetadataStoreUnprovisioned'];
    storedOverlayEntries: ObjectStackProtocolImplementation['storedOverlayEntries'];
}

/** The body of `ObjectStackProtocolImplementation#refuseUngrammaticalMetaItemName`; the method's docblock there is its contract. */
export function refuseUngrammaticalMetaItemName(request: { type: string, name: string }): void {
    if (METADATA_ITEM_NAME_PATTERN.test(request.name)) return;
    const err = new Error(
        `${JSON.stringify(request.name)} is not a legal metadata item name. `
        + `Item names are lowercase snake_case segments, optionally dot-qualified — `
        + `/^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$/ — e.g. 'crm_lead' or 'crm_lead.pipeline'. `
        + `No slashes, spaces, uppercase, empty segments, or leading/trailing dots. `
        + `The compound '<section>/<name>' spelling is retired: qualify with a dot `
        + `('crm_lead.pipeline') and express containment structurally, never with a `
        + `separator inside the identity string.`,
    );
    (err as any).code = 'INVALID_REQUEST';
    (err as any).status = 400;
    throw err;
}

/** The body of `ObjectStackProtocolImplementation#defaultRecordPageSaveRefusal`; the method's docblock there is its contract. */
export async function defaultRecordPageSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'storedOverlayEntries'>,
    type: string,
    item: unknown,
    saveName: string,
    verb: 'saved' | 'published' | 'restored' = 'saved',
): Promise<(Error & { code: 'DEFAULT_RECORD_PAGE_CONFLICT'; status: 422 }) | undefined> {
    if (type !== 'page') return undefined;
    // Every slot the page holds: its object's default (no app), and the record
    // page of its object inside each app its `apps` names (ruling A on
    // objectstack#28979) — each judged by the one reading, `defaultRecordPageObject`.
    const slots: Array<{ object: string; app?: string }> = [];
    const object = defaultRecordPageObject(item);
    if (object !== undefined) slots.push({ object });
    const apps = (item as { apps?: unknown } | null | undefined)?.apps;
    if (Array.isArray(apps)) {
        for (const app of new Set(apps.filter((a): a is string => typeof a === 'string'))) {
            const scoped = defaultRecordPageObject(item, app);
            if (scoped !== undefined) slots.push({ object: scoped, app });
        }
    }
    if (slots.length === 0) return undefined;

    let records: any[] = [];
    try {
        // [ADR-0131 D6] A save lands environment-wide, so the pages it meets
        // are the environment-wide rows.
        records = await this.readActiveOverlayRows({ type });
    } catch (error) {
        this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    const stored = this.storedOverlayEntries({ type }, records);
    const storedNames = new Set(stored.map((entry) => entry.name));
    const registry = this.engine.registry;

    // `shipped`: a page a package ships through the registry, which no save
    // can edit; a stored row (bound to a package or not) is editable here.
    type Holder = { page: string; packageId?: string; shipped: boolean };
    for (const { object, app } of slots) {
        const holders: Holder[] = [];
        for (const entry of stored) {
            if (entry.name === saveName || defaultRecordPageObject(entry.data, app) !== object) continue;
            holders.push(entry.packageId
                ? { page: entry.name, packageId: entry.packageId, shipped: false }
                : { page: entry.name, shipped: false });
        }
        if (typeof registry?.defaultRecordPageHoldersOf === 'function') {
            const registered = (app === undefined
                ? registry.defaultRecordPageHoldersOf(object)
                : registry.defaultRecordPageHoldersOf(object, app)) as Array<
                { kind: 'package'; packageId: string; page: string } | { kind: 'environment'; page: string }
            >;
            for (const holder of registered) {
                if (holder.page === saveName || storedNames.has(holder.page)) continue;
                holders.push(holder.kind === 'package'
                    ? { page: holder.page, packageId: holder.packageId, shipped: true }
                    : { page: holder.page, shipped: false });
            }
        }
        if (holders.length === 0) continue;

        const seen = new Set<string>();
        const unique = holders.filter((h) => {
            const key = `${h.packageId ?? ''}|${h.page}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        });
        const describe = (h: Holder) =>
            h.packageId ? `page '${h.page}' of package '${h.packageId}'` : `page '${h.page}', authored in this system`;
        const named = unique.map(describe);
        const others = named.length === 1 ? `${named[0]} already is` : `${named.join(' and ')} already are`;
        const message = app === undefined
            ? `Default record page conflict: page '${saveName}' cannot be ${verb} as the default record page of object `
                + `'${object}': ${others}. `
                + (unique.some((h) => h.shipped)
                    ? `Save '${saveName}' with \`isDefault: false\`: a page a package ships stays the default unless the `
                      + `deployment is composed without that package's page.`
                    : `Save '${saveName}' with \`isDefault: false\`, or first save ${unique.map((h) => `'${h.page}'`).join(' and ')} `
                      + `with \`isDefault: false\` to make '${saveName}' the default instead.`)
                + ` At most one \`isDefault: true\` record page may exist for an object `
                + `in a deployment: the record view opens that page with no tie-break.`
            : `Default record page conflict: page '${saveName}' cannot be ${verb} as the record page of object `
                + `'${object}' in app '${app}': ${others}. `
                + (unique.some((h) => h.shipped)
                    ? `Save '${saveName}' without '${app}' in \`apps\`: a page a package ships stays that app's page unless the `
                      + `deployment is composed without that package's page.`
                    : `Save '${saveName}' without '${app}' in \`apps\`, or first save ${unique.map((h) => `'${h.page}'`).join(' and ')} `
                      + `without it to make '${saveName}' that app's page instead.`)
                + ` At most one record page may name an app in \`apps\` for an object: that app's record view `
                + `opens it with no tie-break.`;
        const err = new Error(message) as Error & {
            code: 'DEFAULT_RECORD_PAGE_CONFLICT'; status: 422; object: string; app?: string; holders: readonly Holder[];
        };
        err.code = 'DEFAULT_RECORD_PAGE_CONFLICT';
        err.status = 422;
        err.object = object;
        if (app !== undefined) err.app = app;
        err.holders = unique;
        return err;
    }
    return undefined;
}

/**
 * The packages the engine registry says hold the permission-set name `name` —
 * the registry's OWN reading of who holds a security-catalog name: the package
 * half of the reading its cold-boot check refuses with, a name held through an
 * item a package registered under its id (its composite slot) or through the
 * package's install claim, never through the bare slot, built-in names skipped.
 * One reading of "who holds a name", never a second one beside the cold boot's
 * (maintainer ruling letter B on #22371, record 6074838935).
 *
 * `@objectstack/objectql` exports that reading as
 * `findPackageHeldSecurityCatalogNames(registry)`, which answers
 * `registry.packageHeldSecurityCatalogNames()`. This package cannot import
 * `@objectstack/objectql` — it would form a cycle (`host-engine.ts`) — so it
 * asks the same member of the host's registry, the way it asks the registry's
 * `defaultRecordPageHoldersOf` for the default-record-page rule. The objectql
 * suite `protocol-permission-set-name-registry-reading.test.ts` holds the seam
 * from the side that sees both: it drives the doors over a real
 * `SchemaRegistry`, so a rename of the member reds there. A host registry with
 * no such member answers no package-held name, as one without `getItem` did.
 *
 * Not caught: the reading is in memory, and a throw from it is a fault to
 * surface, never "nobody holds the name".
 */
export function registryPackageHoldersOf(registry: unknown, name: string, catalogType: 'permission' | 'capability' | 'position' = 'permission'): readonly string[] {
    const read = (registry as { packageHeldSecurityCatalogNames?: unknown } | null | undefined)
        ?.packageHeldSecurityCatalogNames;
    if (typeof read !== 'function') return [];
    const held: unknown = read.call(registry);
    if (!Array.isArray(held)) return [];
    const holders = new Set<string>();
    for (const entry of held as Array<{ catalogType?: unknown; name?: unknown; packageIds?: unknown } | null>) {
        if (entry?.catalogType !== catalogType || entry.name !== name || !Array.isArray(entry.packageIds)) continue;
        for (const id of entry.packageIds) if (typeof id === 'string' && id !== '') holders.add(id);
    }
    return [...holders];
}

/**
 * The body of `ObjectStackProtocolImplementation#permissionSetNameCollisionRefusal`;
 * the method's docblock there is its contract.
 *
 * [#35157] It judges a `capability` too, by the same two holder readings and
 * the same envelope, with two differences the type itself makes: a
 * capability's name is ONE per deployment (a grant and a requirement match
 * it by string, whichever package declared it), so every holder meets every
 * other; and a curated platform capability's name is refused outright, before
 * any read (ADR-0090 D5 revision, boundary 1: the platform floor is
 * absolute), because a declaration under it would re-declare a platform
 * power's `scope`.
 *
 * [ADR-0150 D7] …and a `position`: an assignment carries its name alone, so a
 * position's name has ONE definition per environment. Every holder meets every
 * other, as for a capability, and the environment's stored row is a holder of
 * its own beside a package's: it carries its own `permissionSets`, so it is
 * never read as that package's. Another package's position is changed through
 * a `position_extension` adjustment, never by a second definition of its name.
 * A disabled package still holds its name: enabling it again serves it.
 *
 * A `permission` set's name was its identity across the whole deployment (Q4 =
 * A on #15196, record 6050490870). [ADR-0150 D2/D9, #31698] It is now one name
 * per NAMESPACE: a set is `(package, name)`, a grant carries its package
 * column (D8), and two packages of two namespaces each hold their own set of a
 * name — judged by the ONE predicate the install gate asks too,
 * `permissionSetHoldersMeet` (`@objectstack/core`). A write that would make a
 * set of a name ACTIVE under an owner other than a holder it meets is refused
 * here, with nothing written — a package never writes into a record another
 * owns (ADR-0086 D4). The environment meets every holder, as before. A set
 * another package STORES is judged by the same predicate as a shipped one: the
 * registry keeps each package's stored set of a name in that package's own
 * slot (the hydrator's package overlay slot, ADR-0150 D2/D4), so a second
 * namespace's stored set lands beside the first, each served at its package.
 *
 * ## The owner
 *
 * `owner` is the binding the write LANDS IN: the package its row is written
 * under, or `null` for the package-unbound (environment) row. Each door hands
 * the binding its own write resolves, never the request's spelling.
 * `permission` takes no environment overlay (`allowEnvironmentOverlay: false`,
 * ADR-0005), so a name a package holds is never an environment author's to
 * re-use either, and the predicate is symmetric on the owner: a write by the
 * owner already holding the name — the owning package, or the environment,
 * re-authoring its own set — is untouched.
 *
 * ## The holders: two readings, met
 *
 *  - **The stored active rows** of the environment (ADR-0131 D6), by
 *    `package_id`. A set published through the metadata door is stored, and
 *    the registry holds it in its package's overlay slot, which the
 *    registry's package-held reading does not count, so only the row says
 *    which package it belongs to — the half the registry's reading cannot see,
 *    and why this door's reading is wider than the cold boot's.
 *  - **The registry's package half** ({@link registryPackageHoldersOf}): a set
 *    a package ships in code, or names in its install claim, read through the
 *    registry's own reading and never re-derived (ruling letter B on #22371).
 *
 * [#46475] A package-less row is the environment's own, whatever packages have
 * stored, as the reading of a grant takes it: the ONE rule is
 * {@link packagelessRowStandsAgainst} (`@objectstack/core`). It never stands
 * against a package's save of a set that package has stored already, so the row
 * a save naming no package once left beside the package's own (#23165) makes no
 * second owner of the package's edit. A save that still names no package beside
 * exactly ONE package's row is that package's write, which is the address
 * `packagelessAddress` resolves for it.
 *
 * An UNPROVISIONED store counts as "no stored sets"; any other read failure
 * propagates — answering "no other owner" from a read that never happened
 * would accept the very second set this exists to refuse.
 *
 * ## A name resolved with no caller keeps one holder
 *
 * [ADR-0150 D3, maintainer ruling 2026-12-11] A permission set every member
 * receives by default, and a name grants carry with no package, are read with
 * no caller, so such a name keeps one holder whatever the namespaces. Its uses
 * are the registry's one reading (`SchemaRegistry#callerlessPermissionSetUses`,
 * read by name), plus the written `body`'s own `isDefault`; the refusal names
 * them, and the grant rows.
 *
 * ## The envelope
 *
 * `NAMESPACE_CONFLICT` / 422, worded as the registry's own refusal of a second
 * holder is (`SecurityCatalogNameConflictError`, `@objectstack/objectql`): the
 * rulings fix this rule's envelope at that code and status on every path a
 * second holder can arrive by (ruling A on #22307, record 6063176077: "one
 * name, one holder, on every path"), and the metadata doors are such paths. A
 * client reads one code for the rule whichever door it met. The prescription
 * precedes the reason because a 4xx message crosses the REST boundary bounded
 * at 500 characters with its tail truncated.
 */
export async function permissionSetNameCollisionRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'storedOverlayEntries'>,
    singularType: string,
    name: string,
    owner: string | null | undefined,
    verb: 'save' | 'publish' | 'restore',
    body?: unknown,
): Promise<(Error & { code: 'NAMESPACE_CONFLICT'; status: 422 }) | undefined> {
    if (singularType !== 'permission' && singularType !== 'capability' && singularType !== 'position') return undefined;
    const capability = singularType === 'capability';
    const position = singularType === 'position';
    // One name per deployment, whatever the namespaces (ADR-0150 D7 for a position).
    const oneName = capability || position;
    // A position a package ships in code is sealed, and where the store itself
    // refuses the write (`NOT_OVERRIDABLE` or `ITEM_LOCKED`, 403) that refusal
    // answers, as the save door's own seal does before this: at every publish,
    // and at every restore but one into a paired `.custom` package's row, which
    // the store is told is no edit of the shipped item (`restoreWriteFor`,
    // `protocol-class-head.ts`) and which is therefore judged below.
    let shippedBy: unknown;
    if (position && verb !== 'save') {
        const registry = this.engine?.registry as { getArtifactItem?: (type: string, name: string) => unknown } | undefined;
        const shipped = typeof registry?.getArtifactItem === 'function' ? registry.getArtifactItem('position', name) : undefined;
        shippedBy = (shipped as { _packageId?: unknown } | null | undefined)?._packageId;
        const installed = installedManifestsOfEngine(this.engine);
        const intoPair = () => [shippedBy, ...registryPackageHoldersOf(registry, name, 'position')]
            .some((shipper) => isPairOf(owner, shipper, installed));
        if (shipped !== undefined && (verb === 'publish' || !intoPair())) return undefined;
    }
    // [#35157] A capability is ONE name per deployment: a grant and a
    // requirement match it by string, whichever package declared it, so no
    // namespace scopes it. And the platform floor is absolute (ADR-0090 D5
    // revision, boundary 1): a curated platform capability's name is the
    // platform's, and an environment declaration under it would re-declare a
    // platform power's `scope` — the input to who may administer the sets
    // that grant it (ADR-0090 D12 (c)). Refused before any read.
    if (capability && PLATFORM_CAPABILITY_NAMES.has(name)) {
        const err = new Error(
            `Security catalog name conflict: this environment cannot ${verb} the capability "${name}" — it is a `
            + `platform capability. Nothing was ${verb === 'publish' ? 'published' : 'written'}. Name your capability `
            + 'with your own module prefix (`<namespace>.<name>`) and grant that one instead. A platform capability is '
            + 'declared by the platform alone, so no package or environment re-declares its scope.',
        ) as Error & { code: 'NAMESPACE_CONFLICT'; status: 422 };
        err.code = 'NAMESPACE_CONFLICT';
        err.status = 422;
        return err;
    }

    let records: any[] = [];
    try {
        // [ADR-0131 D6] A write lands environment-wide, so the sets it meets
        // are the environment-wide rows.
        records = await this.readActiveOverlayRows({ type: singularType });
    } catch (error) {
        this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    const storedPackages = new Set<string>();
    let storedUnbound = false;
    for (const entry of this.storedOverlayEntries({ type: singularType }, records)) {
        if (entry.name !== name) continue;
        if (typeof entry.packageId === 'string' && entry.packageId !== '') storedPackages.add(entry.packageId);
        else storedUnbound = true;
    }
    // [#23165] A save naming no package, beside exactly one package's row, writes that row.
    // Not for a position: each stored row is a definition of its own (docblock).
    const addressed = !position && storedUnbound && storedPackages.size === 1 ? [...storedPackages][0] : undefined;
    const written = typeof owner === 'string' && owner !== '' ? owner : addressed ?? null;

    const holders = new Set<string | null>(storedPackages);
    const shippers = registryPackageHoldersOf(this.engine?.registry, name, singularType);
    for (const packageId of shippers) holders.add(packageId);
    // The package that ships a position holds its name, whichever names the
    // registry's reading lists.
    if (typeof shippedBy === 'string' && shippedBy !== '') holders.add(shippedBy);
    // [#46475] The environment's own row, by the one rule (docblock).
    if (storedUnbound && (position || written === null
        || packagelessRowStandsAgainst(written, { shippedBy: shippers, storedBy: storedPackages }))) holders.add(null);

    // [ADR-0150 D2/D9, #31698] A set is one name per namespace: a package
    // holder the writing package does not meet under the ONE predicate the
    // install gate asks ({@link permissionSetHoldersMeet}) holds its own set of
    // the name, not this one. The environment, on either side, still meets
    // every holder. A STORED set of another package is judged the same way:
    // the registry keeps each package's stored set in that package's own slot,
    // so a second namespace's set lands beside it and neither takes the
    // other's place.
    const namespaceOf = (packageId: string): string | undefined => {
        const namespace = (this.engine?.registry as { getPackage?: (id: string) => { manifest?: { namespace?: unknown } } | undefined } | undefined)
            ?.getPackage?.(packageId)?.manifest?.namespace;
        return typeof namespace === 'string' && namespace !== '' ? namespace : undefined;
    };
    // [ADR-0150 D3, ruling 2026-12-11] …except a name resolved with no
    // caller: the written body's `isDefault`, then the registry's reading.
    let callerless: CallerlessPermissionSetUse[] | undefined;
    const callerlessUses = (): CallerlessPermissionSetUse[] => {
        if (callerless !== undefined) return callerless;
        const read = (this.engine?.registry as { callerlessPermissionSetUses?: (name: string) => CallerlessPermissionSetUse[] } | undefined)
            ?.callerlessPermissionSetUses?.(name) ?? [];
        const own = !oneName && !!body && typeof body === 'object' && (body as { isDefault?: unknown }).isDefault === true
            && !read.some((u) => u.kind === 'default-set' && u.packageId === written);
        return (callerless = oneName ? [] : own ? [{ kind: 'default-set', packageId: written }, ...read] : read);
    };
    const meets = (holder: string | null): boolean =>
        holder === null || written === null || oneName
        || permissionSetHoldersMeet(namespaceOf(written), namespaceOf(holder), name, callerlessUses().length > 0);
    const foreign = [...holders]
        .filter((holder) => holder !== written && meets(holder))
        // Packages by id, the environment last, so the sentence is the same on every driver.
        .sort((a, b) => (a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1));
    if (foreign.length === 0) return undefined;

    const holderPhrase = (holder: string | null) => (holder === null ? 'the environment catalog' : `package "${holder}"`);
    const writer = written === null ? 'this environment' : `package "${written}"`;
    // The steps the WRITER can take: a name of its own, or deleting a set the
    // environment or another package STORES (a stored set is deleted through
    // the metadata door); never an edit inside another package. A set a
    // package ships leaves the writer only the rename.
    // [#46475] Nor the environment's beside a package's: a delete naming no
    // package removes the package's row before it, so it is not that step.
    const deletable = foreign.filter((holder) => (holder === null ? position || storedPackages.size === 0 : storedPackages.has(holder)));
    const noun = oneName ? singularType : 'set';
    const releases = deletable
        .map((holder) => (holder === null ? `delete the environment catalog's ${noun}` : `delete the ${noun} package "${holder}" stores`))
        .join(', or ');
    if (oneName) {
        // The writer holds the position too: one definition stays, and deleting
        // the others is that step. A delete naming no package removes a
        // package's row before the environment's, so beside one the
        // environment's definition is the one left, and is edited in place.
        const doubled = position && written !== null && storedPackages.has(written);
        const remedy = doubled
            ? storedUnbound
                ? `Keep one definition: delete the position ${[...storedPackages].sort().map((id) => `package "${id}"`).join(' and ')} stores, then edit the environment catalog's.`
                : `Keep one definition: delete the position ${writer} stores${releases === '' ? '' : `, or ${releases}`}.`
            : verb === 'restore'
            ? `Restore it once the name is free${releases === '' ? '' : ` (${releases} first)`}, or save this version's body as a ${noun} of a name no other holder holds.`
            : `Rename this ${noun} to a name no other holder holds (prefix it with your own module prefix)${releases === '' ? '' : `, or ${releases} first`}.`;
        const err = new Error(
            `Security catalog name conflict: ${writer} cannot ${verb} the ${noun} "${name}" — it is already held by `
            + `${foreign.map(holderPhrase).join(' and ')}. Nothing was ${verb === 'publish' ? 'published' : 'written'}. ${remedy} `
            + (position
                ? 'A position\'s name has one definition: an assignment carries the name alone.'
                : 'A capability holds one name per deployment: a grant and a requirement match it by name, whichever '
                    + 'package declared it.'),
        ) as Error & { code: 'NAMESPACE_CONFLICT'; status: 422 };
        err.code = 'NAMESPACE_CONFLICT';
        err.status = 422;
        return err;
    }
    const remedy = verb === 'restore'
        ? (releases === ''
            ? 'Save this version\'s body as a set of a name no other holder holds.'
            : `Restore it once the name is free (${releases} first), or save this version's body as a set of a name no other `
              + 'holder holds.')
        : `Rename this set to a name no other holder holds (prefix it with your own module prefix)${releases === '' ? '' : `, or ${releases} first`}.`;
    const err = new Error(
        `Security catalog name conflict: ${writer} cannot ${verb} the permission set "${name}" — it is already held by `
        + `${foreign.map(holderPhrase).join(' and ')}. Nothing was ${verb === 'publish' ? 'published' : 'written'}. ${remedy} `
        + (written === null || callerlessUses().length === 0 ? '' : `${describeCallerlessPermissionSetUses(name, callerlessUses())} `)
        + 'A permission set holds one name per namespace: two packages of one namespace, a platform package '
        + '(`base`, `system`, `sys`), a package with no namespace, the environment, or a name the platform requests '
        + 'by spelling share one set of it, and a set every member receives by default, or a name grants carry with '
        + 'no package, keeps one holder. See ADR-0150 D2.',
    ) as Error & { code: 'NAMESPACE_CONFLICT'; status: 422 };
    err.code = 'NAMESPACE_CONFLICT';
    err.status = 422;
    return err;
}

/** The body of `ObjectStackProtocolImplementation#externalBindingSaveRefusal`; the method's docblock there is its contract. */
export async function externalBindingSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'externalBindingDatasourceDefinition' | 'objectsBoundExternallyTo'>,
    singularType: string,
    item: unknown,
    name: string,
    writeFace?: MetadataWriteFace,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const body = item as { external?: unknown; datasource?: unknown };
    const issues: MetadataIssueEntry[] = [];
    if (singularType === 'object') {
        if (body.external === undefined || body.external === null) return undefined;
        const datasource = typeof body.datasource === 'string' && body.datasource !== '' ? body.datasource : undefined;
        const definition = datasource === undefined
            ? undefined
            : await this.externalBindingDatasourceDefinition(datasource);
        const refusal = externalBindingDatasourceRefusal(name, body.external, datasource, definition);
        if (refusal) issues.push({ path: refusal.path, message: refusal.message, code: 'custom' });
    } else if (singularType === 'datasource') {
        for (const bound of await this.objectsBoundExternallyTo(name)) {
            const refusal = externalBindingDatasourceRefusal(bound.name, bound.external, name, item as { schemaMode?: unknown });
            if (refusal?.shape === 'managed') issues.push({ path: 'schemaMode', message: refusal.message, code: 'custom' });
        }
    }
    if (issues.length === 0) return undefined;
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/** The body of `ObjectStackProtocolImplementation#externalBindingDatasourceDefinition`; the method's docblock there is its contract. */
export async function externalBindingDatasourceDefinition(
    this: Pick<SaveDoorRefusalHost, 'readMetaItem'>,
    datasource: string,
): Promise<{ readonly schemaMode?: unknown } | undefined> {
    const definition = (await this.readMetaItem({ type: 'datasource', name: datasource }))?.item;
    return definition && typeof definition === 'object' ? definition as { schemaMode?: unknown } : undefined;
}

/**
 * The body of `ObjectStackProtocolImplementation#unknownDatasourceSaveRefusal`;
 * the method's docblock there is its contract. [#26724] Written here after the
 * cut-6 move, beside the external-binding refusal it sits next to at every
 * door, rather than moved: its reads are the same by-name read
 * (`readMetaItem`) plus the engine's registered drivers.
 */
export async function unknownDatasourceSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'listDrafts' | 'readMetaItem'>,
    singularType: string,
    item: unknown,
    name: string,
    pending?: 'drafts' | ReadonlySet<string>,
    writeFace?: MetadataWriteFace,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'object') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const raw = (item as { datasource?: unknown }).datasource;
    if (typeof raw !== 'string' || raw === '' || raw === 'default') return undefined;
    const datasource = raw;
    // An engine that cannot name its registered drivers cannot say a name is
    // unknown: a driver registered at run time (a `driver.*` service, an
    // `onEnable` `drivers.register`) declares no datasource item.
    const getDriverByName = (this.engine as { getDriverByName?: unknown } | undefined)?.getDriverByName;
    if (typeof getDriverByName !== 'function') return undefined;
    if (getDriverByName.call(this.engine, datasource)) return undefined;
    // A declared datasource: the environment's stored row, else the code
    // layer's definition. Its driver may not be connected (yet, or ever);
    // that is reported where it is used, not refused here.
    if ((await this.readMetaItem({ type: 'datasource', name: datasource }))?.item) return undefined;
    // A datasource still pending: any draft, for a draft save; the batch's
    // own drafts, for a package publish.
    const pendingDraft = pending instanceof Set
        ? pending.has(datasource)
        : pending === 'drafts' && (await this.listDrafts({ type: 'datasource' })).drafts.some((d) => d.name === datasource);
    if (pendingDraft) return undefined;
    // The binding the object already holds is not this save's: a re-save, a
    // stored-row migration or a restore that keeps it is judged at the save
    // that introduced it. (A declaration boot never runs `onEnable`, so a
    // driver registered there is absent from it.)
    const current = (await this.readMetaItem({ type: 'object', name }))?.item as { datasource?: unknown } | undefined;
    if (current?.datasource === datasource) return undefined;
    const issues: MetadataIssueEntry[] = [{
        path: 'datasource',
        message: `Object '${name}' names datasource '${datasource}', and no datasource of that name exists here: `
            + `none is declared (a \`*.datasource.ts\` or a saved \`datasource\`) and no driver is registered under it. `
            + 'An object bound to it never registers, so every data call on it would answer 404. Correct the name, '
            + `declare datasource '${datasource}' first, or remove \`datasource\` to use the primary datasource ('default').`,
        code: 'custom',
    }];
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/**
 * [ADR-0150 D3, #32162] The objects the permission set a save edits already
 * grants on — the set of the package the write lands in, read through the
 * exact qualifier (`readMetaItem` naming that package): that package's own
 * item with its bound overlay. A save naming no package reads the name as a
 * caller with no package: the environment's own item, else the one holder.
 *
 * A refusal is NOTHING HELD: the package holds no item of the name while
 * another holder does (`not-held-by-qualifier`), or a package-less save names
 * a name two packages hold (`ambiguous-in-environment`). Either way no set is
 * this save's own, and another holder's grants are never its to keep — so the
 * leniency for already-held grants is skipped and every unknown object is
 * judged (fails closed).
 */
async function heldGrantObjects(
    host: Pick<SaveDoorRefusalHost, 'readMetaItem'>,
    name: string,
    savingPackage: string | null | undefined,
): Promise<Set<string>> {
    let current: { objects?: unknown } | undefined;
    try {
        current = (await host.readMetaItem({
            type: 'permission', name,
            ...(typeof savingPackage === 'string' && savingPackage !== '' ? { packageId: savingPackage } : {}),
        }))?.item as { objects?: unknown } | undefined;
    } catch (error) {
        if (error instanceof PackageScopedNameRefusedError) return new Set<string>();
        throw error;
    }
    return current?.objects && typeof current.objects === 'object' && !Array.isArray(current.objects)
        ? new Set(Object.keys(current.objects))
        : new Set<string>();
}

/**
 * The body of `ObjectStackProtocolImplementation#unknownGrantObjectSaveRefusal`;
 * the method's docblock there is its contract. [#28990] Written here beside
 * {@link unknownDatasourceSaveRefusal}, whose shape it follows: the engine's
 * registered objects, then the by-name read (`readMetaItem`), then the pending
 * drafts, then the definition the set already holds.
 */
export async function unknownGrantObjectSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'listDrafts' | 'readMetaItem'>,
    singularType: string,
    item: unknown,
    name: string,
    pending?: 'drafts' | ReadonlySet<string>,
    writeFace?: MetadataWriteFace,
    door: 'save' | 'publish' = 'save',
    inherited?: readonly string[],
    savingPackage?: string | null,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'permission') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const grants = (item as { objects?: unknown }).objects;
    if (!grants || typeof grants !== 'object' || Array.isArray(grants)) return undefined;
    // A registry that cannot look an object up by name cannot say a name is
    // unknown, so nothing is refused on it.
    const registry = this.engine?.registry as { getObject?: unknown } | undefined;
    const getObject = registry?.getObject;
    if (typeof getObject !== 'function') return undefined;
    // `'*'` is the wildcard grant the permission evaluator falls back to for
    // every object with no entry of its own: it names no object.
    let unknown = Object.keys(grants).filter((key) => {
        if (key === '*') return false;
        // The object's own name, exactly: the registry's legacy `pkg__name`
        // lookup answers an object the evaluator never keys a grant by.
        const registered = getObject.call(registry, key) as { name?: unknown } | undefined;
        return registered?.name !== key;
    });
    if (unknown.length === 0) return undefined;
    // An object the environment stores, or the code layer defines, that the
    // registry has not (yet) registered: known here, and judged where it is used.
    const declared = await Promise.all(unknown.map(async (key) =>
        Boolean((await this.readMetaItem({ type: 'object', name: key }))?.item)));
    unknown = unknown.filter((_, index) => !declared[index]);
    if (unknown.length === 0) return undefined;
    // An object still pending: any object draft, for a draft save; the batch's
    // own object drafts, for a package publish.
    if (pending instanceof Set) {
        unknown = unknown.filter((key) => !pending.has(key));
    } else if (pending === 'drafts') {
        const drafted = new Set((await this.listDrafts({ type: 'object' })).drafts.map((d) => d.name));
        unknown = unknown.filter((key) => !drafted.has(key));
    }
    if (unknown.length === 0) return undefined;
    // A grant the set already holds is not this save's: a re-save, a
    // stored-row migration or a restore that keeps it is judged at the save
    // that introduced it, and an object that has gone since is not the
    // re-saving author's to answer for. (A declaration boot never runs
    // `onEnable`, so what a plugin registers there is absent from it.)
    const held = await heldGrantObjects(this, name, savingPackage);
    unknown = unknown.filter((key) => !held.has(key));
    if (unknown.length === 0) return undefined;
    // [#30255] A grant this save copies from a set that already holds it (the
    // clone door's copy) is the source's, not this save's — the rule above,
    // for a copy: judged where the source introduced it.
    if (inherited && inherited.length > 0) {
        const copied = new Set(inherited);
        unknown = unknown.filter((key) => !copied.has(key));
        if (unknown.length === 0) return undefined;
    }
    // [#29279] What was looked for, as this door looked: a save also counts an
    // object saved here; a draft's publish counts only what goes live with it.
    const looked = door === 'publish'
        ? 'no package registers an object of that name, and no published object, or object draft of this batch, carries it'
        : 'no package registers an object of that name and none is saved here';
    const issues: MetadataIssueEntry[] = unknown.map((key) => ({
        path: `objects.${key}`,
        message: `Permission '${name}' grants on object '${key}' which is not defined in objects: ${looked}, `
            + 'so the grant applies to nothing. Correct the name to the '
            + `object's full name (e.g. 'crm_lead', not 'lead'), create the object first, or remove the grant.`,
        code: 'custom',
    }));
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/**
 * The body of `ObjectStackProtocolImplementation#unknownPicklistBindingSaveRefusal`;
 * the method's docblock there is its contract. Written here beside
 * {@link unknownGrantObjectSaveRefusal}, whose shape it follows: the engine's
 * registry, then the definition the object already holds.
 */
export async function unknownPicklistBindingSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'readMetaItem'>,
    singularType: string,
    item: unknown,
    name: string,
    writeFace?: MetadataWriteFace,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'object' && singularType !== OBJECT_EXTENSION_TYPE) return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    // An extension's fields join the object it extends; its row is stored
    // under that object's name.
    const extend = (item as { extend?: unknown }).extend;
    const object = singularType === OBJECT_EXTENSION_TYPE && typeof extend === 'string' && extend !== '' ? extend : name;
    let unknown = collectPicklistReferences(object, item, undefined);
    if (unknown.length === 0) return undefined;
    // The registry is the authority that SERVES a bound field's options
    // (`resolvePicklistOptions`): a list it resolves is one a loaded package
    // declares — the package's own, a dependency's, the base package's of a
    // `.custom` pair, or any other package installed here. A registry that
    // cannot resolve a list cannot say a name is unknown, so nothing is
    // refused on it.
    const registry = this.engine?.registry as { resolvePicklistOptions?: unknown } | undefined;
    const resolvePicklistOptions = registry?.resolvePicklistOptions;
    if (typeof resolvePicklistOptions !== 'function') return undefined;
    unknown = unknown.filter((ref) => resolvePicklistOptions.call(registry, ref.picklist) === undefined);
    if (unknown.length === 0) return undefined;
    // A binding the object already holds is not this save's: a re-save, a
    // stored-row migration or a restore that keeps it is judged at the save
    // that introduced it, and a list that has gone since is not the
    // re-saving author's to answer for.
    const current = (await this.readMetaItem({ type: 'object', name: object }))?.item;
    const bindingOf = (ref: { field: string; picklist: string }) => JSON.stringify([ref.field, ref.picklist]);
    const held = new Set(collectPicklistReferences(object, current, undefined).map(bindingOf));
    unknown = unknown.filter((ref) => !held.has(bindingOf(ref)));
    if (unknown.length === 0) return undefined;
    const issues: MetadataIssueEntry[] = unknown.map((ref) => ({
        path: `fields.${ref.field}.picklist`,
        message: `Field '${ref.object}.${ref.field}' is bound to picklist '${ref.picklist}', which no loaded package `
            + 'declares, so the field would be served with no options and every write that sets it would be refused. '
            + 'A field bound to a picklist takes its options from that list and has none of its own. Correct the name '
            + 'to a picklist a package installed here declares, declare the picklist (a `*.picklist.ts` file, or '
            + '`defineStack({ picklists })`) in a package installed here, or give the field its own `options` instead.',
        code: 'custom',
    }));
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/**
 * The body of `ObjectStackProtocolImplementation#summaryReadSaveRefusal`: an
 * `object` (or an `object_extension`) with a roll-up that names a column the
 * platform never returns, or one no field declares, is refused, by the engine's own judgement
 * (`ObjectQL#summaryReadRefusal`, which also keeps such a roll-up from being
 * computed), so a door and the recompute cannot disagree.
 *
 * The child is judged as the publish will have it: the body itself for a
 * roll-up over its own object, an object or an extension of the same batch
 * (`pending`), else the engine's registered definition. An object body is the
 * whole object: its fields are its own, the platform's columns and the ones
 * extensions add, and never one the body drops. On a draft save, a column of an object
 * that is itself still a draft, the child or one the `filter` reaches, is
 * judged at the publish, and so is a name no field declares yet. A child nothing knows is judged on
 * nothing: the engine judges it when it is registered.
 *
 * Unlike {@link unknownPicklistBindingSaveRefusal}, a roll-up the object
 * already holds is refused too: it is not computed any more, and the save that
 * keeps it would answer that all is well. An engine without the judgement is
 * a test double or a metadata-only store, which computes no roll-up.
 *
 * Answered as the schema gate answers: `422 INVALID_METADATA`, one finding per
 * roll-up at `fields.FIELD.summaryOperations.KEY`.
 */
export async function summaryReadSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'listDrafts'>,
    singularType: string,
    item: unknown,
    name: string,
    pending?: 'drafts' | ReadonlyArray<unknown>,
    writeFace?: MetadataWriteFace,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'object' && singularType !== OBJECT_EXTENSION_TYPE) return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    if (typeof this.engine?.summaryReadRefusal !== 'function') return undefined;
    const { extend, fields } = item as { extend?: unknown; fields?: unknown };
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return undefined;
    const rollUps = Object.entries(fields as Record<string, { type?: unknown; summaryOperations?: unknown } | null>)
        .filter(([, def]) => def?.type === 'summary' && def.summaryOperations);
    if (rollUps.length === 0) return undefined;
    const object = singularType === OBJECT_EXTENSION_TYPE && typeof extend === 'string' && extend !== '' ? extend : name;

    const registry = this.engine.registry as { getObject?(name: string): unknown } | undefined;
    const declared = new Map<string, unknown>();
    // In the order the registry folds them: the platform's columns, the body's own, the extensions'.
    const replace = (of: string, body: { fields?: unknown }) => {
        const added = otherPackagesExtensionsOf(registry, of, '').map((extension) => extension.fields as object | undefined);
        declared.set(of, { ...body, fields: Object.assign(injectedSystemColumnDefs(body), body.fields, ...added) });
    };
    const extendWith = (of: string, more: unknown) => {
        const known = (declared.get(of) ?? registry?.getObject?.(of)) as { fields?: object } | undefined;
        declared.set(of, { ...known, fields: { ...known?.fields, ...(more as object | undefined) } });
    };
    const batch = Array.isArray(pending) ? pending as Array<{ name?: unknown; extend?: unknown; fields?: unknown } | null> : [];
    for (const body of batch) if (typeof body?.name === 'string' && typeof body.extend !== 'string') replace(body.name, body);
    if (singularType === 'object') replace(object, item);
    for (const body of batch) if (typeof body?.extend === 'string') extendWith(body.extend, body.fields);
    if (singularType === OBJECT_EXTENSION_TYPE) extendWith(object, fields);
    const drafts = pending === 'drafts'
        ? new Set((await this.listDrafts({ type: 'object' })).drafts.map((draft) => draft.name))
        : undefined;

    const issues: MetadataIssueEntry[] = [];
    for (const [field, def] of rollUps) {
        const child = (def!.summaryOperations as { object?: unknown }).object;
        if (typeof child === 'string' && child !== object && drafts?.has(child)) continue;
        const refusal = this.engine.summaryReadRefusal(object, field, def!.summaryOperations, declared);
        if (!refusal || (refusal.object !== object && drafts?.has(refusal.object))) continue;
        if (drafts && refusal.withheld === false && refusal.field) continue;
        issues.push({ path: `fields.${field}.summaryOperations.${refusal.key}`, message: refusal.message, code: 'custom' });
    }
    if (issues.length === 0) return undefined;
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/** The body of `ObjectStackProtocolImplementation#objectsBoundExternallyTo`; the method's docblock there is its contract. */
export async function objectsBoundExternallyTo(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'readActiveOverlayRows' | 'rethrowUnlessMetadataStoreUnprovisioned' | 'storedOverlayEntries'>,
    datasource: string): Promise<Array<{ name: string; external: unknown }>> {
    const bound = new Map<string, unknown>();
    let records: any[] = [];
    try {
        records = await this.readActiveOverlayRows({ type: 'object' });
    } catch (error) {
        this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
    }
    const stored = this.storedOverlayEntries({ type: 'object' }, records);
    const storedNames = new Set(stored.map((entry) => entry.name));
    const take = (name: string, obj: unknown) => {
        const o = obj as { datasource?: unknown; external?: unknown } | null | undefined;
        if (o?.datasource === datasource && isFederatedObject(o)) bound.set(name, o.external);
    };
    for (const entry of stored) take(entry.name, entry.data);
    const registry = this.engine.registry;
    if (typeof registry?.getAllObjects === 'function') {
        for (const obj of registry.getAllObjects() as Array<{ name?: unknown }>) {
            if (typeof obj?.name !== 'string' || storedNames.has(obj.name)) continue;
            take(obj.name, obj);
        }
    }
    return [...bound].map(([name, external]) => ({ name, external }));
}

/** The body of `ObjectStackProtocolImplementation#anonymousElevatedFlowRefusal`; the method's docblock there is its contract. */
export async function anonymousElevatedFlowRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'getServicesRegistry'>,
    singularType: string,
    item: unknown,
    name: string,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'flow') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    if ((item as { runAs?: unknown }).runAs !== 'system') return undefined;

    const endpoints: unknown[] = [];
    const registry = this.engine.registry;
    if (typeof registry?.listItems === 'function') {
        endpoints.push(...registry.listItems('api'));
    }
    const metadataService = this.getServicesRegistry?.()?.get('metadata');
    if (metadataService && typeof metadataService.list === 'function') {
        const listed = await metadataService.list('api');
        if (Array.isArray(listed)) endpoints.push(...listed);
    }

    const pairs = anonymousElevatedFlowPairs(
        endpoints as AnonymousFlowDoorCandidate[],
        [{ name, runAs: 'system' }],
    );
    if (pairs.length === 0) return undefined;

    const names = [...new Set(pairs.map((pair) => pair.endpoint))];
    const err = new Error(elevatedFlowAnonymousEndpointsMessage(name, names)) as Error & {
        code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[];
    };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = [{
        path: 'runAs',
        message: `An anonymous endpoint (\`authRequired: false\`) triggers this flow: ${names.map((n) => `'${n}'`).join(', ')}. `
            + "No anonymous door may start a `runAs: 'system'` flow (ADR-0138 D2b).",
        code: 'custom',
    }];
    return err;
}

/** The body of `ObjectStackProtocolImplementation#authoredLockFamily`; the method's docblock there is its contract. */
export async function authoredLockFamily(
    this: Pick<SaveDoorRefusalHost, 'artifactLockLayerAt' | 'getOverlayRepo' | 'overlayLockLayerAt' | 'rethrowUnlessMetadataStoreUnprovisioned'>,
    args: {
    type: string;
    name: string;
    packageId: string | null | undefined;
    mode: 'draft' | 'publish';
    item: unknown;
}): Promise<unknown> {
    const { item } = args;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const body = item as Record<string, unknown>;
    const sent = lockFamilyOf(body);
    for (const [key, value] of Object.entries(sent)) {
        const declared = overlaySchemaDeclaredKey(args.type, key);
        if (declared !== undefined && !declared.safeParse(value).success) return item;
    }
    const repo = this.getOverlayRepo();
    const ref = { type: args.type, name: args.name, org: 'env' } as Parameters<typeof repo.headAt>[0];
    const state: 'active' | 'draft' = args.mode === 'draft' ? 'draft' : 'active';
    const member = itemDiscriminator(args.type, body);
    const target = await repo.headAt(ref, { state, packageId: args.packageId ?? null, member });
    let head = target.head;
    if (!head && state === 'draft') {
        head = (await repo.headAt(ref, { state: 'active', packageId: target.packageId, member })).head;
    }
    const stored = lockFamilyOf(head?.body);
    if (Object.keys(sent).length > 0 && !sameLockFamily(sent, stored)) {
        const address: ItemAddress = { type: args.type, name: args.name, packageId: args.packageId ?? undefined, object: lockedObjectOf(args.type, body) };
        let overlayLockLayer: unknown;
        try {
            overlayLockLayer = await this.overlayLockLayerAt(address, { otherSpelling: true });
        } catch (error) {
            // [#5532] A lock read that did not happen is not an unlocked item.
            this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        }
        const served = lockFamilyOf(withItemLockFamily({}, resolveItemLock({
            artifact: this.artifactLockLayerAt(address),
            overlay: overlayLockLayer,
        })));
        if (!sameLockFamily(sent, served)) throw authoredLockFamilyRefusal(args.type, args.name, sent, served);
    }
    return withLockFamily(body, stored);
}

/** The body of `ObjectStackProtocolImplementation#saveWriteBinding`; the method's docblock there is its contract. */
export async function saveWriteBinding(
    this: Pick<SaveDoorRefusalHost, 'getOverlayRepo' | 'rethrowUnlessMetadataStoreUnprovisioned'>,
    singularType: string,
    request: { name: string; item?: unknown; packageId?: string | null },
    mode: 'draft' | 'publish',
): Promise<string | null> {
    if (typeof request.packageId === 'string' && request.packageId !== '') return request.packageId;
    if (singularType !== 'permission' || mode !== 'draft') return null;
    const body = request.item;
    if (!body || typeof body !== 'object' || typeof (body as { packageId?: unknown }).packageId !== 'string') return null;
    try {
        const repo = this.getOverlayRepo();
        const ref = { type: singularType, name: request.name, org: 'env' } as Parameters<typeof repo.headAt>[0];
        const target = await repo.headAt(ref, {
            state: 'draft',
            packageId: null,
            member: itemDiscriminator(singularType, body),
        });
        return target.packageId;
    } catch (error) {
        this.rethrowUnlessMetadataStoreUnprovisioned(error, 'sys_metadata');
        return null;
    }
}

/** The body of `ObjectStackProtocolImplementation#objectNamespacePrefixViolation`; the method's docblock there is its contract. */
export function objectNamespacePrefixViolation(
    this: Pick<SaveDoorRefusalHost, 'engine'>,
    name: string, packageId: string | null | undefined): string | null {
    if (typeof packageId !== 'string' || packageId === '') return null;
    return validateObjectNamespacePrefix(name, this.engine?.registry?.getPackage?.(packageId)?.manifest?.namespace);
}

/**
 * The body of `ObjectStackProtocolImplementation#objectNamespaceObjectNameClash`;
 * the method's docblock there is its contract.
 *
 * [ADR-0150 D6, child K] The spec's predicate (`findNamespaceObjectNameClashes`)
 * for one object this door is about to make live: its name against every
 * namespace an installed package declares (a namespace never equals an object
 * name), and against its own package's namespace + `_custom` (no object is
 * short-named `custom`). The other direction — a new namespace equal to an
 * object name — is the install door's: an authored package's namespace lands
 * through `SchemaRegistry.installPackage`, which asks the same predicate.
 * The object's own package never counts as a second holder of its namespace.
 */
export function objectNamespaceObjectNameClash(
    this: Pick<SaveDoorRefusalHost, 'engine'>,
    name: string, packageId: string | null | undefined): string | null {
    return namespaceObjectNameClashOf(this.engine, name, packageId);
}

/**
 * [ADR-0150 D6, child K] {@link objectNamespaceObjectNameClash} for a caller
 * that holds the engine but no protocol — the `POST /packages/:id/publish`
 * door (`@objectstack/runtime`), which judges a package's objects before
 * `MetadataManager.publishPackage` makes them live (that class has no
 * manifest, so it cannot name an installed namespace). One judge, one
 * sentence, at every publish door: throws `NAMESPACE_CONFLICT` / 422 (the
 * save door's envelope) naming every clash among `names`.
 */
export function refuseNamespaceObjectNameClashes(
    engine: unknown, names: Iterable<string>, packageId: string | null | undefined): void {
    const sentences: string[] = [];
    for (const name of new Set(names)) {
        const clash = namespaceObjectNameClashOf(engine, name, packageId);
        if (clash) sentences.push(clash);
    }
    if (sentences.length === 0) return;
    const err: any = new Error(sentences.join(' '));
    err.code = 'NAMESPACE_CONFLICT';
    err.status = 422;
    throw err;
}

/** The verdict {@link refuseNamespaceObjectNameClashes} throws on, for one object name. */
export function namespaceObjectNameClashOf(
    engine: unknown, name: string, packageId: string | null | undefined): string | null {
    const registry = (engine as { registry?: unknown } | null | undefined)?.registry as {
        getPackage?: (id: string) => { manifest?: { namespace?: unknown } } | undefined;
        getAllPackages?: () => Array<{ manifest?: { id?: unknown; namespace?: unknown } }>;
    } | undefined;
    const ownPackage = typeof packageId === 'string' && packageId !== '' ? packageId : undefined;
    const ownNamespace = ownPackage ? registry?.getPackage?.(ownPackage)?.manifest?.namespace : undefined;
    const installedNamespaces: NamespaceHolder[] = [];
    for (const record of registry?.getAllPackages?.() ?? []) {
        const id = record?.manifest?.id;
        const namespace = record?.manifest?.namespace;
        if (typeof namespace !== 'string' || namespace === '' || id === ownPackage) continue;
        installedNamespaces.push({ namespace, ...(typeof id === 'string' ? { packageId: id } : {}) });
    }
    const clashes = findNamespaceObjectNameClashes(
        { objects: [{ name, ...(typeof ownNamespace === 'string' && ownNamespace !== '' ? { namespace: ownNamespace } : {}), ...(ownPackage ? { packageId: ownPackage } : {}) }] },
        { namespaces: installedNamespaces },
    );
    return clashes.length > 0 ? clashes.map((c) => c.message).join(' ') : null;
}

/**
 * The seed modes whose load matches incoming records to existing rows by the
 * dataset's `externalId`: every live mode since the unkeyed `insert` and
 * `replace` were retired (#34613). A retired mode is the schema's refusal, not
 * this one's.
 */
const KEYED_SEED_MODES: ReadonlySet<string> = new Set(['upsert', 'update', 'ignore']);

/**
 * The body of `ObjectStackProtocolImplementation#seedExternalIdSaveRefusal`;
 * the method's docblock there is its contract. Written here, beside the other
 * refusals the save door and the publish promotion ask in turn, rather than
 * moved: its reads are the engine's registered object, the by-name object
 * read (`readMetaItem`) and, on a draft save, the object drafts.
 */
export async function seedExternalIdSaveRefusal(
    this: Pick<SaveDoorRefusalHost, 'engine' | 'listDrafts' | 'readMetaItem'>,
    singularType: string,
    item: unknown,
    name: string,
    pending?: 'drafts' | ReadonlyArray<unknown>,
    writeFace?: MetadataWriteFace,
    door?: 'save',
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (singularType !== 'seed') return undefined;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const seed = item as { object?: unknown; mode?: unknown; externalId?: unknown };
    if (typeof seed.object !== 'string' || seed.object === '') return undefined;
    const objectName = seed.object;
    // The object as the publish will have it: a draft of it in the same
    // package batch, else the engine's registered definition (its fields as
    // the runtime serves them, extension fields and injected columns
    // included). On a draft save, an object that is itself still a draft may
    // gain the field before it is published, so the seed is judged at its
    // publish instead.
    const pendingObject = Array.isArray(pending)
        ? pending.find((o) => (o as { name?: unknown } | null)?.name === objectName) as { fields?: unknown } | undefined
        : undefined;
    if (!pendingObject && pending === 'drafts'
        && (await this.listDrafts({ type: 'object' })).drafts.some((d) => d.name === objectName)) {
        return undefined;
    }
    const registry = this.engine?.registry as { getObject?(name: string): unknown } | undefined;
    const registered = registry?.getObject?.(objectName) as { fields?: unknown } | undefined;
    // [#34864] An object resolved by neither: the save door refuses it, so
    // the seed is never stored to load into nothing; the publish promotion
    // and the restore doors leave it to the load, which reports an object it
    // cannot find (#27393 keeps the publish as it is).
    if (!pendingObject && !registered) {
        return door === 'save'
            ? unknownSeedObjectRefusal(this, typeof registry?.getObject === 'function', objectName, name, pending, writeFace)
            : undefined;
    }
    // `SeedSchema`'s defaults, as the loader applies them (the `mode` default,
    // read from the schema rather than restated here [#30081], and
    // `externalId: 'name'`): a body read before the parse filled them keys the
    // same way a parsed one does.
    const mode = typeof seed.mode === 'string' ? seed.mode : SeedSchema.shape.mode.parse(undefined);
    if (!KEYED_SEED_MODES.has(mode)) return undefined;
    const declared = seed.externalId !== undefined;
    const externalId = declared ? seed.externalId : 'name';
    const composite = Array.isArray(externalId);
    const members = (composite ? externalId : [externalId]) as unknown[];
    const fieldNames = new Set<string>(resolveInjectedSystemColumns(pendingObject ?? registered).names);
    for (const def of [registered, pendingObject]) {
        const fields = def?.fields;
        if (fields && typeof fields === 'object' && !Array.isArray(fields)) {
            for (const key of Object.keys(fields)) fieldNames.add(key);
        }
    }
    const missing = members
        .map((member, index) => ({ member, index }))
        .filter(({ member }) => typeof member === 'string' && !fieldNames.has(member));
    if (missing.length === 0) return undefined;
    const consequence = `so a load in \`${mode}\` mode could never match a row it wrote before: each publish and each `
        + `replay would ${mode === 'update' ? 'skip every record' : 'insert every record again'}. Name a field the object `
        + "declares, a list of fields when no single field names a row, or `'id'` when the records carry "
        + 'their own ids.';
    const issues: MetadataIssueEntry[] = missing.map(({ member, index }) => ({
        path: composite ? `externalId.${index}` : 'externalId',
        message: (declared
            ? `Seed '${name}' keys on externalId member '${String(member)}', which is not a field of object '${objectName}', `
            : `Seed '${name}' declares no externalId, so it keys on the default 'name', which is not a field of object '${objectName}', `)
            + consequence,
        code: 'custom',
    }));
    const err = new Error(
        `${singularType}/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}

/**
 * [#34864] The save door's refusal of a seed whose `object` neither a draft
 * of the same save (asked by the caller) nor the engine's registry resolves.
 * Before it, such a seed was stored 200; its publish then reported
 * `published` with a failed load, and the probe asked the author to publish
 * again, which could never work.
 *
 * Unknown follows the permission-set grant refusal ({@link unknownGrantObjectSaveRefusal}):
 * a registry that cannot look an object up by name cannot say a name is
 * unknown, so nothing is refused on it; an object the environment stores or
 * the code layer defines that the registry has not (yet) registered is known
 * (`readMetaItem`); a name two packages hold is held, so known too. An object
 * of a dependency package answers the same registry read as the package's
 * own. Answered as the schema gate answers: `422 INVALID_METADATA`, one
 * finding at `object`, naming the seed and the object, and the fix: correct
 * the name, or create the object first (a draft of it is enough for a draft
 * seed; a live seed needs it published).
 *
 * Asked by the save door alone (`door` as `'save'`), in draft and in publish
 * mode, never for a `migrate-stored` re-save. The publish promotion and the
 * restore doors pass no `door` and leave such an object to the load, which
 * reports it (#27393 keeps the publish as it is).
 */
async function unknownSeedObjectRefusal(
    host: Pick<SaveDoorRefusalHost, 'readMetaItem'>,
    canLookUp: boolean,
    objectName: string,
    name: string,
    pending: 'drafts' | ReadonlyArray<unknown> | undefined,
    writeFace: MetadataWriteFace | undefined,
): Promise<(Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] }) | undefined> {
    if (!canLookUp) return undefined;
    try {
        if ((await host.readMetaItem({ type: 'object', name: objectName }))?.item) return undefined;
    } catch (error) {
        if (error instanceof PackageScopedNameRefusedError) return undefined;
        throw error;
    }
    const draft = pending === 'drafts';
    const looked = draft
        ? 'no package registers an object of that name, and no object, published or draft, is saved here'
        : 'no package registers an object of that name, and no published object is saved here';
    const fix = draft
        ? 'or create the object first: a draft of it is enough for this draft.'
        : 'or create and publish the object first.';
    const issues: MetadataIssueEntry[] = [{
        path: 'object',
        message: `Seed '${name}' loads its records into object '${objectName}', which is not defined: ${looked}, `
            + "so publishing it would load no record. Correct the name to the object's full name "
            + `(e.g. 'crm_lead', not 'lead'), ${fix}`,
        code: 'custom',
    }];
    const err = new Error(
        `seed/${name} failed spec validation: ${specValidationFindings(writeFace, issues)}`,
    ) as Error & { code: 'INVALID_METADATA'; status: 422; issues: MetadataIssueEntry[] };
    err.code = 'INVALID_METADATA';
    err.status = 422;
    err.issues = issues;
    return err;
}
