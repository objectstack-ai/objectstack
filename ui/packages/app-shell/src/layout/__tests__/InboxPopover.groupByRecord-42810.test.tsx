// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42810 — a mention's title names the person, not the record, so
 * grouping by topic and title folded mentions on two records into one entry:
 * only the newest record could be opened, and opening it marked both read.
 *
 * The links below are the ones the mention writer produces
 * (`/OBJECT/ID?comments=ROOT&comment=ID`, plugin-audit's `commentRecordPath`),
 * so two mentions on ONE record already carry two different links.
 */

import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const navigateMock = vi.fn();

vi.mock('react-router-dom', () => ({
  useNavigate: () => navigateMock,
  useParams: () => ({ appName: 'crm' }),
  useLocation: () => ({ pathname: '/', search: '' }),
}));

vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ currentAppName: 'crm' }),
}));

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [{ name: 'crm', label: 'CRM' }], loading: false }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    language: 'en',
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
        String(options?.[name] ?? ''),
      ),
  }),
}));

vi.mock('@object-ui/components', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Button: ({ children, ...p }: any) => <button type="button" {...p}>{children}</button>,
  Sheet: ({ children }: any) => <div>{children}</div>,
  SheetTrigger: ({ children }: any) => <div>{children}</div>,
  SheetContent: ({ children }: any) => <div>{children}</div>,
  SheetTitle: ({ children }: any) => <div>{children}</div>,
  Tabs: ({ children }: any) => <div>{children}</div>,
  TabsList: ({ children }: any) => <div>{children}</div>,
  TabsTrigger: ({ children }: any) => <button type="button">{children}</button>,
  TabsContent: ({ children }: any) => <div>{children}</div>,
}));

vi.mock('lucide-react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Bell: () => <span />,
  CheckSquare: () => <span />,
  Activity: () => <span />,
  ChevronRight: () => <span />,
}));

// Load the source's dynamic imports during collection, not inside a clocked case.
import '@objectstack/formula/eval-permissions';
import { InboxPopover } from '../InboxPopover';
import { groupNotifications, type InboxNotification } from '../inboxGrouping';

const mention = (id: string, action_url: string | null, over: Partial<InboxNotification> = {}): InboxNotification => ({
  id,
  notification_id: `nid-${id}`,
  type: 'collab.mention',
  title: 'Ada Lovelace mentioned you',
  body: `Comment ${id}`,
  is_read: false,
  created_at: '2026-12-22T10:00:00Z',
  action_url,
  ...over,
});

/** The member ids of each group, in list order. */
const folded = (...rows: InboxNotification[]) => groupNotifications(rows).map((g) => g.items.map((n) => n.id));

describe('groupNotifications — a group is about one record', () => {
  it('keeps mentions on two records apart, each group with its own key and unread count', () => {
    const groups = groupNotifications([
      mention('a', '/crm_account/acc1?comments=a'),
      mention('b', '/crm_account/acc2?comments=b', { is_read: true }),
    ]);
    expect(groups.map((g) => g.items.map((n) => n.id))).toEqual([['a'], ['b']]);
    expect(groups.map((g) => g.unreadCount)).toEqual([1, 0]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(2);
  });

  it('keeps one record id on two objects apart', () => {
    expect(folded(mention('a', '/crm_account/1'), mention('b', '/crm_contact/1'))).toEqual([['a'], ['b']]);
  });

  it('folds mentions on one record, whatever comment each link names', () => {
    expect(
      folded(
        mention('c', '/crm_account/acc1?comments=root&comment=c'),
        mention('b', '/crm_account/acc1?comments=b'),
        mention('a', '/crm_account/acc1'),
      ),
    ).toEqual([['c', 'b', 'a']]);
  });

  it('keeps two approval requests apart and folds repeats about one request', () => {
    expect(
      folded(
        mention('r1', '/system/approvals?request=1'),
        mention('r2', '/system/approvals?request=2'),
        mention('r1b', '/system/approvals?request=1'),
      ),
    ).toEqual([['r1', 'r1b'], ['r2']]);
  });

  it('compares a link that names no record whole', () => {
    expect(
      folded(
        mention('a', 'https://example.com/report'),
        mention('b', 'https://example.com/report'),
        mention('c', 'https://example.com/other'),
      ),
    ).toEqual([['a', 'b'], ['c']]);
  });

  it('groups rows with no link by topic and title, as before', () => {
    expect(folded(mention('a', null), mention('b', ''), mention('c', '/crm_account/acc1'))).toEqual([['a', 'b'], ['c']]);
  });
});

describe('InboxPopover — mentions on two records', () => {
  beforeEach(() => navigateMock.mockReset());

  /** The bell over rows whose read state answers `onMarkRead`, as the shared feed's does. */
  function Bell({ initial }: { initial: InboxNotification[] }) {
    const [rows, setRows] = useState(initial);
    const read = (ids: string[]) => setRows((prev) => prev.map((n) => (ids.includes(n.id) ? { ...n, is_read: true } : n)));
    return (
      <InboxPopover
        notifications={rows}
        unreadCount={rows.filter((n) => !n.is_read).length}
        pendingApprovalsCount={0}
        activity={{ value: [], status: 'ready', readable: true }}
        onMarkAllRead={() => read(rows.map((n) => n.id))}
        onMarkRead={(id) => read([id])}
        onMarkManyRead={read}
      />
    );
  }

  it('draws two rows, each opens its own record, and opening one leaves the other unread', async () => {
    const user = userEvent.setup();
    render(
      <Bell
        initial={[
          mention('a', '/crm_account/acc1?comments=a', { body: 'Please check the renewal date' }),
          mention('b', '/crm_account/acc2?comments=b', { body: 'Can you call them back?' }),
        ]}
      />,
    );
    const list = within(screen.getByTestId('inbox-notifications-scroll'));
    expect(list.getAllByText('Ada Lovelace mentioned you')).toHaveLength(2);
    expect(list.queryByText('×2')).toBeNull();
    expect(screen.getByTestId('inbox-bell-badge')).toHaveTextContent('2');

    await user.click(list.getByText('Please check the renewal date'));
    expect(navigateMock.mock.calls.map((c) => c[0])).toEqual(['/apps/crm/crm_account/acc1?comments=a']);
    // «Unread» is the default filter: only the row that was opened leaves it.
    expect(list.queryByText('Please check the renewal date')).toBeNull();
    expect(screen.getByTestId('inbox-bell-badge')).toHaveTextContent('1');

    await user.click(list.getByText('Can you call them back?'));
    expect(navigateMock.mock.calls.map((c) => c[0])).toEqual([
      '/apps/crm/crm_account/acc1?comments=a',
      '/apps/crm/crm_account/acc2?comments=b',
    ]);
  });
});
