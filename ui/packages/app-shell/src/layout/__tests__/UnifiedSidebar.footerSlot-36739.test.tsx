// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36739 — the host's element at the bottom of an app's sidebar
 * (`SidebarFooterSlotProvider`). `UnifiedSidebar` draws it in two places and
 * names each one to the host: from 768 px up in the sidebar's footer, above
 * the account button (`'sidebar'`); on a phone, which has no resident sidebar,
 * after the app's menu on the app's home page (`'phoneAppHome'`). Dropping
 * either line in `UnifiedSidebar` fails one of the tests below.
 *
 * objectstack#37197 — the docs portal (`docsPortal`), in no app: the shell's
 * head with a neutral 「Documentation」 menu instead of the app's, the docs
 * tree as the body, the account foot; the remembered app is never named.
 *
 * Harness: the mocks of `UnifiedSidebar.phoneAppHome-35881.test.tsx`;
 * `@object-ui/layout` and `@object-ui/components` stay REAL, under the real
 * `SidebarProvider`.
 */

// Loaded here so that no case pays a dependency's first load inside its own clock
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
// The sidebar reaches the capability lint (via PhoneAppHome → HomePage), which
// loads @objectstack/lint lazily: pay that load at collection, not in a case.
import '@objectstack/lint';
import { afterEach, describe, it, expect, vi } from 'vitest';
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { NavigationItem } from '@object-ui/types';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const text = String(options?.defaultValue ?? key);
      return typeof options?.name === 'string' ? text.replace('{{name}}', options.name) : text;
    },
    language: 'en',
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ name, label }: { name: string; label?: string }) => label || name,
  }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/permissions')>()),
  usePermissions: () => ({ can: () => true, hasCapabilities: () => true }),
}));

const NAV: NavigationItem[] = [
  {
    id: 'g_sales',
    type: 'group',
    label: 'Sales',
    children: [
      { id: 'n_leads', type: 'object', label: 'Leads', objectName: 'lead' },
      { id: 'n_accounts', type: 'object', label: 'Accounts', objectName: 'account' },
      { id: 'n_contacts', type: 'object', label: 'Contacts', objectName: 'contact' },
      { id: 'n_opps', type: 'object', label: 'Opportunities', objectName: 'opportunity' },
    ],
  },
  {
    id: 'g_work',
    type: 'group',
    label: 'My work',
    children: [
      { id: 'n_tasks', type: 'object', label: 'My tasks', objectName: 'task' },
      { id: 'n_hidden', type: 'object', label: 'Hidden entry', objectName: 'secret', visible: 'false' },
    ],
  },
  { id: 'n_perf', type: 'dashboard', label: 'Sales performance', dashboardName: 'sales_perf' },
];
const SALES = { name: 'sales', label: 'Sales', icon: 'briefcase', active: true, navigation: NAV };

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ apps: [SALES], objects: [] }),
}));

vi.mock('../../providers/ExpressionProvider', () => ({
  // The account menu mounts its own scope over the served features (objectstack#39901).
  ExpressionProvider: ({ children }: { children: React.ReactNode }) => children,
  useExpressionContext: () => ({ evaluator: null }),
  evaluateVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  evaluateNavigationVisibility: (expr: unknown) => expr !== false && expr !== 'false',
  useHasExpressionScope: () => true,
}));

vi.mock('../../utils', () => ({
  resolveKeyedI18nLabel: (label: unknown) => (typeof label === 'string' ? label : ''),
  matchAppBySegment: (apps: Array<{ name?: string }>, segment?: string) =>
    apps.find((a) => a?.name === segment),
  appRouteSegment: (app: { name?: string }) => app?.name,
}));

vi.mock('../../utils/getIcon', () => ({
  getIcon: (name?: string) => () => <svg data-icon={name ?? '(none)'} />,
}));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: [] }) }));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: [], removeFavorite: vi.fn() }),
}));

// A stateful pin store with `useNavPins`' surface: ordered ids, a toggle that
// appends or removes, and `applyPins` marking the tree.
let initialPins: string[] = [];
const togglePinSpy = vi.fn();
vi.mock('../../hooks/useNavPins', async () => {
  const ReactModule = await import('react');
  return {
    useNavPins: () => {
      const [pins, setPins] = ReactModule.useState<string[]>(initialPins);
      const togglePin = (id: string, pinned: boolean) => {
        togglePinSpy(id, pinned);
        setPins((prev) => (pinned ? [...prev.filter((p) => p !== id), id] : prev.filter((p) => p !== id)));
      };
      const applyPins = (items: NavigationItem[]): NavigationItem[] =>
        items.map((item) =>
          item.type === 'separator'
            ? item
            : {
                ...item,
                pinned: pins.includes(item.id),
                children: item.children ? applyPins(item.children) : item.children,
              },
        ) as NavigationItem[];
      return { pinnedIds: pins, togglePin, applyPins, reorderPins: vi.fn() };
    },
  };
});
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => vi.fn(),
}));
// An app route's context by default; the docs portal's block sets Home's.
const nav = vi.hoisted(() => ({ value: { context: 'app', currentAppName: 'sales' as string | undefined } }));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => nav.value,
}));
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: () => null,
}));

