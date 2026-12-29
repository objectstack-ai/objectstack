// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41788 — a record route starts its page's first request (the
 * record, its field projection and its data lock) before the route's page
 * list has landed.
 *
 * The route's slot waits for its `object` and `page` buckets and its object
 * scope before `RecordDetailView` mounts, and the page used to send its first
 * request only once mounted: measured under 600 ms of latency it left about
 * 720 ms after the click, behind `GET /meta/page`. `AppContent` now asks the
 * same request through the adapter's `prefetchRecordPage` once the route
 * object's definition is in hand (`useRecordRouteFirstPaint`), and the page's
 * `getRecordPage` takes it when it mounts.
 *
 * The harness is the one `AppContent.packagelessRecordRelated-29552` uses: the
 * REAL `MetadataProvider` under the real `AppContent`, with a client double
 * that records each read, here with the page list held until released. The
 * record view stands in for `RecordDetailView` and draws a marker.
 *
 * Pins:
 *   (a) opened from the object's list, the request goes out while the page
 *       list is still held, before the record view mounts, off the definition
 *       the list held: the page's first request, byte for byte;
 *   (b) opened directly, with the app's bundle in hand: the same, off the
 *       definition the scope reads, and no page list is read at all (the
 *       bundle answers the object's pages, objectstack#42128);
 *   (c) once per open: re-renders, the page list landing and the view
 *       mounting ask nothing again; a second open of the record asks again;
 *   (d) with no definition in hand, it waits for the definition, and asks
 *       once it lands;
 *   (e) objectstack#46990 — leaving a record asks for it no second time while
 *       the way out is still being drawn, so a record opened again draws the
 *       answer of that open, through the REAL adapter;
 *   CONTROLs: an approval request's record route, a list route and an
 *   adapter without `prefetchRecordPage` ask nothing.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { useEffect, useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, type NavigateFunction } from 'react-router-dom';
import { AuthProvider, ActiveOrganizationStorage } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import type { RecordPagePayload, RecordPageRequest } from '@object-ui/types';
// The console's draft bar loads the linter lazily: pay that load while the file
// is collected, never inside a case's timeout (`check:test-source-alias`).
import '@objectstack/lint';
// The metadata admin's tool-binding fields load it lazily too: same reason.
import '@objectstack/metadata-core';
// The expression scope and the metadata admin's CEL authoring load these lazily: same reason.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
// The record view double reads its page through `@object-ui/react`'s hook,
// imported inside its mock factory: pay that load while collecting too.
import '@object-ui/react';

vi.mock('@object-ui/plugin-designer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-designer')>()),
  CreateAppPage: () => null,
  EditAppPage: () => null,
  DashboardDesignPage: () => null,
}));
vi.mock('../../layout/ConsoleLayout', () => ({
  ConsoleLayout: ({ children }: { children?: React.ReactNode }) => <div data-testid="console-layout">{children}</div>,
}));
vi.mock('../../chrome/CommandPalette', () => ({ CommandPalette: () => null }));
vi.mock('../../chrome/KeyboardShortcutsDialog', () => ({ KeyboardShortcutsDialog: () => null }));
vi.mock('../../chrome/OnboardingWalkthrough', () => ({ OnboardingWalkthrough: () => null }));
vi.mock('../../views/ObjectView', async () => {
  const { use } = await import('react');
  return {
    ObjectView: ({ objects }: { objects: Array<{ name: string }> }) => {
      // objectstack#46990 — while set, the list cannot be drawn yet.
      if (viewMount.holdList) use(viewMount.holdList);
      return <div data-testid="object-view">{objects.map((o) => o.name).join(',')}</div>;
    },
  };
});
vi.mock('../../views/RecordDetailView', async () => {
  const { useParams } = await import('react-router-dom');
  const { usePageAssignment } = await import('@object-ui/react');
  const { use, useEffect: useMountEffect, useLayoutEffect, useState: useRecordState } = await import('react');
  function RecordDetailView({ objects }: { objects?: Array<{ name?: string }> }) {
    const params = useParams();
    if (viewMount.holdRecord && params.recordId === viewMount.holdRecord.id) use(viewMount.holdRecord.until);
    // objectstack#42128 — the page the real view picks, through the same hook.
    const { page, loading } = usePageAssignment(params.objectName);
    // objectstack#42128 — what the view's first effect finds already asked.
    useMountEffect(() => {
      viewMount.prefetchesAtFirstEffect ??= viewMount.prefetchCalls();
    }, []);
    // objectstack#46990 — the page's own read, and what it draws of it.
    const [drawn, setDrawn] = useRecordState<unknown>(null);
    useLayoutEffect(() => {
      if (!viewMount.pageRequest) return;
      void dataSourceStub.getRecordPage(String(params.objectName), String(params.recordId), viewMount.pageRequest)
        .then((page) => setDrawn(page?.record?.sent ?? null));
    }, [params.objectName, params.recordId]);
    return (
      <div
        data-testid="record-view"
        data-page={loading ? 'loading' : (page?.name ?? 'none')}
        data-sent={String(drawn)}
        data-objects={(objects ?? []).map((o) => o?.name).join(',')}
      >
        {`${params.objectName}/${params.recordId}`}
      </div>
    );
  }
  return { RecordDetailView };
});
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
  useObjectLabel: () => ({ objectLabel: ({ label }: { label?: string }) => label, objectPluralLabel: () => '' }),
}));

