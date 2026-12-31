/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** objectstack#47471 — a wrong phone number in an action's dialog is marked on its field before anything runs. */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import type { ActionParamDef } from '@object-ui/core';
import '@object-ui/fields';
import { ActionParamDialog } from './ActionParamDialog';

afterEach(() => cleanup());

const PHONE = 'Enter a phone number of at least 5 characters, using only digits, spaces and + ( ) - .';
const TEL: ActionParamDef = { name: 'tel', label: 'Tel', type: 'phone' };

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

describe('a phone number in an action dialog', () => {
  it('is refused on its field, and sent once it has the shape', async () => {
    const resolve = openDialog([TEL]);
    const input = await screen.findByLabelText(/Tel/);
    fireEvent.change(input, { target: { value: 'abc' } });
    confirm();
    expect(await screen.findByText(PHONE)).toBeInTheDocument();
    expect(resolve).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '555 0100' } });
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ tel: '555 0100' }));
  });

  it('does not stop the dialog when it is a carried-over value the user cannot change', async () => {
    const resolve = openDialog([{ ...TEL, carryOver: true, defaultValue: 'abc' }]);
    await screen.findByRole('button', { name: 'Confirm' });
    confirm();
    await waitFor(() => expect(resolve).toHaveBeenCalledWith({ tel: 'abc' }));
  });
});
