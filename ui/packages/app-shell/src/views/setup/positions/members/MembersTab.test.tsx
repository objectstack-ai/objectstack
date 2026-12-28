// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41278 — a position's Members tab, rendered against a fake data
 * source:
 *
 *  - each row shows its department anchor (or 「跟随本人」), its validity, its
 *    note and who added it; a delegation row is labelled and offers only End
 *    early;
 *  - the status filters and their counts, and the search by name or department;
 *  - Remove confirms first and deletes the row; Cancel writes nothing;
 *  - Add writes several people at once, replaces a person's ended row with
 *    their fresh one in ONE batch, stores an end day as the next day's 00:00 in the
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
 *  - objectstack#41805 (phase 2): the row actions by row kind (current, ended,
 *    delegation) and by capability; Edit is one update of the changed
 *    columns; Move and Add again are one atomic batch, and a refused step is
 *    named while nothing changes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { DelegableScope } from '@object-ui/auth';
import { SaveNotConfirmedError } from '@object-ui/core';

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
/** What `/auth/me/permissions` says of the organization's companies (objectstack#44093). */
const severalCompanies: { value: boolean | undefined } = { value: undefined };
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ can: () => grants.write, hasCapabilities: () => true, hasSeveralCompanies: severalCompanies.value }),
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
/** Refuses the read of one person's assignments, and not the tab's own list. */
let personReadRefusal: Error | null = null;
/** Rows the tab's list stops short of, as past its first page; a read of one person's assignments has them. */
const pastFirstPage = new Set<string>();
let createRefusal: ((body: Row) => unknown) | null = null;
let updateRefusal: Error | null = null;
/** Refuses op `index` of a batch, as the server's atomic `POST /batch` does: nothing lands. */
let batchRefusal: ((op: Row, index: number) => Error | null) | null = null;
let nextId = 100;

const inFilter = (ids: unknown) => ((ids as { $in?: string[] } | undefined)?.$in ?? null);

type Coverage = { companyIds: string[] } | null;
/** What the server tells of each department and person; an id not listed is not told. */
let coverageOf: Record<string, Coverage> = {};
let companyNames: Record<string, string | null> = {};
let coverageRefusal: Error | null = null;
const describeCompanyCoverage = vi.fn(async ({ unitIds = [], userIds = [] }: { unitIds?: string[]; userIds?: string[] }) => {
  if (coverageRefusal) throw coverageRefusal;
  const told = (id: string) => coverageOf[id] ?? null;
  const named = new Set([...unitIds, ...userIds].flatMap((id) => told(id)?.companyIds ?? []));
  return {
    organizationId: 'org_1',
    units: unitIds.map((unitId) => ({ unitId, coverage: told(unitId) })),
    users: userIds.map((userId) => ({ userId, coverage: told(userId) })),
    companies: Object.entries(companyNames).filter(([id]) => named.has(id)).map(([id, name]) => ({ id, name })),
  };
});

const adapter = {
  getClient: () => ({ security: { describeCompanyCoverage } }),
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') {
      if (readRefusal) throw readRefusal;
      const f = query?.$filter ?? {};
      if (f.user_id && personReadRefusal) throw personReadRefusal;
      const served = f.user_id ? rows : rows.filter((r) => !pastFirstPage.has(String(r.id)));
      return { data: served.filter((r) => Object.entries(f).every(([k, v]) => inFilter(v)?.includes(String(r[k])) ?? r[k] === v)) };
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
  update: vi.fn(async (_object: string, id: string, body: Row) => {
    if (updateRefusal) throw updateRefusal;
    rows = rows.map((r) => (r.id === id ? { ...r, ...body } : r));
    return rows.find((r) => r.id === id);
  }),
  batchTransaction: vi.fn(async (ops: Array<{ action: string; id?: string; data?: Row; object: string }>) => {
    let draft = rows.slice();
    const results: unknown[] = [];
    for (const [index, op] of ops.entries()) {
      const refusal =
        batchRefusal?.(op as unknown as Row, index) ?? (op.action === 'create' && createRefusal ? (createRefusal(op.data!) as Error | null) : null);
      if (refusal) throw Object.assign(refusal, { details: { failedOperation: { index, object: op.object } } });
      if (op.action === 'delete') draft = draft.filter((r) => r.id !== op.id);
      else if (op.action === 'update') draft = draft.map((r) => (r.id === op.id ? { ...r, ...op.data } : r));
      else {
        const row = { id: `up_${nextId++}`, organization_id: 'org_1', granted_by: 'u_9', created_at: new Date(NOW).toISOString(), ...op.data };
        draft.push(row);
        results.push(row);
      }
    }
    rows = draft;
    return { results };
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
/** Positions the page serves beside the fixed ones below (objectstack#42249). */
let extraPositions: Array<{ name: string; label?: string; _packageId?: string; _holderCount?: number | null; permissionSets?: string[] }> = [];
/** The sets the page serves, and the ones `sales_mgr` grants. */
let servedSets: Array<{ name: string; systemPermissions?: string[] }> = [];
let managerSets: string[] = [];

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
        positions: [
          { name: 'everyone', label: 'Everyone' },
          { name: 'platform_admin', label: 'Platform administrator', _holderCount: null },
          { name: 'sales_mgr', label: 'Sales manager', _holderCount: count, permissionSets: managerSets },
          { name: 'sales_rep', label: 'Sales rep' },
          { name: 'sales_vp', label: 'Sales VP' },
          ...extraPositions,
        ],
        sets: servedSets,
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
/** A row's menu, opened: it holds every action but Edit (objectstack#45085). */
const menuOf = (user: string) => {
  fireEvent.keyDown(within(rowOf(user)).getByTestId('position-members-more'), { key: 'Enter' });
  return screen.getByRole('menu');
};
const pick = (user: string, testId: string) => fireEvent.click(within(menuOf(user)).getByTestId(testId));
/** The buttons a row draws, the menu's own included. */
const buttonsOf = (user: string) =>
  within(rowOf(user)).queryAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent);
/** Every action a row offers: its buttons, then what its menu holds. */
const actionsOf = (user: string) => {
  const more = within(rowOf(user)).queryByTestId('position-members-more');
  const inline = within(rowOf(user)).queryAllByRole('button').filter((b) => b !== more).map((b) => b.textContent);
  if (!more) return inline;
  const menu = menuOf(user);
  const folded = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
  fireEvent.keyDown(menu, { key: 'Escape' });
  return [...inline, ...folded];
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  seed();
  grants.write = true;
  authoring.value = true;
  locale.value = 'en';
  delegableRead = async () => null;
  readRefusal = null;
  personReadRefusal = null;
  severalCompanies.value = undefined;
  coverageOf = {};
  companyNames = {};
  coverageRefusal = null;
  pastFirstPage.clear();
  createRefusal = null;
  updateRefusal = null;
  batchRefusal = null;
  toasts.length = 0;
  pageReads.n = 0;
  extraPositions = [];
  servedSets = [];
  managerSets = [];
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

  it('labels a delegation row and offers it only End early; a current row offers Edit, Move and Remove', async () => {
    await mount();
    const wu = rowOf('u_3');
    expect(within(wu).getByTestId('position-members-validity')).toHaveTextContent('Until 2026-12-20 (6 days left)');
    expect(within(wu).getByTestId('position-members-note')).toHaveTextContent('Delegate for Zhang Wei, Leave cover');
    expect(actionsOf('u_3')).toEqual(['End early']);
    expect(actionsOf('u_1')).toEqual([
      'Edit',
      'Move to another position…',
      'Remove',
    ]);
    expect(screen.getByTestId('position-members-footer')).toHaveTextContent('This position allows delegation');
  });
});

describe('[#45085] a row keeps its actions narrow, so none is cut off on a laptop', () => {
  it('several actions: Edit is a button, Move and Remove are in the menu', async () => {
    await mount();
    expect(buttonsOf('u_1')).toEqual(['Edit', 'More']);
    expect(within(menuOf('u_1')).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      'Move to another position…',
      'Remove',
    ]);
  });

  it('without Edit the menu alone; a lone action stays a button and needs no menu', async () => {
    delegableRead = async () => ({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] });
    await mount();
    await waitFor(() => expect(buttonsOf('u_1')).toEqual(['More']));
    expect(buttonsOf('u_3')).toEqual(['End early']);
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    expect(buttonsOf('u_5')).toEqual(['Add again']);
  });

  it('CONTROL: a phone card keeps every action a button', async () => {
    await mount();
    const card = screen.getAllByTestId('position-members-card').find((c) => c.getAttribute('data-user') === 'u_1')!;
    expect(within(card).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Edit',
      'Move to another position…',
      'Remove',
    ]);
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
  it('counts each status and lists it; ended rows offer only Add again', async () => {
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
    // An ended row offers only Add again (objectstack#41805).
    expect(actionsOf('u_5')).toEqual(['Add again']);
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
    pick('u_1', 'position-members-remove');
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
    pick('u_1', 'position-members-remove');
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));
    expect(await screen.findByTestId('position-members-remove-error')).toHaveTextContent(
      'The change was not saved: This is outside what you may manage; an administrator of the whole organization can change it. (Server: Access denied: outside your delegated subtree)',
    );
    expect(screen.getByTestId('position-members-remove-dialog')).toBeInTheDocument();
  });
});

