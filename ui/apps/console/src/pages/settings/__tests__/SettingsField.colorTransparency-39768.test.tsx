/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39768: a color setting holds `#rgb`, `#rgba`, `#rrggbb` or
 * `#rrggbbaa`, and the native picker knows only `#rrggbb`. A color picked there
 * keeps the transparency of the stored one, as in the record form.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SettingsField } from '../SettingsField';
import type { Specifier } from '../types';

afterEach(cleanup);

const SPEC = { type: 'color', key: 'accent_color', label: 'Browser and sign-in colour' } as Specifier;

function colorRow(value: string) {
  const onChange = vi.fn();
  render(<SettingsField spec={SPEC} value={value} onChange={onChange} />);
  const [picker, hex] = screen.getAllByLabelText('Browser and sign-in colour') as HTMLInputElement[];
  return { onChange, picker: picker!, hex: hex! };
}

describe('the native picker of a color setting', () => {
  it.each([
    ['#123', '#112233'],
    ['#1234', '#112233'],
    ['#112233', '#112233'],
    ['#11223344', '#112233'],
    ['#AABBCCDD', '#aabbcc'],
    ['#12345', '#000000'],
    ['', '#000000'],
  ])('shows %j as %s, and opening or leaving it writes nothing', (value, shown) => {
    const { picker, hex, onChange } = colorRow(value);
    // The attribute, not `.value`: a DOM may read another form as black by itself.
    expect(picker.getAttribute('value')).toBe(shown);
    expect(hex.value).toBe(value);
    fireEvent.focus(picker);
    fireEvent.blur(picker);
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each([
    ['#123', '#ff0000'],
    ['#1234', '#ff000044'],
    ['#112233', '#ff0000'],
    ['#11223380', '#ff000080'],
    ['', '#ff0000'],
  ])('a color picked over %j writes %s: the transparency stays', (value, written) => {
    const { picker, onChange } = colorRow(value);
    fireEvent.change(picker, { target: { value: '#ff0000' } });
    expect(onChange.mock.calls).toEqual([[written]]);
  });
});
