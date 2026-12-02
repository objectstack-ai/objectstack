// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection, mapViewPayloads } from '../../walk.js';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '../../../ui/assembled-views.zod.js';
import { type Dict, isDict, stripKeys } from '../shared.js';

/**
 * `subforms` leaves the form (protocol 19, #38140 — ADR-0049 enforce-or-remove,
 * maintainer ruling on the card: retire). The key declared inline master-detail
 * child tables on a form. Its readers were the console's record create and edit
 * surfaces, which copied it from the object's internal form view. At 19.0.0
 * those stopped loading a form view (#36425): they take a record's child tables
 * from the object alone, as its field groups place them
 * (`fieldGroups[].relatedList`, ADR-0035 as amended 2026-11-20). The page a
 * form opened by name or by a public link gets never read the key, and the
 * public submit route writes one record. So from 19.0.0 a stored `subforms`
 * saves, is served and draws no table.
 *
 * Authoring refuses the key by its `retiredKey()` tombstone (`ui/view.zod.ts`).
 * Deleting it changes nothing a reader sees on 19. What the delete cannot do is
 * place the table: whether the object's record forms should inline that child
 * is a decision about the object, written as a field group, and the D3 entry
 * says so. The React `ObjectForm` block keeps its own `subforms` prop
 * (`react-blocks.ts` overlay), which is JSX in a page's source and no stack
 * collection, and the `object-master-detail-form` page block keeps its
 * `details`: this entry never walks page components.
 *
 * **Reach: every FORM payload**, as `form-view-modal-size-removed`:
 * {@link mapViewPayloads} (`form`, `formViews.*`, a form view item's `config`,
 * a flattened form overlay) and the assembled-manifest `viewItems` channel
 * ({@link ASSEMBLED_VIEW_ITEMS_KEY}); and a `forms[]` item (ADR-0159), whose
 * body keys are the form view's by reference, so the tombstone stands at that
 * door too. A list payload is never judged.
 *
 * The schema accepted the key through 18.6.0 and `PUT /meta/view` persisted
 * form views, so a stored `view` row CAN carry it. **Retired from the load
 * path from day one**: a live author meets the parse's prescription, and this
 * entry serves stored-row rehydration, assembled artifacts and
 * `os migrate meta --from 18`. Idempotent by construction (`stripKeys`).
 *
 * Applies AFTER `view-forms-to-form-items` (ADR-0159 D7, #37112), which, over
 * sources and at the artifact forward door, hands every form it moves from
 * `views[]` to `forms[]`, where this entry deletes the key; the notice then
 * names the address the form stands at on 19. A stored `view` row does not
 * take the move (`STORED_ROWS_NOT_REWRITTEN`, `stored.ts`), and neither does a
 * form the move leaves in place, so over those this entry still deletes the
 * key from the form where the view holds it. `form-view-modal-size-removed`
 * deletes another key of the same payloads; the two commute.
 *
 * The protocol-18 entry `form-view-subform-columns-canonicalized` respells a
 * column inside the key this entry deletes. It is a released major's entry, so
 * it is neither absorbed nor edited (`spec-property-retirement` §0); a replay
 * from 17 respells the column and this entry then deletes the list, and its
 * fixture is replayed as a superseded one (`conversions.test.ts`).
 *
 * Its D3 entry is `ui-form-view-subforms-retired`.
 */
