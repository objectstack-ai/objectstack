// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28574, ADR-0146 D10 / D2 / D3] An object extension is an authorable item
 * of a writable package.
 *
 * A code package's `objectExtensions` are never stored as items of this type:
 * the ObjectQL engine's `registerApp` registers each one as an `'extend'`
 * contributor of its target object. The artifact loader maps that collection
 * to this type name but files no item from it, because an extension carries
 * `extend` and no `name`. This type's items are the stored rows the
 * `/api/v1/meta` doors write (#28574). Studio's add-field on a base object
 * (N-23c) writes exactly this: an extension in the base's paired `.custom`,
 * its fields suffixed `__c`, the base untouched. The row is stored under the writing
 * package with the TARGET object's name as its row name — one extension per
 * package per target — and its body is `ObjectExtensionSchema` as it stands:
 * it carries `extend` and no `name`.
 *
 * Draft, publish, history, rollback and delete are the doors every item uses.
 * This module holds what those doors ask that is particular to the type, so
 * no door spells it twice:
 *
 *  - {@link objectExtensionItemRefusal} — the save / publish / restore gate,
 *    asked beside the `__c` judge it calls;
 *  - {@link registrableObjectExtension} — the whole parsed body a door that
 *    writes registers as the package's `'extend'` contributor
 *    (`SchemaRegistry.registerObjectExtension`);
 *  - {@link registrableStoredObjectExtension} — the body a stored-row sync
 *    registers: the same parse, and a stored row the current schema refuses
 *    registered anyway (ADR-0087: reads diagnose, never drop), with
 *    {@link storedObjectExtensionRefusals} naming why for the boot log.
 *
 * [#39698] The type is not package-slotted, so its versions are numbered
 * across every writing package's row of a name: the rollback door refuses a
 * name two packages hold, with its twin `picklist_extension`
 * (`refuseAmbiguousExtensionRollback`, `protocol-extension-rollback-refusal.ts`).
 * [#40349] Each version records the package whose row it is of
 * (`sys_metadata_history.package_id`), so the rollback of a name one package
 * holds restores only that package's versions, and those recorded before the
 * column was written for the type; another package's answers `404`.
 *
 * The body's SHAPE is judged by the doors' own schema gate
 * (`resolveOverlaySchema` → {@link OBJECT_EXTENSION_ITEM_SCHEMA}), with the
 * envelope every other type's 422 carries. What the gate here adds is the
 * body against its address, `VALIDATION_ERROR` / 400 — the envelope of the
 * doors' other body-against-address refusals (`savedItemNameRefusal`,
 * `permissionSetOwnerBindingRefusal`, the `__c` judge). No code is minted.
 */

import { z } from 'zod';
import { EXTENSION_FIELD_SUFFIX, ObjectExtensionSchema, companyDefaultVisibilityRefusal, extensionAccessKeys, isExtensionFieldName, objectDefaultVisibilityUnavailability, objectDefaultVisibilityUnavailableMessage } from '@objectstack/spec/data';
import { MetadataProtectionFields, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, customizationBasePackageId, isCustomerLayerPackage, isCustomizationPackage } from '@objectstack/spec/kernel';
import { EXTENSIBLE_IDENTITY_OBJECTS, isExtensibleIdentityObject } from '@objectstack/spec/system';
import { closureDependencyRemedy, narrowObjectsToPackageClosure } from '@objectstack/lint/runtime';
import type { RuntimePackageScope } from '@objectstack/lint/runtime';
import { judgeExtensionFieldSuffix, extensionFieldSuffixRefusalError } from './protocol-extension-field-suffix.js';
import { judgeRedeclaredOwnerFields, redeclaredOwnerFieldRefusalError } from './protocol-extension-redeclared-owner-field.js';
import { judgeExtensionArrangement, extensionArrangementRefusalError } from './protocol-extension-arrangement.js';
import type { MetadataIssueEntry } from './protocol.js';
import { installedManifestsOf, isInstalledOrganizationCustomizationPackage, pairsOf } from '@objectstack/metadata-core';
import { kernelPackageScopeIn } from './protocol-customization-package.js';
import { extensionReadRefusal } from './protocol-extension-internal-column.js';
import { extensionRollUpRefusal } from './protocol-extension-roll-up.js';
import { extensionItemSignUpVerdict, extensionSignUpRefusalError } from './protocol-extension-sign-up-save.js';

/** The metadata type of an object extension item. */
export const OBJECT_EXTENSION_TYPE = 'object_extension' as const;

/** The ADR-0010 envelope keys, read off the spec's own mixin. */
const PROTECTION_ENVELOPE_KEYS: readonly string[] = Object.keys(MetadataProtectionFields);

const isRecord = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * `body` without the ADR-0010 envelope a loader or a read stamps on it
 * (`_packageId`, `_provenance`, `_lock`, …): the keys the strict
 * `ObjectExtensionSchema` does not declare and an author never writes.
 * Returns `body` itself when it carries none.
 */
export function withoutProtectionEnvelope(body: unknown): unknown {
    if (!isRecord(body) || !PROTECTION_ENVELOPE_KEYS.some((k) => k in body)) return body;
    const out = { ...body };
    for (const k of PROTECTION_ENVELOPE_KEYS) delete out[k];
    return out;
}

/**
 * The schema the doors' shape gate judges an `object_extension` body by:
 * `ObjectExtensionSchema` itself, strict, over the body with its envelope
 * peeled off. Not bound in `BUILTIN_METADATA_TYPE_SCHEMAS` (the spec ruling on
 * #28574): the ADR-0010 envelope that map requires would change the schema a
 * manifest's `objectExtensions` parse with, so the envelope a read or a loader
 * stamps is taken off before the parse instead.
 */
export const OBJECT_EXTENSION_ITEM_SCHEMA = z.preprocess(withoutProtectionEnvelope, ObjectExtensionSchema);

/**
 * The name a list read slots an item under. An item's own `name`; for an
 * `object_extension` body, which carries `extend` and no `name`
 * (`ObjectExtensionSchema` refuses one), its target — the name its row is
 * stored under (one extension per package per target). The body is not
 * given a `name`: a read serves it as it is stored, so what a GET answers
 * PUTs back through the strict schema. `undefined` = not addressable.
 * [#31399] The list read's one exception, a body that states no name served
 * with its row's, is stated at `SERVED_ROW_NAME` (`protocol-overlay-merge.ts`).
 */
export function listSlotNameOf(canonicalType: string, item: unknown): unknown {
    if (!isRecord(item)) return undefined;
    if ('name' in item) return item.name;
    if (canonicalType === OBJECT_EXTENSION_TYPE && typeof item.extend === 'string') return item.extend;
    // [#39536] …and its twin, a `picklist_extension` body, slotted under the
    // list it extends (`PICKLIST_EXTENSION_TYPE`, spelled here to keep this
    // module free of an import cycle with `protocol-picklist-extension-item.ts`).
    if (canonicalType === 'picklist_extension' && typeof item.extend === 'string') return item.extend;
    // [#41796] …and a `position_extension` body, slotted under the position it
    // adjusts (`POSITION_EXTENSION_TYPE`, spelled here for the same reason).
    if (canonicalType === 'position_extension' && typeof item.extend === 'string') return item.extend;
    // [#41797] …and a `permission_extension` body, slotted under the set it adjusts.
    if (canonicalType === 'permission_extension' && typeof item.extend === 'string') return item.extend;
    return undefined;
}

/** The registry members the gate and the syncs read, reached through the engine. */
export interface ObjectExtensionRegistry {
    getObject?(name: string): unknown;
    extendContributionRefusal?(
        schema: { name?: unknown; defaultRowScope?: unknown; membershipKeys?: unknown },
        packageId: string | undefined,
    ): Error | undefined;
    registerObjectExtension?(extension: { extend: string; priority?: number } & Record<string, unknown>, packageId: string): string;
    withdrawObjectExtension?(name: string, packageId: string): boolean;
    /** Mark the package's standing `'extend'` layer of the object as not read, in place; `false` when there is none to mark (ADR-0168 D4.7). */
    markObjectExtensionUnread?(name: string, packageId: string): boolean;
    getObjectContributors?(name: string): Array<{ packageId: string; ownership: string; definition?: unknown }>;
    getObjectOwner?(name: string): { packageId: string | undefined; definition?: unknown } | undefined;
    /** The installed package of an id: the manifests the pair lookup reads (`installedManifestsOf`). */
    getPackage?(id: string): { readonly manifest?: unknown } | undefined;
    /** What an insert of `row` would be refused for, by the insert path's own value and rule checks (step 10). */
    newRowRefusal?(schema: { fields: Record<string, any>; validations?: unknown[] }, row: Record<string, unknown>): Error | undefined;
    /** What a roll-up `summary` field would be refused for, by the engine's own reading of it (step 8c). */
    rollUpRefusal?(
        rollUp: { parent: string; object: string; function: string; field?: string; relationshipField?: string; filter?: unknown },
        schemaOf: (name: string) => unknown,
    ): { key: 'field' | 'relationshipField' | 'filter'; column?: string; withheld: boolean; reason: string } | undefined;
}

type GateRefusal = Error & { code: 'VALIDATION_ERROR'; status: 400; issues?: MetadataIssueEntry[] };

function refusal(message: string, path?: string): GateRefusal {
    const err = new Error(message) as GateRefusal;
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    if (path !== undefined) err.issues = [{ path, message, code: 'custom' }];
    return err;
}

/**
 * Step 5a's reading: the kernel package that owns `target`, with its scope,
 * or `undefined` when the owner is not a kernel package or cannot be read.
 * The owner is the registry's `getObjectOwner`, else the resolved object's
 * `_packageId`; the scope is the installed manifest's, read by the ensure
 * door's own predicate ({@link kernelPackageScopeIn}).
 */
function kernelOwnerOf(
    registry: ObjectExtensionRegistry,
    target: string,
    object: Record<string, unknown>,
): { packageId: string; scope: string } | undefined {
    const owner = registry.getObjectOwner?.(target)?.packageId
        ?? (typeof object._packageId === 'string' ? object._packageId : undefined);
    if (typeof owner !== 'string' || owner === '') return undefined;
    const scope = kernelPackageScopeIn(installedManifestsOf(registry), owner);
    return scope === undefined ? undefined : { packageId: owner, scope };
}

/**
 * Whether `packageId`, as `registry` holds it, may extend the platform's own
 * object `target`: the installed organization customization package, and one of
 * the objects the spec lists (`EXTENSIBLE_IDENTITY_OBJECTS`). The one reading
 * for step 5a and the boot's line.
 */
function organizationCustomizationExtends(
    registry: ObjectExtensionRegistry,
    target: string,
    packageId: string | undefined,
): boolean {
    return isExtensibleIdentityObject(target)
        && isInstalledOrganizationCustomizationPackage(packageId, (id) => registry.getPackage?.(id));
}

/** What a door hands the gate: the item, the row name, and the package the row is written into. */
export interface ObjectExtensionItemSubject {
    /** The body as the door will store it. */
    item: unknown;
    /** The row name — the extension's target object. */
    name: string;
    /** The RESOLVED package the row is written into (the door's `saveWriteBinding`). */
    binding: string | null | undefined;
    /** The engine's registry. Absent ⇒ the target checks are not asked. */
    registry: ObjectExtensionRegistry | undefined;
    /**
     * The written package's closure (`resolveWritePackageScope`). `undefined`
     * when it cannot be read ⇒ the closure is not narrowed, the gate's
     * fail-open direction everywhere else (`narrowObjectsToPackageClosure`).
     */
    scope: RuntimePackageScope | undefined;
    /** Every object extension the same request writes into the package, where a door writes several (an install). */
    requestObjectExtensions?: readonly unknown[];
}

/**
 * The save, publish and restore doors' question for one `object_extension`
 * body, in order. `undefined` = admitted (or not this type). A body whose
 * `extend` is not a string is left to the schema gate, which refuses it with
 * the schema's own sentence (`extend` is required, and its aliases name it).
 *
 *  1. The row is a package's item: a write bound to no package is refused.
 *  2. The registry's own `extend` refusals (`defaultRowScope`,
 *     `membershipKeys`) with their sentences — asked BEFORE the strict parse
 *     would refuse the key with the generic unknown-key sentence, so the
 *     author reads the reason a sync would otherwise throw at registration.
 *  3. The row name is the target: `extend` equals the name it is filed under.
 *  4. The target object is registered, under the very key `extend` spells
 *     (#28834): `getObject` also folds a short name to a legacy
 *     `<ns>__<name>` key, while the registry files an extension under the
 *     name it is written with, so a folded spelling would open a second,
 *     phantom object beside the one it meant.
 *  4a. The installed organization customization package extends the objects the
 *     spec's `EXTENSIBLE_IDENTITY_OBJECTS` lists and nothing else: no other
 *     platform object, whatever its package's scope, no object without a
 *     package and no app's object (ADR-0146 D3, "The interface stage"). Asked
 *     before 5, whose remedy, a declared dependency, this package cannot take.
 *     Another kernel object is left to 5a, which refuses it into every package.
 *  5. The target lies inside the written package's dependency closure — the
 *     package's own objects, its declared dependencies' and platform objects
 *     (`narrowObjectsToPackageClosure`, the one predicate), refused with the
 *     closure prescription every save door prints (`closureDependencyRemedy`).
 *  5a. [ADR-0146 D3; ruling 7652307414, Q2] The target is not a kernel
 *     object: one whose owner (`getObjectOwner`, else the object's
 *     `_packageId`) is a kernel package, manifest scope `system` or `cloud`
 *     ({@link kernelPackageScopeIn}, the ensure door's own reading). The
 *     closure in 5 holds every platform object, so without this step any
 *     app's pair added a column to `sys_user`. One package may write one: the
 *     installed organization customization package, on an object the spec's
 *     `EXTENSIBLE_IDENTITY_OBJECTS` lists (ADR-0146 D3, "The interface stage";
 *     {@link organizationCustomizationExtends}). Only these doors ask it: a code
 *     package's `objectExtensions` (plugin-auth on `sys_sso_provider`) are
 *     registered by the engine at boot and never come here. The business
 *     packages the platform delivers declare `project` (Tasks and Notes,
 *     Workbench) and are not kernel packages, so a pair still adds a field
 *     to a task. An owner the registry cannot name or whose manifest it does
 *     not hold is not judged, the gate's fail-open direction. The owner's
 *     own write is not judged either: a kernel package is not writable, so
 *     no door reaches it today, and an extension of its own object would be
 *     its own declaration. A row stored before this step is not refused when
 *     the stored rows load; the boot names it
 *     ({@link storedKernelObjectExtensionLine}).
 *  6. The `__c` reservation (`judgeExtensionFieldSuffix`, #28564), judged as
 *     the package's `objectExtensions` entry; an extension of the package's
 *     own object adds to its own fields, as the judge reads it.
 *  7. ADR-0146 D10's whitelist (`judgeRedeclaredOwnerFields`): a `fields` key
 *     naming a field the target's owner declares (`getObjectOwner`, the
 *     owner's own declaration, never the resolved object) is refused when it
 *     changes anything outside the display-property whitelist, with the
 *     prescription naming `fieldPatches`. A registry without `getObjectOwner`
 *     leaves it unasked, as the target checks above are.
 *  8. ADR-0146 D10's arrangement (`judgeExtensionArrangement`): `fieldGroups`,
 *     `relatedLists` or `actionLayout` written into a package that is not a
 *     base's paired `.custom` is refused, with the prescription naming
 *     `place`; written into a `.custom` package that is not one of the
 *     target's pairs (`pairsOf` of the owner `getObjectOwner` answers, over
 *     the registry's installed manifests), it is refused naming the pair. A
 *     registry without `getObjectOwner` leaves the pair unasked.
 *  8a. [ADR-0168 D3, D5 rows 2–4] The access key `sharingModel` is judged by
 *     step 8's rule (only the target's pair writes it). Written by the pair,
 *     it is refused on an object that takes no default visibility from an
 *     adjustment (`objectDefaultVisibilityUnavailability`, asked of the
 *     owner's own declaration and of the object as served): a platform
 *     object, an object the app declares `controlled_by_parent` (the refusal
 *     names its master), an object with no owner field. The registry fold
 *     would leave it unapplied; refused here so nothing is stored that the
 *     runtime does not serve.
 *  8b. In the organization customization package an expression is CEL and names
 *     each field it reads, and nothing names a column another package declares
 *     `internal: true` ({@link extensionReadRefusal}).
 *  8c. In the same package a roll-up names no column the platform never returns,
 *     on the child or through a relation in its filter, is one the engine can
 *     compute, and is not unique, on the field or in an index of the item;
 *     and the save leaves the package's roll-ups on the other object computable.
 *     A door that writes several extensions is judged on all of them together
 *     ({@link extensionRollUpRefusal}).
 *  9. Ruling 7411414171 (B): in a `.custom` package, a validation rule the
 *     extension adds may not carry the name of a rule another package ships
 *     for the target (the owner's and every other contributor's, as
 *     `getObjectContributors` lists them), and its name ends in `__c`
 *     ({@link judgePairValidationRuleNames}). The suffix needs no registry;
 *     the package rules are read where the registry lists the contributors.
 *     The organization customization package stands where a `.custom` one does.
 *  10. On an object the sign-in library writes, a setting that would stop
 *     every sign-up ({@link extensionItemSignUpVerdict}). Last, so an author
 *     reads first what is wrong with the item itself.
 *
 * Whether the package is writable is the door's own refusal
 * (`WRITABLE_PACKAGE_REQUIRED`), asked before any of this.
 */
export function objectExtensionItemRefusal(
    singularType: string,
    subject: ObjectExtensionItemSubject,
): Error | undefined {
    if (singularType !== OBJECT_EXTENSION_TYPE) return undefined;
    const { item, name, binding, registry, scope, requestObjectExtensions = [] } = subject;
    if (!isRecord(item)) return undefined;

    // 1.
    if (typeof binding !== 'string' || binding === '') {
        return refusal(
            `Object extension '${name}': an object extension is an item of a package, and this write names none. `
            + 'Save it into the writable package it belongs to (`?package=`): for a base\'s object, the base\'s '
            + 'paired `.custom` package.',
        );
    }

    // 2.
    const target = typeof item.extend === 'string' ? item.extend : undefined;
    const registryRefusal = registry?.extendContributionRefusal?.({ ...item, name: target ?? name }, binding);
    if (registryRefusal) {
        const key = item.defaultRowScope !== undefined ? 'defaultRowScope' : 'membershipKeys';
        return refusal(registryRefusal.message, key);
    }
    if (target === undefined) return undefined;

    // 3.
    if (target !== name) {
        return refusal(
            `Object extension '${name}' extends '${target}': an object extension is stored under the name of the `
            + `object it extends. Save it as '${target}', or set \`extend\` to '${name}'.`,
            'extend',
        );
    }

    // 4. and 5.
    if (registry && typeof registry.getObject === 'function') {
        const object = registry.getObject(target);
        if (!isRecord(object)) {
            return refusal(
                `Object extension '${name}': no object named '${target}' is registered, so there is nothing to `
                + 'extend. Name an installed object in `extend`.',
                'extend',
            );
        }
        if (typeof object.name === 'string' && object.name !== target) {
            return refusal(
                `Object extension '${name}' extends '${target}', but that object is registered as '${object.name}': `
                + `an extension is filed under the name it is written with, so '${target}' would open a second object `
                + `beside '${object.name}'. Save it as '${object.name}', with \`extend\` set to '${object.name}'.`,
                'extend',
            );
        }
        // 4a.
        const kernel = kernelOwnerOf(registry, target, object);
        if (!kernel && !isExtensibleIdentityObject(target)
            && isInstalledOrganizationCustomizationPackage(binding, (id) => registry.getPackage?.(id))) {
            return refusal(
                `Object extension '${name}' in package '${binding}': this package takes fields and rules of `
                + `${EXTENSIBLE_IDENTITY_OBJECTS.map((o) => `'${o}'`).join(' and ')} only. Extend '${target}' in another `
                + 'package: for an object an installed app ships, the app\'s paired `.custom` package.',
                'extend',
            );
        }
        if (narrowObjectsToPackageClosure([object], scope).length === 0) {
            return refusal(
                `Object extension '${name}' in package '${binding}': object '${target}' is outside the package's `
                + `dependency closure. ${closureDependencyRemedy(target, binding, 'extend an object the package can reach')}.`,
                'extend',
            );
        }

        // 5a.
        if (kernel && kernel.packageId !== binding && !organizationCustomizationExtends(registry, target, binding)) {
            const takes = isExtensibleIdentityObject(target)
                ? `which takes fields and rules from package '${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}' only. Save it there, or keep`
                : 'which takes no fields or rules from another package. Keep';
            return refusal(
                `Object extension '${name}' in package '${binding}': object '${target}' is a kernel object (package `
                + `'${kernel.packageId}', scope '${kernel.scope}'), ${takes} the data in an object of your own package with a lookup to `
                + `'${target}', or extend an object an installed app or business package ships.`,
                'extend',
            );
        }
    }

    // 6.
    const owner = (registry?.getObject?.(target) as { _packageId?: unknown } | undefined)?._packageId;
    const suffix = judgeExtensionFieldSuffix({
        packageId: binding,
        objects: owner === binding ? { [target]: { name: target } } : undefined,
        objectExtensions: [item],
    }).map((r) => ({ ...r, path: r.path.slice('objectExtensions[0].'.length) }));
    if (suffix.length > 0) return extensionFieldSuffixRefusalError(suffix);

    // 7.
    const ownerContributor = registry?.getObjectOwner?.(target);
    const redeclared = judgeRedeclaredOwnerFields({
        packageId: binding,
        objectExtensions: [item],
        ownerOf: () => (ownerContributor
            ? { packageId: ownerContributor.packageId, definition: ownerContributor.definition }
            : undefined),
    }).map((r) => ({ ...r, path: r.path.slice('objectExtensions[0].'.length) }));
    if (redeclared.length > 0) return redeclaredOwnerFieldRefusalError(redeclared);

    // 8. By role where the registry knows the target's owner: the pairs the
    //    registry fold serves (`pairsOf` of the owner over the installed
    //    manifests), so a `.custom` package that is not the object's pair is
    //    refused here instead of saved and skipped.
    const installed = installedManifestsOf(registry);
    const arrangement = judgeExtensionArrangement({
        packageId: binding,
        objectExtensions: [item],
        pairsOf: () => (ownerContributor ? pairsOf(ownerContributor.packageId, installed) : undefined),
    })
        .map((r) => ({ ...r, path: r.path.slice('objectExtensions[0].'.length) }));
    if (arrangement.length > 0) return extensionArrangementRefusalError(arrangement);

    // 8a.
    if (extensionAccessKeys(item).length > 0) {
        const served = registry?.getObject?.(target);
        const unavailable = objectDefaultVisibilityUnavailability(ownerContributor?.definition)
            ?? objectDefaultVisibilityUnavailability(served);
        if (unavailable !== undefined) {
            return refusal(objectDefaultVisibilityUnavailableMessage(
                target, unavailable, ownerContributor?.definition ?? served,
                (master) => {
                    const label = (registry?.getObject?.(master) as { label?: unknown } | undefined)?.label;
                    return typeof label === 'string' && label !== '' ? label : undefined;
                },
            ), 'sharingModel');
        }
        // "Own company" needs records that name one; judged on the object itself.
        const noCompany = companyDefaultVisibilityRefusal(ownerContributor?.definition ?? served, (item as { sharingModel?: unknown }).sharingModel);
        if (noCompany !== undefined) return refusal(noCompany, 'sharingModel');
    }

    // 8b.
    if (registry && organizationCustomizationExtends(registry, target, binding)) {
        const parsed = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse(item);
        const body = parsed.success && isRecord(parsed.data) ? parsed.data : item;
        const read = extensionReadRefusal(
            item,
            body,
            [
                ownerContributor?.definition ?? registry.getObject?.(target),
                ...(registry.getObjectContributors?.(target) ?? []).filter((c) => c.packageId !== binding).map((c) => c.definition),
            ],
        );
        if (read) {
            const what = `Object extension '${name}' in package '${binding}'`;
            return refusal(
                read.column !== undefined
                    ? `${what} names '${read.column}', which object '${target}' declares \`internal: true\`: its value is `
                        + 'never returned to anyone. Use another field.'
                    : `${what}: an expression here is CEL and names each field it reads, as in \`record.email\`. A source `
                        + 'CEL cannot read, another dialect, a computed member name, and `record` or `previous` used as a value, '
                        + 'are refused.',
                read.path,
            );
        }

        // 8c.
        const rollUp = extensionRollUpRefusal(body, target, binding, registry, requestObjectExtensions);
        if (rollUp) return refusal(`Object extension '${name}' in package '${binding}': ${rollUp.message}`, rollUp.path);
    }

    // 9.
    const ruleNames = judgePairValidationRuleNames({
        packageId: binding,
        objectExtensions: [item],
        packageRulesOf: () => packageRuleHolders(registry?.getObjectContributors?.(target), binding),
        ownsObject: () => (ownerContributor?.packageId ?? owner) === binding,
    }).map((r) => ({ ...r, path: r.path.slice('objectExtensions[0].'.length) }));
    if (ruleNames.length > 0) return pairValidationRuleNameRefusalError(ruleNames);

    // 10.
    const { refusals: stopsSignUp } = extensionItemSignUpVerdict({ item, packageId: binding, registry });
    if (stopsSignUp.length > 0) return extensionSignUpRefusalError(stopsSignUp);
    return undefined;
}

/**
 * The rules other packages ship for an object, by name, each with the package
 * that holds it: every contributor's `validations` (in the registry's order)
 * except the writing package's own and a `.custom` package's, which are the
 * customer's layer, not a package's. The one reading of "a package rule" for
 * every asker of {@link judgePairValidationRuleNames} that holds a registry:
 * this gate, the stored rename pass (`protocol-stored-pair-validation-rule-rename.ts`)
 * and the install-local door.
 */
export function packageRuleHolders(
    contributors: ReadonlyArray<{ packageId: string; definition?: unknown }> | undefined,
    binding: string,
): ReadonlyMap<string, string> {
    const out = new Map<string, string>();
    for (const contributor of contributors ?? []) {
        if (contributor.packageId === binding || isCustomerLayerPackage(contributor.packageId)) continue;
        const rules = isRecord(contributor.definition) ? contributor.definition.validations : undefined;
        if (!Array.isArray(rules)) continue;
        for (const rule of rules) {
            const name = isRecord(rule) ? rule.name : undefined;
            if (typeof name === 'string' && name !== '' && !out.has(name)) out.set(name, contributor.packageId);
        }
    }
    return out;
}

/** Why a validation rule a `.custom` package's extension adds is refused. */
export type PairValidationRuleNameRule = 'held_by_package' | 'unsuffixed_in_pair';

/** One refused rule name, located. */
export interface PairValidationRuleNameRefusal {
    rule: PairValidationRuleNameRule;
    /** Where the name sits in the judged body, e.g. `objectExtensions[0].validations[1].name`. */
    path: string;
    /** The extension's `extend` target. */
    object: string;
    /** The rule name as written. */
    name: string;
    /** The package the body is written into. */
    packageId: string;
    /** `held_by_package`: the package whose rule holds the name, when known. */
    holder?: string;
    /** The door's sentence: what is wrong, then the prescription. */
    message: string;
}

/** What a door hands {@link judgePairValidationRuleNames}. */
export interface PairValidationRuleNameSubject {
    /** The package the body is written into. Not a `.custom` package id ⇒ not judged. */
    packageId: string | null | undefined;
    /** The package's `objectExtensions` entries. */
    objectExtensions?: unknown;
    /**
     * The rules other packages ship for `object`, by name, each with the
     * package that holds it. Absent, or answering `undefined` ⇒ only the
     * suffix is judged.
     */
    packageRulesOf?: (object: string) => ReadonlyMap<string, string | undefined> | undefined;
    /** Whether the package owns `object`: an extension of its own object adds the package's own rules, not judged. */
    ownsObject?: (object: string) => boolean;
    /** Prefix of every reported path, e.g. `packages[1].manifest.`. */
    at?: string;
}

/** `held_by_package`'s sentence. Prescription first: a 4xx message crosses the REST boundary capped at 500 characters. */
function heldByPackageMessage(name: string, object: string, packageId: string, holder: string | undefined): string {
    const fix = isExtensionFieldName(name)
        ? `give it a name of its own ending in \`${EXTENSION_FIELD_SUFFIX}\``
        : `name it '${name}${EXTENSION_FIELD_SUFFIX}'`;
    return `Validation rule '${name}' on object '${object}' in package '${packageId}': ${fix}. The name is held by `
        + `${holder ? `a rule of package '${holder}'` : 'a package rule'}, and a customer rule never replaces or `
        + 'switches off a package rule.';
}

/** `unsuffixed_in_pair`'s sentence. */
function unsuffixedInPairMessage(name: string, object: string, packageId: string): string {
    return `Validation rule '${name}' on object '${object}' in package '${packageId}': name it `
        + `'${name}${EXTENSION_FIELD_SUFFIX}'. A rule a \`.custom\` package adds ends in \`${EXTENSION_FIELD_SUFFIX}\`, `
        + 'so a package\'s next version can never take its name.';
}

/**
 * Ruling 7411414171 (B) — the names of the validation rules a customer's
 * `.custom` package adds to another package's object, judged. The ONE judge:
 * the `object_extension` save, publish and restore gate
 * ({@link objectExtensionItemRefusal}) and `os validate` / `os build`
 * (`@objectstack/cli`) ask it, so every door says the same sentence.
 *
 * In a `.custom` package ({@link isCustomizationPackage}), for each rule an
 * `objectExtensions` entry adds to an object the package does not own:
 *
 *   - `held_by_package` — the name is one
 *     {@link PairValidationRuleNameSubject.packageRulesOf} lists: refused,
 *     since the registry fold never lets a customer rule replace or switch off
 *     a package rule (the package's rule runs, and this one would not);
 *   - `unsuffixed_in_pair` — the name does not end in `__c`
 *     (`EXTENSION_FIELD_SUFFIX`, the customer suffix of extension fields and
 *     picklist values): refused, so a package's next version can never take
 *     it.
 *
 * One row per refused rule, `held_by_package` when both hold. A package that
 * is not `.custom`, a body bound to no package, and a rule with no string
 * name are not judged. Pure: no I/O, no throw.
 */
export function judgePairValidationRuleNames(subject: PairValidationRuleNameSubject): PairValidationRuleNameRefusal[] {
    const { packageId } = subject;
    if (typeof packageId !== 'string' || !isCustomerLayerPackage(packageId)) return [];
    const extensions = subject.objectExtensions;
    if (!Array.isArray(extensions)) return [];
    const at = subject.at ?? '';
    const out: PairValidationRuleNameRefusal[] = [];
    extensions.forEach((extension, i) => {
        if (!isRecord(extension) || typeof extension.extend !== 'string') return;
        const object = extension.extend;
        if (subject.ownsObject?.(object) === true) return;
        const rules = extension.validations;
        if (!Array.isArray(rules)) return;
        const held = subject.packageRulesOf?.(object);
        rules.forEach((rule, j) => {
            const name = isRecord(rule) ? rule.name : undefined;
            if (typeof name !== 'string' || name === '') return;
            const path = `${at}objectExtensions[${i}].validations[${j}].name`;
            if (held?.has(name)) {
                const holder = held.get(name);
                out.push({
                    rule: 'held_by_package', path, object, name, packageId,
                    ...(holder ? { holder } : {}),
                    message: heldByPackageMessage(name, object, packageId, holder),
                });
            } else if (!isExtensionFieldName(name)) {
                out.push({
                    rule: 'unsuffixed_in_pair', path, object, name, packageId,
                    message: unsuffixedInPairMessage(name, object, packageId),
                });
            }
        });
    });
    return out;
}

/** The active doors' envelope for {@link judgePairValidationRuleNames}' rows: `VALIDATION_ERROR` / 400, one issue per rule. */
export function pairValidationRuleNameRefusalError(
    refusals: readonly PairValidationRuleNameRefusal[],
): Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] } {
    const [first] = refusals;
    const more = refusals.length - 1;
    const err = new Error(
        `${first!.message}${more > 0 ? ` (${more} more rule${more === 1 ? '' : 's'} in \`issues\`.)` : ''}`,
    ) as Error & { code: 'VALIDATION_ERROR'; status: 400; issues: MetadataIssueEntry[] };
    err.code = 'VALIDATION_ERROR';
    err.status = 400;
    err.issues = refusals.map((r) => ({ path: r.path, message: r.message, code: 'custom' }));
    return err;
}

/**
 * The body a sync registers for a stored `object_extension` row: the WHOLE
 * parsed body (`ObjectExtensionSchema`: its defaults, such as `priority`, and
 * its rewrites applied), with the envelope peeled off first and the row's
 * tenant provenance stated (ADR-0010 `_provenance: 'org'`, as every stored
 * `object` row registers). Throws the parse's error for a body the schema
 * refuses, so each sync's own per-row handling names it.
 */
export function registrableObjectExtension(
    body: unknown,
): { extend: string; priority?: number } & Record<string, unknown> {
    const parsed = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse(body);
    if (!parsed.success) {
        const first = parsed.error.issues[0];
        const err = new Error(
            `stored object extension does not parse as ObjectExtensionSchema`
            + (first ? ` (${first.path.join('.') || '<root>'}: ${first.message})` : ''),
        ) as Error & { code: string; status: number };
        err.code = 'INVALID_METADATA';
        err.status = 422;
        throw err;
    }
    const registrable = parsed.data as { extend: string; priority?: number } & Record<string, unknown>;
    return { ...registrable, _provenance: 'org' };
}

/**
 * [#39401] Which kind of sync registers an `object_extension` row: `'stored'`
 * reads a row at rest ({@link registrableStoredObjectExtension}), `'write'`
 * follows a write and stays strict ({@link registrableObjectExtension}).
 */
export type StoredExtensionReading = 'stored' | 'write';

/**
 * [#39401] One reason the current `ObjectExtensionSchema` refuses a STORED
 * row's body: where, the schema's own sentence, and the upgrade-guide entry
 * that narrowed the rule, when one did.
 */
export interface StoredObjectExtensionRefusal {
    /** The issue's dotted path in the body (`fields.region__c.precision`). */
    readonly path: string;
    readonly message: string;
    /** The v19 semantic upgrade entry whose narrowing refuses it; absent when none does. */
    readonly entryId?: string;
}

/**
 * The FieldSchema narrowings a stored extension row written before them can
 * carry, each with the issue it parses to under an extension's `fields`
 * (`fields.NAME.…`). A save or publish answers the same issue as a 422; a
 * stored row is not rewritten by any of these entries (none has a conversion), so
 * the boot names the entry the author's fix follows.
 */
const STORED_FIELD_NARROWINGS: ReadonlyArray<{ readonly entryId: string; readonly matches: (tail: readonly PropertyKey[], code: string) => boolean }> = [
    // `FieldSchema.precision`: `z.number().int().min(1)`.
    { entryId: 'field-precision-zero-refused', matches: (tail, code) => tail.length === 1 && tail[0] === 'precision' && code === 'too_small' },
    // The field's own refinement: `options.N.value`, the entry that repeats an earlier one.
    {
        entryId: 'field-option-value-repeated-refused',
        matches: (tail, code) => tail.length === 3 && tail[0] === 'options' && typeof tail[1] === 'number' && tail[2] === 'value' && code === 'custom',
    },
    // `LookupFilterEntrySchema.field`: `z.string().regex(…)`, a blank name at `lookupFilters.N.field`.
    {
        entryId: 'lookup-filter-empty-field-refused',
        matches: (tail, code) => tail.length === 3 && tail[0] === 'lookupFilters' && typeof tail[1] === 'number' && tail[2] === 'field' && code === 'invalid_format',
    },
];

function entryIdOf(issue: z.core.$ZodIssue): string | undefined {
    if (issue.path.length < 3 || issue.path[0] !== 'fields') return undefined;
    const tail = issue.path.slice(2);
    return STORED_FIELD_NARROWINGS.find((n) => n.matches(tail, issue.code))?.entryId;
}

const dottedPath = (path: readonly PropertyKey[]): string => path.map(String).join('.') || '<root>';

/**
 * [#39401] Why the current schema refuses a stored `object_extension` body,
 * one entry per issue the strict parse reports; empty when the body parses.
 * The boot hydration's log line reads it ({@link registrableStoredObjectExtension}
 * registers the row anyway).
 */
export function storedObjectExtensionRefusals(body: unknown): StoredObjectExtensionRefusal[] {
    const parsed = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse(body);
    if (parsed.success) return [];
    return parsed.error.issues.map((issue) => {
        const entryId = entryIdOf(issue);
        return { path: dottedPath(issue.path), message: issue.message, ...(entryId ? { entryId } : {}) };
    });
}

/**
 * [#39401, ADR-0087 stored-row section: "Writes stay gated; reads diagnose,
 * never drop"] The body a stored-row sync registers for an `object_extension`
 * row: {@link registrableObjectExtension}'s whole parsed body whenever the
 * current schema admits it. A row the schema now refuses (a `FieldSchema`
 * narrowing landed after it was stored: `precision: 0`, an option value
 * repeated) is registered anyway, as a stored `object` row is, so the fields
 * it adds stay served and the row stays fixable in Studio:
 *
 *  - when every issue sits under one of its `fields`, the body is parsed
 *    without those fields — the extension's own defaults (`priority`) and
 *    every other field's parse apply — and each refused field is put back as
 *    stored, in its pre-narrowing shape;
 *  - otherwise the stored body registers as it stands, its envelope peeled
 *    off and the `priority` default the parse would give applied.
 *
 * Either way the row is stamped `_provenance: 'org'`. Only a body with no
 * object to extend (no string `extend`) is refused, with the strict parse's
 * error: there is no contributor address to register it under. The save and
 * publish doors keep the strict {@link registrableObjectExtension}: the
 * next write of the row is refused until it is fixed.
 */
export function registrableStoredObjectExtension(
    body: unknown,
): { extend: string; priority?: number } & Record<string, unknown> {
    const parsed = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse(body);
    if (parsed.success) return registrableObjectExtension(body);
    const stored = withoutProtectionEnvelope(body);
    if (!isRecord(stored) || typeof stored.extend !== 'string' || stored.extend === '') {
        return registrableObjectExtension(body);
    }
    const storedFields = isRecord(stored.fields) ? stored.fields : undefined;
    const refusedFields = new Set<string>();
    let allUnderFields = storedFields !== undefined;
    for (const issue of parsed.error.issues) {
        const [head, name] = issue.path;
        if (head === 'fields' && typeof name === 'string' && storedFields !== undefined && name in storedFields) {
            refusedFields.add(name);
        } else {
            allUnderFields = false;
        }
    }
    if (allUnderFields && storedFields !== undefined) {
        const probe = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse({
            ...stored,
            fields: Object.fromEntries(Object.entries(storedFields).filter(([name]) => !refusedFields.has(name))),
        });
        if (probe.success) {
            const data = probe.data as { extend: string; priority?: number; fields?: Record<string, unknown> } & Record<string, unknown>;
            const parsedFields = data.fields ?? {};
            // Stored key order: each admitted field as parsed, each refused one as stored.
            const fields = Object.fromEntries(Object.keys(storedFields).map((name) => [
                name, refusedFields.has(name) ? storedFields[name] : parsedFields[name],
            ]));
            return { ...data, fields, _provenance: 'org' };
        }
    }
    const asStored = stored as { extend: string; priority?: unknown } & Record<string, unknown>;
    return {
        ...asStored,
        ...(asStored.priority === undefined ? { priority: defaultExtensionPriority() } : {}),
        _provenance: 'org',
    } as { extend: string; priority?: number } & Record<string, unknown>;
}

/**
 * The `priority` an extension body that names none parses to, read off
 * `ObjectExtensionSchema` itself (its `.default`) so no second copy of the
 * number is kept here.
 */
function defaultExtensionPriority(): number | undefined {
    const parsed = OBJECT_EXTENSION_ITEM_SCHEMA.safeParse({ extend: 'object' });
    return parsed.success ? (parsed.data as { priority?: number }).priority : undefined;
}

/** `stored object_extension/NAME of package 'P'`: how both boot lines name the row. */
function storedRowName(name: string, packageId: string | undefined): string {
    return `stored ${OBJECT_EXTENSION_TYPE}/${name}${packageId ? ` of package '${packageId}'` : ''}`;
}

/** Each refused path with the upgrade entry that narrowed it, or "no upgrade entry". */
function refusalsPhrase(refusals: readonly StoredObjectExtensionRefusal[]): string {
    return refusals.map((r) =>
        `${r.path} (${r.entryId ? `upgrade entry ${r.entryId}` : 'no upgrade entry'}): ${r.message}`,
    ).join('; ');
}

/** The fix both boot lines name: Studio, or the metadata API's write door for the row. */
function storedRowFix(name: string, packageId: string | undefined): string {
    return `Correct it in Studio, or with PUT /api/v1/meta/${OBJECT_EXTENSION_TYPE}/${name}`
        + `${packageId ? ` naming package '${packageId}'` : ''}.`;
}

/**
 * [#39401] The boot's line for a stored `object_extension` row the current
 * schema refuses and the registry then REGISTERED ({@link registrableStoredObjectExtension}),
 * or `undefined` when `refusals` is empty. Printed only after the
 * registration returned `true`, so it is never a receipt the boot later
 * contradicts; a row the registry refuses gets
 * {@link storedObjectExtensionNotRegisteredLine} instead. `error`, by the
 * AGENTS.md degradation-log rule (the maintainer asked for it to be loud):
 * after it the boot looks healthy while the row is one the next save or
 * publish refuses. It names the row, each refused path with the upgrade entry
 * that narrowed it, the consequence and the fix. The token
 * `[metadata_spec_invalid]` is the generic hydration line's, so an
 * operator's grep finds both kinds.
 */
export function storedObjectExtensionInvalidLine(
    name: string,
    packageId: string | undefined,
    refusals: readonly StoredObjectExtensionRefusal[],
): string | undefined {
    if (refusals.length === 0) return undefined;
    const entries = [...new Set(refusals.map((r) => r.entryId).filter((id): id is string => id !== undefined))];
    const how = entries.length === 0
        ? ''
        : ` as ${entries.length === 1 ? 'the upgrade entry' : 'the upgrade entries'} ${entries.join(', ')} ${entries.length === 1 ? 'says' : 'say'}`;
    return (
        `[Protocol] [metadata_spec_invalid] ${storedRowName(name, packageId)} fails the current spec schema: `
        + `${refusalsPhrase(refusals)}. Registered anyway, the refused declaration kept as stored, so every field it `
        + `adds is still served and behaves as before; its next save or publish is refused (422) until it is `
        + `corrected${how}. ${storedRowFix(name, packageId)}`
    );
}

/**
 * [#39401] The boot's ONE line for a stored `object_extension` row the
 * registry did not register: the stored-row parse refused it (no object to
 * extend), or the registry did (a field whose `type` is absent or unknown, a
 * key an extension cannot contribute). `error`: the fields it adds are
 * absent from the object while the boot completes and everything else looks
 * healthy. When the body also fails the current schema, the refused paths
 * and their upgrade entries are named too, so the author fixes both at once.
 * [ADR-0168 D4.7] `visibility` is the sentence saying what is served for the
 * default visibility the row sets (`accessKeyServingPhrase`), when it sets one.
 */
export function storedObjectExtensionNotRegisteredLine(
    name: string,
    packageId: string | undefined,
    error: unknown,
    refusals: readonly StoredObjectExtensionRefusal[],
    visibility?: string,
): string {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown } | null)?.code;
    return (
        `[Protocol] [metadata_extension_not_registered] ${storedRowName(name, packageId)} is NOT registered: `
        + `${message}${typeof code === 'string' && code !== '' ? ` (code=${code})` : ''}. Until the row is corrected the `
        + `fields it adds are absent from the object it extends (no read, write or column serves them) while the `
        + `boot completes and everything else looks healthy. `
        + (visibility !== undefined ? `${visibility} ` : '')
        + (refusals.length > 0 ? `Its body also fails the current spec schema: ${refusalsPhrase(refusals)}. ` : '')
        + `The row itself is untouched and still reachable. ${storedRowFix(name, packageId)}`
    );
}

/**
 * [ADR-0146 D3; ruling 7652307414, Q2; ADR-0087 stored-row section: "reads
 * diagnose, never drop"] The boot's line for a stored `object_extension` row
 * the registry REGISTERED whose target is a kernel object (step 5a of
 * {@link objectExtensionItemRefusal}), or `undefined` when it is not one or
 * when that step admits it. A row written before step 5a, by any release, is served as it stands; this
 * line is its one signal. `error`, by the AGENTS.md degradation-log rule:
 * after it the boot looks healthy while the row is one its next save,
 * publish or restore refuses (`400`), and an install of a pair that carries
 * it on another environment is refused too. It names the row, the kernel
 * object with its package and scope, the upgrade entry
 * `object-extension-kernel-object-refused` and the way out:
 *
 *  - in a kernel package's own pair (`KERNEL_ID.custom`, which the ensure
 *    door of 18.3.0 created), the row stays served as it is (ADR-0146 D3),
 *    so the line asks for no move;
 *  - in any other package, keep the data in an object of the package's own
 *    with a lookup to the kernel object, then delete the row.
 *
 * Read only from the registry, after the row registered; the row's name is
 * its target (one extension per package per target).
 */
export function storedKernelObjectExtensionLine(
    name: string,
    packageId: string | undefined,
    registry: ObjectExtensionRegistry | undefined,
): string | undefined {
    if (!registry || typeof registry.getObject !== 'function') return undefined;
    const object = registry.getObject(name);
    if (!isRecord(object)) return undefined;
    const kernel = kernelOwnerOf(registry, name, object);
    if (!kernel || kernel.packageId === packageId || organizationCustomizationExtends(registry, name, packageId)) return undefined;
    const base = customizationBasePackageId(packageId);
    const inKernelPair = base !== null && kernelPackageScopeIn(installedManifestsOf(registry), base) !== undefined;
    const head = `[Protocol] [metadata_kernel_object_extension] ${storedRowName(name, packageId)} extends kernel object `
        + `'${name}' (package '${kernel.packageId}', scope '${kernel.scope}'), which takes no fields or rules from this `
        + 'package. Registered anyway, so every field it adds is still served and behaves as before; '
        + 'its next save, publish or restore is refused (400), as the upgrade entry object-extension-kernel-object-refused says. ';
    return inKernelPair
        ? head + `The row is in the pair of kernel package '${base}', which an earlier version created and which stays `
            + 'served as it is (ADR-0146 D3): leave it in place.'
        : head + `Keep the data in an object of your own package with a lookup to '${name}', then delete the row `
            + `(DELETE /api/v1/meta/${OBJECT_EXTENSION_TYPE}/${name}${packageId ? ` naming package '${packageId}'` : ''}).`;
}

/**
 * [ADR-0168 D4.7] Why a stored `object_extension` body cannot be read far
 * enough to say whether it carries `sharingModel`, or `undefined` when it
 * can: a body that is not an object, or one that names no object to extend
 * (no string `extend`), which {@link registrableStoredObjectExtension} has no
 * contributor address for. A body that does not parse as JSON at all never
 * reaches here: its caller names the parse failure.
 */
export function unreadableStoredObjectExtensionReason(body: unknown): string | undefined {
    const stored = withoutProtectionEnvelope(body);
    if (!isRecord(stored)) {
        return `its body is not an object (${stored === null ? 'null' : Array.isArray(stored) ? 'an array' : typeof stored})`;
    }
    if (typeof stored.extend !== 'string' || stored.extend === '') return 'its body names no object to extend (no `extend`)';
    return undefined;
}

/**
 * [ADR-0168 D4.7] The `sharingModel` the pair's unreadable row is registered
 * with. It is none of the key's three values, so every reader of the pair's
 * value reads the row as an unreadable difference and serves the object
 * `private`: the fold (`applyCustomSharingModel`, `@objectstack/objectql`)
 * and the Setup door's entry (`unreadable: true`). Never the app's value,
 * which could widen.
 */
export const UNREADABLE_PAIR_ROW_SHARING_MODEL = '(the stored row cannot be read)';

/** What {@link serveUnreadableStoredObjectExtension} did with the row: whether it closes, and the boot line that names it. */
export interface UnreadableStoredRowServing {
    /** Registered as the pair's unreadable difference. */
    readonly closed: boolean;
    /** The `error` line naming the row, its reason and what is served. */
    readonly line: string;
}

/**
 * [ADR-0168 D4.7] Serve a stored `object_extension` row of a `.custom`
 * package whose body cannot be read ({@link unreadableStoredObjectExtensionReason},
 * or a body that does not parse) CLOSED, never as no row: it is registered
 * as the package's `'extend'` contributor of the object the row is stored
 * under (one extension per package per target, so the row's name is its
 * target), carrying only {@link UNREADABLE_PAIR_ROW_SHARING_MODEL} and the
 * row's tenant provenance (`_provenance: 'org'`), so deleting the row
 * withdraws it and serves the app's value again. Which object it may close
 * is the fold's to judge, as for any value of the key: a `.custom` package
 * that is not the object's pair is skipped and named, and an object that
 * takes no default visibility from an adjustment (ADR-0168 D5 rows 2-4) is
 * served as declared.
 *
 * Returns `undefined` for a row of any other package: it is no adjustment of
 * the object's access (ADR-0168 D3), so the caller names it as it names any
 * row it cannot register. A row with no name is named and closes nothing.
 */
export function serveUnreadableStoredObjectExtension(
    registry: ObjectExtensionRegistry | undefined,
    rowName: unknown,
    packageId: string | undefined,
    reason: string,
): UnreadableStoredRowServing | undefined {
    if (packageId === undefined || !isCustomizationPackage(packageId)) return undefined;
    const name = typeof rowName === 'string' && rowName !== '' ? rowName : undefined;
    if (name === undefined) {
        return {
            closed: false,
            line: `[Protocol] [metadata_extension_unreadable] a stored ${OBJECT_EXTENSION_TYPE} row of package '${packageId}' `
                + `cannot be read: ${reason}, and the row has no name, so the object it adjusts is unknown. It is not `
                + 'registered and closes nothing; the boot completes. The row is untouched in sys_metadata: delete it there.',
        };
    }
    if (typeof registry?.registerObjectExtension !== 'function') {
        return {
            closed: false,
            line: `[Protocol] [metadata_extension_unreadable] ${storedRowName(name, packageId)} cannot be read: ${reason}. `
                + 'There is no registry to serve it in, so it is not registered.',
        };
    }
    registry.registerObjectExtension(
        { extend: name, sharingModel: UNREADABLE_PAIR_ROW_SHARING_MODEL, _unreadableBody: true, _provenance: 'org' },
        packageId,
    );
    return {
        closed: true,
        line: `[Protocol] [metadata_extension_unreadable] ${storedRowName(name, packageId)} cannot be read: ${reason}. `
            + `Served closed (ADR-0168 D4.7): when '${packageId}' is the pair of the app that ships object '${name}', the `
            + 'object is served `private` (owner-only) until the row is repaired or deleted, never the app\'s value, which '
            + 'could widen; an object that takes no default visibility from an adjustment is served as declared. The '
            + `fields and arrangement the row adds are absent meanwhile. ${storedRowFix(name, packageId)} Deleting the row `
            + `(DELETE /api/v1/meta/${OBJECT_EXTENSION_TYPE}/${name} naming package '${packageId}') serves the app's value again.`,
    };
}
