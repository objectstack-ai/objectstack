// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37401 — the `developer:packages` route element: an address of
 * the Packages page's retired development face redirects, in one hop, to the
 * page that replaced it (`retiredPackagesFace.ts` holds the table); every
 * other address draws the page, which is Setup → Packages.
 *
 * Whether the principal holds the Setup → Packages pair is the session's own
 * capability answer (`usePermissions().hasCapabilities`), read the way the
 * console's new-package doors read it (`useNewPackageDoorPath`): it fails open
 * on an unreported set, and the server still refuses Setup to a non-holder.
 */

import * as React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { usePermissions } from '@object-ui/permissions';
import { SETUP_PACKAGES_CAPABILITIES } from '../studio-design/studioEntryPermissions.js';
import { PackagesPage } from './PackagesPage.js';
import { retiredPackagesFaceTarget } from './retiredPackagesFace.js';

export function PackagesRoute(): React.ReactElement {
  const { search, state } = useLocation();
  const { hasCapabilities } = usePermissions();
  const target = retiredPackagesFaceTarget(search, hasCapabilities([...SETUP_PACKAGES_CAPABILITIES]));
  if (target !== null) return <Navigate to={target} state={state} replace />;
  return <PackagesPage />;
}