describe('one person in several departments (objectstack#44073)', () => {
  /** u_2 holds the position in East (`up_2`, seeded), in South too, and has an ended assignment in Finance. */
  const inSouth = { id: 'up_s', user_id: 'u_2', position: 'sales_mgr', organization_id: 'org_1', business_unit_id: 'bu_south', granted_by: 'u_9', created_at: '2026-09-01T02:00:00.000Z' };
  const endedInFinance = { ...inSouth, id: 'up_f', business_unit_id: 'bu_fin', valid_until: iso(NOW - 5 * DAY) };
  const rowIn = (user: string, department: string) =>
    screen.getAllByTestId('position-members-row').find(
      (r) => r.getAttribute('data-user') === user && within(r).getByTestId('position-members-department').textContent === department,
    )!;
  /** Opens the row's menu, which holds Move and Remove. */
  const pickIn = (user: string, department: string, testId: string) => {
    fireEvent.keyDown(within(rowIn(user, department)).getByTestId('position-members-more'), { key: 'Enter' });
    fireEvent.click(within(screen.getByRole('menu')).getByTestId(testId));
  };
  const settings = async (user: string, department: string, unit: string, action = 'position-members-edit') => {
    fireEvent.click(within(rowIn(user, department)).getByTestId(action));
    const dialog = await screen.findByTestId('position-members-edit-dialog');
    if (screen.queryByTestId('position-members-settings-unit') === null) {
      fireEvent.click(screen.getByTestId('position-members-settings-pick-unit'));
    }
    await waitFor(() => expect(within(screen.getByTestId('position-members-settings-unit')).getAllByRole('option').length).toBeGreaterThan(2));
    fireEvent.change(screen.getByTestId('position-members-settings-unit'), { target: { value: unit } });
    fireEvent.click(screen.getByTestId('position-members-edit-confirm'));
    return dialog;
  };

  it('Remove names the assignments that stay in force, and the toast does not say the person is out', async () => {
    rows.push(inSouth, endedInFinance);
    await mount();
    pickIn('u_2', 'East sales', 'position-members-remove');
    await screen.findByTestId('position-members-keeps');
    const dialog = screen.getByTestId('position-members-remove-dialog');
    expect(dialog).toHaveTextContent('Only this assignment ends. Li Na keeps the position through:');
    expect(dialog).not.toHaveTextContent('loses what this position grants');
    // The ended one in Finance gives nothing, so it is not named.
    expect(within(dialog).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['South sales (Long-term)']);
    fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
    await waitFor(() => expect(toasts).toEqual(['This assignment of Li Na was removed; another one of the position stays']));
    expect(rows.filter((r) => r.user_id === 'u_2').map((r) => r.id)).toEqual(['up_s', 'up_f']);
  });

  it('End early on a delegation names them too; CONTROL: with no other assignment the person loses what the position grants', async () => {
    await mount();
    fireEvent.click(within(rowOf('u_3')).getByTestId('position-members-end-early'));
    await waitFor(() => expect(screen.getByTestId('position-members-remove-dialog')).toHaveTextContent('Wu Hao loses what this position grants at once.'));
    expect(screen.queryByTestId('position-members-keeps')).toBeNull();
    cleanup();
    rows.push({ ...inSouth, id: 'up_3s', user_id: 'u_3' });
    await mount();
    fireEvent.click(within(rowIn('u_3', 'Follows the person (East sales)')).getByTestId('position-members-end-early'));
    await waitFor(() => expect(screen.getByTestId('position-members-keeps')).toHaveTextContent('South sales (Long-term)'));
  });

  it('Move says that only this assignment moves, and names what stays', async () => {
    rows.push(inSouth);
    await mount();
    pickIn('u_2', 'East sales', 'position-members-move');
    await screen.findByTestId('position-members-keeps');
    const where = screen.getByTestId('position-members-move-where');
    expect(where).toHaveTextContent('only this assignment is moved to the new position');
    expect(where).toHaveTextContent('Li Na keeps “Sales manager” through:South sales (Long-term)');
  });

  it('Edit to a department where the person holds the position already is refused before any write', async () => {
    rows.push(inSouth);
    await mount();
    await settings('u_2', 'East sales', 'bu_south');
    await waitFor(() => expect(screen.getByTestId('position-members-edit-error')).toHaveTextContent('Li Na already has an assignment of this position with the chosen department.'));
    expect(adapter.update).not.toHaveBeenCalled();
    expect(adapter.batchTransaction).not.toHaveBeenCalled();
  });

  it('Edit to a department where an assignment has ended replaces that one in the same request', async () => {
    rows.push(endedInFinance);
    await mount();
    await settings('u_2', 'East sales', 'bu_fin');
    await waitFor(() => expect(toasts).toEqual(['Saved']));
    expect(adapter.update).not.toHaveBeenCalled();
    expect(adapter.batchTransaction).toHaveBeenCalledWith([
      { object: 'sys_user_position', action: 'delete', id: 'up_f' },
      { object: 'sys_user_position', action: 'update', id: 'up_2', data: { business_unit_id: 'bu_fin' } },
    ]);
  });

  it('Add again compares by department: held there is refused, ended there is replaced as well', async () => {
    rows.push(inSouth, endedInFinance, { ...endedInFinance, id: 'up_e5', user_id: 'u_5', business_unit_id: 'bu_south' });
    await mount();
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    await settings('u_2', 'Finance', 'bu_south', 'position-members-re-add');
    await waitFor(() => expect(screen.getByTestId('position-members-edit-error')).toHaveTextContent('Li Na already has an assignment of this position with the chosen department.'));
    expect(adapter.batchTransaction).not.toHaveBeenCalled();
    cleanup();

    await mount();
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    await settings('u_5', 'Follows the person (Finance)', 'bu_south', 'position-members-re-add');
    await waitFor(() => expect(toasts).toEqual(['Chen Jing was added again, effective now']));
    expect(adapter.batchTransaction.mock.calls[0][0].map((o: { action: string; id?: string }) => [o.action, o.id ?? null])).toEqual([
      ['delete', 'up_4'],
      ['delete', 'up_e5'],
      ['create', null],
    ]);
  });

  describe('compares with the assignments read again, not with the list the tab loaded', () => {
    const removedBySomeoneElse = (id: string) => {
      rows = rows.filter((r) => r.id !== id);
    };

    it('an assignment someone else removed meanwhile does not stand in the way of Edit', async () => {
      rows.push(inSouth);
      await mount();
      removedBySomeoneElse('up_s');
      await settings('u_2', 'East sales', 'bu_south');
      await waitFor(() => expect(toasts).toEqual(['Saved']));
      expect(adapter.update).toHaveBeenCalledWith('sys_user_position', 'up_2', { business_unit_id: 'bu_south' });
    });

    it('nor of Add again', async () => {
      rows.push(inSouth, endedInFinance);
      await mount();
      removedBySomeoneElse('up_s');
      fireEvent.click(screen.getByTestId('position-members-filter-ended'));
      await settings('u_2', 'Finance', 'bu_south', 'position-members-re-add');
      await waitFor(() => expect(toasts).toEqual(['Li Na was added again, effective now']));
    });

    it('Remove and Move do not name it either: the person loses what the position grants', async () => {
      rows.push(inSouth);
      await mount();
      removedBySomeoneElse('up_s');
      pickIn('u_2', 'East sales', 'position-members-move');
      await waitFor(() => expect(screen.getByTestId('position-members-move-where')).toHaveTextContent('Li Na leaves “Sales manager”'));
      cleanup();
      rows.push(inSouth);
      await mount();
      removedBySomeoneElse('up_s');
      pickIn('u_2', 'East sales', 'position-members-remove');
      await waitFor(() => expect(screen.getByTestId('position-members-remove-dialog')).toHaveTextContent('Li Na loses what this position grants at once.'));
      expect(screen.queryByTestId('position-members-keeps')).toBeNull();
      fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
      await waitFor(() => expect(toasts).toEqual(['Li Na was removed']));
    });

    it('an assignment past the first page of the list is named by Remove and Move, with its department', async () => {
      rows.push(inSouth);
      pastFirstPage.add('up_s');
      await mount();
      pickIn('u_2', 'East sales', 'position-members-move');
      await waitFor(() => expect(screen.getByTestId('position-members-keeps')).toHaveTextContent('South sales (Long-term)'));
      cleanup();
      await mount();
      pickIn('u_2', 'East sales', 'position-members-remove');
      await waitFor(() => expect(screen.getByTestId('position-members-keeps')).toHaveTextContent('South sales (Long-term)'));
      expect(screen.getByTestId('position-members-remove-dialog')).not.toHaveTextContent('loses what this position grants');
      fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
      await waitFor(() => expect(toasts).toEqual(['This assignment of Li Na was removed; another one of the position stays']));
    });

    it('and it stands in the way of Edit, in words that name the reason', async () => {
      rows.push(inSouth);
      pastFirstPage.add('up_s');
      await mount();
      await settings('u_2', 'East sales', 'bu_south');
      await waitFor(() => expect(screen.getByTestId('position-members-edit-error')).toHaveTextContent('Li Na already has an assignment of this position with the chosen department.'));
      expect(adapter.update).not.toHaveBeenCalled();
    });

    it('Remove says nothing about what the person loses, and does not remove, until they are read', async () => {
      rows.push(inSouth);
      await mount();
      let answer: () => void = () => undefined;
      const find = adapter.find.getMockImplementation()!;
      adapter.find.mockImplementationOnce(async (object, query) => {
        await new Promise<void>((resolve) => (answer = resolve));
        return find(object, query);
      });
      pickIn('u_2', 'East sales', 'position-members-remove');
      const dialog = await screen.findByTestId('position-members-remove-dialog');
      expect(dialog).toHaveTextContent('Loading…');
      expect(dialog).not.toHaveTextContent('loses what this position grants');
      expect(screen.getByTestId('position-members-remove-confirm')).toBeDisabled();
      answer();
      await waitFor(() => expect(screen.getByTestId('position-members-remove-confirm')).toBeEnabled());
      expect(screen.getByTestId('position-members-keeps')).toHaveTextContent('South sales (Long-term)');
    });

    it('a refused read stops no write: the server judges the edit, and Remove goes by the list it has', async () => {
      rows.push(inSouth);
      await mount();
      personReadRefusal = new Error('read refused');
      updateRefusal = Object.assign(new Error('duplicate key'), { code: 'UNIQUE_VIOLATION', httpStatus: 409 });
      await settings('u_2', 'East sales', 'bu_south');
      await waitFor(() => expect(screen.getByTestId('position-members-notice')).toHaveTextContent('Someone else just changed the members'));
      expect(adapter.update).toHaveBeenCalledTimes(1);
      pickIn('u_2', 'East sales', 'position-members-remove');
      await waitFor(() => expect(screen.getByTestId('position-members-keeps')).toHaveTextContent('South sales (Long-term)'));
      fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
      await waitFor(() => expect(adapter.delete).toHaveBeenCalledWith('sys_user_position', 'up_2'));
    });

    it('Remove reads the clock when it opens: an assignment that ended while the page stood open is not named', async () => {
      rows.push({ ...inSouth, valid_until: iso(NOW + DAY) });
      await mount();
      vi.setSystemTime(NOW + 2 * DAY);
      pickIn('u_2', 'East sales', 'position-members-remove');
      await waitFor(() => expect(screen.getByTestId('position-members-remove-dialog')).toHaveTextContent('Li Na loses what this position grants at once.'));
    });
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

  /** Who the dialog lists, and whether each may be picked for the department chosen in it. */
  const listed = () =>
    Object.fromEntries(
      screen
        .getAllByTestId('position-members-add-option')
        .map((o) => [
          o.getAttribute('data-user'),
          within(o).getByRole('checkbox').hasAttribute('disabled') ? o.textContent!.includes('already') : 'pickable',
        ]),
    );

  it("lists the organization's members; who holds the position in the chosen department is said to, and cannot be picked (objectstack#44073)", async () => {
    await mount();
    await openAdd();
    // Following each person's own department: u_1 and the delegate u_3 hold it that way; u_2 holds it in East.
    expect(listed()).toEqual({ u_1: true, u_2: 'pickable', u_3: true, u_4: 'pickable', u_5: 'pickable' });
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_east' } });
    expect(listed()).toEqual({ u_1: 'pickable', u_2: true, u_3: 'pickable', u_4: 'pickable', u_5: 'pickable' });
  });

  it('adds a holder in another department: one new row, and the row in the first department stays (objectstack#44073)', async () => {
    await mount();
    await openAdd();
    pick('u_2');
    // Picked while it could be; East is where u_2 holds it, so nothing is left to add there.
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_east' } });
    expect(screen.getByTestId('position-members-add-confirm')).toBeDisabled();
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_south' } });
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));

    await waitFor(() => expect(screen.queryByTestId('position-members-add-dialog')).toBeNull());
    expect(adapter.create).toHaveBeenCalledTimes(1);
    expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_2', position: 'sales_mgr', business_unit_id: 'bu_south' });
    expect(adapter.batchTransaction).not.toHaveBeenCalled();
    expect(rows.filter((r) => r.user_id === 'u_2').map((r) => r.business_unit_id)).toEqual(['bu_east', 'bu_south']);
  });

  it("adds several people with an end day, a department and a note; an ended row in that department is replaced by the person's fresh one in one batch", async () => {
    rows = rows.map((r) => (r.id === 'up_4' ? { ...r, business_unit_id: 'bu_south' } : r));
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
    expect(adapter.create).toHaveBeenCalledTimes(1);
    expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_4', ...expected });
    // objectstack#41805 — the re-add of u_5 is ONE request: the ended row goes and the fresh one lands, or neither.
    expect(adapter.delete).not.toHaveBeenCalled();
    expect(adapter.batchTransaction).toHaveBeenCalledTimes(1);
    expect(adapter.batchTransaction).toHaveBeenCalledWith([
      { object: 'sys_user_position', action: 'delete', id: 'up_4' },
      { object: 'sys_user_position', action: 'create', data: { user_id: 'u_5', ...expected } },
    ]);
    expect(toasts).toEqual(['Added 2 people, effective now']);
    await waitFor(() => expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 5'));
  });

  // objectstack#44545 — the answer was lost: it is named with the person, and not called a refusal.
  it('adding again somebody nobody can confirm says to check the list', async () => {
    adapter.batchTransaction.mockRejectedValueOnce(new SaveNotConfirmedError());
    await mount();
    await openAdd();
    pick('u_5');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    const error = await screen.findByTestId('position-members-add-error');
    expect(error).toHaveTextContent('Check the list before you try again');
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

  it("a database that still keeps one row per person: names the person and says what to do, not that somebody was faster (objectstack#44073)", async () => {
    createRefusal = () => Object.assign(new Error('duplicate key value violates unique constraint'), { code: 'UNIQUE_VIOLATION', httpStatus: 409 });
    await mount();
    await openAdd();
    // u_2 holds the position in the East, u_5's assignment without a department has ended, u_4 has none.
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_south' } });
    pick('u_2');
    pick('u_5');
    pick('u_4');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    const error = await screen.findByTestId('position-members-add-error');
    for (const name of ['Li Na', 'Chen Jing']) {
      expect(error).toHaveTextContent(`${name}: This person already has an assignment of this position, and for now only one per person is possible`);
    }
    expect(error).toHaveTextContent('You can change the department of the existing assignment; if it has ended, use “Add again” on it.');
    expect(error).toHaveTextContent('has to update the database first (“os migrate apply”)');
    expect(error).toHaveTextContent('2 people were not added:');
    // CONTROL: u_4 has no other row, so there somebody was faster.
    expect(error).toHaveTextContent('Someone else just changed the members of this position');
    expect(error).not.toHaveTextContent('Zhang Wei');
  });

  it("CONTROL: a row that appeared in the chosen department meanwhile is a concurrent add, also for a holder elsewhere", async () => {
    createRefusal = (body) => {
      rows.push({ id: 'up_race', organization_id: 'org_1', ...body });
      return Object.assign(new Error('duplicate key value violates unique constraint'), { code: 'UNIQUE_VIOLATION', httpStatus: 409 });
    };
    await mount();
    await openAdd();
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_south' } });
    pick('u_2');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    const error = await screen.findByTestId('position-members-add-error');
    expect(error).toHaveTextContent('Someone else just changed the members of this position');
    expect(error).not.toHaveTextContent('os migrate apply');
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
    expect(error).toHaveTextContent('1 person was not added:');
    expect(error).toHaveTextContent('Zhang Wei: This is outside what you may manage; an administrator of the whole organization can change it. (Server: Access denied: business unit outside your delegated subtree)');
    expect(toasts).toEqual(['Added 1 person, effective now']);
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

describe('objectstack#42593 — a delegated administrator adds only inside their departments', () => {
  async function openAdd() {
    fireEvent.click(screen.getByTestId('position-members-add'));
    await screen.findAllByTestId('position-members-add-option');
  }
  const pick = (user: string) => {
    const option = screen.getAllByTestId('position-members-add-option').find((o) => o.getAttribute('data-user') === user)!;
    fireEvent.click(within(option).getByRole('checkbox'));
  };
  const delegate = (placeable: string[]) => {
    delegableRead = async () => ({
      isTenantAdmin: false,
      scopes: [{ setName: 's', businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: placeable }],
      placeableBusinessUnitIds: placeable,
      assignablePositions: ['sales_mgr'],
    });
  };

  it('offers no 跟随本人 (the server refuses an add with no department); with one department it is picked, and the add lands there', async () => {
    delegate(['bu_east']);
    await mount();
    await waitFor(() => expect(adapter.find.mock.calls.length).toBeGreaterThan(0));
    await openAdd();
    await waitFor(() => expect(screen.getByTestId('position-members-add-unit')).toHaveValue('bu_east'));
    expect(screen.queryByTestId('position-members-add-follow')).toBeNull();
    expect(screen.getByTestId('position-members-add-dialog')).toHaveTextContent('You manage people only in your own departments');
    expect(screen.getByTestId('position-members-add-dialog')).toHaveTextContent('recorded under the department you pick');
    expect(screen.getByTestId('position-members-add-dialog')).not.toHaveTextContent('follows their own department by default');
    pick('u_4');
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    await waitFor(() =>
      expect(adapter.create).toHaveBeenCalledWith('sys_user_position', { user_id: 'u_4', position: 'sales_mgr', business_unit_id: 'bu_east' }),
    );
  });

  it('with several departments, Save waits for one to be picked', async () => {
    delegate(['bu_east', 'bu_south']);
    await mount();
    await waitFor(() => expect(adapter.find.mock.calls.length).toBeGreaterThan(0));
    await openAdd();
    await screen.findByTestId('position-members-add-unit');
    pick('u_4');
    expect(screen.getByTestId('position-members-add-confirm')).toBeDisabled();
    fireEvent.change(screen.getByTestId('position-members-add-unit'), { target: { value: 'bu_south' } });
    expect(screen.getByTestId('position-members-add-confirm')).not.toBeDisabled();
  });

  it('an administrator of the whole organization still may follow the person', async () => {
    await mount();
    await openAdd();
    expect(await screen.findByTestId('position-members-add-follow')).toBeInTheDocument();
    expect(screen.getByTestId('position-members-add-dialog')).toHaveTextContent('follows their own department by default');
  });

  it('a row anchored outside their departments, or anchored nowhere, offers no Edit, Move or Remove', async () => {
    delegate(['bu_south']);
    await mount();
    await waitFor(() => expect(adapter.find.mock.calls.length).toBeGreaterThan(0));
    // up_1 (Wang Fang) has no department; up_2 (Li Na) is anchored at bu_east: neither is theirs to change.
    await waitFor(() => expect(within(rowOf('u_2')).queryAllByRole('button')).toEqual([]));
    expect(within(rowOf('u_1')).queryAllByRole('button')).toEqual([]);
    // Adding stays offered: they add inside their own departments.
    expect(screen.getByTestId('position-members-add')).toBeInTheDocument();
  });
});

describe('a delegated administrator is offered Remove by what the report says may be taken away', () => {
  /** u_1 in a listed unit, u_2 in one the scope reaches only as recorded (switched off), u_3 in none, u_5 beyond the scope. */
  const seedUnits = () => {
    rows = [
      { id: 'd_1', user_id: 'u_1', position: 'sales_mgr', organization_id: 'org_1', business_unit_id: 'bu_east' },
      { id: 'd_2', user_id: 'u_2', position: 'sales_mgr', organization_id: 'org_1', business_unit_id: 'bu_south' },
      { id: 'd_3', user_id: 'u_3', position: 'sales_mgr', organization_id: 'org_1' },
      { id: 'd_5', user_id: 'u_5', position: 'sales_mgr', organization_id: 'org_1', business_unit_id: 'bu_fin' },
    ];
  };
  const report = (over: Partial<DelegableScope> = {}): DelegableScope => ({
    isTenantAdmin: false,
    scopes: [{ setName: 's', businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: ['bu_east'] }],
    placeableBusinessUnitIds: ['bu_east'],
    assignablePositions: ['sales_mgr'],
    removableAssignments: [{ businessUnitIds: ['bu_east', 'bu_south'], positions: ['sales_mgr'] }],
    ...over,
  });
  /** The row's actions once the report has arrived, without the rest of Move's words. */
  const offered = async (user: string) => {
    await waitFor(() => expect(within(rowOf('u_5')).queryAllByRole('button')).toEqual([]));
    return actionsOf(user).map((label) => label?.split(' ')[0]);
  };

  it('a row in a switched-off unit offers Remove and nothing that gives; beyond the scope, or with no unit, nothing', async () => {
    seedUnits();
    delegableRead = async () => report();
    await mount();
    expect(await offered('u_1')).toEqual(['Edit', 'Move', 'Remove']);
    expect(await offered('u_2')).toEqual(['Remove']);
    expect(await offered('u_3')).toEqual([]);
    expect(await offered('u_5')).toEqual([]);
  });

  it('a scope that gives nowhere: Remove, no Add, and no line saying the members cannot be removed', async () => {
    seedUnits();
    delegableRead = async () => report({ placeableBusinessUnitIds: [], assignablePositions: [] });
    await mount();
    expect(await offered('u_1')).toEqual(['Remove']);
    expect(await offered('u_2')).toEqual(['Remove']);
    expect(screen.queryByTestId('position-members-add')).toBeNull();
    expect(screen.queryByTestId('position-members-read-only')).toBeNull();
  });

  it('a listed unit whose rows of this position may not be taken away: no Remove and no Move', async () => {
    seedUnits();
    delegableRead = async () => report({ removableAssignments: [{ businessUnitIds: ['bu_south'], positions: ['sales_mgr'] }, { businessUnitIds: ['bu_east'], positions: ['auditor'] }] });
    await mount();
    expect(await offered('u_1')).toEqual(['Edit']);
    expect(await offered('u_2')).toEqual(['Remove']);
  });

  it('Add again takes the ended row away too: offered only where that row may be removed', async () => {
    seedUnits();
    rows = rows.map((r) => ({ ...r, valid_until: '2020-01-01T00:00:00Z' }));
    const readd = async () => {
      fireEvent.click(screen.getByTestId('position-members-filter-ended'));
      return offered('u_1');
    };
    delegableRead = async () => report();
    await mount();
    expect(await readd()).toEqual(['Add']);
    cleanup();
    delegableRead = async () => report({ removableAssignments: [{ businessUnitIds: ['bu_south'], positions: ['sales_mgr'] }] });
    await mount();
    expect(await readd()).toEqual([]);
  });

  it('no Add, and no listed row to remove: the line says so, though an entry names the position', async () => {
    seedUnits();
    delegableRead = async () =>
      report({ placeableBusinessUnitIds: [], assignablePositions: [], removableAssignments: [{ businessUnitIds: ['bu_other'], positions: ['sales_mgr'] }] });
    await mount();
    expect(await screen.findByTestId('position-members-read-only')).toBeInTheDocument();
    expect(await offered('u_1')).toEqual([]);
  });

  it('a list of another shape is no answer, and an entry of another shape admits nothing', async () => {
    seedUnits();
    delegableRead = async () => report({ removableAssignments: 'all' as never });
    await mount();
    expect(await offered('u_1')).toEqual(['Edit', 'Move', 'Remove']);
    cleanup();
    delegableRead = async () => report({ removableAssignments: [{ businessUnitIds: ['bu_east'] }, null, { positions: ['sales_mgr'] }] as never });
    await mount();
    expect(await offered('u_1')).toEqual(['Edit']);
  });

  it('a server that does not serve the list: Remove stays where the other changes are', async () => {
    seedUnits();
    delegableRead = async () => report({ removableAssignments: undefined });
    await mount();
    expect(await offered('u_1')).toEqual(['Edit', 'Move', 'Remove']);
    expect(await offered('u_2')).toEqual([]);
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
    expect(actionsOf('u_1')).toContain('Remove');
    expect(within(rowOf('u_3')).getByTestId('position-members-end-early')).toBeInTheDocument();
    expect(screen.queryByTestId('position-members-read-only')).toBeNull();
    expect(document.body.textContent).not.toMatch(/managing members needs|管理成员需要/);
  });

  it('in Chinese too: 添加成员 and 移除, and no 「管理成员」 refusal', async () => {
    authoring.value = false;
    locale.value = 'zh-CN';
    await mount();
    expect(screen.getByTestId('position-members-add')).toHaveTextContent('添加成员');
    expect(actionsOf('u_1')).toContain('移除');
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
    pick('u_1', 'position-members-remove');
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
    pick('u_1', 'position-members-remove');
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await waitFor(() => expect(screen.getByTestId('page-people')).toHaveTextContent('2'));
    expect(pageReads.n).toBe(1);
  });

  it('a refused remove writes nothing and the page is not read again', async () => {
    adapter.delete.mockImplementationOnce(async () => {
      throw Object.assign(new Error('Access denied'), { code: 'PERMISSION_DENIED', httpStatus: 403 });
    });
    await mount();
    pick('u_1', 'position-members-remove');
    fireEvent.click(await screen.findByTestId('position-members-remove-confirm'));

    await screen.findByTestId('position-members-remove-error');
    expect(pageReads.n).toBe(0);
    expect(screen.getByTestId('page-people')).toHaveTextContent('3');
  });
});

describe('objectstack#41805 — Edit, Move and Add again', () => {
  const scope = { setName: 's', businessUnit: 'east', includeSubtree: true, manageAssignments: true, assignablePermissionSets: [], businessUnitIds: ['bu_east'] };

  describe('the row actions, by row kind and by capability', () => {
    it('a caller without the row grant: no Edit, Move or Add again either', async () => {
      grants.write = false;
      await mount();
      expect(actionsOf('u_1')).toEqual([]);
      fireEvent.click(screen.getByTestId('position-members-filter-ended'));
      expect(actionsOf('u_5')).toEqual([]);
    });

    it('an organization administrator, whose right creates and removes rows only: Move, Remove and Add again, no Edit', async () => {
      delegableRead = async () => ({ isTenantAdmin: false, scopes: [], placeableBusinessUnitIds: [], assignablePositions: [] });
      await mount();
      await waitFor(() => expect(actionsOf('u_1')).toEqual(['Move to another position…', 'Remove']));
      fireEvent.click(screen.getByTestId('position-members-filter-ended'));
      expect(actionsOf('u_5')).toEqual(['Add again']);
    });

    it('a delegate whose scope covers the position: every action; one whose scope does not: none', async () => {
      delegableRead = async () => ({ isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: ['bu_east'], assignablePositions: ['sales_mgr'] });
      const first = await mount();
      // A row anchored in their department: every action. An unanchored row is a tenant administrator's: none (#42593).
      await waitFor(() => expect(actionsOf('u_2')).toEqual(['Edit', 'Move to another position…', 'Remove']));
      expect(actionsOf('u_1')).toEqual([]);
      first.unmount();
      delegableRead = async () => ({ isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: ['bu_east'], assignablePositions: [] });
      await mount();
      await waitFor(() => expect(actionsOf('u_2')).toEqual([]));
    });
  });

  describe('Edit', () => {
    it("changing only the end date is one update of that column: the row's id stays, and the people count and tab label do not move", async () => {
      await mount();
      const before = screen.getByTestId('page-people').textContent;
      fireEvent.click(within(rowOf('u_2')).getByTestId('position-members-edit'));
      const dialog = await screen.findByTestId('position-members-edit-dialog');
      expect(within(dialog).getByRole('heading')).toHaveTextContent('Change Li Na’s settings in “Sales manager”');
      // The dialog opens on the row's settings.
      expect(screen.getByTestId('position-members-settings-end-day')).toHaveValue('2027-06-30');
      expect(screen.getByTestId('position-members-settings-unit')).toHaveValue('bu_east');
      expect(screen.getByTestId('position-members-settings-note')).toHaveValue('Acting lead');
      fireEvent.change(screen.getByTestId('position-members-settings-end-day'), { target: { value: '2027-09-30' } });
      fireEvent.click(screen.getByTestId('position-members-edit-confirm'));
      await waitFor(() => expect(screen.queryByTestId('position-members-edit-dialog')).toBeNull());

      expect(adapter.update).toHaveBeenCalledTimes(1);
      expect(adapter.update).toHaveBeenCalledWith('sys_user_position', 'up_2', { valid_until: '2027-09-30T16:00:00.000Z' });
      expect(adapter.batchTransaction).not.toHaveBeenCalled();
      expect(adapter.delete).not.toHaveBeenCalled();
      expect(toasts).toEqual(['Saved']);
      await waitFor(() => expect(within(rowOf('u_2')).getByTestId('position-members-validity')).toHaveTextContent('Until 2027-09-30'));
      expect(rows.find((r) => r.user_id === 'u_2')?.id).toBe('up_2');
      expect(pageReads.n).toBe(1);
      expect(screen.getByTestId('page-people').textContent).toBe(before);
      expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 3');
    });

    it("shows the server's refusal in the dialog and keeps it open", async () => {
      updateRefusal = Object.assign(new Error("Outside your delegated scope: business unit 'bu_south' is outside the delegated subtree"), {
        code: 'DELEGATION_SCOPE_VIOLATION',
        httpStatus: 403,
      });
      await mount();
      fireEvent.click(within(rowOf('u_2')).getByTestId('position-members-edit'));
      await screen.findByTestId('position-members-edit-dialog');
      fireEvent.change(screen.getByTestId('position-members-settings-unit'), { target: { value: 'bu_south' } });
      fireEvent.click(screen.getByTestId('position-members-edit-confirm'));
      const error = await screen.findByTestId('position-members-edit-error');
      expect(error).toHaveTextContent("The change was not saved: This is outside what you may manage; an administrator of the whole organization can change it. (Server: Outside your delegated scope: business unit 'bu_south' is outside the delegated subtree)");
      expect(rows.find((r) => r.id === 'up_2')?.business_unit_id).toBe('bu_east');
    });
  });

  describe('Move to another position', () => {
    async function openMove(user: string) {
      pick(user, 'position-members-move');
      await screen.findByTestId('position-members-move-dialog');
      await screen.findAllByTestId('position-members-move-option');
    }
    const option = (position: string) =>
      screen.getAllByTestId('position-members-move-option').find((o) => o.getAttribute('data-position') === position)!;

    it('offers every other position but the audience anchors and the platform administrator, and moves the person in one batch', async () => {
      await mount();
      await openMove('u_1');
      expect(screen.getAllByTestId('position-members-move-option').map((o) => o.getAttribute('data-position'))).toEqual([
        'sales_rep',
        'sales_vp',
      ]);
      fireEvent.click(within(option('sales_rep')).getByRole('radio'));
      fireEvent.change(screen.getByTestId('position-members-settings-note'), { target: { value: 'Promoted' } });
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      await waitFor(() => expect(screen.queryByTestId('position-members-move-dialog')).toBeNull());

      expect(adapter.batchTransaction).toHaveBeenCalledTimes(1);
      expect(adapter.batchTransaction).toHaveBeenCalledWith([
        { object: 'sys_user_position', action: 'delete', id: 'up_1' },
        { object: 'sys_user_position', action: 'create', data: { user_id: 'u_1', position: 'sales_rep', reason: 'Promoted' } },
      ]);
      expect(adapter.delete).not.toHaveBeenCalled();
      expect(adapter.create).not.toHaveBeenCalled();
      expect(toasts).toEqual(['Wang Fang was moved to “Sales rep”']);
      await waitFor(() => expect(shownUsers()).toEqual(['u_3', 'u_2']));
      expect(rows.filter((r) => r.user_id === 'u_1').map((r) => r.position)).toEqual(['sales_rep']);
    });

    // objectstack#44545 — the answer was lost: the rows are read again, and nothing says "refused".
    it('a move nobody can confirm reads the members again and says to check the list', async () => {
      adapter.batchTransaction.mockRejectedValueOnce(new SaveNotConfirmedError());
      await mount();
      const readsBefore = adapter.find.mock.calls.filter(([o]) => o === 'sys_user_position').length;
      await openMove('u_1');
      fireEvent.click(within(option('sales_rep')).getByRole('radio'));
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      const error = await screen.findByTestId('position-members-move-error');
      expect(error).toHaveTextContent('Check the list before you try again');
      expect(adapter.find.mock.calls.filter(([o]) => o === 'sys_user_position').length).toBeGreaterThan(readsBefore);
    });

    it('a refused new assignment changes nothing and is named: the person still holds the position', async () => {
      batchRefusal = (_op, index) =>
        index === 1
          ? Object.assign(new Error("Outside your delegated scope: position 'sales_rep' distributes a set not in the scope's allowlist"), {
              code: 'DELEGATION_SCOPE_VIOLATION',
              httpStatus: 403,
            })
          : null;
      await mount();
      await openMove('u_1');
      fireEvent.click(within(option('sales_rep')).getByRole('radio'));
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      const error = await screen.findByTestId('position-members-move-error');
      expect(error).toHaveTextContent(
        "Nothing was changed: the new assignment to “Sales rep” was refused. This is outside what you may manage; an administrator of the whole organization can change it. (Server: Outside your delegated scope: position 'sales_rep' distributes a set not in the scope's allowlist)",
      );
      expect(rows.filter((r) => r.user_id === 'u_1').map((r) => [r.id, r.position])).toEqual([['up_1', 'sales_mgr']]);
      expect(shownUsers()).toContain('u_1');
    });

    it('a refused removal is named as the removal from this position', async () => {
      batchRefusal = (_op, index) => (index === 0 ? Object.assign(new Error('Access denied'), { code: 'PERMISSION_DENIED', httpStatus: 403 }) : null);
      await mount();
      await openMove('u_1');
      fireEvent.click(within(option('sales_vp')).getByRole('radio'));
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      expect(await screen.findByTestId('position-members-move-error')).toHaveTextContent(
        'Nothing was changed: removing them from “Sales manager” was refused. This is outside what you may manage; an administrator of the whole organization can change it. (Server: Access denied)',
      );
    });

    it("clears the person's ended row of the new position in the same batch; a position they hold already cannot be picked", async () => {
      rows.push(
        { id: 'up_8', user_id: 'u_1', position: 'sales_rep', organization_id: 'org_1', valid_until: iso(NOW - 10 * DAY) },
        { id: 'up_9', user_id: 'u_1', position: 'sales_vp', organization_id: 'org_1' },
      );
      await mount();
      await openMove('u_1');
      expect(within(option('sales_vp')).getByRole('radio')).toBeDisabled();
      expect(option('sales_vp')).toHaveTextContent('already holds it');
      fireEvent.click(within(option('sales_rep')).getByRole('radio'));
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      await waitFor(() => expect(adapter.batchTransaction).toHaveBeenCalledTimes(1));
      expect(adapter.batchTransaction.mock.calls[0][0].map((o: { action: string; id?: string }) => [o.action, o.id ?? null])).toEqual([
        ['delete', 'up_1'],
        ['delete', 'up_8'],
        ['create', null],
      ]);
    });

    it("a database that still keeps one row per person refuses the move, and the dialog says so (objectstack#44073)", async () => {
      // u_2 is in the East; their row of the new position names the South.
      rows.push({ id: 'up_8', user_id: 'u_2', position: 'sales_rep', organization_id: 'org_1', business_unit_id: 'bu_south' });
      createRefusal = () => Object.assign(new Error('duplicate key value violates unique constraint'), { code: 'UNIQUE_VIOLATION', httpStatus: 409 });
      await mount();
      await openMove('u_2');
      fireEvent.click(within(option('sales_rep')).getByRole('radio'));
      fireEvent.click(screen.getByTestId('position-members-move-confirm'));
      const error = await screen.findByTestId('position-members-move-error');
      expect(error).toHaveTextContent('The change was not saved: This person already has an assignment of this position');
      expect(error).toHaveTextContent('has to update the database first (“os migrate apply”)');
      expect(shownUsers()).toContain('u_2');
    });

    it("a delegate sees a position outside what they may assign, and cannot pick it", async () => {
      delegableRead = async () => ({ isTenantAdmin: false, scopes: [scope], placeableBusinessUnitIds: ['bu_east'], assignablePositions: ['sales_mgr', 'sales_rep'] });
      await mount();
      await waitFor(() => expect(within(rowOf('u_2')).queryByTestId('position-members-more')).not.toBeNull());
      await openMove('u_2');
      expect(within(option('sales_vp')).getByRole('radio')).toBeDisabled();
      expect(option('sales_vp')).toHaveTextContent('outside what you may assign');
      expect(within(option('sales_rep')).getByRole('radio')).not.toBeDisabled();
    });
  });

  describe('Add again', () => {
    it('re-adding an ended member is one request, opening on the dialog the mockup draws', async () => {
      await mount();
      fireEvent.click(screen.getByTestId('position-members-filter-ended'));
      fireEvent.click(within(rowOf('u_5')).getByTestId('position-members-re-add'));
      const dialog = await screen.findByTestId('position-members-edit-dialog');
      expect(within(dialog).getByRole('heading')).toHaveTextContent('Add Chen Jing to “Sales manager” again');
      fireEvent.click(screen.getByTestId('position-members-settings-long-term'));
      expect(screen.getByTestId('position-members-edit-confirm')).toHaveTextContent('Add again');
      fireEvent.click(screen.getByTestId('position-members-edit-confirm'));
      await waitFor(() => expect(screen.queryByTestId('position-members-edit-dialog')).toBeNull());
      expect(adapter.batchTransaction).toHaveBeenCalledTimes(1);
      expect(adapter.batchTransaction).toHaveBeenCalledWith([
        { object: 'sys_user_position', action: 'delete', id: 'up_4' },
        { object: 'sys_user_position', action: 'create', data: { user_id: 'u_5', position: 'sales_mgr' } },
      ]);
      expect(adapter.delete).not.toHaveBeenCalled();
      expect(adapter.create).not.toHaveBeenCalled();
      expect(toasts).toEqual(['Chen Jing was added again, effective now']);
      await waitFor(() => expect(screen.getByTestId('position-members-filter-current')).toHaveTextContent('Current 4'));
      expect(screen.getByTestId('page-people')).toHaveTextContent('4');
    });
  });

  it('in Chinese: 修改, 调到其他岗位… and 重新添加, and the editMem title', async () => {
    locale.value = 'zh-CN';
    await mount();
    expect(actionsOf('u_1')).toEqual(['修改', '调到其他岗位…', '移除']);
    fireEvent.click(within(rowOf('u_1')).getByTestId('position-members-edit'));
    const dialog = await screen.findByTestId('position-members-edit-dialog');
    expect(within(dialog).getByRole('heading')).toHaveTextContent('修改 Wang Fang 在「Sales manager」中的设置');
    expect(screen.getByTestId('position-members-edit-confirm')).toHaveTextContent('保存');
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    expect(actionsOf('u_5')).toEqual(['重新添加']);
  });
});

/**
 * objectstack#42249 — the organization identities (owner, administrator,
 * member, external member) are held through each member's role, and the server
 * refuses an assignment row naming one (`reserved_identity_position`), so a
 * member is never offered a move to one. An admin-created position is offered,
 * even one named with the same prefix, and its tab keeps Add members.
 */
describe('[#42249] Move never offers an organization identity', () => {
  const IDENTITY = 'com.objectstack.identity';
  const CUSTOM = 'com.example.crm.custom';

  for (const [lang, addWord] of [
    ['en', 'Add members'],
    ['zh-CN', '添加成员'],
  ] as const) {
    it(`lists the admin-created positions and none of the four identities (${lang})`, async () => {
      locale.value = lang;
      extraPositions = [
        { name: 'org_owner', label: 'Organization owner', _packageId: IDENTITY, _holderCount: 1 },
        { name: 'org_admin', label: 'Organization administrator', _packageId: IDENTITY, _holderCount: 1 },
        { name: 'org_desk', label: 'Front desk', _packageId: CUSTOM, _holderCount: 0 },
        { name: 'org_member', label: 'Organization member', _packageId: IDENTITY, _holderCount: 4 },
        { name: 'org_external', label: 'External member', _packageId: IDENTITY, _holderCount: 0 },
      ];
      await mount();
      expect(screen.getByTestId('position-members-add')).toHaveTextContent(addWord);
      pick('u_1', 'position-members-move');
      await screen.findByTestId('position-members-move-dialog');
      const offered = (await screen.findAllByTestId('position-members-move-option')).map((o) => o.getAttribute('data-position'));
      expect(offered).toEqual(['sales_rep', 'sales_vp', 'org_desk']);
    });
  }
});

describe('giving a person a position whose holder counts as an administrator', () => {
  beforeEach(() => {
    servedSets = [{ name: 'app_builder', systemPermissions: ['manage_metadata'] }, { name: 'sales_user', systemPermissions: ['manage_users'] }];
  });
  const openAdd = async () => {
    await mount();
    fireEvent.click(screen.getByTestId('position-members-add'));
    await screen.findAllByTestId('position-members-add-option');
  };

  it('the add dialog says so and still adds; CONTROL: a position without that capability says nothing', async () => {
    managerSets = ['sales_user', 'app_builder'];
    await openAdd();
    expect(screen.getByTestId('administrator-capability-notice')).toBeInTheDocument();
    const option = screen.getAllByTestId('position-members-add-option')[0]!;
    fireEvent.click(within(option).queryByRole('checkbox') ?? option);
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    await waitFor(() => expect(screen.queryByTestId('position-members-add-dialog')).toBeNull());
    cleanup();
    managerSets = ['sales_user'];
    await openAdd();
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
  });

  it('the move dialog says so for the picked target alone', async () => {
    extraPositions = [{ name: 'platform_ops', label: 'Platform ops', permissionSets: ['app_builder'] }];
    await mount();
    pick('u_1', 'position-members-move');
    const options = await screen.findAllByTestId('position-members-move-option');
    const choose = (position: string) =>
      fireEvent.click(within(options.find((o) => o.getAttribute('data-position') === position)!).getByRole('radio'));
    choose('sales_rep');
    expect(screen.queryByTestId('administrator-capability-notice')).toBeNull();
    choose('platform_ops');
    expect(screen.getByTestId('administrator-capability-notice')).toBeInTheDocument();
    expect(screen.getByTestId('position-members-move-confirm')).toBeEnabled();
  });
});

describe('[ADR-0117 D6] which companies an assignment covers', () => {
  const EAST = { companyIds: ['c_east'] };
  beforeEach(() => {
    severalCompanies.value = true;
    companyNames = { c_east: 'East Co', c_north: 'North Co', c_south: 'South Co', c_west: 'West Co', c_hidden: null };
    coverageOf = { bu_east: EAST, u_1: { companyIds: [] }, u_3: { companyIds: [] } };
  });
  const lineOf = (user: string) => within(rowOf(user)).queryByTestId('company-coverage');

  it('CONTROL: with one company nothing is asked and nothing is drawn, in the list and in the dialog', async () => {
    for (const answer of [false, undefined]) {
      severalCompanies.value = answer;
      await mount();
      fireEvent.click(screen.getByTestId('position-members-add'));
      await screen.findByTestId('position-members-add-pick-unit');
      expect(screen.queryByTestId('company-coverage')).toBeNull();
      expect(screen.queryByTestId('company-coverage-hint')).toBeNull();
      expect(screen.queryByTestId('company-coverage-follow-each')).toBeNull();
      cleanup();
    }
    expect(describeCompanyCoverage).not.toHaveBeenCalled();
  });

  it('asks once for the whole list: by department, and by person where a row names none', async () => {
    await mount();
    await waitFor(() => expect(lineOf('u_2')).toHaveTextContent('Covers East Co'));
    expect(describeCompanyCoverage.mock.calls).toEqual([[{ unitIds: ['bu_east'], userIds: ['u_1', 'u_3'] }]]);
    expect(lineOf('u_1')).toHaveTextContent('Covers no company');
    expect(lineOf('u_3')).toHaveTextContent('Covers no company');
    // The phone's cards say the same, and the note says once what it means.
    expect(within(screen.getByTestId('position-members-cards')).getAllByTestId('company-coverage')).toHaveLength(3);
    expect(screen.getByTestId('company-coverage-hint')).toHaveTextContent('which records the person can see depends on their permissions');
  });

  it('what is not told draws nothing, never "covers no company"', async () => {
    coverageOf = { bu_east: EAST };
    await mount();
    await waitFor(() => expect(lineOf('u_2')).toBeInTheDocument());
    expect(lineOf('u_1')).toBeNull();
    expect(lineOf('u_3')).toBeNull();
  });

  it('a failed read is said once and no row claims anything; a server without the read stays silent', async () => {
    coverageRefusal = Object.assign(new Error('boom'), { httpStatus: 500 });
    await mount();
    await waitFor(() =>
      expect(screen.getByTestId('company-coverage-failed')).toHaveTextContent('Could not read which companies are covered.'));
    expect(screen.queryByTestId('company-coverage')).toBeNull();
    cleanup();
    coverageRefusal = Object.assign(new Error('not served'), { httpStatus: 501 });
    await mount();
    await waitFor(() => expect(describeCompanyCoverage).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('company-coverage-failed')).toBeNull();
  });

  it('an ended assignment covers nothing and is not asked about', async () => {
    coverageOf.u_5 = EAST;
    await mount();
    fireEvent.click(screen.getByTestId('position-members-filter-ended'));
    await waitFor(() => expect(shownUsers()).toEqual(['u_5']));
    expect(lineOf('u_5')).toBeNull();
    expect(describeCompanyCoverage.mock.calls.flatMap(([q]) => q.userIds ?? [])).not.toContain('u_5');
  });

  it('names three and offers the rest; companies the caller may not see by name are one phrase', async () => {
    coverageOf.bu_east = { companyIds: ['c_hidden', 'c_west', 'c_south', 'c_north', 'c_east'] };
    await mount();
    await waitFor(() => expect(lineOf('u_2')).toHaveTextContent('Covers East Co, North Co, South Co +2'));
    fireEvent.click(within(lineOf('u_2')!).getByRole('button', { name: 'Show all companies' }));
    expect(lineOf('u_2')).toHaveTextContent('Covers East Co, North Co, South Co, West Co, companies whose names you may not see');
  });

  it('the add dialog says it for the department picked, and in words while each person follows their own', async () => {
    await mount();
    coverageOf.bu_fin = { companyIds: [] };
    fireEvent.click(screen.getByTestId('position-members-add'));
    const dialog = within(await screen.findByTestId('position-members-add-dialog'));
    expect(dialog.getByTestId('company-coverage-follow-each')).toHaveTextContent('each person’s own departments');
    fireEvent.change(await dialog.findByTestId('position-members-add-unit'), { target: { value: 'bu_fin' } });
    expect(await dialog.findByText('Covers no company')).toBeInTheDocument();
    expect(dialog.queryByTestId('company-coverage-follow-each')).toBeNull();
    fireEvent.change(dialog.getByTestId('position-members-add-unit'), { target: { value: 'bu_east' } });
    expect(await dialog.findByText('Covers East Co')).toBeInTheDocument();
  });

  it('the edit dialog says it for the row’s department, and for the person once the row follows them', async () => {
    coverageOf.u_2 = { companyIds: ['c_south'] };
    await mount();
    fireEvent.click(within(rowOf('u_2')).getByTestId('position-members-edit'));
    const dialog = within(await screen.findByTestId('position-members-edit-dialog'));
    expect(await dialog.findByText('Covers East Co')).toBeInTheDocument();
    fireEvent.click(dialog.getByTestId('position-members-settings-follow'));
    expect(await dialog.findByText('Covers South Co')).toBeInTheDocument();
  });

  it('is read again with the rows after a write', async () => {
    await mount();
    await waitFor(() => expect(lineOf('u_2')).toHaveTextContent('Covers East Co'));
    coverageOf.bu_east = { companyIds: ['c_north'] };
    pick('u_1', 'position-members-remove');
    await waitFor(() => expect(screen.getByTestId('position-members-remove-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('position-members-remove-confirm'));
    await waitFor(() => expect(lineOf('u_2')).toHaveTextContent('Covers North Co'));
  });

  it('in Chinese', async () => {
    locale.value = 'zh-CN';
    await mount();
    await waitFor(() => expect(lineOf('u_2')).toHaveTextContent('管到East Co'));
    expect(lineOf('u_1')).toHaveTextContent('没有管到任何公司');
  });
});
