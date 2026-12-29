/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40330 — an unset colour setting draws an EMPTY swatch.
 *
 * A native colour input cannot hold "no value", so the row used to render
 * `#000000` for a setting nobody saved (Setup › Branding's browser colour),
 * which read as "the colour is black". The input keeps a value for its picker
 * to open on; its swatch is hidden while the setting is unset, and the hex box
 * beside it stays empty. A saved colour shows as before.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SettingsField } from '../SettingsField';
import type { Specifier } from '../types';

afterEach(cleanup);

const SPEC = { type: 'color', key: 'accent_color', label: 'Browser and sign-in colour' } as Specifier;

function controls(value: unknown) {
  render(<SettingsField spec={SPEC} value={value} onChange={() => {}} />);
  const [swatch, hex] = screen.getAllByLabelText('Browser and sign-in colour') as HTMLInputElement[];
  return { swatch: swatch!, hex: hex! };
}

describe('the colour row with no saved value (objectstack#40330)', () => {
  it.each([[undefined], [''], ['  ']])('value %j: the swatch is hidden and the hex box shows no colour', (value) => {
    const { swatch, hex } = controls(value);
    expect(swatch.type).toBe('color');
    expect(swatch).toHaveAttribute('data-unset');
    expect(swatch.className).toContain('[&::-webkit-color-swatch]:invisible');
    // The hex box echoes what is stored, blank included.
    expect(hex.value).toBe((value as string | undefined) ?? '');
  });

  it('CONTROL: a saved colour shows in the swatch and the hex box', () => {
    const { swatch, hex } = controls('#0ea5e9');
    expect(swatch).not.toHaveAttribute('data-unset');
    expect(swatch.className).not.toContain('color-swatch]:invisible');
    expect(swatch.value).toBe('#0ea5e9');
    expect(hex.value).toBe('#0ea5e9');
  });
});
