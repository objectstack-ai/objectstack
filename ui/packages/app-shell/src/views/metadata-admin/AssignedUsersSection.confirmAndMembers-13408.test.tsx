// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13408 — a permission set's Assigned Users: Remove asks first. The
 * same shape as the positions page (objectui#13337,
 * `PositionHoldersSection.confirmAndMembers-13337.test.tsx`).
 *
 *  - Remove on a direct grant opens a confirm that names the person and sends
 *    nothing; Cancel writes nothing; only the confirm deletes the grant row.
 *
 * objectstack#43085 — the section offers no Add. Since objectstack#42648 a new
 * grant needs an end date and a reason, which only Setup's Usage tab asks
 * for, so the section links that tab instead:
 *
 *  - no Add button, no picker, no membership read and no grant written;
 *  - inside a router, the Setup link names the set's Usage tab, with the
 *    holder's package where the host passes a holding;
 *  - CONTROL: with no router there is nothing to open, and no link is drawn.
 *
 * The picker cases this file held for objectui#13408 (members only) went with
 * the Add.
 */
import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { permissionSetUsageAddress } from '../setup/peopleAssignments';

const auth = { activeOrganization: { id: 'org_1' } as { id: string } | null };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ activeOrganization: auth.activeOrganization }),
}));

const grants = [{ id: 'grant_1', permission_set: 'crm_sales_user', user_id: 'u_1' }];
const users = [{ id: 'u_1', name: 'Dana Direct', email: 'dana@example.com' }];
/** `u_9` (QA Csv) was removed from `org_1`: no membership row names them there. */
let members: Array<{ id: string; user_id: string; organization_id: string }> = [];
let membershipRead: (() => never) | null = null;
const registered = {
  objects: [{ name: 'sys_user_permission_set' }, { name: 'sys_member' }] as Array<{ name: string }>,
};

const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_permission_set') return { data: grants };
    if (object === 'sys_user') {
      const ids: string[] = query?.$filter?.id?.$in ?? [];
      return { data: users.filter((u) => ids.includes(u.id)) };
    }
    if (object === 'sys_member') {
      if (membershipRead) membershipRead();
      const rows = members.filter((m) => m.organization_id === query?.$filter?.organization_id);
      return { data: rows.slice(query?.$skip ?? 0, (query?.$skip ?? 0) + (query?.$top ?? rows.length)) };
    }
    return { data: [] };
  }),
  create: vi.fn(async () => ({})),
  delete: vi.fn(async () => ({})),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => ({ objects: registered.objects, ensureType: async () => [] }),
}));

import { AssignedUsersSection } from './AssignedUsersSection';

const memberReads = () => adapter.find.mock.calls.filter(([o]) => o === 'sys_member');

async function mount() {
  render(<AssignedUsersSection permissionSetName="crm_sales_user" />);
  await waitFor(() => expect(screen.getByText('Dana Direct')).toBeInTheDocument());
}

beforeEach(() => {
  auth.activeOrganization = { id: 'org_1' };
  registered.objects = [{ name: 'sys_user_permission_set' }, { name: 'sys_member' }];
  membershipRead = null;
  members = [
    { id: 'm_1', user_id: 'u_1', organization_id: 'org_1' },
    { id: 'm_3', user_id: 'u_3', organization_id: 'org_1' },
    { id: 'm_9', user_id: 'u_9', organization_id: 'org_2' },
  ];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Remove on a direct grant confirms first and names the person (objectui#13408)', () => {
  it('opens a confirm naming the grantee and sends nothing; Cancel writes nothing', async () => {
    await mount();
    expect(screen.queryByTestId('assigned-user-remove-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByTestId('assigned-user-remove-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Remove Dana Direct from this permission set?');
    expect(adapter.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('assigned-user-remove-cancel'));
    await waitFor(() => expect(screen.queryByTestId('assigned-user-remove-dialog')).toBeNull());
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(screen.getByText('Dana Direct')).toBeInTheDocument();
  });

  it('deletes the grant row once confirmed', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByTestId('assigned-user-remove-confirm'));
    await waitFor(() => expect(adapter.delete).toHaveBeenCalledWith('sys_user_permission_set', 'grant_1'));
    expect(adapter.delete).toHaveBeenCalledTimes(1);
  });
});

describe('no Add: a new holder is added in Setup (objectstack#43085)', () => {
  it('offers no Add, reads no membership and writes no grant', async () => {
    await mount();
    expect(screen.queryByRole('button', { name: 'Add user' })).toBeNull();
    expect(screen.queryByText(/Click "Add user"/)).toBeNull();
    expect(memberReads()).toHaveLength(0);
    expect(adapter.create).not.toHaveBeenCalled();
    // The list and its Remove stay.
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it("inside a router, links the set's Usage tab in Setup", async () => {
    render(
      <MemoryRouter>
        <AssignedUsersSection permissionSetName="crm_sales_user" />
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('Dana Direct')).toBeInTheDocument());
    const link = within(screen.getByTestId('setup-assignments-link-permission')).getByRole('link');
    expect(link.getAttribute('href')).toBe(permissionSetUsageAddress('crm_sales_user'));
  });

  it("names the holder's package where the host passes a holding", async () => {
    render(
      <MemoryRouter>
        <AssignedUsersSection
          permissionSetName="crm_sales_user"
          holding={{ packageId: 'com.acme.crm', holders: ['com.acme.crm', 'com.acme.sales'] }}
        />
      </MemoryRouter>,
    );
    const block = await screen.findByTestId('setup-assignments-link-permission');
    const href = within(block).getByRole('link').getAttribute('href');
    expect(href).toBe(permissionSetUsageAddress('crm_sales_user', 'com.acme.crm'));
    expect(href).toContain('com.acme.crm');
  });

  it('CONTROL: with no router, no link is drawn', async () => {
    await mount();
    expect(screen.queryByTestId('setup-assignments-link-permission')).toBeNull();
  });
});
