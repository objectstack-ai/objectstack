/**
 * On a phone the head of a related list is one line: the title, one button and
 * the ⋮ with everything else (the maintainer's word of 2026-12-29). Six buttons
 * took two rows between a list's name and its first record.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import React from 'react';
import { RelatedList, type RelatedListProps } from '../RelatedList';
import { RecordBodyTablesContext, RelatedEnlargeContext, RelatedListEnlargedContext } from '../relatedListCompact';

const PHONE = 390;
const TABLET = 768;
const wide = window.innerWidth;
const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, value });
afterEach(() => setWidth(wide));

const ROWS = [{ id: 't1', subject: 'Build homepage' }];
const dataSource = () => ({
  find: vi.fn(async () => ({ data: ROWS, total: ROWS.length })),
  getObjectSchema: vi.fn(async () => ({ name: 'task', fields: { subject: { type: 'text', label: 'Subject' } } })),
  create: vi.fn(async () => ({})),
  batchTransaction: vi.fn(async (ops: unknown[]) => ({ results: ops.map(() => ({})) })),
}) as any;

const ACTIONS = [
  { name: 'reassign', label: 'Reassign…', icon: 'users' },
  { name: 'gated', label: 'Never shown', visible: false },
  { name: 'wizard', label: 'New Task (Wizard)', variant: 'primary' as const },
] as any[];
const ADD = { picker: { object: 'task' }, linkField: 'task' };

function draw(props: Partial<RelatedListProps> = {}, { width = PHONE, tab = false } = {}) {
  setWidth(width);
  const list = (
    <RelatedList title="Tasks" type="table" api="task" objectName="task" referenceField="project" parentId="P1"
      columns={['subject']} data={ROWS} dataSource={dataSource()} {...props} />
  );
  return render(tab ? <RelatedListEnlargedContext.Provider value>{list}</RelatedListEnlargedContext.Provider> : list);
}

const head = () => document.querySelector<HTMLElement>('[data-related-list-head], [data-related-enlarged-head]')!;
const menuButton = () => within(head()).queryByRole('button', { name: 'More for Tasks' });
/** The buttons of the head besides the ⋮, by name. */
const buttons = () => within(head()).queryAllByRole('button').filter((b) => b !== menuButton()).map((b) => b.getAttribute('aria-label') ?? b.textContent);
async function openMenu() {
  await userEvent.click(menuButton()!);
  return (await screen.findAllByRole('menuitem')).map((item) => item.textContent);
}

