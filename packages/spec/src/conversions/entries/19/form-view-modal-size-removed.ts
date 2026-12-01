// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { MetadataConversion } from '../../types.js';
import { mapCollection, mapViewPayloads } from '../../walk.js';
import { ASSEMBLED_VIEW_ITEMS_KEY } from '../../../ui/assembled-views.zod.js';
import { type Dict, isDict, stripKeys } from '../shared.js';

/**
 * `modalSize` leaves the form view (protocol 19, #36544 — ADR-0049
 * enforce-or-remove, seat ruling on the card: retire). Its one form-view
 * reader was the console's New / Edit record dialog. Through 18.6.0 that
 * dialog opened at the authored size; at 19.0.0 it stopped loading a form view
 * (#36425): it lays the record out by the object's field groups and chooses
 * its own size. A form opened by name, or shared by a public link, gets a page
 * of its own, never a dialog. So from 19.0.0 a stored `modalSize: 'lg'` saves,
 * is served and changes nothing, and an app that comes from 18.x finds that
 * dialog at the size the dialog chooses (the D3 entry says so).
 *
 * Authoring refuses the key by its `retiredKey()` tombstone (`ui/view.zod.ts`).
 * Deleting is the whole edit, and it changes nothing a reader sees on 19. The
 * React `ObjectForm` block keeps its own `modalSize` prop (`react-blocks.ts`
 * overlay) and the `object-form` PAGE BLOCK keeps it in
 * `ObjectFormPropsSchema`: its `formType: 'modal'` container reads it, so this
 * entry never walks page components.
 *
 * **Reach: every FORM payload**, as `form-view-drawer-keys-removed`:
 * {@link mapViewPayloads} (`form`, `formViews.*`, a form view item's `config`,
 * a flattened form overlay) and the assembled-manifest `viewItems` channel
 * ({@link ASSEMBLED_VIEW_ITEMS_KEY}); and a `forms[]` item (ADR-0159), whose
 * body keys are the form view's by reference, so the tombstone stands at that
 * door too. A list payload is never judged.
 *
 * The schema accepted the key through 18.6.0 and `PUT /meta/view` persists
 * form views, so a stored `view` row CAN carry it. **Retired from the load
 * path from day one**: a live author meets the parse's prescription, and this
 * entry serves stored-row rehydration, assembled artifacts and
 * `os migrate meta --from 18`. Idempotent by construction (`stripKeys`).
 *
 * Applies AFTER `view-forms-to-form-items` (ADR-0159 D7, #37112), which, over
 * sources only, hands every form it moves from `views[]` to `forms[]`, where
 * this entry deletes the key. Over sources the result is the one this entry
 * gave alone; the notice names the address the form stands at on 19. Neither
 * a stored `view` row (`STORED_ROWS_NOT_REWRITTEN`, `stored.ts`) nor an
 * artifact (`TYPE_MOVES_NOT_REPLAYED_HERE`, the artifact forward door) takes
 * the move, so over those this entry still deletes the key from the form
 * where the view holds it.
 *
 * Its D3 entry is `ui-form-view-modal-size-retired`.
 */
const formViewModalSizeRemoved: MetadataConversion = {
  id: 'form-view-modal-size-removed',
  toMajor: 19,
  retiredFromLoadPath: true,
  retiredAfter: '18.6.0',
  surface: 'view.form.modalSize / view.formViews.<key>.modalSize / form.modalSize',
  summary:
    'form view `modalSize` removed (no form view opens in a dialog: the console\'s New and Edit dialogs lay a '
    + 'record out by the object\'s field groups and choose their own size, and a form opened by name gets a '
    + 'page of its own, so nothing read the key from a form view). The key is deleted, which changes nothing '
    + 'a reader sees; the React `ObjectForm` block and the `object-form` page block keep their own '
    + '`modalSize` for the modal they open',
  apply(stack, emit) {
    const convertForm = (form: Dict, path: string): Dict => stripKeys(form, ['modalSize'], emit, path);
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
          name: 'fms_task_desk',
          regions: [
            {
              name: 'main',
              components: [
                // The `object-form` page block keeps the key: its modal reads it.
                { type: 'object-form', properties: { objectName: 'fms_task', formType: 'modal', modalSize: 'lg' } },
              ],
            },
          ],
        },
      ],
      // The fixture is written over the surfaces a form stands at once
      // `view-forms-to-form-items` (ordered first) has run: a form a source
      // authors in `views[]` has left for `forms[]` by the time this entry
      // reads the stack, so a view form here would be the move's case, not
      // this one's. This entry's reach over view forms is unchanged, and is
      // held where it still serves — over a STORED `view` row, which the move
      // never rewrites (`stored.ts`; the move's own test pins it).
      views: [
        // A list payload is never judged.
        { name: 'fms_task.all', object: 'fms_task', viewKind: 'list', config: { type: 'grid', columns: ['title'] } },
      ],
      viewItems: [
        // An assembled flattened form overlay — the body IS the payload.
        { name: 'fms_task.side', object: 'fms_task', viewKind: 'form', modalSize: 'xl' },
        // An assembled form item record: the payload is `config`.
        { name: 'fms_task.peek', object: 'fms_task', viewKind: 'form', config: { modalSize: 'sm' } },
      ],
      forms: [
        // A `form` item: the body is at the top level. The key goes; the rest rides through.
        { name: 'fms_task.intake', object: 'fms_task', columns: 2, modalSize: 'full', sections: [{ label: 'Intake', fields: ['title'] }] },
        { name: 'fms_task.quick', object: 'fms_task', title: 'Quick', modalSize: 'lg' },
        // A form without the key rides through by reference.
        { name: 'fms_task.plain', object: 'fms_task', columns: 1 },
      ],
    },
    after: {
      pages: [
        {
          name: 'fms_task_desk',
          regions: [
            {
              name: 'main',
              components: [
                { type: 'object-form', properties: { objectName: 'fms_task', formType: 'modal', modalSize: 'lg' } },
              ],
            },
          ],
        },
      ],
      views: [
        { name: 'fms_task.all', object: 'fms_task', viewKind: 'list', config: { type: 'grid', columns: ['title'] } },
      ],
      viewItems: [
        { name: 'fms_task.side', object: 'fms_task', viewKind: 'form' },
        { name: 'fms_task.peek', object: 'fms_task', viewKind: 'form', config: {} },
      ],
      forms: [
        { name: 'fms_task.intake', object: 'fms_task', columns: 2, sections: [{ label: 'Intake', fields: ['title'] }] },
        { name: 'fms_task.quick', object: 'fms_task', title: 'Quick' },
        { name: 'fms_task.plain', object: 'fms_task', columns: 1 },
      ],
    },
    // The assembled overlay, the assembled item record, `intake` and `quick`:
    // one each. The page block, `plain` and the list emit none.
    expectedNotices: 4,
  },
};

export { formViewModalSizeRemoved };
