// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38174, ADR-0070 D1, ADR-0084 amendment 2026-11-26-org, ruling 7184753035]
 * The kernel refuses a package-less CREATE.
 *
 * ADR-0070 D1: "A runtime **create** … MUST resolve to a **writable**
 * `package_id`. The kernel write path is the enforcement point of last
 * resort." Until this card the save path judged only a NAMED package (D1's
 * read-only-base check in `saveMetaItemUnaudited`), and a save naming none
 * stored a new loose row. Studio now asks for a package before a create
 * (#38149) and loose rows have a move door (#38150); this is the backstop that
 * stops new loose items from every other door: `/meta` publish and draft,
 * `os meta register`, the automation definition doors, the MCP and AI doors.
 *
 * ## What is a create
 *
 * Asked after the save has resolved its address, so it judges the row the
 * save would write:
 *
 *  - the save still names no package (`packageId` empty after the package-less
 *    address, the row-held base and the one-enabled-holder rules have run:
 *    a save those rules bind to a package is a save INTO that package);
 *  - its intent is `runtime-only` (an `override-artifact` write customizes an
 *    item a package ships: W3, the kernel-item overlay, is judged by
 *    `packagelessOverlayWriteRefusal` and is not a create);
 *  - no package-less row of it is stored, active or draft (saving a loose row
 *    that already exists, in place, stays open: the ruling's sibling clause);
 *  - no package holds the ITEM: no active row of the name is bound to a
 *    package (a package-less save of an item a package holds customizes that
 *    holder, ADR-0150 D4, and keeps its answer). An `action` is keyed
 *    `(package, objectName, name)` (ADR-0150 D4, ruling 6902014292): when
 *    every holder binds the name to an object other than the one the body
 *    binds ({@link actionHeldOnlyOnOtherObjects}), no package holds this item,
 *    so the save would write the environment's own new item, and the holders
 *    on other objects do not make it a customization;
 *  - in DRAFT mode only, no draft row of it is bound to a package: the draft
 *    address binds a draft-mode save into that package (#23657), or refuses
 *    it 409 when two hold one. A publish-mode save is not bound by a draft
 *    (the publish-mode address reads active rows only), so a package's draft
 *    does not keep a publish-mode save of a new name from being a create.
 *
 * ## The named exemptions, and no other
 *
 *  - W4, the ruled external-datasource import: `writeFace: 'external-import'`,
 *    which only the datasource service states and no wire body reaches;
 *  - W12, binding-preserving migrations: `source` set (`migrate-stored`, the
 *    stored flow-credential move), server-stated, never on the wire;
 *  - W3, the kernel-item overlay: intent `override-artifact`, above.
 *
 * W5 (ruling 7380917604, A), the organization-ownership ceremony's
 * conversions of rows stored before the upgrade: `packagelessCreateProvenance:
 * 'organization-ownership-ceremony'`, server-stated, read here and nowhere
 * else (`source` stays unset, so every other gate still judges the save).
 *
 * W13, platform registration (`MetadataManager.register(…, { origin:
 * 'platform' })`), writes the metadata service's own store and never reaches
 * this path. `package-duplicate` always names its target, so it never arrives
 * here package-less; it has no skip of its own, and one that did arrive
 * package-less would be refused like any other create. Ruling 7184753035 answered Q-a A and Q-b C: no type and
 * no case adds an exemption, and there is no flag or environment switch.
 *
 * Tests that need a loose row insert it directly through the engine with the
 * system context (the fixture, not a fifth exemption).
 */

import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, isOrganizationCustomizationNamedFirst } from '@objectstack/spec/kernel';
import { organizationCustomizationTypeRefusal } from './protocol-organization-customization-package.js';
import type { ProtocolHost } from './protocol-host.js';
import { actionHeldOnlyOnOtherObjects } from './sys-metadata-repository.js';

/** How many writable packages the refusal names before it counts the rest. */
export const PACKAGELESS_CREATE_NAMED_PACKAGES_CAP = 5;

/** The save request fields this judgment reads. */
export interface PackagelessCreateRequest {
    readonly type: string;
    readonly name: string;
    readonly packageId?: string | null;
    readonly source?: unknown;
    readonly writeFace?: string;
    readonly packagelessCreateProvenance?: 'organization-ownership-ceremony';
    /** The body, read for an `action`'s object (ADR-0150 D4's key). */
    readonly item?: unknown;
}

/**
 * The refusal a package-less create answers, or `undefined` when the save is
 * not one (see the module docblock). Reads the stored rows of the name, so it
 * is asked once, after the address is resolved and before anything is written.
 */
export async function packagelessCreateRefusal(
    host: Pick<ProtocolHost, 'engine' | 'isWritablePackage' | 'packagelessAddress' | 'readItemActiveRows'>,
    request: PackagelessCreateRequest,
    singularType: string,
    member: string | undefined,
    intent: 'override-artifact' | 'runtime-only',
    mode: 'publish' | 'draft',
): Promise<Error | undefined> {
    if (intent !== 'runtime-only') return undefined;
    if (request.packageId != null && request.packageId !== '') return undefined;
    if (request.source !== undefined) return undefined;
    if (request.writeFace === 'external-import') return undefined;
    if (request.packagelessCreateProvenance === 'organization-ownership-ceremony') return undefined;

    const active = await host.packagelessAddress(singularType, request.name, member, 'active');
    const drafts = await host.packagelessAddress(singularType, request.name, member, 'draft');
    // A loose row of the name, active or draft, is saved in place.
    if (active.unbound || drafts.unbound) return undefined;
    // [ADR-0150 D4, ruling 6902014292] An action every holder binds to
    // another object: no package holds THIS item, so neither the holders'
    // active rows nor their drafts make the save a customization.
    if (singularType === 'action' && active.candidates.length > 0
        && actionHeldOnlyOnOtherObjects(singularType, request.item, await host.readItemActiveRows(singularType, request.name))) {
        return packagelessCreateError(singularType, request.name, writablePackageIds(host, singularType, request.name));
    }
    // A holder's active row: the save customizes that holder (ADR-0150 D4).
    if (active.candidates.length > 0) return undefined;
    // A package's draft binds a DRAFT-mode save into that package (#23657),
    // or refuses it 409 when two hold one. A publish-mode save is not bound
    // by a draft, so it stays a create.
    if (mode === 'draft' && drafts.candidates.length > 0) return undefined;

    return packagelessCreateError(singularType, request.name, writablePackageIds(host, singularType, request.name));
}

/**
 * The writable packages a refused create may name: every enabled package the
 * registry holds that is a writable base (ADR-0070 D2) and takes the item's
 * type — [#40333, ADR-0146 D3 merge question 18] the organization
 * customization package only for a type it takes — sorted, with that package
 * first for a position or a permission set, so the refusal names it first, and
 * in its ordinary place for a view (merge question 25). `undefined` when the registry cannot list them.
 */
function writablePackageIds(host: Pick<ProtocolHost, 'engine' | 'isWritablePackage'>, type: string, name: string): string[] | undefined {
    const registry = (host.engine as { registry?: { getAllPackages?: () => unknown } } | undefined)?.registry;
    if (typeof registry?.getAllPackages !== 'function') return undefined;
    let listed: unknown;
    try {
        listed = registry.getAllPackages();
    } catch {
        return undefined;
    }
    if (!Array.isArray(listed)) return undefined;
    const ids = new Set<string>();
    for (const entry of listed as Array<{ manifest?: { id?: unknown }; enabled?: unknown } | undefined>) {
        const id = entry?.manifest?.id;
        if (typeof id !== 'string' || id === '') continue;
        if (entry?.enabled === false) continue;
        if (!host.isWritablePackage(id)) continue;
        if (organizationCustomizationTypeRefusal(host.engine, { type, name, packageId: id }) !== null) continue;
        ids.add(id);
    }
    const sorted = [...ids].sort();
    return isOrganizationCustomizationNamedFirst(type) ? organizationCustomizationFirst(sorted) : sorted;
}

/** The listed ids with the organization customization package moved to the front, the rest in their order. */
function organizationCustomizationFirst(ids: readonly string[]): string[] {
    if (!ids.includes(ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)) return [...ids];
    return [ORGANIZATION_CUSTOMIZATION_PACKAGE_ID, ...ids.filter((id) => id !== ORGANIZATION_CUSTOMIZATION_PACKAGE_ID)];
}

/**
 * `422 WRITABLE_PACKAGE_REQUIRED` (ADR-0070 D1's code): the item is new and no
 * package was named. Names the writable packages, capped, as the MCP draft
 * door's `packageRequiredMessage` does.
 */
export function packagelessCreateError(type: string, name: string, writable: readonly string[] | undefined): Error {
    const head = `Cannot create ${type}/${name} with no package: a new item is saved into a writable package `
        + `(ADR-0070). Name one (on the REST door add ?package=PKG, in the CLI --package PKG, in Studio choose a package). `
        + `Nothing was saved.`;
    let tail: string;
    if (writable === undefined) tail = ' The packages could not be listed on this request; list them with GET /api/v1/packages.';
    else if (writable.length === 0) tail = ' No package in this environment is writable: create one first.';
    else {
        const named = writable.slice(0, PACKAGELESS_CREATE_NAMED_PACKAGES_CAP).join(', ');
        const more = writable.length - PACKAGELESS_CREATE_NAMED_PACKAGES_CAP;
        tail = ` Writable packages here: ${named}${more > 0 ? `, and ${more} more` : ''}.`;
    }
    const err = new Error(head + tail) as Error & {
        code: string; status: number; docs: string; writablePackages?: readonly string[];
    };
    err.code = 'WRITABLE_PACKAGE_REQUIRED';
    err.status = 422;
    err.docs = 'docs/adr/0070-package-first-authoring.md';
    if (writable !== undefined) err.writablePackages = writable;
    return err;
}
