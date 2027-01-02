/**
 * objectstack#48064 — a timesheet refuses an amount with more decimal places
 * than its currency has: in a new row's values, and in a day's cell.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectTimesheet } from '../ObjectTimesheet';

afterEach(cleanup);

const USD = { currencyMode: 'fixed', defaultCurrency: 'USD' };
const objectSchema = {
  name: 'expense',
  fields: {
    rate: { name: 'rate', type: 'currency', label: 'Rate', currencyConfig: USD },
    spent_on: { name: 'spent_on', type: 'date', label: 'Date' },
    amount: { name: 'amount', type: 'currency', label: 'Amount', currencyConfig: USD },
  },
};
const view = {
  type: 'object-timesheet' as const,
  objectName: 'expense',
  timesheet: { rowFields: ['rate'], dateField: 'spent_on', valueField: 'amount' },
};

function open(rows: Record<string, unknown>[]) {
  const ds = {
    getObjectSchema: vi.fn(async () => objectSchema),
    find: vi.fn(async () => ({ data: rows.map((r) => ({ ...r })), total: rows.length })),
    create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 'n1', ...data })),
    update: vi.fn(async (_object: string, id: string, data: Record<string, unknown>) => ({ id, ...data })),
    delete: vi.fn(),
  };
  render(<ObjectTimesheet schema={view} dataSource={ds as any} initialDate={new Date(2026, 10, 18)} />);
  return ds;
}

describe('an amount in a timesheet', () => {
  it('with too many decimal places adds no row, and adds one once corrected', async () => {
    open([]);
    await screen.findByTestId('timesheet-empty');
    fireEvent.click(screen.getByTestId('timesheet-add-row'));
    const dialog = await screen.findByTestId('timesheet-add-row-dialog');
    const box = dialog.querySelector('input[type="number"]') as HTMLInputElement;
    fireEvent.change(box, { target: { value: '10.999' } });
    fireEvent.blur(box);
    fireEvent.click(within(dialog).getByTestId('timesheet-add-row-confirm'));
    expect(screen.getByTestId('timesheet-add-row-dialog')).toBeTruthy();
    expect(within(dialog).getAllByText('Decimal places allowed in Rate: 2')).toHaveLength(1);
    expect(box.value).toBe('10.999');
    fireEvent.change(box, { target: { value: '10.99' } });
    fireEvent.click(within(dialog).getByTestId('timesheet-add-row-confirm'));
    await waitFor(() => expect(screen.getAllByTestId('timesheet-row')).toHaveLength(1));
  });

  it('with too many decimal places is not written from a cell', async () => {
    const ds = open([{ id: 'r1', rate: 5, spent_on: '2026-11-16', amount: 2 }]);
    await waitFor(() => expect(screen.getAllByTestId('timesheet-row')).toHaveLength(1));
    const monday = screen.getAllByTestId('timesheet-cell')[1] as HTMLInputElement;
    fireEvent.change(monday, { target: { value: '10.999' } });
    fireEvent.blur(monday);
    await waitFor(() => expect(screen.getByTestId('timesheet-cell-error').textContent).toBe('Decimal places allowed in Amount: 2'));
    expect(ds.update).not.toHaveBeenCalled();
    expect(monday.value).toBe('10.999');
    fireEvent.change(monday, { target: { value: '10.99' } });
    fireEvent.blur(monday);
    await waitFor(() => expect(ds.update).toHaveBeenCalledWith('expense', 'r1', { amount: 10.99 }));
  });
});
