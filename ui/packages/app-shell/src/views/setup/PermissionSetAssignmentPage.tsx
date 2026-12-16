// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Permission Set Grants, retired into the permission set's page
 * (objectstack#41584, epic objectstack#41276 phase 1): who carries a set is
 * that set's Usage tab now — its positions, and its personal exceptions, where
 * a grant asks for an expiry and a reason. This page granted a set with
 * neither, so it no longer renders a grant control for anyone; its Setup entry
 * is gone (ruled: for every caller). The ref stays registered so every saved
 * link still opens:
 *
 *  - `?set=NAME` lands on NAME's Usage tab, and `?package=PKG` (the holder,
 *    where more than one package holds the name, objectstack#32537) rides
 *    along;
 *  - no set lands on the permission-set list, where this page's picker was.
 *
 * The redirect replaces the history entry, so Back does not bounce through it.
 * Whether the caller may open the tab is the access directory's question
 * (`ACCESS_DIRECTORY_CAPABILITY`); a caller without it reads the directory's
 * "not allowed" notice there.
 */

import { Navigate, useLocation } from 'react-router-dom';
import { PERMISSION_SET_PACKAGE_PARAM, PERMISSION_SET_PARAM, permissionSetUsageAddress } from './peopleAssignments.js';

export function PermissionSetAssignmentPage() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  return (
    <Navigate
      to={permissionSetUsageAddress(params.get(PERMISSION_SET_PARAM), params.get(PERMISSION_SET_PACKAGE_PARAM))}
      replace
    />
  );
}
