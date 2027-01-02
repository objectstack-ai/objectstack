/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48089 — what an event is called when its title field points at
 * another record: that record's name by its own name field, else the name of
 * the event's own record, and never the stored id. The calendar subscription of
 * the same view answers the same (plugin-auth's `calendar-feed-source.ts`).
 *
 * The values below are the ones the data door serves for an expanded lookup:
 * the record, or the bare id where the reader may not read it or it is gone, or
 * the name alone with `readRefused` where the field's author serves it.
 */

import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectCalendar } from '../ObjectCalendar';

vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  RecordDetailPanel: () => null,
  deriveRecordPageHref: () => null,
}));

let titles: string[] = [];
/** Every title ever drawn, a passing one included. */
const drawn = new Set<string>();
let openEvent: (index: number) => void = () => undefined;
vi.mock('../CalendarView', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  CalendarView: ({ events, onEventClick }: any) => {
    titles = events.map((event: any) => event.title);
    titles.forEach((title) => drawn.add(title));
    openEvent = (index) => onEventClick(events[index]);
    return <div data-testid="calendar-view" />;
  },
}));

afterEach(() => { cleanup(); drawn.clear(); });

const DEFS: Record<string, any> = {
  visit: {
    name: 'visit',
    nameField: 'subject',
    fields: {
      subject: { type: 'text' },
      starts_at: { type: 'datetime' },
      customer: { type: 'lookup', reference: 'customer' },
      parent: { type: 'master_detail', reference: 'customer' },
      guests: { type: 'lookup', reference: 'customer', multiple: true },
      slot: { type: 'lookup', reference: 'slot' },
      ticket: { type: 'lookup', reference: 'ticket' },
      host: { type: 'user' },
    },
  },
  customer: { name: 'customer', nameField: 'company_title', fields: { company_title: { type: 'text' }, label: { type: 'text' } } },
  // No text field but its `id`, so the server names it by `id`.
  slot: { name: 'slot', nameField: 'id', fields: { id: { type: 'text' }, seats: { type: 'number' } } },
  // Named by a reference of its own.
  ticket: { name: 'ticket', nameField: 'holder', fields: { holder: { type: 'lookup', reference: 'customer' } } },
  sys_user: { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' }, email: { type: 'email' } } },
};

const ID = 'V1StGXR8_Z5jdHi6';
const ACME = { id: ID, company_title: 'Acme' };

/** Draw one visit whose `field` holds `value`, in a view titled by `titleField`, and answer its title once settled. */
async function titleOf(
  value: Record<string, unknown>,
  titleField: string | undefined,
  visit: Record<string, unknown> = {},
  defs: Record<string, any> = DEFS,
): Promise<string> {
  titles = [];
  const row = { id: 'visit-1', subject: 'Yearly visit', starts_at: new Date().toISOString(), ...value };
  const dataSource: any = {
    find: vi.fn(async () => ({ data: [row], total: 1 })),
    findOne: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => (name === 'visit' ? { ...DEFS.visit, ...visit } : defs[name] ?? null)),
  };
  const schema: any = { type: 'object-calendar', objectName: 'visit', calendar: { startDateField: 'starts_at', ...(titleField ? { titleField } : {}) } };
  render(<ObjectCalendar schema={schema} dataSource={dataSource} />);
  await waitFor(() => expect(titles).toHaveLength(1));
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask, so a later redraw that changes the title is seen
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
  return titles[0]!;
}

describe('a calendar titled by a field that points at another record', () => {
  it.each(['customer', 'parent'])('%s: the record is named by its own name field', async (field) => {
    expect(await titleOf({ [field]: ACME }, field)).toBe('Acme');
  });

  it('its own name field goes before the usual names', async () => {
    expect(await titleOf({ customer: { ...ACME, label: 'Key account' } }, 'customer')).toBe('Acme');
  });

  it('a person, whose field names no object', async () => {
    expect(await titleOf({ host: { id: ID, name: 'Ana', email: 'ana@example.com' } }, 'host')).toBe('Ana');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['one the reader may not read, or that is deleted', { customer: ID }, 'customer'],
    ['one whose name is withheld', { customer: { id: ID, label: 'Key account' } }, 'customer'],
    ['one with no name', { customer: { ...ACME, company_title: ' ' } }, 'customer'],
    ['one named by nothing but its id', { slot: { id: ID, seats: 4 } }, 'slot'],
    ['one named by a reference of its own', { ticket: { id: 'ticket-1', holder: ID } }, 'ticket'],
    ['one served by name alone whose name is withheld', { customer: { id: ID, name: `Record #${ID}`, readRefused: true } }, 'customer'],
    ['several', { guests: [ACME, ID] }, 'guests'],
  ])('%s: the event has its own record\'s name', async (_name, value, field) => {
    expect(await titleOf(value, field)).toBe('Yearly visit');
  });

  it('one served by name alone has that name', async () => {
    expect(await titleOf({ customer: { id: ID, name: 'Acme', readRefused: true } }, 'customer')).toBe('Acme');
  });

  it.each<[string, unknown, string]>([
    ['the related record\'s name', ACME, 'Acme'],
    ['the event\'s own', ID, 'Yearly visit'],
  ])('events a host hands over are drawn once, by %s', async (_name, customer, title) => {
    const answer = (name: string) => new Promise((resolve) => { setTimeout(() => resolve(DEFS[name] ?? null), 5); });
    const dataSource: any = { find: vi.fn(), findOne: vi.fn(), getObjectSchema: vi.fn(answer) };
    const data = [{ id: 'visit-1', subject: 'Yearly visit', starts_at: new Date().toISOString(), customer }];
    const schema: any = { type: 'object-calendar', objectName: 'visit', calendar: { startDateField: 'starts_at', titleField: 'customer' } };
    render(<ObjectCalendar schema={schema} dataSource={dataSource} data={data} loading={false} />);
    expect(screen.queryByTestId('calendar-view'), 'the grid does not wait for them').not.toBeNull();
    await waitFor(() => expect(titles).toHaveLength(1));
    expect([...drawn]).toEqual([title]);
  });

  it('while its definition cannot be read, the record is named by the usual names', async () => {
    expect(await titleOf({ customer: { id: ID, name: 'Acme' } }, 'customer', {}, {})).toBe('Acme');
    cleanup();
    expect(await titleOf({ customer: { id: ID } }, 'customer', {}, {})).toBe('Yearly visit');
  });

  it('an object that is itself named by a reference', async () => {
    expect(await titleOf({ customer: ACME }, undefined, { nameField: 'customer' })).toBe('Acme');
    cleanup();
    expect(await titleOf({ customer: ID }, undefined, { nameField: 'customer' })).not.toContain(ID);
  });

  it('a title template leaves out a record it cannot name', async () => {
    const template = { nameField: undefined, titleFormat: '{customer} - {subject}' };
    expect(await titleOf({ customer: { id: ID, name: 'Acme' } }, undefined, template)).toBe('Acme - Yearly visit');
    cleanup();
    expect(await titleOf({ customer: ID }, undefined, template)).toBe('Yearly visit');
    cleanup();
    expect(await titleOf({ customer: { id: ID, name: `Record #${ID}`, readRefused: true } }, undefined, template)).toBe('Yearly visit');
  });

  it.each<[string, unknown, string]>([
    ['the related record', ACME, 'Acme'],
    ['the event\'s own record', ID, 'Yearly visit'],
  ])('the opened event is headed as the calendar names it: by %s', async (_name, customer, title) => {
    await titleOf({ customer }, 'customer');
    act(() => openEvent(0));
    expect(await screen.findByRole('dialog', { name: title })).toBeTruthy();
  });
});
