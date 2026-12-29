// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { platformReservedMarkerRefusal } from '@objectstack/metadata-core';

/**
 * [#46717] Whether `packageId` names one of the platform's own packages, by the
 * markers no door admits on an author's package (`platformReservedMarkerRefusal`).
 * The namespace alone does not say it: a platform service may declare none. A
 * package without a record is judged by its id; no package id is the
 * environment's own action, or one whose package nothing states: `false`.
 */
export function isPlatformPackage(engine: any, packageId: string | undefined): boolean {
    if (!packageId) return false;
    const installed = (id: string): any => {
        try {
            return engine?.registry?.getPackage?.(id);
        } catch {
            return undefined;
        }
    };
    const manifest = { ...installed(packageId)?.manifest, id: packageId };
    return platformReservedMarkerRefusal(manifest, { installed, admitOrganizationCustomization: true }) !== undefined;
}
