// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0048 N.3, ADR-0150 D2/D4] Which package-held names one stored
 * environment security-catalog row is held against: the per-row judgment of
 * the cold boot's catalog check (`environmentHeldSecurityCatalogConflicts`,
 * `registry-namespaces-and-claims.ts`), ONE predicate that check and
 * `os migrate security-catalog-overlays` both ask.
 *
 * The cold boot meets each package-held name with what `sys_metadata`
 * hydration put in the registry: the bare slot (a package-unbound row) and
 * the package overlay slots (a row bound to a package). The offline step boots
 * with hydration off and meets the same package-held reading
 * (`findPackageHeldSecurityCatalogNames`) with the stored rows read directly,
 * so it asks this module per row, never a second reading of its own: a
 * permission set of a package whose namespace does not meet the declarer's
 * ({@link storedSecurityCatalogRowHeldAgainst}) is that package's own set and
 * holds nothing against the declarer, so the step neither lists nor deletes
 * it.
 */

import { permissionSetHoldersMeet } from '@objectstack/core';
import type { SecurityCatalogType } from '@objectstack/core';
import { installedManifestsOf, isPairOf } from '@objectstack/metadata-core';
import type { SchemaRegistry } from './registry.js';

/** One stored row as the cold boot meets it: its slot's package (`null`, the bare slot) and the stamp its item wears. */
export interface StoredSecurityCatalogSlot {
  /** The row's `package_id`; `null` for a row bound to no package (the bare slot). */
  readonly packageId: string | null;
  /** The `_packageId` the registered item wears; for a bound row, the package whose envelope hydration grafted. */
  readonly stamped?: unknown;
}

/**
 * Is the stored row in `slot` held against `declarer`, a package holding
 * `(catalogType, name)` — so that the cold boot refuses it?
 *
 * - the bare slot is the environment's, whatever `_packageId` it wears: held
 *   against every holder;
 * - a bound row is held against the declarer when it is the declarer's own
 *   slot, when its item is served as the declarer's, for a type of one holder
 *   per name (a position, a capability), or, for a permission set, when the
 *   row's package meets the declarer under the one predicate
 *   (`permissionSetHoldersMeet`). A slot of a package of another namespace is
 *   that package's own set and holds nothing against it.
 *
 * `namespaceOf` is the registry's holder namespace reading
 * (`bareNameHolderNamespace`).
 */
export function storedSecurityCatalogRowHeldAgainst(
  catalogType: SecurityCatalogType,
  name: string,
  declarer: string,
  slot: StoredSecurityCatalogSlot,
  namespaceOf: (packageId: string) => string | undefined,
): boolean {
  if (slot.packageId === null) return true;
  return slot.packageId === declarer
    || slot.stamped === declarer
    || catalogType !== 'permission'
    || permissionSetHoldersMeet(namespaceOf(declarer), namespaceOf(slot.packageId), name);
}

/**
 * The packages among `heldBy` (a `findPackageHeldSecurityCatalogNames` entry's
 * holders) that the stored row `row` is held against — the conflicts the cold
 * boot refuses that row with, read off `registry` without hydrating it. Empty:
 * the cold boot does not refuse the row.
 *
 * The stamp a bound row's item would wear is the one hydration grafts on a
 * stored permission set (`ownPermissionEnvelope`, metadata-protocol): its own
 * package's, or, for a row of a customization pair (ADR-0146) of a declarer
 * that ships an item of the name, the declarer's. Any other type, and an
 * unbound row, are judged without it. One corner, by reading (#42026
 * contract review N4): the pair's row is judged by its base in either
 * registration order, while hydration grafts the base's envelope only where
 * the base answers the name first; where two namespaces' packages ship it and
 * the base registered second, the boot does not refuse that row, and this
 * still answers it held.
 *
 * Read-only: it records nothing.
 */
export function findStoredSecurityCatalogRowHolders(
  registry: SchemaRegistry,
  row: { readonly catalogType: SecurityCatalogType; readonly name: string; readonly packageId: string | null },
  heldBy: readonly string[],
): string[] {
  const namespaceOf = (packageId: string) => registry['bareNameHolderNamespace'](packageId);
  const bound = row.packageId;
  const ships = (declarer: string) => registry['metadata'].get(row.catalogType)?.has(`${declarer}:${row.name}`) === true;
  const installed = bound === null ? undefined : installedManifestsOf(registry as never);
  return heldBy.filter((declarer) => storedSecurityCatalogRowHeldAgainst(row.catalogType, row.name, declarer, {
    packageId: bound,
    stamped: bound !== null && row.catalogType === 'permission' && ships(declarer) && isPairOf(bound, declarer, installed!)
      ? declarer
      : bound,
  }, namespaceOf));
}
