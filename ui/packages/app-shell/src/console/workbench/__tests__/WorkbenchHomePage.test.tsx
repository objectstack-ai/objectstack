// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench home (`workbench:home`): the component the built-in workbench
 * app's Home menu entry mounts. Pins the section order the design fixes —
 * greeting, ask-AI slot, the app Dock (below 1024 px: a desktop lists the apps
 * in the home's left menu, objectstack#46560), today's columns (approvals,
 * notifications), recents on a phone and beside the activity feed on a desktop (between
 * the two the sidebar lists them, objectstack#39948, objectstack#46560), the empty environment's 「Add app」 doors — the
 * Dock itself (product apps only, in the switcher's order, as many as fit, then
 * 「All apps」), that no right rail is drawn, and what an administrator and a
 * member read on an environment with no product app.
 *
 * The arrangement is the served `workbench_home` page (a fixture below), which
 * the home draws through its block registry (`workbenchHomeBlocks.tsx`).
 *
 * `t` echoes the KEY, so an assertion on «workbench.dock.empty» fails if the
 * copy is ever hardcoded. The workbench app itself is a fixture here: the
 * platform declares it, this page only recognises it by package id.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, within, fireEvent } from '@testing-library/react';

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const { createElement } = await import('react');
  return {
    useNavigate: () => navigate,
    useParams: () => ({ appName: 'workbench' }),
    useLocation: () => ({ pathname: '/apps/com.objectstack.workbench/component/workbench/home' }),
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
    pageLabel: (p: any) => String(p?.label || p?.name || ''),
  }),
}));

let agentsFixture: { name: string }[] = [{ name: 'ask' }];
// Whether the runtime serves an agent that may build (the `build` agent).
let buildCapable = false;
const viewer = { isAdmin: true, canAuthor: true, approvalsReadable: true, notificationsReadable: true, activityReadable: false };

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
  useAgents: () => ({ agents: agentsFixture, isLoading: false }),
  isAskAgent: (name: string) => name === 'ask',
  agentHasCapability: () => buildCapable,
}));

let appsFixture: any[] = [];
// Whether the metadata provider's first read is still out (the page's hold).
let metadataLoading = false;
/**
 * The served `workbench_home`, as the workbench package registers it
 * (`@objectstack/platform-objects/pages`, whose own suite pins the declared
 * order): this page draws whatever arrangement is served, so a copy is a
 * fixture here, not a second definition.
 */
const WORKBENCH_HOME_PAGE = {
  name: 'workbench_home',
  label: 'Home',
  type: 'home',
  kind: 'full',
  _packageId: 'com.objectstack.workbench',
  regions: [
    {
      name: 'header',
      components: [
        { type: 'workbench:greeting', properties: {} },
        { type: 'workbench:ask', properties: {} },
        { type: 'workbench:apps', properties: {} },
      ],
    },
    {
      name: 'main',
      width: 'full',
      components: [
        { type: 'workbench:today', properties: {} },
        { type: 'workbench:recent', properties: {} },
        { type: 'workbench:start', properties: {} },
        { type: 'workbench:drafts', properties: {} },
        { type: 'workbench:activity', properties: {} },
        { type: 'workbench:connect-assistant', properties: {} },
      ],
    },
  ],
};
/** An override that adds the tasks block after today (the default page has none, objectstack#46560). */
const HOME_WITH_TASKS = {
  ...WORKBENCH_HOME_PAGE,
  regions: WORKBENCH_HOME_PAGE.regions.map((region) => ({
    ...region,
    components: region.components.flatMap((c) =>
      c.type === 'workbench:today' ? [c, { type: 'workbench:tasks', properties: {} }] : [c],
    ),
  })),
};
let studioEntryAsked: string | null = null;
let studioEntry: { path: string; posture: 'edit' | 'view' } | null = null;
vi.mock('../../../hooks/useStudioDesignGate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStudioEntryGate: (path: string | null) => {
    studioEntryAsked = path;
    return studioEntry;
  },
}));
let tenancyPosture: string | undefined;
vi.mock('../../../hooks/useTenancyPosture', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useTenancyPosture: () => tenancyPosture,
}));
// The `page` list the provider serves (a hand-rolled context: always ready).
let pagesFixture: any[] = [WORKBENCH_HOME_PAGE];
let pagesStatus: 'ready' | 'loading' = 'ready';
vi.mock('../../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: appsFixture, loading: metadataLoading, pages: pagesFixture, getTypeStatus: () => pagesStatus }),
}));
let recentFixture: any[] = [];
vi.mock('../../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: recentFixture }) }));
let approvalsWaiting = 2;
vi.mock('../../../hooks/useHomeInbox', () => ({
  useHomeInbox: () => ({
    pendingApprovalsCount: approvalsWaiting,
    pendingApprovals: [
      { id: 'r1', processName: 'expense', processLabel: 'Expense', recordTitle: 'Taxi', createdAt: undefined },
    ],
    pendingApprovalsStatus: 'ready',
    pendingApprovalsReadable: viewer.approvalsReadable,
    notifications: [],
    unreadTopicCount: 0,
    notificationsStatus: 'ready',
    notificationsReadable: viewer.notificationsReadable,
    activity: { value: [], status: 'ready', readable: viewer.activityReadable },
  }),
}));
let answersFixture: { value: { requests: any[]; total: number }; status: string; readable: boolean };
vi.mock('../../../hooks/useInfoRequestedOfMe', () => ({ useInfoRequestedOfMe: () => answersFixture }));
let aiServed = true;
vi.mock('../../../hooks/useAiSurface', () => ({
  resolveAiApiBase: () => '',
  useAiSurfaceEnabled: () => ({ enabled: aiServed, buildServed: false, loading: false }),
}));
vi.mock('../../../preview/usePublishAllDrafts', () => ({
  usePublishAllDrafts: () => ({ publishAll: async () => ({ ok: true }), publishing: false }),
}));
vi.mock('../../../runtime-config', () => ({
  getRuntimeConfig: () => ({ branding: { productName: 'ObjectStack' }, features: { installLocal: false } }),
  // No cloud base: no hosted install door, so the start wizard reads no
  // scenario list here (`WorkbenchStartWizard.test.tsx` pins the cards).
  getCloudBase: () => '',
  isMarketplaceEnabled: () => true,
  isAiStudioEnabled: () => true,
}));
vi.mock('../../../hooks/useInboxBell', () => ({ useInboxBell: () => ({ markRead: vi.fn() }) }));
vi.mock('../../deployment-notice/DeploymentNotice', () => ({ DeploymentNotice: () => null }));
// Its entries are `HomeMenuBlock-46639`'s; here only where the home draws it.
vi.mock('../../../layout/HelpMenu', () => ({ HelpMenu: () => <button type="button" data-testid="help-stub" /> }));
vi.mock('../HomeMenuBlock', () => ({ HomeMenuBlock: () => <nav data-testid="home-menu-stub" /> }));
vi.mock('../../home/ConnectAssistantCard', () => ({ ConnectAssistantCard: () => null }));
vi.mock('../../home/RecoveryPasswordReminder', () => ({ RecoveryPasswordReminder: () => null }));
// The console layout mounts the palette above every app page; 「All apps」
// opens it. A test that says so has none mounted.
const openCommandPalette = vi.fn();
let paletteMounted = true;
vi.mock('../../../context/CommandPaletteProvider', () => ({
  useCommandPalette: () => ({
    open: false,
    openCommandPalette,
    closeCommandPalette: () => {},
    toggleCommandPalette: () => {},
    setOpen: () => {},
  }),
  useCommandPaletteProviderMounted: () => paletteMounted,
}));
// The task column's read (its own suite pins it): no tasks unless a test says so.
const taskFind = vi.fn();
const taskAdapter = { find: taskFind };
vi.mock('../../../providers/AdapterProvider', () => ({ useAdapter: () => taskAdapter }));

import '@objectstack/lint';
// Paid at collection, never inside a clocked case: the home's reach (the
// builtin components' metadata-admin pages, the expression provider) loads
// these dynamically (check:test-source-alias, the source reach).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { PredicateScopeProvider } from '@object-ui/react';
import { __resetHeldAnswers } from '../../../hooks/useHeldAnswer';
import { WorkbenchHomePage } from '../WorkbenchHomePage';
import { WorkbenchAskSlot } from '../WorkbenchAskSlot';
import { WORKBENCH_HOME_BLOCK_TYPES, workbenchHomeBlock, workbenchHomeLayout } from '../workbenchHomeBlocks';
import { CHAT_COMPOSER_ACCEPTED_FILE_TYPES, CHAT_COMPOSER_MAX_FILE_SIZE } from '@object-ui/plugin-chatbot/core';
import { DOCK_GRID_MAX_APPS, DOCK_MAX_APPS, dockAppCapacity } from '../WorkbenchAppDock';
import { SidebarProvider } from '@object-ui/components';
import { ShellAssistantFallback, ShellPageActionsScope, ShellSidebarExpandFallback } from '../../../layout/ShellPageActions';
import { ChatDockControlProvider, type ChatDockControl } from '../../../layout/chatDockControl';
import { getAppComponent } from '../../../services/componentRegistry';
import '../../../services/builtinComponents';

const WORKBENCH = { name: 'workbench', label: 'Workbench', _packageId: 'com.objectstack.workbench' };
const SETUP = { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' };
const STUDIO = { name: 'studio', label: 'Studio', _packageId: 'com.objectstack.studio' };
const ACCOUNT = { name: 'account', label: 'Account', hidden: true, _packageId: 'com.objectstack.account' };
const CRM = { name: 'crm', label: 'CRM', _packageId: 'com.acme.crm' };
const HR = { name: 'hr', label: 'Human Resources', _packageId: 'com.acme.hr' };
/** `n` product apps, `p1` … `pN`, one package each. */
const productApps = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ name: `p${i + 1}`, label: `P${i + 1}`, _packageId: `com.acme.p${i + 1}` }));
/** The phone's menu block in a layout. */
const MENU = { type: 'phone-home-menu', menu: true };
const SALES_DASHBOARD = {
  id: 'dashboard:sales',
  type: 'dashboard',
  label: 'Sales',
  href: '/apps/com.acme.crm/dashboard/sales',
  visitedAt: Date.now(),
};

