/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48012: a text field whose value domain is the country code takes
 * a select's operators and the host's registered text widget (its country
 * picker) as the value control. With none registered its options are drawn.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, fireEvent, cleanup, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import {
  FilterBuilder,
  narrowFilterValueToOptions,
  operatorsForField,
  type FilterBuilderRowGroup,
} from '../custom/filter-builder';

const COUNTRY = {
  value: 'country',
  label: 'Country',
  type: 'text',
  valueDomain: 'iso_3166_alpha2',
  options: [{ value: 'FR', label: 'France' }, { value: 'DE', label: 'Germany' }],
};
const NOTE = { value: 'note', label: 'Note', type: 'text' };

function StandIn({ field, value, onChange }: { field: { valueDomain?: string }; value: string; onChange: (v: unknown) => void }) {
  return (
    <button type="button" data-testid="country-picker" data-domain={field.valueDomain} onClick={() => onChange('DE')}>
      {value}
    </button>
  );
}
const register = () => ComponentRegistry.register('text', StandIn as never, { namespace: 'field' });

afterEach(() => {
  cleanup();
  ComponentRegistry.unregister('text', 'field');
});

function mount(field: string, operator: string, value: unknown) {
  const onChange = vi.fn();
  const group = { id: 'root', logic: 'and', conditions: [{ id: 'c1', field, operator, value }] } as FilterBuilderRowGroup;
  render(<FilterBuilder fields={[COUNTRY, NOTE]} value={group} onChange={onChange} />);
  return () => onChange.mock.calls[onChange.mock.calls.length - 1][0].conditions[0];
}

describe('a country code row', () => {
  it('takes the operators of a select; another text field keeps its own', () => {
    const ids = (field: typeof COUNTRY | typeof NOTE) => operatorsForField(field).map((op) => op.value);
    expect(ids(COUNTRY)).toEqual(operatorsForField({ type: 'select' }).map((op) => op.value));
    expect(ids(NOTE)).toContain('contains');
  });

  it('draws the registered picker and stores the code it answers', () => {
    register();
    const row = mount('country', 'equals', 'FR');
    const picker = screen.getByTestId('country-picker');
    expect(picker).toHaveTextContent('FR');
    expect(picker).toHaveAttribute('data-domain', 'iso_3166_alpha2');
    fireEvent.click(picker);
    expect(row().value).toBe('DE');
  });

  it('a list shows its members by name and takes the next one', () => {
    register();
    const row = mount('country', 'in', ['FR']);
    expect(screen.getByText('France')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('country-picker'));
    expect(row().value).toEqual(['FR', 'DE']);
  });

  it('a stored text search keeps its text box', () => {
    register();
    mount('country', 'contains', 'F');
    expect(screen.queryByTestId('country-picker')).toBeNull();
    expect(screen.getByDisplayValue('F')).toBeInTheDocument();
  });

  it('CONTROL: another text field is not drawn by the picker', () => {
    register();
    mount('note', 'equals', 'FR');
    expect(screen.queryByTestId('country-picker')).toBeNull();
    expect(screen.getByDisplayValue('FR')).toBeInTheDocument();
  });

  it('with no widget registered the row draws its options', () => {
    mount('country', 'equals', 'FR');
    expect(screen.getByText('France')).toBeInTheDocument();
  });

  it('a value carried over from another field is kept only when it is a listed country', () => {
    expect(narrowFilterValueToOptions('acme', COUNTRY, 'equals')).toBe('');
    expect(narrowFilterValueToOptions('FR', COUNTRY, 'equals')).toBe('FR');
  });
});
