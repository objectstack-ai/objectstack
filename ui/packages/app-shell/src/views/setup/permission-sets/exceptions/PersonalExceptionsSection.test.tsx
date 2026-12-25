// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41281 — a permission set's personal exceptions on its usage tab,
 * rendered against a fake data source:
 *
 *  - each listed row shows its end (marked when it has none or ends within 30
 *    days), its reason and who added it; an ended row is not listed; a row of
 *    another app's set of the same name is not this set's;
 *  - a row the platform maintains is listed as granted by the system, offers
 *    no write and is not counted;
 *  - 给某个人单独开 requires a person, an end and a reason (said inline, never
 *    an alert) and writes them; a person's ended row is replaced in one
 *    atomic batch, and a refused batch leaves it as it was;
 *  - 补填到期 updates the row's end; 提前结束 asks, then sets the end to now
 *    (an update, never a delete); Cancel writes nothing;
 *  - a refused write is said in the server's words, a concurrent change
 *    re-reads and says so, a refused read is said, never drawn as empty;
 *  - a caller without the row grant sees the rows with every write control
 *    absent and one line saying so;
 *  - the Chinese copy is the mockup's.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SaveNotConfirmedError } from '@object-ui/core';

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
}));

const grants = { write: true, edit: true };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ can: (_o: string, g: string) => grants.write && (g !== 'update' || grants.edit), hasCapabilities: () => true }),
}));

const locale = { value: 'en' };
vi.mock('../../../metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => locale.value,
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLocalization: () => ({ timezone: 'Asia/Shanghai' }),
}));

const toasts: string[] = [];
vi.mock('sonner', () => ({ toast: { success: (m: string) => toasts.push(m), error: (m: string) => toasts.push(m) } }));

type Row = Record<string, unknown>;
let rows: Row[] = [];
const people = [
  { id: 'u_1', name: 'Wang Fang', email: 'wangfang@acme.cn' },
  { id: 'u_2', name: 'Li Na', email: 'lina@acme.cn' },
  { id: 'u_3', name: 'Wu Hao', email: 'wuhao@acme.cn' },
  { id: 'u_4', name: 'Zhang Wei', email: 'zhangwei@acme.cn' },
  { id: 'u_5', name: 'Chen Jing', email: 'chenjing@acme.cn' },
  { id: 'u_9', name: 'Admin Lin', email: 'lin@acme.cn' },
];
const members = ['u_1', 'u_2', 'u_3', 'u_4', 'u_5', 'u_9'].map((u, i) => ({ id: `m_${i}`, user_id: u, organization_id: 'org_1' }));
let readRefusal: Error | null = null;
let writeRefusal: Error | null = null;
let nextId = 100;

const inFilter = (ids: unknown) => (ids as { $in?: string[] } | undefined)?.$in ?? null;

const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_permission_set') {
      if (readRefusal) throw readRefusal;
      return { data: rows.filter((r) => r.permission_set === query?.$filter?.permission_set) };
    }
    if (object === 'sys_user') {
      const ids = inFilter(query?.$filter?.id);
      return { data: ids ? people.filter((p) => ids.includes(p.id)) : people };
    }
    if (object === 'sys_member') return { data: members.slice(query?.$skip ?? 0, (query?.$skip ?? 0) + query.$top) };
    return { data: [] };
  }),
  create: vi.fn(async (_object: string, body: Row) => {
    if (writeRefusal) throw writeRefusal;
    const row = { id: `ups_${nextId++}`, organization_id: 'org_1', granted_by: 'u_9', created_at: new Date(NOW).toISOString(), ...body };
    rows.push(row);
    return row;
  }),
  update: vi.fn(async (_object: string, id: string, body: Row) => {
    if (writeRefusal) throw writeRefusal;
    const row = rows.find((r) => r.id === id);
    if (!row) throw Object.assign(new Error('gone'), { code: 'RECORD_NOT_FOUND' });
    Object.assign(row, body);
    return row;
  }),
  delete: vi.fn(async (_object: string, id: string) => {
    rows = rows.filter((r) => r.id !== id);
    return {};
  }),
  // The cross-object `POST /batch`: every op commits, or none does.
  batchTransaction: vi.fn(async (ops: { object: string; action: string; id?: string; data?: Row }[]) => {
    if (writeRefusal) throw writeRefusal;
    let next = rows.filter((r) => !ops.some((o) => o.action === 'delete' && o.id === r.id));
    for (const o of ops.filter((op) => op.action === 'create')) {
      next = [...next, { id: `ups_${nextId++}`, organization_id: 'org_1', granted_by: 'u_9', created_at: new Date(NOW).toISOString(), ...o.data }];
    }
    rows = next;
    return {};
  }),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => ({ objects: [{ name: 'sys_user_permission_set' }, { name: 'sys_member' }] }),
}));

