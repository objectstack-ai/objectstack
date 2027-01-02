/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48134 — an entry whose title field points at another record: it has
 * that record's name by its own name field, else the name of the entry's own record,
 * and never the stored id.
 */

import React from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectTimeline } from './ObjectTimeline';

/** Every title ever drawn, a passing one included. */
const drawn = new Set<string | undefined>();
vi.mock('./renderer', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  TimelineRenderer: ({ schema }: any) => {
    schema.items.forEach((item: any) => drawn.add(item.title));
    return <div data-testid="entries">{schema.items.length}</div>;
  },
}));

afterEach(() => { cleanup(); drawn.clear(); });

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
const timeline: any = { type: 'object-timeline', objectName: 'visit', timeline: { startDateField: 'starts_at', titleField: 'customer' } };

describe('a timeline titled by a field that points at another record', () => {
  it.each<[string, unknown, string]>([
    ['one the reader may read: its name', ACME, 'Acme'],
    ['one the reader may not read: the entry\'s own record', ID, 'Yearly visit'],
    ['one with no name: the entry\'s own record', { id: ID }, 'Yearly visit'],
  ])('%s', async (_name, customer, title) => {
    render(<ObjectTimeline schema={timeline} dataSource={source(customer)} />);
    await waitFor(() => expect(screen.getByTestId('entries').textContent).toBe('1'));
    expect([...drawn]).toEqual([title]);
  });

  it.each<[unknown, string]>([[ACME, 'Acme'], [ID, 'Yearly visit']])('rows a host hands over are drawn once: %j as %s', async (customer, title) => {
    render(<ObjectTimeline {...({ schema: timeline, dataSource: source(customer, 5), data: [visit(customer)] } as any)} />);
    await waitFor(() => expect([...drawn]).toContain(title));
    expect([...drawn]).toEqual([title]);
  });
});

it('a timeline titled by a choice: the entry has the option\'s label (objectstack#48323)', async () => {
  const schema = { ...timeline, timeline: { ...timeline.timeline, titleField: 'status' } };
  render(<ObjectTimeline schema={schema} dataSource={source(ID)} />);
  await waitFor(() => expect(screen.getByTestId('entries').textContent).toBe('1'));
  expect([...drawn]).toEqual(['In Progress']);
});
