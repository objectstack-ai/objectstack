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
 * ## One reading, the boot's
 *
 * The posture is read as the boot reads it (`bootTenancyPostureOf`), and the
 * finding is the save door's own (`findExternalObjectScopeGaps`), so the
 * sentence and the three ways out are one everywhere.
 *
 * The object is judged as the next boot will hold it: with the fields every
 * `objectExtensions` entry of the install adds, and those an extension from
 * another installed package adds. The save door folds the written package's own
 * extension only, because an author can still move the declaration onto the
 * object. An installed package cannot be edited here, so a package this
 * deployment would start with is not refused.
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

/** The registry reads this step makes: the extensions of packages the install does not deliver. */
export interface ExternalScopeInstallRegistry {
    getObjectContributors?(fqn: string): ReadonlyArray<{ packageId: string; ownership: string; definition?: unknown }>;
    isPackageDisabled?(packageId?: string): boolean;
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

interface DeliveredObject {
    readonly object: Rec;
    readonly name: string;
    readonly path: string;
    readonly packageId?: string;
}

/** A body flat: its manifest fields beside its collections, the collections winning, as the install reads one. */
function flat(body: Rec): Rec {
    if (!isRec(body.manifest)) return body;
    const { manifest, ...sections } = body;
    return { ...manifest, ...sections };
}

/** What the install registers that this rule reads. */
function deliveredObjects(artifact: Rec): { objects: DeliveredObject[]; extensions: unknown[]; packageIds: Set<string> } {
    const objects: DeliveredObject[] = [];
    const extensions: unknown[] = [];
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
    const walkBody = (body: Rec, prefix: string, packageId: string | undefined): void => {
        pushAll(body.objects, `${prefix}objects`, packageId);
        extensions.push(...arrayOf(body.objectExtensions));
        arrayOf(body.plugins).forEach((plugin, p) => {
            if (isRec(plugin)) pushAll(plugin.objects, `${prefix}plugins[${p}].objects`, packageId);
        });
    };

    if (!Array.isArray(artifact.packages)) {
        const body = flat(artifact);
        const id = artifactPackageId(body);
        if (id !== undefined) packageIds.add(id);
        walkBody(body, '', undefined);
        return { objects, extensions, packageIds };
    }

    artifact.packages.forEach((entry: unknown, n: number) => {
        if (!isRec(entry) || !isRec(entry.manifest)) return;
        const body = flat(entry.manifest);
        const id = artifactPackageId(body);
        if (id !== undefined) packageIds.add(id);
        walkBody(body, `packages[${n}].manifest.`, id);
    });
    // An artifact the residual rule cannot read is refused by the steps after
    // this one, which read it through the same resolver.
    let residual: ReturnType<typeof unclaimedTopLevel>;
    try { residual = unclaimedTopLevel(artifact); } catch { residual = undefined; }
    if (residual?.ownerId !== undefined) packageIds.add(residual.ownerId);
    for (const { field, index, type, item } of residual?.items ?? []) {
        if (type === 'object_extension') extensions.push(item);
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
        for (const contribution of registry?.getObjectContributors?.(name) ?? []) {
            // A package this install delivers is replaced by the delivered version.
            if (contribution.ownership !== 'extend' || delivered.packageIds.has(contribution.packageId)) continue;
            if (registry?.isPackageDisabled?.(contribution.packageId)) continue;
            if (isRec(contribution.definition) && isRec(contribution.definition.fields)) Object.assign(added, contribution.definition.fields);
        }
        for (const extension of delivered.extensions) {
            if (isRec(extension) && extension.extend === name && isRec(extension.fields)) Object.assign(added, extension.fields);
        }
        return judge(withFields(object, added)).map((finding) => ({
            ...(packageId !== undefined ? { packageId } : {}),
            rule: finding.rule,
            object: name,
            path: `${path}.${finding.path}`,
            message: finding.message,
            ...(finding.hint !== undefined ? { hint: finding.hint } : {}),
        }));
    });
}
