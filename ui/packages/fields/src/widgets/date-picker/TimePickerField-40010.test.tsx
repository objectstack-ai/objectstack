/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40010 — the `time` field edits with the platform's own control:
 * a text box in the console locale's clock, a clock button opening the hour
 * and minute controls the `datetime` popover draws (`TimeColumns`), and in a
 * grid cell those controls drawn open under the box. The value written stays
 * `HH:mm`, or `HH:mm:ss` when the stored value had seconds.
 */

import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { TimePickerField } from './TimePickerField';
import { localeTimePattern, parseLocaleTimeText } from './localeDateText';

afterEach(() => cleanup());

type Field = React.ComponentProps<typeof TimePickerField>['field'];
const FIELD = { name: 'starts_at', type: 'time' } as Field;

function inSession(language: string, node: React.ReactNode) {
  return (
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      {node}
    </I18nProvider>
  );
}

const box = (container: HTMLElement) => container.querySelector('[data-slot="time-picker"] input') as HTMLInputElement;

const typeThen = (input: HTMLInputElement, text: string, how: 'enter' | 'blur') => {
  fireEvent.change(input, { target: { value: text } });
  if (how === 'enter') fireEvent.keyDown(input, { key: 'Enter' });
  else fireEvent.blur(input);
};

const choose = async (control: 'date-picker-hour' | 'date-picker-minute', option: string) => {
  fireEvent.click(await screen.findByTestId(control));
  const listbox = await screen.findByRole('listbox');
  fireEvent.click(within(listbox).getByRole('option', { name: option }));
};

describe('parseLocaleTimeText — what the box reads (objectstack#40010)', () => {
  it.each([
    ['9:5', { hour: 9, minute: 5, second: undefined }],
    ['09:05', { hour: 9, minute: 5, second: undefined }],
    ['14.30', { hour: 14, minute: 30, second: undefined }],
    ['930', { hour: 9, minute: 30, second: undefined }],
    ['1430', { hour: 14, minute: 30, second: undefined }],
    ['9', { hour: 9, minute: 0, second: undefined }],
    ['2:30 pm', { hour: 14, minute: 30, second: undefined }],
    ['12:10 AM', { hour: 0, minute: 10, second: undefined }],
    ['2:30:15 pm', { hour: 14, minute: 30, second: 15 }],
  ])('en: %s', (text, expected) => {
    expect(parseLocaleTimeText(text, 'en-US')).toEqual(expected);
  });

  it('reads the locale\'s own afternoon marker and digits', () => {
    expect(parseLocaleTimeText('下午2:30', 'zh-CN')).toEqual({ hour: 14, minute: 30, second: undefined });
    expect(parseLocaleTimeText('٢:٣٠ م', 'ar')).toEqual({ hour: 14, minute: 30, second: undefined });
  });

  it.each(['abc', '25:00', '9:75', '13:00 pm', '1:2:3:4'])('refuses %s', (text) => {
    expect(parseLocaleTimeText(text, 'en-US')).toBeNull();
  });

  it('blank text is the empty value', () => {
    expect(parseLocaleTimeText('  ', 'en-US')).toBe('');
  });

  it('the pattern is the locale\'s 12-hour clock', () => {
    expect(localeTimePattern('en-US')).toBe('h:mm am/pm');
    expect(localeTimePattern('zh-CN')).toBe('上午/下午h:mm');
  });
});

