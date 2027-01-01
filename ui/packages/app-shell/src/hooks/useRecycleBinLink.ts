// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The way from a business app to the recycle bin (objectstack#47369).
 *
 * The bin's page is a Setup page, and it lists only the objects whose bin the
 * caller manages. So an address is answered only to someone who can use the
 * page: a holder of Setup's entry capability (`holdsSetupAccess`) who manages
 * the object's bin (`managesRecycleBin`, the spec's fold over the effective
 * map). Anyone else gets `undefined`, and the surface offers no button: a
 * member who may only undo their own deletes has the toast's Undo and no page.
 *
 * @module
 */

import { useCallback } from 'react';
import { useHref, useNavigate } from 'react-router-dom';
import { useObjectTranslation } from '@object-ui/i18n';
import { usePermissions } from '@object-ui/permissions';
import { confirmLeaveOverDialog } from '../chrome/unsavedEdits.js';
import { holdsSetupAccess } from '../views/setup/accessDirectoryRef.js';
import { managesRecycleBin, recycleBinPagePath } from '../views/setup/recycleBin.js';

/** What the answer reads off `usePermissions()`. */
export interface RecycleBinLinkPerms {
  effectiveObjects?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  systemPermissions?: readonly string[];
}

/** The address of `objectName`'s recycle bin, or `undefined` for a caller it is no use to. */
export function recycleBinLinkOf(perms: RecycleBinLinkPerms, objectName: string | undefined): string | undefined {
  if (!objectName || !holdsSetupAccess(perms.systemPermissions)) return undefined;
  return managesRecycleBin(perms.effectiveObjects, objectName) ? recycleBinPagePath(objectName) : undefined;
}

/** What {@link recycleBinOfApp} answers: the bin's address, and the object it opens on, if on one. */
export interface AppRecycleBin {
  path: string;
  objectName?: string;
}

/**
 * The recycle bin as the ⌘K palette offers it inside an app: on `current`, the
 * object of the page on screen, or else on every object, for a caller who
 * manages the bin of one of `objectNames`. `undefined` for anyone else.
 */
export function recycleBinOfApp(
  perms: RecycleBinLinkPerms,
  current: string | undefined,
  objectNames: readonly string[],
): AppRecycleBin | undefined {
  const path = recycleBinLinkOf(perms, current);
  if (path) return { path, objectName: current };
  return objectNames.some((name) => recycleBinLinkOf(perms, name)) ? { path: recycleBinPagePath() } : undefined;
}

/**
 * Opens `objectName`'s recycle bin, or `undefined` for a caller it is no use
 * to. A toast outlives the page that raised it, so by the time it is pressed
 * the page on screen may hold unsaved edits, on itself or in a form dialog that
 * the toast is drawn above: it asks first.
 */
export function useRecycleBinLink(objectName: string | undefined): (() => void) | undefined {
  const navigate = useNavigate();
  const { t } = useObjectTranslation();
  const path = recycleBinLinkOf(usePermissions(), objectName);
  const href = useHref(path ?? '');
  const open = useCallback(() => {
    if (path) confirmLeaveOverDialog(() => navigate(path), t('form.unsavedChanges'), href);
  }, [navigate, path, href, t]);
  return path ? open : undefined;
}
