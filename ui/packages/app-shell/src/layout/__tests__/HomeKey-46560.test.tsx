// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — the top left of an app from 1024 px up: the home key with
 * its dot, the app's logo with one name, and no bell. With the sidebar
 * collapsed the key and the logo stand in the page's header. New messages are
 * still announced, in an app and on the home, and the app menu lists no
 * workbench. A narrower window, and a deployment without the workbench, keep
 * the bell and the row they had.
 *
 * Real subjects: `UnifiedSidebar`, `SidebarAppMenu`, `HomeKey`, the arrival
 * notifier, `ShellPageActionsScope` with `PageHeader`.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';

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
  useAuth: () => ({ user: { id: 'u1' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: () => true, hasCapabilities: () => true }),
}));

let metadataState: { apps: any[]; objects: unknown[] };
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => metadataState }));
vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: undefined, setCurrentAppName: () => undefined }),
}));
vi.mock('../../hooks/useLauncherApps', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useServedApps: (apps: unknown[]) => apps,
  useLauncherApps: (apps: unknown[]) => ({ apps, pending: false }),
}));
vi.mock('../../hooks/useAddAppEntries', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAddAppEntries: () => [],
  useMayAddApp: () => false,
}));
vi.mock('../../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioEntryGate: () => null,
}));
vi.mock('../AccountMenu', () => ({ AccountMenu: () => null }));

/** What the shared feeds answer; a case changes it as a poll would. */
const feeds = { messages: [] as Array<Record<string, unknown>>, approvals: 0, approvalsServed: true };
vi.mock('../../hooks/sharedUserFeeds', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useSharedInboxFeed: () => ({ status: 'ready', value: feeds.messages }),
  useSharedPendingApprovalRequests: () => ({ status: 'ready', value: { total: feeds.approvals, requests: [] } }),
}));
vi.mock('../../hooks/useApprovalsServed', () => ({ useApprovalsServed: () => feeds.approvalsServed }));
const toast = vi.fn();
vi.mock('../../chrome/notificationToast', () => ({ presentNotificationToast: (given: unknown) => toast(given) }));

// The sidebar's source reaches these lazily; their load is paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/kernel';
import { SidebarProvider } from '@object-ui/components';
import { SidebarSectionsProvider } from '../../context/SidebarSectionsProvider';
import { UserStateAdaptersProvider } from '../../context/UserStateAdapters';
import { __resetInboxArrivals } from '../../hooks/inboxArrivals';
import { CollapsedAppHead } from '../HomeKey';
import { OpenAppAreasProvider } from '../OpenAppAreasContext';
import { PageHeader } from '../PageHeader';
import { ShellCollapsedBar, ShellPageActionsScope, ShellSidebarExpandFallback } from '../ShellPageActions';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../runtime-config';
import { SkeletonGrid } from '../../skeletons/SkeletonGrid';
import { SkeletonPage } from '../../skeletons/SkeletonPage';

const object = (name: string) => ({ id: `nav_${name}`, type: 'object', label: name, objectName: name });
const WORKBENCH = {
  name: 'workbench',
  label: 'Workbench',
  _packageId: 'com.objectstack.workbench',
  active: true,
  navigation: [object('sys_task')],
};
const ERP = {
  name: 'erp',
  label: 'HotERP',
  active: true,
  areas: [
    { id: 'sales', label: 'Sales', navigation: [object('order')] },
    { id: 'upkeep', label: 'Equipment Maintenance', navigation: [object('machine')] },
  ],
};
const CRM = { name: 'crm', label: 'Service', active: true, navigation: [object('ticket')] };
const HOME = '/apps/com.objectstack.workbench/component/workbench/home';

const message = (n: number, read = false) => ({
  id: `n${n}`,
  notification_id: `e${n}`,
  title: `Message ${n}`,
  type: `topic.${n}`,
  is_read: read,
  created_at: '2026-12-28T09:00:00Z',
});

function Probe() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

/** What heads the page: its own header, none, or what is drawn while it loads. */
type Header = 'page' | 'none' | 'loading list' | 'loading page';
const HEADS: Record<Header, React.ReactNode> = {
  page: <PageHeader title="The page" />,
  none: <p>a page without a header</p>,
  'loading list': <SkeletonGrid />,
  'loading page': <SkeletonPage />,
};