import { PersonalExceptionsSection } from './PersonalExceptionsSection';

const iso = (ms: number) => new Date(ms).toISOString();

function seed() {
  rows = [
    // A legacy exception: written by an administrator, with no end.
    { id: 'ups_1', user_id: 'u_1', permission_set: 'crm_sales_mgr', organization_id: 'org_1', granted_by: 'u_9', reason: 'Covering east', created_at: '2026-09-02T02:00:00.000Z' },
    // Ends 2026-12-20 (stored as the next day's Shanghai midnight): within 30 days.
    { id: 'ups_2', user_id: 'u_2', permission_set: 'crm_sales_mgr', organization_id: 'org_1', granted_by: 'u_9', valid_until: '2026-12-20T16:00:00.000Z', reason: 'Q4 audit', created_at: '2026-12-01T02:00:00.000Z' },
    // Ends far ahead.
    { id: 'ups_3', user_id: 'u_3', permission_set: 'crm_sales_mgr', organization_id: 'org_1', granted_by: 'u_9', valid_until: '2027-06-30T16:00:00.000Z', reason: 'Project Atlas', created_at: '2026-10-01T02:00:00.000Z' },
    // Ended: not listed.
    { id: 'ups_4', user_id: 'u_4', permission_set: 'crm_sales_mgr', organization_id: 'org_1', granted_by: 'u_9', valid_until: iso(NOW - 3 * DAY), reason: 'Old' },
    // The platform's: listed as granted by the system, never counted.
    { id: 'ups_5', user_id: 'u_9', permission_set: 'crm_sales_mgr', organization_id: 'org_1', granted_by: null },
    // Another app's set of the same name: not this set's.
    { id: 'ups_6', user_id: 'u_5', permission_set: 'crm_sales_mgr', permission_set_package: 'com.other.app', organization_id: 'org_1', granted_by: 'u_9', reason: 'x' },
  ];
}

const changed = vi.fn();

async function mount(props: Partial<React.ComponentProps<typeof PersonalExceptionsSection>> = {}) {
  const view = render(
    <PersonalExceptionsSection
      setName="crm_sales_mgr"
      setLabel="Sales manager"
      packageId="com.example.crm"
      highPrivilege={null}
      onChanged={changed}
      {...props}
    />,
  );
  await waitFor(() => expect(screen.queryByTestId('permission-set-exceptions-loading')).toBeNull());
  return view;
}

