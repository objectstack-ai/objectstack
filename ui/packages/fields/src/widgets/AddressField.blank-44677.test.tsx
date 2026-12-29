/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An address whose last filled part is cleared is written as `null`, not as an
 * object of blank strings (objectstack#44677). `null` is what every `required`
 * check reads as empty; `{ street: '' }` passed for a value, so a required
 * address could be saved with nothing in it.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { AddressField, type AddressValue } from './AddressField';

const field = { name: 'ship_to', type: 'address' } as any;

/** What the widget writes when `label`'s input changes from `value` to `text`. */
function writeAfter(value: AddressValue | null, label: string, text: string): unknown {
  const onChange = vi.fn();
  render(<AddressField value={value} onChange={onChange} field={field} />);
  fireEvent.change(screen.getByLabelText(label), { target: { value: text } });
  expect(onChange).toHaveBeenCalledTimes(1);
  return onChange.mock.calls[0][0];
}

describe('AddressField: an address with no filled part', () => {
  it('writes null when the only filled part is cleared', () => {
    expect(writeAfter({ street: '1 Main St' }, 'Street Address', '')).toBeNull();
  });

  it('writes null when the other parts are blank strings or spaces', () => {
    expect(writeAfter({ street: '1 Main St', city: '', state: ' ' }, 'Street Address', '')).toBeNull();
  });

  it('keeps the address while another part is filled', () => {
    expect(writeAfter({ street: '1 Main St', city: 'Oslo' }, 'Street Address', '')).toEqual({ street: '', city: 'Oslo' });
  });

  it('keeps a part the form has no input for', () => {
    expect(writeAfter({ street: '1 Main St', countryCode: 'NO' }, 'Street Address', '')).toEqual({ street: '', countryCode: 'NO' });
  });

  it('starts a new address from null', () => {
    expect(writeAfter(null, 'City', 'Oslo')).toEqual({ city: 'Oslo' });
  });
});
