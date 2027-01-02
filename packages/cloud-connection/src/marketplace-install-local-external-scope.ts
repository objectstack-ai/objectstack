// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0015 §10, #44522] Step 1c-external-scope of
 * `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`): under the `isolated` and
 * `group` postures, an external object the install would register states its
 * organization scope, or the install is refused.
 *
 * `SecurityPlugin` refuses the boot, by name, when a registered external object
 * states none. The metadata doors refuse such an object at the save (#44402).
 * This door registered it and answered 200, every read of it answered no rows,
 * and the server refused its next start until somebody edited the package.
 *
 * ## The boot's reading
 *
 * The posture is read as the boot reads it (`bootTenancyPostureOf`), and the
 * finding is the save door's own (`findExternalObjectScopeGaps`), so the
 * sentence and the three ways out are one everywhere.
 *
 * The object is judged as the next boot will hold it: with the fields the
 * `objectExtensions` entries of the install add, and those an extension from
 * another installed package adds. A disabled package extends nothing, and an
 * install leaves it disabled: through its row, or through the boot's disable
 * record when it has no row yet (`isPackageDisabled`, `onInstall`). Of several entries
 * of one package for one object, the registry holds the last. The delivered
 * extensions are folded after the installed ones, whatever their `priority`;
 * that differs from the registry only where two packages both declare the
 * object's `organization_id` and one copies the platform's definition key for
 * key. The save door folds the written package's own
 * extension only, because an author can still move the declaration onto the
 * object. An installed package cannot be edited here, so a package this
 * deployment would start with is not refused. One host differs: where
 * `platformGlobalObjects` lists the object, the boot asks nothing of it, and
 * this step still asks for the statement.
 *
 * ## Which objects
 *
 * Every one the registration registers: the `objects` of each package body, of
 * each body's nested `plugins[]`, and of the residual top level of a
 * multi-package artifact as `unclaimedTopLevel` answers it (⛔ never re-derived
 * here).
 *
 * ⛔ Not asked at the `kernel:ready` rehydrate. A package installed before this
 * step, or under `single`, is the boot refusal's to name.
 *
 * Pure: it reads what it is handed and writes nothing.
 */

import { artifactPackageId } from '@objectstack/core';
import { unclaimedTopLevel } from '@objectstack/metadata';
import { bootTenancyPostureOf, findExternalObjectScopeGaps } from '@objectstack/metadata-protocol';
import type { RuntimeAuthoringIssue } from '@objectstack/spec/api';
import { postureEnforcesWall } from '@objectstack/spec/security';

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec => value !== null && typeof value === 'object' && !Array.isArray(value);
const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The registry reads this step makes: the extensions of packages the install does not deliver, and which packages are off. */
export interface ExternalScopeInstallRegistry {
    getObjectContributors?(fqn: string): ReadonlyArray<{ packageId?: string; ownership: string; definition?: unknown }>;
    isPackageDisabled?(packageId?: string, onInstall?: boolean): boolean;
}

/** One refusal row of step 1c-external-scope. */
export interface ExternalScopeInstallRefusal {
    readonly rule: RuntimeAuthoringIssue['rule'];
    readonly object: string;
    /** Where the object sits in the posted artifact, and the key that is missing or wrong on it. */
    readonly path: string;
    readonly message: string;
    readonly hint?: string;
    /** The delivered package the object belongs to, on a multi-package artifact only. */
    readonly packageId?: string;
}

export interface DeliveredExtension {
    readonly entry: Rec;
    readonly packageId?: string;
    /**
     * The artifact's own id, which is none of its packages, owns this one. The
     * registry is given no such package, so no boot disable record is read for it.
     */
    readonly residual?: true;
}

export interface DeliveredObject {
    readonly object: Rec;
    readonly name: string;
    readonly path: string;
    readonly packageId?: string;
}

/** A body flat: its manifest fields beside its collections, the collections winning, as the install reads one. */
export function flat(body: Rec): Rec {
    if (!isRec(body.manifest)) return body;
    const { manifest, ...sections } = body;
    return { ...manifest, ...sections };
}

/** The objects and object extensions the install registers. Read by step 1c-flows too. */
export function deliveredObjects(artifact: Rec): { objects: DeliveredObject[]; extensions: DeliveredExtension[]; packageIds: Set<string> } {
    const objects: DeliveredObject[] = [];
    const extensions: DeliveredExtension[] = [];
    const packageIds = new Set<string>();

    // `registerApp` and `registerPlugin` take a list, or a map keyed by the object's name.
    const pushAll = (collection: unknown, at: string, packageId: string | undefined): void => {
        const owner = packageId !== undefined ? { packageId } : {};
        if (Array.isArray(collection)) {
            collection.forEach((object, i) => {
                if (isRec(object) && typeof object.name === 'string') objects.push({ object, name: object.name, path: `${at}[${i}]`, ...owner });
            });
        } else if (isRec(collection)) {
            for (const [name, object] of Object.entries(collection)) {
                if (isRec(object)) objects.push({ object, name, path: `${at}.${name}`, ...owner });
            }
        }
    };
    const pushExtension = (entry: unknown, packageId: string | undefined): void => {
        if (isRec(entry)) extensions.push({ entry, ...(packageId !== undefined ? { packageId } : {}) });
    };
    /** `id` is the body's package; a row names it (`named`) only where the artifact holds several. */
    const walkBody = (body: Rec, prefix: string, id: string | undefined, named: boolean): void => {
        if (id !== undefined) packageIds.add(id);
        const owner = named ? id : undefined;
        pushAll(body.objects, `${prefix}objects`, owner);
        for (const entry of arrayOf(body.objectExtensions)) pushExtension(entry, id);
        arrayOf(body.plugins).forEach((plugin, p) => {
            if (isRec(plugin)) pushAll(plugin.objects, `${prefix}plugins[${p}].objects`, owner);
        });
    };

    if (!Array.isArray(artifact.packages)) {
        const body = flat(artifact);
        walkBody(body, '', artifactPackageId(body), false);
        return { objects, extensions, packageIds };
    }

    artifact.packages.forEach((entry: unknown, n: number) => {
        if (!isRec(entry) || !isRec(entry.manifest)) return;
        const body = flat(entry.manifest);
        walkBody(body, `packages[${n}].manifest.`, artifactPackageId(body), true);
    });
    // An artifact the residual rule cannot read is refused by the steps after
    // this one, which read it through the same resolver.
    let residual: ReturnType<typeof unclaimedTopLevel>;
    try { residual = unclaimedTopLevel(artifact); } catch { residual = undefined; }
    // A composed artifact may keep one member's manifest: its id is then that
    // member's, whose install does read the boot disable record.
    const ownRow = residual?.ownerId !== undefined && packageIds.has(residual.ownerId);
    if (residual?.ownerId !== undefined) packageIds.add(residual.ownerId);
    for (const { field, index, type, item } of residual?.items ?? []) {
        if (type === 'object_extension' && isRec(item)) {
            extensions.push({ entry: item, ...(ownRow ? {} : { residual: true as const }), ...(residual?.ownerId !== undefined ? { packageId: residual.ownerId } : {}) });
        }
        if (type !== 'object' || !isRec(item) || typeof item.name !== 'string') continue;
        objects.push({
            object: item,
            name: item.name,
            path: `${field}[${index}]`,
            ...(residual?.ownerId !== undefined ? { packageId: residual.ownerId } : {}),
        });
    }
    return { objects, extensions, packageIds };
}

/** `object` with the fields `added` carries folded on; the object's own win a clash. */
function withFields(object: Rec, added: Rec): Rec {
    if (Object.keys(added).length === 0) return object;
    const own = object.fields;
    // `fields` is a map or a list of named fields; `organization_id` is read from either.
    if (Array.isArray(own)) {
        const held = new Set(own.map((field) => (isRec(field) ? field.name : undefined)));
        return {
            ...object,
            fields: [...own, ...Object.entries(added).flatMap(([name, field]) => (held.has(name) ? [] : [isRec(field) ? { ...field, name } : field]))],
        };
    }
    return { ...object, fields: { ...added, ...(isRec(own) ? own : {}) } };
}

/** Why a field that package `from` would add does not count, and what can be done about it. */
function withheldFieldHint(from: string, recorded: boolean): string {
    return `Package '${from}' adds the organization field to this object, but ${recorded
        ? 'this deployment holds a record that disables it, so the install would leave it disabled and the field would not count. '
            + 'The package is not installed, so it cannot be enabled first: state the scope on the object itself.'
        : 'it is disabled, so the field does not count until it is enabled.'}`;
}

/**
 * The refusal rows for the external objects of `artifact` (the CONVERTED one,
 * which is the body that registers) that state no organization scope the wall
 * can enforce, in delivery order. Empty when the posture enforces no wall.
 */
export function externalScopeInstallRefusals(
    artifact: Rec,
    services: { get(name: string): unknown },
    registry: ExternalScopeInstallRegistry | undefined,
): ExternalScopeInstallRefusal[] {
    const posture = bootTenancyPostureOf(services);
    if (posture === undefined || !postureEnforcesWall(posture)) return [];
    const delivered = deliveredObjects(artifact);
    return delivered.objects.flatMap(({ object, name, path, packageId }) => {
        const judge = (body: Rec) => findExternalObjectScopeGaps({ type: 'object', name, body, bootTenancyPosture: posture });
        if (judge(object).length === 0) return [];

        const added: Rec = {};
        // What a disabled package's extension would add, by package: it counts for the hint alone.
        // `recorded`: the package has no row to enable, only the boot's disable record.
        const withheld = new Map<string, { fields: Rec; recorded: boolean }>();
        const withhold = (from: string, fields: unknown, recorded = false): void => {
            withheld.set(from, { fields: isRec(fields) ? fields : {}, recorded });
        };
        for (const { packageId: from, ownership, definition } of registry?.getObjectContributors?.(name) ?? []) {
            // A package this install delivers is replaced by the delivered version.
            if (ownership !== 'extend' || (from !== undefined && delivered.packageIds.has(from))) continue;
            const fields = isRec(definition) ? definition.fields : undefined;
            if (from !== undefined && registry?.isPackageDisabled?.(from)) withhold(from, fields);
            else if (isRec(fields)) Object.assign(added, fields);
        }
        const held = new Map<string | undefined, Rec>();
        for (const { entry, packageId: from, residual } of delivered.extensions) {
            if (entry.extend !== name) continue;
            if (from !== undefined && registry?.isPackageDisabled?.(from, !residual)) {
                withhold(from, entry.fields, !registry.isPackageDisabled(from));
            } else {
                held.set(from, entry);
            }
        }
        for (const { fields } of held.values()) if (isRec(fields)) Object.assign(added, fields);
        const findings = judge(withFields(object, added));
        const cure = findings.length === 0 ? undefined
            : [...withheld].find(([, { fields }]) => judge(withFields(object, { ...added, ...fields })).length === 0);
        return findings.map((finding) => ({
            ...(packageId !== undefined ? { packageId } : {}),
            rule: finding.rule,
            object: name,
            path: `${path}.${finding.path}`,
            message: finding.message,
            ...(cure !== undefined || finding.hint !== undefined ? {
                hint: [
                    ...(cure !== undefined ? [withheldFieldHint(cure[0], cure[1].recorded)] : []),
                    ...(finding.hint !== undefined ? [finding.hint] : []),
                ].join(' '),
            } : {}),
        }));
    });
}