const shownUsers = () => screen.queryAllByTestId('permission-set-exception').map((r) => r.getAttribute('data-user'));
const rowOf = (user: string) => screen.getAllByTestId('permission-set-exception').find((r) => r.getAttribute('data-user') === user)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  seed();
  grants.write = true;
  grants.edit = true;
  locale.value = 'en';
  readRefusal = null;
  writeRefusal = null;
  toasts.length = 0;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('the rows', () => {
  it('lists the set’s rows in force: no end first, then the soonest end, system rows last', async () => {
    await mount();
    expect(shownUsers()).toEqual(['u_1', 'u_2', 'u_3', 'u_9']);
    expect(screen.getByText('Personal exceptions (3)')).toBeInTheDocument();
  });

  it('marks a row with no end and offers to add one; marks an end within 30 days', async () => {
    await mount();
    const wang = rowOf('u_1');
    expect(within(wang).getByTestId('permission-set-exception-no-end')).toHaveTextContent('Long-term · no end date');
    expect(within(wang).getByTestId('permission-set-exception-fix')).toBeInTheDocument();
    expect(wang).toHaveTextContent('Covering east');
    expect(wang).toHaveTextContent('Admin Lin');
    expect(wang).toHaveTextContent('2026-09-02');

    const li = rowOf('u_2');
    expect(within(li).getByTestId('permission-set-exception-until')).toHaveTextContent('Until 2026-12-20');
    expect(within(li).getByTestId('permission-set-exception-soon')).toHaveTextContent('(6 days left)');
    expect(within(li).queryByTestId('permission-set-exception-fix')).toBeNull();
    expect(within(rowOf('u_3')).queryByTestId('permission-set-exception-soon')).toBeNull();
  });

  it('a set the account was created with is not marked as missing an end; a legacy row beside it is', async () => {
    rows = rows.map((r) => (r.id === 'ups_3' ? { ...r, valid_until: null, reason: null, granted_at_account_creation: true } : r));
    const view = await mount();
    expect(shownUsers()).toEqual(['u_1', 'u_2', 'u_3', 'u_9']);
    const created = rowOf('u_3');
    expect(within(created).getByTestId('permission-set-exception-until')).toHaveTextContent('Long-term · given when the account was created');
    expect(within(created).queryByTestId('permission-set-exception-no-end')).toBeNull();
    expect(within(created).queryByTestId('permission-set-exception-fix')).toBeNull();
    expect(within(created).getByTestId('permission-set-exception-end')).toBeInTheDocument();
    expect(within(rowOf('u_1')).getByTestId('permission-set-exception-no-end')).toBeInTheDocument();
    expect(within(rowOf('u_1')).getByTestId('permission-set-exception-fix')).toBeInTheDocument();
    expect(screen.getByText('Personal exceptions (3)')).toBeInTheDocument();
    view.unmount();
    locale.value = 'zh-CN';
    await mount();
    expect(rowOf('u_3')).toHaveTextContent('长期 · 创建账号时授予');
  });

  it('a row the platform maintains is granted by the system and offers no write', async () => {
    await mount();
    const sys = rowOf('u_9');
    expect(sys).toHaveTextContent('Long-term (granted by the system)');
    expect(sys).toHaveTextContent('Maintained by the platform');
    expect(within(sys).queryByTestId('permission-set-exception-end')).toBeNull();
    expect(within(sys).queryByTestId('permission-set-exception-fix')).toBeNull();
  });

  it('an organization-admin reconcile row attributed to a person is added by the system, not by that person', async () => {
    rows = [{ id: 'ups_7', user_id: 'u_9', permission_set: 'organization_admin', organization_id: 'org_1', granted_by: 'u_2', reason: 'auto-org-admin-grant: member promoted' }];
    await mount({ setName: 'organization_admin', packageId: null });
    const sys = rowOf('u_9');
    expect(sys).toHaveTextContent('Long-term (granted by the system)');
    expect(sys).toHaveTextContent('System');
    expect(sys).not.toHaveTextContent('Li Na');
  });

  it('the reconcile marker typed into the reason of this set is just text: an exception with its controls', async () => {
    rows = rows.map((r) => (r.id === 'ups_3' ? { ...r, reason: 'auto-org-admin-grant: looks official' } : r));
    await mount();
    expect(within(rowOf('u_3')).getByTestId('permission-set-exception-end')).toBeInTheDocument();
    expect(screen.getByText('Personal exceptions (3)')).toBeInTheDocument();
  });

  it('a row with no granter written by hand before 18.0 reads as the platform’s: no control, not counted (ruling 7739654351)', async () => {
    rows = rows.map((r) => (r.id === 'ups_1' ? { ...r, granted_by: null } : r));
    await mount();
    const old = rowOf('u_1');
    expect(old).toHaveTextContent('Long-term (granted by the system)');
    expect(within(old).queryByTestId('permission-set-exception-fix')).toBeNull();
    expect(within(old).queryByTestId('permission-set-exception-end')).toBeNull();
    expect(screen.getByText('Personal exceptions (2)')).toBeInTheDocument();
  });

  it('says there are none when nobody has the set directly', async () => {
    rows = [];
    await mount();
    expect(screen.getByTestId('permission-set-exceptions-empty')).toHaveTextContent('No personal exceptions.');
    expect(screen.getByText('Personal exceptions (0)')).toBeInTheDocument();
  });

  it('says a refused read in the server’s words, never as empty, and retries', async () => {
    readRefusal = Object.assign(new Error('Store unreachable: sys_user_permission_set'), { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 });
    await mount();
    expect(screen.getByTestId('permission-set-exceptions-read-failed')).toHaveTextContent('sys_user_permission_set');
    expect(screen.queryByTestId('permission-set-exceptions-empty')).toBeNull();
    readRefusal = null;
    fireEvent.click(screen.getByText('Try again'));
    await waitFor(() => expect(shownUsers()).toEqual(['u_1', 'u_2', 'u_3', 'u_9']));
  });
});

