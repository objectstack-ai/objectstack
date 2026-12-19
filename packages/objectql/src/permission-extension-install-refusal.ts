// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3, D3.3] The install's refusal of a `permissionExtensions`
 * collection — the registration door's half of the build's pair gate
 * (`applyPermissionExtensionPairGate`, `@objectstack/spec`), asked by
 * `packageBodyCollectionRefusal` over a package body before it registers
 * anything:
 *
 *  - only an app's paired `.custom` package carries one;
 *  - each entry's `package` is the pair's base (the app that ships the set);
 *  - the body is not stamped for another package — the pair is read off the
 *    registered item's `_packageId`, so a body stamped for another package
 *    would speak for that package.
 *
 * Whether the base ships the set, and whether the set is a platform set, is
 * the item doors' judge (`@objectstack/metadata-protocol`
 * `permissionExtensionItemRefusal`) and, for a code pair, the catalog's read:
 * a row aimed at a set no difference may target is skipped and named, and
 * closes nothing (`@objectstack/core` `permission-set-adjustment.ts`).
 */

import { customizationBasePackageId, isCustomizationPackage } from '@objectstack/spec/kernel';

type Refusal = Error & { code: string; status: number; httpStatus: number };

function refusal(message: string): Refusal {
  const err = new Error(message) as Refusal;
  err.code = 'VALIDATION_ERROR';
  err.status = 400;
  err.httpStatus = 400;
  return err;
}

/**
 * The refusal for `items` — a package body's `permissionExtensions` — carried
 * by `ownerId`, or `undefined` when the pair may register them.
 * `ownerStampRefusal` is the registration door's own stamp judge
 * (`collectionItemOwnerStampRefusal`), handed in to keep its words.
 */
export function permissionExtensionsInstallRefusal(
  items: readonly unknown[],
  ownerId: string,
  sourceLabel: string,
  ownerStampRefusal: (item: unknown, name: string) => Error | undefined,
): Error | undefined {
  if (!isCustomizationPackage(ownerId)) {
    return refusal(
      `${sourceLabel} '${ownerId}': \`permissionExtensions\` are written only by an app's paired \`.custom\` package `
      + `(ADR-0168 D3), and '${ownerId}' is not one. Move these entries into the pair of the app that ships each `
      + 'permission set (`<app id>.custom`), or delete them.',
    );
  }
  const base = customizationBasePackageId(ownerId) as string;
  for (const item of items) {
    const body = typeof item === 'object' && item !== null ? (item as { extend?: unknown; package?: unknown }) : {};
    const name = typeof body.extend === 'string' && body.extend !== '' ? body.extend : '(unnamed)';
    if (typeof body.package === 'string' && body.package !== base) {
      return refusal(
        `${sourceLabel} '${ownerId}': the permission extension of '${name}' names package '${body.package}', but `
        + `'${ownerId}' adjusts only the sets of its app '${base}' (ADR-0168 D3). Set \`package\` to '${base}'.`,
      );
    }
    const stamped = ownerStampRefusal(item, name);
    if (stamped) return stamped;
  }
  return undefined;
}
