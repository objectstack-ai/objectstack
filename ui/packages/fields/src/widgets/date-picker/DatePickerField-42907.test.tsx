/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42907 — the date picker in an action's param dialog.
 *
 * The calendar popover opened below the box, portaled, with nothing keeping
 * it off the dialog's footer: on a date param it covered the dialog's primary
 * button, which took a click elsewhere to reach. In a dialog the popover now
 * opens above the box, and it is collision-aware everywhere: kept off the
 * window's edges and flipped when the preferred side has no room.
 *
 * jsdom lays nothing out, so the placement is read from what the picker hands
 * the popover, not from where it lands.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const contentProps = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/components')>();
  const Real = actual.PopoverContent;
  const PopoverContent = React.forwardRef<HTMLDivElement, React.ComponentProps<typeof Real>>((props, ref) => {
    contentProps.push(props as Record<string, unknown>);
    return <Real ref={ref} {...props} />;
  });
  return { ...actual, PopoverContent };
});

import { DatePickerField } from './DatePickerField';

afterEach(() => {
  cleanup();
  contentProps.length = 0;
});

type Field = React.ComponentProps<typeof DatePickerField>['field'];
const FIELD = { name: 'through_date', type: 'date' } as Field;

const lastProps = () => contentProps[contentProps.length - 1];

describe('DatePickerField — the popover stays off a dialog footer (objectstack#42907)', () => {
  it('in a dialog the calendar opens above the box, collision-aware', () => {
    render(
      <div role="dialog" aria-label="Prepare invoice">
        <DatePickerField value="" onChange={() => {}} field={FIELD} />
        <button type="button">Prepare</button>
      </div>,
    );
    fireEvent.click(screen.getByTestId('date-picker-trigger'));
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    expect(lastProps()).toMatchObject({ side: 'top', avoidCollisions: true, collisionPadding: 8 });
  });

  it('a click in the box opens it the same way', () => {
    const { container } = render(
      <div role="alertdialog" aria-label="Confirm">
        <DatePickerField value="" onChange={() => {}} field={FIELD} />
      </div>,
    );
    fireEvent.click(container.querySelector('[data-slot="date-picker"] input') as HTMLInputElement);
    expect(lastProps()).toMatchObject({ side: 'top', avoidCollisions: true, collisionPadding: 8 });
  });

  it('outside a dialog it opens below, still collision-aware', () => {
    render(<DatePickerField value="" onChange={() => {}} field={FIELD} />);
    fireEvent.click(screen.getByTestId('date-picker-trigger'));
    expect(lastProps()).toMatchObject({ side: 'bottom', avoidCollisions: true, collisionPadding: 8 });
  });

  it('CONTROL: a day pick in a dialog still closes the popover', async () => {
    const onChange = vi.fn();
    render(
      <div role="dialog" aria-label="Prepare invoice">
        <DatePickerField value="2026-10-16" onChange={onChange} field={FIELD} />
      </div>,
    );
    fireEvent.click(screen.getByTestId('date-picker-trigger'));
    expect(screen.getAllByRole('dialog')).toHaveLength(2);
    const day = await waitFor(() => {
      const el = document.body.querySelector(`button[data-day="${new Date(2026, 9, 20).toLocaleDateString()}"]`);
      if (!el) throw new Error('calendar not open');
      return el as HTMLButtonElement;
    });
    act(() => {
      fireEvent.click(day);
    });
    expect(onChange).toHaveBeenCalledWith('2026-10-20');
    await waitFor(() => expect(document.body.querySelector('button[data-day]')).toBeNull());
  });
});