describe('adding an exception', () => {
  async function openAdd() {
    await mount();
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add'));
    await waitFor(() => expect(screen.getAllByTestId('permission-set-exceptions-add-option').length).toBeGreaterThan(0));
  }

  it('offers only people who do not have it directly, and defaults the end to 30 days out', async () => {
    await openAdd();
    const offered = screen.getAllByTestId('permission-set-exceptions-add-option').map((o) => o.getAttribute('data-user'));
    // u_1, u_2, u_3 hold an exception and u_9 a system grant; u_4's ended and u_5's is another app's set.
    expect(offered.sort()).toEqual(['u_4', 'u_5']);
    expect(screen.getByTestId('permission-set-exceptions-add-end')).toHaveValue('2027-01-13');
  });

  it('marks the chosen person with a tint and a check, not the hover shade; aria-selected follows the choice', async () => {
    await openAdd();
    const option = (id: string) => screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === id)!;
    expect(screen.queryByTestId('permission-set-exceptions-add-option-check')).toBeNull();
    fireEvent.click(option('u_5'));
    expect(option('u_5')).toHaveAttribute('aria-selected', 'true');
    expect(option('u_5')).toHaveClass('bg-primary/10');
    expect(within(option('u_5')).getByTestId('permission-set-exceptions-add-option-check')).toBeInTheDocument();
    expect(option('u_4')).toHaveAttribute('aria-selected', 'false');
    expect(option('u_4')).not.toHaveClass('bg-primary/10');
    fireEvent.click(option('u_4'));
    expect(within(option('u_4')).getByTestId('permission-set-exceptions-add-option-check')).toBeInTheDocument();
    expect(screen.getAllByTestId('permission-set-exceptions-add-option-check')).toHaveLength(1);
  });

  it('requires a person, then a reason, inline; nothing is written until both are there', async () => {
    await openAdd();
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    expect(screen.getByTestId('permission-set-exceptions-add-missing')).toHaveTextContent('Choose a member');
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_5')!);
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    expect(screen.getByTestId('permission-set-exceptions-add-missing')).toHaveTextContent('Enter a reason');
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-end'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'Month-end close' } });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    expect(screen.getByTestId('permission-set-exceptions-add-missing')).toHaveTextContent('Choose an end date from today on');
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('writes the person, the end (the close of that day in the organization’s zone) and the reason', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_5')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-end'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: '  Month-end close ' } });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(screen.queryByTestId('permission-set-exceptions-add-dialog')).toBeNull());
    expect(adapter.create).toHaveBeenCalledWith('sys_user_permission_set', {
      user_id: 'u_5',
      permission_set: 'crm_sales_mgr',
      valid_until: '2026-12-31T16:00:00.000Z',
      reason: 'Month-end close',
    });
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(toasts).toContain('Personal exception added');
    expect(changed).toHaveBeenCalled();
    expect(shownUsers()).toContain('u_5');
  });

  it('re-adds a person whose row has ended in one atomic batch: the ended row goes and the new one lands (objectstack#42597)', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_4')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'Back again' } });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(adapter.batchTransaction).toHaveBeenCalledTimes(1));
    expect(adapter.batchTransaction).toHaveBeenCalledWith([
      { object: 'sys_user_permission_set', action: 'delete', id: 'ups_4' },
      {
        object: 'sys_user_permission_set',
        action: 'create',
        data: { user_id: 'u_4', permission_set: 'crm_sales_mgr', valid_until: expect.any(String), reason: 'Back again' },
      },
    ]);
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(adapter.create).not.toHaveBeenCalled();
    await waitFor(() => expect(shownUsers()).toContain('u_4'));
    expect(rows.some((r) => r.id === 'ups_4')).toBe(false);
  });

  it('a refused re-add batch leaves the ended row as it was, and says nothing was changed (objectstack#42597)', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_4')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'Back again' } });
    const ended = { ...rows.find((r) => r.id === 'ups_4') };
    writeRefusal = Object.assign(new Error('Permission denied: create sys_user_permission_set'), { code: 'PERMISSION_DENIED' });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(screen.getByTestId('permission-set-exceptions-add-error')).toHaveTextContent('Nothing was changed'));
    expect(screen.getByTestId('permission-set-exceptions-add-error')).toHaveTextContent('Permission denied: create sys_user_permission_set');
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(adapter.create).not.toHaveBeenCalled();
    expect(rows.find((r) => r.id === 'ups_4')).toEqual(ended);
  });

  // objectstack#44545 — the answer was lost: the rows are read again, and nothing says "refused".
  it('a re-add nobody can confirm reads the exceptions again and says to check the list', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_4')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'Back again' } });
    writeRefusal = new SaveNotConfirmedError();
    const reads = () => adapter.find.mock.calls.filter(([o]) => o === 'sys_user_permission_set').length;
    const readsBefore = reads();
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    const error = await screen.findByTestId('permission-set-exceptions-add-error');
    await waitFor(() => expect(error).toHaveTextContent('Check the list before you try again'));
    expect(error).not.toHaveTextContent('Nothing was changed');
    expect(reads()).toBeGreaterThan(readsBefore);
  });

  it('a create refused with no row removed is the plain refusal', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_5')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'New' } });
    writeRefusal = Object.assign(new Error('Permission denied'), { code: 'PERMISSION_DENIED' });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(screen.getByTestId('permission-set-exceptions-add-error')).toHaveTextContent('Not saved: Permission denied'));
    expect(screen.getByTestId('permission-set-exceptions-add-error')).not.toHaveTextContent('Nothing was changed');
  });

  it('refuses, in a sentence, an add that would delete an ended row the platform maintains, and writes nothing', async () => {
    rows = rows.map((r) => (r.id === 'ups_4' ? { ...r, granted_by: null } : r));
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_4')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'Back again' } });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() =>
      expect(screen.getByTestId('permission-set-exceptions-add-error')).toHaveTextContent('one the platform maintains, and it has ended'),
    );
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(adapter.create).not.toHaveBeenCalled();
  });

  it('warns on a high-privilege set', async () => {
    await mount({ highPrivilege: 'system functions' });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add'));
    expect(screen.getByTestId('permission-set-exceptions-add-high')).toHaveTextContent(
      'This is a high-privilege permission set (holds system functions). Make sure it is really needed.',
    );
  });

  it('shows the server’s refusal in the dialog, and a concurrent add as a re-read', async () => {
    await openAdd();
    fireEvent.click(screen.getAllByTestId('permission-set-exceptions-add-option').find((o) => o.getAttribute('data-user') === 'u_5')!);
    fireEvent.change(screen.getByTestId('permission-set-exceptions-add-reason'), { target: { value: 'x' } });
    writeRefusal = Object.assign(new Error('Outside your delegated scope'), { code: 'DELEGATION_SCOPE_VIOLATION' });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(screen.getByTestId('permission-set-exceptions-add-error')).toHaveTextContent('Not saved: Outside your delegated scope'));

    writeRefusal = Object.assign(new Error('duplicate'), { code: 'UNIQUE_VIOLATION' });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-add-submit'));
    await waitFor(() => expect(screen.queryByTestId('permission-set-exceptions-add-dialog')).toBeNull());
    expect(screen.getByTestId('permission-set-exceptions-notice')).toHaveTextContent('Someone changed these personal exceptions just now');
  });
});