beforeEach(() => {
  __resetHeldAnswers();
  setViewportWidth(DOCK_WIDTH);
  viewer.isAdmin = true;
  viewer.canAuthor = true;
  viewer.approvalsReadable = true;
  viewer.notificationsReadable = true;
  viewer.activityReadable = false;
  studioEntry = null;
  aiServed = true;
  appsFixture = [SETUP, WORKBENCH, CRM];
  metadataLoading = false;
  pagesFixture = [WORKBENCH_HOME_PAGE];
  pagesStatus = 'ready';
  tenancyPosture = undefined;
  agentsFixture = [{ name: 'ask' }];
  buildCapable = false;
  approvalsWaiting = 2;
  answersFixture = { value: { requests: [], total: 0 }, status: 'ready', readable: true };
  recentFixture = [SALES_DASHBOARD];
  navigate.mockReset();
  openCommandPalette.mockReset();
  paletteMounted = true;
  taskFind.mockReset();
  taskFind.mockResolvedValue({ data: [], total: 0 });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setViewportWidth(1024);
});

/** A window that is neither a phone nor wide enough for the apps to move into the menu. */
const DOCK_WIDTH = 1000;

/** The window's width. */
function setViewportWidth(width: number) {
  (window as unknown as { happyDOM: { setViewport: (v: { width: number; height: number }) => void } }).happyDOM.setViewport({
    width,
    height: 900,
  });
}

/** The `data-testid`s of the page's sections, in document order. */
function sectionOrder(): string[] {
  const ids = [
    'home-work-summary',
    'workbench-ask-slot',
    'workbench-app-dock',
    'workbench-today',
    'home-recent',
    'workbench-start-wizard',
  ];
  const nodes = ids.map((id) => screen.queryByTestId(id)).filter((n): n is HTMLElement => !!n);
  return nodes
    .sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map((n) => n.getAttribute('data-testid')!);
}