function Shell({ app, collapsed, header }: { app: string; collapsed: boolean; header: Header }) {
  const navigate = useNavigate();
  const openApp = (segment: string) => navigate(`/apps/${segment}`);
  return (
    <OpenAppAreasProvider>
      <SidebarProvider defaultOpen={!collapsed}>
        <UnifiedSidebar activeAppName={app} onAppChange={openApp} railOverlay />
        <ShellPageActionsScope on={false} sidebarExpand appHead={<CollapsedAppHead activeAppName={app} onAppChange={openApp} />}>
          <ShellCollapsedBar />
          <ShellSidebarExpandFallback />
          {HEADS[header]}
        </ShellPageActionsScope>
      </SidebarProvider>
    </OpenAppAreasProvider>
  );
}

function open(path: string, { apps = [WORKBENCH, ERP, CRM] as any[], collapsed = false, header = 'page' as Header } = {}) {
  metadataState = { apps, objects: [] };
  const tree = () => (
    <MemoryRouter initialEntries={[path]}>
      <Probe />
      <UserStateAdaptersProvider>
        <SidebarSectionsProvider>
          <Shell app={path.split('/')[2]} collapsed={collapsed} header={header} />
        </SidebarSectionsProvider>
      </UserStateAdaptersProvider>
    </MemoryRouter>
  );
  const view = render(tree());
  return { poll: () => act(async () => view.rerender(tree())) };
}

function setViewportWidth(width: number) {
  (window as unknown as { happyDOM: { setViewport: (v: { width: number; height: number }) => void } }).happyDOM.setViewport({
    width,
    height: 900,
  });
}

const at = () => screen.getByTestId('location').textContent;
const bell = () => screen.queryByTestId('inbox-bell-intent');

beforeEach(() => {
  localStorage.clear();
  setViewportWidth(1440);
  Object.assign(feeds, { messages: [], approvals: 0, approvalsServed: true });
  __resetInboxArrivals();
  toast.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ headers: new Headers(), ok: true, status: 200, json: async () => ({ data: [] }) })),
  );
});
afterEach(() => {
  cleanup();
  resetRuntimeConfigForTesting();
  vi.unstubAllGlobals();
  setViewportWidth(1024);
});

describe('the top left of an app (objectstack#46560)', () => {
  it('one press on the home key opens the home page itself', async () => {
    open('/apps/crm/ticket');
    await userEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(at()).toBe(HOME);
  });

  it('the key draws the product’s mark in one tone', () => {
    open('/apps/crm/ticket');
    const mark = screen.getByTestId('home-key').querySelector('[data-objectos-mark="small"]')!;
    expect(mark.outerHTML).not.toContain('#');
  });

  it('where the deployment set a logo of its own the key draws a plain grid, not our mark', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ branding: { logoUrl: '/acme.svg' } }) })));
    await initRuntimeConfig();
    open('/apps/crm/ticket');
    const key = screen.getByTestId('home-key');
    expect(key.querySelector('svg')).toBeInTheDocument();
    expect(key.querySelector('[data-objectos-mark]')).toBeNull();
  });

  it('an app with areas reads the open area alone, its tooltip both; an app without reads its own name', () => {
    open('/apps/erp/machine');
    const head = screen.getByTestId('sidebar-app-menu-trigger');
    expect(head).toHaveTextContent(/^Equipment Maintenance$/);
    expect(head).toHaveAttribute('title', 'HotERP / Equipment Maintenance');
    cleanup();
    open('/apps/crm/ticket');
    expect(screen.getByTestId('sidebar-app-menu-trigger')).toHaveTextContent(/^Service$/);
  });

  it('the app menu does not list the workbench', async () => {
    open('/apps/crm/ticket');
    await userEvent.click(screen.getByTestId('sidebar-app-menu-trigger'));
    const menu = await screen.findByTestId('sidebar-app-menu');
    expect(within(menu).getByText('HotERP')).toBeInTheDocument();
    expect(within(menu).queryByText('Workbench')).not.toBeInTheDocument();
  });

  it.each([
    { unread: 0, approvals: 0, name: 'Home', dot: false },
    { unread: 2, approvals: 0, name: 'Home, 2 unread topics', dot: true },
    { unread: 0, approvals: 3, name: 'Home, 3 pending approvals', dot: true },
    { unread: 1, approvals: 3, name: 'Home, 1 unread topics, 3 pending approvals', dot: true },
  ])('with $unread unread and $approvals waiting the key says "$name"', ({ unread, approvals, name, dot }) => {
    Object.assign(feeds, { messages: [message(9, true), ...Array.from({ length: unread }, (_, i) => message(i))], approvals });
    open('/apps/crm/ticket');
    const key = screen.getByRole('link', { name });
    expect(key).toHaveAttribute('title', name);
    expect(within(key).queryByTestId('home-key-dot') !== null).toBe(dot);
    // The dot carries no number.
    expect(key).toHaveTextContent('');
    expect(bell()).toBeNull();
  });

  it('approvals the runtime does not serve put no dot on the key', () => {
    Object.assign(feeds, { approvals: 3, approvalsServed: false });
    open('/apps/crm/ticket');
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByTestId('home-key-dot')).toBeNull();
  });

  it('the home has neither the key nor the bell', () => {
    feeds.messages = [message(1)];
    open('/apps/workbench/component/workbench/home');
    expect(screen.queryByTestId('home-key')).toBeNull();
    expect(bell()).toBeNull();
  });

  it.each(['/apps/crm/ticket', '/apps/workbench/component/workbench/home'])('a message that arrives on %s is announced once', async (path) => {
    feeds.messages = [message(1)];
    const { poll } = open(path);
    expect(toast).not.toHaveBeenCalled();
    feeds.messages = [message(2), message(1)];
    await poll();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Message 2' }));
  });
});

