// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The full-page inbox (objectstack#36741). What these pin:
 *  - three tabs with the bell's counts, «Needs your action» on top of the
 *    notifications, which goes to the approvals tab;
 *  - the first row is shown on arrival but not read; opening a notification
 *    marks its whole coalesced row read through the bell's own write, then
 *    re-reads the shared feed so the sidebar's badge drops; a phone picks
 *    nothing by itself; «Mark all read» reaches the server for older rows;
 *  - the right pane embeds the record a notification is about, and the
 *    request an approval row names, through the record view;
 *  - «Unread only» keeps a row read on this visit listed;
 *  - J / K move the selection; a decided request hands it to the next one;
 *  - a phone shows one row per topic, as many as its tab's badge counts, and an
 *    item over the list, which Back closes (objectstack#42846).
 *
 * The feeds and the record view are stood in for: their reads and their pages
 * are pinned in their own suites; what the page owes is the wiring.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';
import type { InboxNotification } from '../../../layout/inboxGrouping';
import type { PendingApprovalRequest } from '../../../hooks/sharedUserFeeds';

const bellState = vi.hoisted(() => ({
  current: {} as Record<string, any>,
  approvals: {} as Record<string, any>,
  refreshSharedInbox: (() => {}) as () => void,
}));

vi.mock('../../../hooks/useInboxBell', () => ({
  useInboxBell: () => bellState.current,
  postInboxReadReceipts: vi.fn(async () => {}),
}));

vi.mock('../../../hooks/sharedUserFeeds', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useSharedActivityFeed: () => ({
      value: [
        { id: 'act1', type: 'update', objectName: 'task', recordId: 't9', user: 'Ada', description: 'updated Task 9', timestamp: '2026-10-01T10:00:00Z' },
      ],
      status: 'ready',
      readable: true,
    }),
    readEarlierInboxMessages: vi.fn(async () => []),
    refreshSharedInbox: () => bellState.refreshSharedInbox(),
  };
});

vi.mock('../useInboxPageApprovals', () => ({
  useInboxPageApprovals: () => bellState.approvals,
}));

vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAuth: () => ({ user: { id: 'u1', email: 'u1@example.com' } }) };
});

const started = vi.hoisted(() => ({ embedded: vi.fn(), referencing: vi.fn() }));
vi.mock('../../../console/appObjectScope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStartEmbeddedRecordReads: started.embedded,
  useStartObjectsReferencing: started.referencing,
}));

vi.mock('../../RecordDetailView', () => ({
  RecordDetailView: (props: { objectNameOverride: string; recordIdOverride: string; embedded?: boolean }) => (
    <div data-testid="record-stub" data-embedded={String(!!props.embedded)}>
      {`${props.objectNameOverride}/${props.recordIdOverride}`}
    </div>
  ),
}));

// Load the source's dynamic imports during collection, not inside a clocked case.
import '@objectstack/formula/eval-permissions';
import { InboxPage } from '../InboxPage';
import { ShellPageActionsSlotContext } from '../../../layout/shellPageActionsSlot';
import { postInboxReadReceipts } from '../../../hooks/useInboxBell';
import { readEarlierInboxMessages } from '../../../hooks/sharedUserFeeds';

const note = (id: string, extra: Partial<InboxNotification> = {}): InboxNotification => ({
  id,
  notification_id: `nid-${id}`,
  type: `topic.${id}`,
  title: `Title ${id}`,
  body: `Body ${id}`,
  is_read: false,
  created_at: '2026-10-01T10:00:00Z',
  ...extra,
});

const request = (id: string): PendingApprovalRequest => ({
  id,
  processLabel: 'Contract approval',
  recordTitle: `Contract ${id}`,
  createdAt: '2026-10-01T08:00:00Z',
  row: { id, object_name: 'contract', submitter_name: 'Zhang Wei' },
});

function LocationProbe() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="location">{`${location.pathname}${location.search}`}</output>
      <button type="button" data-testid="browser-back" onClick={() => navigate(-1)} />
    </>
  );
}

function page(path: string, earlier: readonly string[] = []) {
  const el = <InboxPage dataSource={null} />;
  return (
    <MemoryRouter initialEntries={[...earlier, path]}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <LocationProbe />
        <Routes>
          <Route path="/apps/:appName/inbox" element={el} />
          <Route path="/apps/:appName/inbox/:inboxTab" element={el} />
          <Route path="*" element={null} />
        </Routes>
      </I18nProvider>
    </MemoryRouter>
  );
}

const location = () => screen.getByTestId('location').textContent;
const rows = () => screen.getAllByTestId('inbox-page-row');

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  window.dispatchEvent(new Event('resize'));
}

