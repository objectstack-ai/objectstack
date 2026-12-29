/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line opens in a dialog over its document (objectstack#46173), in the record's
 * create dialog and on a page: lines are entered one after another in it, one
 * Save writes them, and every way out closes the line only.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, waitFor, fireEvent, cleanup, screen, within } from '@testing-library/react';
import React from 'react';
import { registerAllFields, useUploadingSignal } from '@object-ui/fields';
import { ComponentRegistry } from '@object-ui/core';
import { MePermissionsProvider } from '@object-ui/permissions';
import { MasterDetailForm } from './MasterDetailForm';
import { ModalForm } from './ModalForm';

registerAllFields();

const QUOTE = { name: 'quote', fields: { title: { type: 'text', label: 'Title' } } };
const LINE = {
  name: 'quote_line',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    days: { type: 'number', label: 'Days' },
    position: { type: 'number', label: 'Position' },
    quote: { type: 'master_detail', label: 'Quote', reference: 'quote' },
  },
};
const STORED = [
  { id: 'l1', name: 'One', days: 1, position: 0, quote: 'q1' },
  { id: 'l2', name: 'Two', days: 2, position: 4, quote: 'q1' },
];
// The grid leaves `days` out, so it offers the line's full form.
const DETAIL = { childObject: 'quote_line', relationshipField: 'quote', columns: [{ name: 'name' }], formFields: ['name', 'days'] };

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

interface Mounted { host?: 'page' | 'dialog'; stored?: object[]; detail?: object; child?: object; perms?: object }
const mount = ({ host = 'page', stored, detail, child = LINE, perms }: Mounted = {}) => {
  const batchTransaction = vi.fn(async (ops: any[]) => ({ results: ops.map((_, i) => ({ id: `r${i}` })) }));
  const onOpenChange = vi.fn();
  const ds: any = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'quote_line' ? child : QUOTE)),
    find: vi.fn(async () => ({ data: (stored ?? []).map((row) => ({ ...row })) })),
    findOne: vi.fn(async () => (stored ? { id: 'q1', title: 'First' } : null)),
    create: vi.fn(), update: vi.fn(), batchTransaction, onMutation: () => () => {},
  };
  const schema = {
    objectName: 'quote', fields: ['title'], onSuccess: vi.fn(),
    ...(stored ? { mode: 'edit', recordId: 'q1' } : { mode: 'create' }),
  };
  const details = [{ ...DETAIL, ...detail }];
  const form = host === 'page'
    ? <MasterDetailForm schema={{ ...schema, details } as any} dataSource={ds} />
    : <ModalForm schema={{ ...schema, title: 'New quote', open: true, onOpenChange, subforms: details } as any} dataSource={ds} />;
  render(perms ? <MePermissionsProvider initialPermissions={perms as any}>{form}</MePermissionsProvider> : form);
  const save = async () => {
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    return (batchTransaction.mock.calls[0][0] as Array<{ object: string; id?: string; data: Record<string, unknown> }>).filter((op) => op.object === 'quote_line');
  };
  return { save, onOpenChange, batchTransaction };
};

const line = () => screen.queryByTestId('md-row-form');
const field = (name: string) => line()?.querySelector(`[data-field="${name}"] input`) as HTMLInputElement | null;
const type = (name: string, value: string) => fireEvent.change(field(name)!, { target: { value } });
const press = (step: 'previous' | 'next' | 'add-another' | 'apply' | 'cancel') => fireEvent.click(screen.getByTestId(`md-row-${step}`));
const title = () => within(line()!).getByRole('heading').textContent;
const onRow = async (row: number, name: string) => {
  await waitFor(() => expect(title()).toMatch(new RegExp(`row ${row}$`)));
  await waitFor(() => expect(field('name')?.value).toBe(name));
};
const open = async (row: number) => fireEvent.click(await screen.findByTestId(`line-items-expand-${row}`));
const addFirst = async () => { fireEvent.click(await screen.findByTestId('line-items-add')); await open(0); };
const escape = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