describe('with the sidebar collapsed', () => {
  it('the key and the logo stand in the page’s header, and the logo opens the app menu', async () => {
    open('/apps/erp/machine', { collapsed: true });
    const header = screen.getByTestId('page-header');
    expect(within(header).getByRole('link', { name: 'Home' })).toHaveAttribute('href', HOME);
    expect(within(header).getByTestId('shell-sidebar-expand')).toBeInTheDocument();
    expect(screen.queryByTestId('shell-collapsed-bar')).toBeNull();
    const logo = within(header).getByRole('button', { name: 'HotERP / Equipment Maintenance' });
    expect(logo).toHaveTextContent('');
    await userEvent.click(logo);
    expect(await screen.findByTestId('sidebar-app-menu')).toBeInTheDocument();
  });

  it('a page without a header gets a bar that holds them', () => {
    open('/apps/crm/ticket', { collapsed: true, header: 'none' });
    const bar = screen.getByTestId('shell-collapsed-bar');
    expect(within(bar).getByTestId('home-key')).toBeInTheDocument();
    expect(within(bar).getByTestId('sidebar-app-menu-trigger')).toBeInTheDocument();
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
  });

  it.each(['loading list', 'loading page'] as const)('a %s holds them in its own bar, so no second bar comes and goes', (header) => {
    open('/apps/crm/ticket', { collapsed: true, header });
    expect(screen.getAllByTestId('shell-sidebar-expand')).toHaveLength(1);
    expect(screen.queryByTestId('shell-collapsed-bar')).toBeNull();
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
  });
});

describe('where the desktop home is not', () => {
  it.each([
    { where: 'a window below 1024 px', width: 1000, apps: [WORKBENCH, ERP, CRM] },
    { where: 'a deployment without the workbench', width: 1440, apps: [ERP, CRM] },
  ])('$where keeps the bell and draws no key', ({ width, apps }) => {
    setViewportWidth(width);
    open('/apps/crm/ticket', { apps });
    expect(bell()).not.toBeNull();
    expect(screen.queryByTestId('home-key')).toBeNull();
  });

  it('below 1024 px the first row still reads the app and the area, and the menu lists the workbench', async () => {
    setViewportWidth(1000);
    open('/apps/erp/machine');
    expect(screen.getByTestId('sidebar-app-menu-trigger')).toHaveTextContent('HotERP/Equipment Maintenance');
    await userEvent.click(screen.getByTestId('sidebar-app-menu-trigger'));
    expect(within(await screen.findByTestId('sidebar-app-menu')).getByText('Workbench')).toBeInTheDocument();
  });
});
