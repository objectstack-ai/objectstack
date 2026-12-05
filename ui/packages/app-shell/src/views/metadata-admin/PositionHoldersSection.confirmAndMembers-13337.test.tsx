// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#13337 — a position's holders: Remove asks first, and the picker
 * offers the organization's members only.
 *
 *  - Remove opens a confirm that names the person and sends nothing; Cancel
 *    writes nothing; only the confirm deletes the assignment row;
 *  - Add reads the active organization's `sys_member` rows (every page) and
 *    hands the picker their user ids as its hard filter, so a user removed
 *    from the organization (no membership row) is not offered;
 *  - a refused membership read is said in the server's words and the picker
 *    stays shut; an organization with no members says so;
 *  - where the server judges no membership — no active organization, or no
 *    `sys_member` registered — the picker opens unfiltered and nothing is read.
 */
import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';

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

let assignments = [{ id: 'up_1', user_id: 'u_1', position: 'auditor' }];
const users = [{ id: 'u_1', name: 'Ada Auditor', email: 'ada@example.com' }];
/** `u_9` (QA Csv) was removed from `org_1`: no membership row names them there. */
let members: Array<{ id: string; user_id: string; organization_id: string }> = [];
let membershipRead: (() => never) | null = null;
const registered = { objects: [{ name: 'sys_user_position' }, { name: 'sys_member' }] as Array<{ name: string }> };

const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') return { data: assignments };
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
  useMetadata: () => ({ objects: registered.objects }),
}));

import { PositionHoldersSection } from './PositionHoldersSection';

const memberReads = () => adapter.find.mock.calls.filter(([o]) => o === 'sys_member');

async function mount() {
  render(<PositionHoldersSection name="auditor" />);
  await waitFor(() => expect(screen.getByText('Ada Auditor')).toBeInTheDocument());
}

beforeEach(() => {
  picker = null;
  auth.activeOrganization = { id: 'org_1' };
  registered.objects = [{ name: 'sys_user_position' }, { name: 'sys_member' }];
  membershipRead = null;
  assignments = [{ id: 'up_1', user_id: 'u_1', position: 'auditor' }];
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

describe('Remove holder confirms first and names the person (objectui#13337)', () => {
  it('opens a confirm naming the holder and sends nothing; Cancel writes nothing', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const dialog = await screen.findByTestId('position-holder-remove-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Remove Ada Auditor from this position?');
    expect(adapter.delete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('position-holder-remove-cancel'));
    await waitFor(() => expect(screen.queryByTestId('position-holder-remove-dialog')).toBeNull());
    expect(adapter.delete).not.toHaveBeenCalled();
  });

  it('deletes the assignment row once confirmed', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByTestId('position-holder-remove-confirm'));
    await waitFor(() => expect(adapter.delete).toHaveBeenCalledWith('sys_user_position', 'up_1'));
    expect(adapter.delete).toHaveBeenCalledTimes(1);
  });
});

describe("the holder picker offers the organization's members only (objectui#13337)", () => {
  it("reads the active organization's membership and hands the picker those users", async () => {
    await mount();
    expect(memberReads()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(memberReads()).toEqual([
      ['sys_member', { $filter: { organization_id: 'org_1' }, $top: 500, $skip: 0 }],
    ]);
    // `u_1` already holds the position, so it is left out too (objectstack#39439).
    expect(picker!.baseFilter).toEqual({ id: { $in: ['u_3'] } });
  });

  it('reads every page of the membership', async () => {
    members = Array.from({ length: 501 }, (_, i) => ({ id: `m_${i}`, user_id: `u_${i}`, organization_id: 'org_1' }));
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(memberReads().map(([, q]) => (q as { $skip: number }).$skip)).toEqual([0, 500]);
    // Every member but the holder `u_1` (objectstack#39439).
    expect((picker!.baseFilter as { id: { $in: string[] } }).id.$in).toHaveLength(500);
  });

  it("a refused membership read is said in the server's words and the picker stays shut", async () => {
    const sentence = 'Permission denied: sys_member.';
    membershipRead = () => {
      throw new Error(sentence);
    };
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(sentence);
    expect(picker?.open).toBe(false);
  });

  it('an organization with no members says so and opens no picker', async () => {
    members = [];
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This organization has no members to assign yet.');
    expect(picker?.open).toBe(false);
  });

  it('with no active organization the picker opens unfiltered and reads no membership', async () => {
    auth.activeOrganization = null;
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    // Unfiltered by membership; only the holders are left out (objectstack#39439).
    expect(picker!.baseFilter).toEqual({ id: { $nin: ['u_1'] } });
    expect(memberReads()).toHaveLength(0);
  });

  it('with no `sys_member` registered the picker opens unfiltered and reads no membership', async () => {
    registered.objects = [{ name: 'sys_user_position' }];
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    // Unfiltered by membership; only the holders are left out (objectstack#39439).
    expect(picker!.baseFilter).toEqual({ id: { $nin: ['u_1'] } });
    expect(memberReads()).toHaveLength(0);
  });
});

/**
 * objectstack#39439 — the same shape as a permission set's Add user: Add skips
 * a current holder, so the picker no longer offers one. Its title says holders
 * are not listed; when every member already holds the position it stays shut
 * and says so. With no holder there is nothing to leave out.
 */
describe('the holder picker leaves out people who already hold the position (objectstack#39439)', () => {
  it("offers the organization's members who do not hold it, and its title says holders are left out", async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(picker!.baseFilter).toEqual({ id: { $in: ['u_3'] } });
    expect(picker!.title).toBe(
      'Select organization members to assign this position to (people who already hold it are not listed)',
    );
  });

  it('when every member already holds the position, the picker stays shut and says why', async () => {
    members = [{ id: 'm_1', user_id: 'u_1', organization_id: 'org_1' }];
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Every member of this organization already holds this position.',
    );
    expect(picker?.open).toBe(false);
  });

  it('CONTROL: with no holder and no membership to judge, the picker opens unfiltered', async () => {
    assignments = [];
    registered.objects = [{ name: 'sys_user_position' }];
    render(<PositionHoldersSection name="auditor" />);
    await waitFor(() => expect(screen.getByText('Nobody holds this position yet.')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Add holder' }));
    await waitFor(() => expect(picker?.open).toBe(true));
    expect(picker!.baseFilter).toBeUndefined();
  });
});