/** What the record view double saw when its first effect ran (objectstack#42128). */
const viewMount = vi.hoisted(() => ({
  prefetchesAtFirstEffect: undefined as number | undefined,
  prefetchCalls: (): number => 0,
  /** While set, the object's list suspends. */
  holdList: null as Promise<void> | null,
  /** While set, the view of this record suspends. */
  holdRecord: null as { id: string; until: Promise<void> } | null,
  /** While set, the record view reads its page with this request and draws the record's `sent`. */
  pageRequest: null as RecordPageRequest | null,
}));

/** The adapter the route hands its views: the record page's two doors, recorded. */
const dataSourceStub = vi.hoisted(() => ({
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
  getRecordPage: (async () => null) as (object: string, id: string, request: RecordPageRequest) => Promise<RecordPagePayload | null>,
  getRecordFieldAccess: async () => null,
  prefetchRecordPage: (() => undefined) as unknown,
}));
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => dataSourceStub,
}));

const actionRunnerStub = { registerHandler: vi.fn(), getContext: () => ({}) };
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useActionRunner: () => ({ execute: vi.fn(), runner: actionRunnerStub }),
  useGlobalUndo: () => {},
  useMutationInvalidationBridge: () => {},
}));

import { AppContent } from '../AppContent';
import { MetadataProvider } from '../../providers/MetadataProvider';

type Doc = { name: string; [key: string]: unknown };

const OBJECTS: Doc[] = [
  {
    name: 'crm_account',
    fields: {
      name: { type: 'text' },
      owner: { type: 'lookup', reference: 'sys_user' },
      parent: { type: 'lookup', reference: 'crm_account' },
    },
  },
  { name: 'crm_contact', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'sys_approval_request', fields: { submitter: { type: 'lookup', reference: 'sys_user' } } },
  { name: 'sys_user', fields: {} },
];
const objectEntry = (name: string) => ({ id: `nav_${name}`, type: 'object', label: name, objectName: name });
/** A console-created app: no `_packageId`. */
const OPS_APP = {
  name: 'ops',
  label: 'Ops',
  navigation: [objectEntry('crm_account'), objectEntry('crm_contact'), objectEntry('sys_approval_request')],
};

/** The record page's first request for `crm_account` under this harness: the page's own bytes. */
const ACCOUNT_FIRST_PAINT = { expand: ['owner', 'parent'], related: [], fieldAccess: true, dataLock: true, readBasis: true };

/** What the server's bundle holds for the app: its navigation's objects and every object pointing at one. */
function serverBundle() {
  const items = new Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>();
  const put = (type: string, docs: Doc[]) => {
    const byName = new Map();
    for (const doc of docs) byName.set(doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } });
    items.set(type, byName);
  };
  put('app', [OPS_APP]);
  put('object', OBJECTS.filter((o) => o.name !== 'sys_user'));
  put('view', []);
  // objectstack#42128 — every page bound to a bundled object, as the server's bundle carries them.
  put('page', server.pages.filter((page) => items.get('object')?.has(String(page.object))));
  put('dashboard', []);
  return items;
}

type Peek = { status: 'ready'; items: ReturnType<typeof serverBundle> } | { status: 'pending'; settled: Promise<unknown> };
const server = {
  calls: [] as string[],
  peek: null as Peek | null,
  /** The environment's pages: the `/meta/page` list. */
  pages: [] as Doc[],
  /** While set, the page list answers once it resolves. */
  holdPages: null as Promise<void> | null,
  /** While set, the object registry answers once it resolves. */
  holdRegistry: null as Promise<void> | null,
};