describe.each(['dialog', 'page'] as const)('a line opens in a dialog over its document (objectstack#46173), in a %s', (host) => {
  it('three lines are entered without leaving it, and one Save writes them in their order', async () => {
    const { save } = mount({ host });
    await addFirst();
    await onRow(1, '');
    // The topmost layer takes the pointer; the page and the dialog under it do not.
    expect(getComputedStyle(line()!).pointerEvents).toBe('auto');
    type('name', 'Bolts');
    type('days', '3');
    press('add-another');
    await onRow(2, '');
    type('name', 'Nuts');
    press('add-another');
    await onRow(3, '');
    type('name', 'Washers');
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    expect((await save()).map((op) => [op.data.name, op.data.days ?? null, op.data.position])).toEqual([
      ['Bolts', 3, 0], ['Nuts', null, 1], ['Washers', null, 2],
    ]);
  });

  it('Escape closes the line only, and asks before it drops what was typed', async () => {
    const { onOpenChange } = mount({ host });
    await addFirst();
    await onRow(1, '');
    escape();
    await waitFor(() => expect(line()).toBeNull());
    await open(0);
    await onRow(1, '');
    type('name', 'Bolts');
    escape();
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(field('name')!.value).toBe('Bolts');
    escape();
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(line()).toBeNull());
    await open(0);
    await onRow(1, '');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('md-form-submit')).toBeTruthy();
  });
});

