// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40303 — the work calendar declares no field groups, so a record
 * page lays its fields out in declaration order: the business fields lead and
 * the record id comes last.
 */
import { describe, it, expect } from 'vitest';
import { SysWorkCalendar } from './sys-work-calendar.object';
import { SysWorkCalendarException } from './sys-work-calendar-exception.object';

describe('sys_work_calendar field order', () => {
  it('leads with its business fields and declares the record id last', () => {
    const names = Object.keys(SysWorkCalendar.fields);
    expect(SysWorkCalendar.fieldGroups ?? []).toEqual([]);
    expect(names.slice(0, 2)).toEqual(['code', 'name']);
    expect(names[names.length - 1]).toBe('id');
  });
});

/**
 * objectstack#40331 (ruling 7622078170) — the create form's two helpers are
 * declared on the fields they draw, and a calendar can be created in place
 * from the exception's picker. The weekdays declare no default: a blank
 * weekday is a day off for every writer.
 */
describe('sys_work_calendar create-form helpers', () => {
  it('the code fills from the name, and Monday carries "Fill standard week"', () => {
    expect(SysWorkCalendar.fields.code.widget).toBe('work-calendar-code');
    expect(SysWorkCalendar.fields.monday_periods.widget).toBe('work-calendar-week');
    for (const day of ['tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const) {
      expect(SysWorkCalendar.fields[`${day}_periods`].widget).toBeUndefined();
    }
  });

  it('no weekday declares a default, so omission still means a day off', () => {
    for (const day of ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const) {
      expect(SysWorkCalendar.fields[`${day}_periods`].defaultValue).toBeUndefined();
    }
    expect(SysWorkCalendar.fields.maintained_from.defaultValue).toBeUndefined();
    expect(SysWorkCalendar.fields.maintained_through.defaultValue).toBeUndefined();
  });
});

describe('sys_work_calendar_exception names and calendar picker', () => {
  it("the calendar picker offers to create a calendar, and the object reads as Setup's menu names it", () => {
    expect(SysWorkCalendarException.fields.calendar.allowCreate).toBe(true);
    expect(SysWorkCalendarException.pluralLabel).toBe('Holidays & Workday Swaps');
  });
});