describe('adding an end, and ending early', () => {
  it('补填到期 updates the row’s end and reason, and nothing else', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('permission-set-exception-fix'));
    expect(screen.getByTestId('permission-set-exceptions-fix-reason')).toHaveValue('Covering east');
    fireEvent.change(screen.getByTestId('permission-set-exceptions-fix-end'), { target: { value: '2027-01-31' } });
    fireEvent.click(screen.getByTestId('permission-set-exceptions-fix-submit'));
    await waitFor(() => expect(screen.queryByTestId('permission-set-exceptions-fix-dialog')).toBeNull());
    // The reason was left as it was: only the end is written.
    expect(adapter.update).toHaveBeenCalledWith('sys_user_permission_set', 'ups_1', { valid_until: '2027-01-31T16:00:00.000Z' });
    expect(within(rowOf('u_1')).getByTestId('permission-set-exception-until')).toHaveTextContent('Until 2027-01-31');
    expect(toasts).toContain('End date added');
  });

  it('提前结束 asks first; Cancel writes nothing; confirming sets the end to now, never a delete', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_3')).getByTestId('permission-set-exception-end'));
    const dialog = screen.getByTestId('permission-set-exceptions-end-dialog');
    expect(dialog).toHaveTextContent('End Wu Hao’s personal exception early?');
    expect(dialog).toHaveTextContent('Wu Hao loses “Sales manager” at once, unless a position also gives it.');
    fireEvent.click(within(dialog).getByText('Cancel'));
    expect(adapter.update).not.toHaveBeenCalled();

    fireEvent.click(within(rowOf('u_3')).getByTestId('permission-set-exception-end'));
    fireEvent.click(screen.getByTestId('permission-set-exceptions-end-confirm'));
    await waitFor(() => expect(adapter.update).toHaveBeenCalledWith('sys_user_permission_set', 'ups_3', { valid_until: iso(NOW) }));
    expect(adapter.delete).not.toHaveBeenCalled();
    await waitFor(() => expect(shownUsers()).not.toContain('u_3'));
    expect(screen.getByText('Personal exceptions (2)')).toBeInTheDocument();
  });

  it('a row someone else removed meanwhile re-reads and says so', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_3')).getByTestId('permission-set-exception-end'));
    rows = rows.filter((r) => r.id !== 'ups_3');
    fireEvent.click(screen.getByTestId('permission-set-exceptions-end-confirm'));
    await waitFor(() => expect(screen.getByTestId('permission-set-exceptions-notice')).toBeInTheDocument());
    expect(shownUsers()).not.toContain('u_3');
  });
});

