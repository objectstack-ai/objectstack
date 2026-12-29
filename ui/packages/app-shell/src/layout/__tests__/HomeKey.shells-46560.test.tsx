// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — the three shells that draw the way home themselves, each
 * through its own component: an app (`ConsoleLayout`) and the documentation
 * portal (`DocsPortalShell`) while the sidebar is collapsed, and the bar whose
 * product mark is the home key (`AppHeader`). What the key says and does is
 * pinned in `HomeKey-46560.test.tsx`.
 *
 * The sidebar and the chrome beside the subject are stubs.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      String(options?.defaultValue ?? key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name])),
    language: 'en',
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' }, organizations: [], activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

const { WORKBENCH, CRM } = vi.hoisted(() => ({
  WORKBENCH: { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench', active: true, navigation: [] },
  CRM: { name: 'crm', label: 'Service', active: true, navigation: [] },
}));
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [WORKBENCH, CRM], objects: [], dashboards: [], pages: [], reports: [] }),
}));
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => null }));
vi.mock('../../hooks/useAiSurface', () => ({ useAiSurfaceEnabled: () => ({ enabled: false, isLoading: false }) }));
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServedApps: (apps: unknown[]) => apps,
  useServedAppsSettled: () => true,
  useLauncherApps: (apps: unknown[]) => ({ apps, pending: false }),
}));
vi.mock('../../hooks/useAddAppEntries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAddAppEntries: () => [],
  useMayAddApp: () => false,
}));
vi.mock('../../hooks/useApprovalsServed', () => ({ useApprovalsServed: () => true }));

/** What the shared feeds answer; a case changes it as a poll would. */
const feeds = { messages: [] as Array<Record<string, unknown>>, approvals: 0 };
vi.mock('../../hooks/sharedUserFeeds', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSharedInboxFeed: () => ({ status: 'ready', value: feeds.messages }),
  useSharedPendingApprovalRequests: () => ({ status: 'ready', value: { total: feeds.approvals, requests: [] } }),
}));
const toast = vi.fn();
vi.mock('../../chrome/notificationToast', () => ({ presentNotificationToast: (given: unknown) => toast(given) }));

vi.mock('../UnifiedSidebar', () => ({ UnifiedSidebar: () => <nav aria-label="App menu" /> }));
vi.mock('../useConsoleChatDock', () => ({ useConsoleChatDock: () => ({ control: null, rail: null, sheet: null }) }));
vi.mock('../ConsoleNotificationBanners', () => ({ ConsoleNotificationBanners: () => null }));
vi.mock('../../preview/DraftPreviewBar', () => ({ DraftPreviewBar: () => null }));
vi.mock('../../preview/UnpublishedAppBar', () => ({ UnpublishedAppBar: () => null }));
vi.mock('../../console/home/HomeLayout', () => ({ HomeLayout: () => null, HomeCommandPalette: () => null }));
vi.mock('../HelpMenu', () => ({ HelpMenu: () => null }));
vi.mock('../AccountMenu', () => ({ AccountMenu: () => null }));
vi.mock('../AppSwitcher', () => ({ AppSwitcher: () => null }));
vi.mock('../WorkspaceSwitcher', () => ({ WorkspaceSwitcher: () => null }));
vi.mock('../CurrentOrganizationIndicator', () => ({ CurrentOrganizationIndicator: () => null }));

// The shells reach these lazily; their load is paid at collection.
import '@object-ui/plugin-detail';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { useSidebar } from '@object-ui/components';
import { DocsPortalShell } from '../../console/docs/DocsPortalShell';
import { NavigationProvider } from '../../context/NavigationContext';
import { __resetInboxArrivals } from '../../hooks/inboxArrivals';
import { AppHeader } from '../AppHeader';
import { ConsoleLayout } from '../ConsoleLayout';
import { PageHeader } from '../PageHeader';

const HOME = '/apps/com.objectstack.workbench/component/workbench/home';
const message = (n: number) => ({
  id: `n${n}`,
  notification_id: `e${n}`,
  title: `Message ${n}`,
  type: `topic.${n}`,
  is_read: false,
  created_at: '2026-12-28T09:00:00Z',
});

