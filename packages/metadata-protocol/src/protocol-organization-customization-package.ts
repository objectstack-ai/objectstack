// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333, ADR-0146 D3 as amended 2026-12-09] The ensure door of the
 * organization customization package — the body of
 * `ObjectStackProtocolImplementation#ensureOrganizationCustomizationPackage`.
 *
 * The deployment has ONE such package (merge question 23), and this is its ONE
 * creation path (merge question 20): it answers the package when it is
 * installed and creates it when it is absent, `created` saying which. It
 * creates THROUGH `installPackage`, the one install primitive, so the package
 * lands in the registry and in `sys_packages` together, and it is the
 * primitive's caller that admits the package's id under the platform prefix
 * (`admitOrganizationCustomization`, read by the reserved-marker predicate of
 * `@objectstack/metadata-core`), with the namespace this door writes.
 *
 * The manifest it writes is fixed: the id, the namespace (declared, never
 * derived from the id), the English name, version `0.1.0`, `type: 'module'`
 * and `scope: 'project'` — all from `@objectstack/spec/kernel`'s constants.
 * Nothing of it is requested: the request is an empty object
 * (`EnsureOrganizationCustomizationPackageRequestSchema`), and a key it
 * carries is refused, never ignored.
 *
 * An installed package under the id that does not declare the namespace is
 * NOT adopted or rewritten — the door refuses `409` naming what it declares,
 * as the pair's ensure door refuses a pair that lacks its namespace. A
 * namespace another package holds is refused `422 NAMESPACE_CONFLICT`, before
 * the install. Concurrent calls leave one package: each waits for the call in
 * flight on the same registry and judges afresh ({@link ORG_FLIGHTS}).
 *
 * The caller is not judged here: who may ensure the package (`manage_metadata`
 * under `single`, the platform operator alone under a wall) is the HTTP
 * door's question, asked before this body runs.
 */

import type { ObjectStackProtocolImplementation } from './protocol.js';
import { isWritablePackage } from './package-writability.js';
import { EnsureOrganizationCustomizationPackageRequestSchema } from '@objectstack/spec/api';
import type {
    EnsureOrganizationCustomizationPackageRequest,
    EnsureOrganizationCustomizationPackageResponse,
    InstallPackageRequest,
} from '@objectstack/spec/api';
import {
    ORGANIZATION_CUSTOMIZATION_NAMESPACE,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
} from '@objectstack/spec/kernel';
import { isOrganizationCustomizationManifest } from '@objectstack/metadata-core';
import type { InstallPackageDoorMembers } from './protocol-package-install.js';

/** The version the created package starts at: the default `installPackage` gives a versionless package. */
const CREATED_VERSION = '0.1.0';

/**
 * The `ObjectStackProtocolImplementation` members the body reads — `engine` (a
 * getter, so a test that replaces it on a constructed protocol is read) and
 * the install primitive.
 */
export interface OrganizationCustomizationPackageHost {
    readonly engine: ObjectStackProtocolImplementation['engine'];
    installPackage(request: InstallPackageRequest & InstallPackageDoorMembers): ReturnType<ObjectStackProtocolImplementation['installPackage']>;
}

/** The registry, as far as the door reads it. */
interface OrganizationCustomizationRegistry {
    getPackage(id: string): { manifest?: { namespace?: unknown } } | undefined;
    getNamespaceOwners?(namespace: string): string[];
}

/**
 * The call in flight per registry. The install primitive's `sys_packages`
 * persist is asynchronous, so two concurrent calls could both read "absent"
 * and both install; each call waits out the one in flight, then judges again.
 * Keyed by registry so two engines in one process never wait on each other.
 */
const ORG_FLIGHTS = new WeakMap<object, Promise<unknown>>();

/** An ADR-0112 refusal: the sentence, its status, and a registered code where one is stamped. */
function refusal(status: number, message: string, code?: string): Error {
    return Object.assign(new Error(message), { statusCode: status, ...(code ? { code } : {}) });
}

/** The body of `ObjectStackProtocolImplementation#ensureOrganizationCustomizationPackage`; the module header is its contract. */
export async function ensureOrganizationCustomizationPackage(
    this: OrganizationCustomizationPackageHost,
    request: EnsureOrganizationCustomizationPackageRequest,
): Promise<EnsureOrganizationCustomizationPackageResponse> {
    const declared = EnsureOrganizationCustomizationPackageRequestSchema.safeParse(request ?? {});
    if (!declared.success) {
        const located = declared.error.issues
            .map((issue) => `${issue.path.map(String).join('.') || '(request)'}: ${issue.message}`)
            .join('; ');
        throw refusal(400, `Invalid ensureOrganizationCustomizationPackage request — ${located}. The package's id, `
            + 'namespace and name are fixed by the platform, so the request carries nothing.');
    }

    const registry = (this.engine as { registry?: OrganizationCustomizationRegistry } | undefined)?.registry;
    if (!registry || typeof registry.getPackage !== 'function') {
        throw refusal(503, 'Package service not available: no package registry to ensure the organization '
            + 'customization package in.');
    }

    for (let pending = ORG_FLIGHTS.get(registry); pending; pending = ORG_FLIGHTS.get(registry)) {
        await pending.catch(() => undefined);
    }
    const run = ensureOnce.call(this, registry);
    ORG_FLIGHTS.set(registry, run);
    try {
        return await run;
    } finally {
        if (ORG_FLIGHTS.get(registry) === run) ORG_FLIGHTS.delete(registry);
    }
}

/** One judgement of the registry, and the create when the package is absent. */
async function ensureOnce(
    this: OrganizationCustomizationPackageHost,
    registry: OrganizationCustomizationRegistry,
): Promise<EnsureOrganizationCustomizationPackageResponse> {
    const id = ORGANIZATION_CUSTOMIZATION_PACKAGE_ID;
    const namespace = ORGANIZATION_CUSTOMIZATION_NAMESPACE;

    const existing = registry.getPackage(id);
    if (existing) {
        if (!isOrganizationCustomizationManifest(existing.manifest)) {
            const declaredNamespace = existing.manifest?.namespace;
            throw refusal(409, `Package '${id}' is installed but is not the organization customization package: it `
                + `declares ${typeof declaredNamespace === 'string' && declaredNamespace !== '' ? `namespace '${declaredNamespace}'` : 'no namespace'}, `
                + `not '${namespace}'. It is not adopted or rewritten — delete it, then ensure the package again `
                + '(ADR-0146 D3).', 'RESOURCE_CONFLICT');
        }
        return { packageId: id, namespace, created: false, writable: isWritablePackage(this.engine, id) };
    }

    // The namespace is the package's alone: an owner other than the package is
    // refused here, before the install.
    const owner = registry.getNamespaceOwners?.(namespace)?.find((ownerId) => ownerId !== id);
    if (owner !== undefined) {
        throw refusal(422, `Cannot ensure '${id}': its namespace '${namespace}' is already owned by package `
            + `'${owner}'. The organization customization package's namespace is fixed and has no alternative; `
            + `uninstall '${owner}' or move it off that namespace, then ensure the package again (ADR-0146 D3).`,
        'NAMESPACE_CONFLICT');
    }

    await this.installPackage({
        manifest: {
            id,
            name: ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
            version: CREATED_VERSION,
            type: 'module',
            scope: 'project',
            namespace,
        },
        admitOrganizationCustomization: true,
    } as InstallPackageRequest & InstallPackageDoorMembers);
    return { packageId: id, namespace, created: true, writable: isWritablePackage(this.engine, id) };
}
