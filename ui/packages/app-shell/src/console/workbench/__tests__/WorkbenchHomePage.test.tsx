// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home (`workbench:home`): the component the built-in workbench
 * app's Home menu entry mounts. Pins the section order the design fixes —
 * greeting, ask-AI slot, today's three columns (approvals, tasks,
 * notifications), recents, the empty environment's 「Add app」 doors — the 「My
 * apps」 rail (the other apps, Setup last, the workbench itself left out), and
 * what an administrator and a member read on an environment with no product app.
 *
 * `t` echoes the KEY, so an assertion on «workbench.noApps.member» fails if the
 * copy is ever hardcoded. The workbench app itself is a fixture here: the
 * platform declares it, this page only recognises it by package id.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within } from '@testing-library/react';

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const { createElement } = await import('react');
  return {
    useNavigate: () => navigate,
    useParams: () => ({ appName: 'workbench' }),
    Link: ({ to, ...rest }: { to: string } & Record<string, unknown>) => createElement('a', { ...rest, href: to }),
  };
});

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => `«${key}»`, language: 'en' }),
  useObjectLabel: () => ({
    appLabel: (app: any) => String(app?.label ?? app?.name ?? ''),
    objectLabel: (o: any) => String(o?.label || o?.name || ''),
    objectPluralLabel: (o: any) => String(o?.label || o?.name || ''),
    dashboardLabel: (d: any) => String(d?.label || d?.name || ''),
  }),
}));

const viewer = { isAdmin: true, canAuthor: true, approvalsReadable: true, notificationsReadable: true };

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Zhang San', email: 'zhangsan@acme-test.com' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: viewer.isAdmin, isResolved: true }),
}));

vi.mock('../../../hooks/useCanAuthorMetadata', () => ({
  useCanAuthorMetadata: () => viewer.canAuthor,
  useCanReadPendingDrafts: () => false,
}));

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({ agents: [{ name: 'ask' }], isLoading: false }),
  isAskAgent: (name: string) => name === 'ask',
  agentHasCapability: () => false,
}));

