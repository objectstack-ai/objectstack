/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 * The long-text field tabs of the synthesized record page (objectstack#40473).
 *
 * Each field of the object whose type is long content (`markdown`,
 * `richtext`, `html`: `RECORD_PAGE_LONG_TEXT_FIELD_TYPES` in
 * `@objectstack/spec/data`; `textarea` is not one) is drawn in a tab of its
 * own, labelled with the field's label, and not among the overview's fields,
 * even where a field group names it (the group keeps its other fields):
 *
 *  - the tab's `value` is `field:FIELD`, the same word an object's
 *    `relatedLists` entry places it by (`recordPageFieldTabEntry`), so the
 *    tab's address and its entry never disagree;
 *  - unlisted, the tabs lead the tab row in field-definition order, ahead of
 *    the object's field tabs, related lists and built-in tabs, so leaving
 *    them out of `relatedLists` never hides one; listed, a tab sits at its
 *    entry's position ({@link longTextTabRank}), which is how design mode
 *    moves it;
 *  - the tab's body is one `record:details` node with one untitled
 *    one-column section naming the field: spec-legal, so a Studio seed of the
 *    synthesized page parses, and drawn as the tab's own face by the record
 *    page (`LongTextFieldTabFace`).
 *
 * A page an author composed is drawn as written: these tabs are only ever
 * added by the synthesizer.
 */

import {
  isRecordPageLongTextFieldType,
  recordPageFieldTabEntry,
  recordPageFieldTabEntryField,
} from '@objectstack/spec/data';
import type { ObjectDefLike } from './buildDefaultPageSchema';

/**
 * The rank an unlisted long-text tab takes among the tabs after the overview:
 * before the object's field tabs (rank -1) and every tab an entry places.
 */
const UNLISTED_LONG_TEXT_TAB_RANK = -2;

/**
 * The object's long-text fields the record page draws as tabs, in
 * field-definition order: every field whose type is `markdown`, `richtext`
 * or `html` and that is not `hidden`.
 */
export function longTextTabFields(def: ObjectDefLike | undefined): string[] {
  const fields = def?.fields;
  if (!fields || typeof fields !== 'object') return [];
  const out: string[] = [];
  for (const [name, field] of Object.entries(fields)) {
    if (!field || typeof field !== 'object' || field.hidden === true) continue;
    if (isRecordPageLongTextFieldType(field.type)) out.push(name);
  }
  return out;
}

/** The field a long-text tab's `value` names (`field:body` → `body`), or `undefined` for any other tab. */
export function longTextTabFieldOf(value: unknown): string | undefined {
  return recordPageFieldTabEntryField(value);
}

/**
 * The synthesized page's tab items for the object's long-text fields, in
 * field-definition order: each `{ label, value: 'field:FIELD', children }`,
 * its label the field's own (untranslated; the tab row translates it), its
 * body a `record:details` node drawing that field alone.
 */
export function buildLongTextTabItems(def: ObjectDefLike | undefined): any[] {
  return longTextTabFields(def).map((name) => {
    const label = def?.fields?.[name]?.label;
    return {
      label: typeof label === 'string' && label ? label : name,
      value: recordPageFieldTabEntry(name),
      children: [{ type: 'record:details', properties: { sections: [{ columns: 1, fields: [name] }] } }],
    };
  });
}

/**
 * Where a long-text tab sits among the tabs an object's declared
 * `relatedLists` arranges: the index of the entry naming it (`field:FIELD`),
 * else ahead of every placed tab. `undefined` for a tab that is not a
 * long-text tab, which the caller ranks by its own rules.
 */
export function longTextTabRank(value: unknown, names: ReadonlyArray<string | undefined>): number | undefined {
  if (longTextTabFieldOf(value) === undefined) return undefined;
  const at = names.indexOf(value as string);
  return at === -1 ? UNLISTED_LONG_TEXT_TAB_RANK : at;
}
