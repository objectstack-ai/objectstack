/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42896 — one datetime, one clock: the time typed in the create
 * form is the time the detail page, the list cell, the edit form and the
 * calendar show for the record it made.
 *
 * What was measured: in a workspace on `Asia/Shanghai` read from a browser on
 * another zone, the detail page and the list named the workspace's time while
 * the form and the calendar named the browser's, so a due date typed as the 6th
 * was the 5th on the calendar, or the other way round. The workspace's zone is
 * the one they all read now.
 *
 * It lives in `app-shell` because the five surfaces sit in four packages that
 * do not depend on each other, and this one depends on all of them. The suite's
 * browser zone is UTC (the rig case holds that); each surface's own pins cover
 * more zones.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { setDisplayTimeZone } from '@object-ui/core';
import { getCellRenderer, registerAllFields } from '@object-ui/fields';
import { LocalizationProvider } from '@object-ui/i18n';
import { ObjectForm } from '@object-ui/plugin-form';
import { DetailSection } from '@object-ui/plugin-detail';
import { ObjectCalendar } from '@object-ui/plugin-calendar';

registerAllFields();

const ZONE = 'Asia/Shanghai';
/** Half past midnight on December 6th in Shanghai is still the 5th in UTC. */
const TYPED = '12/06/2026 12:30 AM';
const DAY = 'December 6, 2026';
const TITLE = 'Night release';

const OBJECT_SCHEMA = {
  name: 'task',
  fields: {
    name: { type: 'text', label: 'Name', required: true },
    due_at: { type: 'datetime', label: 'Due' },
  },
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-10T04:00:00.000Z'));
});
afterEach(() => {
  cleanup();
  setDisplayTimeZone(undefined);
  vi.useRealTimers();
});

function source(record?: Record<string, unknown>) {
  return {
    getObjectSchema: vi.fn(async () => OBJECT_SCHEMA),
    findOne: vi.fn(async () => record),
    find: vi.fn(async () => ({ data: record ? [record] : [], value: record ? [record] : [] })),
    create: vi.fn(async (_object: string, data: Record<string, unknown>) => ({ id: 't1', ...data })),
    update: vi.fn(async (_object: string, _id: string, data: Record<string, unknown>) => ({ ...record, ...data })),
  };
}
/** Each surface under the workspace's localization, as the console mounts it. */
const inWorkspace = (node: React.ReactNode) =>
  render(<LocalizationProvider value={{ locale: 'en-US', timezone: ZONE }}>{node}</LocalizationProvider>);
const form = (ds: ReturnType<typeof source>, more: Record<string, unknown>) => (
  <ObjectForm schema={{ type: 'object-form', objectName: 'task', fields: ['name', 'due_at'], ...more } as never} dataSource={ds as never} />
);
const dueBox = () =>
  waitFor(() => {
    const input = document.querySelector<HTMLInputElement>('[data-slot="date-picker"] input');
    if (!input) throw new Error('the due field is not drawn yet');
    return input;
  });
const plain = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ');

it('rig: the browser zone is not the workspace zone', () => {
  expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('UTC');
});

describe('a datetime typed in the create form reads the same everywhere (objectstack#42896)', () => {
  it('create form, detail page, list cell, edit form, calendar', async () => {
    // ① Typed in the create form.
    const ds = source();
    inWorkspace(form(ds, { mode: 'create' }));
    const typed = await dueBox();
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: TITLE } });
    fireEvent.change(typed, { target: { value: TYPED } });
    fireEvent.blur(typed);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create|save|submit/i }));
    });
    await waitFor(() => expect(ds.create).toHaveBeenCalledTimes(1));
    const record: Record<string, unknown> = { id: 't1', ...ds.create.mock.calls[0][1] };
    expect(record.due_at).toBe('2026-12-05T16:30:00.000Z');
    cleanup();

    // ② The detail page.
    const { container: detail } = inWorkspace(
      <DetailSection
        section={{ title: 'Details', fields: [{ name: 'due_at', label: 'Due', type: 'datetime' }] } as never}
        data={record}
        objectSchema={OBJECT_SCHEMA}
      />,
    );
    expect(plain(detail.textContent)).toMatch(/Dec 6, 2026,? 12:30 ?am/i);
    cleanup();

    // ③ The list cell.
    const Cell = getCellRenderer('datetime');
    const { container: cell } = inWorkspace(<Cell value={record.due_at} field={{ name: 'due_at', type: 'datetime' } as never} />);
    expect(plain(cell.textContent)).toMatch(/Dec 6, 2026,? 12:30 ?am/i);
    cleanup();

    // ④ The edit form, where saving something else leaves the time alone.
    const editing = source(record);
    inWorkspace(form(editing, { mode: 'edit', recordId: 't1' }));
    expect((await dueBox()).value).toBe('12/06/2026, 12:30 AM');
    fireEvent.change(document.querySelector('input[name="name"]')!, { target: { value: 'Renamed' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /update|save|submit/i }));
    });
    await waitFor(() => expect(editing.update).toHaveBeenCalledTimes(1));
    expect(editing.update.mock.calls[0][2].due_at ?? record.due_at).toBe(record.due_at);
    cleanup();

    // ⑤ The calendar.
    inWorkspace(
      <ObjectCalendar
        schema={{ type: 'object-calendar', objectName: 'task', calendar: { startDateField: 'due_at', titleField: 'name' } } as never}
        dataSource={source(record) as never}
      />,
    );
    const [pill] = await screen.findAllByLabelText(TITLE);
    const cellOnGrid = pill.closest('[role="gridcell"]') as HTMLElement;
    expect(cellOnGrid.getAttribute('aria-label')).toContain(DAY);
    expect(within(cellOnGrid).getByText('6')).toBeTruthy();
  });
});
