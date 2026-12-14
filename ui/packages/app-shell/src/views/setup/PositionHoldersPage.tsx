// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → People & organization → Position Members, retired into the position
 * page (objectstack#41278, epic objectstack#41276 phase 1): who holds a
 * position is that position's Members tab now. The ref, its Setup navigation
 * entry and every saved link stay, and land on the tab: `?position=NAME` opens
 * NAME's Members tab, and no position opens the positions list, where the old
 * page's picker was. The redirect replaces the history entry, so Back does
 * not bounce through it.
 */

import { Navigate, useLocation } from 'react-router-dom';
import { positionMembersAddress } from './positions/members/membersAddress.js';
import { POSITION_PARAM } from './peopleAssignments.js';

export function PositionHoldersPage() {
  const { search } = useLocation();
  const position = new URLSearchParams(search).get(POSITION_PARAM);
  return <Navigate to={positionMembersAddress(position)} replace />;
}
