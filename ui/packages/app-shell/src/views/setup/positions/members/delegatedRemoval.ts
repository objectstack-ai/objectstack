/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * delegatedRemoval — which assignments a delegated administrator is offered
 * Remove on (ADR-0090 D12). Shared by the position page's Members tab and by
 * `PositionHoldersSection`.
 *
 * What a delegate may give and what they may take away differ: the server's
 * gate admits a removal in every recorded business unit of the scope, a
 * switched-off one included, and the report's `assignablePositions` and
 * `placeableBusinessUnitIds` name only where they may give. The report says
 * the other half in `removableAssignments`, and this reads it as it stands: no
 * client copy of the server's rule.
 */

import type { DelegableScope } from '@object-ui/auth';

/** An assignment row, as far as a removal is judged on it. */
export interface RemovableRow {
  position: string;
  /** The business unit the row names, or `null` for a row that names none. */
  businessUnitId: string | null;
}

/**
 * The report's entries, or `null` where it has no answer. An answer of another
 * shape is none: the list is what a server sent, and an entry that names no
 * list of positions, or no list of units, admits nothing.
 */
function entriesOf(report: DelegableScope | null | undefined): NonNullable<DelegableScope['removableAssignments']> | null {
  if (!report || report.isTenantAdmin || report.scopes.length === 0) return null;
  if (!Array.isArray(report.removableAssignments)) return null;
  return report.removableAssignments.filter(
    (entry) => Array.isArray(entry?.positions) && (entry.businessUnitIds === null || Array.isArray(entry.businessUnitIds)),
  );
}

/**
 * May the caller be offered Remove on `row`, by the report? `null` where the
 * report has no answer, so the caller of this function keeps the rule it had:
 * no report (in flight, not served, or failed), a tenant-level administrator,
 * a caller holding no delegated scope, and a server that does not serve
 * `removableAssignments`. An absent list is not an empty one.
 */
export function reportedRemoval(report: DelegableScope | null | undefined, row: RemovableRow): boolean | null {
  const entries = entriesOf(report);
  if (!entries) return null;
  // One entry has to name both: a unit of one scope and a position of another is no one's to remove.
  return entries.some(
    (entry) =>
      entry.positions.includes(row.position) &&
      (entry.businessUnitIds === null ||
        (row.businessUnitId !== null && entry.businessUnitIds.includes(row.businessUnitId))),
  );
}

/** Does the report name any assignment of `position` the caller may remove? `null` as for {@link reportedRemoval}. */
export function reportedRemovalOf(report: DelegableScope | null | undefined, position: string): boolean | null {
  return entriesOf(report)?.some((entry) => entry.positions.includes(position)) ?? null;
}
