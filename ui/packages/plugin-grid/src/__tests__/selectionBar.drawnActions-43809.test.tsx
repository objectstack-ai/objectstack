/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A list page's selection bar tells the command palette what it draws
 * (objectstack#43809): the count it states, and every action, More included,
 * in the bar's order, with the bar's label, icon, verdict and handler. A bar
 * that is not a list page's tells nothing.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useListSelection, type ListSelection } from '@object-ui/components';
import { ActionProvider } from '@object-ui/react';
import { BulkActionBar, type BulkActionBarProps } from '../components/SelectionBar';
import { useListPageScope } from '../listPageScope';

const ROWS = [{ id: '1', name: 'Alice' }, { id: '2', name: 'Bob' }, { id: '3', name: 'Carol' }];
const DEFS = [
  { name: 'convert', label: 'Convert lead', icon: 'arrow-right', operation: 'custom' },
  { name: 'purge', label: 'Purge', operation: 'custom', variant: 'danger' },
  { name: 'assign', label: 'Assign', operation: 'custom' },
  { name: 'tag', label: 'Tag', operation: 'custom' },
  { name: 'hidden', label: 'Hidden', operation: 'custom', visible: 'false' },
] as unknown as BulkActionBarProps['actionDefs'];

let told: ListSelection = { count: 0, actions: [] };
function Reader() {
  const selection = useListSelection(true);
  React.useEffect(() => {
    told = selection;
  });
  return null;
}

function Page({ listPage = true, bar }: { listPage?: boolean; bar: BulkActionBarProps | null }) {
  const [scope, setScope] = React.useState<HTMLElement | null>(null);
  useListPageScope(listPage ? scope : null);
  return (
    <ActionProvider>
      <div ref={setScope}>{bar && <BulkActionBar {...bar} />}</div>
      <Reader />
    </ActionProvider>
  );
}

const onAction = vi.fn();
const onActionDef = vi.fn();
const bulk = (extra: Partial<BulkActionBarProps> = {}): BulkActionBarProps => ({
  selectedRows: ROWS, actions: ['sys_change_owner', 'delete'], actionDefs: DEFS, onAction, onActionDef, onClearSelection: () => {}, ...extra,
});
const labels = () => told.actions.map((action) => action.label);
const run = (label: string) => act(() => told.actions.find((action) => action.label === label)!.run());

beforeEach(() => {
  onAction.mockClear();
  onActionDef.mockClear();
});

describe('objectstack#43809 — what a list page\'s selection bar tells the palette', () => {
  it('two or more rows: the count and every action in the bar\'s order, More included, destructive ones last', () => {
    render(<Page bar={bulk()} />);
    expect(told.count).toBe(3);
    expect(labels()).toEqual(['Convert lead', 'Assign', 'Tag', 'Change Owner', 'Purge', 'Delete']);
    // The bar draws the same first ones as buttons; the hidden one is in neither.
    const drawn = screen.getAllByRole('button').map((el) => el.textContent);
    expect(drawn.filter((text) => labels().includes(text ?? ''))).toEqual(['Convert lead', 'Assign', 'Tag']);
    expect(told.actions.map((action) => [action.icon, action.destructive])).toEqual([
      ['arrow-right', false], [undefined, false], [undefined, false], [undefined, false], ['trash-2', true], ['trash-2', true],
    ]);
  });

  it('an action disabled for every selected row is told off with its reason, and does not run (objectstack#44500)', () => {
    const action = { name: 'convert', disabled: 'record.locked == true', disabledReason: 'It is locked' };
    const actionDefs = [{ name: 'convert', label: 'Convert lead', operation: 'custom', actionDef: action }] as unknown as BulkActionBarProps['actionDefs'];
    const rows = (...locked: boolean[]) => ROWS.slice(0, locked.length).map((row, i) => ({ ...row, locked: locked[i] }));
    const { rerender } = render(<Page bar={bulk({ actions: [], actionDefs, selectedRows: rows(true, true) })} />);
    expect(told.actions).toMatchObject([{ label: 'Convert lead', disabled: true, disabledReason: 'It is locked' }]);
    run('Convert lead');
    expect(onActionDef).not.toHaveBeenCalled();
    rerender(<Page bar={bulk({ actions: [], actionDefs, selectedRows: rows(true, false) })} />);
    expect(told.actions).toMatchObject([{ label: 'Convert lead', disabled: false }]);
  });

  it('an action runs the bar\'s own handler on the selected rows', () => {
    render(<Page bar={bulk()} />);
    run('Convert lead');
    expect(onActionDef).toHaveBeenCalledWith(expect.objectContaining({ name: 'convert' }), ROWS);
    run('Delete');
    expect(onAction).toHaveBeenCalledWith('delete', ROWS);
  });

  it('a changed selection changes the count and the rows an action runs on; clearing it tells nothing is ticked', () => {
    const { rerender } = render(<Page bar={bulk()} />);
    rerender(<Page bar={bulk({ selectedRows: ROWS.slice(1) })} />);
    expect(told.count).toBe(2);
    run('Convert lead');
    expect(onActionDef).toHaveBeenCalledWith(expect.anything(), ROWS.slice(1));
    rerender(<Page bar={bulk({ selectedRows: [] })} />);
    expect(told).toEqual({ count: 0, actions: [] });
    rerender(<Page bar={bulk()} />);
    expect(told.count).toBe(3);
    rerender(<Page bar={null} />);
    expect(told).toEqual({ count: 0, actions: [] });
  });

  it('every matching record selected: the count is the one the bar states, up to its cap', () => {
    const { rerender } = render(<Page bar={bulk({ allMatchingSelected: true, totalMatching: 42, pageSize: 3 })} />);
    expect(told.count).toBe(42);
    rerender(<Page bar={bulk({ allMatchingSelected: true, totalMatching: 9000, pageSize: 3 })} />);
    expect(told.count).toBe(5000);
  });

  it('one row: its own actions as the bar and its More draw them, each off when its control is', async () => {
    const row = { id: '1', name: 'Alice', locked: true };
    const onEdit = vi.fn();
    const onDelete = vi.fn();
    render(
      <Page
        bar={bulk({
          selectedRows: [row],
          singleRowMenu: {
            row,
            rowActions: ['legacy_one'],
            rowActionDefs: [
              { name: 'submit', label: 'Submit', icon: 'send', disabled: 'record.locked', disabledReason: 'It is locked' },
              { name: 'quote', label: 'Make quote' },
              { name: 'wipe', label: 'Wipe', variant: 'danger' },
              { name: 'clone', label: 'Clone' },
            ],
            canEdit: true,
            canDelete: true,
            deletePredicates: { disabledWhen: 'record.locked' },
            onEdit,
            onDelete,
            onAction: vi.fn(),
            onActionDef,
          } as unknown as BulkActionBarProps['singleRowMenu'],
        })}
      />,
    );
    await waitFor(() => expect(told.actions).toHaveLength(8));
    expect(told.count).toBe(1);
    expect(labels()).toEqual(['Submit', 'Make quote', 'Wipe', 'Change Owner', 'Edit', 'Clone', 'Legacy One', 'Delete']);
    const of = (label: string) => told.actions.find((action) => action.label === label)!;
    expect(of('Submit')).toMatchObject({ disabled: true, disabledReason: 'It is locked', icon: 'send' });
    expect(of('Delete')).toMatchObject({ disabled: true, destructive: true, disabledReason: 'Not available for this record' });
    expect(of('Wipe')).toMatchObject({ disabled: false, destructive: true });
    run('Submit');
    run('Delete');
    expect(onActionDef).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();
    run('Edit');
    expect(onEdit).toHaveBeenCalledWith(row);

    // More draws the rest in the order that was told.
    fireEvent.keyDown(screen.getByTestId('selection-actions-more'), { key: 'Enter' });
    const items = await screen.findAllByRole('menuitem');
    const told_ = labels().slice(3);
    expect(items.map((el) => told_.find((label) => el.textContent?.startsWith(label)))).toEqual(told_);
  });

  it('CONTROL: a bar on no list page (a related list, a page block) tells nothing', () => {
    render(<Page listPage={false} bar={bulk()} />);
    expect(screen.getByTestId('bulk-actions-bar')).toBeInTheDocument();
    expect(told).toEqual({ count: 0, actions: [] });
  });
});
