/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39435 — a list page's row actions stay reachable without the
 * browser's right-click.
 *
 * A list page's rows draw no actions of their own (objectstack#35554); one
 * selected row lifts them into the selection bar. A grid whose author asked
 * for no selection and whose bulk actions opened none had no selection, so
 * its `record_row` actions were reachable only through the row's context
 * menu. Now:
 *
 * - rows that offer an action are selectable one at a time, and one selected
 *   row brings up its actions in the bar;
 * - where the author switched selection off, the rows keep their row-end
 *   controls instead;
 * - CONTROL: a list page grid whose rows offer nothing, or only the built-in
 *   Edit (which the opened record offers too), gains no selection column, and
 *   a grid outside a list page keeps the face it had.
 *
 * The page column is a fixture built on the same `useListPageScope` the
 * Console page bars call; the grid, its table, the selection bar and the menus
 * are real.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { useListPageScope } from '../listPageScope';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider, useAction } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';

registerAllFields();
beforeEach(() => __clearRecordCrudVerdictCache());

const apiFetch = async (): Promise<Response> =>
  ({ ok: true, status: 200, json: async () => ({ allowed: true, layers: [] }) }) as unknown as Response;

const ROWS = [
  { id: 's1', name: 'Laptop session' },
  { id: 's2', name: 'Phone session' },
];

/** A Setup list such as 在线会话: one `record_row` action, no Edit, no Delete, no bulk action. */
function schemaOf(extra: Record<string, unknown> = {}): any {
  return {
    type: 'object-grid',
    objectName: 'sys_session',
    columns: [{ field: 'name', label: 'Name' }],
    data: { provider: 'value', items: ROWS },
    operations: { update: false, delete: false },
    rowActionDefs: [{ name: 'revoke_session', label: 'Revoke session' }],
    ...extra,
  };
}

/** The fixture page bar: it registers its page column as a list page scope. */
const PageBar: React.FC = () => {
  const [scope, setScope] = React.useState<HTMLElement | null>(null);
  useListPageScope(scope);
  return <div ref={(el) => setScope(el?.parentElement ?? null)} data-testid="page-bar" />;
};

/** Reads what the grid publishes into the action context. */
const SelectionAvailableProbe: React.FC = () => {
  const { runner } = useAction();
  const read = React.useCallback(() => String(runner.getContext().selectionAvailable), [runner]);
  const value = React.useSyncExternalStore(
    React.useCallback((listener: () => void) => runner.subscribeContext(listener), [runner]),
    read,
  );
  return <span data-testid="selection-available">{value}</span>;
};

function renderGrid(schema: any, { listPage, onEdit }: { listPage: boolean; onEdit?: (record: any) => void }) {
  return render(
    <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch}>
      <ActionProvider>
        <div data-testid="page-column">
          {listPage && <PageBar />}
          <ObjectGrid schema={schema} onEdit={onEdit} />
        </div>
        <SelectionAvailableProbe />
      </ActionProvider>
    </SchemaRendererProvider>,
  );
}

const rowOf = (name: string) => screen.getByText(name).closest('tr')!;
const actionsHeader = (container: HTMLElement) => container.querySelector('th[data-column-key="_actions"]');
const bar = () => screen.getByTestId('bulk-actions-bar');

describe('objectstack#39435 — a list page grid with row actions and no authored selection', () => {
  it('its rows are selectable, and one selected row brings up its actions in the selection bar', async () => {
    const { container } = renderGrid(schemaOf(), { listPage: true });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    // Still no row-end control on a list page.
    expect(actionsHeader(container)).toBeNull();
    expect(screen.queryAllByTestId('row-action-trigger')).toHaveLength(0);
    // The row-level entry point: the row's checkbox.
    await waitFor(() => expect(within(rowOf('Laptop session')).getByRole('checkbox')).toBeInTheDocument());
    expect(screen.getByTestId('selection-available')).toHaveTextContent('true');

    fireEvent.click(within(rowOf('Laptop session')).getByRole('checkbox'));
    await waitFor(() => expect(bar()).toBeInTheDocument());
    expect(within(bar()).getByTestId('bulk-selection-count')).toHaveTextContent('1');
    expect(within(bar()).getByTestId('row-action-inline-revoke_session')).toBeInTheDocument();
  });

  it('the selection is single: picking a second row replaces the first', async () => {
    renderGrid(schemaOf(), { listPage: true });
    await waitFor(() => expect(within(rowOf('Laptop session')).getByRole('checkbox')).toBeInTheDocument());
    fireEvent.click(within(rowOf('Laptop session')).getByRole('checkbox'));
    await waitFor(() => expect(bar()).toBeInTheDocument());
    fireEvent.click(within(rowOf('Phone session')).getByRole('checkbox'));
    await waitFor(() =>
      expect(within(rowOf('Phone session')).getByRole('checkbox')).toHaveAttribute('data-state', 'checked'),
    );
    expect(within(rowOf('Laptop session')).getByRole('checkbox')).not.toHaveAttribute('data-state', 'checked');
    expect(within(bar()).getByTestId('bulk-selection-count')).toHaveTextContent('1');
    expect(within(bar()).getByTestId('row-action-inline-revoke_session')).toBeInTheDocument();
  });
});

describe('objectstack#39435 — a list page grid whose author switched selection off', () => {
  it.each([
    ['selection.type: none', { selection: { type: 'none' } }],
    ['selectable: false', { selectable: false }],
  ])('%s: the rows keep their row-end controls and draw no checkbox', async (_label, extra) => {
    const { container } = renderGrid(schemaOf(extra), { listPage: true });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    await waitFor(() => expect(actionsHeader(container)).not.toBeNull());
    expect(within(rowOf('Laptop session')).getByTestId('row-action-trigger')).toBeInTheDocument();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByTestId('selection-available')).toHaveTextContent('false');
  });
});

describe('objectstack#39435 — CONTROLS', () => {
  it('a list page grid whose rows offer no action gains no selection column and no row control', async () => {
    const { container } = renderGrid(schemaOf({ rowActionDefs: [] }), { listPage: true });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(actionsHeader(container)).toBeNull();
    expect(screen.getByTestId('selection-available')).toHaveTextContent('false');
  });

  it('a list page grid whose rows offer only the built-in Edit gains no selection column', async () => {
    const editOnly = schemaOf({ rowActionDefs: [], operations: { update: true, delete: false } });
    renderGrid(editOnly, { listPage: true, onEdit: () => {} });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByTestId('selection-available')).toHaveTextContent('false');
  });

  it('a list page grid whose only row action is hidden on every row gains no selection column', async () => {
    const hidden = schemaOf({
      rowActionDefs: [{ name: 'revoke_session', label: 'Revoke session', visible: 'false' }],
    });
    renderGrid(hidden, { listPage: true });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('a grid outside a list page keeps its Actions column and gains no selection', async () => {
    const { container } = renderGrid(schemaOf(), { listPage: false });
    await waitFor(() => expect(screen.getByText('Laptop session')).toBeInTheDocument());
    await waitFor(() => expect(actionsHeader(container)).not.toBeNull());
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    expect(screen.getByTestId('selection-available')).toHaveTextContent('false');
  });
});
