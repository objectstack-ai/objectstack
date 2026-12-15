// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where a position's Members tab lives: below Setup's access directory, at the
 * `position` type's list address, the position, then the tab's segment
 * (`…/position/NAME/members`), so the tab is shareable and survives a reload
 * (ui/AGENTS.md #8). Pure addresses only, so the old Position holders page's
 * redirect is pinned without a render.
 */

import { ACCESS_DIRECTORY_PATH } from '../../accessDirectoryRef.js';

/** The directory type whose list and item pages are Setup's positions pages. */
const POSITIONS_SEGMENT = 'position';

/** The Members tab's address segment below a position. */
export const MEMBERS_TAB_SEGMENT = 'members';

/**
 * The Members tab of `position`, or the positions list when no position is
 * named (where the old page's position picker was).
 */
export function positionMembersAddress(position?: string | null): string {
  const list = `${ACCESS_DIRECTORY_PATH}/${POSITIONS_SEGMENT}`;
  const name = typeof position === 'string' ? position.trim() : '';
  return name ? `${list}/${encodeURIComponent(name)}/${MEMBERS_TAB_SEGMENT}` : list;
}
