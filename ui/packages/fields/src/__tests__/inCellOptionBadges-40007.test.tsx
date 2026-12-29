/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40007 — the in-place option list draws each option as the read
 * face's coloured badge (`OptionBadge`), with the check last on a selected
 * row; a multiple list opens with the chosen options first, in an order a
 * toggle does not change; and `radio` / `checkboxes` edited in place draw the
 * same list (their form faces are unchanged).
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SelectCellRenderer, OptionBadge, getBadgeColorClasses } from '../index';
import { InCellOptionList } from '../widgets/InCellOptionList';
import { SelectField } from '../widgets/SelectField';
import { MultiSelectField } from '../widgets/MultiSelectField';
import { TagsField } from '../widgets/TagsField';
import { RadioField } from '../widgets/RadioField';
import { CheckboxesField } from '../widgets/CheckboxesField';
import { FieldEditWidget } from '../FieldEditWidget';

afterEach(() => cleanup());

type Field = React.ComponentProps<typeof SelectField>['field'];

const OPTIONS = [
  { value: 'o1', label: 'One', color: 'red' },
  { value: 'o2', label: 'Two', color: '#1e8449' },
  { value: 'o3', label: 'Three' },
  { value: 'o4', label: 'Four', color: 'blue' },
  { value: 'o5', label: 'Five', color: 'green' },
  { value: 'o6', label: 'Six' },
];

const field = (type: string, extra: Record<string, unknown> = {}) =>
  ({ name: 'f', type, options: OPTIONS, ...extra }) as unknown as Field;

/** The option rows' values, in drawn order. */
const rowValues = () =>
  screen.getAllByRole('option').map((row) => row.getAttribute('data-testid')!.replace('in-cell-option-', ''));

/** The badge a row (or a read cell) draws. */
const badgeIn = (el: HTMLElement) => el.querySelector<HTMLElement>('[data-select-badge]')!;

describe('InCellOptionList rows (objectstack#40007)', () => {
  it('passes each option colour through to its badge; no colour is the neutral badge', () => {
    render(
      <InCellOptionList
        options={OPTIONS.map(({ value, label, color }) => ({ value, label, color }))}
        selected={[]}
        multiple={false}
        onPick={() => {}}
      />,
    );
    expect(badgeIn(screen.getByTestId('in-cell-option-o1')).className).toContain(getBadgeColorClasses('red'));
    // An explicit hex is drawn as declared, through its custom properties.
    const hex = badgeIn(screen.getByTestId('in-cell-option-o2'));
    expect(hex.style.getPropertyValue('--os-badge-bg')).not.toBe('');
    expect(badgeIn(screen.getByTestId('in-cell-option-o3')).className).toContain(getBadgeColorClasses(undefined));
  });

  it('draws the check last, on a selected row only, with no leading icon', () => {
    render(
      <InCellOptionList
        options={OPTIONS.map(({ value, label, color }) => ({ value, label, color }))}
        selected={['o2']}
        multiple
        onPick={() => {}}
      />,
    );
    for (const row of screen.getAllByRole('option')) {
      // The badge is the row's first element: no icon column before it.
      expect(row.firstElementChild?.hasAttribute('data-select-badge')).toBe(true);
      const check = row.lastElementChild as SVGElement;
      expect(check.getAttribute('data-slot')).toBe('in-cell-option-check');
      expect(check.getAttribute('class')).toContain('ms-auto');
      const selected = row.getAttribute('aria-selected') === 'true';
      expect(check.getAttribute('class')!.split(' ').includes('invisible')).toBe(!selected);
    }
  });

  it('a multiple list opens with the chosen options first, then a separator, and a toggle moves no row', () => {
    function Host() {
      const [value, setValue] = React.useState<string[]>(['o2', 'o5']);
      return <MultiSelectField field={field('multiselect')} value={value} onChange={setValue} inCell />;
    }
    const { unmount } = render(<Host />);
    expect(rowValues()).toEqual(['o2', 'o5', 'o1', 'o3', 'o4', 'o6']);
    const list = screen.getByRole('listbox');
    const separator = list.querySelector('[data-slot="in-cell-options-separator"]')!;
    expect(separator).not.toBeNull();
    // Between the chosen options and the rest.
    expect(separator.previousElementSibling?.getAttribute('data-testid')).toBe('in-cell-option-o5');
    expect(separator.nextElementSibling?.getAttribute('data-testid')).toBe('in-cell-option-o1');

    fireEvent.click(screen.getByTestId('in-cell-option-o3'));
    fireEvent.click(screen.getByTestId('in-cell-option-o2'));
    expect(screen.getByTestId('in-cell-option-o3').getAttribute('aria-selected')).toBe('true');
    expect(screen.getByTestId('in-cell-option-o2').getAttribute('aria-selected')).toBe('false');
    expect(rowValues()).toEqual(['o2', 'o5', 'o1', 'o3', 'o4', 'o6']);

    // Reopened, the order is taken again from the value it opens on.
    unmount();
    render(<MultiSelectField field={field('multiselect')} value={['o3', 'o5']} onChange={() => {}} inCell />);
    expect(rowValues()).toEqual(['o3', 'o5', 'o1', 'o2', 'o4', 'o6']);
  });

  it('a single list keeps the declared order and starts on the current value', () => {
    render(<SelectField field={field('select')} value="o4" onChange={() => {}} inCell />);
    expect(rowValues()).toEqual(['o1', 'o2', 'o3', 'o4', 'o5', 'o6']);
    expect(screen.getByRole('listbox').querySelector('[data-slot="in-cell-options-separator"]')).toBeNull();
    expect(screen.getByTestId('in-cell-option-o4').getAttribute('data-active')).toBe('true');
  });

  it('the search box is a borderless row with a leading search icon', () => {
    render(<SelectField field={field('select')} value={null} onChange={() => {}} inCell />);
    const box = screen.getByRole('combobox');
    for (const cls of ['h-8', 'border-0', 'border-b', 'rounded-none', 'bg-transparent']) {
      expect(box.className.split(' ')).toContain(cls);
    }
    expect(box.parentElement!.querySelector('svg')).not.toBeNull();
  });

  it('tags: the Add row draws the typed text as a neutral badge after its plus icon', () => {
    render(<TagsField field={{ name: 'labels', type: 'tags' } as unknown as Field} value={['a']} onChange={() => {}} inCell />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'vip' } });
    const add = screen.getByTestId('in-cell-option-add');
    expect(add.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    const badge = badgeIn(add);
    expect(badge.textContent).toBe('vip');
    expect(badge.className).toContain(getBadgeColorClasses(undefined));
    expect(add.textContent).toBe('Add vip');
  });

  it('tags: a tag the field declares as an option draws that option\'s badge', () => {
    render(<TagsField field={field('tags')} value={['o1', 'loose']} onChange={() => {}} inCell />);
    const declared = badgeIn(screen.getByTestId('in-cell-option-o1'));
    expect(declared.className).toContain(getBadgeColorClasses('red'));
    expect(declared.textContent).toBe('One');
    expect(badgeIn(screen.getByTestId('in-cell-option-loose')).className).toContain(getBadgeColorClasses(undefined));
  });
});

