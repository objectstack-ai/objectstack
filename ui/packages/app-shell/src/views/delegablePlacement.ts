/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { DelegableScope } from '@object-ui/auth';

/**
 * [framework ADR-0105 D8] Whether an issuer may place an invitee at all: they
 * hold at least one business unit to place into. A unit alone is a placement
 * (the invitee joins it), so an issuer with no position to assign may still
 * name one; each surface then offers the unit without the positions. One
 * reading for both invite surfaces — the Members page dialog
 * (`InviteMemberDialog`) and Setup's Invite User param dialog
 * (`actionParamPlacement.ts`) — so the two cannot disagree on when the
 * placement inputs are offered.
 *
 * `null` (no delegated-administration runtime, a failed read, or a read still
 * in flight) is "cannot place": the inputs stay hidden rather than offering a
 * form the server would refuse. The server re-checks every placement regardless.
 */
export function canPlaceFrom(scope: DelegableScope | null | undefined): scope is DelegableScope {
  return (
    !!scope &&
    Array.isArray(scope.placeableBusinessUnitIds) &&
    scope.placeableBusinessUnitIds.length > 0
  );
}

/** The positions an issuer may assign; none when the report carries no list. */
export function assignablePositionsOf(scope: DelegableScope): readonly string[] {
  return Array.isArray(scope.assignablePositions) ? scope.assignablePositions : [];
}
