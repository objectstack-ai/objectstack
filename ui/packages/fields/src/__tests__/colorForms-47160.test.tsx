/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47160: a colour is `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`, and
 * the server takes all four. Both faces of the colour widget (the form's row
 * and the grid's cell editor) take the same four, and the native picker, which
 * has no transparency, neither drops nor changes a stored one.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Field } from '@object-ui/types';
import { ColorField } from '../widgets/ColorField';

const field = { name: 'c', type: 'color' } as unknown as Field;

function renderColor(value: string, inCell: boolean) {
  const onChange = vi.fn();
  const { container } = render(
    <form>
      <ColorField field={field} value={value} onChange={onChange} inCell={inCell} />
    </form>,
  );
  return {
    onChange,
    form: container.querySelector('form') as HTMLFormElement,
    text: container.querySelector('input[type="text"]') as HTMLInputElement,
    picker: container.querySelector('input[type="color"]') as HTMLInputElement,
  };
}

afterEach(cleanup);

describe.each([
  ['form', false],
  ['in-cell editor', true],
])('the colour widget in the %s', (_face, inCell) => {
  it.each(['#123', '#1234', '#112233', '#11223344', '#AbCdEf80', '#FFFF'])('takes %s, as the server does', (value) => {
    const { form, text } = renderColor(value, inCell);
    expect(text.value).toBe(value);
    expect(text.validity.patternMismatch).toBe(false);
    expect(form.checkValidity()).toBe(true);
  });

  it.each(['#12', '#12345', '#1234567', '#112233445', '112233', '#ggg', 'red'])('refuses %s', (value) => {
    const { form, text } = renderColor(value, inCell);
    expect(text.validity.patternMismatch).toBe(true);
    expect(form.checkValidity()).toBe(false);
  });

  // The picker takes six digits: another form is dropped or read as black,
  // by browser, so the widget hands it the six digits itself.
  it.each([
    ['#123', '#112233'],
    ['#1234', '#112233'],
    ['#112233', '#112233'],
    ['#11223344', '#112233'],
    ['#AABBCCDD', '#aabbcc'],
    ['#12345', '#000000'],
    ['', '#000000'],
  ])('shows %s in the picker as %s and writes nothing', (value, shown) => {
    const { picker, onChange } = renderColor(value, inCell);
    expect(picker.getAttribute('value')).toBe(shown);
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
  ])('a colour picked over %s writes %s: the transparency stays', (value, written) => {
    const { picker, onChange } = renderColor(value, inCell);
    fireEvent.change(picker, { target: { value: '#ff0000' } });
    expect(onChange.mock.calls).toEqual([[written]]);
  });
});

describe('the swatches of the in-cell editor', () => {
  it.each([
    ['#EF4444', 'ef4444', 'true'],
    ['#ef4444ff', 'ef4444', 'true'],
    ['#fff', 'ffffff', 'true'],
    ['#ef444480', 'ef4444', 'false'],
    ['#0000', '000000', 'false'],
  ])('for %s the swatch %s has aria-pressed %s', (value, swatch, pressed) => {
    renderColor(value, true);
    expect(screen.getByTestId(`color-swatch-${swatch}`).getAttribute('aria-pressed')).toBe(pressed);
  });
});
