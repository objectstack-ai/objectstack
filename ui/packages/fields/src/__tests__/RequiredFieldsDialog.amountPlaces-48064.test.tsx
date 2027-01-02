/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#48064 — the required-fields dialog refuses an amount with more decimal places than its currency has. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { RequiredFieldsDialog } from '../RequiredFieldsDialog';

afterEach(() => cleanup());

const amount = (config: Record<string, unknown>, record?: Record<string, unknown>) => ({
  name: 'amount',
  label: 'Amount',
  def: { name: 'amount', type: 'currency', label: 'Amount', currencyConfig: config },
  ...(record ? { record } : {}),
});
const USD = { currencyMode: 'fixed', defaultCurrency: 'USD' };
const BY_RECORD = { currencyMode: 'record', currencyField: 'code' };

function open(field: ReturnType<typeof amount>) {
  const onSubmit = vi.fn();
  render(<RequiredFieldsDialog open fields={[field]} onCancel={() => {}} onSubmit={onSubmit} />);
  const box = document.querySelector('input[type="number"]') as HTMLInputElement;
  return { onSubmit, box, save: () => fireEvent.click(screen.getByRole('button', { name: 'Save' })) };
}

describe('an amount in the required-fields dialog', () => {
  it('with too many decimal places is refused where it stands, and sent once corrected', async () => {
    const { onSubmit, box, save } = open(amount(USD));
    fireEvent.change(box, { target: { value: '10.999' } });
    fireEvent.blur(box);
    save();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText('Decimal places allowed in Amount: 2')).toHaveLength(1);
    expect(box.value).toBe('10.999');
    expect(box).toHaveAttribute('aria-invalid', 'true');

    fireEvent.change(box, { target: { value: '10.99' } });
    expect(screen.queryByText(/Decimal places allowed/)).toBeNull();
    save();
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ amount: 10.99 }));
  });

  it('is judged by the currency of its record, and not at all when the record names none', async () => {
    const yen = open(amount(BY_RECORD, { code: 'JPY' }));
    fireEvent.change(yen.box, { target: { value: '10.5' } });
    yen.save();
    expect(yen.onSubmit).not.toHaveBeenCalled();
    expect(screen.getAllByText('Amount must be a whole number')).toHaveLength(1);
    cleanup();

    const none = open(amount(BY_RECORD, { code: null }));
    fireEvent.change(none.box, { target: { value: '10.999' } });
    none.save();
    await waitFor(() => expect(none.onSubmit).toHaveBeenCalledWith({ amount: 10.999 }));
  });
});
