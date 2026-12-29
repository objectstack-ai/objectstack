/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44863 — the advanced filter lists people for a `user` field that
 * names no target. The type fixes the target (`sys_user`), so the definition
 * may leave `reference` out; the picker asked for an object named `users`, was
 * refused and offered nobody. What is read is the object the picker asks for.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { SchemaRendererContext } from '@object-ui/react';
import { FilterBuilder, LookupValuePicker } from '../custom/filter-builder';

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

function renderRow(field: Record<string, unknown>, value: unknown, dataSource: unknown) {
  const onChange = vi.fn();
  render(
    <SchemaRendererContext.Provider value={{ dataSource } as never}>
      <FilterBuilder
        fields={[{ value: 'assigned_to', label: 'Assigned To', ...field }] as never}
        value={{ id: 'root', logic: 'and', conditions: [{ id: 'c1', field: 'assigned_to', operator: 'equals', value }] } as never}
        onChange={onChange}
      />
    </SchemaRendererContext.Provider>,
  );
  return onChange;
}

describe('the advanced filter on a `user` field without `reference` (objectstack#44863)', () => {
  it('asks for `sys_user`, lists the people by name and writes the id it picks', async () => {
    const ds = directory();
    const onChange = renderRow({ type: 'user' }, '', ds);
    fireEvent.click(screen.getByTestId('lookup-picker-assigned_to'));

    const person = await screen.findByText('Omar Haddad');
    expect(screen.getByText('Lin Xia')).toBeInTheDocument();
    expect(objectsAsked(ds)).toEqual(['sys_user']);

    fireEvent.click(person);
    expect(onChange.mock.calls.at(-1)![0].conditions[0]).toMatchObject({ value: 'usr_omar' });
  });

  it('names the person a stored row already holds', async () => {
    const ds = directory();
    renderRow({ type: 'user' }, 'usr_lin', ds);
    await waitFor(() => expect(screen.getByTestId('lookup-picker-assigned_to')).toHaveTextContent('Lin Xia'));
    expect(objectsAsked(ds)).toEqual(['sys_user']);
  });

  it('CONTROL — a lookup asks for the object it names, and one with no stated type does too', async () => {
    const ds = directory();
    renderRow({ type: 'lookup', referenceTo: 'crm_account' }, '', ds);
    fireEvent.click(screen.getByTestId('lookup-picker-assigned_to'));
    await waitFor(() => expect(objectsAsked(ds)).toEqual(['crm_account']));
    cleanup();

    const untyped = directory();
    render(
      <SchemaRendererContext.Provider value={{ dataSource: untyped } as never}>
        <LookupValuePicker
          field={{ value: 'site', label: 'Site', referenceTo: 'crm_site' }}
          value=""
          multiple={false}
          onChange={vi.fn()}
        />
      </SchemaRendererContext.Provider>,
    );
    fireEvent.click(screen.getByTestId('lookup-picker-site'));
    await waitFor(() => expect(objectsAsked(untyped)).toEqual(['crm_site']));
  });
});
