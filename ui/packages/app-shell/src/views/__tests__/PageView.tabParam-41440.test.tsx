// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41440 (ADR-0167 D4) — an `app`, `home` or `utility` page keeps
 * its current tab in the address as `?tab=`, with the record page's semantics:
 *
 * - the key is `tab` (`RECORD_DETAIL_TAB_PARAM`), the value the tab item's
 *   `value`; opening the page at `?tab=VALUE` opens that tab, so a reload
 *   restores it;
 * - a value that names no tab, or a tab the viewer cannot see, opens the
 *   first visible tab, with no error;
 * - a switch REPLACES the history entry and keeps its state, so Back leaves
 *   the page (ADR-0167 "Decided here" point 8);
 * - returning to another entry of the page with Back or Forward, or opening
 *   a `page` navigation entry with `params: { tab }` while the page shows,
 *   opens the entry's tab;
 * - every strip reached through `regions`, `components` and `children` is
 *   addressed; a strip inside a tab's content is not.
 *
 * Real subjects: `PageView` and the real `page` / `page:tabs` renderers from
 * `@object-ui/components`, under a memory router at the page's route.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { PageSchema } from '@objectstack/spec/ui';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', role: 'user', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (k: string, o?: { defaultValue?: string; name?: string }) => o?.defaultValue ?? o?.name ?? k, language: 'en' }),
}));

/** The stored page documents the route resolves. */
let storedPages: Record<string, unknown>[] = [];

vi.mock('../../providers/MetadataProvider', () => ({
  useMetadata: () => ({ pages: storedPages, objects: [], apps: [], getTypeStatus: () => 'ready' }),
}));

vi.mock('../MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));

// Module scope, never a `beforeAll`: the `page`, `page:tabs` and
// `element:text` renderers.
import '@object-ui/components';
import { AdapterCtx, FilterScopeProvider, SchemaRendererProvider } from '@object-ui/react';
import { PageView } from '../PageView';

const text = (id: string, content: string) => ({ type: 'element:text', id, properties: { content } });

const tab = (value: string, label: string, extra: Record<string, unknown> = {}) => ({
  value,
  label,
  children: [text(`${value}-body`, `${label} body`)],
  ...extra,
});

/** An `app` page: one strip of three tabs, the last never visible, and a body block outside the strip. */
const SETTINGS = {
  name: 'settings',
  label: 'Settings',
  type: 'app',
  regions: [
    {
      name: 'main',
      components: [
        text('intro', 'Intro copy'),
        {
          type: 'page:tabs',
          properties: {
            items: [tab('general', 'General'), tab('members', 'Members'), tab('secret', 'Secret', { visibleWhen: 'false' })],
          },
        },
      ],
    },
  ],
};

/** A page whose second tab holds a strip of its own, which the address never reaches. */
const NESTED = {
  name: 'nested',
  label: 'Nested',
  type: 'home',
  regions: [
    {
      name: 'main',
      components: [
        {
          type: 'page:tabs',
          properties: {
            items: [
              tab('outer-a', 'Outer A'),
              {
                value: 'outer-b',
                label: 'Outer B',
                children: [{ type: 'page:tabs', properties: { items: [tab('inner-a', 'Inner A'), tab('outer-b', 'Inner B')] } }],
              },
            ],
          },
        },
      ],
    },
  ],
};

/** A different route, to leave the page for. */
const OTHER = { name: 'other', label: 'Other', type: 'app', regions: [{ name: 'main', components: [text('other', 'Other page')] }] };

let navigateTo: NavigateFunction = () => undefined;
let currentLocation: ReturnType<typeof useLocation> | null = null;

function RouterProbe() {
  const navigate = useNavigate();
  const location = useLocation();
  React.useEffect(() => {
    navigateTo = navigate;
    currentLocation = location;
  });
  return null;
}

type Entry = string | { pathname: string; search?: string; state?: unknown };

function mount(entries: Entry[], initialIndex = entries.length - 1) {
  storedPages = [SETTINGS, NESTED, OTHER];
  const ds = { find: vi.fn(async () => ({ data: [] })), findOne: vi.fn(async () => null) };
  render(
    <AdapterCtx.Provider value={ds as never}>
      <SchemaRendererProvider dataSource={ds as never}>
        <FilterScopeProvider currentUserId="u1" currentOrgId="o1">
          <MemoryRouter initialEntries={entries} initialIndex={initialIndex}>
            <RouterProbe />
            <Routes>
              <Route path="/apps/:app/page/:pageName" element={<PageView />} />
            </Routes>
          </MemoryRouter>
        </FilterScopeProvider>
      </SchemaRendererProvider>
    </AdapterCtx.Provider>,
  );
}

const settle = (ms = 50) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const selectedTab = () => screen.getAllByRole('tab').filter((el) => el.getAttribute('aria-selected') === 'true').map((el) => el.textContent);
const go = async (to: string | number) => {
  await act(async () => {
    if (typeof to === 'number') navigateTo(to);
    else navigateTo(to);
  });
  await settle();
};

/** The strip that fell back is still the page's addressed strip: a switch writes the address. */
const switchesAndWrites = async () => {
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Members' }));
  await settle();
  expect(selectedTab()).toEqual(['Members']);
  expect(new URLSearchParams(currentLocation?.search).get('tab')).toBe('members');
};

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  currentLocation = null;
});

