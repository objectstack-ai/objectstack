/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * What one activity row says happened, as every shell activity surface draws it
 * (objectstack#40112, objectstack#40137): Home's activity card, the bell's
 * Activity tab (the phone sheet and the desktop full-page inbox's list and
 * detail) and the `ActivityFeed` panel.
 *
 * A row that carries a field-change code (`ActivityItem.fieldChanges`) reads as
 * the record page's 动态 tab reads the same change: each change through
 * plugin-detail's `useFieldChangeWording`, the one wording these surfaces share,
 * so an empty side is the pack's word for empty (never the audit writer's empty
 * marker `∅`) and a `markdown` / `html` / `richtext` side is plain text with its
 * line breaks kept (never its tags or markdown syntax), cut to a glance
 * ({@link glanceSide}). The words come from the row object's definition, read
 * as `ActivityObjectLabel` reads it; until that definition holds the object's
 * fields, and for every other row, the line is the server's sentence as served.
 * That holds also for an object whose definition never arrives: the change code
 * names neither the field's label nor its type, so a line composed without the
 * definition would trade the sentence's label for the machine name and still
 * could not tell a rich-content side from text. The result is text: nothing
 * stored is ever rendered as markup by a surface that draws it.
 *
 * @module
 */

import { useFieldChangeWording } from '@object-ui/plugin-detail/core';
import { useObjectTranslation } from '@object-ui/i18n';
import { useMetadata } from '../providers/MetadataProvider.js';
import { readObjectsByName } from '../hooks/useObjectPresence.js';
import { findByName } from '../hooks/useNavTargetLabel.js';
import type { ActivityItem } from './activityItemType.js';

/** How much of one side of a change a feed row shows: its first lines, then a cut mark. */
export const GLANCE_SIDE_LINES = 2;
export const GLANCE_SIDE_CHARS = 120;

/**
 * One side of a change as a feed row shows it: its line breaks kept, at most
 * its first {@link GLANCE_SIDE_LINES} lines and {@link GLANCE_SIDE_CHARS}
 * characters, `…` where more follows, so a long old side cannot push the new
 * side out of the row. The record page's 动态 tab draws the side whole.
 */
export function glanceSide(text: string): string {
  const lines = text.split('\n');
  let shown = lines.slice(0, GLANCE_SIDE_LINES).join('\n');
  let cut = lines.length > GLANCE_SIDE_LINES;
  if (shown.length > GLANCE_SIDE_CHARS) {
    shown = shown.slice(0, GLANCE_SIDE_CHARS - 1).trimEnd();
    cut = true;
  }
  return cut && !shown.endsWith('…') ? `${shown}…` : shown;
}

/**
 * The text of what `item` says happened (the part after the actor): its field
 * changes worded as the record page words them, each side cut to a glance and
 * the changes joined by the pack's `layout.activityFeed.changeJoiner` (`；` in
 * Chinese, `; ` in English: list punctuation is the locale's, never a code
 * constant), or the server's sentence when the row carries no change code or
 * its object's fields are not known yet.
 */
export function useActivityLineText(item: ActivityItem): string {
  const metadata = useMetadata();
  const def = item.fieldChanges ? findByName(readObjectsByName(metadata, [item.objectName]), item.objectName) : undefined;
  const fields = (def as { fields?: unknown } | undefined)?.fields;
  const { changeLineText } = useFieldChangeWording(item.objectName, def);
  const { t } = useObjectTranslation();
  if (item.detailsWithheld) return t('common.detailsNotShown', { defaultValue: 'Details not shown for now' });
  return item.fieldChanges && fields && typeof fields === 'object'
    ? item.fieldChanges.map((change) => changeLineText(change, glanceSide)).join(t('layout.activityFeed.changeJoiner'))
    : item.description;
}

/**
 * {@link useActivityLineText} as an element, for a surface that draws rows in a
 * loop (the full-page inbox's list and its detail header): the text alone, so
 * the caller keeps its own markup, clamp and truncation.
 */
export function ActivityLineText({ item }: { item: ActivityItem }) {
  return <>{useActivityLineText(item)}</>;
}
