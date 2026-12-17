// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41278 — a position's Members tab, rendered against a fake data
 * source:
 *
 *  - each row shows its department anchor (or 「跟随本人」), its validity, its
 *    note and who added it; a delegation row is labelled and offers only End
 *    early; no row is ever edited in place;
 *  - the status filters and their counts, and the search by name or department;
 *  - Remove confirms first and deletes the row; Cancel writes nothing;
 *  - Add writes several people at once, removes a person's ended row before
 *    writing their fresh one, stores an end day as the next day's 00:00 in the
 *    organization's zone, and shows the server's refusal and a concurrent add
 *    in words instead of a duplicate-key error;
 *  - a caller without the row grant, or outside a delegated scope, sees the
 *    same rows with every write control absent and one line saying so;
 *  - a refused read is said in the server's words, never drawn as empty;
 *  - the Chinese copy is the mockup's;
 *  - objectstack#41587: after an add, a remove and an end early the page's
 *    positions are read again with the rows, so the served people count the
 *    page header and the tab label show moves without a reload, and the
 *    active filter stays.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DelegableScope } from '@object-ui/auth';

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

let delegableRead: () => Promise<DelegableScope | null> = async () => null;
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/auth')>();
  return {
    ...actual,
    useAuth: () => ({ activeOrganization: { id: 'org_1' }, describeDelegableScope: () => delegableRead() }),
  };
});

const grants = { write: true };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ can: () => grants.write, hasCapabilities: () => true }),
}));

/** Whether the caller may author metadata (`manage_metadata`): the position page's line, never the tab's. */
const authoring = { value: true };
vi.mock('../../../../hooks/useCanAuthorMetadata.js', () => ({ useCanAuthorMetadata: () => authoring.value }));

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
  { id: 'u_1', name: 'Wang Fang', email: 'wangfang@acme.cn', primary_business_unit_id: 'bu_east' },
  { id: 'u_2', name: 'Li Na', email: 'lina@acme.cn', primary_business_unit_id: 'bu_south' },
  { id: 'u_3', name: 'Wu Hao', email: 'wuhao@acme.cn', primary_business_unit_id: 'bu_east' },
  { id: 'u_4', name: 'Zhang Wei', email: 'zhangwei@acme.cn', primary_business_unit_id: 'bu_east' },
  { id: 'u_5', name: 'Chen Jing', email: 'chenjing@acme.cn', primary_business_unit_id: 'bu_fin' },
  { id: 'u_9', name: 'Admin Lin', email: 'lin@acme.cn' },
];
const units = [
  { id: 'bu_east', name: 'East sales' },
  { id: 'bu_south', name: 'South sales' },
  { id: 'bu_fin', name: 'Finance' },
];
const members = ['u_1', 'u_2', 'u_3', 'u_4', 'u_5'].map((u, i) => ({ id: `m_${i}`, user_id: u, organization_id: 'org_1' }));
let readRefusal: Error | null = null;
let createRefusal: ((body: Row) => unknown) | null = null;
let nextId = 100;

const inFilter = (ids: unknown) => ((ids as { $in?: string[] } | undefined)?.$in ?? null);

const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') {
      if (readRefusal) throw readRefusal;
      return { data: rows.filter((r) => r.position === query?.$filter?.position) };
    }
    if (object === 'sys_user') {
      const ids = inFilter(query?.$filter?.id);
      return { data: ids ? people.filter((p) => ids.includes(p.id)) : people };
    }
    if (object === 'sys_business_unit') {
      const ids = inFilter(query?.$filter?.id);
      return { data: ids ? units.filter((u) => ids.includes(u.id)) : units };
    }
    if (object === 'sys_member') return { data: members.slice(query?.$skip ?? 0, (query?.$skip ?? 0) + query.$top) };
    return { data: [] };
  }),
  create: vi.fn(async (_object: string, body: Row) => {
    if (createRefusal) {
      const refusal = createRefusal(body);
      if (refusal) throw refusal;
    }
    const row = { id: `up_${nextId++}`, organization_id: 'org_1', granted_by: 'u_9', created_at: new Date(NOW).toISOString(), ...body };
    rows.push(row);
    return row;
  }),
  delete: vi.fn(async (_object: string, id: string) => {
    rows = rows.filter((r) => r.id !== id);
    return {};
  }),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => ({
    objects: [{ name: 'sys_user_position' }, { name: 'sys_member' }, { name: 'sys_business_unit' }],
  }),
}));