function makeAdapter() {
  const host: Record<string, unknown> = {
    clearCache: vi.fn(),
    invalidateCache: vi.fn(),
    getObjectSchema(this: { getClient(): any }, name: string) {
      return this.getClient()
        .meta.getItem('object', name)
        .then((res: any) => (res && typeof res === 'object' && 'item' in res ? res.item : res));
    },
    getClient: () => ({
      meta: {
        getItems: (type: string, options?: { packageId?: string; names?: readonly string[] }) => {
          if (options?.names) {
            server.calls.push(`${type}?names=${options.names.join(',')}`);
            const named: any[] = type === 'object' ? OBJECTS.filter((o) => options.names!.includes(o.name)) : [];
            return Promise.resolve({ type, items: structuredClone(named) });
          }
          server.calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          const all: Doc[] = type === 'object' ? OBJECTS : type === 'app' ? [OPS_APP] : type === 'page' ? server.pages : [];
          const hold = type === 'page' ? server.holdPages : type === 'object' ? server.holdRegistry : null;
          return (hold ?? Promise.resolve()).then(() => ({ type, items: structuredClone(all) }));
        },
        getItem: function getItem(type: string, name: string): Promise<unknown> {
          const peek = server.peek;
          // A by-name read waits for a bundle on the wire first (`AppBundleStore.read`).
          if (peek?.status === 'pending') return peek.settled.then(() => getItem(type, name));
          const bundled = peek?.status === 'ready' ? peek.items.get(type)?.get(name) : undefined;
          if (bundled) return Promise.resolve(structuredClone(bundled.envelope));
          server.calls.push(`${type}/${name}`);
          const item = (type === 'object' ? OBJECTS : []).find((o) => o.name === name);
          return item
            ? Promise.resolve({ type, name, item: structuredClone(item) })
            : Promise.reject(Object.assign(new Error('not found'), { httpStatus: 404, code: 'RESOURCE_NOT_FOUND' }));
        },
      },
    }),
  };
  if (server.peek) host.peekAppBundle = () => server.peek;
  return host as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

const USER = 'u_41788';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-41788', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

const nav: { current: NavigateFunction | null } = { current: null };
/** Renders the shown route again, at once: what a metadata answer landing does (`AppContent` reads the store). */
const again: { current: (() => void) | null } = { current: null };
function RouteHost() {
  const [, setCount] = useState(0);
  useEffect(() => {
    again.current = () => setCount((n) => n + 1);
  }, []);
  return <AppContent />;
}
function Navigator() {
  const navigate = useNavigate();
  useEffect(() => {
    nav.current = navigate;
  });
  return null;
}

function boot(url: string) {
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <MemoryRouter initialEntries={[url]}>
          <Navigator />
          <Routes>
            <Route path="/apps/:appName/*" element={<RouteHost />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
}

/** A gate a read waits on, and its release. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const prefetch = vi.fn();

beforeEach(() => {
  server.calls = [];
  server.peek = null;
  server.pages = [];
  server.holdPages = null;
  server.holdRegistry = null;
  prefetch.mockReset();
  dataSourceStub.prefetchRecordPage = prefetch;
  viewMount.prefetchesAtFirstEffect = undefined;
  viewMount.prefetchCalls = () => prefetch.mock.calls.length;
  viewMount.holdList = null;
  viewMount.holdRecord = null;
  viewMount.pageRequest = null;
  dataSourceStub.getRecordPage = async () => null;
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
});

describe('objectstack#41788 — the record route starts the page’s first request before the page list lands', () => {
  it('(a) opened from the list: on the wire while the page list is held, off the definition the list held', async () => {
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account'));
    await settle();
    expect(prefetch).not.toHaveBeenCalled();

    const pages = gate();
    server.holdPages = pages.promise;
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await settle();

    // The page list is still on the wire and the record view is not mounted…
    expect(server.calls).toContain('page');
    expect(screen.queryByTestId('record-view')).toBeNull();
    // …and the page's first request is already out, as the page sends it.
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);

    pages.open();
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_account/r1'));
    await settle();
    // (c) the page list landing and the view mounting ask nothing again.
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('(b) opened directly with the app’s bundle in hand: on the wire, and no page list is read (objectstack#42128)', async () => {
    server.peek = { status: 'ready', items: serverBundle() };
    // A page list that never answers: the route does not wait for it.
    server.holdPages = new Promise<void>(() => undefined);
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(1));
    expect(prefetch).toHaveBeenCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);

    // objectstack#42128 — the bundle holds the object, so it answers the
    // object's pages: the route draws without the page list.
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    await settle();
    expect(server.calls).not.toContain('page');
    expect(prefetch).toHaveBeenCalledTimes(1);
  });

  it('(c) once per open: a second open of the record asks again, a re-render does not', async () => {
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toBeInTheDocument());
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    await settle();
    expect(prefetch).toHaveBeenCalledTimes(1);

    // A query change on the same record re-renders the route, and asks nothing.
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1?tab=details');
    });
    await settle();
    expect(prefetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      nav.current!('/apps/ops/crm_account');
    });
    await settle();
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await settle();
    expect(prefetch).toHaveBeenCalledTimes(2);
    expect(prefetch).toHaveBeenLastCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);
  });

  it('(d) with no definition in hand, it waits for the definition and asks once it lands', async () => {
    const registry = gate();
    server.holdRegistry = registry.promise;
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(server.calls).toContain('object'));
    await settle();
    expect(prefetch).not.toHaveBeenCalled();

    registry.open();
    await waitFor(() => expect(prefetch).toHaveBeenCalledTimes(1));
    expect(prefetch).toHaveBeenCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    await settle();
    expect(prefetch).toHaveBeenCalledTimes(1);
  });
});

describe('objectstack#46990 — a record opened again draws the answer of that open, not one asked while it was left', () => {
  /** The record as the server holds it, and the record page reads it answered, in order. */
  const stored = { sent: 0, answers: [] as number[] };

  beforeEach(() => {
    stored.sent = 0;
    stored.answers = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    const fetch = async (input: RequestInfo | URL) => {
      if (!String(input).endsWith('/page')) return json({ success: true, data: { capabilities: {}, routes: {} } });
      stored.answers.push(stored.sent);
      return json({ success: true, data: { record: { id: 'r1', sent: stored.sent } } });
    };
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://test.local', fetch: fetch as typeof globalThis.fetch, autoReconnect: false });
    prefetch.mockImplementation((object: string, id: string, request: RecordPageRequest) => adapter.prefetchRecordPage(object, id, request));
    dataSourceStub.getRecordPage = (object, id, request) => adapter.getRecordPage(object, id, request);
    viewMount.pageRequest = ACCOUNT_FIRST_PAINT;
  });

  it('(e) the shown record is not asked again while the list is still being drawn; opened again, it is read then', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-sent', '0'));
    await settle();
    expect(stored.answers).toEqual([0]);

    // The reader leaves for the list. The list is not ready to draw, so the
    // record stays on screen, and it renders again when metadata lands.
    const list = gate();
    viewMount.holdList = list.promise;
    await act(async () => {
      nav.current!('/apps/ops/crm_account');
    });
    expect(screen.getByTestId('record-view')).toBeInTheDocument();
    await act(async () => {
      again.current!();
    });
    await settle();

    viewMount.holdList = null;
    await act(async () => {
      list.open();
    });
    await waitFor(() => expect(screen.queryByTestId('record-view')).toBeNull());

    // Somebody else changes the record; the reader opens it again.
    stored.sent = 15;
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).not.toHaveAttribute('data-sent', 'null'));
    expect(screen.getByTestId('record-view')).toHaveAttribute('data-sent', '15');
    expect(stored.answers).toEqual([0, 15]);
  });

  it('(e) nor while another record is being opened from it', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-sent', '0'));
    await settle();
    prefetch.mockClear();

    const pages = gate();
    viewMount.holdRecord = { id: 'r2', until: pages.promise };
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r2');
    });
    expect(screen.getByTestId('record-view')).toHaveTextContent('crm_account/r1');
    await act(async () => {
      again.current!();
    });
    await settle();
    expect(prefetch.mock.calls.map(([, id]) => id)).toEqual(['r2']);

    viewMount.holdRecord = null;
    await act(async () => {
      pages.open();
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_account/r2'));

    // Back on the first record: this open asks it.
    await act(async () => {
      nav.current!(-1);
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_account/r1'));
    expect(prefetch.mock.calls.map(([, id]) => id)).toEqual(['r2', 'r1']);
  });
});

