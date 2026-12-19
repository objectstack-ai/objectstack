// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40601] The three manifest markers that say "this is a platform package",
 * refused on every door a package author's package arrives through.
 *
 * A platform package is one the runtime itself loads: its plugins register
 * their manifests in-process (`SchemaRegistry.installPackage` / `registerApp`
 * at boot), and none of them reaches an install or publish door. Everything a
 * door receives is therefore an author's package, and three manifest values
 * are the platform's alone:
 *
 * - a platform-reserved `namespace` — `ManifestSchema.namespace`'s own rule,
 *   "Platform-reserved namespaces: "base", "system", "sys"" (the set
 *   {@link PLATFORM_RESERVED_NAMESPACES}, also asked by the unmanaged
 *   import's `targetNamespace` refusal);
 * - `scope: 'system'` — cross-project shared identity, proxied to the control
 *   plane (`ManifestSchema.scope`);
 * - an `id` under {@link PLATFORM_PACKAGE_ID_PREFIX} — with one exemption
 *   computed here (another id is ADR-0146 D3's, below): the
 *   paired customization package of an installed platform package
 *   (`com.objectstack.workbench.custom`, ADR-0146 D3). Its id is not the
 *   author's choice: the ensure door derives it from a base that the platform
 *   ships and the customer cannot author into, and an administrator's
 *   customization of such an app moves between environments as that pair.
 *   The exemption holds only when the door can read its registry
 *   ({@link PlatformReservedMarkerOptions.installed}) and the base is there,
 *   under the prefix itself, not authored and not a kernel package (scope
 *   `system` / `cloud`, which the ensure door never pairs). A door that holds
 *   no registry (a publish door, `os doctor`) exempts nothing. The pair's
 *   namespace and scope are judged like any other's. ADR-0146 D3 also fixes
 *   the organization customization package's id under the prefix
 *   (`com.objectstack.organization-customization`, card #40333), created by
 *   its own ensure door. Its id is exempt only where the door says it admits
 *   that package ({@link PlatformReservedMarkerOptions.admitOrganizationCustomization})
 *   and only with the namespace the ensure door writes (`org_customization`,
 *   declared, never derived): the id AND the namespace, so a package under
 *   the id with any other namespace stays refused. The doors that admit it
 *   are the install doors that keep it a writable, authored package — the
 *   ensure door, `POST /packages`, the boot hydration of `sys_packages` and
 *   the marketplace's local install (which routes it to its items branch,
 *   never registering it as code); a publish door, `os doctor`, a
 *   duplicate's target and the unmanaged import admit nothing, and their
 *   refusal names the ensure door.
 *
 * Readers trust these markers: the framework treats `namespace: 'sys'` as the
 * kernel's (permission-set holders), and the control plane keeps a platform
 * package's actions in scope in every app (ruling 3 of #38951). An author's
 * package that carried one would be read as the platform's, so the doors
 * refuse it, loudly and with the marker named, and install or publish nothing.
 *
 * Here, below every door, so the REST, runtime, CLI and marketplace doors and
 * the install primitive read one predicate (`@objectstack/metadata-protocol`
 * re-exports it). Installed packages that already carry a marker are not
 * refused at load: the boot hydration of `sys_packages` and `os doctor`
 * report them.
 */

import { customizationBasePackageId, ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import { ORGANIZATION_CUSTOMIZATION_ENSURE_ROUTE, isOrganizationCustomizationManifest } from './organization-customization-package.js';

/**
 * The platform-reserved namespaces (`ManifestSchema.namespace`'s rule:
 * "Platform-reserved namespaces: "base", "system", "sys""), which many
 * packages share, so none can carry one copy's names.
 */
export const PLATFORM_RESERVED_NAMESPACES: ReadonlySet<string> = new Set(['base', 'system', 'sys']);

/** The `id` prefix of the platform's own packages (`com.objectstack.plugin-auth`, `com.objectstack.audit`). */
export const PLATFORM_PACKAGE_ID_PREFIX = 'com.objectstack.';

/** The manifest `scope` only a platform package declares. */
export const PLATFORM_PACKAGE_SCOPE = 'system';

/**
 * The manifest scopes of a kernel package — the platform's own (`system`) and
 * the control plane's (`cloud`), which the ensure door never pairs. The same
 * list as `customization-pair-lookup.ts`'s and
 * `@objectstack/metadata-protocol`'s `READ_ONLY_PACKAGE_SCOPES`; this
 * module's test pins both scopes as kernel.
 */
const KERNEL_PACKAGE_SCOPES: readonly string[] = ['system', 'cloud'];

/** Which manifest key carries a platform-reserved value. */
export type PlatformReservedMarker = 'namespace' | 'scope' | 'id';

/** One platform-reserved value a manifest declares. */
export interface PlatformReservedMarkerFinding {
    marker: PlatformReservedMarker;
    value: string;
}

/** An installed package as a registry hands it out (`SchemaRegistry.getPackage`). */
export interface PlatformReservedInstalledPackage {
    readonly source?: unknown;
    readonly manifest?: unknown;
}

/** What the predicate reads besides the manifest. */
export interface PlatformReservedMarkerOptions {
    /**
     * The door's registry, read for the pair exemption only (module header).
     * Absent ⇒ no id under the prefix is exempt. Returns the registry's row
     * ({@link PlatformReservedInstalledPackage}), or nothing when the package
     * is not installed; typed `unknown` so a door hands its registry's lookup
     * as it is, and anything else reads as not installed.
     */
    installed?: (packageId: string) => unknown;
    /**
     * [#40333] `true` at a door that admits the organization customization
     * package: its id is then not a finding when the manifest also declares
     * its namespace (module header). Absent or `false` ⇒ the id is refused
     * like any other under the prefix.
     */
    admitOrganizationCustomization?: boolean;
}

/**
 * Whether `id` is the paired customization package of an installed platform
 * package the ensure door pairs: `<base>.custom`, the base under the prefix,
 * installed, not authored and not a kernel package.
 */
function isPlatformPairId(id: string, installed: PlatformReservedMarkerOptions['installed']): boolean {
    if (installed === undefined) return false;
    const baseId = customizationBasePackageId(id);
    if (baseId === null || !baseId.startsWith(PLATFORM_PACKAGE_ID_PREFIX)) return false;
    const base = installed(baseId) as PlatformReservedInstalledPackage | null | undefined;
    if (base === undefined || base === null || typeof base !== 'object' || base.source === 'authored') return false;
    const scope = (base.manifest as { scope?: unknown } | null | undefined)?.scope;
    return !(typeof scope === 'string' && KERNEL_PACKAGE_SCOPES.includes(scope));
}

/**
 * Every platform-reserved value `manifest` declares, in `namespace`, `scope`,
 * `id` order; empty when it declares none. Reads the three keys only, and only
 * string values (a value of any other type is the schema's to refuse). The id
 * of an installed platform package's pair is not a finding when `installed`
 * finds its base (module header).
 */
export function platformReservedMarkersOf(
    manifest: unknown,
    options: PlatformReservedMarkerOptions = {},
): PlatformReservedMarkerFinding[] {
    if (!manifest || typeof manifest !== 'object') return [];
    const m = manifest as { namespace?: unknown; scope?: unknown; id?: unknown };
    const out: PlatformReservedMarkerFinding[] = [];
    if (typeof m.namespace === 'string' && PLATFORM_RESERVED_NAMESPACES.has(m.namespace)) {
        out.push({ marker: 'namespace', value: m.namespace });
    }
    if (m.scope === PLATFORM_PACKAGE_SCOPE) out.push({ marker: 'scope', value: PLATFORM_PACKAGE_SCOPE });
    if (
        typeof m.id === 'string'
        && m.id.startsWith(PLATFORM_PACKAGE_ID_PREFIX)
        && !isPlatformPairId(m.id, options.installed)
        && !(options.admitOrganizationCustomization === true && isOrganizationCustomizationManifest(m))
    ) {
        out.push({ marker: 'id', value: m.id });
    }
    return out;
}

/** How one finding reads in a sentence. */
export function describePlatformReservedMarker(finding: PlatformReservedMarkerFinding): string {
    switch (finding.marker) {
        case 'namespace':
            return `\`namespace: '${finding.value}'\` (the platform-reserved namespaces are `
                + `${[...PLATFORM_RESERVED_NAMESPACES].map((ns) => `'${ns}'`).join(', ')})`;
        case 'scope':
            return `\`scope: '${finding.value}'\``;
        case 'id':
            return `the id '${finding.value}' (ids under '${PLATFORM_PACKAGE_ID_PREFIX}' are the platform's)`;
    }
}

/** A door's refusal of a manifest that carries platform-reserved markers. */
export interface PlatformReservedMarkerRefusal {
    message: string;
    /** `marker` names the first finding; `markers` lists them all. */
    details: { marker: PlatformReservedMarker; markers: PlatformReservedMarkerFinding[] };
}

/**
 * The refusal a door answers when `manifest` carries any platform-reserved
 * marker, or `undefined` when it carries none. `packageId` names the package in
 * the sentence (the door's parsed id; falls back to the manifest's own).
 * `action` is the door's verb ("installed", "published"). `installed` is the
 * door's registry, read for the pair exemption only.
 */
export function platformReservedMarkerRefusal(
    manifest: unknown,
    options: PlatformReservedMarkerOptions & { packageId?: string; action?: string } = {},
): PlatformReservedMarkerRefusal | undefined {
    const markers = platformReservedMarkersOf(manifest, options);
    if (markers.length === 0) return undefined;
    const ownId = (manifest as { id?: unknown } | null)?.id;
    const id = options.packageId ?? (typeof ownId === 'string' ? ownId : '(no id)');
    const action = options.action ?? 'installed';
    return {
        message: `Package '${id}' carries ${markers.map(describePlatformReservedMarker).join(', and ')}, reserved `
            + 'for the platform\'s own packages, which load with the runtime and never arrive through this door. A '
            + `package carrying one would be read as the platform's, so it is not ${action}. Give the package a `
            + `namespace, scope and id of its own (\`scope: 'project'\`, an id under your own reverse domain), `
            + `rebuild it, and try again.${organizationCustomizationClause(markers, options.admitOrganizationCustomization === true)} `
            + `Nothing was ${action}.`,
        details: { marker: markers[0]!.marker, markers },
    };
}

/**
 * [#40333] The sentence a refusal of the organization customization package's
 * id adds, or `''` when no finding is that id. At a door that admits the
 * package the manifest lacked its namespace; at any other door the package is
 * not this door's to bring in.
 */
function organizationCustomizationClause(markers: PlatformReservedMarkerFinding[], admitted: boolean): string {
    if (!markers.some((f) => f.marker === 'id' && f.value === ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)) return '';
    return admitted
        ? ` The organization customization package is admitted here only with \`namespace: 'org_customization'\`, `
            + `declared in its manifest; create it with \`POST ${ORGANIZATION_CUSTOMIZATION_ENSURE_ROUTE}\`.`
        : ' The organization customization package does not arrive through this door: create it with '
            + `\`POST ${ORGANIZATION_CUSTOMIZATION_ENSURE_ROUTE}\`.`;
}

/** Brands the thrown carrier of a refusal, so a door recognises it across package copies. */
const PLATFORM_RESERVED_MARKER_ERROR = Symbol.for('objectstack.platformReservedMarkerRefusal');

/** What a door that throws the refusal throws: `400`, `INVALID_REQUEST`, the markers in `details`. */
export type PlatformReservedMarkerError = Error & {
    statusCode: 400;
    code: 'INVALID_REQUEST';
    details: PlatformReservedMarkerRefusal['details'];
};

/**
 * The refusal as a throwable, for a door below HTTP (the install primitive).
 * The shared thrown-error resolver keeps a closed list of `details` members,
 * so an HTTP door above recognises this carrier
 * ({@link isPlatformReservedMarkerError}) and answers its `details` itself.
 */
export function platformReservedMarkerError(refusal: PlatformReservedMarkerRefusal): PlatformReservedMarkerError {
    return Object.assign(new Error(refusal.message), {
        statusCode: 400 as const,
        code: 'INVALID_REQUEST' as const,
        details: refusal.details,
        [PLATFORM_RESERVED_MARKER_ERROR]: true,
    });
}

/** Whether `err` is {@link platformReservedMarkerError}'s carrier. */
export function isPlatformReservedMarkerError(err: unknown): err is PlatformReservedMarkerError {
    return err instanceof Error && (err as unknown as Record<symbol, unknown>)[PLATFORM_RESERVED_MARKER_ERROR] === true;
}
