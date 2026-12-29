/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42896 — every field control a person types a datetime in shows
 * and reads the display zone's clock, "today" in a picker is the display zone's
 * today, and a clock already typed stays put when the zone arrives after it.
 *
 * The suite's viewer zone is UTC; the display zone is Asia/Shanghai.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { formatDateTime, setDisplayTimeZone } from '@object-ui/core';
import { DatePickerField, DateTimePickerField } from './date-picker/DatePickerField';
import { DateTimeField } from './DateTimeField';
import { GridDateCell } from './gridCellPanels';
import { fromDateTimeInputValue, toDateTimeInputValue } from './nativeDateValue';

const ZONE = 'Asia/Shanghai';
/** 00:30 on December 6th in Shanghai, still December 5th in UTC. */
const INSTANT = '2026-12-05T16:30:00.000Z';

type FieldDef = React.ComponentProps<typeof DateTimePickerField>['field'];
const FIELD = { name: 'due_date', type: 'datetime' } as FieldDef;
const DATE_FIELD = { name: 'day', type: 'date' } as FieldDef;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(INSTANT));
});
afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  vi.useRealTimers();
});

/** A host that keeps the value the way a form does, and shows what is stored. */
function Host({ face, initial = '', onStore }: {
  face: (value: string, onChange: (next: string) => void) => React.ReactNode;
  initial?: string;
  onStore?: (next: string) => void;
}) {
  const [value, setValue] = React.useState(initial);
  return (
    <>
      {face(value, (next) => {
        onStore?.(next);
        setValue(next);
      })}
      <output data-testid="stored">{value}</output>
    </>
  );
}

const stored = () => screen.getByTestId('stored').textContent;
const box = (c: HTMLElement) => c.querySelector('input') as HTMLInputElement;
const type = (input: HTMLInputElement, text: string) => {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
};

const picker = (value: string, onChange: (next: string) => void) => (
  <DateTimePickerField value={value} onChange={onChange} field={FIELD} />
);
const native = (value: string, onChange: (next: string) => void) => (
  <DateTimeField value={value} onChange={onChange} field={FIELD} />
);
/** The line-item grid's cell, wired as `GridField` wires it. */
const cell = (value: string, onChange: (next: string) => void) => (
  <GridDateCell
    kind="datetime"
    nativeValue={toDateTimeInputValue(value)}
    onNativeChange={(next) => onChange(fromDateTimeInputValue(next))}
  />
);

describe('typed and read on the display zone (objectstack#42896)', () => {
  it('the form picker: the time typed is the time every read face shows', () => {
    setDisplayTimeZone(ZONE);
    const { container } = render(<Host face={picker} />);
    type(box(container), '12/06/2026 12:30 AM');
    expect(stored()).toBe(INSTANT);
    expect(formatDateTime(stored()!, { locale: 'en-US' })).toBe('Dec 6, 2026, 12:30 AM');
    expect(box(container).value).toBe('12/06/2026, 12:30 AM');
  });

  it('the form picker opens a stored value on the same clock, and an untouched one is not written', () => {
    setDisplayTimeZone(ZONE);
    const onStore = vi.fn();
    const { container } = render(<Host face={picker} initial={INSTANT} onStore={onStore} />);
    expect(box(container).value).toBe('12/06/2026, 12:30 AM');
    fireEvent.blur(box(container));
    expect(onStore).not.toHaveBeenCalled();
  });

  it.each([['DateTimeField', native], ['GridDateCell', cell]] as const)('%s reads and writes it too', (_name, face) => {
    setDisplayTimeZone(ZONE);
    const { container } = render(<Host face={face} initial={INSTANT} />);
    expect(box(container).value).toBe('2026-12-06T00:30');
    fireEvent.change(box(container), { target: { value: '2026-12-07T09:00' } });
    expect(stored()).toBe('2026-12-07T01:00:00.000Z');
    expect(box(container).value).toBe('2026-12-07T09:00');
  });
});

