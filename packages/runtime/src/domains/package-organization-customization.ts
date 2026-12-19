// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40333, ADR-0146 D3 as amended 2026-12-09] The organization customization
 * package at the `/api/v1/packages` HTTP doors: which row is it, the `409` each
 * lifecycle door answers for an act the package refuses, and the request-shape
 * refusal of its ensure door's body.
 *
 * The rule is `@objectstack/metadata-core`'s
 * (`isInstalledOrganizationCustomizationPackage`,
 * `organizationCustomizationRefusalMessage`) — "this package" is the id AND the
 * namespace `org_customization` — and the doors in `./packages.ts` ask it
 * through these helpers, so every door, and the row's served verdicts, read one
 * answer. ⛔ Never re-spell the id test at a door.
 */

import {
    isInstalledOrganizationCustomizationPackage,
    organizationCustomizationRefusalMessage,
    type OrganizationCustomizationRefusedAct,
} from '@objectstack/metadata-core';
import { ORGANIZATION_CUSTOMIZATION_PACKAGE_ID } from '@objectstack/spec/kernel';
import type { HttpDispatcherResult } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';

/** The literal segment of the ensure door: `POST /api/v1/packages/ensure-organization-customization`. */
export const ENSURE_ORGANIZATION_CUSTOMIZATION_SEGMENT = 'ensure-organization-customization';

/** The engine as far as these helpers read it. */
interface OrganizationCustomizationEngine {
    registry?: { getPackage?: (id: string) => unknown };
}

/**
 * Whether the engine's registry holds the organization customization package
 * under `id` (the id AND its namespace). A package under the id with another
 * namespace answers `false`: it keeps every act an author's package has.
 */
export function isOrganizationCustomizationPackageIn(engine: unknown, id: string | undefined): boolean {
    const registry = (engine as OrganizationCustomizationEngine | null | undefined)?.registry;
    const getPackage = registry?.getPackage;
    if (typeof getPackage !== 'function') return false;
    return isInstalledOrganizationCustomizationPackage(id, (packageId) => getPackage.call(registry, packageId));
}

/**
 * The `409 RESOURCE_CONFLICT` a lifecycle door answers for `act` on the
 * organization customization package, or `null` when `id` is not that package.
 * Asked before the door reads a body or writes anything.
 */
export function refuseOrganizationCustomizationAct(
    deps: DomainHandlerDeps,
    engine: unknown,
    id: string,
    act: OrganizationCustomizationRefusedAct,
): HttpDispatcherResult | null {
    if (!isOrganizationCustomizationPackageIn(engine, id)) return null;
    return organizationCustomizationActRefusal(deps, act);
}

/** The `409 RESOURCE_CONFLICT` answer for `act`, the package named in `details`. */
export function organizationCustomizationActRefusal(
    deps: DomainHandlerDeps,
    act: OrganizationCustomizationRefusedAct,
): HttpDispatcherResult {
    return {
        handled: true,
        response: deps.error(organizationCustomizationRefusalMessage(act), 409, {
            code: 'RESOURCE_CONFLICT',
            packageId: ORGANIZATION_CUSTOMIZATION_PACKAGE_ID,
        }),
    };
}

/**
 * The ensure door reads no body: the package's id, namespace and name are
 * the platform's. A body carrying anything is refused `400`, never ignored, so
 * a caller who meant to name a namespace learns that nothing was read.
 * `null` when the body is absent or an empty object.
 */
export function ensureOrganizationCustomizationBodyRefusal(
    deps: DomainHandlerDeps,
    body: unknown,
): HttpDispatcherResult | null {
    if (body === undefined || body === null) return null;
    if (typeof body === 'object' && !Array.isArray(body) && Object.keys(body).length === 0) return null;
    return {
        handled: true,
        response: deps.error(
            'The ensure-organization-customization door reads no body: the package\'s id, namespace and name are '
            + 'fixed by the platform (ADR-0146 D3). Send no body, or an empty object.',
            400,
        ),
    };
}
