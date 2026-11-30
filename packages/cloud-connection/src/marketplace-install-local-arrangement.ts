// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0146 D10] Step 1c-arrangement of `POST /api/v1/marketplace/install-local`
 * (`MarketplaceInstallLocalPlugin.handleInstall`), judged BY ROLE: every
 * arrangement key (`fieldGroups`, `relatedLists`, `actionLayout`) the artifact's
 * `objectExtensions` carry — each `packages[]` entry's under its own id, or the
 * body's own under the install's id — is asked of
 * `@objectstack/metadata-protocol`'s `judgeExtensionArrangement`, the save
 * door's judge, with the pair lookup the registry fold serves by: a `.custom`
 * package is admitted on an object only when it is one of the object's pairs
 * (`pairsOf` of the object's owner, `@objectstack/metadata-core`). A package
 * that is not a `.custom` package is refused by the suffix rule, as before.
 * The maintainer's ruling on the role half, verbatim: 「保存和安装都拒绝」.
 *
 * This act's artifact is read FIRST and the registry second, for both
 * questions, so the answer is the one the fold gives once it is installed:
 *
 *  - the owner of an object: a package of this artifact that declares it,
 *    else the installed owner (`getObjectOwner`); a target neither knows is
 *    not judged by role (the fold stays the backstop);
 *  - the manifests the pair lookup reads: a delivered package's own, else the
 *    installed one — so a per-package pair an earlier version created,
 *    delivered by this very act, counts as installed and still installs.
 *
 * Pure: it reads what it is handed and writes nothing.
 */

import { judgeExtensionArrangement, type ExtensionArrangementRefusal } from '@objectstack/metadata-protocol';
import { installedManifestsOf, pairsOf, type InstalledManifestLookup } from '@objectstack/metadata-core';

/** One package this install delivers. */
export interface DeliveredPackageBody {
    /** The package id, as its manifest declares it. */
    readonly id: unknown;
    /** The package body, flat: its manifest fields beside its collections (`objects`, `objectExtensions`). */
    readonly body: Record<string, any>;
    /** The manifest the body declares (`type`, `namespace`, `dependencies`), what the pair lookup reads. */
    readonly declared: Record<string, any>;
}

/** The registry, as far as this step reads it. */
export interface ArrangementInstallRegistry {
    getObjectOwner?(fqn: string): { packageId?: string } | undefined;
    getPackage?(id: string): { readonly manifest?: unknown } | undefined;
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** The objects a body declares, list or map form, by name. */
function declaredObjectNames(body: Record<string, any>): string[] {
    const objects = body.objects;
    const list: unknown[] = Array.isArray(objects)
        ? objects
        : isPlainObject(objects) ? Object.entries(objects).map(([name, o]) => (isPlainObject(o) ? { name, ...o } : o)) : [];
    return list.flatMap((o) => (isPlainObject(o) && typeof o.name === 'string' ? [o.name] : []));
}

/**
 * Every arrangement key the delivered `bodies` write that the rule refuses,
 * judged against `registry` (absent: only delivered owners are known), in
 * delivery order. Empty when no body carries `objectExtensions`.
 */
export function installArrangementRefusals(
    bodies: readonly DeliveredPackageBody[],
    registry: ArrangementInstallRegistry | undefined,
): ExtensionArrangementRefusal[] {
    if (!bodies.some(({ body }) => Array.isArray(body.objectExtensions))) return [];
    const deliveredOwner = new Map<string, string | undefined>();
    const deliveredManifest = new Map<string, Record<string, any>>();
    for (const { id, body, declared } of bodies) {
        const packageId = typeof id === 'string' && id !== '' ? id : undefined;
        if (packageId !== undefined && !deliveredManifest.has(packageId)) deliveredManifest.set(packageId, declared);
        for (const name of declaredObjectNames(body)) {
            if (!deliveredOwner.has(name)) deliveredOwner.set(name, packageId);
        }
    }
    const installedRegistry = installedManifestsOf(registry);
    const manifestOf: InstalledManifestLookup = (id) => deliveredManifest.get(id) ?? installedRegistry(id);
    const pairsOfObject = (object: string): readonly string[] | undefined => {
        if (deliveredOwner.has(object)) return pairsOf(deliveredOwner.get(object), manifestOf);
        const installed = registry?.getObjectOwner?.(object);
        return installed ? pairsOf(installed.packageId, manifestOf) : undefined;
    };
    return bodies.flatMap(({ id, body }) => judgeExtensionArrangement({
        packageId: typeof id === 'string' ? id : undefined,
        objectExtensions: body.objectExtensions,
        pairsOf: pairsOfObject,
    }));
}
