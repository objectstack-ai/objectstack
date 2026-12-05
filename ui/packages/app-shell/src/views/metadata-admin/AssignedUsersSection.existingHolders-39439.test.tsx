// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39439 item 7 — 权限集授权 → 添加用户 offered people who already
 * hold the set, unmarked. Picking one did nothing: the add skips a holder
 * silently. The picker now offers only members who do not hold the set yet —
 * by a direct grant or through a position — and its title says that holders are
 * left out; when every member already holds it, the picker stays shut and says
 * so.
 */

import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

interface PickerProps {
  open: boolean;
  title?: string;
  baseFilter?: unknown;
  onSelectRecords: (records: any[]) => void;
}
let picker: PickerProps | null = null;
vi.mock('@object-ui/fields', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/fields')>()),
  RecordPickerDialog: (props: PickerProps) => {
    picker = props;
    return null;
  },
}));

const auth = { activeOrganization: { id: 'org_1' } as { id: string } | null };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ activeOrganization: auth.activeOrganization }),
}));

/** 李工 (`u_li`) holds 服务工程师 directly; Wang (`u_wang`) and Zhao (`u_zhao`) do not. */
let grants: Array<Record<string, unknown>> = [];
const users = [
  { id: 'u_li', name: '李工', email: 'li@example.com' },
  { id: 'u_wang', name: 'Wang', email: 'wang@example.com' },
  { id: 'u_zhao', name: 'Zhao', email: 'zhao@example.com' },
];
let members: Array<{ id: string; user_id: string; organization_id: string }> = [];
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

async function mountAndOpen() {
  render(<AssignedUsersSection permissionSetName="service_engineer" />);
  await waitFor(() => expect(screen.getByText('李工')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'Add user' }));
}

beforeEach(() => {
  picker = null;
  auth.activeOrganization = { id: 'org_1' };
  registered.objects = [{ name: 'sys_user_permission_set' }, { name: 'sys_member' }];
  grants = [{ id: 'grant_li', permission_set: 'service_engineer', user_id: 'u_li' }];
  members = [
    { id: 'm_li', user_id: 'u_li', organization_id: 'org_1' },
    { id: 'm_wang', user_id: 'u_wang', organization_id: 'org_1' },
    { id: 'm_zhao', user_id: 'u_zhao', organization_id: 'org_1' },
  ];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the add picker leaves out people who already hold the set (objectstack#39439 item 7)', () => {
  it("offers the organization's members who do not hold it, and its title says holders are left out", async () => {
    await mountAndOpen();
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(picker!.baseFilter).toEqual({ id: { $in: ['u_wang', 'u_zhao'] } });
    expect(picker!.title).toBe('Select organization members to assign (people who already hold this set are not listed)');
  });

  it('with no membership to judge, it still leaves the holders out', async () => {
    registered.objects = [{ name: 'sys_user_permission_set' }];
    await mountAndOpen();
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(picker!.baseFilter).toEqual({ id: { $nin: ['u_li'] } });
  });

  it('when every member already holds the set, the picker stays shut and says why', async () => {
    grants = members.map((m, i) => ({ id: `grant_${i}`, permission_set: 'service_engineer', user_id: m.user_id }));
    await mountAndOpen();
    expect(await screen.findByRole('alert')).toHaveTextContent('Every member of this organization already holds this permission set.');
    expect(picker?.open).toBe(false);
  });
});
