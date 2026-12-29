/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The presentation text of a grouping level: `label`, its own heading, and
 * `nullLabel`, the heading of its empty group (`GroupingFieldSchema`). One
 * resolver for every surface that draws `grouping`: the grid's group headers,
 * the kanban's swimlanes and the gallery's sections. Both keys are
 * presentation only: they never decide which rows a group holds, how many, or
 * where the group sits.
 */

import type { GroupingConfig } from '@object-ui/types';
import { resolveI18nLabel } from '@objectstack/spec/browser-safe';

/** One grouping level, as the spec's `GroupingConfig.fields[]` declares it. */
type GroupingLevel = NonNullable<GroupingConfig['fields']>[number];

/** A level's presentation text, the keys no query reads. */
export type GroupingLevelText = Pick<GroupingLevel, 'label' | 'nullLabel'>;

/**
 * A grouping level's own heading (`GroupingFieldSchema.label`), resolved in
 * the reader's language, or `undefined` when the level declares none — the
 * caller then draws what it draws without one. An inline locale map with no
 * usable entry resolves to nothing and falls through the same way.
 */
export function groupingLevelLabel(
  level: Pick<GroupingLevel, 'label'> | undefined,
  displayLocale: string,
): string | undefined {
  return resolveI18nLabel(level?.label, displayLocale) || undefined;
}

/**
 * The heading of a grouping level's empty group (`GroupingFieldSchema.nullLabel`),
 * resolved in the reader's language, else `fallback` — the surface's own word
 * for a group with no value.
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
 * depth. A surface may group by fewer levels than the view declares (the grid
 * drops a masked, draft-only, package-withheld or unreadable field; a kanban
 * draws one swimlane field), so the levels it draws need not sit at their
 * authored depths; a depth lookup would read a neighbour.
 */
export function groupingLevelOf<L extends { field: string }>(
  levels: readonly L[] | undefined,
  field: string,
): L | undefined {
  return levels?.find((level) => level?.field === field);
}
