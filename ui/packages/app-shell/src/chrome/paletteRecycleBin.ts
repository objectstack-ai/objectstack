// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ⌘K palette's recycle-bin row (objectstack#47369): the recycle bin is a
 * Setup page, so an app's own navigation never lists it, and a member who
 * deleted a record in a business app found no way back from there.
 *
 * On a page of an object whose bin the member manages the row opens that
 * object's bin; elsewhere it opens the overview of every bin they manage. A
 * member who can open neither is offered no row (`useRecycleBinLink`).
 */

import { holdsSetupAccess } from '../views/setup/accessDirectoryRef.js';
import { managesRecycleBin, recycleBinPagePath } from '../views/setup/recycleBin.js';
import { recycleBinLinkOf, type RecycleBinLinkPerms } from '../hooks/useRecycleBinLink.js';
import { matchesPaletteQuery } from './paletteMatch.js';

/** The row's machine name, matched beside its label as every entry's is. */
export const PALETTE_RECYCLE_BIN_VALUE = 'recycle-bin';

export interface PaletteRecycleBinRow {
  /** Where the row opens. */
  path: string;
  /** The object whose bin it opens; absent for the overview. */
  objectName?: string;
}

/**
 * The recycle-bin row for a query, or `undefined`. Nothing typed offers none:
 * the idle palette stays as it is.
 *
 * @param label the row's text in the member's language
 * @param currentObjectName the object of the page behind the palette
 */
export function paletteRecycleBinRow(
  query: string,
  label: string,
  perms: RecycleBinLinkPerms,
  currentObjectName: string | undefined,
): PaletteRecycleBinRow | undefined {
  if (query.trim() === '' || !matchesPaletteQuery(query, [label, PALETTE_RECYCLE_BIN_VALUE])) return undefined;
  const path = recycleBinLinkOf(perms, currentObjectName);
  if (path) return { path, objectName: currentObjectName };
  const { effectiveObjects, systemPermissions } = perms;
  if (!holdsSetupAccess(systemPermissions)) return undefined;
  return Object.keys(effectiveObjects ?? {}).some((name) => managesRecycleBin(effectiveObjects, name))
    ? { path: recycleBinPagePath() }
    : undefined;
}
