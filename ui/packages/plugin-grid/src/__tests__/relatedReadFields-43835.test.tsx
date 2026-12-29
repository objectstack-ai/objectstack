/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A grid that reads its own rows asks each related record for what it draws of
 * it, in the flat read and in the read of each group's rows, and draws the
 * same cells from it as from the whole record.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectGrid } from '../ObjectGrid';

registerAllFields();
afterEach(cleanup);

const text = { type: 'text' };
const DEFINITIONS: Record<string, unknown> = {
  deal: {
    name: 'deal', nameField: 'name',
    fields: {
      name: text,
      site: { type: 'lookup', reference: 'site' },
      owner: { type: 'user' },
      parent: { type: 'master_detail', reference: 'order' },
      amount: { type: 'currency', currencyConfig: { currencyMode: 'record', currencyField: 'parent.money' } },
    },
  },
  site: { name: 'site', titleFormat: '{street} - {city}', fields: { street: text, city: text, notes: text } },
  sys_user: { name: 'sys_user', nameField: 'name', fields: { name: text, image: { type: 'image' }, phone: text } },
  order: { name: 'order', nameField: 'name', fields: { name: text, money: text, notes: text } },
};
const RELATED: Record<string, Record<string, unknown>> = {
  site: { id: 's1', street: 'Main St', city: 'Oslo', notes: 'n' },
  owner: { id: 'u1', name: 'Ada', image: null, phone: '1' },
  parent: { id: 'o1', name: 'SO-1', money: 'EUR', notes: 'n' },
};

/** Answers as the server does: a related record holds the fields asked of it, all of them when none are named. */
function answer(params: any) {
  const row: Record<string, unknown> = { id: 'd1', name: 'Shelves', amount: 1250 };
  for (const [relation, record] of Object.entries(RELATED)) {
    const fields = params.$expandFields?.[relation]?.fields as string[] | undefined;
    row[relation] = !params.$expand?.includes(relation) ? record.id
      : fields ? Object.fromEntries(fields.filter((name) => name in record).map((name) => [name, record[name]])) : record;
  }
  return { data: [row], total: 1 };
}

function mount(over: Record<string, unknown> = {}, source: Record<string, unknown> = {}) {
  const ds = {
    find: vi.fn(async (_object: string, params: any) => answer(params)),
    queryGroupHeaders: vi.fn(async () => [{ key: { site: 's1' }, values: { site: 's1' }, count: 1 }]),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => DEFINITIONS[name]),
    peekObjectSchema: (name: string) => DEFINITIONS[name],
    ...source,
  };
  const schema: any = { type: 'object-grid', objectName: 'deal', columns: ['name', 'site', 'owner', 'amount'], ...over };
  const { container } = render(
    <SchemaRendererProvider dataSource={ds as never}>
      <ActionProvider><ObjectGrid schema={schema} dataSource={ds as never} /></ActionProvider>
    </SchemaRendererProvider>,
  );
  return { ds, container };
}
const cells = (container: HTMLElement) => [...container.querySelectorAll('tbody td')].map((td) => td.textContent?.trim());

describe('a grid that reads its own rows', () => {
  it('asks for the title fields, the person and the currency code of the parent', async () => {
    const { ds } = mount();
    await screen.findByText('Shelves');
    const params = ds.find.mock.calls.at(-1)![1];
    expect([...params.$expand].sort()).toEqual(['owner', 'parent', 'site']);
    expect(params.$expandFields).toEqual({
      site: { object: 'site', fields: ['id', 'street', 'city'] },
      owner: { object: 'sys_user', fields: ['id', 'name', 'image'] },
      parent: { object: 'order', fields: ['id', 'name', 'money'] },
    });
  });

  it('draws the same cells as from whole records', async () => {
    const part = mount();
    await screen.findByText(/Main St - Oslo/);
    const drawn = cells(part.container);
    cleanup();
    const whole = mount({}, { peekObjectSchema: undefined });
    await screen.findByText(/Main St - Oslo/);
    expect(whole.ds.find.mock.calls.at(-1)![1]).not.toHaveProperty('$expandFields');
    expect(drawn).toEqual(cells(whole.container));
    expect(drawn.join(' ')).toMatch(/Ada/);
    expect(drawn.join(' ')).toMatch(/€|EUR/);
  });

  it('asks each group of a grouped grid the same way', async () => {
    const { ds } = mount({ grouping: { fields: [{ field: 'site', order: 'asc', collapsed: false }] } });
    await vi.waitFor(() => expect(ds.find).toHaveBeenCalled());
    expect(ds.queryGroupHeaders).toHaveBeenCalled();
    expect(ds.find.mock.calls.at(-1)![1].$expandFields.site).toEqual({ object: 'site', fields: ['id', 'street', 'city'] });
  });
});