import { MembersTab } from './MembersTab';
import { PositionsContext, type PositionsContextValue } from '../positionsUi';
import type { SetupPositionsData } from '../useSetupPositions';

const iso = (ms: number) => new Date(ms).toISOString();

function seed() {
  rows = [
    { id: 'up_1', user_id: 'u_1', position: 'sales_mgr', organization_id: 'org_1', granted_by: 'u_9', created_at: '2026-09-02T02:00:00.000Z' },
    {
      id: 'up_2',
      user_id: 'u_2',
      position: 'sales_mgr',
      organization_id: 'org_1',
      business_unit_id: 'bu_east',
      valid_until: '2027-06-30T16:00:00.000Z',
      reason: 'Acting lead',
      granted_by: 'u_9',
      created_at: '2026-10-01T02:00:00.000Z',
    },
    {
      id: 'up_3',
      user_id: 'u_3',
      position: 'sales_mgr',
      organization_id: 'org_1',
      // The end day 2026-12-20, stored as the next day's Shanghai midnight.
      valid_until: '2026-12-20T16:00:00.000Z',
      delegated_from: 'u_4',
      reason: 'Leave cover',
      granted_by: 'u_4',
      created_at: '2026-12-10T02:00:00.000Z',
    },
    { id: 'up_4', user_id: 'u_5', position: 'sales_mgr', organization_id: 'org_1', valid_until: iso(NOW - 3 * DAY), granted_by: 'u_9' },
  ];
}

/** The served holder count of `sales_mgr` as the page's position read would answer it now: rows not yet ended. */
const servedHolders = () =>
  new Set(
    rows
      .filter((r) => r.position === 'sales_mgr')
      .filter((r) => typeof r.valid_until !== 'string' || Date.parse(r.valid_until) > Date.now())
      .map((r) => r.user_id),
  ).size;
const pageReads = { n: 0 };

/**
 * The positions page above the tab: its data's `refresh` re-reads the served
 * holder count, drawn where the page header draws it. A fresh data object per
 * read, as `useSetupPositions` installs one.
 */
function PageDouble({ children }: { children: React.ReactNode }): React.ReactElement {
  const [count, setCount] = React.useState(servedHolders);
  const refresh = React.useCallback(async () => {
    pageReads.n += 1;
    setCount(servedHolders());
  }, []);
  const value = React.useMemo<PositionsContextValue>(
    () => ({
      data: {
        loading: false,
        error: null,
        positions: [{ name: 'sales_mgr', label: 'Sales manager', _holderCount: count }],
        sets: [],
        setsByName: new Map(),
        packages: null,
        suggestions: { state: 'idle' },
        refresh,
      } as SetupPositionsData,
      canWrite: true,
    }),
    [count, refresh],
  );
  return (
    <PositionsContext.Provider value={value}>
      <span data-testid="page-people">{count}</span>
      {children}
    </PositionsContext.Provider>
  );
}

async function mount(position = { name: 'sales_mgr', label: 'Sales manager', delegatable: true }) {
  const view = render(
    <PageDouble>
      <MembersTab position={position} />
    </PageDouble>,
  );
  await waitFor(() => expect(screen.queryByTestId('position-members-loading')).toBeNull());
  return view;
}

