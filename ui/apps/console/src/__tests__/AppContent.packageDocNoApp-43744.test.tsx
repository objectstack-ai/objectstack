// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43744 — every package the 「Choose a package」 page offers opens
 * its document, whether or not the package ships an app the reader can open.
 *
 * The docs pages under `/apps/PACKAGE/docs` are children of the app container,
 * which draws a missing-app screen for a segment no app of the reader's
 * answers. So this file mounts them where the console does: app-shell's REAL
 * `AppContent` with this host's REAL `systemRoutes`, beside the `/docs` portal.
 * `../pages/docs-portal.test.tsx` mounts the same pages without the container.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const { WORLD, ADAPTER } = vi.hoisted(() => {
  const WITH_APP = 'com.example.alpha';
  const DOCS_ONLY = 'com.example.manuals';
  const GATED = 'com.example.gated';
  const REASON = 'Only the runbook audience may read this documentation';
  const CONTENT: Record<string, Record<string, string>> = {
    [WITH_APP]: { shared_guide: 'ALPHA SHARED BODY' },
    [DOCS_ONLY]: { shared_guide: 'MANUALS SHARED BODY', manuals_next: 'MANUALS NEXT BODY' },
  };
  const world = {
    apps: [] as unknown[],
    books: [] as unknown[],
    holders: [] as string[],
    reads: [] as Array<string | undefined>,
  };
  /** A rejection shaped like `@objectstack/client`'s on a non-2xx response. */
  const failure = (httpStatus: number, code: string, message: string, details?: unknown) =>
    Object.assign(new Error(message), { httpStatus, code, details });
  const adapter = {
    onConnectionStateChange: () => () => {},
    getConnectionState: () => 'connected',
    getClient: () => ({
      meta: {
        // The lists are pruned to what the reader may read (ADR-0046 §6.7).
        getItems: async (type: string) => {
          if (type === 'book') return world.books;
          if (type !== 'doc') return [];
          return Object.entries(CONTENT).flatMap(([pkg, docs]) =>
            Object.keys(docs).map((name) => ({ name, label: `${pkg} ${name}`, _packageId: pkg })),
          );
        },
        getItem: async (type: string, name: string, options?: { packageId?: string }) => {
          if (type !== 'doc') throw failure(404, 'RESOURCE_NOT_FOUND', 'not found');
          const pkg = options?.packageId;
          world.reads.push(pkg);
          const holders = name === 'shared_guide' ? world.holders : Object.keys(CONTENT).filter((p) => name in CONTENT[p]);
          if (holders.length === 0) throw failure(404, 'RESOURCE_NOT_FOUND', 'not found');
          const holder = pkg ?? (holders.length === 1 ? holders[0] : undefined);
          if (!holder || !holders.includes(holder)) {
            throw failure(409, 'RESOURCE_CONFLICT', `doc "${name}" is ambiguous`, {
              candidates: holders.map((packageId) => ({ kind: 'package', packageId })),
            });
          }
          if (holder === GATED) throw failure(403, 'PERMISSION_DENIED', REASON);
          return { item: { name, content: CONTENT[holder][name] } };
        },
      },
    }),
  };
  return { WORLD: { ...{ WITH_APP, DOCS_ONLY, GATED, REASON }, state: world }, ADAPTER: adapter };
});

// The chrome and the pages this file does not measure are stubbed. Paths go
// through app-shell's own source tree, as in `AppContent.systemHubRoutes.test.tsx`.
vi.mock('../../../../packages/app-shell/src/layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => <div data-testid="console-layout">{children}</div>,
}));
vi.mock('../../../../packages/app-shell/src/chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../../../packages/app-shell/src/chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../../../packages/app-shell/src/chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({
    objectLabel: ({ label }: { label?: string }) => label,
    appLabel: ({ name, label }: { name: string; label?: string }) => label ?? name,
  }),
}));

const authValue = vi.hoisted(() => ({
  user: { id: 'u_1', name: 'Reader', email: 'reader@example.com', role: 'member' },
  getAuthConfig: async () => ({ features: {} }),
  activeOrganization: null,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => authValue,
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('../../../../packages/app-shell/src/providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => ADAPTER,
}));
const refresh = vi.hoisted(() => async () => {});
vi.mock('../../../../packages/app-shell/src/providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: WORLD.state.apps, objects: [], loading: false, ensureType: undefined, error: null, refresh }),
}));

vi.mock('@object-ui/plugin-markdown', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  MarkdownRenderer: ({ schema }: { schema: { content?: string } }) => <div data-testid="doc-content">{schema.content}</div>,
}));

import { DefaultAppContent } from '@object-ui/app-shell';
import { systemRoutes } from '../AppContent';
// `systemRoutes` reaches these through `React.lazy`: their load is paid here,
// at collection, not inside a bounded wait.
import DocsLayout from '../pages/DocsLayout';
import DocsSlug from '../pages/DocsSlug';
import DocPage from '../pages/DocPage';