describe('a caller who may not write the rows', () => {
  it('sees the same rows with every write control absent and one line saying so', async () => {
    grants.write = false;
    await mount();
    expect(shownUsers()).toEqual(['u_1', 'u_2', 'u_3', 'u_9']);
    expect(screen.getByTestId('permission-set-exceptions-read-only')).toHaveTextContent(
      'You can view the personal exceptions but not add, end or change them',
    );
    expect(screen.queryByTestId('permission-set-exceptions-add')).toBeNull();
    expect(screen.queryByTestId('permission-set-exception-fix')).toBeNull();
    expect(screen.queryByTestId('permission-set-exception-end')).toBeNull();
  });

  it('who may add but not edit (an organization administrator) keeps Add and is told why End and Set an end are absent', async () => {
    grants.edit = false;
    await mount();
    expect(shownUsers()).toEqual(['u_1', 'u_2', 'u_3', 'u_9']);
    expect(screen.getByTestId('permission-set-exceptions-add')).toBeInTheDocument();
    expect(screen.queryByTestId('permission-set-exception-fix')).toBeNull();
    expect(screen.queryByTestId('permission-set-exception-end')).toBeNull();
    expect(screen.queryByTestId('permission-set-exceptions-read-only')).toBeNull();
    expect(screen.getByTestId('permission-set-exceptions-no-edit')).toHaveTextContent(
      'You can add personal exceptions but not end them or set their end date',
    );
  });

  it('whose read is refused too sees one line that the exceptions are not shown, never "you can view"', async () => {
    grants.write = false;
    readRefusal = Object.assign(new Error('Permission denied: sys_user_permission_set'), { code: 'PERMISSION_DENIED' });
    await mount();
    expect(screen.getByTestId('permission-set-exceptions-not-shown')).toBeInTheDocument();
    expect(screen.queryByTestId('permission-set-exceptions-read-only')).toBeNull();
    expect(screen.queryByTestId('permission-set-exceptions-add')).toBeNull();
  });
});

/**
 * objectstack#42594 — a read-only admin (no read on the grant rows) is told the
 * exceptions are not shown, as the access overview says it, and the title
 * carries no count: never 「个人例外（0）」 for a count nobody measured.
 */
