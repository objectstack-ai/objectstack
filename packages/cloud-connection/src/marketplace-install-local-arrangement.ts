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
 * [ADR-0168 D3.1] The same step pre-judges the default visibility each
 * object extension of an object's pair carries (`sharingModel`), before any
 * write: it moves only through the Setup door, and the pair install writes
 * each item through the save door, which replaces the row whole and refuses
 * a changed value item by item. So an entry whose value differs from the
 * value the target environment's pair holds for the object (the pair's
 * extension as the registry serves it; a missing key is the app's default,
 * either side) refuses the whole install, naming every such object and
 * Setup → Access overview, where the value is set before installing again.
 * An object the pair holds that the body does not carry is left as it is by
 * the install and is not compared. Confirming the change at the install
 * itself is not offered here.
 *
 * Pure: it reads what it is handed and writes nothing.
 */

import { judgeExtensionArrangement, type ExtensionArrangementRefusal } from '@objectstack/metadata-protocol';
import { installedManifestsOf, pairsOf, type InstalledManifestLookup } from '@objectstack/metadata-core';
import { isCustomSharingModel, objectDefaultVisibilityUnavailability } from '@objectstack/spec/data';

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
    getObjectOwner?(fqn: string): { packageId?: string; definition?: unknown } | undefined;
    /** The object as the registry serves it: the app's declaration when its owner holds none. */
    getObject?(fqn: string): unknown;
    getPackage?(id: string): { readonly manifest?: unknown } | undefined;
    /** [ADR-0168 D3.1] Each package's contribution to an object; the pair's `extend` one holds its stored `sharingModel`. */
    getObjectContributors?(fqn: string): Array<{ packageId: string; ownership: string; definition?: unknown }>;
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

/** The objects a body declares, list or map form, each with a string `name`. */
function declaredObjects(body: Record<string, any>): Array<Record<string, any> & { name: string }> {
    const objects = body.objects;
    const list: unknown[] = Array.isArray(objects)
        ? objects
        : isPlainObject(objects) ? Object.entries(objects).map(([name, o]) => (isPlainObject(o) ? { name, ...o } : o)) : [];
    return list.flatMap((o) => (isPlainObject(o) && typeof o.name === 'string' ? [o as Record<string, any> & { name: string }] : []));
}

/** The objects a body declares, list or map form, by name. */
function declaredObjectNames(body: Record<string, any>): string[] {
    return declaredObjects(body).map((o) => o.name);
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
    const byRole = bodies.flatMap(({ id, body }) => judgeExtensionArrangement({
        packageId: typeof id === 'string' ? id : undefined,
        objectExtensions: body.objectExtensions,
        pairsOf: pairsOfObject,
    }));
    const appDefaultOf = (object: string): string | undefined => {
        if (deliveredOwner.has(object)) {
            if (deliveredOwner.get(object) === undefined) return undefined;
            for (const { body } of bodies) {
                const declared = declaredObjects(body).find((o) => o.name === object);
                if (declared) return servedSharingModel(declared);
            }
            return undefined;
        }
        const owner = registry?.getObjectOwner?.(object);
        if (typeof owner?.packageId !== 'string' || owner.packageId === '') return undefined;
        return servedSharingModel(owner.definition ?? registry?.getObject?.(object));
    };
    return [...byRole, ...defaultVisibilityChanges(bodies, registry, pairsOfObject, appDefaultOf)];
}

/**
 * [#42266] The app's value of an object's default visibility, read as the
 * Setup door reads its `appDefault` (`servedSharingModelOf`,
 * `packages/runtime/src/domains/object-default-visibility.ts`; the protocol
 * doors' copy is `objectDefaultVisibilityAppDefault`): a declared
 * `controlled_by_parent` or custom value as declared, an unset one
 * `public_read_write` on a platform object, any other `private`.
 */
function servedSharingModel(declared: unknown): string {
    const value = isPlainObject(declared) ? declared.sharingModel : undefined;
    if (value === 'controlled_by_parent' || isCustomSharingModel(value)) return value;
    if (value == null && objectDefaultVisibilityUnavailability(declared) === 'platform_object') return 'public_read_write';
    return 'private';
}

/** A body's `sharingModel`, `undefined` when it carries none (a `null` is none). */
const sharingModelOf = (body: unknown): unknown => {
    const value = isPlainObject(body) ? body.sharingModel : undefined;
    return value === null ? undefined : value;
};

/** A value as the sentence names it; a missing one is the app's default, named by its value when known. */
const visibilityWords = (value: unknown, appDefault: string | undefined): string =>
    value === undefined
        ? (appDefault === undefined ? "the app's default" : `the app's default ('${appDefault}')`)
        : typeof value === 'string' ? `'${value}'` : JSON.stringify(value);

/**
 * [ADR-0168 D3.1] One refusal per extension of an object's pair whose
 * `sharingModel` differs from the value the installed pair holds for the
 * object, each naming every such object. The generic doors' equality question
 * (`objectDefaultVisibilityChange`, `@objectstack/metadata-protocol`), asked
 * of the whole install before its first write. A registry that cannot list an
 * object's contributors is not asked; the save door still refuses each item.
 */
function defaultVisibilityChanges(
    bodies: readonly DeliveredPackageBody[],
    registry: ArrangementInstallRegistry | undefined,
    pairsOfObject: (object: string) => readonly string[] | undefined,
    appDefaultOf: (object: string) => string | undefined,
): ExtensionArrangementRefusal[] {
    if (typeof registry?.getObjectContributors !== 'function') return [];
    const changed: Array<{ path: string; object: string; packageId: string; from: unknown; to: unknown }> = [];
    for (const { id, body } of bodies) {
        if (typeof id !== 'string' || id === '' || !Array.isArray(body.objectExtensions)) continue;
        body.objectExtensions.forEach((ext: unknown, i: number) => {
            if (!isPlainObject(ext) || typeof ext.extend !== 'string' || ext.extend === '') return;
            const object = ext.extend;
            if (!pairsOfObject(object)?.includes(id)) return;
            const stored = registry.getObjectContributors!(object)
                .find((c) => c.packageId === id && c.ownership === 'extend')?.definition;
            const from = sharingModelOf(stored);
            const to = sharingModelOf(ext);
            if (from === to || (typeof from === 'object' && JSON.stringify(from) === JSON.stringify(to))) return;
            changed.push({ path: `objectExtensions[${i}].sharingModel`, object, packageId: id, from, to });
        });
    }
    const named = changed.map((c) => `'${c.object}'`).join(', ');
    return changed.map(({ path, object, packageId, from, to }) => {
        const appDefault = from === undefined || to === undefined ? appDefaultOf(object) : undefined;
        return {
            path, object, packageId, key: 'sharingModel' as const,
            message: `the extension of object '${object}' in package '${packageId}' would change the object's default `
                + `visibility (\`sharingModel\`) here from ${visibilityWords(from, appDefault)} to ${visibilityWords(to, appDefault)}`
                + (changed.length > 1 ? ` (objects whose default visibility would change: ${named})` : '')
                + '. An installed app object\'s default visibility changes only in Setup → Access overview, which confirms '
                + 'a wider value, records the change and reconciles the sharing rules: set each object there to the value '
                + 'this package carries, then install it again.',
        };
    });
}