let markManyRead: ReturnType<typeof vi.fn>;
let refreshed: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.mocked(postInboxReadReceipts).mockClear();
  setViewport(1280);
  markManyRead = vi.fn(async () => {});
  refreshed = vi.fn();
  bellState.refreshSharedInbox = refreshed as unknown as () => void;
  bellState.current = {
    notifications: [
      note('n1', { action_url: '/task/t1' }),
      note('d1', { type: 'digest', title: 'Daily digest', action_url: null }),
      note('d2', { type: 'digest', title: 'Daily digest', action_url: null }),
      note('n3', { is_read: true, action_url: '/system/approvals?request=r1' }),
    ],
    status: 'ready',
    unreadCount: 3,
    pendingApprovalsCount: 2,
    pendingApprovals: [],
    refreshPendingApprovals: vi.fn(),
    markAllRead: vi.fn(async () => {}),
    markRead: vi.fn(async () => {}),
    markManyRead,
  };
  bellState.approvals = { requests: [request('r1'), request('r2'), request('r3')], total: 3, status: 'ready' };
});

afterEach(() => {
  cleanup();
  setViewport(1024);
});

describe('InboxPage — the full-page inbox (objectstack#36741)', () => {
  it('draws the three tabs with the bell’s counts and «Needs your action» first', () => {
    render(page('/apps/crm/inbox'));
    expect(screen.getByTestId('inbox-page-tab-count-notifications').textContent).toBe('2');
    expect(screen.getByTestId('inbox-page-tab-count-approvals').textContent).toBe('3');
    expect(screen.getByTestId('inbox-page-tab-activity')).toBeTruthy();
    fireEvent.click(screen.getByTestId('inbox-page-needs-you'));
    expect(location()).toMatch(/^\/apps\/crm\/inbox\/approvals/);
  });

  it('on the approvals tab, starts the request page’s reads beside the list, then those of the submitted record’s object', () => {
    started.embedded.mockClear();
    started.referencing.mockClear();
    bellState.approvals = { requests: [], total: 0, status: 'loading' };
    const view = render(page('/apps/crm/inbox/approvals?item=r2'));
    expect(started.embedded).toHaveBeenLastCalledWith('sys_approval_request');
    expect(started.referencing).toHaveBeenLastCalledWith(null);
    expect(screen.queryByTestId('record-stub')).toBeNull();
    bellState.approvals = { requests: [request('r2')], total: 1, status: 'ready' };
    view.rerender(page('/apps/crm/inbox/approvals?item=r2'));
    expect(started.referencing).toHaveBeenLastCalledWith('contract');
  });

  it('CONTROL: another tab, or a phone with no row picked, starts none', () => {
    started.embedded.mockClear();
    render(page('/apps/crm/inbox/notifications'));
    expect(started.embedded).toHaveBeenLastCalledWith(null);
    cleanup();
    setViewport(375);
    render(page('/apps/crm/inbox/approvals'));
    expect(started.embedded).toHaveBeenLastCalledWith(null);
    expect(started.referencing).toHaveBeenLastCalledWith(null);
  });

  it('shows the first row on arrival without reading it', () => {
    render(page('/apps/crm/inbox'));
    expect(location()).toBe('/apps/crm/inbox?item=n1');
    expect(markManyRead).not.toHaveBeenCalled();
    // The pane embeds the record the notification is about.
    const stub = screen.getByTestId('record-stub');
    expect(stub.textContent).toBe('task/t1');
    expect(stub.getAttribute('data-embedded')).toBe('true');
  });

  it('reads a row the user opens through the bell, and re-reads the shared feed', async () => {
    render(page('/apps/crm/inbox'));
    const first = rows().find((r) => r.getAttribute('data-item-id') === 'n1')!;
    fireEvent.click(first);
    expect(markManyRead).toHaveBeenCalledWith(['n1']);
    await act(async () => {});
    expect(refreshed).toHaveBeenCalled();
    fireEvent.click(rows().find((r) => r.textContent?.includes('Daily digest'))!);
    expect(markManyRead).toHaveBeenCalledWith(['d1', 'd2']);
  });

  it('a phone shows the list and picks nothing by itself', () => {
    setViewport(375);
    render(page('/apps/crm/inbox'));
    expect(location()).toBe('/apps/crm/inbox');
    expect(markManyRead).not.toHaveBeenCalled();
  });

  it('«Mark all read» reaches the server when only older loaded rows are unread', async () => {
    const window20 = Array.from({ length: 20 }, (_, i) => note(`w${i}`, { is_read: true, title: `Window ${i}` }));
    bellState.current = { ...bellState.current, notifications: window20, unreadCount: 0 };
    vi.mocked(readEarlierInboxMessages).mockResolvedValueOnce([note('old1', { title: 'Older one' })]);
    render(page('/apps/crm/inbox?item=w0'));
    fireEvent.click(screen.getByTestId('inbox-page-load-earlier'));
    await act(async () => {});
    const markAll = screen.getByTestId('inbox-page-mark-all-read') as HTMLButtonElement;
    expect(markAll.disabled).toBe(false);
    fireEvent.click(markAll);
    expect(bellState.current.markAllRead).not.toHaveBeenCalled();
    expect(postInboxReadReceipts).toHaveBeenCalledWith('read/all');
  });

  it('opens the full record from the pane', () => {
    render(page('/apps/crm/inbox?item=n1'));
    fireEvent.click(screen.getByTestId('inbox-detail-open-full'));
    expect(location()).toBe('/apps/crm/task/record/t1');
  });

  it('a comment notice opens the full record at the comment it names (objectstack#46129)', () => {
    bellState.current.notifications = [note('n1', { action_url: '/task/t1?attachment=a1&comments=c1&comment=c2' })];
    render(page('/apps/crm/inbox?item=n1'));
    fireEvent.click(screen.getByTestId('inbox-detail-open-full'));
    expect(location()).toBe('/apps/crm/task/record/t1?attachment=a1&comments=c1&comment=c2');
  });

  it('keeps a coalesced row one row, lists each occurrence, and marks them all read', () => {
    // An address that names the row is the user opening it.
    render(page('/apps/crm/inbox?item=d1'));
    const digest = rows().find((r) => r.textContent?.includes('Daily digest'))!;
    expect(within(digest).getByText('×2')).toBeTruthy();
    expect(screen.getByTestId('inbox-detail-occurrences').querySelectorAll('li')).toHaveLength(2);
    expect(markManyRead).toHaveBeenCalledWith(['d1', 'd2']);
  });

  it('lists mentions on two records as two rows, and opening one reads only that one (objectstack#42810)', () => {
    const mention = { type: 'collab.mention', title: 'Ada mentioned you' };
    bellState.current.notifications = [
      note('n0', { action_url: '/task/t0' }),
      note('m1', { ...mention, action_url: '/task/t1?comments=c1' }),
      note('m2', { ...mention, action_url: '/task/t2?comments=c2' }),
    ];
    render(page('/apps/crm/inbox'));
    expect(rows().map((r) => r.getAttribute('data-item-id'))).toEqual(['n0', 'm1', 'm2']);
    fireEvent.click(rows()[1]);
    expect(markManyRead.mock.calls).toEqual([[['m1']]]);
    expect(screen.getByTestId('record-stub').textContent).toBe('task/t1');
    fireEvent.click(rows()[2]);
    expect(markManyRead.mock.calls).toEqual([[['m1']], [['m2']]]);
    expect(screen.getByTestId('record-stub').textContent).toBe('task/t2');
  });

  it('«Unread only» hides a row already read, and lists it again when switched off', () => {
    render(page('/apps/crm/inbox?item=n1'));
    expect(rows().some((r) => r.textContent?.includes('Title n3'))).toBe(false);
    fireEvent.click(screen.getByTestId('inbox-page-unread-only'));
    expect(rows().some((r) => r.textContent?.includes('Title n3'))).toBe(true);
  });

  it('keeps a row read on this visit listed under «Unread only»', () => {
    const view = render(page('/apps/crm/inbox?item=n1'));
    bellState.current = {
      ...bellState.current,
      notifications: bellState.current.notifications.map((n: InboxNotification) => (n.id === 'n1' ? { ...n, is_read: true } : n)),
    };
    view.rerender(page('/apps/crm/inbox?item=n1'));
    expect(rows().some((r) => r.getAttribute('data-item-id') === 'n1')).toBe(true);
  });

  it('a notification about a request embeds that request', () => {
    render(page('/apps/crm/inbox?item=n3'));
    fireEvent.click(screen.getByTestId('inbox-page-unread-only'));
    expect(screen.getByTestId('record-stub').textContent).toBe('sys_approval_request/r1');
  });

  it('J / K move the selection, and not while typing', () => {
    render(page('/apps/crm/inbox?item=n1'));
    fireEvent.keyDown(window, { key: 'j' });
    expect(location()).toBe('/apps/crm/inbox?item=d1');
    fireEvent.keyDown(window, { key: 'k' });
    expect(location()).toBe('/apps/crm/inbox?item=n1');
    const field = document.createElement('textarea');
    document.body.appendChild(field);
    fireEvent.keyDown(field, { key: 'j' });
    expect(location()).toBe('/apps/crm/inbox?item=n1');
    field.remove();
  });

  it('lists the waiting requests and embeds the selected one', () => {
    render(page('/apps/crm/inbox/approvals'));
    expect(location()).toBe('/apps/crm/inbox/approvals?item=r1');
    expect(rows()).toHaveLength(3);
    expect(rows()[0].textContent).toContain('Contract approval');
    expect(rows()[0].textContent).toContain('Zhang Wei');
    expect(screen.getByTestId('record-stub').textContent).toBe('sys_approval_request/r1');
  });

  it('hands the selection to the next request once the selected one is decided', () => {
    const view = render(page('/apps/crm/inbox/approvals?item=r2'));
    bellState.approvals = { requests: [request('r1'), request('r3')], total: 2, status: 'ready' };
    view.rerender(page('/apps/crm/inbox/approvals?item=r2'));
    expect(location()).toBe('/apps/crm/inbox/approvals?item=r3');
    expect(screen.getByTestId('record-stub').textContent).toBe('sys_approval_request/r3');
  });

  it('shows the record an activity row happened on', () => {
    render(page('/apps/crm/inbox/activity'));
    expect(location()).toBe('/apps/crm/inbox/activity?item=act1');
    expect(screen.getByTestId('record-stub').textContent).toBe('task/t9');
  });

  // objectstack#37858 — the header is this page's top bar and keeps its own
  // buttons at the end, where the shell's corner Ask AI would sit: the page
  // draws the shell's group last in that row instead (the group counts itself,
  // so the corner button is not drawn over «Mark all read»).
  it('ends its header row with the shell’s group, after its own buttons', () => {
    const group = () => <div data-testid="shell-group-stub" />;
    render(<ShellPageActionsSlotContext.Provider value={group}>{page('/apps/crm/inbox')}</ShellPageActionsSlotContext.Provider>);
    const cluster = screen.getByTestId('inbox-page-mark-all-read').parentElement as HTMLElement;
    const order = Array.from(cluster.children).map((c) => c.getAttribute('data-testid'));
    expect(order).toEqual(['inbox-page-unread-only', 'inbox-page-mark-all-read', 'inbox-page-shell-divider', 'shell-group-stub']);
  });

  it('draws no group and no hairline outside the shell', () => {
    render(page('/apps/crm/inbox'));
    expect(screen.queryByTestId('inbox-page-shell-divider')).toBeNull();
  });
});