describe('objectstack#41440 — a column page keeps its current tab in the address as ?tab=', () => {
  it('the fixtures are pages the spec accepts', () => {
    for (const page of [SETTINGS, NESTED, OTHER]) {
      const parsed = PageSchema.safeParse(page);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it('opening the page at ?tab=VALUE (a reload) opens that tab', async () => {
    mount(['/apps/cloud/page/settings?tab=members']);
    await screen.findByText('Intro copy');
    await settle();
    expect(selectedTab()).toEqual(['Members']);
    expect(screen.getByText('Members body')).toBeVisible();
  });

  it('a value that names no tab opens the first tab, with no error', async () => {
    const consoleError = vi.spyOn(console, 'error');
    mount(['/apps/cloud/page/settings?tab=nope']);
    await screen.findByText('Intro copy');
    await settle();
    expect(selectedTab()).toEqual(['General']);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(consoleError).not.toHaveBeenCalled();
    consoleError.mockRestore();
    await switchesAndWrites();
  });

  it('a tab the viewer cannot see opens the first visible tab, with no error', async () => {
    mount(['/apps/cloud/page/settings?tab=secret']);
    await screen.findByText('Intro copy');
    await settle();
    expect(screen.queryByRole('tab', { name: 'Secret' })).toBeNull();
    expect(selectedTab()).toEqual(['General']);
    expect(screen.queryByRole('alert')).toBeNull();
    await switchesAndWrites();
  });

  it('a switch writes ?tab=, replaces the entry and keeps its state, so Back leaves the page', async () => {
    mount(['/apps/cloud/page/other', { pathname: '/apps/cloud/page/settings', state: { from: 'list' } }]);
    await screen.findByText('Intro copy');
    await settle();
    const intro = screen.getByText('Intro copy');
    expect(selectedTab()).toEqual(['General']);

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Members' }));
    await settle();
    expect(selectedTab()).toEqual(['Members']);
    expect(currentLocation?.pathname).toBe('/apps/cloud/page/settings');
    expect(new URLSearchParams(currentLocation?.search).get('tab')).toBe('members');
    expect(currentLocation?.state).toEqual({ from: 'list' });
    // The page's own switch is not a navigation: the page is not opened again.
    expect(screen.getByText('Intro copy')).toBe(intro);

    await go(-1);
    expect(currentLocation?.pathname).toBe('/apps/cloud/page/other');
    expect(screen.getByText('Other page')).toBeInTheDocument();

    await go(1);
    expect(new URLSearchParams(currentLocation?.search).get('tab')).toBe('members');
    expect(selectedTab()).toEqual(['Members']);
  });

  it('Back and Forward between two entries of the page restore each entry\'s tab', async () => {
    mount(['/apps/cloud/page/settings?tab=general', '/apps/cloud/page/settings?tab=members']);
    await screen.findByText('Intro copy');
    await settle();
    expect(selectedTab()).toEqual(['Members']);

    await go(-1);
    expect(selectedTab()).toEqual(['General']);

    await go(1);
    expect(selectedTab()).toEqual(['Members']);
  });

  it('a navigation entry with params { tab } opened while the page shows opens that tab', async () => {
    mount(['/apps/cloud/page/settings']);
    await screen.findByText('Intro copy');
    await settle();
    expect(selectedTab()).toEqual(['General']);

    await go('/apps/cloud/page/settings?tab=members');
    expect(selectedTab()).toEqual(['Members']);
  });

  it('a strip inside a tab\'s content is not addressed', async () => {
    mount(['/apps/cloud/page/nested?tab=outer-b']);
    await screen.findByRole('tab', { name: 'Inner A' });
    await settle();
    // The outer strip honours the value; the inner strip, which also has a
    // tab of that value, is out of the address's reach and opens its first.
    expect(selectedTab()).toEqual(['Outer B', 'Inner A']);
  });
});
