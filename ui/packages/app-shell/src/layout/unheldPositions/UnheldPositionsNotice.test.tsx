// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44221 — the notice and its dialog, rendered together against a
 * fake server:
 *
 *  - the line counts the open app's unheld positions, and the second read is
 *    made only when there is one;
 *  - two clicks assign a position to the caller, as one `sys_user_position`
 *    row that names nothing but the person and the position;
 *  - no assignment is offered before the permission sets are read, and a
 *    position that makes its holder an administrator says so before the click;
 *  - a refusal is said on the row, and the row stays assignable;
 *  - after a self-assignment, closing reloads the page, unless the page may
 *    hold something unsaved: then a Reload button is offered;
 *  - a delegated administrator is offered only the choice of people, with a
 *    department inside their own;
 *  - 「Don't show again」 takes one click and is kept;
 *  - the line never moves a page that is drawn (objectstack#45875): it lies
 *    over the page its reads answered on, and stands above the pages opened
 *    after that one, and stepping aside costs no field a letter
 *    (objectstack#47397).
 */

import '@testing-library/jest-dom/vitest';
import { useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { DelegableScope } from '@object-ui/auth';
import { SaveNotConfirmedError } from '@object-ui/core';

const ERP = 'app.example.erp';

const session = { userId: 'u_1' as string | null, organizationId: 'org_1' };
let report: DelegableScope | null;
const describeDelegableScope = vi.fn(async () => report);
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({
    user: session.userId ? { id: session.userId, name: 'Admin Lin', email: 'lin@example.com' } : null,
    activeOrganization: { id: session.organizationId },
    describeDelegableScope,
  }),
}));

const locale = { value: 'en' };
vi.mock('../../views/metadata-admin/i18n.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => locale.value,
}));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useLocalization: () => ({ timezone: 'UTC' }),
}));

type Row = Record<string, unknown>;
let rows: Row[] = [];
let positions: Row[] = [];
let setsRead: () => Promise<Row[]>;
const list = vi.fn(async (type: string): Promise<Row[]> => {
  if (type === 'permission') return setsRead();
  return positions.map((p) => ({
    ...p,
    _holderCount: p._holderCount !== undefined ? p._holderCount : rows.filter((r) => r.position === p.name).length,
  }));
});
// A fresh client per render: nothing here may key on its identity.
vi.mock('../../views/metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ list }),
}));

const people = [
  { id: 'u_1', name: 'Admin Lin', email: 'lin@example.com' },
  { id: 'u_2', name: 'Li Na', email: 'lina@example.com' },
];
let refusal: Error | null = null;
const adapter = {
  find: vi.fn(async (object: string, query: any) => {
    if (object === 'sys_user_position') return { data: rows.filter((r) => r.position === query.$filter.position) };
    if (object === 'sys_user') {
      const ids: string[] | undefined = query?.$filter?.id?.$in;
      return { data: ids ? people.filter((p) => ids.includes(p.id)) : people };
    }
    if (object === 'sys_member') return { data: people.map((p) => ({ user_id: p.id })).slice(query.$skip) };
    if (object === 'sys_business_unit') return { data: [{ id: 'bu_1', name: 'Warehouse East' }] };
    return { data: [] };
  }),
  create: vi.fn(async (_object: string, body: Row) => {
    if (refusal) throw refusal;
    rows.push({ id: `up_${rows.length}`, organization_id: 'org_1', ...body });
    return body;
  }),
  batchTransaction: vi.fn(),
};
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
  useMetadata: () => ({ objects: [{ name: 'sys_member' }, { name: 'sys_business_unit' }] }),
}));

import { registerUnsavedEdits } from '../../chrome/unsavedEdits';
import { UnheldPositionsNotice } from './UnheldPositionsNotice';

const position = (name: string, label: string, over: Row = {}): Row => ({
  name,
  label,
  description: `${label} work`,
  permissionSets: [`${name}_set`],
  _grantedPermissionSets: [{ name: `${name}_set`, via: 'position' }],
  _packageId: ERP,
  ...over,
});
const tenantAdmin = (): DelegableScope =>
  ({
    isTenantAdmin: true,
    scopes: [],
    placeableBusinessUnitIds: [],
    assignablePositions: ['clerk', 'erp_admin'],
  }) as unknown as DelegableScope;

const reload = vi.fn();
let releases: Array<() => void> = [];
/** What the page under the notice holds. */
const behind = document.createElement('div');

