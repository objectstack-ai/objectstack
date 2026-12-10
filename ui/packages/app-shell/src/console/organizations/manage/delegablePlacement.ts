/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { DelegableScope } from '@object-ui/auth';

/**
 * [framework ADR-0105 D8] Whether an issuer may place an invitee at all: they
 * hold at least one business unit to place into AND at least one position to
 * assign. One reading for both invite surfaces — the Members page dialog
 * (`InviteMemberDialog`) and Setup's Invite User param dialog
 * (`views/actionParamPlacement.ts`) — so the two cannot disagree on when the
 * placement inputs are offered.
 *
 * `null` (no delegated-administration runtime, a failed read, or a read still
 * in flight) is "cannot place": the inputs stay hidden rather than offering a
 * form the server would refuse. The server re-checks every pair regardless.
 */
export function canPlaceFrom(scope: DelegableScope | null | undefined): scope is DelegableScope {
  return (
    !!scope &&
    Array.isArray(scope.placeableBusinessUnitIds) &&
    scope.placeableBusinessUnitIds.length > 0 &&
    Array.isArray(scope.assignablePositions) &&
    scope.assignablePositions.length > 0
  );
}
