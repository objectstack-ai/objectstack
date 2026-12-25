// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44901 — the link a list draws under its disabled Export entry:
 * Setup's permission sets, where the export right is given. Which set to
 * change is the administrator's choice (a caller may hold several, and an app
 * may ship its own), so it opens their list.
 *
 * Handed out only to a caller for whom the link works to the end: one who may
 * edit permission sets, asked as the editor asks it (`useCanAuthorMetadata`, and
 * `useWalledCatalogReadOnly` where only the platform operator may write them),
 * and whom Setup and its access pages let in, asked as those pages ask it.
 * Everyone else gets `undefined`, and their lists draw no entry.
 */

import * as React from 'react';
import { useHref, useNavigate } from 'react-router-dom';
import { usePermissions } from '@object-ui/permissions';
import type { ExportGrantLink } from '@object-ui/plugin-list';
import { useCanAuthorMetadata } from '../../hooks/useCanAuthorMetadata.js';
import { openInPlaceClick } from '../../hooks/newPackageDialogContext.js';
import { useWalledCatalogReadOnly } from '../metadata-admin/catalog-scope.js';
import {
  SETUP_PERMISSION_SETS_TYPE,
  accessDirectoryPath,
  holdsAccessDirectoryCapability,
  holdsSetupAccess,
} from './accessDirectory.js';

const PERMISSION_SETS_PATH = accessDirectoryPath(SETUP_PERMISSION_SETS_TYPE);

export function useExportGrantLink(): ExportGrantLink | undefined {
  const canAuthor = useCanAuthorMetadata();
  const walled = useWalledCatalogReadOnly('permission');
  const { systemPermissions } = usePermissions();
  const href = useHref(PERMISSION_SETS_PATH);
  const navigate = useNavigate();
  const offered = canAuthor
    && !walled
    && holdsSetupAccess(systemPermissions)
    && holdsAccessDirectoryCapability(systemPermissions);
  // Memoised so an unchanged link does not rebuild the object list's renderer.
  return React.useMemo(
    () => (offered ? { href, onClick: openInPlaceClick(() => navigate(PERMISSION_SETS_PATH)) } : undefined),
    [offered, href, navigate],
  );
}
