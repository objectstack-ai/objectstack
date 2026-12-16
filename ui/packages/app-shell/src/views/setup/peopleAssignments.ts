// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → the two former assignment pages (ADR-0146 D7) and where their
 * addresses land now (objectstack#41584, epic objectstack#41276 phase 1).
 *
 * Who holds a position is that position's Members tab, and who carries a
 * permission set is the set's Usage tab, where a personal grant asks for an
 * expiry and a reason. Both pages sit below Setup's access directory. The two
 * refs left Setup's navigation for every caller; they stay registered, so a
 * stored link (`…?position=NAME`, `…?set=NAME&package=PKG`) still opens and is
 * sent on to the tab, its selection carried.
 */

import { componentRefToUrlSegments } from '../../services/componentRegistry.js';
import { ENVIRONMENT_SCOPE_QUERY } from '../metadata-admin/catalog-scope.js';
import { ACCESS_DIRECTORY_PATH } from './accessDirectoryRef.js';
import {
  holderKey,
  holdingOf,
  holdingPackage,
  type PermissionSetHolder,
  type PermissionSetHolding,
} from '../metadata-admin/permission-set-holder.js';

/** The component ref of the former Position Members page; it redirects to the Members tab. */
export const POSITION_HOLDERS_REF = 'security:position-holders';

/** The component ref of the former Permission Set Grants page; it redirects to the Usage tab. */
export const PERMISSION_SET_ASSIGNMENT_REF = 'security:permission-set-assignment';

/**
 * The page-scoped query parameter that names the picked item. Addressable
 * state (AGENTS.md #8): a shared or refreshed link opens the same item.
 */
export const POSITION_PARAM = 'position';
export const PERMISSION_SET_PARAM = 'set';
/**
 * objectstack#32537 — the package of the picked permission set, where more
 * than one package holds its name (ADR-0150 D4); absent otherwise.
 */
export const PERMISSION_SET_PACKAGE_PARAM = 'package';

/** Where a page opens inside the Setup app, optionally on one item. */
function pagePath(ref: string, param: string, name?: string): string {
  const base = `/apps/setup/component/${componentRefToUrlSegments(ref).join('/')}`;
  return name ? `${base}?${param}=${encodeURIComponent(name)}` : base;
}

export function positionHoldersPagePath(position?: string): string {
  return pagePath(POSITION_HOLDERS_REF, POSITION_PARAM, position);
}

/**
 * The Permission Set Grants page, optionally opened on one set. objectstack#32537 —
 * `packageId` names the holder where more than one package holds the set's
 * name (`holdingPackage`); absent, the link is by the name, as before.
 */
export function permissionSetAssignmentPagePath(set?: string, packageId?: string): string {
  const path = pagePath(PERMISSION_SET_ASSIGNMENT_REF, PERMISSION_SET_PARAM, set);
  return set && packageId ? `${path}&${PERMISSION_SET_PACKAGE_PARAM}=${encodeURIComponent(packageId)}` : path;
}

/** The access directory's type segment Setup's permission-set pages are served at. */
const PERMISSION_SETS_SEGMENT = 'permission';

/** A permission set's Usage tab segment: its positions and its personal exceptions. */
export const USAGE_TAB_SEGMENT = 'usage';

/**
 * objectstack#41584 — where a permission set's people are: the set's Usage tab
 * below Setup's access directory (`…/permission/NAME/usage`), the set's
 * package carried as `?package=` where more than one package holds the name
 * (objectstack#32537); with no set named, the permission-set list, in the
 * environment scope its address asks for.
 */
export function permissionSetUsageAddress(set?: string | null, packageId?: string | null): string {
  const list = `${ACCESS_DIRECTORY_PATH}/${PERMISSION_SETS_SEGMENT}`;
  const name = typeof set === 'string' ? set.trim() : '';
  if (!name) return `${list}?${ENVIRONMENT_SCOPE_QUERY}`;
  const path = `${list}/${encodeURIComponent(name)}/${USAGE_TAB_SEGMENT}`;
  const pkg = typeof packageId === 'string' ? packageId.trim() : '';
  return pkg ? `${path}?${PERMISSION_SET_PACKAGE_PARAM}=${encodeURIComponent(pkg)}` : path;
}

/** One pickable catalog item: its machine name and what the list shows. */
export interface CatalogEntry {
  name: string;
  /** The served label, or the name when the item has none. */
  label: string;
  description: string;
  /**
   * objectstack#32537 — which holder of the name this entry is, where more than
   * one package holds it (`catalogEntries` with `byHolder`); absent for a name
   * with one holder, which is addressed by the name alone.
   */
  holding?: PermissionSetHolding;
}

/** Environment first, then packages by id: a stable order among one name's holders. */
function holderOrder(a: PermissionSetHolder, b: PermissionSetHolder): number {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return a.localeCompare(b);
}

/**
 * The pickable items of a registry list (`/meta/<type>`), by label then name.
 * An item without a string name cannot be addressed, so it is left out.
 *
 * `byHolder` (permission sets, objectstack#32537): a name more than one
 * package holds is one entry per holder, each carrying its holding; a name
 * with one holder is one entry, as before.
 */
export function catalogEntries(items: readonly unknown[], options?: { byHolder?: boolean }): CatalogEntry[] {
  const out: CatalogEntry[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const it = raw as { name?: unknown; label?: unknown; description?: unknown } | null;
    if (typeof it?.name !== 'string' || !it.name) continue;
    const holding = options?.byHolder ? holdingOf(items, raw) : undefined;
    const key = holding ? `${it.name}@${holderKey(holding.packageId)}` : it.name;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = typeof it.label === 'string' && it.label.trim() ? it.label : it.name;
    const description = typeof it.description === 'string' ? it.description : '';
    out.push(holding ? { name: it.name, label, description, holding } : { name: it.name, label, description });
  }
  return out.sort(
    (a, b) =>
      a.label.localeCompare(b.label) ||
      a.name.localeCompare(b.name) ||
      holderOrder(a.holding?.packageId ?? null, b.holding?.packageId ?? null),
  );
}

/** The key a list draws an entry by: its name, and its holder where it carries one. */
export function catalogEntryKey(entry: CatalogEntry): string {
  return entry.holding ? `${entry.name}@${holderKey(entry.holding.packageId)}` : entry.name;
}

/**
 * Is `entry` the pick a page's link names — `name`, and `packageId` (the
 * link's package, or `null`) where the entry is one of several holders? The
 * environment's own set and a name's one holder are named by the name alone.
 */
export function entryAnswersPick(entry: CatalogEntry, name: string, packageId: string | null): boolean {
  if (entry.name !== name) return false;
  if (!entry.holding) return true;
  return (holdingPackage(entry.holding) ?? null) === (packageId || null);
}

/** The entries whose label or name contains `query`, ignoring case. */
export function filterCatalogEntries(entries: readonly CatalogEntry[], query: string): CatalogEntry[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [...entries];
  return entries.filter((e) => e.label.toLocaleLowerCase().includes(q) || e.name.toLocaleLowerCase().includes(q));
}
