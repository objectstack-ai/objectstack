// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UnifiedSidebar — from 768 px up an app's sidebar has no Recent group, in any
 * app but the workbench (objectstack#47339): the workbench lists what was
 * opened in every app, so the group this file pinned to the current app's
 * items (objectstack#36112 item 5) is gone. The phone drawer is unchanged: it
 * lists every app's.
 *
 * Harness: `UnifiedSidebar.recentRecordsAndViews-12604.test.tsx`'s, with two
 * apps and the store's list swapped per test.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const i18nState = vi.hoisted(() => ({ language: 'en' }));
/** What the store holds, swapped per test. */
const recent = vi.hoisted(() => ({ items: [] as unknown[] }));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: i18nState.language,
  }),
  // No translation bundle: every convention lookup answers its fallback.
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    viewLabel: (_o: string, _v: string, fallback?: string) => fallback,
    dashboardLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ label }: { label?: string }) => label,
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

let metadataState: { apps: unknown[]; objects: unknown[] };
vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => metadataState,
}));

vi.mock('../../providers/ExpressionProvider', () => ({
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

vi.mock('../../utils/getIcon', () => ({ getIcon: () => () => null }));
vi.mock('../../hooks/useRecentItems', () => ({ useRecentItems: () => ({ recentItems: recent.items }) }));
vi.mock('../../hooks/useFavorites', () => ({
  useFavorites: () => ({ favorites: [], removeFavorite: vi.fn() }),
}));
vi.mock('../../hooks/useNavPins', () => ({
  useNavPins: () => ({ togglePin: vi.fn(), applyPins: (items: unknown) => items }),
}));
vi.mock('../../hooks/useNavActionDispatch', () => ({
  useNavActionDispatch: () => vi.fn(),
}));
vi.mock('../../context/NavigationContext', () => ({
  useNavigationContext: () => ({ context: 'app', currentAppName: 'crm' }),
}));
vi.mock('../ContextSelectors', () => ({
  useAppContextSelectors: () => ({ contextValues: {}, element: null }),
  contextSelectorQueryKey: (id: string) => (id === 'active_package' ? 'package' : id),
  STUDIO_PACKAGE_SELECTOR_ID: 'active_package',
}));
vi.mock('../LocalizedSidebarTrigger', () => ({
  LocalizedSidebarTrigger: () => null,
}));

// The sidebar's source reaches these lazily; their load is paid at collection.
import '@objectstack/formula/eval-permissions';
import '@objectstack/spec/kernel';
import { SidebarProvider } from '@object-ui/components';
import { UnifiedSidebar } from '../UnifiedSidebar';

const at = '2026-11-22T09:00:00.000Z';
const record = (app: string, id: string, label: string) => ({
  id: `record:${app}_account:${id}`,
  type: 'record',
  label,
  href: `/apps/${app}/${app}_account/record/${id}`,
  visitedAt: at,
});
const CRM_RECORD = record('crm', 'a1', 'Acme Corporation');
const HR_RECORD = record('hr', 'e1', 'Jane Doe');
const SETUP_ITEM = { id: 'object:sys_user', type: 'object', name: 'sys_user', href: '/apps/setup/sys_user', visitedAt: at };
const STUDIO_ITEM = {
  id: 'metadata:object:crm_account',
  type: 'metadata',
  label: 'crm_account',
  href: '/studio/crm/data/object/crm_account',
  visitedAt: at,
};

function setViewportWidth(width: number) {
  (window as unknown as { happyDOM: { setViewport: (v: { width: number; height: number }) => void } }).happyDOM.setViewport({
    width,
    height: 900,
  });
}

function renderSidebar(width: number, app = 'crm') {
  setViewportWidth(width);
  metadataState = {
    apps: [
      { name: 'crm', label: 'CRM', active: true, navigation: [] },
      { name: 'hr', label: 'HR', active: true, navigation: [] },
      { name: 'setup', label: 'Setup', active: true, navigation: [] },
    ],
    objects: [],
  };
  return render(
    <MemoryRouter initialEntries={[`/apps/${app}`]}>
      <SidebarProvider>
        <UnifiedSidebar activeAppName={app} />
      </SidebarProvider>
    </MemoryRouter>,
  );
}

/** The Recent group's entries, by their text, after opening it (it starts collapsed). */
function recentEntries(): string[] {
  const label = screen.getByText('Recent');
  fireEvent.click(label);
  const group = label.closest('[data-sidebar="group"]') as HTMLElement;
  return within(group)
    .getAllByRole('link')
    .map((a) => a.textContent?.replace(/^\W+/u, '').trim() ?? '');
}

beforeEach(() => {
  localStorage.clear();
  i18nState.language = 'en';
  recent.items = [];
});

afterEach(() => {
  cleanup();
  setViewportWidth(1024);
});

describe('an app’s sidebar has no Recent from 768 px up (objectstack#47339)', () => {
  it.each([
    ['crm', 768],
    ['crm', 1024],
    ['hr', 1440],
    ['setup', 1024],
  ])('%s at %i px: no Recent group, whatever was opened in it', (app, width) => {
    recent.items = [HR_RECORD, CRM_RECORD, SETUP_ITEM, STUDIO_ITEM];
    renderSidebar(width, app);
    // CONTROL — the sidebar itself is drawn.
    expect(document.querySelector('[data-sidebar="sidebar"]')).not.toBeNull();
    expect(screen.queryByText('Recent')).toBeNull();
    expect(screen.queryByTestId('sidebar-recent')).toBeNull();
  });

  it('the phone drawer is unchanged: it lists every app’s entries', () => {
    recent.items = [HR_RECORD, CRM_RECORD];
    renderSidebar(700);
    // The drawer is drawn on demand: open it as the phone's trigger does (the
    // provider's toggle, which answers ⌘B on a phone).
    fireEvent.keyDown(document.body, { key: 'b', metaKey: true });
    expect(document.querySelector('[data-mobile="true"][data-sidebar="sidebar"]')).not.toBeNull();
    expect(recentEntries()).toEqual(['Jane Doe', 'Acme Corporation']);
  });
});