beforeEach(() => {
  session.userId = 'u_1';
  session.organizationId = 'org_1';
  locale.value = 'en';
  report = tenantAdmin();
  rows = [];
  refusal = null;
  positions = [
    position('clerk', 'Stock clerk'),
    position('erp_admin', 'ERP administrator'),
    position('other', 'Other app', { _packageId: 'app.example.crm' }),
  ];
  setsRead = async () => [
    { name: 'clerk_set', systemPermissions: [] },
    { name: 'erp_admin_set', systemPermissions: ['manage_metadata'] },
  ];
  localStorage.clear();
  behind.innerHTML = '<main><p>A page</p></main>';
  document.body.appendChild(behind);
  vi.spyOn(window.location, 'reload').mockImplementation(reload);
});
afterEach(() => {
  cleanup();
  for (const release of releases) release();
  releases = [];
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

let goTo: ReturnType<typeof useNavigate>;
function Navigator() {
  const navigate = useNavigate();
  useEffect(() => {
    goTo = navigate;
  });
  return null;
}
const mount = (page: ReactNode = null) =>
  render(<UnheldPositionsNotice packageId={ERP} appLabel="HotERP" />, {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={[`/apps/${ERP}/item`]}>
        <Navigator />
        {page}
        {children}
      </MemoryRouter>
    ),
  });
/** The notice's reads have answered and it has drawn what they say: `count` position reads were made by now. */
async function readsDrawn(count = 1) {
  await waitFor(() => expect(list).toHaveBeenCalledTimes(count));
  await act(async () => {
    await Promise.allSettled(list.mock.results.map((result) => result.value));
    await Promise.allSettled(describeDelegableScope.mock.results.map((result) => result.value));
  });
}
async function openDialog() {
  fireEvent.click(await screen.findByTestId('unheld-positions-assign'));
  await screen.findByTestId('unheld-positions-list');
}
const rowOf = (name: string) =>
  screen.getAllByTestId('unheld-positions-row').find((r) => r.getAttribute('data-position') === name)!;

describe('the line', () => {
  it('counts the positions of the open app that nobody holds, after one read of each kind', async () => {
    const { rerender } = mount();
    await readsDrawn();
    expect(screen.getByTestId('unheld-positions-notice')).toHaveTextContent('HotERP has 2 positions nobody holds yet.');
    rerender(<UnheldPositionsNotice packageId={ERP} appLabel="HotERP" />);
    await readsDrawn();
    expect(list.mock.calls).toEqual([['position', { include: 'grants' }]]);
    expect(describeDelegableScope).toHaveBeenCalledTimes(1);
  });

  it('does not show when every position has a holder, and does not ask what the caller may assign', async () => {
    rows = [{ position: 'clerk', user_id: 'u_2' }, { position: 'erp_admin', user_id: 'u_2' }];
    mount();
    await readsDrawn();
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();
    expect(describeDelegableScope).not.toHaveBeenCalled();
  });

  it('does not show to a caller the server lets assign none of them, nor when a read fails', async () => {
    report = { ...tenantAdmin(), isTenantAdmin: false, assignablePositions: [] };
    mount();
    await readsDrawn();
    expect(describeDelegableScope).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();
    cleanup();
    list.mockRejectedValueOnce(new Error('down'));
    mount();
    await readsDrawn(2);
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();
  });

  it('goes away with one click, stays away, and comes back in another organization or for a new position', async () => {
    const { unmount } = mount();
    fireEvent.click(await screen.findByTestId('unheld-positions-put-away'));
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();
    unmount();

    const again = mount();
    await readsDrawn(2);
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();

    session.organizationId = 'org_2';
    again.rerender(<UnheldPositionsNotice packageId={ERP} appLabel="HotERP" />);
    expect(await screen.findByTestId('unheld-positions-notice')).toBeInTheDocument();
    again.unmount();

    session.organizationId = 'org_1';
    positions.push(position('auditor', 'Auditor'));
    report = { ...tenantAdmin(), assignablePositions: ['clerk', 'erp_admin', 'auditor'] };
    mount();
    await readsDrawn(4);
    expect(screen.getByTestId('unheld-positions-notice')).toHaveTextContent('3 positions');
  });

  it('speaks Chinese in a Chinese session', async () => {
    locale.value = 'zh-CN';
    mount();
    await readsDrawn();
    expect(screen.getByTestId('unheld-positions-notice')).toHaveTextContent('「HotERP」有 2 个岗位还没有人担任。');
  });
});

// objectstack#45875 — out of the flow is the `fixed` class: jsdom lays nothing out,
// and `e2e/live/unheld-positions-line.spec.ts` measures the rows in a browser.
describe('the page under the line stays where it was drawn', () => {
  const line = () => screen.getByTestId('unheld-positions-notice');
  const open = (path: string) => act(async () => { await goTo(`/apps/${ERP}/${path}`); });
  const stepsAside = () => waitFor(() => expect(screen.queryByTestId('unheld-positions-notice')).toBeNull());
  /** The task the line would step aside in has run. */
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- one macrotask, to prove that nothing happens in it
  const turn = () => act(async () => { await new Promise((resolve) => setTimeout(resolve)); });

  it('an answer that arrives on a drawn page lies over it, and stays there while that page is open', async () => {
    mount();
    expect(screen.queryByTestId('unheld-positions-notice')).toBeNull();
    await readsDrawn();
    expect(line()).toHaveClass('fixed');
    // `app-shell/src/styles.css` takes it off paper, where it would lie on every sheet (objectstack#46904).
    expect(line()).toHaveAttribute('data-print-hide');
    // Another view of the same list keeps the list's own header on screen.
    await open('item/view/open_items');
    expect(line()).toHaveClass('fixed');
    await open('item/view/all?recordId=r1');
    expect(line()).toHaveClass('fixed');
  });

  // objectstack#47411 — no media query applies here: what is drawn on a phone is the live spec's to measure.
  it('is not drawn over a phone\'s page, and is on the next one', async () => {
    mount();
    await readsDrawn();
    expect(line()).toHaveClass('max-md:hidden');
    await open('item/record/r1');
    expect(line()).not.toHaveClass('max-md:hidden');
  });

  it('stands above the next page the person opens, and above every page after it, with no further read', async () => {
    mount();
    await readsDrawn();
    await open('item/record/r1');
    expect(line()).not.toHaveClass('fixed');
    expect(line()).toHaveTextContent('HotERP has 2 positions');
    await open('item');
    expect(line()).not.toHaveClass('fixed');
    expect(list).toHaveBeenCalledTimes(1);
    expect(describeDelegableScope).toHaveBeenCalledTimes(1);
  });

  it('steps aside at the first press or typing in the page, not at one in the line, and stands above the next page', async () => {
    behind.innerHTML = '<main><input aria-label="Search" /><button>Add line</button></main>';
    let mounts = 0;
    for (const work of [
      () => fireEvent.pointerDown(screen.getByRole('button', { name: 'Add line' })),
      () => fireEvent.input(screen.getByRole('textbox', { name: 'Search' }), { target: { value: 'bolt' } }),
    ]) {
      mount();
      await readsDrawn(++mounts);
      fireEvent.pointerDown(screen.getByTestId('unheld-positions-assign'));
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the line stays
      await turn();
      expect(line()).toHaveClass('fixed');
      work();
      await stepsAside();
      await open('order');
      expect(line()).not.toHaveClass('fixed');
      // Above the page it is in nobody's way, and stays.
      work();
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the line stays
      await turn();
      expect(line()).toBeInTheDocument();
      cleanup();
    }
  });

  // objectstack#47397 — a browser lets React render between two listeners of one typed event, and names the
  // event in `window.event`, by which React puts an update made in a listener first. An event a script sends
  // does neither here, so this case does both around the line's own listener.
  it('a letter typed into a field that has an update waiting stays, and the line steps aside', async () => {
    let refresh: () => void = () => {};
    function TitleField() {
      const [value, setValue] = useState('');
      const [, setRound] = useState(0);
      useEffect(() => { refresh = () => setRound((n) => n + 1); }, []);
      return <input aria-label="Title" value={value} onChange={(e) => setValue(e.target.value)} />;
    }
    const nameEvent = (event: Event) => Object.defineProperty(window, 'event', { value: event, configurable: true });
    const renderNow = () => flushSync(() => {});
    mount(<TitleField />);
    await readsDrawn();
    window.addEventListener('input', nameEvent, true);
    document.addEventListener('input', renderNow, true);
    try {
      const field = screen.getByRole('textbox', { name: 'Title' });
      act(() => {
        refresh();
        fireEvent.input(field, { target: { value: 'L' } });
      });
      expect(field).toHaveValue('L');
      await stepsAside();
      expect(field).toHaveValue('L');
    } finally {
      window.removeEventListener('input', nameEvent, true);
      document.removeEventListener('input', renderNow, true);
      Reflect.deleteProperty(window, 'event');
    }
  });

  it('steps aside for typing in a field that keeps its events to itself', async () => {
    behind.innerHTML = '<main><input aria-label="Search" /></main>';
    const field = within(behind).getByRole('textbox', { name: 'Search' });
    field.addEventListener('input', (event) => event.stopPropagation());
    mount();
    await readsDrawn();
    fireEvent.input(field, { target: { value: 'b' } });
    await stepsAside();
  });

  it('listens to the page only while the line lies over it', async () => {
    const listen = vi.spyOn(document, 'addEventListener');
    const heard = () => listen.mock.calls.filter(([type, , capture]) => type === 'input' && capture === true).length;
    rows = [{ position: 'clerk', user_id: 'u_2' }, { position: 'erp_admin', user_id: 'u_2' }];
    mount();
    await readsDrawn();
    expect(heard()).toBe(0);
    cleanup();
    rows = [];
    mount();
    await readsDrawn(2);
    expect(heard()).toBe(1);
  });

  it('lies over the page that is open when the reads answer, not the one they were asked on', async () => {
    let answer: (report: DelegableScope) => void = () => {};
    describeDelegableScope.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    mount();
    await waitFor(() => expect(describeDelegableScope).toHaveBeenCalled());
    await open('item/record/r1');
    await act(async () => answer(tenantAdmin()));
    // The record page is drawn by now, so the line lies over it as well.
    expect(line()).toHaveClass('fixed');
    await open('item');
    expect(line()).not.toHaveClass('fixed');
  });

  it('keeps its place when the counts are read again after an assignment', async () => {
    mount();
    await readsDrawn();
    await open('order');
    behind.innerHTML = '<main><form></form></main>';
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self'));
    await screen.findByTestId('unheld-positions-reload');
    fireEvent.click(screen.getByTestId('unheld-positions-done'));
    await waitFor(() => expect(line()).toHaveTextContent('1 position nobody'));
    expect(line()).not.toHaveClass('fixed');
  });
});

describe('assigning', () => {
  it('two clicks give the caller the position, and closing reloads the page', async () => {
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('erp_admin')).getByTestId('unheld-positions-assign-self'));
    await waitFor(() => expect(within(rowOf('erp_admin')).getByTestId('unheld-positions-held')).toHaveTextContent('Assigned to you'));
    expect(adapter.create.mock.calls).toEqual([['sys_user_position', { user_id: 'u_1', position: 'erp_admin' }]]);
    expect(reload).not.toHaveBeenCalled();
    expect(screen.queryByTestId('unheld-positions-reload')).toBeNull();
    fireEvent.click(screen.getByTestId('unheld-positions-done'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['edits a page registered', () => { releases.push(registerUnsavedEdits('Leave?')); }],
    ['a form on the page', () => { behind.innerHTML = '<main><form><input value="Bolt" /></form></main>'; }],
    ['a message not sent yet', () => { behind.innerHTML = '<textarea>Which items</textarea>'; }],
  ])('with %s, closing keeps the page and Reload is offered', async (_what, hold) => {
    hold();
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self'));
    const button = await screen.findByTestId('unheld-positions-reload');
    expect(screen.getByTestId('unheld-positions-reload-line')).toHaveTextContent('may hold something you have not saved');
    fireEvent.click(screen.getByTestId('unheld-positions-done'));
    expect(reload).not.toHaveBeenCalled();
    expect(button).not.toBeInTheDocument();
    // The line reads the counts again: one position is left.
    await waitFor(() => expect(screen.getByTestId('unheld-positions-notice')).toHaveTextContent('1 position nobody'));
  });

  it('Reload in the dialog reloads the page', async () => {
    behind.innerHTML = '<main><form></form></main>';
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self'));
    fireEvent.click(await screen.findByTestId('unheld-positions-reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('offers no assignment until the permission sets are read, and says which position makes an administrator', async () => {
    let answer: (sets: Row[]) => void = () => {};
    setsRead = () => new Promise((resolve) => { answer = resolve; });
    mount();
    fireEvent.click(await screen.findByTestId('unheld-positions-assign'));
    await screen.findByTestId('unheld-positions-loading');
    expect(screen.queryByTestId('unheld-positions-assign-self')).toBeNull();
    answer([{ name: 'erp_admin_set', systemPermissions: ['manage_metadata'] }]);
    await screen.findByTestId('unheld-positions-list');
    expect(within(rowOf('erp_admin')).getByTestId('administrator-capability-notice')).toBeInTheDocument();
    expect(within(rowOf('clerk')).queryByTestId('administrator-capability-notice')).toBeNull();
  });

  it('says a failed read, offers no assignment, and reads again on Try again', async () => {
    setsRead = async () => { throw new Error('gateway down'); };
    mount();
    fireEvent.click(await screen.findByTestId('unheld-positions-assign'));
    const failed = await screen.findByTestId('unheld-positions-read-failed');
    expect(failed).toHaveTextContent('gateway down');
    setsRead = async () => [];
    fireEvent.click(within(failed).getByRole('button'));
    expect(await screen.findByTestId('unheld-positions-list')).toBeInTheDocument();
  });

  it('says the server’s refusal on the row, which stays assignable, and reloads nothing', async () => {
    refusal = Object.assign(new Error('not yours to give'), { code: 'PERMISSION_DENIED', httpStatus: 403 });
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self'));
    await waitFor(() => expect(within(rowOf('clerk')).getByTestId('unheld-positions-refusal')).toHaveTextContent('not yours to give'));
    expect(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self')).toBeEnabled();
    fireEvent.click(screen.getByTestId('unheld-positions-done'));
    expect(reload).not.toHaveBeenCalled();
  });

  // objectstack#45565 — somebody whose row has ended is added again in one batch, and its answer was lost.
  it('an assignment nobody can confirm says to check the list', async () => {
    rows = [{ id: 'up_1', position: 'clerk', user_id: 'u_1', organization_id: 'org_1', valid_until: '2020-01-01T00:00:00.000Z' }];
    positions = [position('clerk', 'Stock clerk', { _holderCount: 0 })];
    adapter.batchTransaction.mockRejectedValueOnce(new SaveNotConfirmedError());
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-assign-self'));
    await waitFor(() => expect(within(rowOf('clerk')).getByTestId('unheld-positions-refusal')).toHaveTextContent('Check the list before you try again'));
    expect(adapter.batchTransaction).toHaveBeenCalledTimes(1);
  });

  it('assigns a colleague through the Members tab’s dialog, and closing does not reload', async () => {
    mount();
    await openDialog();
    fireEvent.click(within(rowOf('clerk')).getByTestId('unheld-positions-choose'));
    const options = await screen.findAllByTestId('position-members-add-option');
    fireEvent.click(within(options.find((o) => o.getAttribute('data-user') === 'u_2')!).getByRole('checkbox'));
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    await screen.findByTestId('unheld-positions-list');
    expect(adapter.create.mock.calls).toEqual([['sys_user_position', { user_id: 'u_2', position: 'clerk' }]]);
    expect(within(rowOf('clerk')).getByTestId('unheld-positions-held')).toHaveTextContent('Assigned');
    fireEvent.click(screen.getByTestId('unheld-positions-done'));
    expect(reload).not.toHaveBeenCalled();
  });

  it('a delegated administrator is offered only people, inside a department of their own', async () => {
    report = {
      isTenantAdmin: false,
      scopes: [{ manageAssignments: true }],
      placeableBusinessUnitIds: ['bu_1'],
      assignablePositions: ['clerk'],
    } as unknown as DelegableScope;
    mount();
    await openDialog();
    expect(screen.getAllByTestId('unheld-positions-row')).toHaveLength(1);
    expect(screen.queryByTestId('unheld-positions-assign-self')).toBeNull();
    fireEvent.click(screen.getByTestId('unheld-positions-choose'));
    const options = await screen.findAllByTestId('position-members-add-option');
    expect(screen.queryByTestId('position-members-add-follow')).toBeNull();
    fireEvent.click(within(options[0]!).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('position-members-add-confirm')).toBeEnabled());
    fireEvent.click(screen.getByTestId('position-members-add-confirm'));
    await screen.findByTestId('unheld-positions-list');
    expect(adapter.create.mock.calls[0]![1]).toMatchObject({ position: 'clerk', business_unit_id: 'bu_1' });
  });
});