const shownUsers = () => screen.queryAllByTestId('position-members-row').map((r) => r.getAttribute('data-user'));
const rowOf = (user: string) =>
  screen.getAllByTestId('position-members-row').find((r) => r.getAttribute('data-user') === user)!;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  seed();
  grants.write = true;
  authoring.value = true;
  locale.value = 'en';
  delegableRead = async () => null;
  readRefusal = null;
  createRefusal = null;
  toasts.length = 0;
  pageReads.n = 0;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('the rows', () => {
  it('shows department, validity, note and who added each current row, newest first', async () => {
    await mount();
    expect(shownUsers()).toEqual(['u_3', 'u_2', 'u_1']);

    const wang = rowOf('u_1');
    expect(within(wang).getByTestId('position-members-department')).toHaveTextContent('Follows the person (East sales)');
    expect(within(wang).getByTestId('position-members-validity')).toHaveTextContent('Long-term');
    expect(within(wang).getByTestId('position-members-note')).toHaveTextContent('—');
    expect(wang).toHaveTextContent('Admin Lin');
    expect(wang).toHaveTextContent('2026-09-02');

    const li = rowOf('u_2');
    expect(within(li).getByTestId('position-members-department')).toHaveTextContent(/^East sales$/);
    expect(within(li).getByTestId('position-members-validity')).toHaveTextContent(/^Until 2027-06-30$/);
    expect(within(li).getByTestId('position-members-note')).toHaveTextContent('Acting lead');
  });

  it('labels a delegation row and offers it only End early; no row offers an edit', async () => {
    await mount();
    const wu = rowOf('u_3');
    expect(within(wu).getByTestId('position-members-validity')).toHaveTextContent('Until 2026-12-20 (6 days left)');
    expect(within(wu).getByTestId('position-members-note')).toHaveTextContent('Delegate for Zhang Wei, Leave cover');
    expect(within(wu).getByTestId('position-members-end-early')).toHaveTextContent('End early');
    expect(within(wu).queryByTestId('position-members-remove')).toBeNull();
    expect(within(rowOf('u_1')).getByTestId('position-members-remove')).toHaveTextContent('Remove');
    expect(screen.queryByRole('button', { name: /edit|re-add/i })).toBeNull();
    expect(screen.getByTestId('position-members-footer')).toHaveTextContent('This position allows delegation');
  });
});

describe('a narrow screen', () => {
  it('draws the same rows as cards, each with its own Remove or End early', async () => {
    await mount();
    const cards = screen.getAllByTestId('position-members-card');
    expect(cards.map((c) => c.getAttribute('data-user'))).toEqual(['u_3', 'u_2', 'u_1']);
    expect(within(cards[0]).getByTestId('position-members-end-early')).toBeInTheDocument();
    expect(cards[0]).toHaveTextContent('Delegate for Zhang Wei, Leave cover');
    expect(within(cards[2]).getByTestId('position-members-remove')).toBeInTheDocument();
  });
});

describe('the filters and the search', () => {
  it('counts each status and lists it; ended rows offer nothing', async () => {
    await mount();
    expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 3');
    expect(screen.getByTestId('position-members-filter-endingSoon')).toHaveTextContent('Ending within 30 days 1');
    expect(screen.getByTestId('position-members-filter-delegation')).toHaveTextContent('Delegates 1');
    expect(screen.getByTestId('position-members-filter-ended')).toHaveTextContent('Ended 1');

    fireEvent.click(screen.getByTestId('position-members-filter-endingSoon'));
    expect(shownUsers()).toEqual(['u_3']);
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    expect(shownUsers()).toEqual(['u_5']);
    expect(within(rowOf('u_5')).getByTestId('position-members-validity')).toHaveTextContent('Ended on 2026-12-11');
    expect(within(rowOf('u_5')).queryByRole('button')).toBeNull();
  });

  it("searches the name and the department, the followed one included", async () => {
    await mount();
    fireEvent.change(screen.getByTestId('position-members-search'), { target: { value: 'east' } });
    expect(shownUsers()).toEqual(['u_3', 'u_2', 'u_1']);
    fireEvent.change(screen.getByTestId('position-members-search'), { target: { value: 'li na' } });
    expect(shownUsers()).toEqual(['u_2']);
    fireEvent.change(screen.getByTestId('position-members-search'), { target: { value: 'nobody' } });
    expect(screen.getByTestId('position-members-empty')).toHaveTextContent('No members match.');
  });
});

describe('Remove and End early', () => {
  it('confirms first and names the person; Cancel writes nothing', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-remove'));
    const dialog = await screen.findByTestId('position-members-remove-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('Remove Wang Fang from “Sales manager”?');
    fireEvent.click(screen.getByTestId('position-members-remove-cancel'));
    await waitFor(() => expect(screen.queryByTestId('position-members-remove-dialog')).toBeNull());
    expect(adapter.delete).not.toHaveBeenCalled();
  });

  it('deletes the row once confirmed, a delegation as well', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_3')).getByTestId('position-members-end-early'));
    const dialog = await screen.findByTestId('position-members-remove-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('End Wu Hao’s delegation early?');
    fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
    await waitFor(() => expect(adapter.delete).toHaveBeenCalledWith('sys_user_position', 'up_3'));
    await waitFor(() => expect(shownUsers()).toEqual(['u_2', 'u_1']));
    expect(toasts).toEqual(['Wu Hao’s delegation has ended']);
  });

  it("shows the server's refusal in the confirm and keeps it open", async () => {
    adapter.delete.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Access denied: outside your delegated subtree'), {
        code: 'DELEGATION_SCOPE_VIOLATION',
        httpStatus: 403,
      });
    });
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-remove'));
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));
    expect(await screen.findByTestId('position-members-remove-error')).toHaveTextContent(
      'The change was not saved: Access denied: outside your delegated subtree',
    );
    expect(screen.getByTestId('position-members-remove-dialog')).toBeInTheDocument();
  });
});

