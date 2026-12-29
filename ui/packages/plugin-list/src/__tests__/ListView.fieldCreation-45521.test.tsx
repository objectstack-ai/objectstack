/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45521 — `ListView`'s `fieldCreation`, over the table it draws:
 * the "+" after the last column and the mark on a header are there only when
 * the host asks, the "+" opens "Add column" in one press whether or not the
 * view settings are open, and a click elsewhere keeps the focus it took.
 */
import * as React from 'react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { GridHeaderMenuProvider } from '@object-ui/components';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import type { ListViewSchema } from '@object-ui/types';
import { ListView, type ListFieldCreation, type ListViewProps } from '../ListView';
import type { ListFieldEditing } from '../components/FieldEditPopover';
import { useListPhonePanels } from '../phone/PhoneListPanels';

const RECORDS = [{ id: '1', name: 'Acme', stage: 'won' }];
const SCHEMA = { type: 'list-view', objectName: 'account', viewType: 'grid', fields: ['name', 'stage'] } as ListViewSchema;
const TABLE = {
  type: 'data-table',
  columns: [{ header: 'Name', accessorKey: 'name' }, { header: 'Stage', accessorKey: 'stage' }],
  data: RECORDS,
};

let previousGrid: ReturnType<typeof ComponentRegistry.get>;

function creation(more: Partial<ListFieldCreation> = {}): ListFieldCreation {
  return {
    label: 'New field',
    note: 'For everyone',
    onStart: () => true,
    renderForm: () => <p>form</p>,
    atTableEnd: true,
    ...more,
  };
}

function OpenSettings() {
  const panels = useListPhonePanels();
  return <button type="button" data-testid="open-settings" onClick={panels?.openViewSettings}>settings</button>;
}

/** A press as a browser has it: React has drawn what it set before the document hears of it. */
async function pressDrawn(user: ReturnType<typeof userEvent.setup>, button: HTMLElement) {
  const draw = () => flushSync(() => {});
  document.body.addEventListener('click', draw);
  await user.click(button);
  document.body.removeEventListener('click', draw);
}

async function mount(fieldCreation?: ListFieldCreation, props: Partial<ListViewProps> = {}, lists = 1) {
  const dataSource = {
    find: vi.fn().mockResolvedValue({ data: RECORDS, total: 1 }),
    getObjectSchema: vi.fn().mockResolvedValue({
      name: 'account',
      fields: { name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
    }),
  };
  const page = (offered?: ListFieldCreation) => (
    <SchemaRendererProvider dataSource={dataSource as never}>
      <input data-testid="elsewhere" />
      {Array.from({ length: lists }, (_, at) => (
        <ListView key={at} schema={SCHEMA} dataSource={dataSource as never} fieldCreation={offered} {...props} />
      ))}
    </SchemaRendererProvider>
  );
  const { rerender } = render(page(fieldCreation));
  await waitFor(() => expect(screen.getAllByRole('table')).toHaveLength(lists));
  return { redraw: (offered?: ListFieldCreation) => rerender(page(offered)) };
}

beforeEach(() => {
  previousGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', () => <SchemaRenderer schema={TABLE as never} />);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (previousGrid) ComponentRegistry.register('object-grid', previousGrid as never);
});

describe('objectstack#45521 — creating a field on a list', () => {
  it('draws nothing in the table for a list whose host does not ask', async () => {
    await mount();
    expect(screen.queryByTestId('grid-add-column')).toBeNull();
  });

  it('marks a column without the "+" while the host keeps it off the table', async () => {
    await mount(creation({ atTableEnd: false, columnMarks: { stage: <b data-testid="mark">Not saved</b> } }));
    expect(screen.getByRole('columnheader', { name: /Stage/ })).toContainElement(screen.getByTestId('mark'));
    expect(screen.queryByTestId('grid-add-column')).toBeNull();
  });

  it('the "+" opens "Add column", and a click in a field elsewhere closes it and keeps the focus', async () => {
    const user = userEvent.setup();
    await mount(creation());
    await user.click(screen.getByTestId('grid-add-column'));
    expect(await screen.findByRole('button', { name: 'New field For everyone' })).toBeInTheDocument();
    await user.click(screen.getByTestId('elsewhere'));
    await waitFor(() => expect(screen.queryByTestId('view-settings-content')).toBeNull());
    await user.keyboard('abc');
    expect(screen.getByTestId('elsewhere')).toHaveValue('abc');
  });

  it('Escape gives the focus back to the "+"', async () => {
    const user = userEvent.setup();
    await mount(creation());
    await user.click(screen.getByTestId('grid-add-column'));
    await screen.findByTestId('options-new-field');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByTestId('grid-add-column')).toHaveFocus());
    expect(screen.queryByTestId('view-settings-content')).toBeNull();
  });

  it('with the view settings open, one press of the "+" turns them to "Add column"', async () => {
    const user = userEvent.setup();
    await mount(creation());
    await user.click(screen.getByTestId('toolbar-display-trigger'));
    expect(await screen.findByTestId('options-menu')).toBeInTheDocument();
    await pressDrawn(user, screen.getByTestId('grid-add-column'));
    expect(await screen.findByTestId('options-new-field')).toBeInTheDocument();
    expect(screen.queryByTestId('options-menu')).toBeNull();
    // The trigger then opens them on their first level again.
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('view-settings-content')).toBeNull());
    await user.click(screen.getByTestId('toolbar-display-trigger'));
    expect(await screen.findByTestId('options-menu')).toBeInTheDocument();
  });
});

