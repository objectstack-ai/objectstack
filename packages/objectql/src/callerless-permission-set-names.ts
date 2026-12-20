// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] A permission set every member
 * receives by default has one holder.
 *
 * ADR-0150 D9 lets two packages of two non-shareable namespaces each hold a
 * permission set of one name (`permissionSetHoldersMeet`, `@objectstack/core`).
 * But some readers resolve a set's name with NO caller (ADR-0150 D3, the
 * caller-less step): the `everyone` / `guest` audience anchors and the sets
 * suggested for them (`isDefault`), and the stored grants that carry no
 * package column. The ruling keeps D9 for every other set and extends D3's exception
 * (`PLATFORM_REQUESTED_BARE_NAMES_BY_TYPE`, `guest_portal`): a name resolved
 * with no caller keeps ONE holder.
 *
 * This module is the registry's ONE reading of those uses
 * ({@link callerlessPermissionSetUsesOf}); every door asks it through
 * `SchemaRegistry#callerlessPermissionSetUses`:
 *
 *  - the package door and the item seam (`registry-namespaces-and-claims.ts`,
 *    `securityCatalogHoldersOtherThan`), which install-local reaches through
 *    `registerApp`;
 *  - the metadata save door (`@objectstack/metadata-protocol`,
 *    `permissionSetNameCollisionRefusal`), which reads the member by name;
 *  - the security plugin's boot report (`catalog-reference-report.ts`), which
 *    names every name two packages already hold where one is due
 *    (`findCallerlessPermissionSetDoubleHolders`, `@objectstack/core`).
 *
 * ## What it reads
 *
 *  - **`default-set`** — every holder's declaration of the name marked
 *    `isDefault: true`: an item in a package's composite slot, a package's
 *    overlay slot (a stored set bound to the package) or a stamped bare slot,
 *    and the declaration in an install claimant's manifest (a claim registers
 *    no item).
 *  - **`anchor`** — the `everyone` and `guest` definitions in the registry
 *    whose `permissionSets` name it (no difference adjusts an anchor).
 *  - **`added-set`** — every other position whose difference
 *    (`position_extension`, ADR-0168 D3.2) adds the name with no package: the
 *    set is read as the environment's reference, with no caller. The
 *    difference is read through `readPositionAdjustment` (`@objectstack/core`),
 *    the reading `positionGrantedSets` composes, and an entry counts as that
 *    function counts it: the first entry of the name decides, and a name the
 *    app declares stays the app's.
 *  - **`packageless-grants`** — the grant rows the security plugin bound to
 *    this registry (`packagelessGrantRowCount`, `packagelessGrantRowsNaming`,
 *    `@objectstack/core`): a count, and the ids of a handful of them.
 *
 * ## When the doors ask it
 *
 * Once the cold boot has sealed the holders (`bareNameHoldersAreSealed`). At
 * the cold boot every package of the boot registers before anything is judged,
 * and the grant rows are bound only at `kernel:bootstrapped`, so a deployment
 * that already holds two such holders boots and is told so by the boot report,
 * naming the name and the holders, never by a refused boot.
 */

import { AUDIENCE_ANCHOR_POSITIONS } from '@objectstack/spec/identity';
import { declaredPositionSetNames, packagelessGrantRowCount, packagelessGrantRowsNaming, readPositionAdjustment } from '@objectstack/core';
import type { CallerlessPermissionSetUse, SecurityCatalogEntry, SecurityCatalogRegistry, SecurityCatalogType } from '@objectstack/core';
import { parseOverlaySlotKey } from './registry-top-level.js';

/** What the reading needs of a registry — `SchemaRegistry` satisfies it through its own members. */
export interface CallerlessUseSource {
  /** The registry's item store: type → key → item. */
  readonly metadata: ReadonlyMap<string, ReadonlyMap<string, unknown>>;
  /** The install claims: type → name → claimant package ids. */
  readonly securityCatalogClaims: ReadonlyMap<SecurityCatalogType, ReadonlyMap<string, ReadonlySet<string>>>;
  /** An installed package's manifest. */
  getPackage(id: string): { manifest?: unknown } | undefined;
}

/** Does a permission-set body declare itself `isDefault: true`? */
export function declaresDefaultPermissionSet(item: unknown): boolean {
  return !!item && typeof item === 'object' && (item as { isDefault?: unknown }).isDefault === true;
}

/**
 * Does `manifest` declare the permission set `name` with `isDefault: true` —
 * in its `permissions`, or a nested plugin's, the places
 * `declaredSecurityCatalogNames` reads a declared name from?
 */
