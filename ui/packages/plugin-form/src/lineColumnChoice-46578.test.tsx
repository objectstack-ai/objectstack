/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A column switched on in the lines of a document is there the next time a
 * document of that kind is opened (objectstack#46578), in each place that draws
 * its lines: the create form, the edit form, the record page's edit state and
 * its `record:line_items` panel. They share one choice.
 */
import * as React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerAllFields } from '@object-ui/fields';
import { InlineEditProvider, RecordContextProvider, SchemaRendererProvider } from '@object-ui/react';
import { LineItemsPanel } from './LineItemsPanel';
import { MasterDetailForm } from './MasterDetailForm';
import { RecordBodyTableEditor, RecordEditSessionContext, type RecordEditSession } from './RecordBodyTableEditor';

registerAllFields();
beforeEach(() => localStorage.clear());
afterEach(cleanup);

const HEADER = { name: 'receipt', fields: { title: { type: 'text', label: 'Title' } } };
const LINE = {
  name: 'receipt_line',
  fields: {
    receipt: { type: 'master_detail', label: 'Receipt', reference: 'receipt' },
    item: { type: 'text', label: 'Item' },
    bin: { type: 'text', label: 'Bin' },
  },
};
const SCHEMAS: Record<string, unknown> = { receipt: HEADER, receipt_line: LINE };
const COLUMNS = [{ name: 'item' }, { name: 'bin', defaultHidden: true }];
const RECORD = { id: 'r1', title: 'R-1' };
const SESSION: RecordEditSession = { register: () => () => {}, reportDirty: () => {}, saving: false };

const source = () =>
  ({
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name] ?? null),
    find: vi.fn(async () => ({ data: [{ id: 'l1', receipt: 'r1', item: 'Bolt', bin: null }], total: 1 })),
    findOne: vi.fn(async () => ({ ...RECORD })),
    onMutation: () => () => {},
  }) as any;

function form(header: Record<string, unknown>, detail: Record<string, unknown> = {}) {
  const ds = source();
  render(
    <SchemaRendererProvider dataSource={ds}>
      <MasterDetailForm
        dataSource={ds}
        schema={{
          type: 'object-master-detail-form', objectName: 'receipt', fields: ['title'], ...header,
          details: [{ childObject: 'receipt_line', relationshipField: 'receipt', columns: COLUMNS, ...detail }],
        } as any}
      />
    </SchemaRendererProvider>,
  );
}
function recordPage(body: React.ReactNode) {
  const ds = source();
  render(
    <SchemaRendererProvider dataSource={ds}>
      <RecordContextProvider
        objectName="receipt"
        recordId="r1"
        data={RECORD}
        objectSchema={{ ...HEADER, fieldGroups: [{ key: 'lines', label: 'Lines', relatedList: 'receipt_line', formColumns: COLUMNS }] }}
        dataSource={ds}
      >
        <InlineEditProvider>{body}</InlineEditProvider>
      </RecordContextProvider>
    </SchemaRendererProvider>,
  );
}

const PLACES: Record<string, () => void> = {
  'the create form': () => form({ mode: 'create' }),
  'the create form that finds the relationship itself': () => form({ mode: 'create' }, { relationshipField: undefined }),
  'the edit form': () => form({ mode: 'edit', recordId: 'r1' }),
  'the edit state of the record page': () => recordPage(
    <RecordEditSessionContext.Provider value={SESSION}>
      <RecordBodyTableEditor objectName="receipt_line" relationshipField="receipt" />
    </RecordEditSessionContext.Provider>,
  ),
  'the line items panel of the record page': () => recordPage(
    <LineItemsPanel schema={{ childObject: 'receipt_line', relationshipField: 'receipt', columns: COLUMNS } as any} />,
  ),
};

const headers = () => [...document.querySelectorAll('thead th')].map((th) => th.textContent?.replace('*', '').trim());
async function open(place: string) {
  cleanup();
  PLACES[place]!();
  await screen.findByTestId('line-items-columns');
}
function toggleBin() {
  fireEvent.click(screen.getByTestId('line-items-columns'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Bin' }));
}

describe.each(Object.keys(PLACES))('a column switched on in %s', (place) => {
  it('is there the next time, in every place, until it is switched off', async () => {
    await open(place);
    expect(headers()).not.toContain('Bin');
    toggleBin();
    await waitFor(() => expect(headers()).toContain('Bin'));

    for (const next of Object.keys(PLACES)) {
      await open(next);
      expect(headers(), next).toContain('Bin');
    }

    await open(place);
    toggleBin();
    await waitFor(() => expect(headers()).not.toContain('Bin'));
    await open(place);
    expect(headers()).not.toContain('Bin');
  });
});