import { PAGE_BAR_HEIGHT, SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';
import { PhoneAppHome, PhoneAppHomeSlotProvider } from '../PhoneAppHome';
import { SidebarFooterSlotProvider, type SidebarFooterSlotPlace } from '../sidebarFooterSlot';
import { SidebarDocsNav, SidebarDocsNavSlotProvider } from '../sidebarDocsNavSlot';
import { CommandPaletteProvider } from '../../context/CommandPaletteProvider';

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
}

const drawn: SidebarFooterSlotPlace[] = [];
function hostSlot(where: SidebarFooterSlotPlace) {
  drawn.push(where);
  return <div data-testid={`host-footer-${where}`}>Initial setup</div>;
}

function renderSidebar({ width, slot = hostSlot as ((where: SidebarFooterSlotPlace) => React.ReactNode) | null }: { width: number; slot?: ((where: SidebarFooterSlotPlace) => React.ReactNode) | null }) {
  setViewport(width, 812);
  return render(
    <MemoryRouter initialEntries={['/apps/sales']}>
      <SidebarProvider>
        <SidebarFooterSlotProvider value={slot}>
          <PhoneAppHomeSlotProvider>
            <UnifiedSidebar activeAppName="sales" railOverlay />
            <PhoneAppHome basePath="/apps/sales" />
          </PhoneAppHomeSlotProvider>
        </SidebarFooterSlotProvider>
      </SidebarProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  nav.value = { context: 'app', currentAppName: 'sales' };
  drawn.length = 0;
  initialPins = [];
  setViewport(1024, 768);
});

describe('the host\'s element at the bottom of an app\'s sidebar (objectstack#36739)', () => {
  // The console's sidebar (`railOverlay`): its footer is drawn from 768 px up.
  it('from 768 px up: in the sidebar\'s footer, named `sidebar`, and not on the page', () => {
    renderSidebar({ width: 1440 });
    const element = screen.getByTestId('host-footer-sidebar');
    expect(element.closest('[data-sidebar="footer"]')).not.toBeNull();
    expect(screen.queryByTestId('host-footer-phoneAppHome')).toBeNull();
    expect(drawn).not.toContain('phoneAppHome');
  });

  it('on a phone: after the app\'s menu on the app home, named `phoneAppHome`', () => {
    renderSidebar({ width: 375 });
    const element = screen.getByTestId('host-footer-phoneAppHome');
    const nav = screen.getByTestId('phone-app-home-nav');
    expect(nav).toContainElement(element);
    // After the menu's last row, not before its first.
    const lastRow = within(nav).getByText('Sales performance');
    expect(lastRow.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('host-footer-sidebar')).toBeNull();
  });

  it('CONTROL — with no host element the sidebar draws nothing in either place', () => {
    renderSidebar({ width: 1440, slot: null });
    expect(screen.queryByTestId('host-footer-sidebar')).toBeNull();
    cleanup();
    renderSidebar({ width: 375, slot: null });
    expect(screen.queryByTestId('host-footer-phoneAppHome')).toBeNull();
    expect(screen.getByTestId('phone-app-home-nav')).toBeInTheDocument();
  });
});

