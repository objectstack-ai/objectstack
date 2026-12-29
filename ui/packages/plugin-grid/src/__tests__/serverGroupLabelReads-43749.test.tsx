/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43749 — a list grouped by a lookup read the names of all its
 * groups in one request, with every id in the address. The server refuses an
 * address over 16 KB (HTTP 431), so above about 600 groups every header showed
 * a stored id. The double below refuses such a read the same way.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import type { DataSource } from '@object-ui/types';

import { useServerGroupHeaders } from '../useServerGrouping';

const ID_LIMIT = 600;
const idOf = (i: number) => `acc_${String(i).padStart(12, '0')}`;

interface LabelRead { $filter: { id: { $in: string[] } }; $top: number }

function sourceOf(groups: number, refuse: (ids: string[]) => boolean = () => false) {
  const find = vi.fn(async (_object: string, params: LabelRead) => {
    const ids = params.$filter.id.$in;
    if (ids.length > ID_LIMIT || refuse(ids)) throw new Error('Request Header Fields Too Large');
    return { data: ids.slice(0, params.$top).map((id) => ({ id, name: `Company ${Number(id.slice(4))}` })) };
  });
  return {
    find,
    getObjectSchema: vi.fn(async () => ({ name: 'crm_account', nameField: 'name', fields: { name: { type: 'text' } } })),
    queryGroupHeaders: vi.fn(async () => Array.from({ length: groups }, (_, i) => ({ account: idOf(i), count: 1 }))),
  };
}

const FIELDS = [{ field: 'account' }] as never;
const OBJECT_FIELDS = { account: { type: 'lookup', reference: 'crm_account' } } as never;

async function headersOf(source: ReturnType<typeof sourceOf>) {
  const { result } = renderHook(() => useServerGroupHeaders({
    enabled: true,
    dataSource: source as unknown as DataSource,
    objectName: 'crm_activity',
    fields: FIELDS,
    aggregations: undefined,
    objectFields: OBJECT_FIELDS,
    reloadKey: '0',
  }));
  await waitFor(() => expect(result.current.loading).toBe(false));
  expect(result.current.error).toBeNull();
  return result.current;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('the names of a grouped list\'s lookup groups (objectstack#43749)', () => {
  it('names every one of 703 groups, asking for no id twice', async () => {
    const source = sourceOf(703);
    const { headers, keyLabels } = await headersOf(source);
    expect(headers?.[0]).toHaveLength(703);
    expect(Object.keys(keyLabels.account)).toHaveLength(703);
    expect(keyLabels.account[idOf(0)]).toBe('Company 0');
    expect(keyLabels.account[idOf(702)]).toBe('Company 702');
    const asked = source.find.mock.calls.flatMap(([, params]) => params.$filter.id.$in);
    expect(asked).toHaveLength(703);
    expect(new Set(asked).size).toBe(703);
  });

  it('a read that fails leaves only its own groups unnamed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = sourceOf(703, (ids) => ids.includes(idOf(0)));
    const { headers, keyLabels } = await headersOf(source);
    expect(headers?.[0]).toHaveLength(703);
    expect(keyLabels.account[idOf(0)]).toBeUndefined();
    expect(keyLabels.account[idOf(702)]).toBe('Company 702');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('CONTROL — a list with few groups still sends one read', async () => {
    const source = sourceOf(3);
    const { keyLabels } = await headersOf(source);
    expect(Object.values(keyLabels.account)).toEqual(['Company 0', 'Company 1', 'Company 2']);
    expect(source.find).toHaveBeenCalledTimes(1);
    expect(source.getObjectSchema).toHaveBeenCalledTimes(1);
  });
});
