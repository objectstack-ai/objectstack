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
 * `richtext`, `html`; `textarea` is not one) is drawn in a tab of its own,
 * labelled with the field's label, and not among the overview's fields,
 * even where a field group names it (the group keeps its other fields):
 *
 *  - the tabs are fixed at the front, as the object's field tabs are
 *    (ruling 7535965032, 「像 fieldTabs 那样固定在前面就够了」): right after
 *    the overview, in field-definition order, ahead of the field tabs, the
 *    related lists and the built-in tabs. A declared `relatedLists` neither
 *    places nor hides them, and no entry names one;
 *  - the tab's `value` is `field:FIELD`, the page's own address for it (as a
 *    field tab's is `fields:KEY`), never an authorable word;
 *  - the tab's body is one `record:details` node with one untitled
 *    one-column section naming the field: spec-legal, so a Studio seed of the
 *    synthesized page parses, and drawn as the tab's own face by the record
 *    page (`LongTextFieldTabFace`).
 *
 * A page an author composed is drawn as written: these tabs are only ever
 * added by the synthesizer.
 */

import type { ObjectDefLike } from './buildDefaultPageSchema';

/** The field types the record page draws as a tab of their own. */
const LONG_TEXT_TAB_FIELD_TYPES: ReadonlySet<string> = new Set(['markdown', 'richtext', 'html']);

/** The `value` prefix of a long-text field's tab (`field:body`). */
export const RECORD_PAGE_LONG_TEXT_TAB_PREFIX = 'field:';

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
    if (typeof field.type === 'string' && LONG_TEXT_TAB_FIELD_TYPES.has(field.type)) out.push(name);
  }
  return out;
}

/** The field a long-text tab's `value` names (`field:body` → `body`), or `undefined` for any other tab. */
export function longTextTabFieldOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith(RECORD_PAGE_LONG_TEXT_TAB_PREFIX)) return undefined;
  const field = value.slice(RECORD_PAGE_LONG_TEXT_TAB_PREFIX.length);
  return field ? field : undefined;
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
      value: `${RECORD_PAGE_LONG_TEXT_TAB_PREFIX}${name}`,
      children: [{ type: 'record:details', properties: { sections: [{ columns: 1, fields: [name] }] } }],
    };
  });
}