describe('the way on from an open line (objectstack#46173)', () => {
  it('Previous and Next apply what was changed and go to the neighbour; there is none before the first or after the last', async () => {
    const { save } = mount({ stored: STORED });
    await open(0);
    await onRow(1, 'One');
    expect((screen.getByTestId('md-row-previous') as HTMLButtonElement).disabled).toBe(true);
    type('days', '9');
    press('next');
    await onRow(2, 'Two');
    expect((screen.getByTestId('md-row-next') as HTMLButtonElement).disabled).toBe(true);
    press('previous');
    await onRow(1, 'One');
    expect(field('days')!.value).toBe('9');
    press('cancel');
    await waitFor(() => expect(line()).toBeNull());
    expect(await save()).toEqual([expect.objectContaining({ id: 'l1', data: { days: 9 } })]);
  });

  it('a line its form refuses stays open, and the next submit is an Apply again', async () => {
    mount();
    await addFirst();
    await onRow(1, '');
    type('days', '3');
    press('add-another');
    await waitFor(() => expect(field('name')!.getAttribute('aria-invalid')).toBe('true'));
    expect(title()).toMatch(/row 1$/);
    type('name', 'Nuts');
    fireEvent.submit(line()!.querySelector('form')!);
    await waitFor(() => expect(line()).toBeNull());
  });

  it('a new line nobody touched is dropped when it is left', async () => {
    const { save } = mount({ stored: STORED });
    await open(1);
    await onRow(2, 'Two');
    press('add-another');
    await onRow(3, '');
    press('previous');
    await onRow(2, 'Two');
    expect((screen.getByTestId('md-row-next') as HTMLButtonElement).disabled).toBe(true);
    press('add-another');
    await onRow(3, '');
    type('name', 'Three');
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    // Past the last stored place, which is not the number of lines.
    expect((await save()).map((op) => [op.data.name, op.data.position])).toEqual([['Three', 5]]);
  });

  it('offers no other line where the collection takes none', async () => {
    mount({ stored: STORED, detail: { maxRows: 2 } });
    await open(0);
    await onRow(1, 'One');
    expect(screen.queryByTestId('md-row-add-another')).toBeNull();
    expect(screen.getByTestId('md-row-apply')).toBeTruthy();
  });

  it('gives the focus back to the button of the line it was left on', async () => {
    mount({ stored: STORED });
    await open(0);
    await onRow(1, 'One');
    await waitFor(() => expect(document.activeElement).toBe(field('name')));
    press('next');
    await onRow(2, 'Two');
    await waitFor(() => expect(document.activeElement).toBe(field('name')));
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    await waitFor(() => expect(document.activeElement?.getAttribute('data-testid')).toBe('line-items-expand-1'));
  });

  it('stays on a new line nobody touched when another is asked for, also where nothing is required', async () => {
    const child = { ...LINE, fields: { ...LINE.fields, name: { type: 'text', label: 'Name' } } };
    const { save } = mount({ child });
    await addFirst();
    await onRow(1, '');
    type('name', 'Bolts');
    press('add-another');
    await onRow(2, '');
    screen.getByTestId('md-row-cancel').focus();
    press('add-another');
    expect(title()).toMatch(/row 2$/);
    await waitFor(() => expect(document.activeElement).toBe(field('name')));
    type('name', 'Nuts');
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    expect((await save()).map((op) => op.data.name)).toEqual(['Bolts', 'Nuts']);
  });

  it('a line is applied once, however often its button is pressed while it is checked', async () => {
    const { save } = mount();
    await addFirst();
    await onRow(1, '');
    type('name', 'Bolts');
    press('add-another');
    press('add-another');
    await onRow(2, '');
    type('name', 'Nuts');
    press('apply');
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    expect(screen.queryByTestId('line-items-expand-2')).toBeNull();
    expect((await save()).map((op) => op.data.name)).toEqual(['Bolts', 'Nuts']);
  });

  it('counts the place of the next line from the one just applied', async () => {
    const { save } = mount({ detail: { formFields: ['name', 'position'] } });
    await addFirst();
    await onRow(1, '');
    type('name', 'Bolts');
    type('position', '50');
    press('add-another');
    await onRow(2, '');
    expect(field('position')!.value).toBe('51');
    type('name', 'Nuts');
    press('apply');
    await waitFor(() => expect(line()).toBeNull());
    expect((await save()).map((op) => op.data.position)).toEqual([50, 51]);
  });

  it('Ctrl+Enter applies the line and does not save the document', async () => {
    const { save } = mount({ stored: STORED });
    await open(0);
    await onRow(1, 'One');
    type('days', '9');
    fireEvent.keyDown(field('days')!, { key: 'Enter', ctrlKey: true });
    await waitFor(() => expect(line()).toBeNull());
    expect(await save()).toEqual([expect.objectContaining({ id: 'l1', data: { days: 9 } })]);
  });

  it('offers no other line to a person who may not create one', async () => {
    const rights = { allowRead: true, allowEdit: true, allowDelete: true };
    mount({ stored: STORED, perms: { authenticated: true, userId: 'u1', positions: [], fields: {}, objects: { quote: { ...rights, allowCreate: true }, quote_line: { ...rights, allowCreate: false } } } });
    await open(0);
    await onRow(1, 'One');
    expect(screen.queryByTestId('md-row-add-another')).toBeNull();
    expect((screen.getByTestId('md-row-next') as HTMLButtonElement).disabled).toBe(false);
  });

  it('no way out takes a new line away while the document is being saved', async () => {
    let saved!: (value: unknown) => void;
    const { batchTransaction } = mount({ stored: STORED });
    batchTransaction.mockImplementationOnce(() => new Promise((resolve) => { saved = resolve as typeof saved; }));
    fireEvent.click(await screen.findByTestId('line-items-add'));
    await open(2);
    await onRow(3, '');
    fireEvent.change(document.querySelector('[data-field="title"] input')!, { target: { value: 'Second' } });
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByTestId('md-row-cancel') as HTMLButtonElement).disabled).toBe(true));
    escape();
    fireEvent.click(within(line()!).getByRole('button', { name: 'Close' }));
    expect(title()).toMatch(/row 3$/);
    saved({ results: [{ id: 'q1' }] });
  });

  it('while a file goes up nothing applies or moves on, and leaving asks first', async () => {
    const Uploading = () => {
      const [up, setUp] = React.useState(false);
      useUploadingSignal(up);
      return <button type="button" onClick={() => setUp(!up)}>file</button>;
    };
    ComponentRegistry.register('file', Uploading as any, { namespace: 'field' });
    try {
      const child = { ...LINE, fields: { ...LINE.fields, sheet: { type: 'file', label: 'Sheet' } } };
      mount({ stored: STORED, child, detail: { formFields: ['name', 'sheet'] } });
      await open(0);
      await onRow(1, 'One');
      const file = await screen.findByRole('button', { name: 'file' });
      fireEvent.click(file);
      const held = () => ['next', 'add-another', 'apply'].map((step) => (screen.getByTestId(`md-row-${step}`) as HTMLButtonElement).disabled);
      await waitFor(() => expect(held()).toEqual([true, true, true]));
      escape();
      fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
      fireEvent.click(file);
      await waitFor(() => expect(held()).toEqual([false, false, false]));
      escape();
      await waitFor(() => expect(line()).toBeNull());
    } finally {
      registerAllFields();
    }
  });
});
