/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

import type { GroupingConfig } from '@object-ui/types';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';

/** One grouping level, as the spec's `GroupingConfig.fields[]` declares it. */
type GroupingLevel = NonNullable<GroupingConfig['fields']>[number];

/**
 * A grouping level's own heading (`GroupingFieldSchema.label`), resolved in
 * the reader's language, or `undefined` when the level declares none — the
 * caller then shows the field's label, as it always did. An inline locale map
 * with no usable entry resolves to nothing and falls through the same way.
 */
export function groupingLevelLabel(
  level: Pick<GroupingLevel, 'label'> | undefined,
  displayLocale: string,
): string | undefined {
  return resolveI18nLabel(level?.label, displayLocale) || undefined;
}

/**
 * The heading of a grouping level's empty group (`GroupingFieldSchema.nullLabel`),
 * resolved in the reader's language, else `fallback` — the grid's own empty
 * word (`grid.empty`).
 */
export function groupingLevelEmptyLabel(
  level: Pick<GroupingLevel, 'nullLabel'> | undefined,
  displayLocale: string,
  fallback: string,
): string {
  return resolveI18nLabel(level?.nullLabel, displayLocale) || fallback;
}

/**
 * The authored grouping level that groups by `field`, found by NAME, never by
 * depth. The grid groups by fewer levels than the view declares when one is
 * dropped (a masked, draft-only, package-withheld or unreadable field), so the
 * levels it draws sit at lower depths than the authored ones; a depth lookup
 * would read the dropped level's neighbour and miss.
 */
export function groupingLevelOf<L extends { field: string }>(
  levels: readonly L[] | undefined,
  field: string,
): L | undefined {
  return levels?.find((level) => level.field === field);
}

/** A level's presentation text, the keys the group header query never reads. */
export type GroupingLevelText = Pick<GroupingLevel, 'label' | 'nullLabel'>;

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
