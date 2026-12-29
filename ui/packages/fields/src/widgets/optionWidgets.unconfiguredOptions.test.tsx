/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An option widget with NO authored `options` keeps the value it was given
 * (objectui#4220).
 *
 * The four fixed-option widgets each end their cascade resolution with a
 * "clear what is no longer offered" effect (ADR-0058 / #2715). It ran against
 * the RESOLVED set without asking why that set was empty, and the two causes
 * are opposites:
 *
 *  - the list cascaded down to zero — a real decision, and clearing is the
 *    documented behaviour;
 *  - the field declares no `options` at all — no decision was made anywhere,
 *    and the widget's own next branch renders `OptionsEmptyState`, i.e. it
 *    tells the user there is nothing to pick. Clearing here deletes the stored
 *    value of a field the user was shown nothing but a hint for, on MOUNT,
 *    without a single interaction.
 *
 * Measured on two live hosts, both of which mount these widgets outside a form:
 * the grid's inline cell editor (`FieldEditWidget`, since #2942) and — since
 * #4220 — the detail page's inline editor, which stages every `onChange` into
 * the record draft the moment a section enters edit mode. An options-less
 * `checkboxes` there wiped its array as soon as the user started editing any
 * OTHER field in the same section, and the save bar wrote the empty array back.
 *
 * The prune now requires an authored list to prune against. The cascade itself
 * is untouched — the controls below still clear a value the configured list no
 * longer offers.
 */

import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SelectField } from './SelectField';
import { MultiSelectField } from './MultiSelectField';
import { CheckboxesField } from './CheckboxesField';
import { RadioField } from './RadioField';

const OPTIONS = [
  { label: 'Alpha', value: 'alpha' },
  { label: 'Zeta', value: 'zeta', visibleWhen: "record.tier == 'gold'" },
];
/** Removed while records held it, and removed outright. */
const REMOVED = [{ label: 'Alpha', value: 'alpha' }, { label: 'Old', value: 'old', visibleWhen: { dialect: 'cel', source: 'false' } }];

describe('option widgets — an unconfigured list never deletes the stored value (#4220)', () => {
  it('MultiSelectField keeps its array and shows the unfillable state', () => {
    const onChange = vi.fn();
    render(
      <MultiSelectField
        value={['alpha', 'beta']}
        onChange={onChange}
        field={{ name: 'topics', type: 'multiselect' } as any}
      />,
    );
    expect(screen.getByTestId('multiselect-empty-topics')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('CheckboxesField keeps its array and shows the unfillable state', () => {
    const onChange = vi.fn();
    render(
      <CheckboxesField
        value={['alpha', 'beta']}
        onChange={onChange}
        field={{ name: 'perks', type: 'checkboxes' } as any}
      />,
    );
    expect(screen.getByTestId('checkboxes-empty-perks')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('RadioField keeps its value and shows the unfillable state', () => {
    const onChange = vi.fn();
    render(
      <RadioField
        value="alpha"
        onChange={onChange}
        field={{ name: 'tier', type: 'radio' } as any}
      />,
    );
    expect(screen.getByTestId('radio-empty-tier')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('SelectField keeps its value and shows the unfillable state', () => {
    const onChange = vi.fn();
    render(
      <SelectField
        value="alpha"
        onChange={onChange}
        field={{ name: 'stage', type: 'select' } as any}
      />,
    );
    expect(screen.getByTestId('select-empty-stage')).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('controls — a CONFIGURED list still cascade-clears what it no longer offers', () => {
  it('MultiSelectField drops the unoffered element, keeps the offered one', () => {
    const onChange = vi.fn();
    render(
      <MultiSelectField
        value={['alpha', 'zeta']}
        onChange={onChange}
        dependentValues={{ tier: 'basic' }}
        field={{ name: 'topics', type: 'multiselect', options: OPTIONS } as any}
      />,
    );
    expect(onChange).toHaveBeenCalledWith(['alpha']);
  });

  it('CheckboxesField drops the unoffered element, keeps the offered one', () => {
    const onChange = vi.fn();
    render(
      <CheckboxesField
        value={['alpha', 'zeta']}
        onChange={onChange}
        dependentValues={{ tier: 'basic' }}
        field={{ name: 'perks', type: 'checkboxes', options: OPTIONS } as any}
      />,
    );
    expect(onChange).toHaveBeenCalledWith(['alpha']);
  });

  it('RadioField clears a value the configured list does not offer', () => {
    const onChange = vi.fn();
    render(
      <RadioField
        value="zeta"
        onChange={onChange}
        dependentValues={{ tier: 'basic' }}
        field={{ name: 'tier', type: 'radio', options: OPTIONS } as any}
      />,
    );
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('SelectField clears a value the configured list does not offer', () => {
    const onChange = vi.fn();
    render(
      <SelectField
        value="zeta"
        onChange={onChange}
        dependentValues={{ tier: 'basic' }}
        field={{ name: 'stage', type: 'select', options: OPTIONS } as any}
      />,
    );
    expect(onChange).toHaveBeenCalledWith(null);
  });
});

describe('an option an administrator removed keeps the value of a record that holds it (objectstack#45521)', () => {
  const select = (field: object) => ({ name: 'stage', options: REMOVED, ...field }) as any;

  it.each([['old', 'Old'], ['gone', 'gone']])('SelectField shows %s as "%s", and never offers it', async (value, shown) => {
    const onChange = vi.fn();
    render(<SelectField value={value} onChange={onChange} field={select({ type: 'select' })} />);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('combobox')).toHaveTextContent(shown);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByRole('option', { name: shown })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('option', { name: 'Alpha' })).not.toHaveAttribute('aria-disabled');
  });

  it('RadioField shows it chosen, and never offers it', () => {
    const onChange = vi.fn();
    render(<RadioField value="old" onChange={onChange} field={select({ type: 'radio' })} />);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: 'Old' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Old' })).toBeDisabled();
  });

  it('MultiSelectField and CheckboxesField show it chosen, and leave it out of the next choice', () => {
    for (const [Widget, type, role] of [[MultiSelectField, 'multiselect', 'button'], [CheckboxesField, 'checkboxes', 'checkbox']] as const) {
      const onChange = vi.fn();
      render(<Widget value={['old']} onChange={onChange} field={select({ type })} />);
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByRole(role, { name: 'Old' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole(role, { name: 'Alpha' }));
      expect(onChange).toHaveBeenCalledWith(['alpha']);
      cleanup();
    }
  });
});