describe('[#42594] a read refused for the caller\'s authority', () => {
  for (const [loc, title, line] of [
    ['en', 'Personal exceptions', 'Personal exceptions are not shown here: you cannot read grant records.'],
    ['zh-CN', '个人例外', '这里没有显示个人例外：你无权查看授权记录。'],
  ] as const) {
    it(`titles the section with no count and says the exceptions are not shown, with no refusal and no retry (${loc})`, async () => {
      locale.value = loc;
      grants.write = false;
      readRefusal = Object.assign(new Error('Permission denied: sys_user_permission_set'), { code: 'PERMISSION_DENIED', httpStatus: 403 });
      await mount();
      expect(screen.getByTestId('permission-set-exceptions-title').textContent).toBe(title);
      expect(screen.getByTestId('permission-set-exceptions-not-shown')).toHaveTextContent(line);
      expect(screen.queryByTestId('permission-set-exceptions-read-failed')).toBeNull();
      expect(screen.queryByTestId('permission-set-exceptions-empty')).toBeNull();
    });
  }

  it('a read that fails for another reason keeps the refusal and the retry, and still no count', async () => {
    readRefusal = Object.assign(new Error('Service unavailable'), { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 });
    await mount();
    expect(screen.getByTestId('permission-set-exceptions-read-failed')).toHaveTextContent('Service unavailable');
    expect(screen.getByTestId('permission-set-exceptions-title').textContent).toBe('Personal exceptions');
    expect(screen.queryByTestId('permission-set-exceptions-not-shown')).toBeNull();
  });
});

describe('the Chinese copy is the mockup’s', () => {
  it('section, columns, marks and dialogs', async () => {
    locale.value = 'zh-CN';
    await mount({ highPrivilege: '系统功能' });
    expect(screen.getByText('个人例外（3）')).toBeInTheDocument();
    expect(screen.getByText('不通过岗位、直接给某个人。用于临时情况，新加的必须填到期时间。')).toBeInTheDocument();
    for (const col of ['成员', '到期', '原因', '添加人']) expect(screen.getByRole('columnheader', { name: col })).toBeInTheDocument();
    expect(within(rowOf('u_1')).getByTestId('permission-set-exception-no-end')).toHaveTextContent('长期 · 没有到期时间');
    expect(within(rowOf('u_2')).getByTestId('permission-set-exception-soon')).toHaveTextContent('（还剩 6 天）');
    expect(rowOf('u_9')).toHaveTextContent('长期（系统授予）');
    expect(rowOf('u_9')).toHaveTextContent('由平台维护');
    expect(within(rowOf('u_1')).getByText('补填到期')).toBeInTheDocument();
    expect(within(rowOf('u_1')).getByText('提前结束')).toBeInTheDocument();

    fireEvent.click(screen.getByText('＋ 给某个人单独开'));
    const add = screen.getByTestId('permission-set-exceptions-add-dialog');
    expect(add).toHaveTextContent('给某个人单独开「Sales manager」');
    expect(add).toHaveTextContent('到期（必填）');
    expect(add).toHaveTextContent('当天结束，默认 30 天');
    expect(add).toHaveTextContent('原因（必填）');
    expect(screen.getByTestId('permission-set-exceptions-add-reason')).toHaveAttribute('placeholder', '为什么这个人需要单独开');
    expect(add).toHaveTextContent('这是高权限权限集（含系统功能），请确认确有必要。');
    expect(add).toHaveTextContent('长期需要的话，应该把这个人放进对应的岗位。');
    fireEvent.click(within(add).getByText('取消'));

    fireEvent.click(within(rowOf('u_1')).getByText('补填到期'));
    const fix = screen.getByTestId('permission-set-exceptions-fix-dialog');
    expect(fix).toHaveTextContent('给 Wang Fang 的个人例外补填到期');
    expect(fix).toHaveTextContent('这条个人例外是以前加的，没有到期时间。');
    fireEvent.click(within(fix).getByText('取消'));

    fireEvent.click(within(rowOf('u_3')).getByText('提前结束'));
    const end = screen.getByTestId('permission-set-exceptions-end-dialog');
    expect(end).toHaveTextContent('提前结束 Wu Hao 的个人例外？');
    expect(end).toHaveTextContent('Wu Hao 将立即失去「Sales manager」，除非从岗位也拿到它。');
  });
});

describe('giving a person a set whose holder counts as an administrator', () => {
  it('the add dialog says so and the add stays offered; CONTROL: any other set says nothing', async () => {
    for (const administrator of [true, false]) {
      await mount({ administrator });
      fireEvent.click(screen.getByTestId('permission-set-exceptions-add'));
      const dialog = await screen.findByTestId('permission-set-exceptions-add-dialog');
      expect(within(dialog).queryAllByTestId('administrator-capability-notice')).toHaveLength(administrator ? 1 : 0);
      expect(within(dialog).getByTestId('permission-set-exceptions-add-submit')).toBeEnabled();
      cleanup();
    }
  });
});
