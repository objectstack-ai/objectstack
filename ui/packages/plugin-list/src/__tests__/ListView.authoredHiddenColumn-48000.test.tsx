/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48000 — a column the view declares `hidden: true` stands among
 * the hidden ones in View settings; showing it draws it, hiding it takes it
 * away again. The grid is a stub that prints the columns it would draw, by the
 * grid's own rule (an entry with `hidden` is dropped).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor, cleanup } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, type ListViewProps } from '../ListView';

const OBJECT_DEF = {
  name: 'ticket',
  fields: {
    name: { type: 'text', label: 'Subject' },
    customer: { type: 'text', label: 'Company', dependsOn: ['region'] },
    region: { type: 'text', label: 'Region' },
    amount: { type: 'number', label: 'Amount' },
  },
};
const COLUMNS = [{ field: 'name' }, { field: 'customer', hidden: true }, { field: 'amount' }];

const dataSource = {
  find: vi.fn(),
  findOne: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  getObjectSchema: vi.fn(),
};

function element(schema: Partial<ListViewSchema>, props: Partial<ListViewProps>) {
  return (
    <SchemaRendererProvider dataSource={dataSource as never}>
      <ListView
        schema={{
          type: 'list-view', objectName: 'ticket', viewType: 'grid', columns: COLUMNS,
          userActions: { hideFields: true }, ...schema,
        } as unknown as ListViewSchema}
        dataSource={dataSource as never}
        {...props}
      />
    </SchemaRendererProvider>
  );
}

/** A host that keeps the reader's hidden fields over the view's own, as the console does. */
function StoringHost({ own, initial }: { own?: string[]; initial?: string[] }) {
  const [draft, setDraft] = React.useState<string[] | undefined>(initial);
  const [shown, setShown] = React.useState(0);
  return (
    <>
      <button onClick={() => setShown((n) => n + 1)}>reopen the list</button>
      <output data-testid="draft">{JSON.stringify(draft ?? null)}</output>
      <React.Fragment key={shown}>
        {element({ hiddenFields: draft ?? own }, {
          viewDefaults: { hiddenFields: own },
          onHiddenFieldsChange: setDraft,
          onRestoreViewDefaults: () => setDraft(undefined),
        })}
      </React.Fragment>
    </>
  );
}

const drawn = () => screen.getByTestId('grid-stub').textContent;
const draft = () => JSON.parse(screen.getByTestId('draft').textContent!);
async function openSettings() {
  await screen.findByTestId('grid-stub');
  fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
  return screen.findByTestId('view-settings-content');
}
async function openFields() {
  const content = await openSettings();
  fireEvent.click(within(content).getByTestId('options-add-column'));
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

let previousGrid: ReturnType<typeof ComponentRegistry.get>;
beforeEach(() => {
  vi.clearAllMocks();
  dataSource.find.mockResolvedValue({ data: [{ id: '1', name: 'A', customer: 'Acme', amount: 3 }], total: 1 });
  dataSource.getObjectSchema.mockResolvedValue(OBJECT_DEF);
  previousGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', ({ schema }: any) => (
    <div data-testid="grid-stub">
      {(schema.columns as any[]).filter((c) => !c.hidden).map((c) => c.field ?? c).join(',')}
    </div>
  ));
});
afterEach(() => {
  cleanup();
  if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as never);
});

describe('a column the view declares `hidden: true` (objectstack#48000)', () => {
  it('stands among the hidden ones, is drawn once shown, and goes again once hidden', async () => {
    render(element({}, {}));
    await openFields();
    expect(drawn()).toBe('name,amount');
    press('Show Company');
    await waitFor(() => expect(drawn()).toBe('name,customer,amount'));
    press('Hide Company');
    await waitFor(() => expect(drawn()).toBe('name,amount'));
  });

  it('asks for what the column reads off its row once it is shown', async () => {
    render(element({}, {}));
    await openFields();
    const selects = () => dataSource.find.mock.calls.map(([, params]) => (params as any).$select as string[]);
    await waitFor(() => expect(selects().length).toBeGreaterThan(0));
    expect(selects().at(-1)).not.toContain('region');
    press('Show Company');
    await waitFor(() => expect(selects().at(-1)).toContain('region'));
  });

  it('is no change of the reader\'s: the list as the view declares it counts nothing', async () => {
    const onPersonalizationChange = vi.fn();
    render(element({}, { viewDefaults: {}, onPersonalizationChange }));
    await openSettings();
    expect(screen.queryByTestId('toolbar-display-count')).toBeNull();
    expect(onPersonalizationChange).toHaveBeenLastCalledWith([]);
  });

  it('hiding another column keeps it hidden in what the host is told', async () => {
    render(<StoringHost />);
    await openFields();
    press('Hide Amount');
    await waitFor(() => expect(drawn()).toBe('name'));
    expect(draft().sort()).toEqual(['amount', 'customer']);
  });

  it.each([
    ['a view that hides nothing else', undefined],
    ['a view that hides another column too', ['amount']],
  ])('stays shown when the list is opened again from what the host kept: %s', async (_label, own) => {
    render(<StoringHost own={own} />);
    await openFields();
    press('Show Company');
    const expected = own ? 'name,customer' : 'name,customer,amount';
    await waitFor(() => expect(drawn()).toBe(expected));
    expect(draft()).toEqual(own ?? []);
    fireEvent.click(screen.getByText('reopen the list', { selector: 'button' }));
    await waitFor(() => expect(drawn()).toBe(expected));
  });

  it('"Show all" draws it, and the way back to the view hides it', async () => {
    render(<StoringHost own={['amount']} />);
    await openFields();
    press('Show all');
    await waitFor(() => expect(drawn()).toBe('name,customer,amount'));
    fireEvent.click(screen.getByText('reopen the list', { selector: 'button' }));
    const content = await openSettings();
    fireEvent.click(within(content).getByTestId('display-reset-button'));
    await waitFor(() => expect(drawn()).toBe('name'));
    expect(draft()).toBeNull();
  });
});