describe('InboxPage on a phone, where the bottom bar’s Notifications leads (objectstack#42846)', () => {
  const HOME = '/apps/crm';
  const digest = { type: 'digest.daily', title: 'Project digest', action_url: null };
  const backToList = () => screen.getByRole('button', { name: 'Back to the list' });

  beforeEach(() => {
    setViewport(390);
    bellState.current.notifications = [
      note('n1', { action_url: '/task/record/t1' }),
      ...Array.from({ length: 9 }, (_, i) => note(`g${i}`, digest)),
      note('old', { is_read: true, title: 'Old news' }),
    ];
  });

  it('lists one row per topic, its repeats counted, as many rows as the tab’s badge counts', () => {
    render(page('/apps/crm/inbox'));
    expect(rows().map((r) => r.getAttribute('data-item-id'))).toEqual(['n1', 'g0']);
    expect(within(rows()[1]).getByText('×9')).toBeTruthy();
    expect(screen.getByTestId('inbox-page-tab-count-notifications').textContent).toBe('2');
    expect(screen.queryByTestId('inbox-page-detail')).toBeNull();
  });

  it('opens an item over the list, and the browser’s Back returns to the list', () => {
    render(page('/apps/crm/inbox', [HOME]));
    fireEvent.click(rows()[0]);
    expect(location()).toBe('/apps/crm/inbox?item=n1');
    expect(screen.queryByTestId('inbox-page-list')).toBeNull();
    fireEvent.click(screen.getByTestId('browser-back'));
    expect(location()).toBe('/apps/crm/inbox');
    expect(rows()).toHaveLength(2);
  });

  it('«Back to the list» is the same way back: one more Back leaves the page', () => {
    render(page('/apps/crm/inbox', [HOME]));
    fireEvent.click(rows()[0]);
    fireEvent.click(backToList());
    expect(location()).toBe('/apps/crm/inbox');
    fireEvent.click(screen.getByTestId('browser-back'));
    expect(location()).toBe(HOME);
  });

  it('an address that names an item goes back to the list, not out of the page', () => {
    render(page('/apps/crm/inbox?item=n1', [HOME]));
    fireEvent.click(backToList());
    expect(location()).toBe('/apps/crm/inbox');
    expect(rows()).toHaveLength(2);
  });

  it('shows a message already read when the address names it', () => {
    render(page('/apps/crm/inbox?item=old'));
    expect(screen.getByRole('heading', { name: 'Old news' })).toBeTruthy();
    expect(backToList()).toBeTruthy();
    expect(markManyRead).not.toHaveBeenCalled();
  });

  it('shows the list when the address names an item that is gone', () => {
    render(page('/apps/crm/inbox/approvals?item=decided-since'));
    expect(rows()).toHaveLength(3);
    expect(screen.queryByTestId('inbox-page-detail')).toBeNull();
  });
});
