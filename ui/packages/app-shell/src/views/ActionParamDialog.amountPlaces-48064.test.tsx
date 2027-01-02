/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#48064 — an action's dialog refuses an amount with more decimal places than its currency has. */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
// Pay the source's dynamic imports at collection, never inside a case (`check:test-source-alias`).
import '@objectstack/metadata-core';
import '@object-ui/i18n/namespaces/studio';
import { I18nProvider } from '@object-ui/i18n';
import type { ActionParamDef } from '@object-ui/core';
import '@object-ui/fields';
import { ActionParamDialog } from './ActionParamDialog';

afterEach(() => cleanup());

const AMOUNT: ActionParamDef = {
  name: 'amount',
  label: 'Amount',
  type: 'currency',
  currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD' },
};

function openDialog(params: ActionParamDef[]) {
  const resolve = vi.fn();
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <ActionParamDialog state={{ open: true, params, resolve }} onOpenChange={() => {}} />
    </I18nProvider>,
  );
  return resolve;
}
const confirm = () => fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));

describe('an amount in an action dialog', () => {
  it('with too many decimal places is refused on its field, and sent once corrected', async () => {
    const resolve = openDialog([AMOUNT]);
    const input = (await screen.findByLabelText(/Amount/)) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '10.999' } });
    fireEvent.blur(input);
    confirm();
    await waitFor(() => expect(screen.getAllByText('Decimal places allowed in Amount: 2')).toHaveLength(1));
    expect(resolve).not.toHaveBeenCalled();
    expect(input.value).toBe('10.999');
    fireEvent.change(input, { target: { value: '10.99' } });
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ amount: 10.99 }));
  });

  it('with more decimals is sent where its field declares them meant (objectstack#48129)', async () => {
    const resolve = openDialog([{ ...AMOUNT, currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'USD', maxDecimals: 'any' } }]);
    fireEvent.change(await screen.findByLabelText(/Amount/), { target: { value: '0.0125' } });
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ amount: 0.0125 }));
  });

  it('that the dialog opened with is not the person\'s to correct', async () => {
    const resolve = openDialog([{ ...AMOUNT, defaultValue: 10.999 }]);
    await screen.findByLabelText(/Amount/);
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ amount: 10.999 }));
  });

  it('that is no longer asked for holds up nothing and is not sent (objectstack#47671)', async () => {
    const resolve = openDialog([
      { name: 'reason', label: 'Reason', type: 'text' },
      { ...AMOUNT, visibleWhen: "record.reason == 'refund'" },
    ]);
    fireEvent.change(await screen.findByLabelText(/Reason/), { target: { value: 'refund' } });
    fireEvent.change(await screen.findByLabelText(/Amount/), { target: { value: '10.999' } });
    confirm();
    await waitFor(() => expect(screen.getAllByText('Decimal places allowed in Amount: 2')).toHaveLength(1));
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'other' } });
    await waitFor(() => expect(screen.queryByLabelText(/Amount/)).toBeNull());
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ reason: 'other' }));
  });
});
