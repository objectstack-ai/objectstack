// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41809 — under a metadata store, the lookup cell reads the
 * target's definition from the store, never by name from the data source.
 *
 * Measured on the dev CRM: a record route's owner cell asked
 * `GET /meta/object/sys_user` (43 KB) beside the route's `?names=` read that
 * had already served the same definition. The cell now asks the store's
 * `getItem('object', name)`, which the provider answers from what the route's
 * reads hold (`MetadataProvider.queuedPresence-41809.test.tsx`).
 *
 * Pinned: under a store, the cell resolves its name through the store's
 * definition and the data source's `getObjectSchema` is never called; a
 * definition the store cannot read (`null`) leaves the key heuristic, as a
 * failed read did. CONTROL: with no store, the data source's
 * `getObjectSchema`, as before.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { LookupCellRenderer } from '../index';
import { SchemaRendererProvider, MetadataStoreCtx, type MetadataStore } from '@object-ui/react';

const EXPANDED = { id: 'rec1', req_number: '0001', req_name: 'Annual Maintenance' };

function makeDataSource(objectName: string, schema: unknown) {
  return {
    find: vi.fn(),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (object: string) => (object === objectName ? schema : null)),
  } as any;
}

function makeStore(objectName: string, schema: unknown) {
  const getItem = vi.fn(async (type: string, name: string) => (type === 'object' && name === objectName ? schema : null));
  const store = {
    getValue: () => ({ getItem }),
    subscribe: () => () => {},
  } as unknown as MetadataStore;
  return { store, getItem };
}

function mount(ds: any, reference: string, store: MetadataStore | null) {
  const cell = (
    <SchemaRendererProvider dataSource={ds}>
      <LookupCellRenderer value={{ ...EXPANDED }} field={{ type: 'lookup', reference } as any} />
    </SchemaRendererProvider>
  );
  return render(store ? <MetadataStoreCtx.Provider value={store}>{cell}</MetadataStoreCtx.Provider> : cell);
}

describe('objectstack#41809 — the lookup cell reads its target’s definition from the metadata store', () => {
  it('under a store: the store’s definition names the record, and the data source is not asked', async () => {
    const ds = makeDataSource('req_41809_a', { nameField: 'req_number' });
    const { store, getItem } = makeStore('req_41809_a', { nameField: 'req_name' });
    mount(ds, 'req_41809_a', store);
    await waitFor(() => expect(screen.getByText('Annual Maintenance')).toBeInTheDocument());
    expect(getItem).toHaveBeenCalledWith('object', 'req_41809_a');
    expect(ds.getObjectSchema).not.toHaveBeenCalled();
  });

  it('a definition the store cannot read leaves the key heuristic, and the data source is not asked', async () => {
    const ds = makeDataSource('req_41809_b', { nameField: 'req_name' });
    const { store, getItem } = makeStore('someone_else', { nameField: 'req_name' });
    mount(ds, 'req_41809_b', store);
    await waitFor(() => expect(getItem).toHaveBeenCalledWith('object', 'req_41809_b'));
    await waitFor(() => expect(screen.getByText('0001')).toBeInTheDocument());
    expect(ds.getObjectSchema).not.toHaveBeenCalled();
  });

  it('CONTROL: with no store, the data source’s getObjectSchema, as before', async () => {
    const ds = makeDataSource('req_41809_c', { nameField: 'req_name' });
    mount(ds, 'req_41809_c', null);
    await waitFor(() => expect(screen.getByText('Annual Maintenance')).toBeInTheDocument());
    expect(ds.getObjectSchema).toHaveBeenCalledWith('req_41809_c');
  });
});