describe('a request of the person that waits for their answer (objectstack#47919)', () => {
  const ASKED = { id: 'mine', processLabel: 'Expense', recordTitle: 'Hotel', createdAt: undefined };

  it('is listed first in the day, opens the request, and the greeting no longer says that nothing waits', () => {
    approvalsWaiting = 0;
    answersFixture = { value: { requests: [ASKED], total: 1 }, status: 'ready', readable: true };
    render(<WorkbenchHomePage />);

    expect(screen.getByTestId('home-work-summary')).toHaveTextContent('home.summary.answerAwaited');
    const row = screen.getByTestId('home-my-work-answer-row');
    expect(row).toHaveTextContent('Expense · Hotel');
    expect(row).toHaveTextContent('home.myWork.answersHint');
    const approvals = screen.getByTestId('home-my-work-approvals');
    expect(row.compareDocumentPosition(approvals) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(row);
    expect(navigate).toHaveBeenLastCalledWith(expect.stringMatching(/\/system\/approvals\?request=mine$/));
    fireEvent.click(screen.getByTestId('home-my-work-answers-view-all'));
    expect(navigate).toHaveBeenLastCalledWith(expect.stringMatching(/\/system\/approvals\?scope=submitted$/));
  });

  it('CONTROL: with none the section is not drawn; while unread nothing is claimed', () => {
    approvalsWaiting = 0;
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-my-work-answers')).toBeNull();
    expect(screen.getByTestId('home-work-summary')).toHaveTextContent('home.summary.none');
    cleanup();
    answersFixture = { ...answersFixture, status: 'loading' };
    render(<WorkbenchHomePage />);
    expect(screen.queryByText(/home\.summary/)).toBeNull();
  });
});

describe('WorkbenchHomePage', () => {
  it('is the component registered as workbench:home', () => {
    expect(getAppComponent('workbench:home')).toBeTruthy();
  });

  it('draws greeting, ask-AI slot, the app Dock, then today; from 768 px up no recents block (objectstack#39948)', () => {
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual([
      'home-work-summary',
      'workbench-ask-slot',
      'workbench-app-dock',
      'workbench-today',
      // With a product app the start wizard is one collapsed row (objectstack#39874).
      'workbench-start-wizard',
    ]);
    expect(screen.getByTestId('workbench-start-wizard')).toHaveAttribute('data-state', 'collapsed');
    // The ask slot holds the ask-AI box (objectstack#39878).
    expect(within(screen.getByTestId('workbench-ask-slot')).getByTestId('workbench-ask-box')).toBeInTheDocument();
  });

  it('from 1024 px up draws no apps: the home\'s left menu lists them, whatever the page\'s layout says (objectstack#46560)', () => {
    setViewportWidth(1024);
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual([
      'home-work-summary',
      'workbench-ask-slot',
      'workbench-today',
      'workbench-start-wizard',
      'home-recent',
    ]);
    expect(screen.queryByTestId('workbench-dock-all-apps')).not.toBeInTheDocument();
  });

  it('from 1024 px up the recent rows sit on the right of the activity feed, and so does its empty line before the first one (objectstack#46560, #47340)', () => {
    setViewportWidth(1024);
    viewer.activityReadable = true;
    const { unmount } = render(<WorkbenchHomePage />);
    const line = screen.getByTestId('workbench-activity-line');
    expect(Array.from(line.children).map((n) => n.getAttribute('data-testid'))).toEqual(['home-activity', 'home-recent']);
    unmount();

    recentFixture = [];
    render(<WorkbenchHomePage />);
    expect(Array.from(screen.getByTestId('workbench-activity-line').children).map((n) => n.getAttribute('data-testid'))).toEqual([
      'home-activity',
      'home-recent',
    ]);
    expect(screen.getByTestId('home-recent')).toHaveTextContent('«home.continueEmpty»');
  });

  describe('「Recent」 lists no object and no list view: an app’s menu opens them in one click (objectstack#47340)', () => {
    const at = Date.now();
    const OBJECT = { id: 'object:account', type: 'object', name: 'account', href: '/apps/com.acme.crm/account', visitedAt: at };
    const VIEW = { id: 'view:account:mine', type: 'view', object: 'account', name: 'mine', href: '/apps/com.acme.crm/account/view/mine', visitedAt: at };
    const PAGE = { id: 'page:intro', type: 'page', name: 'intro', label: 'Intro', href: '/apps/com.acme.crm/page/intro', visitedAt: at };
    const record = (i: number) => ({
      id: `record:account:${i}`, type: 'record', label: `Record ${i}`, href: `/apps/com.acme.crm/account/record/${i}`, visitedAt: at,
    });
    const rowTypes = () => screen.getAllByTestId('home-recent-row').map((row) => row.getAttribute('data-recent-type'));

    it.each([767, 1024])('%i px: a record, a dashboard and a page stay, the object and its view are left out', (width) => {
      setViewportWidth(width);
      recentFixture = [VIEW, record(1), OBJECT, SALES_DASHBOARD, PAGE];
      render(<WorkbenchHomePage />);
      expect(rowTypes()).toEqual(['record', 'dashboard', 'page']);
    });

    it('they are left out before the six are taken, so older records keep their place', () => {
      setViewportWidth(767);
      recentFixture = [...Array.from({ length: 6 }, (_, i) => ({ ...OBJECT, id: `object:o${i}`, name: `o${i}` })), record(1), record(2)];
      render(<WorkbenchHomePage />);
      expect(rowTypes()).toEqual(['record', 'record']);
    });

    it.each([767, 1024])('%i px: with nothing else opened the section says what will show up there', (width) => {
      setViewportWidth(width);
      recentFixture = [OBJECT, VIEW];
      render(<WorkbenchHomePage />);
      expect(screen.getByTestId('home-recent')).toHaveTextContent('«home.continueEmpty»');
      expect(screen.queryByTestId('home-recent-row')).not.toBeInTheDocument();
    });

    it('between a phone and the desktop home an empty list draws nothing either: the sidebar has Recent there', () => {
      setViewportWidth(DOCK_WIDTH);
      recentFixture = [];
      render(<WorkbenchHomePage />);
      expect(screen.getByTestId('workbench-today')).toBeInTheDocument();
      expect(screen.queryByTestId('home-recent')).not.toBeInTheDocument();
    });
  });

  it('Customize home ends the greeting line on a desktop, only for who may save a customization (objectstack#46560)', () => {
    setViewportWidth(1024);
    const { unmount } = render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('workbench-customize-home')).not.toBeInTheDocument();
    unmount();

    studioEntry = { path: '/studio/com.objectstack.workbench', posture: 'view' };
    const second = render(<WorkbenchHomePage />);
    const button = screen.getByTestId('workbench-customize-home');
    expect(button.parentElement?.parentElement).toContainElement(screen.getByTestId('home-work-summary'));
    // The home's own page in the page editor, not the package's overview.
    expect(studioEntryAsked).toBe('/studio/com.objectstack.workbench/metadata/page/workbench_home');
    second.unmount();

    setViewportWidth(DOCK_WIDTH);
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('workbench-customize-home')).not.toBeInTheDocument();
  });

  it('behind an organization wall a read-only entry into Studio draws no Customize home, an editing one does (objectstack#46560)', () => {
    setViewportWidth(1024);
    tenancyPosture = 'isolated';
    studioEntry = { path: '/studio/com.objectstack.workbench', posture: 'view' };
    const { unmount } = render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('workbench-customize-home')).not.toBeInTheDocument();
    unmount();
    studioEntry = { path: '/studio/com.objectstack.workbench', posture: 'edit' };
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-customize-home')).toBeInTheDocument();
  });

  it('a return draws the arrangement of the last visit while the page is read again, at the same scroll position (objectstack#46560)', () => {
    const host = (page: React.ReactNode) => (
      <div data-testid="scroller" style={{ overflowY: 'auto', height: 100 }}>
        {page}
      </div>
    );
    // The first visit draws its skeleton before the page.
    metadataLoading = true;
    const view = render(host(<WorkbenchHomePage />));
    const scroller = view.getByTestId('scroller');
    expect(screen.getByTestId('workbench-home-loading')).toBeInTheDocument();
    metadataLoading = false;
    view.rerender(host(<WorkbenchHomePage />));
    scroller.scrollTop = 240;
    fireEvent.scroll(scroller);
    view.rerender(host(<p>another page</p>));
    scroller.scrollTop = 0;

    pagesFixture = [];
    pagesStatus = 'loading';
    view.rerender(host(<WorkbenchHomePage />));
    expect(screen.queryByTestId('workbench-home-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-today')).toBeInTheDocument();
    expect(scroller.scrollTop).toBe(240);
  });

  it('a page without the greeting keeps Customize home, on a line of its own (objectstack#46560)', () => {
    setViewportWidth(1024);
    studioEntry = { path: '/studio/com.objectstack.workbench', posture: 'view' };
    pagesFixture = [{ ...WORKBENCH_HOME_PAGE, regions: WORKBENCH_HOME_PAGE.regions.slice(1) }];
    render(<WorkbenchHomePage />);
    expect(screen.getAllByTestId('workbench-customize-home')).toHaveLength(1);
  });

  it('a return draws the tasks of the last visit at once, with no loading line, and reads them again (objectstack#46560)', async () => {
    pagesFixture = [HOME_WITH_TASKS];
    taskFind.mockResolvedValue({ data: [{ id: 't1', title: 'Call Acme' }], total: 1 });
    const first = render(<WorkbenchHomePage />);
    expect(await screen.findByText('Call Acme')).toBeInTheDocument();
    first.unmount();

    let answer!: (value: unknown) => void;
    taskFind.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<WorkbenchHomePage />);
    expect(screen.getByText('Call Acme')).toBeInTheDocument();
    expect(taskFind).toHaveBeenCalledTimes(2);
    answer({ data: [{ id: 't2', title: 'Write to Globex' }], total: 1 });
    expect(await screen.findByText('Write to Globex')).toBeInTheDocument();
    expect(screen.queryByText('Call Acme')).not.toBeInTheDocument();
  });

  it('a phone keeps the recents block, after today (objectstack#39948)', () => {
    setViewportWidth(767);
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual([
      'home-work-summary',
      'workbench-ask-slot',
      'workbench-app-dock',
      'workbench-today',
      'home-recent',
      'workbench-start-wizard',
    ]);
    expect(within(screen.getByTestId('home-recent')).getAllByTestId('home-recent-row')).toHaveLength(1);
  });

  it('the breakpoint is 768 px: at exactly 768 px the block is gone (objectstack#39948)', () => {
    setViewportWidth(768);
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-recent')).not.toBeInTheDocument();
  });

  it("draws today's two columns, approvals and notifications; tasks are not on the default home and are not read (objectstack#46560)", () => {
    render(<WorkbenchHomePage />);
    const today = screen.getByTestId('workbench-today');
    const columns = Array.from(today.querySelectorAll('[data-testid="workbench-tasks"], [data-testid="home-my-work-approvals"], [data-testid="home-my-work-notifications"]'));
    expect(columns.map((c) => c.getAttribute('data-testid'))).toEqual([
      'home-my-work-approvals',
      'home-my-work-notifications',
    ]);
    expect(screen.queryByTestId('workbench-tasks')).not.toBeInTheDocument();
    expect(taskFind).not.toHaveBeenCalled();
    expect(screen.getByTestId('home-my-work-approvals-count')).toHaveTextContent('2');
  });

  it('a page that names the tasks block lists the tasks assigned to the person and opens their list in this app', async () => {
    pagesFixture = [HOME_WITH_TASKS];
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
    expect(screen.getByTestId('home-my-work-notifications')).toBeInTheDocument();
  });

  // objectstack#40264 — the column follows the workbench menu's own verdict:
  // the server drops the 审批 entry (gated on the approvals service) where
  // the service is absent, and the home then draws no column and no
  // approvals clause in the greeting.
  const SERVED_MENU = [
    { id: 'nav_workbench_home', type: 'component', componentRef: 'workbench:home' },
    { id: 'nav_workbench_approvals', type: 'component', componentRef: 'approvals:inbox', requiresService: 'approvals' },
  ];
  it('draws the approvals column where the served workbench menu carries 审批', async () => {
    appsFixture = [SETUP, { ...WORKBENCH, navigation: SERVED_MENU }, CRM];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('home-my-work-approvals')).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(screen.getByTestId('home-work-summary')).toHaveTextContent('«home.summary.approvals»'),
    );
  });

  it('draws no approvals column and no approvals count where the menu has no 审批 (no approvals service)', async () => {
    appsFixture = [SETUP, { ...WORKBENCH, navigation: SERVED_MENU.slice(0, 1) }, CRM];
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-my-work-approvals')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-my-work-notifications')).toBeInTheDocument();
    // Two approvals wait in the feed, yet the greeting states only the rest.
    await vi.waitFor(() => expect(screen.getByTestId('home-work-summary')).toHaveTextContent('«home.summary.none»'));
    expect(screen.getByTestId('home-work-summary')).not.toHaveTextContent('«home.summary.approvals»');
  });

  it('on a phone, before the first recent item, 「Recent」 says what will show up there (objectstack#47340)', () => {
    recentFixture = [];
    setViewportWidth(767);
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('home-recent')).toHaveTextContent('«home.continueEmpty»');
    expect(sectionOrder()).toEqual([
      'home-work-summary',
      'workbench-ask-slot',
      'workbench-app-dock',
      'workbench-today',
      'home-recent',
      'workbench-start-wizard',
    ]);
  });

  it('draws no right rail: today and what follows take the full width', () => {
    render(<WorkbenchHomePage />);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    expect(screen.queryByText('«workbench.apps.title»')).not.toBeInTheDocument();
    // The main column is no grid track any more: nothing beside it.
    const main = screen.getByTestId('workbench-main');
    expect(main.parentElement?.className).not.toMatch(/grid-cols/);
    expect(main.className).not.toMatch(/col-span/);
  });

  it('expands the start wizard with the 「Add app」 doors for an admin on an environment with no product app; the Dock shows only 「All apps」', () => {
    appsFixture = [SETUP, WORKBENCH];
    render(<WorkbenchHomePage />);
    const block = screen.getByTestId('workbench-start-wizard');
    expect(block).toHaveAttribute('data-state', 'expanded');
    // No scenario door here: the cards are left out, never drawn as an empty list.
    expect(within(block).queryByTestId('workbench-start-scenarios')).not.toBeInTheDocument();
    expect(within(block).getByTestId('workbench-start-wizard-setup')).toHaveAttribute('href', '/apps/com.objectstack.setup');
    const doors = Array.from(block.querySelectorAll('a[data-testid^="workbench-add-apps-"]')).map((a) =>
      a.getAttribute('data-testid'),
    );
    expect(doors).toEqual(['workbench-add-apps-new-in-studio', 'workbench-add-apps-marketplace']);
    expect(block).not.toHaveTextContent('«home.buildWithAI»');
    expect(sectionOrder().indexOf('workbench-start-wizard')).toBe(sectionOrder().indexOf('workbench-today') + 1);
    const dock = screen.getByTestId('workbench-app-dock');
    expect(within(dock).queryAllByRole('link')).toHaveLength(0);
    expect(within(dock).queryByTestId('workbench-dock-empty')).not.toBeInTheDocument();
    expect(within(dock).queryByTestId('workbench-dock-divider')).not.toBeInTheDocument();
    expect(within(dock).getByTestId('workbench-dock-all-apps')).toBeInTheDocument();
  });

  it('tells a member on an environment with no product app, in the Dock, that no app is set up for them', () => {
    viewer.isAdmin = false;
    appsFixture = [WORKBENCH, SETUP];
    render(<WorkbenchHomePage />);
    const dock = screen.getByTestId('workbench-app-dock');
    expect(within(dock).getByTestId('workbench-dock-empty')).toHaveTextContent('«workbench.dock.empty»');
    // 「All apps」 still closes the row, after the divider.
    const tail = Array.from(dock.querySelectorAll('[data-testid]')).map((n) => n.getAttribute('data-testid'));
    expect(tail.slice(-3)).toEqual(['workbench-dock-empty', 'workbench-dock-divider', 'workbench-dock-all-apps']);
    // The main column does not repeat it, and offers no door.
    expect(screen.queryByTestId('workbench-start-wizard')).not.toBeInTheDocument();
  });

  it('tells an admin who may not author why there are no 「Add app」 doors', () => {
    viewer.canAuthor = false;
    appsFixture = [SETUP, WORKBENCH];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-add-apps-authoring-gate')).toHaveTextContent('«home.build.noCapability»');
    expect(screen.queryByTestId('workbench-dock-empty')).not.toBeInTheDocument();
  });
});

