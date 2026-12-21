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
