/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42946 — the supported layout for an object whose lines stay on
 * the record page while Edit opens the record form dialog: a slotted page
 * whose `details` slot wraps the lines' `record:related_list` in a
 * `page:section`. `relatedListIdsIn` reads the nodes it is handed, not their
 * descendants, so a wrapped table is not a body table and the page draws none
 * (`bodyTableIdsOf` answers an empty set): the record page's Edit is then the
 * dialog, not the in-place edit state. CONTROL: the same table as a direct
 * child of the slot is a body table.
 *
 * If the walk ever becomes recursive, these go red; the app would otherwise
 * fall back to in-place editing with no error.
 */

import { describe, expect, it } from 'vitest';
import { PageSchema } from '@objectstack/spec/ui';
import { buildDefaultPageSchema } from './buildDefaultPageSchema';
import { bodyTableIdsOf, relatedListIdsIn } from './recordPageColumns';

const orderDef = {
  name: 'wl_order',
  fields: {
    name: { type: 'text', label: 'Name', group: 'basic' },
  },
  fieldGroups: [
    { key: 'basic', label: 'Basic' },
    { key: 'lines', label: 'Lines', relatedList: 'wl_line' },
  ],
};

const LINES_TABLE = {
  type: 'record:related_list',
  properties: { objectName: 'wl_line', relationshipField: 'order', title: 'Lines' },
};
const HEADER_FIELDS = { type: 'record:details', properties: { sections: [{ group: 'basic' }] } };
const wrap = (...children: unknown[]) => ({ type: 'page:section', properties: { children } });

const pageWithDetails = (details: unknown[]) => buildDefaultPageSchema(orderDef as any, { slots: { details } as any });

describe('a lines table wrapped in a page:section is not a body table (objectstack#42946)', () => {
  it('relatedListIdsIn: a wrapped table is not counted; a direct child is', () => {
    expect(relatedListIdsIn([HEADER_FIELDS, wrap(LINES_TABLE)])).toEqual([]);
    expect(relatedListIdsIn([HEADER_FIELDS, LINES_TABLE])).toEqual(['wl_line.order']);
  });

  it('relatedListIdsIn: a table nested two containers deep is not counted either', () => {
    expect(relatedListIdsIn([wrap(wrap(LINES_TABLE))])).toEqual([]);
  });

  it('bodyTableIdsOf: a slotted page whose details slot wraps the table draws no body table', () => {
    const page = pageWithDetails([HEADER_FIELDS, wrap(LINES_TABLE)]);
    // The wrapped table is still on the page, in the Details tab.
    const details = (page as any).regions[0].components.find((c: any) => c.type === 'page:tabs').properties.items[0];
    expect(details.value).toBe('details');
    expect(details.children[1].properties.children[0]).toEqual(LINES_TABLE);
    expect([...bodyTableIdsOf(page)]).toEqual([]);
  });

  it('the slotted page the docs state is spec-valid: `page:section` carries its table in `properties.children`', () => {
    const page = {
      name: 'wl_order_record',
      label: 'Order',
      type: 'record',
      object: 'wl_order',
      kind: 'slotted',
      slots: { details: [HEADER_FIELDS, wrap(LINES_TABLE)] },
    };
    const parsed = PageSchema.safeParse(page);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
  });

  it('CONTROL — bodyTableIdsOf: the same table as a direct child of the slot is a body table', () => {
    const page = pageWithDetails([HEADER_FIELDS, LINES_TABLE]);
    expect([...bodyTableIdsOf(page)]).toEqual(['wl_line.order']);
  });
});