describe('"today" in a picker is the display zone\'s (objectstack#42896)', () => {
  const pickToday = (container: HTMLElement) => {
    fireEvent.click(container.querySelector('[data-testid="date-picker-trigger"]')!);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
  };

  it('datetime: today at midnight, on December 6th', () => {
    setDisplayTimeZone(ZONE);
    const { container } = render(<Host face={picker} />);
    pickToday(container);
    expect(stored()).toBe('2026-12-05T16:00:00.000Z');
  });

  it('date: December 6th, and the calendar marks it', () => {
    setDisplayTimeZone(ZONE);
    const { container } = render(
      <Host face={(value, onChange) => <DatePickerField value={value} onChange={onChange} field={DATE_FIELD} />} />,
    );
    fireEvent.click(container.querySelector('[data-testid="date-picker-trigger"]')!);
    const marked = document.querySelector('[data-today="true"] button, td[data-today] button');
    expect(marked?.getAttribute('data-day')).toBe(new Date(2026, 11, 6).toLocaleDateString());
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(stored()).toBe('2026-12-06');
  });

  it('control: with no display zone it is the viewer\'s today, December 5th', () => {
    const { container } = render(<Host face={picker} />);
    pickToday(container);
    expect(stored()).toBe('2026-12-05T00:00:00.000Z');
  });

  it('the line-item cell', () => {
    setDisplayTimeZone(ZONE);
    const { container } = render(<Host face={cell} />);
    fireEvent.focus(box(container));
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(stored()).toBe('2026-12-05T16:00:00.000Z');
  });
});

describe('the zone arrives after the control is drawn (objectstack#42896)', () => {
  it.each([
    ['DateTimePickerField', picker, '12/06/2026 12:30 AM', '12/06/2026, 12:30 AM'],
    ['DateTimeField', native, '2026-12-06T00:30', '2026-12-06T00:30'],
    ['GridDateCell', cell, '2026-12-06T00:30', '2026-12-06T00:30'],
  ] as const)('%s: a clock already typed stays, and names the instant of the new zone', (_name, face, typed, shown) => {
    const { container, rerender } = render(<Host face={face} />);
    type(box(container), typed);
    expect(stored()).toBe('2026-12-06T00:30:00.000Z');
    act(() => {
      setDisplayTimeZone(ZONE);
      rerender(<Host face={face} />);
    });
    expect(box(container).value).toBe(shown);
    expect(stored()).toBe(INSTANT);
  });

  it('a value the record holds is an instant: drawn again, never written', () => {
    const onStore = vi.fn();
    const { container } = render(<Host face={picker} initial={INSTANT} onStore={onStore} />);
    expect(box(container).value).toBe('12/05/2026, 04:30 PM');
    act(() => setDisplayTimeZone(ZONE));
    expect(box(container).value).toBe('12/06/2026, 12:30 AM');
    expect(onStore).not.toHaveBeenCalled();
  });

  it('text still being typed over a stored value is kept', () => {
    const { container } = render(<Host face={picker} initial={INSTANT} />);
    fireEvent.change(box(container), { target: { value: '12/08/2026 9:0' } });
    act(() => setDisplayTimeZone(ZONE));
    expect(box(container).value).toBe('12/08/2026 9:0');
    type(box(container), '12/08/2026 9:00 AM');
    expect(stored()).toBe('2026-12-08T01:00:00.000Z');
  });

  it('a value replaced from outside after the typing is not the typed one, and is not rewritten', () => {
    const onStore = vi.fn();
    const face = (value: string) => <DateTimePickerField value={value} onChange={onStore} field={FIELD} />;
    const { container, rerender } = render(face(''));
    type(box(container), '12/06/2026 12:30 AM');
    expect(onStore).toHaveBeenCalledTimes(1);
    rerender(face('2026-12-20T10:00:00.000Z'));
    act(() => setDisplayTimeZone(ZONE));
    expect(onStore).toHaveBeenCalledTimes(1);
    expect(box(container).value).toBe('12/20/2026, 06:00 PM');
  });
});
