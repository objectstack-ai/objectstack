/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40193 — a related tab's phone card does not spend its title on
 * the record the list hangs under. The child's declared name field keeps the
 * title (objectui#13150) unless it repeats the parent: it is the key back to
 * the parent, a formula reading that key, or every loaded row carries the
 * parent's title in it (HotCRM's stored `product_title` mirror). Then the
 * related tab hands `object-grid` a `cardTitleField`: the list's first column
 * that is not the key back to the parent.
 *
 * The rule (`relatedCardTitleField`) is pinned directly, and through the
 * enlarged tab at phone width, where `RelatedList` hands the prop to the grid.
 * The face itself (title drawn, subtitle wrapping) is pinned in plugin-grid's
 * `relatedTabPhoneCardFace-40193.test.tsx`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import * as React from 'react';
import { RecordContextProvider } from '@object-ui/react';
import { RelatedList } from '../RelatedList';
import { RelatedListEnlargedContext } from '../relatedListCompact';
import { relatedCardTitleField } from '../relatedCardTitle';

/** Capture the schema and host props `RelatedList` hands to `SchemaRenderer`. */
const h = vi.hoisted(() => ({ schema: null as any, props: null as any }));
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    SchemaRenderer: (props: any) => {
      h.schema = props.schema;
      h.props = props;
      return null;
    },
  };
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setWidth(px: number) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });
}

afterEach(() => {
  cleanup();
  h.schema = null;
  h.props = null;
  setWidth(ORIGINAL_INNER_WIDTH);
});

const PARENT_TITLE = 'AI Agent Seat (Annual)';
const LINE_FIELDS = {
  product_title: { type: 'text', label: 'Product Title' },
  crm_product: { type: 'lookup', reference: 'crm_product', label: 'Product' },
  crm_opportunity: { type: 'lookup', reference: 'crm_opportunity', label: 'Opportunity' },
  quantity: { type: 'number', label: 'Quantity' },
};
const COLUMNS = ['crm_opportunity', 'quantity'];
const mirrorRows = [
  { id: 'l1', product_title: PARENT_TITLE, crm_product: 'p1', crm_opportunity: 'o1', quantity: 8 },
  { id: 'l2', product_title: PARENT_TITLE, crm_product: 'p1', crm_opportunity: 'o2', quantity: 5 },
];

const rule = (over: Partial<Parameters<typeof relatedCardTitleField>[0]> = {}) =>
  relatedCardTitleField({
    childSchema: { nameField: 'product_title', fields: LINE_FIELDS } as never,
    referenceField: 'crm_product',
    columns: COLUMNS,
    rows: mirrorRows,
    parentTitle: PARENT_TITLE,
    ...over,
  });

describe('which field titles a related list\'s card (objectstack#40193)', () => {
  it('a name field that mirrors the parent\'s title on every row gives way to the first non-parent column', () => {
    expect(rule()).toBe('crm_opportunity');
  });

  it('the name field IS the key back to the parent: the first other column titles the card', () => {
    expect(rule({
      childSchema: { nameField: 'crm_product', fields: LINE_FIELDS } as never,
      columns: ['crm_product', 'crm_opportunity', 'quantity'],
      parentTitle: undefined,
    })).toBe('crm_opportunity');
  });

  it('a formula name field that reads the key back to the parent gives way too', () => {
    const fields = { ...LINE_FIELDS, label: { type: 'formula', expression: 'record.crm_product.name' } };
    expect(rule({ childSchema: { nameField: 'label', fields } as never, parentTitle: undefined })).toBe('crm_opportunity');
  });

  it('CONTROL: a name field of the row\'s own keeps the title', () => {
    expect(rule({ rows: [{ ...mirrorRows[0], product_title: 'Seat for Globex' }, mirrorRows[1]] })).toBeUndefined();
    expect(rule({ parentTitle: 'Another Product' })).toBeUndefined();
    expect(rule({ childSchema: { fields: LINE_FIELDS } as never }), 'no declared name field').toBeUndefined();
  });
});

function renderLines(parentTitle: string) {
  const dataSource = {
    find: vi.fn(async () => ({ data: mirrorRows, total: mirrorRows.length })),
    getObjectSchema: vi.fn(async () => ({ name: 'line', nameField: 'product_title', fields: LINE_FIELDS })),
  };
  return render(
    <RecordContextProvider
      objectName="crm_product"
      recordId="p1"
      data={{ id: 'p1', name: parentTitle }}
      objectSchema={{ name: 'crm_product', nameField: 'name', fields: { name: { type: 'text' } } }}
    >
      <RelatedListEnlargedContext.Provider value>
        <RelatedList
          title="Opportunity Line Items"
          type="table"
          api="line"
          objectName="line"
          referenceField="crm_product"
          parentId="p1"
          pageSize={25}
          columns={COLUMNS}
          dataSource={dataSource as never}
        />
      </RelatedListEnlargedContext.Provider>
    </RecordContextProvider>,
  );
}

describe('the enlarged related tab at phone width hands the grid its card title (objectstack#40193)', () => {
  it('rows whose name mirrors the page\'s record: cardTitleField is the deal', async () => {
    setWidth(390);
    renderLines(PARENT_TITLE);
    await waitFor(() => expect(h.schema?.data?.items).toHaveLength(2));
    await waitFor(() => expect(h.props?.cardTitleField).toBe('crm_opportunity'));
  });

  it('CONTROL: rows named for themselves keep the declared name field (no cardTitleField)', async () => {
    setWidth(390);
    renderLines('Another Product');
    await waitFor(() => expect(h.schema?.data?.items).toHaveLength(2));
    await waitFor(() => expect(h.props?.cardFields).toEqual(COLUMNS));
    expect(h.props?.cardTitleField).toBeUndefined();
  });
});
