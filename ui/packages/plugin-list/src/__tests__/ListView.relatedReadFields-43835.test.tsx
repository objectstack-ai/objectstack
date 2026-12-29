/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How much of each related record a list asks for: what the table draws, as
 * soon as the related object's definition is in hand; the whole record before
 * that, and for every other view.
 */
import React from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry, announceActionWrite } from '@object-ui/core';
import { SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import { ListView } from '../ListView';

const text = { type: 'text' };
const DEFINITIONS: Record<string, unknown> = {
  deal: {
    name: 'deal',
    fields: {
      name: text,
      account: { type: 'lookup', reference: 'account' },
      owner: { type: 'user' },
      created_by: { type: 'lookup', reference: 'sys_user' },
      updated_by: { type: 'lookup', reference: 'sys_user' },
      close_date: { type: 'date' },
    },
  },
  account: { name: 'account', nameField: 'name', fields: { name: text, industry: text, notes: text } },
  sys_user: { name: 'sys_user', nameField: 'name', fields: { name: text, image: { type: 'image' }, phone: text } },
};
const PEOPLE = { object: 'sys_user', fields: ['id', 'name', 'image'] };
const ROW = { id: 'd1', name: 'Shelves', account: { id: 'a1', name: 'Acme' } };

/** `known`: the definitions in hand when the list opens. */
function source(known: string[] = Object.keys(DEFINITIONS)) {
  const held = new Set(known);
  return {
    find: vi.fn(async (_object: string, _params: any) => ({ data: [{ ...ROW }], total: 1 })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: vi.fn(async (name: string) => { held.add(name); return DEFINITIONS[name]; }),
    peekObjectSchema: (name: string) => (held.has(name) ? DEFINITIONS[name] : undefined),
  } as any;
}

const stubs = ['object-grid', 'object-gallery', 'object-timeline'];
const before: Record<string, unknown> = {};
beforeAll(() => {
  for (const name of stubs) {
    before[name] = ComponentRegistry.get(name);
    ComponentRegistry.register(name, () => <div data-testid={`${name}-stub`} />);
  }
});
afterAll(() => {
  for (const name of stubs) {
    if (before[name]) ComponentRegistry.register(name, before[name] as any);
    else ComponentRegistry.unregister(name);
  }
});
beforeEach(() => window.sessionStorage.clear());
afterEach(cleanup);

function mount(ds: any, over: Record<string, unknown> = {}) {
  const schema = {
    type: 'list-view', objectName: 'deal', viewType: 'grid', compactToolbar: false,
    columns: ['name', 'account', { field: 'account.industry' }],
    timeline: { startDateField: 'close_date', titleField: 'name' },
    appearance: { allowedVisualizations: ['grid', 'timeline'] },
    ...over,
  };
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView schema={schema as any} dataSource={ds} showViewSwitcher />
    </SchemaRendererProvider>,
  );
}
const reads = (ds: any, count: number) => waitFor(() => expect(ds.find).toHaveBeenCalledTimes(count));
const asked = (ds: any, read: number) => ds.find.mock.calls[read - 1][1];
const switchTo = async (name: string) => {
  const tab = await screen.findByRole('tab', { name });
  await act(async () => { tab.click(); });
};

/** No related column: with one, the list reads the definition before its rows. */
const NAME_ONLY = { columns: ['name', 'account'] };

describe('a table of records with lookups', () => {
  it('asks each related record for its name and the related column shown', async () => {
    const ds = source();
    mount(ds);
    await reads(ds, 1);
    expect(asked(ds, 1).$expand).toEqual(['account']);
    expect(asked(ds, 1).$expandFields).toEqual({ account: { object: 'account', fields: ['id', 'name', 'industry'] } });
  });

  it('asks the owner, the creator and the editor for the very same fields', async () => {
    const ds = source();
    mount(ds, { columns: ['name', 'owner', 'created_by', 'updated_by'] });
    await reads(ds, 1);
    expect(asked(ds, 1).$expandFields).toEqual({ owner: PEOPLE, created_by: PEOPLE, updated_by: PEOPLE });
  });

  it('asks for whole records until the definition is in hand, then for part of them', async () => {
    const ds = source(['deal']);
    mount(ds, NAME_ONLY);
    await reads(ds, 1);
    expect(asked(ds, 1).$expand).toEqual(['account']);
    expect(asked(ds, 1)).not.toHaveProperty('$expandFields');
    await act(async () => notifyDataChanged({ objectName: 'deal' }));
    await reads(ds, 2);
    expect(asked(ds, 2).$expandFields.account.fields).toEqual(['id', 'name']);
  });

  it('CONTROL: a source that cannot say what it has in hand is asked for whole records', async () => {
    const ds = source();
    delete ds.peekObjectSchema;
    mount(ds);
    await reads(ds, 1);
    expect(asked(ds, 1)).not.toHaveProperty('$expandFields');
  });

  it('a quiet read asks for what the rows on screen were asked for', async () => {
    const ds = source(['deal']);
    mount(ds, NAME_ONLY);
    await reads(ds, 1);
    await screen.findByTestId('object-grid-stub');
    await act(async () => announceActionWrite({ reread: true }));
    await reads(ds, 2);
    expect(asked(ds, 2)).toEqual(asked(ds, 1));
  });
});

/** One page of the table is as long as the window the timeline reads. */
const SAME_WINDOW = { pagination: { pageSize: 100 } };

describe('another view of the same rows', () => {
  it('reads them again whole, once, and not again on the way back', async () => {
    const ds = source();
    mount(ds, SAME_WINDOW);
    await reads(ds, 1);
    await switchTo('Timeline');
    await screen.findByTestId('object-timeline-stub');
    await reads(ds, 2);
    expect(asked(ds, 2).$expand).toEqual(['account']);
    expect(asked(ds, 2)).not.toHaveProperty('$expandFields');
    await switchTo('Grid');
    await screen.findByTestId('object-grid-stub');
    await act(async () => {});
    expect(ds.find).toHaveBeenCalledTimes(2);
  });

  it('CONTROL: rows that are whole already are not read again', async () => {
    const ds = source(['deal']);
    mount(ds, { ...NAME_ONLY, ...SAME_WINDOW });
    await reads(ds, 1);
    await switchTo('Timeline');
    await screen.findByTestId('object-timeline-stub');
    await act(async () => {});
    expect(ds.find).toHaveBeenCalledTimes(1);
  });

  it('reads them once when the other view reads a longer window anyway', async () => {
    const ds = source();
    mount(ds);
    await reads(ds, 1);
    await switchTo('Timeline');
    await screen.findByTestId('object-timeline-stub');
    await reads(ds, 2);
    await act(async () => {});
    expect(ds.find).toHaveBeenCalledTimes(2);
    expect(asked(ds, 2)).not.toHaveProperty('$expandFields');
  });

  it('opens with whole records', async () => {
    const ds = source();
    mount(ds, { viewType: 'timeline' });
    await reads(ds, 1);
    expect(asked(ds, 1)).not.toHaveProperty('$expandFields');
  });
});