describe('WorkbenchHomePage: draws the served workbench_home page through its block registry (objectstack#39884)', () => {
  /** The served page with its regions' block types replaced. */
  const pageWith = (header: string[], main: string[]) => ({
    ...WORKBENCH_HOME_PAGE,
    regions: [
      { name: 'header', components: header.map((type) => ({ type, properties: {} })) },
      { name: 'main', width: 'full', components: main.map((type) => ({ type, properties: {} })) },
    ],
  });

  it('registers a block for every type the default page names', () => {
    const named = WORKBENCH_HOME_PAGE.regions.flatMap((r) => r.components.map((c) => c.type));
    expect(named.filter((type) => !workbenchHomeBlock(type))).toEqual([]);
    // The tasks block is there for an override to name.
    expect([...WORKBENCH_HOME_BLOCK_TYPES].sort()).toEqual([...named, 'workbench:tasks'].sort());
  });

  it('draws the blocks in the order the served page writes them', () => {
    pagesFixture = [
      pageWith(['workbench:apps', 'workbench:greeting'], ['workbench:start', 'workbench:today', 'workbench:ask']),
    ];
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual([
      'workbench-app-dock',
      'home-work-summary',
      'workbench-start-wizard',
      'workbench-today',
      'workbench-ask-slot',
    ]);
    // The `main` region is the full-width column.
    expect(within(screen.getByTestId('workbench-main')).getByTestId('workbench-ask-slot')).toBeInTheDocument();
  });

  it('draws only the blocks the page names', () => {
    pagesFixture = [pageWith(['workbench:greeting'], ['workbench:today'])];
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-today']);
  });

  it('hands a type it does not register to the page renderer, in place, never dropping it (objectstack#39891)', () => {
    pagesFixture = [pageWith(['workbench:greeting', 'acme:banner'], ['workbench:today'])];
    render(<WorkbenchHomePage />);
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-today']);
    const slot = screen.getByTestId('workbench-page-component');
    expect(slot).toHaveAttribute('data-component-type', 'acme:banner');
    expect(screen.getByTestId('home-work-summary').compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('prefers the workbench package\'s page over a same-named page of another package', () => {
    pagesFixture = [
      { ...pageWith(['workbench:today'], []), _packageId: 'com.acme.crm' },
      WORKBENCH_HOME_PAGE,
    ];
    render(<WorkbenchHomePage />);
    expect(sectionOrder()[0]).toBe('home-work-summary');
  });

  it('an environment that serves no workbench_home draws the page-not-found state, no built-in arrangement', () => {
    pagesFixture = [];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-home-page-missing')).toHaveTextContent('«empty.pageNotFound»');
    expect(sectionOrder()).toEqual([]);
  });

  it('workbenchHomeLayout: on a phone the menu block follows the apps, under the greeting and the ask box; from 768 px up the page order stands (objectstack#46639)', () => {
    expect(workbenchHomeLayout(WORKBENCH_HOME_PAGE, false)[0]).toEqual({
      name: 'header',
      blocks: [{ type: 'workbench:greeting' }, { type: 'workbench:ask' }, { type: 'workbench:apps' }],
    });
    expect(workbenchHomeLayout(WORKBENCH_HOME_PAGE, true)[0]).toEqual({
      name: 'header',
      blocks: [{ type: 'workbench:greeting' }, { type: 'workbench:ask' }, { type: 'workbench:apps' }, MENU],
    });
    // The main region is never rearranged.
    expect(workbenchHomeLayout(WORKBENCH_HOME_PAGE, true)[1]).toEqual(workbenchHomeLayout(WORKBENCH_HOME_PAGE, false)[1]);
  });
});

describe('WorkbenchHomePage: an enterprise arranges its own home (objectstack#39891)', () => {
  /** A page component, optionally gated. */
  const block = (type: string, visibleWhen?: unknown) =>
    visibleWhen === undefined ? { type, properties: {} } : { type, properties: {}, visibleWhen };
  /** The served page as an enterprise's `.custom` override writes it. */
  const overrideWith = (header: unknown[], main: unknown[]) => ({
    ...WORKBENCH_HOME_PAGE,
    regions: [
      { name: 'header', components: header },
      { name: 'main', width: 'full', components: main },
    ],
  });
  /** The console's predicate scope for a person holding `positions`. */
  const renderAs = (positions: string[]) => {
    const user = { id: 'u1', name: 'Zhang San', email: 'zhangsan@acme-test.com', positions };
    return render(
      <PredicateScopeProvider scope={{ current_user: user, user }}>
        <WorkbenchHomePage />
      </PredicateScopeProvider>,
    );
  };

  it('an override that moves the start wizard first and leaves out the ask slot draws exactly that', () => {
    pagesFixture = [
      overrideWith(
        [block('workbench:greeting')],
        [block('workbench:start'), block('workbench:today')],
      ),
    ];
    renderAs([]);
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-start-wizard', 'workbench-today']);
    expect(screen.queryByTestId('workbench-ask-slot')).toBeNull();
  });

  it('a block whose visibleWhen names a position draws for a holder of that position only', () => {
    pagesFixture = [
      overrideWith(
        [block('workbench:greeting'), block('workbench:ask', "'sales_rep' in current_user.positions")],
        [block('workbench:today', "!('sales_rep' in current_user.positions)")],
      ),
    ];
    renderAs(['sales_rep']);
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-ask-slot']);
    cleanup();
    renderAs(['accountant']);
    expect(sectionOrder()).toEqual(['home-work-summary', 'workbench-today']);
  });

  it('a boolean visibleWhen is a constant gate', () => {
    pagesFixture = [overrideWith([block('workbench:greeting', false), block('workbench:ask', true)], [])];
    renderAs([]);
    expect(sectionOrder()).toEqual(['workbench-ask-slot']);
  });

  it('a visibleWhen that cannot be evaluated hides its block (fail closed) and is reported', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    pagesFixture = [
      overrideWith([block('workbench:greeting'), block('workbench:ask', 'no_such_root.flag == true')], []),
    ];
    renderAs([]);
    expect(sectionOrder()).toEqual(['home-work-summary']);
    expect(warn.mock.calls.some((c) => String(c[0]).includes('workbench home block "workbench:ask"'))).toBe(true);
  });

  it('draws an announcement the enterprise adds (element:text) where the page writes it', () => {
    pagesFixture = [
      overrideWith(
        [block('workbench:greeting')],
        [
          { type: 'element:text', properties: { content: 'Office closed on Friday', variant: 'body' } },
          block('workbench:today'),
        ],
      ),
    ];
    renderAs([]);
    const slot = screen.getByTestId('workbench-page-component');
    expect(slot).toHaveTextContent('Office closed on Friday');
    expect(within(screen.getByTestId('workbench-main')).getByTestId('workbench-page-component')).toBe(slot);
    expect(slot.compareDocumentPosition(screen.getByTestId('workbench-today')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('an added block keeps its own visibleWhen: the announcement shows to the position it names only', () => {
    const announcement = {
      type: 'element:text',
      properties: { content: 'Quarter-end targets', variant: 'body' },
      visibleWhen: "'sales_rep' in current_user.positions",
    };
    pagesFixture = [overrideWith([block('workbench:greeting')], [announcement])];
    renderAs(['sales_rep']);
    expect(screen.getByText('Quarter-end targets')).toBeInTheDocument();
    cleanup();
    renderAs(['accountant']);
    expect(screen.queryByText('Quarter-end targets')).toBeNull();
  });

  it('workbenchHomeLayout carries an added block whole, a workbench block by type', () => {
    const added = { type: 'element:text', properties: { content: 'Hi' } };
    expect(workbenchHomeLayout(overrideWith([block('workbench:greeting'), added], []), false)[0].blocks).toEqual([
      { type: 'workbench:greeting' },
      { type: 'element:text', node: added },
    ]);
  });

  it('a phone keeps each block\'s visibleWhen, and draws the apps without theirs: they are the only way into an app there (objectstack#46639)', () => {
    const gate = "'manager' in current_user.positions";
    const page = overrideWith([block('workbench:greeting'), block('workbench:ask', gate), block('workbench:apps', gate)], []);
    expect(workbenchHomeLayout(page, true)[0].blocks).toEqual([
      { type: 'workbench:greeting' },
      { type: 'workbench:ask', visibleWhen: gate },
      { type: 'workbench:apps' },
      MENU,
    ]);
    expect(workbenchHomeLayout(page, false)[0].blocks[2]).toEqual({ type: 'workbench:apps', visibleWhen: gate });
  });

  it('a phone draws the apps and the menu on a page that leaves the apps out, names them last, or holds nothing', () => {
    const types = (page: unknown) => workbenchHomeLayout(page, true).map((region) => region.blocks.map((b) => b.type));
    const lead = ['workbench:apps', MENU.type];
    expect(types(overrideWith([block('workbench:greeting')], [block('workbench:today')]))).toEqual([
      ['workbench:greeting', ...lead],
      ['workbench:today'],
    ]);
    expect(types(overrideWith([block('workbench:greeting')], [block('workbench:today'), block('workbench:apps')]))).toEqual([
      ['workbench:greeting', ...lead],
      ['workbench:today'],
    ]);
    // No greeting: where the page has its apps.
    expect(types(overrideWith([block('element:text')], [block('workbench:today'), block('workbench:apps')]))).toEqual([
      ['element:text'],
      ['workbench:today', ...lead],
    ]);
    expect(types(overrideWith([block('element:text')], [block('workbench:today')]))).toEqual([
      [...lead, 'element:text'],
      ['workbench:today'],
    ]);
    expect(types(undefined)).toEqual([lead]);
  });

  it('the menu block is drawn after the apps on a phone, and not from 768 px up (objectstack#46639)', () => {
    setViewportWidth(390);
    render(<WorkbenchHomePage />);
    const menu = screen.getByTestId('home-menu-stub');
    expect(screen.getByTestId('workbench-app-dock').compareDocumentPosition(menu)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    cleanup();
    setViewportWidth(768);
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('home-menu-stub')).not.toBeInTheDocument();
  });

  it('a phone whose home page is not served still draws the apps', () => {
    setViewportWidth(390);
    pagesFixture = [];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-app-dock')).toBeInTheDocument();
    expect(screen.queryByTestId('workbench-home-page-missing')).not.toBeInTheDocument();
  });
});

describe('WorkbenchHomePage: its own hold draws the home skeleton (objectstack#39927)', () => {
  it('while the first metadata read is out it draws the route slot\'s home skeleton, no "Loading" line', () => {
    metadataLoading = true;
    render(<WorkbenchHomePage />);
    const hold = screen.getByTestId('workbench-home-loading');
    // The same component and kind the route slot and the module loader draw.
    expect(hold).toHaveAttribute('data-skeleton-kind', 'workbench-home');
    expect(hold.querySelector('[data-skeleton-shape="home"]')).not.toBeNull();
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('workbench-home')).not.toBeInTheDocument();
  });

  it('once the read lands the page replaces it', () => {
    render(<WorkbenchHomePage />);
    expect(screen.queryByTestId('workbench-home-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-home')).toBeInTheDocument();
  });
});

describe('WorkbenchAppDock: the untitled app row under the greeting (objectstack#39941)', () => {
  /** The Dock's app tiles, by app name, in document order. */
  function dockApps(): string[] {
    return Array.from(screen.getByTestId('workbench-app-dock').querySelectorAll('a[data-testid^="workbench-dock-app-"]')).map(
      (a) => a.getAttribute('data-testid')!.slice('workbench-dock-app-'.length),
    );
  }
  /** Lay the Dock row out `width` px wide (jsdom lays nothing out). */
  function layOutDockAt(width: number) {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const w = this.getAttribute('data-testid') === 'workbench-app-dock' ? width : 0;
      return { width: w, height: 0, top: 0, left: 0, right: w, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
  }

  it('lists product apps only, in the switcher order: never the workbench, Setup, Studio or Account', () => {
    appsFixture = [SETUP, HR, WORKBENCH, STUDIO, ACCOUNT, CRM];
    render(<WorkbenchHomePage />);
    expect(dockApps()).toEqual(['hr', 'crm']);
    const dock = screen.getByTestId('workbench-app-dock');
    expect(dock.tagName).toBe('NAV');
    expect(dock).toHaveAccessibleName('«workbench.dock.label»');
    // No section title: the row is named, not headed.
    expect(within(dock).queryByRole('heading')).not.toBeInTheDocument();
  });

  it('each tile opens its app at its one address, with the full name on hover', () => {
    appsFixture = [WORKBENCH, HR];
    render(<WorkbenchHomePage />);
    const tile = screen.getByTestId('workbench-dock-app-hr');
    expect(tile).toHaveAttribute('href', '/apps/com.acme.hr');
    expect(tile).toHaveAttribute('title', 'Human Resources');
    expect(tile).toHaveTextContent('Human Resources');
  });

  it('closes the row with 「All apps」 after a divider, which opens the 「All apps」 panel (objectstack#39942)', async () => {
    appsFixture = [WORKBENCH, CRM];
    render(<WorkbenchHomePage />);
    const dock = screen.getByTestId('workbench-app-dock');
    const order = Array.from(dock.querySelectorAll('[data-testid]'))
      .map((n) => n.getAttribute('data-testid')!)
      .filter((id) => !id.startsWith('app-tile-'));
    expect(order).toEqual(['workbench-dock-app-crm', 'workbench-dock-divider', 'workbench-dock-all-apps']);
    const allApps = screen.getByTestId('workbench-dock-all-apps');
    expect(allApps).toHaveTextContent('«workbench.dock.allApps»');
    fireEvent.click(allApps);
    expect(await screen.findByTestId('workbench-all-apps-popover')).toBeInTheDocument();
    expect(screen.getByTestId('workbench-all-apps-app-crm')).toHaveAttribute('href', '/apps/com.acme.crm');
    // The panel, not the command palette, and no navigation until a tile is chosen.
    expect(openCommandPalette).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('draws 「All apps」 whether or not a command palette is mounted: it opens its own panel', () => {
    paletteMounted = false;
    appsFixture = [WORKBENCH, CRM];
    render(<WorkbenchHomePage />);
    expect(dockApps()).toEqual(['crm']);
    expect(screen.getByTestId('workbench-dock-all-apps')).toBeInTheDocument();
    expect(screen.getByTestId('workbench-dock-divider')).toBeInTheDocument();
  });

  it(`draws at most ${DOCK_MAX_APPS} apps on a wide row`, () => {
    appsFixture = [WORKBENCH, ...productApps(11)];
    layOutDockAt(1120);
    render(<WorkbenchHomePage />);
    expect(dockApps()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8']);
  });

  it('draws as many as fit a narrower row, on one row, 「All apps」 still last', () => {
    appsFixture = [WORKBENCH, ...productApps(11)];
    layOutDockAt(464);
    render(<WorkbenchHomePage />);
    expect(dockApps()).toEqual(['p1', 'p2', 'p3']);
    expect(screen.getByTestId('workbench-dock-all-apps')).toBeInTheDocument();
  });

  it('dockAppCapacity: eight apps and the tail fit a 1280 px window\'s main column; fewer fit narrower', () => {
    // 1280 px window: minus the 256 px sidebar and the page's 2 x 32 px padding.
    expect(dockAppCapacity(1280 - 256 - 64)).toBe(8);
    // 1440 px window: still capped.
    expect(dockAppCapacity(1440 - 256 - 64)).toBe(DOCK_MAX_APPS);
    // 768 px window: minus the sidebar and the page's 2 x 24 px padding.
    expect(dockAppCapacity(768 - 256 - 48)).toBe(3);
    // The tail alone, and no room at all.
    expect(dockAppCapacity(120)).toBe(0);
    expect(dockAppCapacity(1)).toBe(0);
    // Without 「All apps」 the tail's room goes to apps.
    expect(dockAppCapacity(400, false)).toBe(4);
    expect(dockAppCapacity(400)).toBe(2);
    // A row not laid out yet keeps the design's full row.
    expect(dockAppCapacity(0)).toBe(DOCK_MAX_APPS);
  });
});

describe('WorkbenchAppDock on a phone: a four-by-two grid under the greeting (objectstack#39886)', () => {
  /** The grid's cells, by test id, in document order. */
  function gridCells(): string[] {
    const dock = screen.getByTestId('workbench-app-dock');
    return Array.from(dock.querySelectorAll(':scope > ul > li > [data-testid]')).map((n) => n.getAttribute('data-testid')!);
  }

  beforeEach(() => setViewportWidth(390));

  it('sits under the greeting and the ask-AI slot, one Dock on the page, as a four-column grid', () => {
    render(<WorkbenchHomePage />);
    expect(sectionOrder().slice(0, 3)).toEqual(['home-work-summary', 'workbench-ask-slot', 'workbench-app-dock']);
    expect(screen.getAllByTestId('workbench-app-dock')).toHaveLength(1);
    const dock = screen.getByTestId('workbench-app-dock');
    expect(dock).toHaveAttribute('data-dock-layout', 'grid');
    expect(dock.querySelector(':scope > ul')!.className).toContain('grid-cols-4');
    expect(dock).toHaveAccessibleName('«workbench.dock.label»');
  });

  it('the desktop Dock\'s apps in its order, product apps only, 「All apps」 the last cell, no divider', () => {
    appsFixture = [SETUP, HR, WORKBENCH, STUDIO, ACCOUNT, CRM];
    render(<WorkbenchHomePage />);
    expect(gridCells()).toEqual(['workbench-dock-app-hr', 'workbench-dock-app-crm', 'workbench-dock-all-apps']);
    expect(screen.queryByTestId('workbench-dock-divider')).not.toBeInTheDocument();
  });

  it(`at most ${DOCK_GRID_MAX_APPS} apps, so 「All apps」 fills the eighth cell`, () => {
    appsFixture = [WORKBENCH, ...productApps(11)];
    render(<WorkbenchHomePage />);
    const cells = gridCells();
    expect(cells).toHaveLength(8);
    expect(cells.slice(0, 7)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].map((n) => `workbench-dock-app-${n}`));
    expect(cells[7]).toBe('workbench-dock-all-apps');
  });

  it('「All apps」 stays the eighth cell whether or not a command palette is mounted', () => {
    paletteMounted = false;
    appsFixture = [WORKBENCH, ...productApps(11)];
    render(<WorkbenchHomePage />);
    const cells = gridCells();
    expect(cells).toHaveLength(8);
    expect(cells[7]).toBe('workbench-dock-all-apps');
  });

  it('a tile opens its app at its one address; 「All apps」 opens the 「All apps」 panel as a sheet (objectstack#39942)', async () => {
    appsFixture = [WORKBENCH, HR];
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-dock-app-hr')).toHaveAttribute('href', '/apps/com.acme.hr');
    fireEvent.click(screen.getByTestId('workbench-dock-all-apps'));
    expect(await screen.findByTestId('workbench-all-apps-sheet')).toBeInTheDocument();
    expect(screen.queryByTestId('workbench-all-apps-popover')).not.toBeInTheDocument();
    expect(openCommandPalette).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a member with no product app is told in the grid, before 「All apps」', () => {
    viewer.isAdmin = false;
    appsFixture = [WORKBENCH, SETUP];
    render(<WorkbenchHomePage />);
    expect(gridCells()).toEqual(['workbench-dock-empty', 'workbench-dock-all-apps']);
  });

  it('CONTROL — from 768 px up the Dock is the one row under the ask-AI slot', () => {
    setViewportWidth(768);
    render(<WorkbenchHomePage />);
    expect(screen.getByTestId('workbench-app-dock')).not.toHaveAttribute('data-dock-layout');
    expect(sectionOrder().slice(0, 3)).toEqual(['home-work-summary', 'workbench-ask-slot', 'workbench-app-dock']);
  });
});

describe('WorkbenchAskSlot: the ask-AI box under the greeting (objectstack#39878)', () => {
  function renderInDrawerHost() {
    const control: ChatDockControl = { expanded: false, fullWindow: false, toggle: vi.fn(), open: vi.fn() };
    render(
      <ChatDockControlProvider value={control}>
        <WorkbenchAskSlot />
      </ChatDockControlProvider>,
    );
    return control;
  }
  const input = () => screen.getByTestId('workbench-ask-input') as HTMLTextAreaElement;

  it('draws the box with its placeholder, named Ask AI, its send button off while empty', () => {
    renderInDrawerHost();
    expect(input()).toHaveAttribute('placeholder', '«workbench.ask.placeholder»');
    expect(input()).toHaveAccessibleName('«home.askAI»');
    // objectstack#43759 — the assistant's icon, as every entry draws it.
    expect(input().parentElement?.querySelector(':scope > svg.lucide-sparkles')).not.toBeNull();
    expect(screen.getByTestId('workbench-ask-send')).toBeDisabled();
    expect(screen.getByTestId('workbench-ask-send')).toHaveAccessibleName('«workbench.ask.send»');
  });

  it('Enter opens the drawer on a new ask thread carrying the question, and empties the box', () => {
    const control = renderInDrawerHost();
    fireEvent.change(input(), { target: { value: '  Which deals close this month?  ' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(control.open).toHaveBeenCalledTimes(1);
    expect(control.open).toHaveBeenCalledWith(
      { agent: 'ask', fresh: true },
      { handoffPrompt: 'Which deals close this month?' },
    );
    expect(input().value).toBe('');
    // The workbench stays where it is: AI lives in the drawer (objectstack#34608).
    expect(navigate).not.toHaveBeenCalled();
  });

  it('the send button sends the same way', () => {
    const control = renderInDrawerHost();
    fireEvent.change(input(), { target: { value: 'Overdue tasks?' } });
    fireEvent.click(screen.getByTestId('workbench-ask-send'));
    expect(control.open).toHaveBeenCalledWith({ agent: 'ask', fresh: true }, { handoffPrompt: 'Overdue tasks?' });
  });

  it('Shift+Enter, an Enter ending an IME composition, and a blank box send nothing', () => {
    const control = renderInDrawerHost();
    fireEvent.change(input(), { target: { value: '本月' } });
    fireEvent.keyDown(input(), { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 });
    fireEvent.change(input(), { target: { value: '   ' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(control.open).not.toHaveBeenCalled();
  });

  it('under a layout with no drawer, goes to the pre-drawer address with the question in navigation state', () => {
    render(<WorkbenchAskSlot />);
    fireEvent.change(input(), { target: { value: 'Pending approvals?' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(navigate).toHaveBeenCalledWith('/ai/ask?new=1', { state: { handoffPrompt: 'Pending approvals?' } });
  });

  it('is not drawn where the runtime deploys no ask agent', () => {
    agentsFixture = [];
    render(<WorkbenchAskSlot />);
    expect(screen.getByTestId('workbench-ask-slot')).toBeEmptyDOMElement();
  });
});

describe('WorkbenchAskSlot: suggested questions from the person\'s own state (objectstack#39878)', () => {
  const OVERDUE = { id: 't1', title: 'Send quote', due_at: '2020-01-01T09:00:00Z' };
  const LATER = { id: 't2', title: 'Plan offsite', due_at: '2999-01-01T09:00:00Z' };
  const CRM_ASKING = {
    ...CRM,
    navigation: [
      {
        id: 'nav_ask',
        type: 'component',
        label: 'Ask',
        componentRef: 'ai:chat',
        params: { suggestions: ['Which deals close this month?'] },
      },
    ],
  };

  function renderInDrawerHost() {
    const control: ChatDockControl = { expanded: false, fullWindow: false, toggle: vi.fn(), open: vi.fn() };
    render(
      <ChatDockControlProvider value={control}>
        <WorkbenchAskSlot />
      </ChatDockControlProvider>,
    );
    return control;
  }
  const chips = () =>
    screen.queryAllByTestId('workbench-ask-suggestion').map((chip) => chip.getAttribute('data-kind'));

  beforeEach(() => {
    viewer.isAdmin = false;
    approvalsWaiting = 0;
  });

  it('an overdue task assigned to the person makes the overdue chip appear', async () => {
    taskFind.mockResolvedValue({ data: [OVERDUE], total: 1 });
    renderInDrawerHost();
    expect(await screen.findByTestId('workbench-ask-suggestion')).toHaveTextContent(
      '«workbench.ask.suggestions.overdueTasks»',
    );
    expect(chips()).toEqual(['overdue_tasks']);
    // Read with the task column's own filter: open tasks assigned to me.
    expect(taskFind).toHaveBeenCalledWith('sys_task', expect.objectContaining({ $filter: expect.any(Array) }));
  });

  it('no overdue task and nothing waiting: no chip', async () => {
    taskFind.mockResolvedValue({ data: [LATER], total: 1 });
    renderInDrawerHost();
    await vi.waitFor(() => expect(taskFind).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByTestId('workbench-ask-suggestions')).not.toBeInTheDocument();
  });

  it('a pending approval makes the approvals chip appear, and picking it asks it in the drawer', async () => {
    approvalsWaiting = 1;
    const control = renderInDrawerHost();
    const chip = await screen.findByTestId('workbench-ask-suggestion');
    expect(chips()).toEqual(['pending_approvals']);
    fireEvent.click(chip);
    expect(control.open).toHaveBeenCalledWith(
      { agent: 'ask', fresh: true },
      { handoffPrompt: '«workbench.ask.suggestions.pendingApprovals»' },
    );
    expect(navigate).not.toHaveBeenCalled();
  });

  it('offers the questions an installed app declares on its `ai:chat` entry', async () => {
    appsFixture = [SETUP, WORKBENCH, CRM_ASKING];
    renderInDrawerHost();
    expect(await screen.findByTestId('workbench-ask-suggestion')).toHaveTextContent('Which deals close this month?');
    expect(chips()).toEqual(['app']);
  });

  it('offers an administrator who may build one building suggestion, which opens the build agent', async () => {
    viewer.isAdmin = true;
    buildCapable = true;
    const control = renderInDrawerHost();
    const chip = await screen.findByTestId('workbench-ask-suggestion');
    expect(chips()).toEqual(['build']);
    fireEvent.click(chip);
    expect(control.open).toHaveBeenCalledWith(
      { agent: 'build', fresh: true },
      { handoffPrompt: '«workbench.ask.suggestions.addField»' },
    );
  });

  it('a member, or a runtime that serves no build agent, gets no building suggestion', () => {
    buildCapable = true;
    renderInDrawerHost();
    expect(chips()).toEqual([]);
    cleanup();
    viewer.isAdmin = true;
    buildCapable = false;
    renderInDrawerHost();
    expect(chips()).toEqual([]);
  });

  it('offers no chip on an environment with no product app, whatever is overdue or waiting', async () => {
    appsFixture = [SETUP, WORKBENCH];
    viewer.isAdmin = true;
    buildCapable = true;
    approvalsWaiting = 3;
    taskFind.mockResolvedValue({ data: [OVERDUE], total: 1 });
    renderInDrawerHost();
    await vi.waitFor(() => expect(taskFind).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.getByTestId('workbench-ask-box')).toBeInTheDocument();
    expect(screen.queryByTestId('workbench-ask-suggestions')).not.toBeInTheDocument();
  });

  it('reads nothing behind the chips where the runtime serves no AI', () => {
    agentsFixture = [];
    approvalsWaiting = 3;
    render(<WorkbenchAskSlot />);
    expect(screen.getByTestId('workbench-ask-slot')).toBeEmptyDOMElement();
    expect(taskFind).not.toHaveBeenCalled();
  });
});

describe('WorkbenchAskSlot: files attached in the box go with the question (objectstack#39878)', () => {
  const sheet = new File(['a,b'], 'deals.csv', { type: 'text/csv' });
  const photo = new File(['png'], 'receipt.png', { type: 'image/png' });

  function renderInDrawerHost() {
    const control: ChatDockControl = { expanded: false, fullWindow: false, toggle: vi.fn(), open: vi.fn() };
    render(
      <ChatDockControlProvider value={control}>
        <WorkbenchAskSlot />
      </ChatDockControlProvider>,
    );
    return control;
  }
  const input = () => screen.getByTestId('workbench-ask-input') as HTMLTextAreaElement;
  const attach = (...files: File[]) =>
    fireEvent.change(screen.getByTestId('workbench-ask-file-input'), { target: { files } });
  const attached = () => screen.queryAllByTestId('workbench-ask-attachment').map((el) => el.textContent);

  beforeEach(() => {
    approvalsWaiting = 0;
    viewer.isAdmin = false;
  });

  it("offers the drawer composer's files: its accept list, several at a time, behind a named attach button", () => {
    renderInDrawerHost();
    const picker = screen.getByTestId('workbench-ask-file-input');
    expect(picker).toHaveAttribute('accept', CHAT_COMPOSER_ACCEPTED_FILE_TYPES);
    expect(picker).toHaveAttribute('multiple');
    expect(screen.getByTestId('workbench-ask-attach')).toHaveAccessibleName('«chatbot.composer.addAttachment»');
    const opened = vi.spyOn(picker, 'click');
    fireEvent.click(screen.getByTestId('workbench-ask-attach'));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('shows the attached files, each removable, and sends the rest with the question', () => {
    const control = renderInDrawerHost();
    attach(sheet);
    attach(photo);
    expect(attached()).toEqual(['deals.csv', 'receipt.png']);
    fireEvent.click(screen.getAllByTestId('workbench-ask-attachment-remove')[0]);
    expect(attached()).toEqual(['receipt.png']);
    fireEvent.change(input(), { target: { value: 'What does this receipt say?' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(control.open).toHaveBeenCalledWith(
      { agent: 'ask', fresh: true },
      { handoffPrompt: 'What does this receipt say?', files: [photo] },
    );
    // They left with the question: the box is empty again.
    expect(attached()).toEqual([]);
    expect(input().value).toBe('');
  });

  it("refuses a picked file the composer refuses, in the composer's band, and attaches the rest", () => {
    renderInDrawerHost();
    const pdf = new File(['%PDF'], 'contract.pdf', { type: 'application/pdf' });
    const huge = new File(['x'], 'scan.png', { type: 'image/png' });
    Object.defineProperty(huge, 'size', { value: CHAT_COMPOSER_MAX_FILE_SIZE + 1 });
    expect(screen.queryByTestId('chat-attachment-refused')).toBeNull();
    attach(pdf, huge, sheet);
    expect(attached()).toEqual(['deals.csv']);
    const notice = screen.getByTestId('chat-attachment-refused');
    expect(notice).toHaveTextContent('«fields.file.typeNotAccepted»');
    expect(notice).toHaveTextContent('«chatbot.composer.fileTooLarge»');
    // Closed by its own button; the attached file stays.
    fireEvent.click(within(notice).getByRole('button'));
    expect(screen.queryByTestId('chat-attachment-refused')).toBeNull();
    expect(attached()).toEqual(['deals.csv']);
  });

  it('a send clears the refusal band', () => {
    renderInDrawerHost();
    attach(new File(['%PDF'], 'contract.pdf', { type: 'application/pdf' }));
    expect(screen.getByTestId('chat-attachment-refused')).toBeInTheDocument();
    expect(attached()).toEqual([]);
    fireEvent.change(input(), { target: { value: 'What changed this week?' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(screen.queryByTestId('chat-attachment-refused')).toBeNull();
  });

  it('files alone send nothing: the box asks a question', () => {
    const control = renderInDrawerHost();
    attach(sheet);
    expect(screen.getByTestId('workbench-ask-send')).toBeDisabled();
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(control.open).not.toHaveBeenCalled();
    expect(attached()).toEqual(['deals.csv']);
  });

  it('a suggested question takes the attached files with it', async () => {
    approvalsWaiting = 1;
    const control = renderInDrawerHost();
    attach(sheet);
    fireEvent.click(await screen.findByTestId('workbench-ask-suggestion'));
    expect(control.open).toHaveBeenCalledWith(
      { agent: 'ask', fresh: true },
      { handoffPrompt: '«workbench.ask.suggestions.pendingApprovals»', files: [sheet] },
    );
    expect(attached()).toEqual([]);
  });

  it('under a layout with no drawer, the files ride navigation state with the question', () => {
    render(<WorkbenchAskSlot />);
    attach(sheet);
    fireEvent.change(input(), { target: { value: 'Import this?' } });
    fireEvent.keyDown(input(), { key: 'Enter' });
    expect(navigate).toHaveBeenCalledWith('/ai/ask?new=1', {
      state: { handoffPrompt: 'Import this?', files: [sheet] },
    });
  });
});

describe('WorkbenchHomePage: one task read feeds the column, the ask slot and the greeting (objectstack#39873)', () => {
  const OVERDUE = { id: 't1', title: 'Send quote', due_at: '2020-01-01T09:00:00Z' };
  const LATER = { id: 't2', title: 'Plan offsite', due_at: '2999-01-01T09:00:00Z' };
  beforeEach(() => {
    pagesFixture = [HOME_WITH_TASKS];
  });

  it('asks sys_task once on mount, with the ask slot drawn beside the column', async () => {
    taskFind.mockResolvedValue({ data: [OVERDUE, LATER], total: 2 });
    render(<WorkbenchHomePage />);
    // The ask slot's chips read the same reading: the overdue chip appears.
    await vi.waitFor(() =>
      expect(
        screen.getAllByTestId('workbench-ask-suggestion').map((chip) => chip.getAttribute('data-kind')),
      ).toContain('overdue_tasks'),
    );
    expect(within(screen.getByTestId('workbench-tasks')).getAllByTestId('workbench-task-row')).toHaveLength(2);
    expect(taskFind.mock.calls.filter(([object]) => object === 'sys_task')).toHaveLength(1);
  });

  it("the greeting's summary counts the open tasks after the approvals, overdue included", async () => {
    taskFind.mockResolvedValue({ data: [OVERDUE, LATER], total: 2 });
    render(<WorkbenchHomePage />);
    await vi.waitFor(() =>
      expect(screen.getByTestId('home-work-summary')).toHaveTextContent(
        '«home.summary.approvals»«home.summary.andTasksOverdue»',
      ),
    );
  });

  it('no approval and no task: the greeting says nothing is waiting', async () => {
    approvalsWaiting = 0;
    render(<WorkbenchHomePage />);
    await vi.waitFor(() => expect(screen.getByTestId('home-work-summary')).toHaveTextContent('«home.summary.none»'));
    expect(taskFind).toHaveBeenCalledTimes(1);
  });

  it('no approval, open tasks none overdue: the greeting counts the tasks', async () => {
    approvalsWaiting = 0;
    taskFind.mockResolvedValue({ data: [LATER], total: 1 });
    render(<WorkbenchHomePage />);
    await vi.waitFor(() => expect(screen.getByTestId('home-work-summary')).toHaveTextContent('«home.summary.tasks»'));
  });
});

/**
 * objectstack#47411 — with the sidebar collapsed (768 to 1024 px, or Ctrl+B at
 * any wider window) the shell's corner button lay over the greeting. The home
 * places the button itself, so the corner one is not drawn.
 */
describe('WorkbenchHomePage: the collapsed sidebar\'s button never lies over the page (objectstack#47411)', () => {
  function renderCollapsed(open = false) {
    return render(
      <SidebarProvider open={open}>
        <ShellPageActionsScope on={false} sidebarExpand>
          <ShellSidebarExpandFallback />
          <WorkbenchHomePage />
        </ShellPageActionsScope>
      </SidebarProvider>,
    );
  }

  it.each([768, 1000, 1280])('at %i px the button starts the greeting\'s line, and the corner button is gone', (width) => {
    setViewportWidth(width);
    renderCollapsed();
    const button = screen.getByTestId('shell-sidebar-expand');
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
    const heading = screen.getByRole('heading', { level: 1 });
    expect(button.nextElementSibling).toContainElement(heading);
  });

  it('a page without the greeting gives the button the line above it', () => {
    setViewportWidth(1280);
    pagesFixture = [{ ...WORKBENCH_HOME_PAGE, regions: WORKBENCH_HOME_PAGE.regions.slice(1) }];
    renderCollapsed();
    expect(screen.getAllByTestId('shell-sidebar-expand')).toHaveLength(1);
    expect(screen.queryByTestId('shell-sidebar-expand-fallback')).toBeNull();
  });

  it('CONTROL: with the sidebar open there is no button', () => {
    setViewportWidth(1280);
    renderCollapsed(true);
    expect(screen.queryByTestId('shell-sidebar-expand')).toBeNull();
  });
});

/**
 * objectstack#48306 — the shell pins 「Ask AI」 at the page's top end corner
 * unless the page draws the shell's group, and 「Customize home」 sits there.
 */
describe('WorkbenchHomePage: the floating Ask AI never lies over Customize home (objectstack#48306)', () => {
  const fallback = () => screen.queryByTestId('shell-assistant-fallback');
  const group = () => screen.queryByTestId('shell-page-actions');
  function renderInShell() {
    return render(
      <ShellPageActionsScope>
        <ShellAssistantFallback />
        <WorkbenchHomePage />
      </ShellPageActionsScope>,
    );
  }

  beforeEach(() => {
    studioEntry = { path: '/studio/com.objectstack.workbench', posture: 'edit' };
  });

  it.each([1024, 1280, 1440])('at %i px Ask AI stands beside the button, and the floating one is gone', (width) => {
    setViewportWidth(width);
    renderInShell();
    expect(fallback()).toBeNull();
    expect(screen.getAllByTestId('topbar-ai-assistant')).toHaveLength(1);
    expect(group()).toContainElement(screen.getByTestId('topbar-ai-assistant'));
    expect(screen.getByTestId('workbench-customize-home').parentElement).toContainElement(group());
  });

  it('a page without the greeting keeps them apart too', () => {
    setViewportWidth(1280);
    pagesFixture = [{ ...WORKBENCH_HOME_PAGE, regions: WORKBENCH_HOME_PAGE.regions.slice(1) }];
    renderInShell();
    expect(fallback()).toBeNull();
    expect(screen.getByTestId('workbench-customize-home').parentElement).toContainElement(group());
  });

  it('a member without Customize home keeps the floating Ask AI and gets no group', () => {
    setViewportWidth(1280);
    studioEntry = null;
    renderInShell();
    expect(fallback()).toBeInTheDocument();
    expect(group()).toBeNull();
  });

  it('without AI, Customize home stands alone', () => {
    setViewportWidth(1280);
    aiServed = false;
    renderInShell();
    expect(screen.getByTestId('workbench-customize-home')).toBeInTheDocument();
    expect(fallback()).toBeNull();
    expect(group()).toBeNull();
  });
});