describe('objectstack#45521 — the "+" pressed or taken away while its panel is open', () => {
  const back = () => screen.getByTestId('options-back');

  it('pressed again after the back control, it shows the columns again', async () => {
    const user = userEvent.setup();
    await mount(creation());
    await user.click(screen.getByTestId('grid-add-column'));
    await screen.findByTestId('options-new-field');
    await user.click(back());
    expect(screen.getByTestId('options-menu')).toBeInTheDocument();
    await user.click(screen.getByTestId('grid-add-column'));
    expect(await screen.findByTestId('options-new-field')).toBeInTheDocument();
    // The keyboard goes on inside the panel.
    await waitFor(() => expect(screen.getByTestId('view-settings-content').contains(document.activeElement)).toBe(true));
  });

  it('pressed again over the form, it keeps what is filled in', async () => {
    const user = userEvent.setup();
    await mount(creation({ renderForm: () => <input data-testid="host-form" /> }));
    await user.click(screen.getByTestId('grid-add-column'));
    await user.click(await screen.findByTestId('options-new-field'));
    await user.type(screen.getByTestId('host-form'), 'Grade');
    await user.click(screen.getByTestId('grid-add-column'));
    expect(screen.getByTestId('host-form')).toHaveValue('Grade');
  });

  it('taken away by the host, the panel goes with it', async () => {
    const user = userEvent.setup();
    const drawn = await mount(creation());
    await user.click(screen.getByTestId('grid-add-column'));
    await screen.findByTestId('options-new-field');
    drawn.redraw(creation({ atTableEnd: false }));
    await waitFor(() => expect(screen.queryByTestId('grid-add-column')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('view-settings-content')).toBeNull());
  });

  it('is another list\'s to answer: the open panel of this one closes', async () => {
    const user = userEvent.setup();
    await mount(creation(), {}, 2);
    const [first, second] = screen.getAllByTestId('grid-add-column');
    await user.click(first);
    await screen.findByTestId('options-new-field');
    await pressDrawn(user, second);
    await waitFor(() => expect(screen.getAllByTestId('view-settings-content')).toHaveLength(1));
    expect(screen.getByTestId('options-new-field')).toBeInTheDocument();
  });
});

