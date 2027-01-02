/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48133 — a board whose card title field points at another record.
 * The card has that record's name by its own name field, else the name of the
 * card's own record: never the stored id, and the board always opens.
 *
 * The values are the ones the data door serves for an expanded lookup: the
 * record, or the bare id where the reader may not read it or it is gone.
 */

import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKanban } from '../ObjectKanban';
// The board is lazy: its chunk is paid for here, not inside a wait below.
import '../KanbanImpl';

vi.mock('@object-ui/plugin-detail', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-detail')>()),
  RecordDetailPanel: () => null,
  deriveRecordPageHref: () => null,
}));

afterEach(cleanup);

const DEFS: Record<string, any> = {
  deal: {
    name: 'deal',
    nameField: 'subject',
    fields: {
      subject: { type: 'text' },
      stage: { type: 'select', options: [{ value: 'open', label: 'Open' }] },
      amount: { type: 'number' },
      customer: { type: 'lookup', reference: 'customer' },
      owner_id: { type: 'lookup', reference: 'sys_user' },
    },
  },
  customer: { name: 'customer', nameField: 'company_title', fields: { company_title: { type: 'text' } } },
  sys_user: { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' }, email: { type: 'email' } } },
};

const ID = 'V1StGXR8_Z5jdHi6';
const ACME = { id: ID, company_title: 'Acme' };
const ANA = { id: ID, name: 'Ana', email: 'ana@example.com' };
const row = (value: Record<string, unknown>) => ({ id: 'deal-1', subject: 'Yearly deal', stage: 'open', amount: 7, ...value });
const board = (title: Record<string, unknown>): any => ({
  type: 'object-kanban', objectName: 'deal', groupBy: 'stage', columns: [{ id: 'open', title: 'Open' }], ...title,
});

/** Draw a board of one card that it reads itself, and answer the card's name once settled. */
async function cardOf(value: Record<string, unknown>, title: Record<string, unknown>): Promise<string | null> {
  const dataSource: any = {
    find: vi.fn(async () => ({ data: [row(value)], total: 1 })),
    findOne: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => DEFS[name] ?? null),
  };
  render(<ObjectKanban schema={board(title)} dataSource={dataSource} />);
  const card = await screen.findByRole('listitem');
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- yields one macrotask, so a later redraw that changes the title is seen
  await act(() => new Promise<void>((resolve) => { setTimeout(resolve, 0); }));
  return card.getAttribute('aria-label');
}

describe.each(['cardTitle', 'titleField'])('a board whose %s points at another record', (key) => {
  it.each<[string, Record<string, unknown>, string, string]>([
    ['one the reader may read: its name, by its own name field', { customer: ACME }, 'customer', 'Acme'],
    ['one the reader may not read: the card\'s own record', { customer: ID }, 'customer', 'Yearly deal'],
    ['a person the reader may read: their name', { owner_id: ANA }, 'owner_id', 'Ana'],
    ['a person the reader may not read: the card\'s own record', { owner_id: ID }, 'owner_id', 'Yearly deal'],
  ])('%s', async (_name, value, field, title) => {
    expect(await cardOf(value, { [key]: field })).toBe(title);
  });
});

describe('a board titled by another record', () => {
  it('a record with no name leaves the card its own', async () => {
    expect(await cardOf({ customer: { id: ID } }, { cardTitle: 'customer' })).toBe('Yearly deal');
  });

  it('a title field that holds a number still shows it', async () => {
    expect(await cardOf({}, { cardTitle: 'amount' })).toBe('7');
  });

  it.each<[string, unknown, string]>([
    ['the related record\'s name', ACME, 'Acme'],
    ['the card\'s own', ID, 'Yearly deal'],
  ])('cards a host hands over are drawn once, by %s', async (_name, customer, title) => {
    const answer = (name: string) => new Promise((resolve) => { setTimeout(() => resolve(DEFS[name] ?? null), 5); });
    const dataSource: any = { find: vi.fn(), findOne: vi.fn(), getObjectSchema: vi.fn(answer) };
    const drawn = new Set<string | null>();
    const { container } = render(
      <ObjectKanban schema={board({ cardTitle: 'customer' })} dataSource={dataSource} data={[row({ customer })]} loading={false} />,
    );
    const note = () => {
      container.querySelectorAll('[role="listitem"]').forEach((card) => drawn.add(card.getAttribute('aria-label')));
      if (container.textContent?.includes('No cards')) drawn.add('No cards');
    };
    const watch = new MutationObserver(note);
    watch.observe(container, { childList: true, subtree: true, attributes: true });
    note();
    await waitFor(() => expect(drawn).toContain(title));
    watch.disconnect();
    expect([...drawn], 'no id, and no claim that the board is empty').toEqual([title]);
  });

  it.each<[string, unknown, string]>([
    ['the related record', ACME, 'Acme'],
    ['the card\'s own record', ID, 'Yearly deal'],
  ])('the opened record is headed as its card is: by %s', async (_name, customer, title) => {
    await cardOf({ customer }, { cardTitle: 'customer' });
    fireEvent.click(screen.getByText(title));
    expect(await screen.findByRole('dialog', { name: title })).toBeTruthy();
  });
});
