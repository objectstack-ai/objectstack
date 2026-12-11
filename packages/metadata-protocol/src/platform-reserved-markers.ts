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
 *   {@link PLATFORM_RESERVED_NAMESPACES}, shared with the unmanaged import's
 *   `targetNamespace` refusal);
 * - `scope: 'system'` — cross-project shared identity, proxied to the control
 *   plane (`ManifestSchema.scope`);
 * - an `id` under {@link PLATFORM_PACKAGE_ID_PREFIX} — except the paired
 *   customization package of a platform base (`com.objectstack.workbench.custom`,
 *   ADR-0146 D3). Its id is not the author's choice: the ensure door derives it
 *   from the base (`customizationBasePackageId`), and an administrator's
 *   customization of a platform app such as Workbench travels between
 *   environments as that pair, through these same doors. Its namespace
 *   (`<base>_custom`) and scope are still judged.
 *
 * Readers trust these markers: the framework treats `namespace: 'sys'` as the
 * kernel's (permission-set holders), and the control plane keeps a platform
 * package's actions in scope in every app (ruling 3 of #38951). An author's
 * package that carried one would be read as the platform's, so the doors
 * refuse it, loudly and with the marker named, and install or publish nothing.
 *
 * Installed packages that already carry one are not refused at boot (they
 * keep loading): `os doctor` reports them.
 */

import { customizationBasePackageId } from '@objectstack/spec/kernel';
import { PLATFORM_RESERVED_NAMESPACES } from './package-namespace-rename.js';

/** The `id` prefix of the platform's own packages (`com.objectstack.plugin-auth`, `com.objectstack.audit`). */
export const PLATFORM_PACKAGE_ID_PREFIX = 'com.objectstack.';

/** The manifest `scope` only a platform package declares. */
export const PLATFORM_PACKAGE_SCOPE = 'system';

/** Which manifest key carries a platform-reserved value. */
export type PlatformReservedMarker = 'namespace' | 'scope' | 'id';

/** One platform-reserved value a manifest declares. */
export interface PlatformReservedMarkerFinding {
    marker: PlatformReservedMarker;
    value: string;
}

/**
 * Every platform-reserved value `manifest` declares, in `namespace`, `scope`,
 * `id` order; empty when it declares none. Reads the three keys only, and only
 * string values (a value of any other type is the schema's to refuse). A
 * platform base's paired customization id is not a finding (module header).
 */
export function platformReservedMarkersOf(manifest: unknown): PlatformReservedMarkerFinding[] {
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
        && customizationBasePackageId(m.id) === null
    ) {
        out.push({ marker: 'id', value: m.id });
    }
    return out;
}

/** How one finding reads in a sentence. */
function describeMarker(finding: PlatformReservedMarkerFinding): string {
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
 * `action` is the door's verb ("installed", "published").
 */
export function platformReservedMarkerRefusal(
    manifest: unknown,
    options: { packageId?: string; action?: string } = {},
): PlatformReservedMarkerRefusal | undefined {
    const markers = platformReservedMarkersOf(manifest);
    if (markers.length === 0) return undefined;
    const ownId = (manifest as { id?: unknown } | null)?.id;
    const id = options.packageId ?? (typeof ownId === 'string' ? ownId : '(no id)');
    const action = options.action ?? 'installed';
    return {
        message: `Package '${id}' declares ${markers.map(describeMarker).join(', and ')}, reserved for the `
            + 'platform\'s own packages, which load with the runtime and never arrive through this door. A package '
            + `carrying one would be read as the platform's, so it is not ${action}. Give the package a namespace, `
            + `scope and id of its own (\`scope: 'project'\`, an id under your own reverse domain), rebuild it, and `
            + `try again. Nothing was ${action}.`,
        details: { marker: markers[0]!.marker, markers },
    };
}
