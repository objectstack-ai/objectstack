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
 * could not tell a rich-content side from text.
 *
 * Where that line does not name the record, the record's title
 * (`ActivityItem.recordTitle`) stands before it, cut to a glance so the change
 * stays in view (objectstack#44765). The result is text: nothing
 * stored is ever rendered as markup by a surface that draws it.
 *
 * @module
 */

import { resolveNameField } from '@object-ui/core';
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

/** What stands between the record's title and what happened to it. */
export const RECORD_TITLE_SEPARATOR = ' · ';

/**
 * How much of the record's title a row of two lines or more shows, in Latin
 * letter widths (a CJK character is two), so a long title cannot push the
 * change out of it.
 */
export const GLANCE_TITLE_WIDTH = 28;

/** The same for a row of ONE line: on a phone the actor, this much title and a short change fit. */
export const ONE_LINE_TITLE_WIDTH = 16;

/** `title` cut to `width` Latin letter widths, `…` where more follows. */
export function glanceTitle(title: string, width: number): string {
  let used = 0;
  let fits = '';
  for (const char of title) {
    used += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u.test(char) ? 2 : 1;
    if (used <= width - 1) fits += char;
    if (used > width) return `${fits.trimEnd()}…`;
  }
  return title;
}

/** One activity row's words: the record's whole title where the line has to name it, and what happened to it. */
export interface ActivityLineParts {
  title?: string;
  what: string;
}

/**
 * The words of what `item` says happened (the part after the actor): its field
 * changes worded as the record page words them, each side cut to a glance and
 * the changes joined by the pack's `layout.activityFeed.changeJoiner` (`；` in
 * Chinese, `; ` in English: list punctuation is the locale's, never a code
 * constant), or the server's sentence when the row carries no change code or
 * its object's fields are not known yet. A row that changed the record's own
 * title names it in the change, so it carries no `title` of its own.
 */
export function useActivityLineParts(item: ActivityItem): ActivityLineParts {
  const metadata = useMetadata();
  const def = item.fieldChanges ? findByName(readObjectsByName(metadata, [item.objectName]), item.objectName) : undefined;
  const fields = (def as { fields?: unknown } | undefined)?.fields;
  const { changeLineText } = useFieldChangeWording(item.objectName, def);
  const { t } = useObjectTranslation();
  if (item.detailsWithheld) return { what: t('common.detailsNotShown', { defaultValue: 'Details not shown for now' }) };
  const { fieldChanges, recordTitle } = item;
  const composed = fieldChanges && fields && typeof fields === 'object';
  const what = composed
    ? fieldChanges.map((change) => changeLineText(change, glanceSide)).join(t('layout.activityFeed.changeJoiner'))
    : item.description;
  if (!recordTitle) return { what };
  const nameField = composed ? resolveNameField(def) : undefined;
  const renamed = composed ? fieldChanges.some((change) => change.field === nameField) : what.includes(recordTitle);
  return renamed ? { what } : { title: recordTitle, what };
}

/** {@link useActivityLineParts} as one text, the title cut to `titleWidth`: a one-line row's unless the caller has more room. */
export function useActivityLineText(item: ActivityItem, titleWidth: number = ONE_LINE_TITLE_WIDTH): string {
  const { title, what } = useActivityLineParts(item);
  return title ? `${glanceTitle(title, titleWidth)}${RECORD_TITLE_SEPARATOR}${what}` : what;
}

/**
 * {@link useActivityLineText} as an element, for a surface that draws rows in a
 * loop (the full-page inbox's list and its detail header): the text alone, so
 * the caller keeps its own markup, clamp and truncation.
 */
export function ActivityLineText({ item }: { item: ActivityItem }) {
  return <>{useActivityLineText(item, GLANCE_TITLE_WIDTH)}</>;
}
