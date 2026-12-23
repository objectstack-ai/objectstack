// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#32868 — the Assigned users section's holder rows, after
 * objectstack#32807 and the server's objectstack#32867. Item 1 pinned the Add
 * pick; the section has had no Add since objectstack#43085, so it went with it.
 *
 *  - item 2: a user with a direct grant read with no `id`, who also holds the
 *    set through a position, shows the "held via a position" hint, and no
 *    Remove.
 *
 * CONTROL: one holder, the rows read as before.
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

afterEach(() => {
  cleanup();
  mockAdapter.find.mockClear();
  mockAdapter.create.mockClear();
  mockAdapter.delete.mockClear();
});

const HINT = /Held via a position/;

function seedRows(grants: any[]) {
  data.sys_user_permission_set = grants;
  data.sys_user_position = [
    { id: 'up_l', user_id: 'u_lead', position: 'crm_lead' },
    { id: 'up_p', user_id: 'u_pos', position: 'crm_lead' },
    { id: 'up_s', user_id: 'u_sales', position: 'crm_lead' },
  ];
  data.sys_user = [
    { id: 'u_lead', name: 'Lead Lee' },
    { id: 'u_pos', name: 'Pos Pia' },
    { id: 'u_sales', name: 'Sales Sam' },
    { id: 'u_bare', name: 'Bare Bo' },
  ];
  positions = [{ name: 'crm_lead', permissionSets: ['sales_rep'] }];
}

const rowOf = (name: string) => screen.getByText(name).closest('li') as HTMLElement;

describe('a direct grant read with no id, beside a position (objectstack#32868 item 2)', () => {
  it('shows the position hint and no Remove', async () => {
    seedRows([{ permission_set: 'sales_rep', user_id: 'u_lead' }]);
    render(<AssignedUsersSection permissionSetName="sales_rep" />);
    await waitFor(() => expect(screen.getByText('Lead Lee')).toBeTruthy());
    const row = rowOf('Lead Lee');
    expect(within(row).getByText('direct')).toBeTruthy();
    expect(within(row).getByText('via position crm_lead')).toBeTruthy();
    expect(within(row).getByTitle(HINT)).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('CONTROL one holder: a position-only row keeps the hint, an id-less direct-only row shows neither, a removable grant keeps its Remove', async () => {
    seedRows([
      { permission_set: 'sales_rep', user_id: 'u_bare' },
      { id: 'g_sales', permission_set: 'sales_rep', user_id: 'u_sales' },
    ]);
    render(<AssignedUsersSection permissionSetName="sales_rep" />);
    await waitFor(() => expect(screen.getByText('Pos Pia')).toBeTruthy());

    expect(within(rowOf('Pos Pia')).getByTitle(HINT)).toBeTruthy();
    expect(within(rowOf('Pos Pia')).queryByRole('button', { name: 'Remove' })).toBeNull();

    expect(within(rowOf('Bare Bo')).queryByTitle(HINT)).toBeNull();
    expect(within(rowOf('Bare Bo')).queryByRole('button', { name: 'Remove' })).toBeNull();

    // A removable direct grant beside a position: Remove, and no hint.
    expect(within(rowOf('Sales Sam')).queryByTitle(HINT)).toBeNull();
    fireEvent.click(within(rowOf('Sales Sam')).getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));
    await waitFor(() => expect(mockAdapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'g_sales'));
    expect(mockAdapter.delete).toHaveBeenCalledTimes(1);
  });
});
