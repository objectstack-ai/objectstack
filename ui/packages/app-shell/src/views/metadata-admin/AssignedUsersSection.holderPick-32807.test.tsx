// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#32807 — the Assigned users section's grant rows, after
 * objectstack#32774 (ADR-0150 D3/D5/D8):
 *
 *  - item 5: a grant row read with no `id` is shown with no Remove, and no
 *    delete is ever sent for it.
 *
 * Items 1, 2 and 4 pinned the Add pick; the section has had no Add since
 * objectstack#43085, so they went with it.
 *
 * CONTROL: with no holding (one holder), every request and screen is as before.
 */

import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AssignedUsersSection } from './AssignedUsersSection';

vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => mockAdapter,
  useMetadata: () => mockMetadataStore,
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

let positions: Array<Record<string, unknown>> = [];
const mockMetadataStore = { ensureType: vi.fn(async () => positions) };

const data: Record<string, any[]> = {};
function seed() {
  data.sys_user_permission_set = [
    { id: 'g_sales', permission_set: 'sales_rep', permission_set_package: 'com.acme.sales', user_id: 'u_sales' },
    { id: 'g_crm', permission_set: 'sales_rep', permission_set_package: 'com.acme.crm', user_id: 'u_crm' },
    { id: 'g_bare', permission_set: 'sales_rep', permission_set_package: null, user_id: 'u_bare' },
  ];
  data.sys_user_position = [{ id: 'up_l', user_id: 'u_lead', position: 'crm_lead' }];
  data.sys_user = [
    { id: 'u_sales', name: 'Sales Sam' },
    { id: 'u_crm', name: 'Crm Cora' },
    { id: 'u_bare', name: 'Bare Bo' },
    { id: 'u_lead', name: 'Lead Lee' },
  ];
  positions = [];
}

const mockAdapter = {
  find: vi.fn(async (object: string, query: any) => {
    const rows = data[object] ?? [];
    const filter = query?.$filter ?? {};
    return rows.filter((r) =>
      Object.entries(filter).every(([k, v]: [string, any]) => {
        if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.includes(r[k]);
        return r[k] === v;
      }),
    );
  }),
  create: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};

const TWO = ['com.acme.crm', 'com.acme.sales'];

afterEach(() => {
  cleanup();
  mockAdapter.find.mockClear();
  mockAdapter.create.mockClear();
  mockAdapter.delete.mockClear();
});

describe('a grant row read with no id has no Remove (objectstack#32807 item 5)', () => {
  it('an unresolved grant with no id is listed with no Remove', async () => {
    seed();
    data.sys_user_permission_set.push({ permission_set: 'sales_rep', permission_set_package: null, user_id: 'u_lead' });
    render(<AssignedUsersSection permissionSetName="sales_rep" holding={{ packageId: 'com.acme.sales', holders: TWO }} />);
    const block = await screen.findByTestId('assigned-users-unresolved');
    expect(within(block).getByText('Lead Lee')).toBeTruthy();
    expect(within(block).queryByTestId('assigned-users-unresolved-remove-u_lead')).toBeNull();
    // CONTROL: the unresolved grant with an id keeps its Remove, by that id.
    fireEvent.click(within(block).getByTestId('assigned-users-unresolved-remove-u_bare'));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));
    await waitFor(() => expect(mockAdapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'g_bare'));
    expect(mockAdapter.delete).toHaveBeenCalledTimes(1);
  });

  it("a direct grant with no id is listed with no Remove, and never displaces the same user's removable grant", async () => {
    seed();
    data.sys_user_permission_set = [
      { permission_set: 'sales_rep', user_id: 'u_lead' },
      { id: 'g_sales', permission_set: 'sales_rep', user_id: 'u_sales' },
      { permission_set: 'sales_rep', user_id: 'u_sales' },
    ];
    render(<AssignedUsersSection permissionSetName="sales_rep" />);
    await waitFor(() => expect(screen.getByText('Lead Lee')).toBeTruthy());
    const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;
    expect(within(rowOf('Lead Lee')).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(within(rowOf('Lead Lee')).queryByTitle(/Held via a position/)).toBeNull();

    fireEvent.click(within(rowOf('Sales Sam')).getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));
    await waitFor(() => expect(mockAdapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'g_sales'));
    expect(mockAdapter.delete).toHaveBeenCalledTimes(1);
  });
});

describe('CONTROL: one holder, every request and screen as before (objectstack#32807)', () => {
  it('each direct grant is removed by its own id, and the section offers no Add', async () => {
    seed();
    data.sys_user_position = [];
    render(<AssignedUsersSection permissionSetName="sales_rep" />);
    await waitFor(() => expect(screen.getByText('Bare Bo')).toBeTruthy());
    expect(screen.queryByTestId('assigned-users-unresolved')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(3);
    expect(mockAdapter.find.mock.calls.find(([o]) => o === 'sys_user_permission_set')?.[1]).toEqual({
      $filter: { permission_set: 'sales_rep' },
      $top: 500,
    });

    expect(screen.queryByText('Add user')).toBeNull();

    const bare = screen.getByText('Bare Bo').closest('li') as HTMLElement;
    fireEvent.click(within(bare).getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));
    await waitFor(() => expect(mockAdapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'g_bare'));
    expect(mockAdapter.create).not.toHaveBeenCalled();
  });
});