describe('an app\'s docs page: the sidebar\'s body holds the docs\' navigation (objectstack#37150)', () => {
  /** The sidebar as `ConsoleLayout` mounts it on a route, and a docs page drawing its column. */
  function renderDocsRoute(docsNav: boolean) {
    setViewport(1440, 812);
    return render(
      <MemoryRouter initialEntries={['/apps/sales/docs/manual/intro']}>
        <SidebarProvider>
          <SidebarDocsNavSlotProvider>
            <UnifiedSidebar activeAppName="sales" railOverlay docsNav={docsNav} />
            <SidebarDocsNav>
              <nav aria-label="Documentation navigation" data-testid="page-docs-column">
                Manual
              </nav>
            </SidebarDocsNav>
          </SidebarDocsNavSlotProvider>
        </SidebarProvider>
      </MemoryRouter>,
    );
  }

  it('the page\'s column is the body, in the app menu\'s place; the head and the foot stay', () => {
    renderDocsRoute(true);
    const column = screen.getByTestId('page-docs-column');
    expect(column.closest('[data-sidebar="content"]')).not.toBeNull();
    expect(screen.queryByRole('navigation', { name: 'App navigation' })).toBeNull();
    expect(screen.queryByText('Leads')).toBeNull();
    expect(screen.queryByText('Sales performance')).toBeNull();
    expect(screen.getByTestId('sidebar-shell-head')).toBeInTheDocument();
    expect(document.querySelector('[data-sidebar="footer"]')).not.toBeNull();
  });

  it('CONTROL — on any other route the body is the app menu, and a page has nowhere to draw a column', () => {
    renderDocsRoute(false);
    expect(screen.queryByTestId('page-docs-column')).toBeNull();
    expect(screen.getByRole('navigation', { name: 'App navigation' })).toBeInTheDocument();
    expect(screen.getByText('Leads')).toBeInTheDocument();
  });
});

describe('the docs portal: the shell\'s head and foot in no app, the docs tree as the body (objectstack#37197)', () => {
  /** The sidebar as `DocsPortalShell` mounts it, Home's context with a remembered app, and the page's tree. */
  function renderPortal({ search = true }: { search?: boolean } = {}) {
    setViewport(1440, 812);
    nav.value = { context: 'home', currentAppName: 'sales' };
    return render(
      <MemoryRouter initialEntries={['/docs/manual/intro']}>
        <CommandPaletteProvider>
          <SidebarProvider>
            <SidebarDocsNavSlotProvider>
              <UnifiedSidebar railOverlay docsPortal docsPortalSearch={search} onAppChange={vi.fn()} />
              <SidebarDocsNav>
                <nav aria-label="Documentation navigation" data-testid="page-docs-column">
                  Every book
                </nav>
              </SidebarDocsNav>
            </SidebarDocsNavSlotProvider>
          </SidebarProvider>
        </CommandPaletteProvider>
      </MemoryRouter>,
    );
  }

  it('the head\'s first row is the page bar\'s height and line; search is 28 px under it (objectstack#43758)', () => {
    renderPortal();
    const row = screen.getByTestId('sidebar-shell-head-app');
    expect(row).toHaveClass(PAGE_BAR_HEIGHT, 'border-b');
    expect(within(row).getByTestId('sidebar-docs-portal-menu-trigger')).toBeInTheDocument();
    const search = screen.getByTestId('action:command-palette:open');
    expect(row).not.toContainElement(search);
    expect(search).toHaveClass('h-7', 'border', 'rounded-md');
  });

  it('the head is 「Documentation」, not the remembered app; the body is the page\'s tree; the foot stays', () => {
    renderPortal();
    const head = screen.getByTestId('sidebar-shell-head');
    expect(within(head).getByTestId('sidebar-docs-portal-menu-trigger')).toHaveTextContent('Documentation');
    expect(within(head).queryByTestId('sidebar-app-menu-trigger')).toBeNull();
    expect(within(head).queryByText('Sales')).toBeNull();
    expect(within(head).getByTestId('action:command-palette:open')).toBeInTheDocument();
    const column = screen.getByTestId('page-docs-column');
    expect(column.closest('[data-sidebar="content"]')).not.toBeNull();
    expect(screen.queryByRole('navigation', { name: 'App navigation' })).toBeNull();
    expect(screen.queryByText('Leads')).toBeNull();
    expect(document.querySelector('[data-sidebar="footer"]')).not.toBeNull();
  });

  it('with no palette to open (no host app) the head draws no search field', () => {
    renderPortal({ search: false });
    expect(within(screen.getByTestId('sidebar-shell-head')).queryByTestId('action:command-palette:open')).toBeNull();
    expect(screen.getByTestId('sidebar-docs-portal-menu-trigger')).toBeInTheDocument();
  });

  it('CONTROL — Home\'s context without `docsPortal` draws no shell head and no docs place', () => {
    setViewport(1440, 812);
    nav.value = { context: 'home', currentAppName: 'sales' };
    render(
      <MemoryRouter initialEntries={['/home']}>
        <SidebarProvider>
          <SidebarDocsNavSlotProvider>
            <UnifiedSidebar railOverlay />
            <SidebarDocsNav>
              <nav data-testid="page-docs-column">Every book</nav>
            </SidebarDocsNav>
          </SidebarDocsNavSlotProvider>
        </SidebarProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('sidebar-shell-head')).toBeNull();
    expect(screen.queryByTestId('page-docs-column')).toBeNull();
  });
});
