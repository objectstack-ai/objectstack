/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44863 — a quick-filter chip on a `user` field that names no
 * `reference` lists people. The type fixes the target (`sys_user`), so the
 * object definition may leave it out; the chip's picker asked for an object
 * named `users`, was refused and offered nobody. What is read is the object the
 * chip asks for.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import type { DataSource } from '@object-ui/types';
import { SchemaRendererProvider } from '@object-ui/react';
import { UserFilters } from '../UserFilters';

afterEach(cleanup);

const PEOPLE = [
  { id: 'usr_lin', name: 'Lin Xia', email: 'lin.xia@example.com' },
  { id: 'usr_omar', name: 'Omar Haddad', email: 'omar.haddad@example.com' },
];

/** The people live in `sys_user`; any other object is refused, as the server refuses it. */
function directory() {
  return {
    find: vi.fn(async (object: string, params?: { $filter?: { id?: { $in?: string[] } } }) => {
      if (object !== 'sys_user') throw new Error(`Object '${object}' not found`);
      const ids = params?.$filter?.id?.$in;
      return { data: ids ? PEOPLE.filter((p) => ids.includes(p.id)) : PEOPLE };
    }),
    getObjectSchema: vi.fn(async (object: string) =>
      object === 'sys_user'
        ? { name: 'sys_user', nameField: 'name', fields: { name: { type: 'text' }, email: { type: 'email' } } }
        : undefined,
    ),
  };
}

const objectsAsked = (ds: ReturnType<typeof directory>) => [...new Set(ds.find.mock.calls.map(([object]) => object))];

describe('the quick filter on a `user` field without `reference` (objectstack#44863)', () => {
  it('asks for `sys_user`, lists the people by name and filters by the id it picks', async () => {
    const ds = directory();
    const onFilterChange = vi.fn();
    render(
      <SchemaRendererProvider dataSource={ds as unknown as DataSource}>
        <UserFilters
          config={{ element: 'dropdown', fields: [{ field: 'assigned_to' }] }}
          objectDef={{ name: 'work_order', fields: { assigned_to: { type: 'user', label: 'Assigned To' } } }}
          data={[]}
          onFilterChange={onFilterChange}
        />
      </SchemaRendererProvider>,
    );
    fireEvent.click(screen.getByTestId('filter-badge-assigned_to'));
    fireEvent.click(screen.getByTestId('lookup-picker-assigned_to'));

    const person = await screen.findByText('Omar Haddad');
    expect(screen.getByText('Lin Xia')).toBeTruthy();
    expect(objectsAsked(ds)).toEqual(['sys_user']);

    fireEvent.click(person);
    expect(onFilterChange.mock.calls.at(-1)![0]).toEqual([['assigned_to', 'in', ['usr_omar']]]);
  });
});
