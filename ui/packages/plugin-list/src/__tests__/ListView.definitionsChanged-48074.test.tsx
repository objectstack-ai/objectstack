/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48074 — an open `list-view` takes up its object's definition when
 * it changed on the server (`notifyDefinitionsChanged` from `@object-ui/react`),
 * in place. The list's own share is what it asks the server for: a column that
 * became a lookup is read with its record. Before, it read the definition once.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act, cleanup, screen, waitFor } from '@testing-library/react';
import { SchemaRenderer, SchemaRendererProvider, notifyDefinitionsChanged } from '@object-ui/react';
// Registers `list-view`.
import '../index';

beforeEach(() => {
  // Best-effort metadata probes are not what these cases are about.
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' })));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
});

/** A query that should not come has this long to come. */
const quiet = () =>
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- only time proves that nothing is asked
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 150)));

const account = (owner: Record<string, unknown>) => ({
  name: 'account',
  fields: { name: { type: 'text', label: 'Name' }, owner: { label: 'Owner', ...owner } },
});
const TEXT = account({ type: 'text' });
const LOOKUP = account({ type: 'lookup', reference: 'person' });

async function mount() {
  const served = { definition: async (): Promise<unknown> => structuredClone(TEXT) };
  const ds = {
    find: vi.fn(async (object: string, _params: { $expand?: unknown }) => {
      const data = object === 'account' ? [{ id: '1', name: 'Acme', owner: 'p1' }] : [];
      return { data, total: data.length };
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(() => served.definition()),
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <SchemaRenderer schema={{ type: 'list-view', data: { provider: 'object', object: 'account' }, columns: ['name', 'owner'] } as any} />
    </SchemaRendererProvider>,
  );
  await screen.findByText('Acme');
  /** The list's own queries: a lookup cell may ask for the record it names. */
  const asked = () => ds.find.mock.calls.filter(([object]) => object === 'account').map(([, params]) => params);
  expect(asked()).toHaveLength(1);
  const publish = async (next: () => Promise<unknown>) => {
    served.definition = next;
    await act(async () => notifyDefinitionsChanged());
  };
  return { ds, publish, asked };
}

describe('list-view follows its object’s definition (objectstack#48074)', () => {
  it('a column that became a lookup is asked for with its record', async () => {
    const { publish, asked } = await mount();
    expect(asked()[0].$expand).toBeUndefined();
    await publish(async () => structuredClone(LOOKUP));
    await waitFor(() => expect(asked().slice(1).map((params) => params.$expand)).toEqual([['owner']]));
  });

  it('an equal definition asks for no rows again', async () => {
    const { ds, publish, asked } = await mount();
    const reads = ds.getObjectSchema.mock.calls.length;
    await publish(async () => structuredClone(TEXT));
    await waitFor(() => expect(ds.getObjectSchema.mock.calls.length).toBeGreaterThan(reads));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no rows are asked for again
    await quiet();
    expect(asked()).toHaveLength(1);
  });

  it('⛔ a definition that cannot be read again leaves the list as it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ds, publish, asked } = await mount();
    const reads = ds.getObjectSchema.mock.calls.length;
    await publish(async () => { throw new Error('503'); });
    await waitFor(() => expect(ds.getObjectSchema.mock.calls.length).toBeGreaterThan(reads));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the failed read changes nothing
    await quiet();
    expect(asked()).toHaveLength(1);
    expect(document.body.textContent).toContain('Acme');
  });
});
