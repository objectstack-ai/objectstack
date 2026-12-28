// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Which record a row of a related list leads to: `recordLink`.
 *
 * [#46178] Without it a row leads to its own record. A line of a document is often only
 * the way to that document (a purchase order's bill lines, where the reader
 * wants the bill), so a list may name one LOOKUP of its child instead, and the
 * row leads to the record that lookup holds.
 *
 * ONE shape on every surface that declares a related list: an object's
 * `relatedLists` entry, an object extension's list placement, the paired
 * `.custom` package's arrangement entry, and the `record:related_list` page
 * block. The target object is not written here: the lookup declares it.
 *
 * Whether `recordId` is a field of the child, and a lookup that holds one
 * record, is judged where the child's fields are known: `@objectstack/lint`
 * `validate-related-list-refs` (`related-list-column-unknown`) and, for a page
 * block, `validate-page-field-bindings` (`page-field-unknown`), which the CLI
 * and the runtime metadata write door run.
 */

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';
import { strictObject } from '../shared/strict-object';

/** The record a related list's row leads to, in place of its own: the one a lookup of the row holds. */
export const RelatedListRecordLinkSchema = lazySchema(() => strictObject({
  surface: "this related list's `recordLink`",
  history:
    'An unknown key here would be dropped silently, and the row would lead to a record the author did not mean.',
  aliases: { field: 'recordId', lookup: 'recordId', id: 'recordId' },
  guidance: {
    object:
      "`object` is not written on a related list's `recordLink`: the lookup `recordId` names already declares the " +
      "object it points at. Write only the lookup, e.g. recordLink: { recordId: 'purchase_bill' }.",
  },
}, {
  recordId: z.string().regex(/^[a-z_][a-z0-9_]*$/, {
    message:
      "`recordLink.recordId` is the name of one lookup field of the list's own child object (e.g. 'purchase_bill'), " +
      'never a dotted path or a template: the row leads to the record that field holds.',
  }).describe(
    'A lookup field of the child object (lookup, master_detail, user or tree, holding one record), whose record the row leads to. The field declares the target object.',
  ),
}));
/** A related list's `recordLink`, as an author writes it. */
export type RelatedListRecordLink = z.input<typeof RelatedListRecordLinkSchema>;

/** The one sentence every surface describes `recordLink` with. */
export const RELATED_LIST_RECORD_LINK_DESCRIPTION =
  'The record a row leads to, when it is not the row\'s own: `{ recordId: \'<lookup field of the child>\' }`. The first column, a press on the row and the whole card on a phone then open the record that lookup holds, and the phone card is titled by that record\'s name. The row menu\'s Open, Edit and Delete stay the row\'s own. A row whose lookup is empty, or holds a record the reader may not open, leads to itself. Absent: every row leads to its own record. A `recordId` that is no field of the child, is not a reference, or holds several records is refused where the child is known.';
