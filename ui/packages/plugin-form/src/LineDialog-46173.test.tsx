/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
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
import { registerAllFields } from '@object-ui/fields';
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

interface Mounted { host?: 'page' | 'dialog'; stored?: object[]; detail?: object }
const mount = ({ host = 'page', stored, detail }: Mounted = {}) => {
  const batchTransaction = vi.fn(async (ops: any[]) => ({ results: ops.map((_, i) => ({ id: `r${i}` })) }));
  const onOpenChange = vi.fn();
  const ds: any = {
    getObjectSchema: vi.fn(async (name: string) => (name === 'quote_line' ? LINE : QUOTE)),
    find: vi.fn(async () => ({ data: (stored ?? []).map((row) => ({ ...row })) })),
    findOne: vi.fn(async () => (stored ? { id: 'q1', title: 'First' } : null)),
    create: vi.fn(), update: vi.fn(), batchTransaction, onMutation: () => () => {},
  };
  const schema = {
    objectName: 'quote', fields: ['title'], onSuccess: vi.fn(),
    ...(stored ? { mode: 'edit', recordId: 'q1' } : { mode: 'create' }),
  };
  const details = [{ ...DETAIL, ...detail }];
  render(host === 'page'
    ? <MasterDetailForm schema={{ ...schema, details } as any} dataSource={ds} />
    : <ModalForm schema={{ ...schema, title: 'New quote', open: true, onOpenChange, subforms: details } as any} dataSource={ds} />);
  const save = async () => {
    fireEvent.click(screen.getByTestId('md-form-submit'));
    await waitFor(() => expect(batchTransaction).toHaveBeenCalledTimes(1));
    return (batchTransaction.mock.calls[0][0] as Array<{ object: string; id?: string; data: Record<string, unknown> }>).filter((op) => op.object === 'quote_line');
  };
  return { save, onOpenChange };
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
    press('add-another');
    // Not new from the dialog and not changed: nothing to apply, so it goes on.
    await onRow(2, '');
    press('add-another');
    await waitFor(() => expect(field('name')!.getAttribute('aria-invalid')).toBe('true'));
    expect(title()).toMatch(/row 2$/);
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
});
