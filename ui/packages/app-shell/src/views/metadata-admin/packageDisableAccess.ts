// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the Disable package confirmation states goes with the package
 * (objectstack#40301): the positions and permission sets it holds, and how
 * many people lose the access they grant.
 *
 * Read from doors that already exist, as the Delete dialog's list is
 * (`packageRemovalContents.ts`), never a route of its own:
 *  - `GET /api/v1/packages/:id/export` — the package's items, one collection
 *    per metadata type (`positions`, `permissions`).
 *  - the data list of `sys_user_position` and `sys_user_permission_set`, and
 *    the served `position` and `permission` registries — who holds them.
 *
 * The count follows the single-item deactivation confirm's rules
 * (`catalog-holders.ts`), over every item at once so a person is counted once:
 *  - a position of the package is held through its assignment rows;
 *  - a permission set of the package is held through its direct grants that
 *    the resolver reads as this package's set (`storedGrantHolders`), and
 *    through every position, of any package, whose definition lists it and
 *    reaches this package's set (`positionsDistributing`), and through every
 *    position the organization adjusted to add it (`positionsAddingSet`,
 *    objectstack#44017: the served `_adjustment.addedSets`, which the
 *    position's own definition does not list);
 *  - a set the `everyone` anchor lists is held by every signed-in member: that
 *    is said, not counted;
 *  - a read longer than one page is said as a lower bound.
 * The confirm never says fewer people than lose the access.
 * ⛔ A refused read rejects: the caller says the count could not be read,
 * never `0`.
 */

import { canonicalMetaUrlType } from '@objectstack/spec/browser-safe';
import { positionsDistributing } from './AssignedUsersSection.js';
import { holderPackageOf, holdersOfName, storedGrantHolders, type PermissionSetHolding } from './permission-set-holder.js';
import { isGrantActive } from '../managedEnvironmentUsers.js';
import { adjustmentOf } from '../setup/positions/positionsModel.js';

export interface PackageAccessContents {
  positions: Array<{ name: string; label: string }>;
  permissionSets: Array<{ name: string; label: string }>;
}

/** Reads the export door's answer into the positions and permission sets it holds. */
export function readPackageAccessContents(manifest: unknown): PackageAccessContents {
  const out: PackageAccessContents = { positions: [], permissionSets: [] };
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return out;
  for (const [key, value] of Object.entries(manifest as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const type = canonicalMetaUrlType(key);
    const into = type === 'position' ? out.positions : type === 'permission' ? out.permissionSets : null;
    if (!into) continue;
    for (const item of value) {
      const name = typeof item?.name === 'string' ? item.name : '';
      if (!name || into.some((e) => e.name === name)) continue;
      into.push({ name, label: typeof item.label === 'string' && item.label.trim() ? item.label : name });
    }
  }
  return out;
}

export function holdsAccess(contents: PackageAccessContents): boolean {
  return contents.positions.length > 0 || contents.permissionSets.length > 0;
}

export interface PackageHolderCount {
  /** Distinct people who hold the package's access, as far as the reads reached. */
  count: number;
  /** The server holds more rows than one read returned: `count` is a lower bound. */
  truncated: boolean;
  /** A set of the package is listed by the `everyone` anchor: every signed-in member holds it. */
  everyone: boolean;
}

/** The slice of a `DataSource` this module reads. */
export interface HolderReadSource {
  find(resource: string, params?: Record<string, unknown>): Promise<unknown>;
}

/** The slice of the metadata store this module reads. */
export interface HolderMetadataSource {
  ensureType(type: string): Promise<unknown[]>;
}

/** How many rows one read asks for; a longer answer is said as a lower bound. */
const HOLDER_PAGE_SIZE = 1000;

/** The audience anchors: implicit memberships, never enumerated. */
const ANCHOR_POSITIONS = new Set(['everyone', 'guest']);

function rowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const data = (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

function truncatedAnswer(res: unknown, rows: readonly unknown[]): boolean {
  if (Array.isArray(res)) return rows.length >= HOLDER_PAGE_SIZE;
  const r = res as { hasMore?: unknown; total?: unknown } | null;
  if (r?.hasMore === true) return true;
  if (typeof r?.total === 'number' && r.total > rows.length) return true;
  return rows.length >= HOLDER_PAGE_SIZE;
}

async function readUserIds(
  source: HolderReadSource,
  object: string,
  filter: Record<string, unknown>,
  into: Set<string>,
  keep: (row: Record<string, unknown>) => boolean,
): Promise<boolean> {
  const res = await source.find(object, { $filter: filter, $top: HOLDER_PAGE_SIZE });
  const rows = rowsOf(res);
  for (const row of rows) {
    const uid = row?.user_id;
    if (uid !== undefined && uid !== null && uid !== '' && keep(row)) into.add(String(uid));
  }
  return truncatedAnswer(res, rows);
}

/**
 * objectstack#44017 — the positions the organization adjusted to add
 * `setName` (the served `_adjustment.addedSets`, ADR-0168 D3.2), read as this
 * package's set: the added entry names this package, or names none (the
 * environment's reference) while this package holds the name. Such a position
 * hands the set to its holders although its own definition does not list it.
 */
export function positionsAddingSet(positions: readonly unknown[], setName: string, holding: PermissionSetHolding): string[] {
  const out: string[] = [];
  for (const raw of positions) {
    const p = raw as { name?: unknown } | null;
    if (typeof p?.name !== 'string' || !p.name) continue;
    const adjustment = adjustmentOf(raw as Parameters<typeof adjustmentOf>[0]);
    const added = adjustment?.addedSets.find((a) => a.name === setName);
    if (!added) continue;
    if (added.package ? added.package !== holding.packageId : !holding.holders.includes(holding.packageId)) continue;
    out.push(p.name);
  }
  return out;
}

/**
 * How many people lose the access `packageId` grants when it is disabled
 * (module doc). Rejects when there is no data source or any read is refused.
 */
export async function readPackageAccessHolderCount(
  source: HolderReadSource | null | undefined,
  metadata: HolderMetadataSource,
  packageId: string,
  contents: PackageAccessContents,
  now: number = Date.now(),
): Promise<PackageHolderCount> {
  if (!holdsAccess(contents)) return { count: 0, truncated: false, everyone: false };
  if (!source) throw new Error('No data source to read the holders from.');
  const users = new Set<string>();
  const active = (row: Record<string, unknown>) => isGrantActive(row, now);
  const positions = new Set(contents.positions.map((p) => p.name).filter((n) => !ANCHOR_POSITIONS.has(n)));
  let everyone = false;
  let truncated = false;

  const setNames = contents.permissionSets.map((s) => s.name);
  if (setNames.length > 0) {
    const [served, definitions] = await Promise.all([metadata.ensureType('permission'), metadata.ensureType('position')]);
    const holdingOf = new Map<string, PermissionSetHolding>();
    for (const name of setNames) {
      const holders = holdersOfName(served, name);
      const holding: PermissionSetHolding = { packageId, holders: holders.length > 0 ? holders : [packageId] };
      holdingOf.set(name, holding);
      for (const position of [...positionsDistributing(definitions, name, holding), ...positionsAddingSet(definitions, name, holding)]) {
        if (position === 'everyone') everyone = true;
        if (!ANCHOR_POSITIONS.has(position)) positions.add(position);
      }
    }
    truncated = await readUserIds(
      source,
      'sys_user_permission_set',
      { permission_set: { $in: setNames } },
      users,
      (grant) => {
        const holding = typeof grant.permission_set === 'string' ? holdingOf.get(grant.permission_set) : undefined;
        if (!holding || !active(grant)) return false;
        return storedGrantHolders(holderPackageOf(grant.permission_set_package), holding.holders).includes(packageId);
      },
    );
  }
  if (positions.size > 0) {
    const names = [...positions];
    truncated =
      (await readUserIds(source, 'sys_user_position', { position: { $in: names } }, users, (row) =>
        typeof row.position === 'string' && positions.has(row.position) && active(row),
      )) || truncated;
  }
  return { count: users.size, truncated, everyone };
}