let appsFixture: any[] = [];
vi.mock('../../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: appsFixture, loading: false }),
}));
let recentFixture: any[] = [];
vi.mock('../../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: recentFixture }) }));
vi.mock('../../../hooks/useHomeInbox', () => ({
  useHomeInbox: () => ({
    pendingApprovalsCount: 2,
    pendingApprovals: [
      { id: 'r1', processName: 'expense', processLabel: 'Expense', recordTitle: 'Taxi', createdAt: undefined },
    ],
    pendingApprovalsStatus: 'ready',
    pendingApprovalsReadable: viewer.approvalsReadable,
    notifications: [],
    unreadTopicCount: 0,
    notificationsStatus: 'ready',
    notificationsReadable: viewer.notificationsReadable,
    activity: { value: [], status: 'ready', readable: false },
  }),
}));
vi.mock('../../../hooks/useAiSurface', () => ({
  resolveAiApiBase: () => '',
  useAiSurfaceEnabled: () => ({ enabled: true, buildServed: false, loading: false }),
}));
vi.mock('../../../preview/usePublishAllDrafts', () => ({
  usePublishAllDrafts: () => ({ publishAll: async () => ({ ok: true }), publishing: false }),
}));
vi.mock('../../../runtime-config', () => ({
  getRuntimeConfig: () => ({ branding: { productName: 'ObjectStack' } }),
  isMarketplaceEnabled: () => true,
  isAiStudioEnabled: () => true,
}));
vi.mock('../../../hooks/useInboxBell', () => ({ useInboxBell: () => ({ markRead: vi.fn() }) }));
vi.mock('../../deployment-notice/DeploymentNotice', () => ({ DeploymentNotice: () => null }));
vi.mock('../../home/ConnectAssistantCard', () => ({ ConnectAssistantCard: () => null }));
vi.mock('../../home/RecoveryPasswordReminder', () => ({ RecoveryPasswordReminder: () => null }));
// The task column's read (its own suite pins it): no tasks unless a test says so.
const taskFind = vi.fn();
const taskAdapter = { find: taskFind };
vi.mock('../../../providers/AdapterProvider', () => ({ useAdapter: () => taskAdapter }));

import '@objectstack/lint';
import { WorkbenchHomePage } from '../WorkbenchHomePage';
import { getAppComponent } from '../../../services/componentRegistry';
import '../../../services/builtinComponents';

const WORKBENCH = { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' };
const SETUP = { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' };
const CRM = { name: 'crm', label: 'CRM', _packageId: 'com.acme.crm' };
const SALES_DASHBOARD = {
  id: 'dashboard:sales',
  type: 'dashboard',
  label: 'Sales',
  href: '/apps/com.acme.crm/dashboard/sales',
  visitedAt: Date.now(),
};

beforeEach(() => {
  viewer.isAdmin = true;
  viewer.canAuthor = true;
  viewer.approvalsReadable = true;
  viewer.notificationsReadable = true;
  appsFixture = [SETUP, WORKBENCH, CRM];
  recentFixture = [SALES_DASHBOARD];
  navigate.mockReset();
  taskFind.mockReset();
  taskFind.mockResolvedValue({ data: [], total: 0 });
});

afterEach(() => cleanup());

/** The `data-testid`s of the page's sections, in document order. */
function sectionOrder(): string[] {
  const ids = [
    'home-work-summary',
    'workbench-ask-slot',
    'workbench-today',
    'home-recent',
    'workbench-add-apps',
    'workbench-apps-rail',
  ];
  const nodes = ids.map((id) => screen.queryByTestId(id)).filter((n): n is HTMLElement => !!n);
  return nodes
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((n) => n.getAttribute('data-testid')!);
}

describe('WorkbenchHomePage', () => {
  it('is the component registered as workbench:home', () => {
    expect(getAppComponent('workbench:home')).toBeTruthy();
  });

  it('draws greeting, ask-AI slot, today, recents, then the rail', () => {
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual([
      'home-work-summary',
      'workbench-ask-slot',
      'workbench-today',
      'home-recent',
      'workbench-apps-rail',
    ]);
    // The ask slot holds the retired home's 「Ask AI」 for now.
    expect(within(screen.getByTestId('workbench-ask-slot')).getByTestId('home-ask-ai')).toBeInTheDocument();
  });

  it("draws today's three columns: approvals, tasks, notifications", () => {
    render(<WorkbenchHomePage />);
    const today = screen.getByTestId('workbench-today');
    const columns = Array.from(today.querySelectorAll('[data-testid="workbench-tasks"], [data-testid="home-my-work-approvals"], [data-testid="home-my-work-notifications"]'));
    expect(columns.map((c) => c.getAttribute('data-testid'))).toEqual([
      'home-my-work-approvals',
      'workbench-tasks',
      'home-my-work-notifications',
    ]);
    expect(screen.getByTestId('home-my-work-approvals-count')).toHaveTextContent('2');
  });

  it('the task column lists the tasks assigned to the person and opens their list in this app', async () => {
    taskFind.mockResolvedValue({ data: [{ id: 't1', title: 'Send quote', due_at: null }], total: 1 });
    render(<WorkbenchHomePage />);
    expect(await within(screen.getByTestId('workbench-tasks')).findByTestId('workbench-task-row')).toHaveTextContent(
      'Send quote',
    );
    expect(taskFind).toHaveBeenCalledWith('sys_task', expect.anything());
    screen.getByTestId('workbench-tasks-view-all').click();
    expect(navigate).toHaveBeenCalledWith('/apps/com.objectstack.workbench/sys_task/view/assigned_to_me');
  });

  it('leaves out a column whose source the caller may not read', () => {
    viewer.approvalsReadable = false;
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-my-work-approvals')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-tasks')).toBeInTheDocument();
    expect(screen.getByTestId('home-my-work-notifications')).toBeInTheDocument();
  });

  it('draws no 「Recently accessed」 strip until there is a recent item', () => {
    recentFixture = [];
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-recent')).not.toBeInTheDocument();
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-ask-slot', 'workbench-today', 'workbench-apps-rail']);
  });

  it('lists the other apps in the rail, Setup last, without the workbench, then 「Add app」 for an admin', () => {
    render(<WorkbenchHomePage />);
    const rail = screen.getByTestId('workbench-apps-rail');
    const apps = Array.from(rail.querySelectorAll('a[data-testid^="workbench-app-"]')).map((a) =>
      a.getAttribute('data-testid'),
    );
    expect(apps).toEqual(['workbench-app-crm', 'workbench-app-setup']);
    expect(screen.getByTestId('workbench-app-crm')).toHaveAttribute('href', '/apps/com.acme.crm');
    expect(within(rail).getByTestId('workbench-add-app-template')).toBeInTheDocument();
    // An environment with a product app draws no empty-environment block.
    expect(screen.queryByTestId('workbench-add-apps')).not.toBeInTheDocument();
  });

  it('a member is offered no 「Add app」 in the rail', () => {
    viewer.isAdmin = false;
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('workbench-apps-rail-add')).not.toBeInTheDocument();
  });

  it('expands the 「Add app」 doors for an admin on an environment with no product app', () => {
    appsFixture = [SETUP, WORKBENCH];
    render(<WorkbenchHomePage />);
    const block = screen.getByTestId('workbench-add-apps');
    const doors = Array.from(block.querySelectorAll('a[data-testid^="workbench-add-apps-"]')).map((a) =>
      a.getAttribute('data-testid'),
    );
    expect(doors).toEqual(['workbench-add-apps-new-in-studio', 'workbench-add-apps-template', 'workbench-add-apps-marketplace']);
    expect(block).not.toHaveTextContent('«home.buildWithAI»');
    expect(sectionOrder().indexOf('workbench-add-apps')).toBe(sectionOrder().indexOf('home-recent') + 1);
    // The rail does not repeat the doors the main column expands.
    expect(screen.queryByTestId('workbench-apps-rail-add')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-app-setup')).toBeInTheDocument();
  });

  it('tells a member on an environment with no product app, in text, that no app is installed yet', () => {
    viewer.isAdmin = false;
    appsFixture = [WORKBENCH];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-add-apps-member')).toHaveTextContent('«workbench.noApps.member»');
    expect(screen.getByTestId('workbench-add-apps').querySelector('a')).toBeNull();
    // Nothing to list and nothing to add: no rail.
    expect(screen.queryByTestId('workbench-apps-rail')).not.toBeInTheDocument();
  });

  it('tells an admin who may not author why there are no 「Add app」 doors', () => {
    viewer.canAuthor = false;
    appsFixture = [SETUP, WORKBENCH];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-add-apps-authoring-gate')).toHaveTextContent('«home.build.noCapability»');
  });
});
