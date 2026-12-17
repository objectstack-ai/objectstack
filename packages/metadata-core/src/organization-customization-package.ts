// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333, ADR-0146 D3 as amended 2026-12-09] The organization customization
 * package as the doors meet it: which installed package IS it, and the five
 * acts every door refuses on it.
 *
 * The constants are `@objectstack/spec/kernel`'s
 * (`./organization-customization-package`); this module reads a MANIFEST and
 * answers the doors' two questions, so the runtime's HTTP doors, the protocol's
 * install and uninstall primitives, the registry's boot seed and the package
 * service's hydration ask one predicate and say one sentence per act.
 *
 * ## "This package" is the id AND the namespace
 *
 * The package is the one whose manifest carries
 * {@link ORGANIZATION_CUSTOMIZATION_PACKAGE_ID} AND declares
 * {@link ORGANIZATION_CUSTOMIZATION_NAMESPACE} — the pair its ensure door
 * writes (merge question 20). The id alone is not enough: before this card a
 * package under that id could only have been installed by hand, under any
 * namespace, and such a package is an author's like any other — it keeps
 * every act it had. Only the package the ensure door creates (or an export of
 * it, which carries both) is held.
 *
 * ## The five refused acts (merge question 21)
 *
 * The package is never disabled and never uninstalled; it is never the source
 * of a duplicate; its manifest is never edited over the API; and an install of
 * it never asks to land disabled. Each act is refused `409 RESOURCE_CONFLICT`
 * — a state of the resource the request cannot change, the code the
 * registry's other "this package cannot do that now" answers already use —
 * before anything is written, with a sentence that names the act and what an
 * administrator does instead. Authoring into it is NOT refused here: the
 * package is writable, and which types it takes is the type gate's question
 * (merge question 18), asked where a save lands.
 */

import {
    ORGANIZATION_CUSTOMIZATION_NAMESPACE,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
    ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME,
} from '@objectstack/spec/kernel';

/** The ensure door's route, named in every sentence that sends an administrator to it. */
export const ORGANIZATION_CUSTOMIZATION_ENSURE_ROUTE = '/api/v1/packages/ensure-organization-customization';

/**
 * Whether `manifest` is the organization customization package's: its `id` is
 * {@link ORGANIZATION_CUSTOMIZATION_PACKAGE_ID} and its `namespace` is
 * {@link ORGANIZATION_CUSTOMIZATION_NAMESPACE}, both exactly (module header).
 */
export function isOrganizationCustomizationManifest(manifest: unknown): boolean {
    if (!manifest || typeof manifest !== 'object') return false;
    const m = manifest as { id?: unknown; namespace?: unknown };
    return m.id === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID && m.namespace === ORGANIZATION_CUSTOMIZATION_NAMESPACE;
}

/** The manifest keys the ensure door writes, and the only ones an install of the package may carry. */
const ENSURED_MANIFEST_KEYS: ReadonlySet<string> = new Set(['id', 'name', 'version', 'type', 'scope', 'namespace']);

/** The version the ensure door writes. */
const ENSURED_MANIFEST_VERSION = '0.1.0';

/**
 * Why an install door that admits the package refuses `manifest`, or
 * `undefined` when it is exactly the manifest the ensure door writes: the id,
 * the namespace, the English name, version `0.1.0`, `type: 'module'`, `scope`
 * `project` or absent, and no other key. The manifest is the platform's
 * (merge question 21), so an install — an export of the package arriving in
 * another environment — carries it unchanged; any other name, version, type,
 * dependency or key would be an edit the manifest door refuses. Asked only
 * for a manifest {@link isOrganizationCustomizationManifest} holds.
 */
export function organizationCustomizationManifestRefusal(manifest: unknown): string | undefined {
    if (!isOrganizationCustomizationManifest(manifest)) return undefined;
    const m = manifest as Record<string, unknown>;
    const differs: string[] = [];
    for (const key of Object.keys(m)) if (!ENSURED_MANIFEST_KEYS.has(key)) differs.push(`\`${key}\` (not written by its ensure door)`);
    if (m.name !== ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME) differs.push(`\`name\` (must be '${ORGANIZATION_CUSTOMIZATION_PACKAGE_NAME}')`);
    if (m.version !== ENSURED_MANIFEST_VERSION) differs.push(`\`version\` (must be '${ENSURED_MANIFEST_VERSION}')`);
    if (m.type !== 'module') differs.push("`type` (must be 'module')");
    if (m.scope !== undefined && m.scope !== 'project') differs.push("`scope` (must be 'project')");
    if (differs.length === 0) return undefined;
    return `Package '${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}' is the deployment's organization customization package `
        + '(ADR-0146 D3), and its manifest is fixed by the platform: it installs only as its ensure door writes it. '
        + `This manifest differs in ${differs.join(', ')}. Install the package's own export unchanged, or create it `
        + `with \`POST ${ORGANIZATION_CUSTOMIZATION_ENSURE_ROUTE}\`. Nothing was installed.`;
}