describe.each([['a list on the page', false], ['the related tab', true]])('the head on a phone: %s', (_face, tab) => {
  it('draws New alone and puts the rest into the menu, in the order of the head', async () => {
    const calls = { onNew: vi.fn(), onImport: vi.fn(), onToolbarAction: vi.fn() };
    draw({ ...calls, toolbarActions: ACTIONS, add: ADD }, { tab });
    await waitFor(() => expect(buttons()).toEqual(['New']));
    // A finger's height, both of them.
    expect(within(head()).getByRole('button', { name: 'New' })).toHaveClass('h-11');
    expect(menuButton()).toHaveClass('h-11', 'w-11');
    await userEvent.click(within(head()).getByRole('button', { name: 'New' }));
    expect(calls.onNew).toHaveBeenCalledTimes(1);

    expect(await openMenu()).toEqual(['Reassign…', 'New Task (Wizard)', 'Add', 'Import']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reassign…' }));
    expect(calls.onToolbarAction).toHaveBeenCalledExactlyOnceWith(ACTIONS[0]);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Import' }));
    expect(calls.onImport).toHaveBeenCalledTimes(1);
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Add' }));
    expect(await screen.findByTestId('record-picker-dialog')).toBeInTheDocument();
  });

  it('without New: its own way to add is the button; with neither, the menu alone', async () => {
    const { unmount } = draw({ onImport: vi.fn(), add: ADD }, { tab });
    await waitFor(() => expect(buttons()).toEqual(['Add']));
    expect(await openMenu()).toEqual(['Import']);
    unmount();
    draw({ onToolbarAction: vi.fn(), toolbarActions: ACTIONS }, { tab });
    await waitFor(() => expect(menuButton()).toBeInTheDocument());
    expect(buttons()).toEqual([]);
    expect(await openMenu()).toEqual(['Reassign…', 'New Task (Wizard)']);
  });

  it('draws no menu for nothing, and the one entry it would hold alone as the button', async () => {
    const { unmount } = draw({ onNew: vi.fn() }, { tab });
    await waitFor(() => expect(buttons()).toEqual(['New']));
    expect(menuButton()).toBeNull();
    unmount();
    // The second action is gated off, so one is left.
    const onToolbarAction = vi.fn();
    draw({ onToolbarAction, toolbarActions: ACTIONS.slice(0, 2) }, { tab });
    await waitFor(() => expect(buttons()).toEqual(['Reassign…']));
    expect(menuButton()).toBeNull();
    await userEvent.click(within(head()).getByRole('button', { name: 'Reassign…' }));
    expect(onToolbarAction).toHaveBeenCalledExactlyOnceWith(ACTIONS[0]);
  });

  it('keeps New and Import greyed where the host says so', async () => {
    const onImport = vi.fn();
    draw({ onNew: vi.fn(), newDisabled: true, onImport, importDisabled: true }, { tab });
    await waitFor(() => expect(within(head()).getByRole('button', { name: 'New' })).toBeDisabled());
    await openMenu();
    expect(screen.getByRole('menuitem', { name: 'Import' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('keeps every button in the head from the width of a tablet up', async () => {
    draw({ onNew: vi.fn(), onImport: vi.fn(), onToolbarAction: vi.fn(), toolbarActions: ACTIONS }, { tab, width: TABLET });
    await waitFor(() => expect(buttons()).toEqual(['Reassign…', 'New Task (Wizard)', 'Import', 'New']));
    expect(menuButton()).toBeNull();
  });
});

describe('the head of a list on the page, on a phone', () => {
  it('offers the whole list in the menu of an empty list', async () => {
    const onViewAll = vi.fn();
    draw({ data: [], onNew: vi.fn(), onImport: vi.fn(), onViewAll });
    await waitFor(() => expect(buttons()).toEqual(['New']));
    expect(await openMenu()).toEqual(['Import', 'View All']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'View All' }));
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it('leaves the menu to a filled list without the whole list, which its footer opens', async () => {
    draw({ onNew: vi.fn(), onImport: vi.fn(), onViewAll: vi.fn() });
    await waitFor(() => expect(buttons()).toEqual(['New']));
    expect(screen.getByRole('button', { name: /View All/ })).toBeInTheDocument();
    expect(await openMenu()).toEqual(['Import']);
  });

  it('keeps the sentence of an empty list out of the line of its name, which a tablet has room for', async () => {
    const { unmount } = draw({ data: [], onNew: vi.fn(), onImport: vi.fn() });
    await waitFor(() => expect(head()).toHaveTextContent(/^Tasks0/));
    expect(within(head()).queryByText('No related records found')).toBeNull();
    unmount();
    draw({ data: [], onNew: vi.fn(), onImport: vi.fn() }, { width: TABLET });
    expect(await within(head()).findByText('No related records found')).toBeInTheDocument();
  });

  it('does not fold the list when the button or the menu is used', async () => {
    draw({ onNew: vi.fn(), collapsible: true, onToolbarAction: vi.fn(), toolbarActions: ACTIONS });
    const folded = () => head().querySelector('.lucide-chevron-right') !== null;
    await waitFor(() => expect(buttons()).toEqual(['New']));
    await userEvent.click(within(head()).getByRole('button', { name: 'New' }));
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Reassign…' }));
    expect(folded()).toBe(false);
    await userEvent.click(screen.getByText('Tasks'));
    expect(folded()).toBe(true);
  });
});

describe("the head of a document's lines, on a phone", () => {
  function drawLines(props: Partial<RelatedListProps>) {
    setWidth(PHONE);
    const onEnlarge = vi.fn();
    render(
      <RecordBodyTablesContext.Provider value={new Set(['task.project'])}>
        <RelatedEnlargeContext.Provider value={onEnlarge}>
          <RelatedList title="Tasks" type="table" api="task" objectName="task" referenceField="project" parentId="P1"
            columns={['subject']} data={ROWS} dataSource={dataSource()} {...props} />
        </RelatedEnlargeContext.Provider>
      </RecordBodyTablesContext.Provider>,
    );
    return onEnlarge;
  }

  it('filled: New leads, and Enlarge and View All are in the menu', async () => {
    const onViewAll = vi.fn();
    const onEnlarge = drawLines({ onNew: vi.fn(), onImport: vi.fn(), onViewAll });
    await waitFor(() => expect(buttons()).toEqual(['New']));
    expect(await openMenu()).toEqual(['Import', 'Enlarge', 'View All']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Enlarge' }));
    expect(onEnlarge).toHaveBeenCalledExactlyOnceWith('task.project');
    await openMenu();
    await userEvent.click(screen.getByRole('menuitem', { name: 'View All' }));
    expect(onViewAll).toHaveBeenCalledTimes(1);
  });

  it('empty: New and Import are in the row under the header, and not in the head', async () => {
    drawLines({ data: [], onNew: vi.fn(), onImport: vi.fn(), onViewAll: vi.fn() });
    const row = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-body-table-empty-row]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(within(row).getAllByRole('button').map((b) => b.textContent)).toEqual(['New', 'Import']);
    expect(buttons()).toEqual([]);
    expect(await openMenu()).toEqual(['Enlarge', 'View All']);
  });
});
