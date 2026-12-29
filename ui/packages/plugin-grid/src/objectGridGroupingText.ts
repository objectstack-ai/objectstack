/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { GroupingLevelText } from '@object-ui/core';

// The resolver lives in core, shared with the kanban's swimlanes and the
// gallery's sections; the grid's modules read it through this one.
export { groupingLevelLabel, groupingLevelEmptyLabel, groupingLevelOf, type GroupingLevelText } from '@object-ui/core';

/**
 * The levels the server groups by, each with its authored `label` and
 * `nullLabel` put back. The server levels are rebuilt from the keys the
 * header query compiles from (field, order, collapsed, orderBy), so they carry
 * no presentation text; this reads it off the authored level of the same
 * field. Keeping the text out of the query's own key means an edited heading
 * re-asks the server nothing.
 */
export function withGroupingLevelText<L extends { field: string }>(
  levels: readonly L[],
  text: ReadonlyMap<string, GroupingLevelText>,
): Array<L & GroupingLevelText> {
  return levels.map((level) => {
    const own = text.get(level.field);
    if (!own) return level;
    return {
      ...level,
      ...(own.label !== undefined ? { label: own.label } : {}),
      ...(own.nullLabel !== undefined ? { nullLabel: own.nullLabel } : {}),
    };
  });
}