describe('objectstack#45521 — on a phone', () => {
  let narrow: boolean;
  const listeners = new Set<() => void>();
  const resize = (to: boolean) => act(() => {
    narrow = to;
    listeners.forEach((heard) => heard());
  });

  beforeEach(() => {
    narrow = true;
    listeners.clear();
    vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return narrow && query === '(max-width: 639.98px)';
      },
      media: query,
      addEventListener: (_type: string, heard: () => void) => listeners.add(heard),
      removeEventListener: (_type: string, heard: () => void) => listeners.delete(heard),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    })));
  });

  it('turned narrow with the panel open from the "+", nothing of it is left: the settings start on their first level, and wide again nothing opens', async () => {
    const user = userEvent.setup();
    narrow = false;
    await mount(creation(), { toolbarTrailing: () => <OpenSettings /> });
    await user.click(screen.getByTestId('grid-add-column'));
    await screen.findByTestId('options-new-field');
    resize(true);
    await waitFor(() => expect(screen.queryByTestId('grid-add-column')).toBeNull());
    await user.click(screen.getByTestId('open-settings'));
    expect(await screen.findByTestId('options-menu')).toBeInTheDocument();
    resize(false);
    await screen.findByTestId('grid-add-column');
    expect(screen.queryByTestId('view-settings-content')).toBeNull();
  });

  it('there is neither the "+" nor the row in "Add column"', async () => {
    const user = userEvent.setup();
    await mount(creation(), { toolbarTrailing: () => <OpenSettings /> });
    expect(screen.queryByTestId('grid-add-column')).toBeNull();
    await user.click(screen.getByTestId('open-settings'));
    await user.click(await screen.findByText('Add column'));
    expect(await screen.findByTestId('options-page-fields')).toBeInTheDocument();
    expect(screen.queryByTestId('options-new-field')).toBeNull();
  });
});

describe('objectstack#45521 — editing a column\'s field on a list', () => {
  const editing = (more: Partial<ListFieldEditing> = {}): ListFieldEditing => ({
    label: 'Edit field',
    note: 'For everyone',
    closeLabel: 'Close',
    offers: (name) => name === 'stage',
    onStart: () => true,
    renderForm: ({ field, close }) => <button type="button" onClick={close}>done with {field}</button>,
    ...more,
  });
  // The grid mounts the header menu around its table; the stand-in for it does the same.
  beforeEach(() => {
    ComponentRegistry.register('object-grid', () => (
      <GridHeaderMenuProvider value><SchemaRenderer schema={TABLE as never} /></GridHeaderMenuProvider>
    ));
  });
  const choose = async (user: ReturnType<typeof userEvent.setup>, column: RegExp) => {
    await user.click(screen.getByRole('columnheader', { name: column }));
    return screen.findByTestId('column-context-menu');
  };

  it('the column menu ends with it, and the host\'s form opens under the header; closed, the header has the focus', async () => {
    const user = userEvent.setup();
    await mount(undefined, { fieldEditing: editing() });
    expect(within(await choose(user, /Name/)).queryByTestId('column-menu-field')).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(within(await choose(user, /Stage/)).getByTestId('column-menu-field'));
    const panel = await screen.findByRole('dialog', { name: 'Edit field' });
    await user.click(within(panel).getByRole('button', { name: 'done with stage' }));
    await waitFor(() => expect(screen.queryByTestId('field-edit-panel')).toBeNull());
    await waitFor(() => expect(screen.getByRole('columnheader', { name: /Stage/ })).toHaveFocus());
  });

  it('opens nothing when the host does not enter its mode', async () => {
    const user = userEvent.setup();
    const onStart = vi.fn(() => false);
    await mount(undefined, { fieldEditing: editing({ onStart }) });
    await user.click(within(await choose(user, /Stage/)).getByTestId('column-menu-field'));
    await waitFor(() => expect(onStart).toHaveBeenCalled());
    expect(screen.queryByTestId('field-edit-panel')).toBeNull();
  });
});
