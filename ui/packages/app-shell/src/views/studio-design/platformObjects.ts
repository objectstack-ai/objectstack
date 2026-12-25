// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44452 — the platform's objects an administrator adds fields to
 * (Users and Organizations, `EXTENSIBLE_IDENTITY_OBJECTS`), on the pages of the
 * organization customization package. That package owns no object: its object
 * list, its menu count and its palette hold these two, and each opens on the
 * object designer as an installed app's object does
 * (`platformObjectCustomization.ts`).
 */

import {
  EXTENSIBLE_IDENTITY_OBJECTS,
  isExtensibleIdentityObject,
  isOrganizationCustomizationPackage,
} from '@objectstack/spec/browser-safe';

/** Whether an item of `type` named `name`, owned elsewhere, is listed in and opened from `packageId`. */
export function isPlatformObjectOfPackage(packageId: string | null | undefined, type: string, name: unknown): boolean {
  return type === 'object' && isOrganizationCustomizationPackage(packageId) && isExtensibleIdentityObject(name);
}

/** How many items of `type` {@link isPlatformObjectOfPackage} lists in `packageId`. */
export function platformObjectCountOf(packageId: string | null | undefined, type: string): number {
  return type === 'object' && isOrganizationCustomizationPackage(packageId) ? EXTENSIBLE_IDENTITY_OBJECTS.length : 0;
}