/** The page under test, and the sidebar's own way to collapse. */
function Page() {
  const { setOpen } = useSidebar();
  return (
    <>
      <PageHeader title="The page" />
      <button type="button" onClick={() => setOpen(false)}>
        collapse
      </button>
    </>
  );
}

function open(path: string, shell: () => React.ReactElement) {
  const tree = () => (
    <MemoryRouter initialEntries={[path]}>
      <NavigationProvider>{shell()}</NavigationProvider>
    </MemoryRouter>
  );
  const view = render(tree());
  return { poll: () => act(async () => view.rerender(tree())) };
}

const appShell = (app: typeof CRM) => () => (
  <ConsoleLayout activeAppName={app.name} activeApp={app} onAppChange={() => undefined} objects={[]}>
    <Page />
  </ConsoleLayout>
);
const docsShell = () => (
  <DocsPortalShell>
    <Page />
  </DocsPortalShell>
);

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  Object.assign(feeds, { messages: [], approvals: 0 });
  __resetInboxArrivals();
  toast.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ headers: new Headers(), ok: true, status: 200, json: async () => ({ data: [] }) })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = 'sidebar_state=; path=/; max-age=0';
  localStorage.clear();
});

describe('a shell with its sidebar collapsed (objectstack#46560)', () => {
  it.each([
    { where: 'an app', path: '/apps/crm/ticket', shell: appShell(CRM), menu: 'sidebar-app-menu-trigger' },
    { where: 'the documentation portal', path: '/docs/crm', shell: docsShell, menu: 'sidebar-docs-portal-menu-trigger' },
  ])('$where: the page’s header holds the home key with its counts, and the menu', async ({ path, shell, menu }) => {
    Object.assign(feeds, { messages: [message(1)], approvals: 2 });
    open(path, shell);
    expect(screen.queryByTestId('home-key')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'collapse' }));
    const header = within(screen.getByTestId('page-header'));
    const key = header.getByRole('link', { name: 'Home, 1 unread topics, 2 pending approvals' });
    expect(key).toHaveAttribute('href', HOME);
    expect(within(key).getByTestId('home-key-dot')).toBeInTheDocument();
    expect(header.getByTestId(menu)).toBeInTheDocument();
    expect(screen.queryByTestId('shell-collapsed-bar')).toBeNull();
  });

  it('the home itself: no key and no logo, the expand button alone', async () => {
    open('/apps/workbench/component/workbench/home', appShell(WORKBENCH));
    await userEvent.click(screen.getByRole('button', { name: 'collapse' }));
    expect(within(screen.getByTestId('page-header')).getByTestId('shell-sidebar-expand')).toBeInTheDocument();
    expect(screen.queryByTestId('home-key')).toBeNull();
    expect(screen.queryByTestId('sidebar-app-menu-trigger')).toBeNull();
  });
});

describe('a bar whose product mark is the home key (objectstack#46560)', () => {
  const bar = () => <AppHeader variant="home" />;

  it('the mark opens the home, its name and its tooltip say what waits, and no bell is drawn', () => {
    Object.assign(feeds, { messages: [message(1)], approvals: 2 });
    open('/organizations', bar);
    const mark = screen.getByRole('link', { name: 'Home, 1 unread topics, 2 pending approvals' });
    expect(mark).toHaveAttribute('href', HOME);
    expect(mark).toHaveAttribute('title', 'Home, 1 unread topics, 2 pending approvals');
    expect(within(mark).getByTestId('home-key-dot')).toBeInTheDocument();
    expect(screen.queryByTestId('inbox-bell-intent')).toBeNull();
  });

  it('a message that arrives is announced once', async () => {
    feeds.messages = [message(1)];
    const { poll } = open('/organizations', bar);
    expect(toast).not.toHaveBeenCalled();
    feeds.messages = [message(2), message(1)];
    await poll();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Message 2' }));
  });
});