describe('objectstack#41788 — CONTROLs: what the route does not start', () => {
  it('an approval request’s record route asks nothing: its page asks each part through the approvals service', async () => {
    server.peek = { status: 'ready', items: serverBundle() };
    boot('/apps/ops/sys_approval_request/record/q1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    await settle();
    expect(prefetch).not.toHaveBeenCalled();
  });

  it('a list route asks nothing', async () => {
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toBeInTheDocument());
    await settle();
    expect(prefetch).not.toHaveBeenCalled();
  });

  it('an adapter without `prefetchRecordPage` is asked nothing, and the route renders as before', async () => {
    dataSourceStub.prefetchRecordPage = undefined;
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    await settle();
    expect(prefetch).not.toHaveBeenCalled();
  });
});

describe('objectstack#42128 — the record route reads its object’s pages from the app bundle, not the page list', () => {
  /** The account's record page, and a record page of an object outside the bundle. */
  const ACCOUNT_PAGE: Doc = { name: 'account_detail', type: 'record', object: 'crm_account', isDefault: true };
  const USER_PAGE: Doc = { name: 'user_detail', type: 'record', object: 'sys_user', isDefault: true };

  beforeEach(() => {
    server.pages = [ACCOUNT_PAGE, USER_PAGE];
  });

  it('opened from the list: no `/meta/page` read, and the bundled record page is the one drawn', async () => {
    server.peek = { status: 'ready', items: serverBundle() };
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account'));
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-page', 'account_detail'));
    await settle();

    expect(server.calls).not.toContain('page');
    expect(prefetch).toHaveBeenCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);
  });

  it('opened directly while the bundle is on the wire: nothing waits on the page list, and none is read once it lands', async () => {
    let land!: () => void;
    const settled = new Promise<void>((resolve) => {
      land = resolve;
    });
    server.peek = { status: 'pending', settled };
    boot('/apps/ops/crm_account/record/r1');
    await settle();
    expect(server.calls).not.toContain('page');
    expect(screen.queryByTestId('record-view')).toBeNull();

    server.peek = { status: 'ready', items: serverBundle() };
    land();
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-page', 'account_detail'));
    await settle();
    expect(server.calls).not.toContain('page');
  });

  it('CONTROL: a record of an object outside the bundle reads the page list, and draws its page from it', async () => {
    server.peek = { status: 'ready', items: serverBundle() };
    boot('/apps/ops/sys_user/record/u1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-page', 'user_detail'));
    await settle();

    expect(server.calls).toContain('page');
  });

  it('CONTROL: with no app bundle, the page list answers, as before', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-page', 'account_detail'));
    await settle();

    expect(server.calls).toContain('page');
  });
});

