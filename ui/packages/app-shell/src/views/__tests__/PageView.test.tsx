/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * PageView mounts the shared console action runtime (#1605), so a metadata
 * `action:button` rendered on a page can collect params and call an
 * authenticated API — the same runtime ObjectView uses. We render PageView with
 * a stubbed SchemaRenderer that consumes `useAction()` (as action:button does)
 * and assert the api action reaches the authenticated fetch.
 */

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

vi.mock('react-router-dom', async (importOriginal) => ({
  // The route slot's skeleton kind is matched over the route table (objectstack#39926).
  matchRoutes: (await importOriginal<typeof import('react-router-dom')>()).matchRoutes,
  useParams: () => ({ pageName: 'home' }),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
  // PageView reads the navigation type for its page action address (objectstack#40228).
  useNavigationType: () => 'POP',
  // PageView reads the router's root href for its record navigator (objectui#12233).
  useHref: () => '/',
  useLocation: () => ({ pathname: '/apps/cloud/page/home', search: '' }),
}));

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'User', role: 'user', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (k: string, o?: any) => o?.defaultValue ?? o?.name ?? k }),
  useObjectLabel: () => ({
    fieldLabel: (_o: any, _n: any, l: any) => l,
    fieldOptionLabel: (_o: any, _f: any, _v: any, l: any) => l,
    actionParamText: (_o: any, _a: any, _p: any, _attr: any, fallback: any) => fallback,
  }),
  // ObjectForm → Modal/DrawerForm build their discard-guard strings with this;
  // return a hook that just echoes the supplied English defaults.
  createSafeTranslation:
    (defaults: Record<string, string>) => () => ({
      t: (k: string) => defaults?.[k] ?? k,
    }),
}));

const SERVED = { pages: [{ name: 'home', type: 'page', label: 'Home' }], objects: [] };
const metadata = vi.hoisted(() => ({ current: null as Record<string, unknown> | null }));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => metadata.current ?? SERVED }));

const recents = vi.hoisted(() => ({ items: [] as unknown[], remove: vi.fn() }));
vi.mock('../../context/RecentItemsProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecentItems: () => ({ recentItems: recents.items, removeRecentItem: recents.remove }),
}));

vi.mock('../MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));

// Keep ActionProvider + useAction real; stub the renderer to a consumer that
// fires an api action exactly like an `action:button` would, and stub the
// adapter so PageView can mount.
vi.mock('@object-ui/react', async (orig) => {
  const actual = await (orig as any)();
  return {
    ...actual,
    useAdapter: () => ({}),
    SchemaRenderer: () => {
      const { execute } = actual.useAction();
      return (
        <button
          data-testid="page-api-action"
          onClick={() => execute({ type: 'api', name: 'createEnv', target: '/api/v1/environments' })}
        >
          Create environment
        </button>
      );
    },
  };
});

import { PageView } from '../PageView';
// Loaded on demand by the source under test; paid here, at collection
// (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { BUNDLE_PENDING, BundledReadsCtx, type BundledReads } from '../../providers/bundledReads';
import { RouteMetadataSkeleton } from '../../console/ConsoleBootShell';
import { skeletonKindForPath } from '../../console/skeletonKindForPath';

beforeEach(() => {
  authFetchSpy.mockReset();
  authFetchSpy.mockResolvedValue({ ok: true, json: async () => ({ id: 'env_1' }) });
});

describe('PageView — console action runtime', () => {
  it('renders the page and runs a page-level api action through the authenticated runtime', async () => {
    render(<PageView />);

    const btn = await screen.findByTestId('page-api-action');
    fireEvent.click(btn);

    await waitFor(() => expect(authFetchSpy).toHaveBeenCalled());
    expect(String(authFetchSpy.mock.calls[0][0])).toContain('/api/v1/environments');
  });
});

// objectstack#39926 — while the app bundle is still on the wire the page is
// not known yet, and PageView holds the route slot. It holds it with the slot's
// own skeleton for this URL, so the slot keeps one shape from its first
// skeleton frame to the page: never a loader of another shape in between.
describe('PageView — the page still on the wire draws the route slot skeleton (objectstack#39926)', () => {
  const bundleInFlight: BundledReads = {
    item: () => BUNDLE_PENDING,
    viewsFor: () => BUNDLE_PENDING,
    objectsReferencing: () => BUNDLE_PENDING,
  };

  it('draws the page kind, shaped exactly as the route slot draws this URL, and no spinner', () => {
    const { container } = render(
      <BundledReadsCtx.Provider value={bundleInFlight}>
        <PageView />
      </BundledReadsCtx.Provider>,
    );
    const hold = screen.getByTestId('page-loading');
    expect(hold.getAttribute('data-skeleton-kind')).toBe('page');
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(screen.queryByTestId('page-api-action')).toBeNull();

    // The route slot's skeleton for the same URL (the mocked location).
    const slot = render(<RouteMetadataSkeleton kind={skeletonKindForPath('page/home')} />);
    const slotSkeleton = slot.getByTestId('route-metadata-skeleton');
    expect(hold.getAttribute('data-skeleton-kind')).toBe(slotSkeleton.getAttribute('data-skeleton-kind'));
    expect(hold.innerHTML).toBe(slotSkeleton.innerHTML);
  });
});

/**
 * objectstack#47411: the shell records an address in Recent before anything
 * knows whether it exists. The view takes it out again once the list has
 * loaded without it, and only then.
 */
describe('PageView: a page that does not exist leaves Recent (objectstack#47411)', () => {
  const opened = { id: 'page:home', type: 'page', name: 'home' };
  const kept = { id: 'page:other', type: 'page', name: 'other' };

  beforeEach(() => {
    recents.items = [opened, kept];
    recents.remove.mockClear();
  });
  afterEach(() => {
    recents.items = [];
    metadata.current = null;
  });

  const arrive = (status: string) => {
    metadata.current = {
      ...SERVED,
      pages: [],
      getTypeStatus: () => status,
      ensureType: async () => [],
      getItemsByType: () => [],
      getItem: async () => null,
    };
    return render(<PageView />);
  };

  it('the list has loaded without it: the entry is taken out', async () => {
    arrive('ready');
    await waitFor(() => expect(recents.remove).toHaveBeenCalledWith('page:home'));
    expect(recents.remove).toHaveBeenCalledTimes(1);
  });

  it.each(['error', 'loading'])('a list whose status is "%s" keeps the entry', async (status) => {
    const { container } = arrive(status);
    await waitFor(() => expect(container).not.toBeEmptyDOMElement());
    expect(recents.remove).not.toHaveBeenCalled();
  });
});
