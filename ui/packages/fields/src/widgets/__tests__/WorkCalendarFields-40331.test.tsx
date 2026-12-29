/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40331 — the working calendar's two create-form helpers on their
 * own: the code a name yields, and the standard week the button writes. The
 * form wiring is pinned in `plugin-form`'s `workCalendarCreateForm-40331`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';
import { WorkCalendarCodeField, workCalendarCodeFromName } from '../WorkCalendarCodeField';
import { WorkCalendarWeekField, standardWeekPatch } from '../WorkCalendarWeekField';

afterEach(cleanup);

describe('workCalendarCodeFromName', () => {
  it.each([
    ['China Standard', 'china_standard'],
    ['  Plant A - Shift 2  ', 'plant_a_shift_2'],
    ['HQ (2027)', 'hq_2027'],
    ['cn_standard', 'cn_standard'],
  ])('%j yields %j', (name, code) => {
    expect(workCalendarCodeFromName(name)).toBe(code);
  });

  it.each([
    ['中国标准'],
    ['中国 Standard'],
    ['Café'],
    ['2026 calendar'],
    ['---'],
    [''],
  ])('%j yields no legal code', (name) => {
    expect(workCalendarCodeFromName(name)).toBeUndefined();
  });

  it('keeps within the maximum length, never ending on an underscore', () => {
    expect(workCalendarCodeFromName('abc def ghi', 4)).toBe('abc');
    expect(workCalendarCodeFromName('x'.repeat(80))).toHaveLength(64);
  });

  it('reads nothing but a string', () => {
    expect(workCalendarCodeFromName(null)).toBeUndefined();
    expect(workCalendarCodeFromName(42)).toBeUndefined();
  });
});

describe('WorkCalendarCodeField', () => {
  it('fills nothing without the create-form writer (an edit form, an inline editor)', () => {
    const onChange = vi.fn();
    render(
      <WorkCalendarCodeField
        value=""
        onChange={onChange}
        field={{ type: 'text' } as any}
        dependentValues={{ name: 'China Standard' }}
      />,
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveProperty('value', '');
  });

  it('fills the code from the name on a create form', () => {
    const onChange = vi.fn();
    render(
      <WorkCalendarCodeField
        value=""
        onChange={onChange}
        onAutofill={vi.fn()}
        field={{ type: 'text', maxLength: 64 } as any}
        dependentValues={{ name: 'China Standard' }}
      />,
    );
    expect(onChange).toHaveBeenCalledWith('china_standard');
  });

  it('keeps a code the field already holds that it did not fill', () => {
    const onChange = vi.fn();
    render(
      <WorkCalendarCodeField
        value="cn_std"
        onChange={onChange}
        onAutofill={vi.fn()}
        field={{ type: 'text' } as any}
        dependentValues={{ name: 'China Standard' }}
      />,
    );
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('WorkCalendarWeekField', () => {
  it('writes Monday to Friday 09:00-18:00 and leaves the weekend out', () => {
    expect(standardWeekPatch()).toEqual({
      monday_periods: '09:00-18:00',
      tuesday_periods: '09:00-18:00',
      wednesday_periods: '09:00-18:00',
      thursday_periods: '09:00-18:00',
      friday_periods: '09:00-18:00',
    });
  });

  it('offers the button with the create-form writer, and a click hands it the standard week', () => {
    const onAutofill = vi.fn();
    render(<WorkCalendarWeekField value="" onChange={vi.fn()} onAutofill={onAutofill} field={{ type: 'text' } as any} />);
    const button = screen.getByTestId('work-calendar-fill-standard-week');
    expect(button.textContent).toContain('Fill standard week');
    expect(screen.getByText('Monday to Friday, 09:00-18:00')).toBeTruthy();
    fireEvent.click(button);
    expect(onAutofill).toHaveBeenCalledWith(standardWeekPatch());
  });

  it('draws the plain box without the writer, read-only or disabled (CONTROL)', () => {
    const { rerender } = render(<WorkCalendarWeekField value="" onChange={vi.fn()} field={{ type: 'text' } as any} />);
    expect(screen.queryByTestId('work-calendar-fill-standard-week')).toBeNull();
    rerender(<WorkCalendarWeekField value="" onChange={vi.fn()} onAutofill={vi.fn()} readonly field={{ type: 'text' } as any} />);
    expect(screen.queryByTestId('work-calendar-fill-standard-week')).toBeNull();
    rerender(<WorkCalendarWeekField value="" onChange={vi.fn()} onAutofill={vi.fn()} disabled field={{ type: 'text' } as any} />);
    expect(screen.queryByTestId('work-calendar-fill-standard-week')).toBeNull();
  });
});
