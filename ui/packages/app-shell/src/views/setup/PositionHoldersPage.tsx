// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Position Members, retired into the position page
 * (objectstack#41278, epic objectstack#41276 phase 1): who holds a position is
 * that position's Members tab now. Its Setup entry is gone, and the page sends
 * every caller there (objectstack#41584, ruled: for everyone). The ref stays
 * registered so every saved link still opens:
 *
 *  - `?position=NAME` lands on NAME's Members tab;
 *  - no position lands on the positions list, where this page's picker was.
 *
 * The redirect replaces the history entry, so Back does not bounce through it.
 * Whether the caller may open the tab is the access directory's question
 * (`ACCESS_DIRECTORY_CAPABILITY`); a caller without it reads the directory's
 * "not allowed" notice there, as it does on every other page below it.
 */

import { Navigate, useLocation } from 'react-router-dom';
import { positionMembersAddress } from './positions/members/membersAddress.js';
import { POSITION_PARAM } from './peopleAssignments.js';

export function PositionHoldersPage() {
  const { search } = useLocation();
  const position = new URLSearchParams(search).get(POSITION_PARAM);
  return <Navigate to={positionMembersAddress(position)} replace />;
}