describe('objectstack#42128 — an open the bundle answers: the first request leaves before the record view renders, and nothing goes out ahead of it', () => {
  /** The account's record page, declared as a full page, in the bundle. */
  const ACCOUNT_PAGE: Doc = { name: 'account_detail', type: 'record', object: 'crm_account', isDefault: true };

  beforeEach(() => {
    server.pages = [ACCOUNT_PAGE];
    server.peek = { status: 'ready', items: serverBundle() };
  });

  /** Open the account's record from its list, once the list has settled; the reads the open sent. */
  async function openFromList(): Promise<string[]> {
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account'));
    await settle();
    const before = server.calls.length;
    await act(async () => {
      nav.current!('/apps/ops/crm_account/record/r1');
    });
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-page', 'account_detail'));
    await settle();
    return server.calls.slice(before);
  }

  it('the route draws the view in the click’s commit, and the request is already asked when the view’s first effect runs', async () => {
    await openFromList();
    // The route asks it while it renders, not from an effect of its own,
    // which runs only after the whole view below it.
    expect(viewMount.prefetchesAtFirstEffect).toBe(1);
    expect(prefetch).toHaveBeenCalledTimes(1);
    expect(prefetch).toHaveBeenCalledWith('crm_account', 'r1', ACCOUNT_FIRST_PAINT);
  });

  it('the declared page’s lookup target outside the bundle is asked without views: no `/meta/view` list is read, and the target joins the route’s objects', async () => {
    const sent = await openFromList();
    // `crm_account.owner` points at `sys_user`, which the bundle does not hold.
    expect(sent).not.toContain('view');
    expect(server.calls).not.toContain('view');
    await waitFor(() => expect(screen.getByTestId('record-view').getAttribute('data-objects')!.split(',')).toContain('sys_user'));
    expect(server.calls).not.toContain('view');
  });

  it('CONTROL: an object’s list route reads no `/meta/view` list for the same lookup target', async () => {
    boot('/apps/ops/crm_account');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_account'));
    await settle();
    expect(server.calls).not.toContain('view');
  });
});
