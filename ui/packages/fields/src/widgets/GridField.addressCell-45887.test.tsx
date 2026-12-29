/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A line grid edits an address in a panel under its cell: the record form's
 * own inputs, one per part. The stored value stays an object, or `null`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import * as React from 'react';
import { I18nProvider, LocalizationProvider } from '@object-ui/i18n';
import { GridFieldWidget as GridField } from './grid-field/GridFieldWidget';

afterEach(() => cleanup());

const ADDRESS = { street: '1 Main St', city: 'Reno', state: 'NV', postalCode: '89501', country: 'US', countryCode: 'US' };
const COLUMNS = [
  { name: 'site', label: 'Site', type: 'text' },
  { name: 'addr', label: 'Address', type: 'text', required: true },
  { name: 'phone', label: 'Phone', type: 'text' },
];

function Host({ start, spy, def, ...grid }: {
  start: Record<string, unknown>[];
  spy?: (rows: any[]) => void;
  def?: Record<string, unknown>;
} & Record<string, unknown>) {
  const [rows, setRows] = React.useState<any[]>(start);
  const columnFields = React.useMemo(() => ({ addr: { type: 'address', label: 'Address', ...def } }), [def]);
  return (
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <LocalizationProvider value={{ locale: 'en-US' }}>
        <GridField
          {...grid}
          value={rows}
          onChange={(next: any) => { spy?.(next); setRows(next); }}
          field={{ columns: COLUMNS } as never}
          columnFields={columnFields}
        />
      </LocalizationProvider>
    </I18nProvider>
  );
}

const cell = (row = 0) => screen.getAllByRole('button', { name: 'Address' })[row];
const panel = () => screen.getByTestId('line-items-address-panel');
const part = (label: string) => within(panel()).getByLabelText(new RegExp(`^${label}`)) as HTMLInputElement;
const type = (label: string, value: string) => fireEvent.change(part(label), { target: { value } });

describe('the address cell of a line grid', () => {
  it('writes the parts as one object on Enter, to its own line only', () => {
    const spy = vi.fn();
    render(<Host start={[{ id: '1', site: 'A' }, { id: '2', site: 'B' }]} spy={spy} />);
    expect(cell(1).textContent).toBe('—');
    fireEvent.click(cell(1));
    type('Street', '1 Main St');
    type('City', 'Reno');
    expect(spy).not.toHaveBeenCalled();
    fireEvent.keyDown(part('City'), { key: 'Enter' });
    expect(screen.queryByTestId('line-items-address-panel')).toBeNull();
    const rows = spy.mock.lastCall![0];
    expect(rows[1].addr).toEqual({ street: '1 Main St', city: 'Reno' });
    expect(rows[0].addr).toBeUndefined();
    expect(cell(1).textContent).toBe('1 Main St, Reno');
  });

  it('the Enter that ends a composition does not close the panel', () => {
    const spy = vi.fn();
    render(<Host start={[{ id: '1' }]} spy={spy} />);
    fireEvent.click(cell());
    type('Street', 'x');
    fireEvent.keyDown(part('Street'), { key: 'Enter', isComposing: true });
    expect(panel()).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
  });

  it('keeps the parts it has no input for, and writes nothing when nothing changed or on Esc', () => {
    const spy = vi.fn();
    render(<Host start={[{ id: '1', addr: ADDRESS }]} spy={spy} />);
    fireEvent.click(cell());
    expect(part('Street').value).toBe('1 Main St');
    fireEvent.keyDown(part('Street'), { key: 'Enter' });
    expect(spy).not.toHaveBeenCalled();

    fireEvent.click(cell());
    type('City', 'Elko');
    fireEvent.keyDown(part('City'), { key: 'Escape' });
    expect(spy).not.toHaveBeenCalled();
    expect(cell().textContent).toContain('Reno');

    fireEvent.click(cell());
    type('City', 'Elko');
    fireEvent.keyDown(part('City'), { key: 'Enter' });
    expect(spy.mock.lastCall![0][0].addr).toEqual({ ...ADDRESS, city: 'Elko' });
  });

  it('an address emptied part by part is written as null', () => {
    const spy = vi.fn();
    render(<Host start={[{ id: '1', addr: { street: 'x' } }]} spy={spy} />);
    fireEvent.click(cell());
    type('Street', '');
    fireEvent.keyDown(part('Street'), { key: 'Enter' });
    expect(spy.mock.lastCall![0][0].addr).toBeNull();
  });

  it('Tab stays inside until the last part, then writes and moves to the next cell', () => {
    const spy = vi.fn();
    render(<Host start={[{ id: '1' }]} spy={spy} />);
    fireEvent.click(cell());
    type('Street', 'x');
    part('Street').focus();
    fireEvent.keyDown(part('Street'), { key: 'Tab' });
    expect(panel()).toBeTruthy();
    const last = within(panel()).getAllByRole('textbox').at(-1)!;
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(screen.queryByTestId('line-items-address-panel')).toBeNull();
    expect(spy.mock.lastCall![0][0].addr).toEqual({ street: 'x' });
    expect((document.activeElement as HTMLElement).getAttribute('data-cell')).toBe('0-2');
  });

  it('marks an empty required address on the cell, and names the required parts in the panel', () => {
    render(<Host start={[{ id: '1' }]} def={{ required: true, requiredParts: ['street', 'city'] }} />);
    expect(cell().getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(cell());
    expect(panel().querySelectorAll('[data-required-marker]')).toHaveLength(2);
  });

  it('Enter on an address that lacks a required part stays open and says which', () => {
    const spy = vi.fn();
    render(<Host start={[{ site: 'A' }]} spy={spy} newRowRequiredShown={false} def={{ requiredParts: ['street', 'city'] }} />);
    fireEvent.click(cell());
    type('Street', 'x');
    expect(panel().querySelector('[data-address-part-error]')).toBeNull();
    fireEvent.keyDown(part('Street'), { key: 'Enter' });
    expect(spy).not.toHaveBeenCalled();
    expect([...panel().querySelectorAll('[data-address-part-error]')].map((e) => e.getAttribute('data-address-part-error'))).toEqual(['city']);
    expect(document.activeElement).toBe(part('City'));
    type('City', 'Reno');
    expect(panel().querySelector('[data-address-part-error]')).toBeNull();
    fireEvent.keyDown(part('City'), { key: 'Enter' });
    expect(spy.mock.lastCall![0][0].addr).toEqual({ street: 'x', city: 'Reno' });
  });

  it('an address left without a required part marks its cell and names the part, on a new line too', () => {
    render(<Host start={[{ addr: { street: 'x' } }, { id: '2', addr: { street: 'x', city: 'y', zipCode: '1' } }]} newRowRequiredShown={false}
      def={{ requiredParts: ['street', 'city', 'postalCode'] }} />);
    expect(cell(0).getAttribute('aria-invalid')).toBe('true');
    expect(cell(0).closest('td')!.title).toBe('Address must include City, ZIP / Postal Code');
    expect(cell(1).getAttribute('aria-invalid')).toBeNull();
    fireEvent.click(cell(0));
    expect(panel().querySelectorAll('[data-address-part-error]')).toHaveLength(2);
  });

  it('a disabled grid opens no panel', () => {
    render(<Host start={[{ id: '1', addr: ADDRESS }]} disabled />);
    expect(screen.queryByRole('button', { name: 'Address' })).toBeNull();
    expect(screen.getByText(/1 Main St/)).toBeTruthy();
  });
});