describe('Add members', () => {
  async function openAdd() {
    fireEvent.click(screen.getByTestId('position-members-add'));
    await screen.findAllByTestId('position-members-add-option');
  }
  const pick = (user: string) => {
    const option = screen.getAllByTestId('position-members-add-option').find((o) => o.getAttribute('data-user') === user)!;
    fireEvent.click(within(option).getByRole('checkbox'));
  };

  it("offers the organization's members who do not hold the position, an ended holder included", async () => {
    await mount();
    await openAdd();
    const offered = screen.getAllByTestId('position-members-add-option').map((o) => o.getAttribute('data-user'));
    expect(offered.sort()).toEqual(['u_4', 'u_5']);
  });

  it("adds several people with an end day, a department and a note; an ended row is removed before the person's fresh row", async () => {
    await mount();
    await openAdd();
    pick('u_4');
    pick('u_5');
    fireEvent.change(screen.getByTestId('position-members-add-end-day'), { target: { value: '2027-03-31' } });
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_south' } });
    fireEvent.change(screen.getByTestId('position-members-add-note'), { target: { value: 'New hire' } });
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));

    await waitFor(() => expect(screen.queryByTestId('position-members-add-dialog')).toBeNull());
    const expected = {
      position: 'sales_mgr',
      // 2027-03-31 included: the next day's 00:00 in Shanghai.
      valid_until: '2027-03-31T16:00:00.000Z',
      business_unit_id: 'bu_south',
      reason: 'New hire',
    };
    expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_4', ...expected });
    expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_5', ...expected });
    expect(adapter.delete).toHaveBeenCalledTimes(1);
    expect(adapter.delete).toHaveBeenCalledWith('sys_user_position', 'up_4');
    expect(adapter.delete.mock.invocationCallOrder[0]).toBeLessThan(
      adapter.create.mock.invocationCallOrder[adapter.create.mock.calls.findIndex(([, b]) => b.user_id === 'u_5')],
    );
    expect(toasts).toEqual(['Added 2 people, effective now']);
    await waitFor(() => expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 5'));
  });

  it('adds long-term, following each person, with nothing else written', async () => {
    await mount();
    await openAdd();
    pick('u_4');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_4', position: 'sales_mgr' }),
    );
  });

  it("says a concurrent add in words, not the duplicate-key error, and reads the members again", async () => {
    createRefusal = () =>
      Object.assign(new Error('duplicate key value violates unique constraint'), { code: 'UNIQUE_VIOLATION', httpStatus: 409 });
    await mount();
    const readsBefore = adapter.find.mock.calls.filter(([o]) => o === 'sys_user_position').length;
    await openAdd();
    pick('u_4');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    const error = await screen.findByTestId('position-members-add-error');
    expect(error).toHaveTextContent('Someone else just changed the members of this position');
    expect(error).not.toHaveTextContent('duplicate key');
    expect(adapter.find.mock.calls.filter(([o]) => o === 'sys_user_position').length).toBeGreaterThan(readsBefore);
  });

  it("shows a delegated administrator the server's refusal, person by person", async () => {
    createRefusal = (body) =>
      body.user_id === 'u_4'
        ? Object.assign(new Error('Access denied: business unit outside your delegated subtree'), {
            code: 'DELEGATION_SCOPE_VIOLATION',
            httpStatus: 403,
          })
        : null;
    await mount();
    await openAdd();
    pick('u_4');
    pick('u_5');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    const error = await screen.findByTestId('position-members-add-error');
    expect(error).toHaveTextContent('1 people were not added:');
    expect(error).toHaveTextContent('Zhang Wei: Access denied: business unit outside your delegated subtree');
    expect(toasts).toEqual(['Added 1 people, effective now']);
  });

  it("offers a delegated administrator only the departments their report lets them place people in", async () => {
    delegableRead = async () => ({
      isTenantAdmin: false,
      scopes: [{ setName: 's', businessUnit: 'south', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: ['bu_south'] }],
      placeableBusinessUnitIds: ['bu_south'],
      assignablePositions: ['sales_mgr'],
    });
    await mount();
    await waitFor(() => expect(adapter.find.mock.calls.length).toBeGreaterThan(0));
    await openAdd();
    const select = await screen.findByTestId('position-members-add-unit');
    await waitFor(() =>
      expect(within(select).getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['', 'bu_south']),
    );
  });
});

