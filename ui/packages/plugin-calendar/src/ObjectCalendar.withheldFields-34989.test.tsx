/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#34989 — a standalone calendar whose authored filter, sort or
 * record-anchor start field names a field a DISABLED package contributes.
 *
 * The served object read leaves the field out and names it under
 * `_withheldFields`; the data door refuses the name on every axis
 * (`400 INVALID_FIELD` / `INVALID_SORT`). The data source below answers as the
 * door does: any read naming `crm_project` is refused while the package is off.
 * Before the fix the calendar's record read failed and nothing was drawn.
 */
import React from 'react';
import { render, screen, waitFor, cleanup, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ObjectCalendar } from './ObjectCalendar';

vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  RecordDetailDrawer: () => null,
  deriveRecordPageHref: () => null,
}));

vi.mock('./CalendarView', async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    CalendarView: ({ events }: any) => (
      <div data-testid="calendar-view" data-event-count={String(events.length)} />
    ),
  };
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
});

const OBJECT = 'crm_expense';
const WITHHELD = 'crm_project';
const NOW = new Date();
const THIS_MONTH_DAY = `${NOW.getFullYear()}-${String(NOW.getMonth() + 1).padStart(2, '0')}-10`;

function servedDefinition(packageOff: boolean) {
  const fields: Record<string, unknown> = {
    name: { type: 'text', label: 'Name' },
    amount: { type: 'number', label: 'Amount' },
    spent_on: { type: 'date', label: 'Spent on' },
  };
  if (!packageOff) fields[WITHHELD] = { type: 'date', label: 'Project date' };
  const def: Record<string, unknown> = { name: OBJECT, label: 'Expense', fields };
  if (packageOff) def._withheldFields = { [WITHHELD]: { packageId: 'com.example.projects' } };
  return def;
}

function makeDataSource(packageOff: boolean) {
  return {
    find: vi.fn(async (_object: string, params: unknown) => {
      if (packageOff && JSON.stringify(params ?? {}).includes(WITHHELD)) {
        throw Object.assign(new Error(`Unknown field '${WITHHELD}' on object '${OBJECT}'`), { httpStatus: 400, code: 'INVALID_FIELD' });
      }
      return { data: [{ id: 'e1', name: 'Taxi', amount: 12, spent_on: THIS_MONTH_DAY, [WITHHELD]: THIS_MONTH_DAY }], total: 1 };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => servedDefinition(packageOff)),
  } as any;
}

const everyRead = (ds: any) => JSON.stringify(ds.find.mock.calls);
const anchorCalls = (ds: any) => ds.find.mock.calls.filter(([, p]: [string, any]) => p?.$top === 1);
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));
const AUTHORED_FILTER = [[WITHHELD, '=', 'p1'], ['amount', '>', 1]];
const AUTHORED_SORT = [{ field: WITHHELD, order: 'asc' }, { field: 'name', order: 'desc' }];

function block(calendar: Record<string, unknown>): any {
  return {
    type: 'object-calendar',
    objectName: OBJECT,
    filter: AUTHORED_FILTER,
    sort: AUTHORED_SORT,
    calendar: { titleField: 'name', ...calendar },
  };
}

describe('ObjectCalendar over a field a disabled package withholds (objectstack#34989)', () => {
  it('record read: leaves the withheld comparison and sort entry out, keeps the rest, and draws the row', async () => {
    const ds = makeDataSource(true);
    render(<ObjectCalendar schema={block({ startDateField: 'spent_on' })} dataSource={ds} />);
    await waitFor(() => expect(screen.getByTestId('calendar-view').getAttribute('data-event-count')).toBe('1'));
    expect(everyRead(ds)).not.toContain(WITHHELD);
    expect(everyRead(ds)).toContain('amount');
    expect(everyRead(ds), 'positive control: the sort entry left reaches the read').toContain('"name":"desc"');
  });

  it('record anchor on a withheld start field: no anchor read is issued', async () => {
    const ds = makeDataSource(true);
    render(<ObjectCalendar schema={block({ startDateField: WITHHELD, initialDate: 'first_record' })} dataSource={ds} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await settle();
    expect(anchorCalls(ds)).toHaveLength(0);
  });

  it('record anchor on a served start field: the anchor read goes without the withheld comparison', async () => {
    const ds = makeDataSource(true);
    render(<ObjectCalendar schema={block({ startDateField: 'spent_on', initialDate: 'first_record' })} dataSource={ds} />);
    await waitFor(() => expect(anchorCalls(ds)).toHaveLength(1));
    const anchor = JSON.stringify(anchorCalls(ds)[0]);
    expect(anchor).not.toContain(WITHHELD);
    expect(anchor).toContain('amount');
  });

  it('control: with the package on, the record read and the anchor read name it', async () => {
    const ds = makeDataSource(false);
    render(<ObjectCalendar schema={block({ startDateField: WITHHELD, initialDate: 'first_record' })} dataSource={ds} />);
    await waitFor(() => expect(anchorCalls(ds)).toHaveLength(1));
    expect(JSON.stringify(anchorCalls(ds)[0])).toContain(WITHHELD);
    expect(everyRead(ds)).toContain(`"${WITHHELD}"`);
  });
});

/**
 * objectstack#40991 — the same drop, said on screen. The list view draws a
 * notice line when its request leaves a withheld name out; a standalone view
 * left its filter comparison and sort entry out silently and showed more
 * records than its author's filter selects. It now draws the list view's line
 * (`role="status"`, the `list.withheldFieldsLeftOut` words) naming the field.
 */
describe('ObjectCalendar says what its read left out (objectstack#40991)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld field', async () => {
    const ds = makeDataSource(true);
    render(<ObjectCalendar schema={block({ startDateField: 'spent_on' })} dataSource={ds} />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.getAttribute('role')).toBe('status');
    expect(notice()!.textContent).toContain(WITHHELD);
    expect(notice()!.textContent).toContain('the package that adds it is disabled');
  });

  it('control: with the package on, the read names the field and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<ObjectCalendar schema={block({ startDateField: 'spent_on' })} dataSource={ds} />);
    await waitFor(() => expect(JSON.stringify(ds.find.mock.calls)).toContain(WITHHELD));
    expect(notice()).toBeNull();
  });
});

/**
 * objectstack#41020 — A calendar whose start date field is withheld places no event. The view's filter and sort name no withheld
 * field here, so only the binding can put the name on the line.
 */
describe('ObjectCalendar names its own withheld binding (objectstack#41020)', () => {
  afterEach(() => cleanup());
  const notice = () => document.querySelector('[data-testid="view-withheld-fields-notice"]');

  it('package off: the notice line names the withheld binding', async () => {
    const ds = makeDataSource(true);
    render(<ObjectCalendar schema={{ type: 'object-calendar', objectName: OBJECT, calendar: { startDateField: WITHHELD, titleField: 'name' } } as any} dataSource={ds} />);
    await waitFor(() => expect(notice()).not.toBeNull());
    expect(notice()!.textContent).toContain(WITHHELD);
  });

  it('control: with the package on, the read is issued and no notice is drawn', async () => {
    const ds = makeDataSource(false);
    render(<ObjectCalendar schema={{ type: 'object-calendar', objectName: OBJECT, calendar: { startDateField: WITHHELD, titleField: 'name' } } as any} dataSource={ds} />);
    await waitFor(() => expect(ds.find).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(notice()).toBeNull();
  });
});