const { WITH_APP, DOCS_ONLY, GATED, REASON } = WORLD;

function Where() {
  const { pathname, search, hash } = useLocation();
  return <div data-testid="where">{pathname + search + hash}</div>;
}

/** The console's two docs doors, each under the parent `App.tsx` gives it. */
function openAt(entry: string) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Where />
      <Routes>
        <Route path="/docs" element={<DocsLayout />}>
          <Route path=":slug" element={<DocsSlug />} />
          <Route path=":slug/:name" element={<DocPage />} />
        </Route>
        <Route
          path="/apps/:appName/*"
          element={<DefaultAppContent extraRoutes={systemRoutes} extraRoutesNoApp={systemRoutes} />}
        />
      </Routes>
    </MemoryRouter>,
  );
}

async function choose(packageId: string) {
  const list = await screen.findByRole('list', { name: 'Packages that provide this document' });
  fireEvent.click(within(list).getByRole('link', { name: (label) => label.includes(packageId) }));
}
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  WORLD.state.apps = [{ name: 'alpha', label: 'Alpha', _packageId: WITH_APP, navigation: [] }];
  WORLD.state.books = [];
  WORLD.state.holders = [WITH_APP, DOCS_ONLY];
  WORLD.state.reads.length = 0;
});

describe('objectstack#43744 — the package chooser opens the doc of a package with no app', () => {
  it('a package that ships docs and no app opens its document', async () => {
    openAt('/docs/shared_guide#setup');
    await choose(DOCS_ONLY);
    await waitFor(() => expect(screen.getByTestId('doc-content')).toHaveTextContent('MANUALS SHARED BODY'));
    expect(screen.queryByTestId('app-not-available')).not.toBeInTheDocument();
    expect(where()).toBe(`/docs/${DOCS_ONLY}/shared_guide?package=${DOCS_ONLY}#setup`);
  });

  it('so does a package whose app the reader is not served', async () => {
    WORLD.state.apps = [];
    openAt('/docs/shared_guide');
    await choose(WITH_APP);
    await waitFor(() => expect(screen.getByTestId('doc-content')).toHaveTextContent('ALPHA SHARED BODY'));
  });

  it('CONTROL: a package with an app the reader can open opens inside that app', async () => {
    openAt('/docs/shared_guide');
    await choose(WITH_APP);
    await waitFor(() => expect(screen.getByTestId('doc-content')).toHaveTextContent('ALPHA SHARED BODY'));
    expect(screen.getByTestId('console-layout')).toBeInTheDocument();
    expect(where()).toBe(`/apps/${WITH_APP}/docs/${WITH_APP}/shared_guide`);
  });

  it('a package whose doc the reader may not read shows the server\'s refusal', async () => {
    WORLD.state.holders = [WITH_APP, GATED];
    openAt('/docs/shared_guide');
    await choose(GATED);
    expect(await screen.findByRole('heading', { name: 'You do not have access to this documentation' })).toBeInTheDocument();
    expect(screen.getByText(REASON)).toBeInTheDocument();
    // The read names the refused package, and no read follows it by name.
    expect(WORLD.state.reads.slice(-1)).toEqual([GATED]);
  });
});

describe('objectstack#43744 — the address the docs page gives, /docs/PACKAGE/NAME?package=PACKAGE', () => {
  const ADDRESS = `/docs/${DOCS_ONLY}/shared_guide?package=${DOCS_ONLY}`;

  it('opens that package\'s document, asking for it by package only', async () => {
    openAt(ADDRESS);
    await waitFor(() => expect(screen.getByTestId('doc-content')).toHaveTextContent('MANUALS SHARED BODY'));
    expect(WORLD.state.reads).toEqual([DOCS_ONLY]);
    // The next article of the book is the same package's.
    expect(screen.getByTestId('doc-pager')).toHaveTextContent('manuals_next');
  });

  it('reads in the package\'s own book where it authors one, the package kept', async () => {
    WORLD.state.books = [
      { name: 'manuals_book', label: 'Manuals', slug: 'manuals', _packageId: DOCS_ONLY, groups: [{ key: 'all', label: 'All', include: '*' }] },
    ];
    openAt(`${ADDRESS}#setup`);
    expect(await screen.findByTestId('doc-pager')).toBeInTheDocument();
    expect(screen.getByTestId('doc-content')).toHaveTextContent('MANUALS SHARED BODY');
    expect(where()).toBe(`/docs/manuals/shared_guide?package=${DOCS_ONLY}#setup`);
  });

  it('CONTROL: without the package the same name still asks the reader to choose', async () => {
    openAt(`/docs/${DOCS_ONLY}/shared_guide`);
    expect(await screen.findByRole('heading', { name: 'Choose a package' })).toBeInTheDocument();
  });
});