describe('a caller who may not change the members', () => {
  it('without the row grant: the same rows, no write control, one line saying so', async () => {
    grants.write = false;
    await mount();
    expect(shownUsers()).toEqual(['u_3', 'u_2', 'u_1']);
    expect(screen.queryByTestId('position-members-add')).toBeNull();
    expect(screen.queryByTestId('position-members-remove')).toBeNull();
    expect(screen.queryByTestId('position-members-end-early')).toBeNull();
    expect(screen.getByTestId('position-members-read-only')).toHaveTextContent(
      'You can view the members but not add or remove them: managing members needs the matching admin permission.',
    );
  });

  it('who may author but not manage members: the line speaks of members only, never of editing the position', async () => {
    grants.write = false;
    authoring.value = true;
    await mount();
    const line = screen.getByTestId('position-members-read-only');
    expect(line).toHaveTextContent('members');
    expect(line.textContent).not.toMatch(/position|permission set/i);
  });

  it('without the row grant and without authoring: the tab still says so, the page line being about the position only', async () => {
    grants.write = false;
    authoring.value = false;
    await mount();
    expect(screen.queryByTestId('position-members-add')).toBeNull();
    expect(screen.getByTestId('position-members-read-only')).toBeInTheDocument();
  });

  it('outside a delegated scope: the same', async () => {
    delegableRead = async () => ({
      isTenantAdmin: false,
      scopes: [{ setName: 's', businessUnit: 'b', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: [] }],
      placeableBusinessUnitIds: [],
      assignablePositions: ['auditor'],
    });
    await mount();
    await waitFor(() => expect(screen.queryByTestId('position-members-add')).toBeNull());
    expect(screen.queryByTestId('position-members-remove')).toBeNull();
    expect(screen.getByTestId('position-members-read-only')).toBeInTheDocument();
  });

  it('with the grant: no read-only line', async () => {
    await mount();
    expect(screen.queryByTestId('position-members-read-only')).toBeNull();
  });
});

describe('an org admin who may manage members but not author metadata (no manage_metadata)', () => {
  it('gets Add and Remove and no line saying they cannot manage members', async () => {
    authoring.value = false;
    grants.write = true;
    await mount();
    expect(screen.getByTestId('position-members-add')).toBeEnabled();
    expect(within(rowOf('u_1')).getByTestId('position-members-remove')).toBeInTheDocument();
    expect(within(rowOf('u_3')).getByTestId('position-members-end-early')).toBeInTheDocument();
    expect(screen.queryByTestId('position-members-read-only')).toBeNull();
    expect(document.body.textContent).not.toMatch(/managing members needs|管理成员需要/);
  });

  it('in Chinese too: 添加成员 and 移除, and no 「管理成员」 refusal', async () => {
    authoring.value = false;
    locale.value = 'zh-CN';
    await mount();
    expect(screen.getByTestId('position-members-add')).toHaveTextContent('添加成员');
    expect(within(rowOf('u_1')).getByTestId('position-members-remove')).toHaveTextContent('移除');
    expect(document.body.textContent).not.toContain('管理成员需要');
  });
});

describe('reading', () => {
  it("says a refused read in the server's words, never as an empty list, and reads again on retry", async () => {
    readRefusal = Object.assign(new Error('You may not read user positions'), { httpStatus: 403 });
    render(
      <PageDouble>
        <MembersTab position={{ name: 'sales_mgr' }} />
      </PageDouble>,
    );
    expect(await screen.findByTestId('position-members-read-failed')).toHaveTextContent('You may not read user positions');
    expect(screen.queryByTestId('position-members-empty')).toBeNull();
    readRefusal = null;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByTestId('position-members-table');
    expect(screen.queryByTestId('position-members-read-failed')).toBeNull();
  });

  it('invites the first add on an empty position', async () => {
    rows = [];
    await mount({ name: 'auditor', label: 'Auditor', delegatable: false });
    expect(screen.getByTestId('position-members-empty')).toHaveTextContent(
      'Nobody holds this position yet. Click “Add members” to start.',
    );
    expect(screen.getByTestId('position-members-footer')).toHaveTextContent('This position does not allow delegation.');
  });
});

