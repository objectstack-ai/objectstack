/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#40331 (ruling 7622078170) — a working calendar's create form:
 *
 *  - opens with the maintained span of the current year, through the end of
 *    next year inside the maintenance lead window;
 *  - fills the code from the name while nobody has typed a code, and only
 *    with a name that yields a legal code;
 *  - offers "Fill standard week" under Monday, which writes Monday to Friday
 *    09:00-18:00 on a click; the weekdays are never pre-filled.
 *
 * An edit form draws neither helper and seeds nothing.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, waitFor, cleanup, fireEvent, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { registerAllFields } from '@object-ui/fields';
import { schemaDefaultValues, workCalendarOpeningSpan } from '../schemaDefaults';
import { ObjectForm } from '../ObjectForm';

registerAllFields();
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const weekday = (label: string, widget?: string) => ({
  type: 'text',
  label,
  maxLength: 255,
  ...(widget ? { widget } : {}),
});

// The working calendar's create-form fields, as `sys_work_calendar` declares them.
const CALENDAR = {
  name: 'sys_work_calendar',
  fields: {
    code: { type: 'text', label: 'Code', required: true, maxLength: 64, widget: 'work-calendar-code' },
    name: { type: 'text', label: 'Name', required: true, maxLength: 255 },
    maintained_from: { type: 'date', label: 'Maintained From', required: true },
    maintained_through: { type: 'date', label: 'Maintained Through', required: true },
    monday_periods: weekday('Monday', 'work-calendar-week'),
    tuesday_periods: weekday('Tuesday'),
    wednesday_periods: weekday('Wednesday'),
    thursday_periods: weekday('Thursday'),
    friday_periods: weekday('Friday'),
    saturday_periods: weekday('Saturday'),
    sunday_periods: weekday('Sunday'),
  },
};

describe('the maintained span a new working calendar opens with', () => {
  it('is the current year outside the lead window', () => {
    expect(workCalendarOpeningSpan(new Date(2026, 5, 15))).toEqual({
      maintained_from: '2026-01-01',
      maintained_through: '2026-12-31',
    });
    // 61 days before 31 December: still outside.
    expect(workCalendarOpeningSpan(new Date(2026, 9, 31)).maintained_through).toBe('2026-12-31');
  });

  it('runs through the end of next year inside the lead window', () => {
    // 60 days before 31 December: the "Needs Maintenance" list would show it.
    expect(workCalendarOpeningSpan(new Date(2026, 10, 1))).toEqual({
      maintained_from: '2026-01-01',
      maintained_through: '2027-12-31',
    });
    expect(workCalendarOpeningSpan(new Date(2026, 11, 31)).maintained_through).toBe('2027-12-31');
  });

  it('seeds the span on sys_work_calendar alone, and never a weekday', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 5, 15, 12));
    expect(schemaDefaultValues(CALENDAR)).toEqual({
      maintained_from: '2026-01-01',
      maintained_through: '2026-12-31',
    });
    // CONTROL: the same fields on another object seed nothing.
    expect(schemaDefaultValues({ ...CALENDAR, name: 'crm_calendar' })).toEqual({});
  });

  it("an author's defaultValue wins over the span", () => {
    const schema = {
      ...CALENDAR,
      fields: { ...CALENDAR.fields, maintained_from: { ...CALENDAR.fields.maintained_from, defaultValue: '2025-01-01' } },
    };
    expect(schemaDefaultValues(schema).maintained_from).toBe('2025-01-01');
  });
});

const ds = {
  getObjectSchema: async () => CALENDAR,
  create: async (_o: string, d: unknown) => d,
  findOne: async () => ({ id: 'c1', code: 'cn_standard', name: 'China Standard', maintained_from: '2026-01-01', maintained_through: '2026-12-31' }),
};

const input = (field: string) =>
  document.querySelector(`[data-field="${field}"] input`) as HTMLInputElement | null;

async function openCreateForm() {
  render(<ObjectForm schema={{ type: 'object-form', objectName: 'sys_work_calendar', mode: 'create' } as any} dataSource={ds as any} />);
  await waitFor(() => {
    if (!input('code') || !screen.queryByTestId('work-calendar-fill-standard-week')) throw new Error('form not ready');
  }, { timeout: 5000 });
}

describe('the working calendar create form (objectstack#40331)', () => {
  it('fills the code from the name until the person types a code of their own', async () => {
    await openCreateForm();
    fireEvent.change(input('name')!, { target: { value: 'China Standard 2026' } });
    await waitFor(() => expect(input('code')!.value).toBe('china_standard_2026'));

    // A name with no spelling in the code's alphabet empties the filled code.
    fireEvent.change(input('name')!, { target: { value: '中国标准' } });
    await waitFor(() => expect(input('code')!.value).toBe(''));

    fireEvent.change(input('name')!, { target: { value: 'Plant A' } });
    await waitFor(() => expect(input('code')!.value).toBe('plant_a'));

    // A typed code is the person's: renaming no longer replaces it.
    fireEvent.change(input('code')!, { target: { value: 'plant_a_cn' } });
    fireEvent.change(input('name')!, { target: { value: 'Plant B' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(input('code')!.value).toBe('plant_a_cn');
  });

  it('leaves the weekdays empty until "Fill standard week" fills Monday to Friday', async () => {
    await openCreateForm();
    for (const day of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']) {
      expect(input(`${day}_periods`)!.value).toBe('');
    }
    fireEvent.change(input('saturday_periods')!, { target: { value: '09:00-12:00' } });

    fireEvent.click(screen.getByTestId('work-calendar-fill-standard-week'));
    await waitFor(() => expect(input('friday_periods')!.value).toBe('09:00-18:00'));
    for (const day of ['monday', 'tuesday', 'wednesday', 'thursday']) {
      expect(input(`${day}_periods`)!.value).toBe('09:00-18:00');
    }
    // The weekend is not in the standard week: Saturday keeps what was typed.
    expect(input('saturday_periods')!.value).toBe('09:00-12:00');
    expect(input('sunday_periods')!.value).toBe('');
  });

  it('an edit form draws the plain boxes: no fill button, no code from the name (CONTROL)', async () => {
    render(<ObjectForm schema={{ type: 'object-form', objectName: 'sys_work_calendar', mode: 'edit', recordId: 'c1' } as any} dataSource={ds as any} />);
    await waitFor(() => expect(input('code')?.value).toBe('cn_standard'), { timeout: 5000 });
    expect(screen.queryByTestId('work-calendar-fill-standard-week')).toBeNull();
    fireEvent.change(input('name')!, { target: { value: 'Plant C' } });
    await new Promise((r) => setTimeout(r, 50));
    expect(input('code')!.value).toBe('cn_standard');
  });
});
