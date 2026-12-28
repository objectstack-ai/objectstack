// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46474 — the full-page inbox while its app is in Design mode: no
 * read receipt is written. A row still opens, and stays unread; «Mark all
 * read» says why it does nothing. Outside the mode both write as before.
 *
 * The feeds and the record view are stood in for, as in
 * `InboxPage-36741.test.tsx`; the mode is the shell's real controller.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const bell = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const said = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock('sonner', async (importOriginal) => {
  const real = await importOriginal<typeof import('sonner')>();
  return { ...real, toast: Object.assign(vi.fn(), real.toast, said) };
});
vi.mock('../../../hooks/useInboxBell', () => ({
  useInboxBell: () => bell.current,
  postInboxReadReceipts: vi.fn(async () => {}),
}));
vi.mock('../../../hooks/sharedUserFeeds', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSharedActivityFeed: () => ({ value: [], status: 'ready', readable: true }),
  readEarlierInboxMessages: vi.fn(async () => []),
  refreshSharedInbox: vi.fn(),
}));
vi.mock('../useInboxPageApprovals', () => ({
  useInboxPageApprovals: () => ({ requests: [], total: 0, status: 'ready' }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', email: 'u1@example.com' } }),
}));
vi.mock('../../../console/appObjectScope', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStartEmbeddedRecordReads: () => {},
  useStartObjectsReferencing: () => {},
}));
vi.mock('../../RecordDetailView', () => ({
  RecordDetailView: (props: { recordIdOverride: string }) => <div data-testid="record-stub">{props.recordIdOverride}</div>,
}));

// Load the source's dynamic imports during collection, not inside a clocked case.
import '@objectstack/formula/eval-permissions';
import { InboxPage } from '../InboxPage';
import { postInboxReadReceipts } from '../../../hooks/useInboxBell';
import { DesignModeProvider, useDesignModeController } from '../../../layout/designMode';

const note = (id: string) => ({
  id,
  notification_id: `nid-${id}`,
  type: `topic.${id}`,
  title: `Title ${id}`,
  body: `Body ${id}`,
  is_read: false,
  created_at: '2026-10-01T10:00:00Z',
  action_url: `/task/t-${id}`,
});

function App() {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <button type="button" onClick={() => mode.enter()}>enter</button>
      <button type="button" onClick={() => mode.cancel()}>leave</button>
      <Routes>
        <Route path="/apps/:appName/inbox" element={<InboxPage dataSource={null} />} />
      </Routes>
    </DesignModeProvider>
  );
}

const press = (el: HTMLElement) => act(async () => { fireEvent.click(el); });
const open = (id: string) => press(screen.getAllByTestId('inbox-page-row').find((r) => r.getAttribute('data-item-id') === id)!);
const written = () => [
  ...vi.mocked(bell.current.markManyRead as () => void).mock.calls,
  ...vi.mocked(bell.current.markAllRead as () => void).mock.calls,
  ...vi.mocked(postInboxReadReceipts).mock.calls,
];

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1280 });
  bell.current = {
    notifications: [note('n1'), note('n2')],
    status: 'ready',
    unreadCount: 2,
    pendingApprovalsCount: 0,
    pendingApprovals: [],
    refreshPendingApprovals: vi.fn(),
    markAllRead: vi.fn(async () => {}),
    markRead: vi.fn(async () => {}),
    markManyRead: vi.fn(async () => {}),
  };
  render(
    <MemoryRouter initialEntries={['/apps/crm/inbox']}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <App />
      </I18nProvider>
    </MemoryRouter>,
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1024 });
});

describe('the inbox in Design mode (objectstack#46474)', () => {
  it('opens a notification without marking it read, and marks it once the mode is left', async () => {
    await press(screen.getByText('enter'));
    await open('n2');
    expect(screen.getByTestId('record-stub')).toHaveTextContent('t-n2');
    expect(written()).toEqual([]);

    await press(screen.getByText('leave'));
    await open('n2');
    expect(written()).toEqual([[['n2']]]);
  });

  it('«Mark all read» says why it does nothing, and marks them once the mode is left', async () => {
    await press(screen.getByText('enter'));
    await press(screen.getByTestId('inbox-page-mark-all-read'));
    expect(written()).toEqual([]);
    expect(said.info).toHaveBeenCalledWith('Records can’t be changed in Design mode.', { id: 'design-mode-record-held' });

    await press(screen.getByText('leave'));
    await press(screen.getByTestId('inbox-page-mark-all-read'));
    expect(bell.current.markAllRead).toHaveBeenCalledTimes(1);
  });
});