export function manifestDeclaresDefaultPermissionSet(manifest: unknown, name: string): boolean {
  const declares = (source: unknown): boolean => {
    const sets = (source as { permissions?: unknown } | null | undefined)?.permissions;
    return Array.isArray(sets) && sets.some((set) => (set as { name?: unknown } | null)?.name === name && declaresDefaultPermissionSet(set));
  };
  if (declares(manifest)) return true;
  const plugins = (manifest as { plugins?: unknown } | null | undefined)?.plugins;
  return Array.isArray(plugins) && plugins.some(declares);
}

/** The package an item slot of `name` belongs to, or `undefined` for a slot of another name or the environment's. */
function slotPackageOf(key: string, item: unknown, name: string): string | undefined {
  const stamped = (item as { _packageId?: unknown } | null | undefined)?._packageId;
  const stamp = typeof stamped === 'string' && stamped !== '' ? stamped : undefined;
  if (key === name) return stamp;
  const slot = parseOverlaySlotKey(key);
  if (slot !== undefined) return slot.bareKey === name ? slot.packageId : undefined;
  if (key.endsWith(`:${name}`)) return stamp ?? key.slice(0, -(name.length + 1));
  return undefined;
}

/**
 * Does the difference on the non-anchor `position` add `name` with no package?
 * `bound` is the registry the differences are listed from; one with no
 * `listItems` has no differences to read, as a catalog with no
 * `positionAdjustment` has none in `positionGrantedSets`.
 */
function differenceAddsWithNoPackage(bound: object, position: SecurityCatalogEntry, name: string): boolean {
  if (typeof (bound as Partial<SecurityCatalogRegistry>).listItems !== 'function') return false;
  const adjustment = readPositionAdjustment(bound as SecurityCatalogRegistry, position);
  if (adjustment.status !== 'adjusted') return false;
  if (declaredPositionSetNames(position.definition).includes(name)) return false;
  const entry = adjustment.addSets.find((added) => added.name === name);
  return entry !== undefined && entry.package === undefined;
}

/**
 * Every use that resolves the permission-set `name` with no caller, read off
 * `source` (and the grant rows bound to `bound`, the registry itself) — `[]`
 * when the name may have a holder per namespace. Holders in sorted order, so a
 * refusal reads the same on every boot.
 */
export function callerlessPermissionSetUsesOf(source: CallerlessUseSource, bound: object, name: string): CallerlessPermissionSetUse[] {
  const uses: CallerlessPermissionSetUse[] = [];
  const declarers = new Set<string>();
  for (const [key, item] of source.metadata.get('permission') ?? []) {
    const packageId = slotPackageOf(key, item, name);
    if (packageId !== undefined && declaresDefaultPermissionSet(item)) declarers.add(packageId);
  }
  for (const claimant of source.securityCatalogClaims.get('permission')?.get(name) ?? []) {
    if (manifestDeclaresDefaultPermissionSet(source.getPackage(claimant)?.manifest, name)) declarers.add(claimant);
  }
  for (const packageId of [...declarers].sort()) uses.push({ kind: 'default-set', packageId });
  const anchors = new Set<string>();
  const adjusted = new Set<string>();
  for (const item of source.metadata.get('position')?.values() ?? []) {
    if (!item || typeof item !== 'object') continue;
    const definition = item as Readonly<Record<string, unknown>>;
    if (typeof definition.name !== 'string') continue;
    if ((AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(definition.name)) {
      if (declaredPositionSetNames(definition).includes(name)) anchors.add(definition.name);
      continue;
    }
    const owner = definition._packageId;
    const position: SecurityCatalogEntry = {
      type: 'position',
      name: definition.name,
      definition,
      source: 'registry',
      ...(typeof owner === 'string' && owner !== '' ? { packageId: owner } : {}),
    };
    if (differenceAddsWithNoPackage(bound, position, name)) adjusted.add(definition.name);
  }
  for (const anchor of [...anchors].sort()) uses.push({ kind: 'anchor', anchor });
  for (const position of [...adjusted].sort()) uses.push({ kind: 'added-set', position });
  const count = packagelessGrantRowCount(bound, name);
  if (count > 0) {
    const rows = packagelessGrantRowsNaming(bound, name);
    uses.push({ kind: 'packageless-grants', rows, ...(count > rows.length ? { more: count - rows.length } : {}) });
  }
  return uses;
}
