/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/** The required-fields dialog asks for the parts an address must carry, and says which are blank under their inputs. */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { RequiredFieldsDialog } from '../RequiredFieldsDialog';

const ADDRESS = {
  name: 'ship_to', label: 'Ship to',
  def: { name: 'ship_to', type: 'address', label: 'Ship to', requiredParts: ['street', 'city'] },
};
/** By the part's own label: the dialog's wrapping label is part of every accessible name inside it. */
const partInput = (label: string) =>
  document.getElementById(screen.getByText(label, { selector: 'label' }).getAttribute('for')!) as HTMLInputElement;
const type = (label: string, text: string) => fireEvent.change(partInput(label), { target: { value: text } });
const partErrors = () => [...document.querySelectorAll('[data-address-part-error]')].map((el) => el.textContent);

describe('an address in the required-fields dialog', () => {
  it('is not sent until every listed part is filled', async () => {
    const onSubmit = vi.fn();
    render(<RequiredFieldsDialog open fields={[ADDRESS as any]} onCancel={() => {}} onSubmit={onSubmit} />);
    await screen.findByText('Street Address');
    expect(['Street Address', 'City', 'Country'].map((label) => partInput(label).getAttribute('aria-required'))).toEqual(['true', 'true', null]);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(partErrors()).toEqual(['Street Address is required', 'City is required']);

    type('Street Address', '1 Main St');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(partErrors()).toEqual(['City is required']);
    expect(document.querySelector('[data-required-fields-error]')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();

    type('City', 'Oslo');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ ship_to: { street: '1 Main St', city: 'Oslo' } }));
  });
});
