// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#40303 — the work calendar declares no field groups, so a record
 * page lays its fields out in declaration order: the business fields lead and
 * the record id comes last.
 */
import { describe, it, expect } from 'vitest';
import { SysWorkCalendar } from './sys-work-calendar.object';

describe('sys_work_calendar field order', () => {
  it('leads with its business fields and declares the record id last', () => {
    const names = Object.keys(SysWorkCalendar.fields);
    expect(SysWorkCalendar.fieldGroups ?? []).toEqual([]);
    expect(names.slice(0, 2)).toEqual(['code', 'name']);
    expect(names[names.length - 1]).toBe('id');
  });
});
