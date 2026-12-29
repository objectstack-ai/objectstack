/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44855 — every block that draws a record action holds it while the
 * page around it holds unsaved changes or a save is under way, and says why;
 * and the table reports its cell saves to that page.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import {
  ActionProvider,
  RecordChangesProvider,
  RecordContextProvider,
  useDroppableRecordChanges,
  useRecordChangesHold,
  useReportRecordChanges,
} from '@object-ui/react';
// Registers the blocks at module scope, not in a hook (objectui#3010).
import '../renderers';
// Paid at collection: `react-page` reaches it through a dynamic import
// (`pnpm check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider } from '../context/gridCellSelection';

const HELD = 'Unsaved changes';
const SUBMIT = { name: 'submit', label: 'Submit', type: 'script', target: '1', locations: ['record_page'] };
const PRINT = { name: 'print', label: 'Print', type: 'url', target: '/print', locations: ['record_page'] };
const HOST_EDIT = { name: 'sys_edit', label: 'Edit', type: 'script', locations: ['record_page'], onClick: () => {} };

function Block({ type, schema }: { type: string; schema: Record<string, unknown> }) {
  const Component = ComponentRegistry.get(type);
  if (!Component) throw new Error(`${type} not registered`);
  // eslint-disable-next-line react-hooks/static-components -- a registered component (stable), not one created during render
  return <Component schema={schema} />;
}
function Changed({ unsaved }: { unsaved: boolean }) {
  useReportRecordChanges({ unsaved, saving: false });
  return null;
}
function page(type: string, schema: Record<string, unknown>, unsaved: boolean, host?: Record<string, unknown>[]) {
  return (
    <ActionProvider>
      <RecordContextProvider objectName="order" recordId="o-1" data={{ id: 'o-1' }} objectSchema={{ name: 'order', label: 'Order' }} headerSystemActions={host}>
        <RecordChangesProvider>
          <Changed unsaved={unsaved} />
          <Block type={type} schema={schema} />
        </RecordChangesProvider>
      </RecordContextProvider>
    </ActionProvider>
  );
}

describe('a record action waits for the page\'s unsaved changes (objectstack#44855)', () => {
  it.each([
    ['page:header', { type: 'page:header', title: 'Order', actions: [SUBMIT] }],
    ['action:button', { ...SUBMIT, actionType: undefined }],
    ['action:icon', { ...SUBMIT, icon: 'check' }],
    ['action:group', { type: 'action:group', display: 'inline', actions: [SUBMIT] }],
    ['element:button', { type: 'element:button', properties: { label: 'Submit', action: SUBMIT } }],
  ])('%s: off with the reason, and on again once nothing is unsaved', (type, schema) => {
    const { rerender } = render(page(type, schema, true));
    const button = () => screen.getByRole('button', { name: 'Submit' });
    expect(button()).toBeDisabled();
    expect(button()).toHaveAccessibleDescription(HELD);
    rerender(page(type, schema, false));
    expect(button()).toBeEnabled();
    expect(button()).not.toHaveAccessibleDescription();
  });

  it.each([
    ['action:menu', { type: 'action:menu', label: 'More', actions: [SUBMIT, PRINT] }],
    ['action:group', { type: 'action:group', label: 'More', display: 'dropdown', actions: [SUBMIT, PRINT] }],
  ])('%s: its menu opens, the action in it is off with the reason, and the one that opens a page stays', async (type, schema) => {
    render(page(type, schema, true));
    await userEvent.setup().click(screen.getByRole('button', { name: 'More' }));
    const item = await screen.findByRole('menuitem', { name: 'Submit' });
    expect(item).toHaveAttribute('data-disabled');
    expect(item).toHaveAccessibleDescription(HELD);
    expect(screen.getByRole('menuitem', { name: 'Print' })).not.toHaveAttribute('data-disabled');
  });

  it('page:header: the host\'s Edit and an action that opens a page stay on', () => {
    render(page('page:header', { type: 'page:header', title: 'Order', actions: [SUBMIT, PRINT] }, true, [HOST_EDIT]));
    expect(screen.getByRole('button', { name: 'Submit' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Print' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });
});

describe('data-table reports its cell saves to the page (objectstack#44855)', () => {
  let drop = () => {};
  function Reading() {
    const { droppable, discard } = useDroppableRecordChanges();
    React.useEffect(() => { drop = discard; });
    return <output>{`${useRecordChangesHold() ?? 'free'}${droppable ? ' droppable' : ''}`}</output>;
  }

  function renderTable(onRowSave: () => Promise<void>) {
    const { container } = render(
      <RecordChangesProvider>
        <Reading />
        <GridCellSelectionProvider value={{}}>
          <Block
            type="data-table"
            schema={{
              type: 'data-table',
              columns: [{ header: 'Quantity', accessorKey: 'quantity' }],
              data: [{ id: '1', quantity: '1' }],
              editable: true, searchable: false, pagination: false, onRowSave,
            }}
          />
        </GridCellSelectionProvider>
      </RecordChangesProvider>,
    );
    const cell = () => container.querySelector('td[data-grid-cell]') as HTMLElement;
    const commit = (value: string) => {
      fireEvent.click(cell());
      fireEvent.change(container.querySelector('[data-slot="cell-type-catcher"]')!, { target: { value } });
      fireEvent.keyDown(container.querySelector('td[data-editing-cell] input')!, { key: 'Enter' });
    };
    return { cell, commit };
  }
  const output = () => document.querySelector('output')!.textContent;

  it('holds from the commit until the save has landed', async () => {
    let land = () => {};
    const { commit } = renderTable(() => new Promise<void>((resolve) => { land = resolve; }));
    expect(output()).toBe('free');
    commit('5');
    await waitFor(() => expect(output()).toBe('saving'));
    await act(async () => { land(); });
    expect(output()).toBe('free');
  });

  it('keeps holding a refused cell, and the page may drop it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { cell, commit } = renderTable(() => Promise.reject(new Error('No stock')));
    commit('5');
    await waitFor(() => expect(output()).toBe('unsaved droppable'));
    expect(cell().textContent).toContain('5');
    act(() => drop());
    expect(output()).toBe('free');
    expect(cell().textContent).toContain('1');
    vi.restoreAllMocks();
  });
});