describe('the read cell and the option row draw one badge (objectstack#40007)', () => {
  for (const option of OPTIONS) {
    it(`option ${option.value} (${option.color ?? 'no colour'})`, () => {
      const { container } = render(<SelectCellRenderer value={option.value} field={field('select') as any} />);
      const read = badgeIn(container as HTMLElement);
      cleanup();
      render(<SelectField field={field('select')} value={null} onChange={() => {}} inCell />);
      const row = badgeIn(screen.getByTestId(`in-cell-option-${option.value}`));
      expect(row.className).toBe(read.className);
      expect(row.getAttribute('style')).toBe(read.getAttribute('style'));
      expect(row.textContent).toBe(read.textContent);
    });
  }

  it('OptionBadge is the badge both draw', () => {
    const { container } = render(<OptionBadge label="Two" color="#1e8449" />);
    const own = badgeIn(container as HTMLElement);
    cleanup();
    const { container: cell } = render(<SelectCellRenderer value="o2" field={field('select') as any} />);
    expect(badgeIn(cell as HTMLElement).outerHTML).toBe(own.outerHTML);
  });
});

describe('radio and checkboxes edited in place (objectstack#40007)', () => {
  it('radio: the option list, one pick writes; the form face is unchanged', () => {
    const onChange = vi.fn();
    render(<RadioField field={field('radio')} value="o1" onChange={onChange} inCell />);
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBeNull();
    expect(screen.getByTestId('in-cell-option-o1').getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByTestId('in-cell-option-o3'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('o3');
    cleanup();
    render(<RadioField field={field('radio')} value="o1" onChange={() => {}} />);
    expect(screen.getByRole('radiogroup')).toBeInTheDocument();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('radio: Enter on the active row picks it and stays out of the host', () => {
    const onChange = vi.fn();
    const onHostKey = vi.fn();
    render(
      <div onKeyDown={(e) => onHostKey(e.key)}>
        <RadioField field={field('radio')} value="o2" onChange={onChange} inCell />
      </div>,
    );
    const box = screen.getByRole('combobox');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('o3');
    expect(onHostKey).not.toHaveBeenCalledWith('Enter');
  });

  it('checkboxes: the multiple list, toggles stage and the list stays; the form face is unchanged', () => {
    const onChange = vi.fn();
    render(<CheckboxesField field={field('checkboxes')} value={['o5']} onChange={onChange} inCell />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
    expect(rowValues()[0]).toBe('o5');
    fireEvent.click(screen.getByTestId('in-cell-option-o1'));
    expect(onChange).toHaveBeenLastCalledWith(['o5', 'o1']);
    fireEvent.click(screen.getByTestId('in-cell-option-o5'));
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    cleanup();
    render(<CheckboxesField field={field('checkboxes')} value={['o5']} onChange={() => {}} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(OPTIONS.length);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('FieldEditWidget hands inCell to radio and checkboxes', () => {
    render(<FieldEditWidget field={field('radio')} value="o1" onChange={() => {}} inCell />);
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(OPTIONS.length);
    cleanup();
    render(<FieldEditWidget field={field('checkboxes')} value={[]} onChange={() => {}} inCell />);
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true');
  });

  it('disabled keeps the form face', () => {
    render(<RadioField field={field('radio')} value="o1" onChange={() => {}} inCell disabled />);
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
