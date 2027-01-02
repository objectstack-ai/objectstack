/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48134 — a bar whose title field points at another record: it has
 * that record's name by its own name field, else the name of the bar's own record,
 * and never the stored id.
 */

import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectGantt } from './ObjectGantt';

vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  RecordDetailPanel: () => null,
  deriveRecordPageHref: () => null,
}));

let bars: any[] = [];
/** Every title ever drawn, a passing one included. */
const drawn = new Set<string>();
let view: any = {};
vi.mock('./GanttView', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  GanttView: (props: any) => {
    view = props;
    bars = props.tasks;
    bars.forEach((bar) => drawn.add(bar.title));
    return <div data-testid="gantt-view" />;
  },
}));

afterEach(() => { cleanup(); bars = []; drawn.clear(); });

const ID = 'V1StGXR8_Z5jdHi6';
const ACME = { id: ID, company_title: 'Acme' };
const DEFS: Record<string, any> = {
  visit: {
    name: 'visit',
    nameField: 'subject',
    fields: {
      subject: { type: 'text' },
      starts_at: { type: 'date' },
      ends_at: { type: 'date' },
      customer: { type: 'lookup', reference: 'customer' },
      status: { type: 'select', options: [{ value: 'in_progress', label: 'In Progress' }] },
    },
  },
  customer: { name: 'customer', nameField: 'company_title', fields: { company_title: { type: 'text' } } },
};
const visit = (customer: unknown) => ({
  id: 'visit-1', subject: 'Yearly visit', starts_at: '2026-01-05', ends_at: '2026-01-09', latitude: 47, longitude: 8, status: 'in_progress', customer,
});
const source = (customer: unknown, wait = 0): any => ({
  find: vi.fn(async () => ({ data: [visit(customer)], total: 1 })),
  findOne: vi.fn(async () => visit(customer)),
  update: vi.fn(async () => ({})),
  getObjectSchema: vi.fn((name: string) => new Promise((resolve) => { setTimeout(() => resolve(DEFS[name] ?? null), wait); })),
});
const gantt = (titleField = 'customer'): any => ({
  type: 'object-gantt', objectName: 'visit', navigation: { mode: 'drawer' },
  gantt: { startDateField: 'starts_at', endDateField: 'ends_at', titleField },
});

describe('a gantt titled by a field that points at another record', () => {
  it.each<[string, unknown, string]>([
    ['one the reader may read: its name', ACME, 'Acme'],
    ['one the reader may not read: the bar\'s own record', ID, 'Yearly visit'],
    ['one with no name: the bar\'s own record', { id: ID }, 'Yearly visit'],
  ])('%s', async (_name, customer, title) => {
    render(<ObjectGantt schema={gantt()} dataSource={source(customer)} />);
    await waitFor(() => expect(bars).toHaveLength(1));
    expect([...drawn]).toEqual([title]);
  });

  it.each<[unknown, string]>([[ACME, 'Acme'], [ID, 'Yearly visit']])('rows a host hands over are drawn once: %j as %s', async (customer, title) => {
    render(<ObjectGantt {...({ schema: gantt(), dataSource: source(customer, 5), data: [visit(customer)] } as any)} />);
    await waitFor(() => expect([...drawn]).toContain(title));
    expect([...drawn]).toEqual([title]);
  });

  it('the opened record is headed as its bar is', async () => {
    render(<ObjectGantt schema={gantt()} dataSource={source(ACME)} />);
    await waitFor(() => expect(bars).toHaveLength(1));
    act(() => view.onTaskClick(bars[0]));
    expect(await screen.findByRole('dialog', { name: 'Acme' })).toBeTruthy();
  });

  it('a text typed over the name of another record is not written into the reference', async () => {
    const dataSource = source(ACME);
    render(<ObjectGantt schema={gantt()} dataSource={dataSource} />);
    await waitFor(() => expect(bars).toHaveLength(1));
    let written: unknown;
    await act(async () => { written = await view.onTaskUpdate(bars[0], { title: 'Acme Ltd' }); });
    expect(written).toBe(false);
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('a path into the related record is read as before', async () => {
    render(<ObjectGantt schema={gantt('customer.company_title')} dataSource={source(ACME)} />);
    await waitFor(() => expect(bars).toHaveLength(1));
    expect([...drawn]).toEqual(['Acme']);
  });
});

describe('a gantt titled by a choice (objectstack#48323)', () => {
  it('the bar has the option\'s label, and a text typed over it is not written into the field', async () => {
    const dataSource = source(ID);
    render(<ObjectGantt schema={gantt('status')} dataSource={dataSource} />);
    await waitFor(() => expect(bars).toHaveLength(1));
    expect([...drawn]).toEqual(['In Progress']);
    let written: unknown;
    await act(async () => { written = await view.onTaskUpdate(bars[0], { title: 'Almost done' }); });
    expect(written).toBe(false);
    expect(dataSource.update).not.toHaveBeenCalled();
  });
});