const formViewSubformsRemoved: MetadataConversion = {
  id: 'form-view-subforms-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'view.form.subforms / view.formViews.<key>.subforms / form.subforms',
  summary:
    'form `subforms` removed (no form surface draws a form\'s own child tables: the console\'s New and Edit '
    + 'forms take a record\'s child tables from the object\'s field groups, and the page a form opened by '
    + 'name or by a public link gets never read the key). The key is deleted, which changes nothing a reader '
    + 'sees; a child table that should be entered with the record is placed on the object by a field group\'s '
    + '`relatedList`, which no conversion can decide. The React `ObjectForm` block keeps its own `subforms` prop',
  apply(stack, emit) {
    const convertForm = (form: Dict, path: string): Dict => stripKeys(form, ['subforms'], emit, path);
    const withViews = mapViewPayloads(stack, (payload, kind, path) =>
      kind === 'form' ? convertForm(payload, path) : payload);
    const withViewItems = mapCollection(withViews, ASSEMBLED_VIEW_ITEMS_KEY, (item, path) => {
      if (item.viewKind !== 'form') return item;
      if (isDict(item.config)) {
        const config = convertForm(item.config, `${path}.config`);
        return config === item.config ? item : { ...item, config };
      }
      // A flattened form overlay — the body IS the payload. A present but
      // malformed `config` is neither shape and is left for the parse.
      return item.config === undefined ? convertForm(item, path) : item;
    });
    // A `form` item's body sits at its top level (ADR-0159: no `config` wrapper).
    return mapCollection(withViewItems, 'forms', convertForm);
  },
  fixture: {
    before: {
      pages: [
        {
          name: 'fms_order_desk',
          regions: [
            {
              name: 'main',
              components: [
                // The `object-master-detail-form` page block keeps its `details`: its renderer reads them.
                {
                  type: 'object-master-detail-form',
                  properties: { objectName: 'fms_order', details: [{ childObject: 'fms_order_line' }] },
                },
              ],
            },
          ],
        },
      ],
      // Written over the surfaces a form stands at once
      // `view-forms-to-form-items` (ordered first) has run, as
      // `form-view-modal-size-removed`'s fixture is: a view form here would be
      // the move's case. This entry's reach over view forms is held where it
      // still serves, over a STORED `view` row (the shared retirement pins).
      views: [
        // A list payload is never judged.
        { name: 'fms_order.all', object: 'fms_order', viewKind: 'list', config: { type: 'grid', columns: ['title'] } },
      ],
      viewItems: [
        // An assembled flattened form overlay — the body IS the payload.
        { name: 'fms_order.side', object: 'fms_order', viewKind: 'form', subforms: [{ childObject: 'fms_order_line' }] },
        // An assembled form item record: the payload is `config`.
        {
          name: 'fms_order.peek',
          object: 'fms_order',
          viewKind: 'form',
          config: { subforms: [{ childObject: 'fms_order_line', relationshipField: 'order' }] },
        },
      ],
      forms: [
        // A `form` item: the body is at the top level. The key goes whole,
        // whatever its entries carry; the rest rides through.
        {
          name: 'fms_order.intake',
          object: 'fms_order',
          columns: 2,
          subforms: [
            { childObject: 'fms_order_line', columns: [{ name: 'product' }, { name: 'quantity' }], amountField: 'amount', totalField: 'total' },
            { childObject: 'fms_order_note', title: 'Notes' },
          ],
          sections: [{ label: 'Intake', fields: ['title'] }],
        },
        // An empty list is still the key.
        { name: 'fms_order.quick', object: 'fms_order', title: 'Quick', subforms: [] },
        // A form without the key rides through by reference.
        { name: 'fms_order.plain', object: 'fms_order', columns: 1 },
      ],
    },
    after: {
      pages: [
        {
          name: 'fms_order_desk',
          regions: [
            {
              name: 'main',
              components: [
                {
                  type: 'object-master-detail-form',
                  properties: { objectName: 'fms_order', details: [{ childObject: 'fms_order_line' }] },
                },
              ],
            },
          ],
        },
      ],
      views: [
        { name: 'fms_order.all', object: 'fms_order', viewKind: 'list', config: { type: 'grid', columns: ['title'] } },
      ],
      viewItems: [
        { name: 'fms_order.side', object: 'fms_order', viewKind: 'form' },
        { name: 'fms_order.peek', object: 'fms_order', viewKind: 'form', config: {} },
      ],
      forms: [
        { name: 'fms_order.intake', object: 'fms_order', columns: 2, sections: [{ label: 'Intake', fields: ['title'] }] },
        { name: 'fms_order.quick', object: 'fms_order', title: 'Quick' },
        { name: 'fms_order.plain', object: 'fms_order', columns: 1 },
      ],
    },
    // One per KEY, never per entry: the assembled overlay, the assembled item
    // record, `intake` (two entries, one key) and `quick`. The page block,
    // `plain` and the list emit none.
    expectedNotices: 4,
  },
};

export { formViewSubformsRemoved };