/**
 * Whether the registry holds the organization customization package under
 * `packageId`: `installed` is the door's registry lookup
 * (`SchemaRegistry.getPackage`), typed `unknown` so a door hands its lookup as
 * it is; a row whose manifest is not the package's answers `false`.
 */
export function isInstalledOrganizationCustomizationPackage(
    packageId: unknown,
    installed: ((packageId: string) => unknown) | undefined,
): boolean {
    if (packageId !== ORGANIZATION_CUSTOMIZATION_PACKAGE_ID || typeof installed !== 'function') return false;
    const row = installed(packageId) as { manifest?: unknown } | null | undefined;
    return row !== null && typeof row === 'object' && isOrganizationCustomizationManifest(row.manifest);
}

/** The five acts the package refuses (merge question 21). */
export type OrganizationCustomizationRefusedAct =
    | 'disable'
    | 'uninstall'
    | 'duplicate'
    | 'edit-manifest'
    | 'install-disabled';

/** The sentence each act is refused with, after the shared opening. */
const ACT_SENTENCES: Readonly<Record<OrganizationCustomizationRefusedAct, string>> = {
    'disable': 'It is never disabled: the positions and permission sets in it stay in force while the deployment '
        + 'runs. Remove or change what is inside it instead.',
    'uninstall': 'It is never uninstalled or deleted: the positions and permission sets in it belong to the '
        + 'deployment. Delete what is inside it instead.',
    'duplicate': 'It is never the source of a duplicate: there is one per deployment. Create a new package and '
        + 'author into it instead.',
    'edit-manifest': 'Its manifest is fixed by the platform (id, namespace, name and version) and is not edited '
        + 'over this API. Its label in other languages comes from the platform\'s translations.',
    'install-disabled': 'It is never installed disabled: install it enabled, without `enableOnInstall: false`.',
};

/**
 * The refusal sentence for `act` on the organization customization package.
 * Nothing is written by the door that answers it.
 */
export function organizationCustomizationRefusalMessage(act: OrganizationCustomizationRefusedAct): string {
    return `Package '${ORGANIZATION_CUSTOMIZATION_PACKAGE_ID}' is the deployment's organization customization package `
        + `(ADR-0146 D3). ${ACT_SENTENCES[act]} Nothing was changed.`;
}

/** Brands the thrown carrier, so a door recognises it across package copies. */
const ORGANIZATION_CUSTOMIZATION_REFUSAL = Symbol.for('objectstack.organizationCustomizationRefusal');

/** What a primitive below HTTP throws for a refused act: `409`, `RESOURCE_CONFLICT`. */
export type OrganizationCustomizationRefusalError = Error & {
    statusCode: 409;
    code: 'RESOURCE_CONFLICT';
    act: OrganizationCustomizationRefusedAct;
};

/** The refusal of `act` as a throwable, for a door below HTTP (the install and uninstall primitives). */
export function organizationCustomizationRefusalError(
    act: OrganizationCustomizationRefusedAct,
): OrganizationCustomizationRefusalError {
    return Object.assign(new Error(organizationCustomizationRefusalMessage(act)), {
        statusCode: 409 as const,
        code: 'RESOURCE_CONFLICT' as const,
        act,
        [ORGANIZATION_CUSTOMIZATION_REFUSAL]: true,
    });
}

/** Whether `err` is {@link organizationCustomizationRefusalError}'s carrier. */
export function isOrganizationCustomizationRefusalError(err: unknown): err is OrganizationCustomizationRefusalError {
    return err instanceof Error
        && (err as unknown as Record<symbol, unknown>)[ORGANIZATION_CUSTOMIZATION_REFUSAL] === true;
}