describe('TimePickerField — the text box (objectstack#40010)', () => {
  it('shows the stored time as the read face writes it, never input[type=time]', () => {
    const { container } = render(<TimePickerField value="14:30" onChange={() => {}} field={FIELD} />);
    expect(container.querySelector('input[type="time"]')).toBeNull();
    expect(box(container).value).toBe('2:30 pm');
    expect(box(container).placeholder).toBe('h:mm am/pm');
    expect(screen.getByTestId('time-picker-trigger')).toBeTruthy();
  });

  it('zh session: the same value in the zh clock', () => {
    const { container } = render(inSession('zh', <TimePickerField value="14:30" onChange={() => {}} field={FIELD} />));
    expect(box(container).value).toBe('下午2:30');
  });

  it('typing 9:5 then Enter stores 09:05', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="" onChange={onChange} field={FIELD} />);
    typeThen(box(container), '9:5', 'enter');
    expect(onChange).toHaveBeenCalledWith('09:05');
    expect(box(container).value).toBe('9:05 am');
  });

  it('typing is read on blur too, 12-hour text into the 24-hour value', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="09:00" onChange={onChange} field={FIELD} />);
    typeThen(box(container), '2:45 pm', 'blur');
    expect(onChange).toHaveBeenCalledWith('14:45');
  });

  it('nothing is written while typing, only on commit', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="09:00" onChange={onChange} field={FIELD} />);
    fireEvent.change(box(container), { target: { value: '10:30' } });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('clearing the box writes the empty value', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="09:00" onChange={onChange} field={FIELD} />);
    typeThen(box(container), '', 'blur');
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('text that names no time is refused, marked and announced, and never written', () => {
    const onChange = vi.fn();
    const onInvalidInputChange = vi.fn();
    const { container } = render(
      <TimePickerField value="09:00" onChange={onChange} field={FIELD} onInvalidInputChange={onInvalidInputChange} />,
    );
    typeThen(box(container), 'lunch', 'blur');
    expect(onChange).not.toHaveBeenCalled();
    expect(box(container)).toHaveAttribute('aria-invalid', 'true');
    expect(box(container).value).toBe('lunch');
    expect(onInvalidInputChange).toHaveBeenLastCalledWith(
      'Not saved: "lunch" is not a time. Type it as h:mm am/pm, or pick one from the clock.',
    );
  });

  it('without a host that takes the report, the widget says it itself', () => {
    const { container } = render(<TimePickerField value="09:00" onChange={() => {}} field={FIELD} />);
    typeThen(box(container), 'lunch', 'blur');
    expect(screen.getByTestId('time-picker-notice').textContent).toContain('"lunch" is not a time');
  });

  it('a bare Enter does not submit the host form', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const { container } = render(
      <form onSubmit={onSubmit}>
        <TimePickerField value="" onChange={() => {}} field={FIELD} />
      </form>,
    );
    typeThen(box(container), '9:5', 'enter');
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

describe('TimePickerField — seconds are kept (objectstack#40010)', () => {
  it('a stored value with seconds shows them and is not rewritten by a blur that changed nothing', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="14:30:15" onChange={onChange} field={FIELD} />);
    expect(box(container).value).toBe('2:30:15 pm');
    fireEvent.blur(box(container));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a retyped time keeps the HH:mm:ss shape the stored value had', () => {
    const onChange = vi.fn();
    const { container } = render(<TimePickerField value="14:30:15" onChange={onChange} field={FIELD} />);
    typeThen(box(container), '9:5', 'enter');
    expect(onChange).toHaveBeenCalledWith('09:05:00');
  });

  it('a minute picked in the controls keeps the stored seconds', async () => {
    const onChange = vi.fn();
    render(<TimePickerField value="14:30:15" onChange={onChange} field={FIELD} inCell />);
    await choose('date-picker-minute', '45');
    expect(onChange).toHaveBeenCalledWith('14:45:15');
  });
});

describe('TimePickerField — the controls (objectstack#40010)', () => {
  it('the clock button opens the hour and minute controls; a pick writes HH:mm', async () => {
    const onChange = vi.fn();
    render(<TimePickerField value="09:00" onChange={onChange} field={FIELD} />);
    expect(screen.queryByTestId('date-picker-time')).toBeNull();
    fireEvent.click(screen.getByTestId('time-picker-trigger'));
    expect(await screen.findByTestId('date-picker-time')).toBeTruthy();
    await choose('date-picker-hour', '03 PM');
    expect(onChange).toHaveBeenCalledWith('15:00');
  });

  it('in a grid cell the controls are drawn open under the box, with no popover', () => {
    const { container } = render(<TimePickerField value="09:30" onChange={() => {}} field={FIELD} inCell />);
    const panel = container.querySelector('[data-slot="time-picker"]') as HTMLElement;
    expect(panel.getAttribute('data-in-cell-face')).toBe('panel');
    expect(within(panel).getByTestId('date-picker-time')).toBeTruthy();
    expect(screen.queryByTestId('time-picker-trigger')).toBeNull();
    expect(within(panel).getByTestId('date-picker-hour').textContent).toBe('09 AM');
    expect(within(panel).getByTestId('date-picker-minute').textContent).toBe('30');
  });

  it('in a cell the Enter that reads a time goes on to the host, which saves; a refused one does not', () => {
    const onChange = vi.fn();
    const hostEnter = vi.fn();
    const { container } = render(
      <div onKeyDown={(e) => { if (e.key === 'Enter' && !e.defaultPrevented) hostEnter(); }}>
        <TimePickerField value="" onChange={onChange} field={FIELD} inCell />
      </div>,
    );
    typeThen(box(container), 'lunch', 'enter');
    expect(hostEnter).not.toHaveBeenCalled();
    typeThen(box(container), '9:5', 'enter');
    expect(onChange).toHaveBeenCalledWith('09:05');
    expect(hostEnter).toHaveBeenCalledTimes(1);
  });

  it('the read-only face is TimeField\'s own', () => {
    const { container } = render(<TimePickerField value="09:30" onChange={() => {}} field={FIELD} readonly />);
    expect(container.querySelector('input')).toBeNull();
    expect(container.textContent).toBe('09:30');
  });
});