describe('the Chinese copy is the mockup’s', () => {
  it('draws the filters, columns, validity and delegation in the mockup’s words', async () => {
    locale.value = 'zh-CN';
    await mount();
    expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('当前有效 3');
    expect(screen.getByTestId('position-members-filter-endingSoon')).toHaveTextContent('30 天内到期 1');
    expect(screen.getByTestId('position-members-search')).toHaveAttribute('placeholder', '搜索姓名或部门');
    for (const head of ['成员', '所属部门', '有效期', '说明', '添加人']) {
      expect(screen.getByRole('columnheader', { name: head })).toBeInTheDocument();
    }
    expect(within(rowOf('u_1')).getByTestId('position-members-department')).toHaveTextContent('跟随本人（East sales）');
    expect(within(rowOf('u_3')).getByTestId('position-members-validity')).toHaveTextContent('至 2026-12-20 （还剩 6 天）');
    expect(within(rowOf('u_3')).getByTestId('position-members-note')).toHaveTextContent('代理 替 Zhang Wei，Leave cover');
    expect(within(rowOf('u_3')).getByTestId('position-members-end-early')).toHaveTextContent('提前结束');
    expect(screen.getByTestId('position-members-add')).toHaveTextContent('添加成员');
  });
});

describe("objectstack#41587 — the page's people count moves with the tab's writes", () => {
  const pressed = (f: string) => screen.getByTestId(`position-members-filter-${f}`).getAttribute('aria-pressed');

  it('after an add: the page reads its positions again and the count moves; the active filter stays', async () => {
    await mount();
    expect(screen.getByTestId('page-people')).toHaveTextContent('3');
    fireEvent.click(screen.getByTestId('position-members-filter-endingSoon'));
    fireEvent.click(screen.getByTestId('position-members-add'));
    const option = (await screen.findAllByTestId('position-members-add-option')).find(
      (o) => o.getAttribute('data-user') === 'u_4',
    )!;
    fireEvent.click(within(option).getByRole('checkbox'));
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));

    await waitFor(() => expect(screen.getByTestId('page-people')).toHaveTextContent('4'));
    expect(pageReads.n).toBe(1);
    expect(pressed('endingSoon')).toBe('true');
    expect(shownUsers()).toEqual(['u_3']);
    expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 4');
  });

  it('after a remove: the count moves without a reload', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-remove'));
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await waitFor(() => expect(screen.getByTestId('page-people')).toHaveTextContent('2'));
    expect(pageReads.n).toBe(1);
    expect(pressed('current')).toBe('true');
  });

  it('after an end early: the count moves and the delegates filter stays', async () => {
    await mount();
    fireEvent.click(screen.getByTestId('position-members-filter-delegation'));
    fireEvent.click(within(rowOf('u_3')).getByTestId('position-members-end-early'));
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await waitFor(() => expect(screen.getByTestId('page-people')).toHaveTextContent('2'));
    expect(pageReads.n).toBe(1);
    expect(pressed('delegation')).toBe('true');
    expect(screen.getByTestId('position-members-filter-delegation')).toHaveTextContent('Delegates 0');
  });

  it('a row someone else already removed: the page reads again too, the count following the server', async () => {
    adapter.delete.mockImplementationOnce(async (_object: string, id: string) => {
      rows = rows.filter((r) => r.id !== id);
      throw Object.assign(new Error('Record not found'), { code: 'NOT_FOUND', httpStatus: 404 });
    });
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-remove'));
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await waitFor(() => expect(screen.getByTestId('page-people')).toHaveTextContent('2'));
    expect(pageReads.n).toBe(1);
  });

  it('a refused remove writes nothing and the page is not read again', async () => {
    adapter.delete.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Access denied'), { code: 'PERMISSION_DENIED', httpStatus: 403 });
    });
    await mount();
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-remove'));
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await screen.findByTestId('position-members-remove-error');
    expect(pageReads.n).toBe(0);
    expect(screen.getByTestId('page-people')).toHaveTextContent('3');
  });
});
