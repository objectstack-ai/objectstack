// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29552 — a record route with no declared record page, in an app
 * created in the console (its served item names no package), reads the objects
 * that point at the record's object from the app bundle, never the whole
 * object registry.
 *
 * Measured on a production Console (app-crm, a console-created app's
 * `crm_account` record with no declared record page): the registry was
 * 553,397 B of the route's 888,599 B. Its synthesized page reads the registry
 * only to derive its related lists (`deriveRelatedLists`: every object with a
 * `lookup` / `master_detail` field whose `reference` names the record's
 * object), and the server adds every such object to the app's bundle for an
 * object the app's navigation reaches (`inboundRelationObjects`).
 *
 * The harness is the one `AppContent.emptyPackageScope-13046` uses: the REAL
 * `MetadataProvider` under the real `AppContent`, with a client double that
 * records each call as its URL would read. Here it also carries the app bundle
 * the server builds for each app, and answers a bundled object's by-name read
 * from it without a request, as the adapter does (`installBundledItemReads`).
 * The record view stands in for `RecordDetailView`: it draws the related lists
 * the real `deriveRelatedLists` derives from the objects it is handed.
 *
 * Pins:
 *   (a) a package-less app's record route of an object its navigation reaches
 *       reads no object list: the record's object, its lookup target and the
 *       objects that point at it, by name, the bundled ones from the bundle;
 *   (b) CONTROL: the related lists it draws are the set the whole registry
 *       draws today;
 *   (c) while the app's bundle is on the wire the route reads nothing, then
 *       reads by name;
 *   (e) with the bundle in the object list's order, the related lists are
 *       drawn in the order the registry draws them, even when an app's
 *       `requiresObject` names one of the related objects (it lands first);
 *   (d) CONTROLs, the registry as before: an object outside the app's
 *       navigation, no bundle, a bundle that holds no app, and a record drawer
 *       over the route.
 *
 * objectstack#29681 — the last describe pins the same route in a packaged app,
 * read through its package scope; it replaces the CONTROL that pinned that
 * route to the registry.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useParams } from 'react-router-dom';
import { AuthProvider, ActiveOrganizationStorage } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';
import { deriveRelatedLists } from '../../utils/deriveRelatedLists';
import { pruneUnregisteredRecordPageObjects, recordPageChildObjects } from '../../views/recordPageChildObjects';
// The console's draft bar loads the linter lazily: pay that load while the file
// is collected, never inside a case's timeout (`check:test-source-alias`).
import '@objectstack/lint';
// The metadata admin's tool-binding fields load it lazily too: same reason.
import '@objectstack/metadata-core';
// The expression scope and the metadata admin's CEL authoring load these lazily: same reason.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
// objectstack#41809 — the record view double mounts the real discussion hook, whose module
// graph (plugin-detail, collaboration) the first case would otherwise load inside its window.
import '../../views/useRecordDiscussion';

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
vi.mock('../../views/ObjectView', () => ({
  ObjectView: ({ objects }: { objects: Array<{ name: string }> }) => (
    <div data-testid="object-view">{objects.map((o) => o.name).join(',')}</div>
  ),
}));
/** objectstack#29878 — the object names each render of the record view was handed, in order. */
const recordViewRenders = vi.hoisted(() => [] as string[][]);
/** objectstack#33112 — the page mounts the real drawer host over it, as `RecordDetailView` does. */
const pageDrawer = vi.hoisted(() => ({ on: false }));
/** objectstack#41809 — the page mounts the real discussion hook, as `RecordDetailView` does. */
const pageDiscussion = vi.hoisted(() => ({ on: false }));
vi.mock('../../views/RecordDetailView', async () => {
  const { deriveRelatedLists: derive } = await import('../../utils/deriveRelatedLists');
  const { useRecordDiscussion } = await import('../../views/useRecordDiscussion');
  /** The real discussion unit, with the inputs `RecordDetailView` hands it; it draws where its reactions are stored. */
  const Discussion = ({ objectName, recordId }: { objectName?: string; recordId?: string }) => {
    const { reactionStore } = useRecordDiscussion({
      dataSource: { find: async () => ({ data: [] }) },
      objectName,
      recordId,
      verdictObjectName: undefined,
      currentUser: { id: 'u_29552r', name: 'Ada' },
      feedsEnabled: true,
      objects: [],
      t: ((key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key) as never,
      confirmHandler: async () => true,
      authFetch: (async () => new Response('{}')) as typeof fetch,
      mentionRosterFor: async () => [],
      verdictsWanted: false,
    });
    return <div data-testid="reaction-store">{String(reactionStore)}</div>;
  };
  const { RecordPageDrawerHost } = await import('../../views/recordDrawerStack');
  const { useRecordDrawer } = await import('../../views/recordDrawerContext');
  const relatedOf = (objectName: string | undefined, objects: Array<{ name: string }>) => {
    const def = objects.find((o) => o.name === objectName);
    return def ? derive(def as never, objects as never[]).map((r) => `${r.childObject}.${r.referenceField}`) : [];
  };
  /** A related row on the page, opening its record in the page's drawer. */
  const OpenRow = ({ objectName, recordId }: { objectName: string; recordId: string }) => {
    const drawer = useRecordDrawer();
    return <button type="button" data-testid={`open-${objectName}`} onClick={() => drawer?.open(objectName, recordId)} />;
  };
  type Props = { objects: Array<{ name: string }>; objectNameOverride?: string; recordIdOverride?: string; embedded?: boolean };
  function RecordDetailView({ objects, objectNameOverride, recordIdOverride, embedded }: Props) {
    const params = useParams();
    if (embedded) {
      // The drawer's level: the related lists of ITS object, from the objects the page hands it.
      return (
        <div data-testid="record-level" data-level={`${objectNameOverride}/${recordIdOverride}`} data-related={relatedOf(objectNameOverride, objects).join(',')} />
      );
    }
    recordViewRenders.push(objects.map((o) => o.name));
    const page = (
      <>
        <div data-testid="record-view" data-related={relatedOf(params.objectName, objects).join(',')}>
          {objects.map((o) => o.name).join(',')}
        </div>
        {pageDiscussion.on ? <Discussion objectName={params.objectName} recordId={params.recordId} /> : null}
      </>
    );
    if (!pageDrawer.on) return page;
    return (
      <RecordPageDrawerHost
        appName={params.appName}
        objects={objects}
        pageObjectName={params.objectName}
        pageRecordId={params.recordId}
        pageTitle={undefined}
        renderRecord={(level) => (
          <RecordDetailView objects={objects} objectNameOverride={level.objectName} recordIdOverride={level.recordId} embedded />
        )}
      >
        {page}
        <OpenRow objectName="crm_contact" recordId="c1" />
      </RecordPageDrawerHost>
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

const dataSourceStub = {
  onConnectionStateChange: () => () => {},
  getConnectionState: () => 'connected',
};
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
import { MetadataProvider, useMetadata } from '../../providers/MetadataProvider';

type Doc = { name: string; [key: string]: unknown };

const CRM = 'app.crm';
/** In the order the registry lists them (app-crm's: registration order, not the alphabet). */
const OBJECTS: Doc[] = [
  { name: 'crm_account', _packageId: CRM, fields: { owner: { type: 'lookup', reference: 'sys_user' } } },
  { name: 'crm_activity', _packageId: CRM, fields: { what: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'crm_contact', _packageId: CRM, fields: { account: { type: 'lookup', reference: 'crm_account' } } },
  { name: 'crm_lead', _packageId: CRM, fields: { account: { type: 'lookup', reference: 'crm_account' } } },
  {
    name: 'crm_opportunity',
    _packageId: CRM,
    fields: { account: { type: 'master_detail', reference: 'crm_account' }, partner: { type: 'lookup', reference: 'crm_account' } },
  },
  { name: 'crm_campaign', _packageId: CRM, fields: {} },
  { name: 'crm_case', _packageId: 'app.service', fields: { contact: { type: 'lookup', reference: 'crm_contact' } } },
  { name: 'sys_user', _packageId: 'plugin.auth', fields: {} },
];
const objectEntry = (name: string) => ({ id: `nav_${name}`, type: 'object', label: name, objectName: name });

/** The console-created app: no `_packageId`. Its navigation reaches the account and the contact. */
const OPS_APP = { name: 'ops', label: 'Ops', navigation: [objectEntry('crm_account'), { id: 'g', type: 'group', label: 'More', children: [objectEntry('crm_contact')] }] };
/** A console-created app whose account entry requires a related object: that name is asked, and lands, first. */
const REQUIRES_APP = {
  name: 'requires',
  label: 'Requires',
  navigation: [{ ...objectEntry('crm_account'), requiresObject: 'crm_opportunity' }, objectEntry('crm_contact')],
};
/** The packaged app, over the same objects. */
const CRM_APP = { name: 'crm', label: 'CRM', _packageId: CRM, navigation: [objectEntry('crm_account'), objectEntry('crm_contact')] };

/**
 * What the server's bundle holds for an app: its navigation's objects, and
 * every object pointing at one, in the object list's order.
 */
function serverBundle(app: Doc) {
  const reach = ['crm_account', 'crm_contact'];
  const points = (o: Doc) =>
    Object.values((o.fields ?? {}) as Record<string, any>).some((f) => (f.type === 'lookup' || f.type === 'master_detail') && reach.includes(f.reference));
  const members = server.objects.filter((o) => reach.includes(o.name) || points(o));
  const items = new Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>();
  const put = (type: string, docs: Doc[]) => {
    const byName = new Map();
    for (const doc of docs) byName.set(doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } });
    items.set(type, byName);
  };
  put('app', [app]);
  put('object', members);
  put('view', []);
  // objectstack#42128 — every page bound to a bundled object, as the server's bundle carries them.
  put('page', server.pages.filter((page) => members.some((o) => o.name === page.object)));
  put('dashboard', []);
  return items;
}

type Peek = { status: 'none' } | { status: 'pending'; settled: Promise<unknown> } | { status: 'ready'; items: ReturnType<typeof serverBundle> };
const server = {
  calls: [] as string[],
  peek: null as Peek | null,
  objects: OBJECTS,
  apps: [] as Doc[],
  pages: [] as Doc[],
  /** By-name object reads the server answers with this error envelope instead (objectstack#29878). */
  refuse: {} as Record<string, { httpStatus: number; code: string }>,
  /** objectstack#41809 — while set, a `?names=` read answers once it resolves. */
  holdNames: null as Promise<void> | null,
  /** objectstack#46443 — while set, a by-name object read answers once it resolves. */
  holdItems: null as Promise<void> | null,
  /** objectstack#46443 — while set, a `?names=` read fails with this answer (`{}`: no server answered). */
  failNames: null as { httpStatus?: number; code?: string } | null,
  /** objectstack#46443 — the by-name read of this object fails with this server answer. */
  failItem: null as { name: string; httpStatus: number; code: string } | null,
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
          // objectstack#34188 — the `?names=` read answers the asked names it
          // holds and leaves an absent one out, as the list door does.
          if (options?.names) {
            server.calls.push(`${type}?names=${options.names.join(',')}`);
            if (server.failNames) return Promise.reject(Object.assign(new Error('names read failed'), server.failNames));
            // objectstack#41809 — and leaves out a name the caller is refused, as it leaves out an absent one.
            const named: any[] =
              type === 'object' ? server.objects.filter((o: any) => options.names!.includes(o.name) && !server.refuse[o.name]) : [];
            return (server.holdNames ?? Promise.resolve()).then(() => ({ type, items: structuredClone(named) }));
          }
          server.calls.push(options?.packageId ? `${type}?package=${options.packageId}` : type);
          const all: Doc[] =
            type === 'object' ? server.objects : type === 'app' ? server.apps : type === 'page' ? server.pages : [];
          const items = options?.packageId ? all.filter((o) => o._packageId === options.packageId) : all;
          return Promise.resolve({ type, items: structuredClone(items) });
        },
        getItem: function getItem(type: string, name: string): Promise<unknown> {
          // The adapter answers an item the active bundle holds from it, asked of no route.
          const peek = server.peek;
          // objectstack#42128 — and a by-name read waits for a bundle on the wire first
          // (`AppBundleStore.read`), so an item it lands with asks no route either.
          if (peek?.status === 'pending') return peek.settled.then(() => getItem(type, name));
          const bundled = peek?.status === 'ready' ? peek.items.get(type)?.get(name) : undefined;
          if (bundled) return Promise.resolve(structuredClone(bundled.envelope));
          server.calls.push(`${type}/${name}`);
          if (server.holdItems) {
            const held = server.holdItems;
            server.holdItems = null;
            return held.then(() => getItem(type, name));
          }
          const { failItem } = server;
          const refusal = type !== 'object' ? undefined : failItem?.name === name ? { httpStatus: failItem.httpStatus, code: failItem.code } : server.refuse[name];
          if (refusal) return Promise.reject(Object.assign(new Error(refusal.code), refusal));
          const item = (type === 'object' ? server.objects : []).find((o) => o.name === name);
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

const USER = 'u_29552r';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };

function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-29552r', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

/** objectstack#46443 — what a case does to a page already drawn: go to an address, or refresh the metadata. */
const controls = { go: (_to: string) => {}, refresh: async () => {} };
function Controls() {
  const navigate = useNavigate();
  const { refresh } = useMetadata();
  React.useEffect(() => {
    controls.go = (to) => void navigate(to);
    controls.refresh = () => refresh();
  });
  return null;
}

function boot(url: string) {
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={makeAdapter()}>
        <MemoryRouter initialEntries={[url]}>
          <Controls />
          <Routes>
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
}

const objectCalls = () => server.calls.filter((c) => c === 'object' || c.startsWith('object?') || c.startsWith('object/'));
const sorted = (list: readonly string[]) => [...list].sort();
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
/** The related lists the whole registry draws for `objectName` today. */
const registryRelated = (objectName: string) =>
  deriveRelatedLists(server.objects.find((o) => o.name === objectName) as never, server.objects as never[]).map(
    (r) => `${r.childObject}.${r.referenceField}`,
  );
const drawnRelated = () => (screen.getByTestId('record-view').getAttribute('data-related') ?? '').split(',').filter(Boolean);

beforeEach(() => {
  server.calls = [];
  server.objects = OBJECTS;
  server.apps = [OPS_APP, REQUIRES_APP, CRM_APP];
  server.pages = [];
  server.refuse = {};
  server.holdNames = null;
  server.failNames = null;
  server.failItem = null;
  server.holdItems = null;
  recordViewRenders.length = 0;
  pageDrawer.on = false;
  pageDiscussion.on = false;
  server.peek = { status: 'ready', items: serverBundle(OPS_APP) };
  localStorage.clear();
  sessionStorage.clear();
  ActiveOrganizationStorage.clear();
});

afterEach(() => {
  cleanup();
  ActiveOrganizationStorage.clear();
});

describe('a package-less app’s record route with no declared record page reads its related objects from the bundle (objectstack#29552)', () => {
  it('(a) reads no object list: the record object, its lookup target and the objects pointing at it, by name', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_activity'));
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(objectCalls()).not.toContain('object');
    // Every bundled object is answered from the bundle; the lookup target outside it by the
    // presence read that served it (objectstack#35306), with no by-name read.
    // objectstack#41809 — the discussion's reaction object rides the same presence read.
    expect(objectCalls()).toEqual(['object?names=sys_user,sys_comment_reaction']);
    expect(sorted((screen.getByTestId('record-view').textContent ?? '').split(','))).toEqual(
      sorted(['crm_account', 'crm_activity', 'crm_contact', 'crm_lead', 'crm_opportunity', 'sys_user']),
    );
  });

  it('(b) CONTROL: the related lists drawn are the set the whole registry draws today', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_activity'));
    await settle();

    expect(registryRelated('crm_account')).toHaveLength(5);
    expect(sorted(drawnRelated())).toEqual(sorted(registryRelated('crm_account')));
  });

  it('(b) CONTROL: an object reached inside a navigation group, pointed at from another package', async () => {
    boot('/apps/ops/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_case'));
    await settle();

    expect(objectCalls()).not.toContain('object');
    expect(sorted(drawnRelated())).toEqual(sorted(registryRelated('crm_contact')));
  });

  it('(c) while the bundle is on the wire it reads nothing, then reads by name', async () => {
    let land!: () => void;
    const settled = new Promise<void>((resolve) => {
      land = resolve;
    });
    server.peek = { status: 'pending', settled };
    boot('/apps/ops/crm_account/record/r1');
    await settle();
    expect(objectCalls()).toEqual([]);
    expect(screen.queryByTestId('record-view')).toBeNull();

    server.peek = { status: 'ready', items: serverBundle(OPS_APP) };
    land();
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_activity'));
    await settle();
    // objectstack#41809 — the discussion's reaction object rides the same presence read.
    expect(objectCalls()).toEqual(['object?names=sys_user,sys_comment_reaction']);
  });
});

describe('the related lists keep the registry’s order (objectstack#29552)', () => {
  it('(e) with the bundle in the object list’s order, the lists are drawn in the order the registry draws them', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_lead'));
    await settle();

    // objectstack#41409 — discovery order: the children as the registry lists
    // them, each child's FKs in field order, whatever the relationship's type.
    expect(registryRelated('crm_account')).toEqual([
      'crm_activity.what',
      'crm_contact.account',
      'crm_lead.account',
      'crm_opportunity.account',
      'crm_opportunity.partner',
    ]);
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('(e) …even when the app’s `requiresObject` names a related object, which lands first', async () => {
    server.peek = { status: 'ready', items: serverBundle(REQUIRES_APP) };
    boot('/apps/requires/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_lead'));
    await settle();

    expect(objectCalls()).not.toContain('object');
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });
});

describe('CONTROLs: the registry as before (objectstack#29552)', () => {
  it('an object outside the app’s navigation reads the registry', async () => {
    boot('/apps/ops/crm_opportunity/record/o1');
    await waitFor(() => expect(objectCalls()).toContain('object'));
    await settle();
    expect(objectCalls()).toEqual(['object']);
  });

  it('no bundle reads the registry', async () => {
    server.peek = null;
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(objectCalls()).toContain('object'));
    await settle();
    expect(objectCalls()).toEqual(['object']);
  });

  it('a bundle that answered without the app reads the registry', async () => {
    server.peek = { status: 'ready', items: new Map() };
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(objectCalls()).toContain('object'));
    await settle();
    expect(objectCalls()).toEqual(['object']);
  });

  it('a record drawer over the route reads the registry beside it (objectstack#27626)', async () => {
    boot('/apps/ops/crm_account/record/r1?recordId=r2');
    await waitFor(() => expect(objectCalls()).toContain('object'));
  });

});

/**
 * objectstack#29681 — the same route in a PACKAGED app reads its names through
 * the app's package scope: the package list, then by name each name the list
 * does not hold. The CONTROL that pinned this route to the registry
 * ("a packaged app's record route is unchanged") is flipped here.
 *
 * Measured on a production Console (app-crm, `crm_app`, the Initech
 * `crm_account` record, no declared record page): the registry was 561,247 B
 * of the route's 1,584,710 B, with the `/meta/view` list (7,014 B) read beside
 * it.
 */
describe('a packaged app’s record route with no declared record page reads its package scope, not the registry (objectstack#29681)', () => {
  /**
   * An object outside the app's package that points at the account, listed
   * between the package's own objects: saved in the environment, as an object
   * created in Studio is. The bundle holds it; the package list does not.
   */
  const VISIT: Doc = { name: 'ops_visit', _packageId: 'sys_metadata', fields: { account: { type: 'lookup', reference: 'crm_account' } } };
  const WITH_VISIT: Doc[] = [...OBJECTS.slice(0, 2), VISIT, ...OBJECTS.slice(2)];
  const ACCOUNT_PAGE: Doc = {
    name: 'account_detail',
    type: 'record',
    object: 'crm_account',
    kind: 'full',
    regions: [{ name: 'main', components: [{ type: 'record:related_list', properties: { objectName: 'crm_contact' } }] }],
  };

  beforeEach(() => {
    server.objects = WITH_VISIT;
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
  });

  it('reads no object list: by name only the lookup target outside the bundle, and no package list (objectstack#41809)', async () => {
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('ops_visit'));
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(objectCalls()).not.toContain('object');
    // The object of another package is answered from the bundle, asked of no route.
    // objectstack#34244 — the lookup target outside the package in one presence read, which
    // answers it (objectstack#35306).
    // objectstack#41809 — the discussion's reaction object rides the same presence read.
    expect(objectCalls()).toEqual(['object?names=sys_user,sys_comment_reaction']);
  });

  it('draws the registry’s related lists in the registry’s order, the object of another package in its place', async () => {
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('ops_visit'));
    await settle();

    // objectstack#41409 — discovery order, as above.
    expect(registryRelated('crm_account')).toEqual([
      'crm_activity.what',
      'ops_visit.account',
      'crm_contact.account',
      'crm_lead.account',
      'crm_opportunity.account',
      'crm_opportunity.partner',
    ]);
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('an object pointed at only from another package draws that list', async () => {
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_case'));
    await settle();

    expect(objectCalls()).not.toContain('object');
    expect(registryRelated('crm_contact')).toEqual(['crm_case.contact']);
    expect(drawnRelated()).toEqual(registryRelated('crm_contact'));
  });

  it('CONTROL: a declared record page reads the objects it binds, as before', async () => {
    server.pages = [ACCOUNT_PAGE];
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_contact'));
    await settle();

    // objectstack#41809 — the bundle answers the page's objects; no package list.
    expect(objectCalls()).toEqual(['object?names=sys_user']);
    expect(screen.getByTestId('record-view').textContent).not.toContain('ops_visit');
  });

  it('CONTROL: an object outside the app’s navigation reads the registry', async () => {
    boot('/apps/crm/crm_opportunity/record/o1');
    await waitFor(() => expect(objectCalls()).toContain('object'));
    await settle();
    expect(objectCalls()).toEqual(['object']);
  });

  it('CONTROL: no bundle reads the registry', async () => {
    server.peek = null;
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(objectCalls()).toContain('object'));
    await settle();
    expect(objectCalls()).toEqual(['object']);
  });

  it('CONTROL: a record drawer over the route reads the registry beside it (objectstack#27626)', async () => {
    boot('/apps/crm/crm_account/record/r1?recordId=r2');
    await waitFor(() => expect(objectCalls()).toContain('object'));
  });
});

/**
 * objectstack#29878 — the record page draws a record's field-change history
 * (`RecordDetailView`'s `historyEnabled`) only when the objects it is handed
 * hold `sys_audit_log` and the record's object declares
 * `enable.trackHistory`. The registry held it; the record route's scoped read
 * (#29552, #29681) did not, so a packaged or package-less app's record page
 * asked the page payload `fieldChanges: false` and never read the audit rows.
 * The route now asks `sys_audit_log` for a tracked object, through the same
 * scope, and waits for it, so the view's first render holds it.
 * objectstack#41809 — asked in the lookup targets' one presence read, which
 * answers it served, never by name; one that read leaves out (refused or
 * absent) keeps the history off.
 */
describe('a tracked object’s record route asks sys_audit_log (objectstack#29878)', () => {
  const AUDIT: Doc = { name: 'sys_audit_log', _packageId: 'com.objectstack.audit', fields: { actor: { type: 'text' } } };
  const TRACKED: Doc[] = [
    ...OBJECTS.map((o) => (o.name === 'crm_account' ? { ...o, enable: { trackHistory: true } } : o)),
    AUDIT,
  ];
  const firstRender = () => recordViewRenders.find((names) => names.includes('crm_account')) ?? [];
  const drawnObjects = () => (screen.getByTestId('record-view').textContent ?? '').split(',');

  beforeEach(() => {
    server.objects = TRACKED;
    // The bundle is built from the objects the server holds.
    server.peek = { status: 'ready', items: serverBundle(OPS_APP) };
  });

  it('a packaged app: the view’s first render holds sys_audit_log, read in the presence read, no package list (objectstack#41809)', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(firstRender()).toContain('sys_audit_log');
    expect(objectCalls()).not.toContain('object');
    expect(sorted(objectCalls())).toEqual(['object?names=sys_user,sys_audit_log,sys_comment_reaction']);
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('a package-less app: the same, through the names-only scope', async () => {
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(firstRender()).toContain('sys_audit_log');
    expect(objectCalls()).not.toContain('object');
    expect(sorted(objectCalls())).toEqual(sorted(['object?names=sys_user,sys_audit_log,sys_comment_reaction']));
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('CONTROL: an object without trackHistory asks nothing more', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_contact'));
    await settle();

    expect(objectCalls()).not.toContain('object/sys_audit_log');
    expect(drawnObjects()).not.toContain('sys_audit_log');
  });

  it('a refused read keeps history off and the page drawn, with no registry read', async () => {
    server.refuse = { sys_audit_log: { httpStatus: 403, code: 'PERMISSION_DENIED' } };
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(objectCalls()).not.toContain('object/sys_audit_log');
    expect(objectCalls()).not.toContain('object');
    expect(drawnObjects()).not.toContain('sys_audit_log');
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('an absent sys_audit_log (404) keeps history off and the page drawn', async () => {
    server.objects = TRACKED.filter((o) => o.name !== 'sys_audit_log');
    server.peek = { status: 'ready', items: serverBundle(OPS_APP) };
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();

    expect(objectCalls()).not.toContain('object/sys_audit_log');
    expect(objectCalls()).not.toContain('object');
    expect(drawnObjects()).not.toContain('sys_audit_log');
  });

  it('CONTROL: a record drawer over the route still reads the registry, which holds it (objectstack#27626)', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1?recordId=r2');
    await waitFor(() => expect(objectCalls()).toContain('object'));
  });
});

/**
 * A record page an author declared: its feed blocks (`record:discussion`)
 * offer Field Changes only when the objects the record view is handed hold
 * `sys_audit_log`, as the synthesized page's stream does. The declared page's
 * read asked the objects the page binds and their lookup targets alone, so the
 * filter was never offered and the audit rows never read. The route now asks
 * the audit log for a tracked object there too, in the lookup targets' one
 * presence read.
 */
describe('a tracked object’s DECLARED record page asks sys_audit_log too', () => {
  const AUDIT: Doc = { name: 'sys_audit_log', _packageId: 'com.objectstack.audit', fields: { actor: { type: 'text' } } };
  const TRACKED: Doc[] = [
    ...OBJECTS.map((o) => (o.name === 'crm_account' ? { ...o, enable: { trackHistory: true } } : o)),
    AUDIT,
  ];
  const discussionPage = (object: string): Doc => ({
    name: `${object}_detail`,
    type: 'record',
    object,
    kind: 'full',
    regions: [{ name: 'main', components: [{ type: 'record:details' }, { type: 'record:discussion' }] }],
  });
  const drawnObjects = () => (screen.getByTestId('record-view').textContent ?? '').split(',');
  const asked = () => objectCalls().filter((c) => c.includes('sys_audit_log'));

  beforeEach(() => {
    server.objects = TRACKED;
    server.pages = [discussionPage('crm_account'), discussionPage('crm_contact')];
  });

  it.each([
    ['a packaged app', CRM_APP, '/apps/crm/crm_account/record/r1'],
    ['a package-less app', OPS_APP, '/apps/ops/crm_account/record/r1'],
  ])('%s: the view is handed sys_audit_log, from the one presence read, nothing by name', async (_label, app, url) => {
    server.peek = { status: 'ready', items: serverBundle(app) };
    boot(url);
    await waitFor(() => expect(drawnObjects()).toContain('sys_audit_log'));
    await settle();

    expect(asked()).toHaveLength(1);
    expect(asked()[0]).toMatch(/^object\?names=/);
    expect(objectCalls().filter((c) => c.startsWith('object?names='))).toHaveLength(1);
    expect(objectCalls()).not.toContain('object');
  });

  it('with no app bundle: asked beside the lookup targets once the record object lands', async () => {
    server.peek = null;
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(drawnObjects()).toContain('sys_audit_log'));
    await settle();

    expect(sorted(objectCalls())).toEqual(sorted(['object/crm_account', 'object?names=sys_user,sys_audit_log']));
  });

  it('CONTROL: an object without trackHistory asks no audit log', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(drawnObjects()).toContain('crm_contact'));
    await settle();

    expect(asked()).toEqual([]);
    expect(drawnObjects()).not.toContain('sys_audit_log');
  });

  it('a caller who may not read the history: the page is drawn without it, and it is never asked by name', async () => {
    server.refuse = { sys_audit_log: { httpStatus: 403, code: 'PERMISSION_DENIED' } };
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(drawnObjects()).toContain('sys_user'));
    await settle();

    expect(objectCalls()).not.toContain('object/sys_audit_log');
    expect(drawnObjects()).not.toContain('sys_audit_log');
  });

  it('the page does not wait for that answer', async () => {
    let release!: () => void;
    server.holdNames = new Promise<void>((resolve) => (release = resolve));
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(drawnObjects()).toContain('crm_account'));
    expect(drawnObjects()).not.toContain('sys_audit_log');

    act(() => release());
    await waitFor(() => expect(drawnObjects()).toContain('sys_audit_log'));
  });
});

/**
 * objectstack#33112 — a drawer open over a record PAGE draws its level's own
 * related lists. The page's scope holds the objects that point at the page's
 * object (#29552, #29681): the child the drawer opens, never the objects that
 * point at the child. The list's drawer (`?recordId=`) joins the whole
 * registry to the scope for its levels (#27626); the page's drawer keeps its
 * levels in component state, so it joined nothing, and a level lost the
 * child's own related tabs. The page's drawer now reports itself open, and
 * the registry joins the scope the same way, once: no read for a page with no
 * drawer, one for every level the drawer then opens, closed and reopened.
 *
 * Here the page is the account; its drawer opens the contact (a child of the
 * account, in the scope), whose own child `crm_case` is of another package and
 * points at the contact only: outside the account's scope.
 * CONTROLs: the list's drawer draws it, and so does the contact's own page.
 */
describe('a drawer over a record page draws its level’s own related lists (objectstack#33112)', () => {
  beforeEach(() => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    pageDrawer.on = true;
  });
  const registryReads = () => server.calls.filter((c) => c === 'object').length;
  const levelRelated = () => (screen.getByTestId('record-level').getAttribute('data-related') ?? '').split(',').filter(Boolean);

  it('a child level shows the child’s own related lists, the registry read once across opens', async () => {
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await settle();
    // The page alone reads its scope, never the registry.
    expect(objectCalls()).not.toContain('object');
    expect(screen.getByTestId('record-view')).not.toHaveTextContent('crm_case');

    fireEvent.click(screen.getByTestId('open-crm_contact'));
    await waitFor(() => expect(screen.getByTestId('record-level')).toHaveAttribute('data-level', 'crm_contact/c1'));
    await waitFor(() => expect(levelRelated()).toEqual(registryRelated('crm_contact')));
    expect(registryRelated('crm_contact')).toEqual(['crm_case.contact']);
    expect(registryReads()).toBe(1);

    // Closed and opened again: the registry is in hand, and asked no more.
    act(() => fireEvent.click(screen.getByTitle('Close')));
    await waitFor(() => expect(screen.queryByTestId('record-level')).toBeNull());
    fireEvent.click(screen.getByTestId('open-crm_contact'));
    await waitFor(() => expect(levelRelated()).toEqual(['crm_case.contact']));
    await settle();
    expect(registryReads()).toBe(1);
    // The page's own related lists are the registry's, as before.
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('CONTROL: the list’s drawer joins the registry for its levels, as before (objectstack#27626)', async () => {
    boot('/apps/crm/crm_account?recordId=r1');
    await waitFor(() => expect(screen.getByTestId('object-view')).toHaveTextContent('crm_case'));
    expect(registryReads()).toBe(1);
  });

  it('CONTROL: the child’s own page draws the same related lists, from its scope', async () => {
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_case'));
    await settle();
    expect(objectCalls()).not.toContain('object');
    expect(drawnRelated()).toEqual(['crm_case.contact']);
  });
});

/**
 * objectstack#41809 — a synthesized record page read three objects by name on
 * top of its lookup targets' one `?names=` presence read (measured on
 * examples/app-crm, a tracked object's record route): `sys_audit_log` for its
 * field-change history (#29878), `sys_comment_reaction` for its discussion's
 * reaction store (`useRecordDiscussion`), and `sys_user` for its lookup cells.
 * The first two now ride that one read: the route asks them in it beside its
 * lookup targets, a name it answers served is answered with the definition it
 * carried, and the discussion asks its reaction object in the same batched
 * read, which it joins. A name it leaves out (absent or refused alike) is not
 * asked by name: the history stays off and the reactions take the path an
 * absent object takes, as the by-name 404 did.
 */
describe('a synthesized record page’s stream objects ride the route’s one presence read (objectstack#41809)', () => {
  const AUDIT: Doc = { name: 'sys_audit_log', _packageId: 'com.objectstack.audit', fields: { actor: { type: 'text' } } };
  const REACTION: Doc = { name: 'sys_comment_reaction', _packageId: 'com.objectstack.audit', fields: { emoji: { type: 'text' } } };
  const TRACKED: Doc[] = [
    ...OBJECTS.map((o) => (o.name === 'crm_account' ? { ...o, enable: { trackHistory: true } } : o)),
    AUDIT,
    REACTION,
  ];
  const firstRender = () => recordViewRenders.find((names) => names.includes('crm_account')) ?? [];
  const byName = () => objectCalls().filter((c) => c.startsWith('object/'));
  const namesReads = () =>
    objectCalls()
      .filter((c) => c.startsWith('object?names='))
      .map((c) => sorted(c.slice('object?names='.length).split(',')).join(','));

  beforeEach(() => {
    server.objects = TRACKED;
    pageDiscussion.on = true;
  });

  it('a packaged app: one presence read holds the lookup target, the audit log and the reaction object; nothing by name, no package list', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await waitFor(() => expect(screen.getByTestId('reaction-store')).toHaveTextContent('records'));
    await settle();

    expect(firstRender()).toContain('sys_audit_log');
    expect(byName()).toEqual([]);
    expect(namesReads()).toEqual(['sys_audit_log,sys_comment_reaction,sys_user']);
    // objectstack#41809 — the reaction object's presence is asked by name too:
    // the package list is not read for it.
    expect(objectCalls()).toHaveLength(1);
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });

  it('a package-less app: the same, with no list read at all', async () => {
    server.peek = { status: 'ready', items: serverBundle(OPS_APP) };
    boot('/apps/ops/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    await waitFor(() => expect(screen.getByTestId('reaction-store')).toHaveTextContent('records'));
    await settle();

    expect(firstRender()).toContain('sys_audit_log');
    expect(byName()).toEqual([]);
    expect(objectCalls()).toHaveLength(1);
    expect(namesReads()).toEqual(['sys_audit_log,sys_comment_reaction,sys_user']);
  });

  it('an object without trackHistory: the reaction object still rides the read, the audit log is not asked', async () => {
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('reaction-store')).toHaveTextContent('records'));
    await settle();

    expect(byName()).toEqual([]);
    expect(objectCalls().join(' ')).not.toContain('sys_audit_log');
    expect(namesReads()).toEqual(['sys_comment_reaction']);
  });

  it('the discussion mounted while that read is on the wire joins it, and asks nothing by name', async () => {
    let release!: () => void;
    server.holdNames = new Promise<void>((resolve) => (release = resolve));
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    // No trackHistory: the route does not wait for the read, so the view mounts while it is out.
    boot('/apps/crm/crm_contact/record/c1');
    await waitFor(() => expect(screen.getByTestId('reaction-store')).toHaveTextContent('null'));
    await settle();
    expect(byName()).toEqual([]);

    act(() => release());
    await waitFor(() => expect(screen.getByTestId('reaction-store')).toHaveTextContent('records'));
    await settle();
    expect(byName()).toEqual([]);
    expect(namesReads()).toEqual(['sys_comment_reaction']);
  });

  it('refused stream objects are left out of the read: history off, reactions on the absent path, nothing by name', async () => {
    server.refuse = {
      sys_audit_log: { httpStatus: 403, code: 'PERMISSION_DENIED' },
      sys_comment_reaction: { httpStatus: 403, code: 'PERMISSION_DENIED' },
    };
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('sys_user'));
    // No `sys_comment` either: the column path's own read decides, and here it declares no column.
    await waitFor(() => expect(screen.getByTestId('reaction-store')).not.toHaveTextContent('null'));
    await settle();

    expect(byName().filter((c) => c !== 'object/sys_comment')).toEqual([]);
    expect(objectCalls()).not.toContain('object');
    expect((screen.getByTestId('record-view').textContent ?? '').split(',')).not.toContain('sys_audit_log');
    expect(screen.getByTestId('reaction-store')).toHaveTextContent('none');
    expect(drawnRelated()).toEqual(registryRelated('crm_account'));
  });
});

/**
 * objectstack#46443 — a slotted page may list an object that does not point at
 * the record. Nothing asked for it, and the record view leaves out a list whose
 * object it is not handed, so the list was missing with no message.
 */
describe('a record route with a slotted page reads the objects its slots list (objectstack#46443)', () => {
  const related = (objectName: string) => ({ type: 'record:related_list', properties: { objectName } });
  const slotted = (...objectNames: string[]) => ({
    name: 'account_detail', type: 'record', object: 'crm_account', kind: 'slotted', isDefault: true,
    slots: { details: [{ type: 'record:details' }, { type: 'page:section', children: objectNames.map(related) }] },
  });
  const open = async (page: Doc, app = CRM_APP as Doc, url = `/apps/${String(app.name)}/crm_account/record/r1`) => {
    server.pages = [page];
    server.peek = { status: 'ready', items: serverBundle(app) };
    boot(url);
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_activity'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no further request follows
    await settle();
  };

  it('the object is there from the first render, and the slots keep their list', async () => {
    const page = slotted('crm_campaign', 'crm_contact');
    await open(page);
    expect(recordViewRenders[0]).toContain('crm_campaign');
    expect(pruneUnregisteredRecordPageObjects(page, new Set(recordViewRenders[0]))).toBe(page);
    // One presence read carries it, with what the route asks anyway; no list, no by-name read.
    expect(objectCalls()).toEqual(['object?names=sys_user,crm_campaign,sys_comment_reaction']);
  });

  it('a reference rail entry in a slot is read the same way', async () => {
    await open({
      ...slotted(),
      slots: { details: { type: 'record:reference_rail', properties: { entries: [{ objectName: 'crm_campaign' }] } } },
    });
    expect(recordViewRenders[0]).toContain('crm_campaign');
  });

  it('an object this install does not register is asked once, never by name, and its list is left out', async () => {
    const page = slotted('crm_retired', 'crm_campaign');
    await open(page);
    expect(objectCalls()).toEqual(['object?names=sys_user,crm_campaign,crm_retired,sys_comment_reaction']);
    expect(recordPageChildObjects(pruneUnregisteredRecordPageObjects(page, new Set(recordViewRenders[0])))).toEqual(['crm_campaign']);
  });

  it('an object a menu entry requires as well is waited for too', async () => {
    const app: Doc = { ...REQUIRES_APP, navigation: [{ ...objectEntry('crm_account'), requiresObject: 'crm_campaign' }] };
    server.apps = [app];
    await open(slotted('crm_campaign'), app);
    expect(recordViewRenders[0]).toContain('crm_campaign');
  });

  it('what its rows link to is read beside it', async () => {
    server.objects = OBJECTS.map((o) => (o.name === 'crm_campaign' ? { ...o, fields: { partner: { type: 'lookup', reference: 'crm_partner' } } } : o))
      .concat({ name: 'crm_partner', _packageId: 'app.partner', fields: {} });
    await open(slotted('crm_campaign'));
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveTextContent('crm_partner'));
  });

  describe('a page already drawn stays where it is, with what is typed in it', () => {
    const URL = '/apps/crm/crm_account/record/r1';
    /** An entry that does not require its object, so the open palette asks for that object by name. */
    const MENU_APP: Doc = { ...CRM_APP, navigation: [...CRM_APP.navigation, objectEntry('crm_retired')] };
    const RETIRED: Doc = { name: 'crm_retired', _packageId: CRM, fields: {} };
    const FAILED = { httpStatus: 503, code: 'SERVICE_UNAVAILABLE' };
    const drawn = async () => {
      server.apps = [MENU_APP];
      await open(slotted('crm_retired'), MENU_APP);
      return screen.getByTestId('record-view');
    };
    const step = async (run: () => unknown) => {
      await act(async () => { await run(); });
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that the page is not taken away later either
      await act(async () => { await settle(); });
    };

    /** A refresh whose `?names=` read is on the wire for a while; `during` looks at the page then. */
    const refresh = async (during: () => void) => {
      let land!: () => void;
      server.holdNames = new Promise<void>((resolve) => { land = resolve; });
      let refreshed: Promise<void> | undefined;
      await step(() => { refreshed = controls.refresh(); });
      during();
      await step(() => { land(); return refreshed; });
    };

    it('when the palette opens over a list of an object this install does not register', async () => {
      const page = await drawn();
      await step(() => controls.go(`${URL}?palette=1`));
      expect(server.calls).toContain('object/crm_retired');
      expect(screen.getByTestId('record-view')).toBe(page);
    });

    it('when the metadata is refreshed', async () => {
      const page = await drawn();
      await refresh(() => expect(screen.getByTestId('record-view')).toBe(page));
      expect(screen.getByTestId('record-view')).toBe(page);
    });

    it('when the metadata is refreshed after the server failed to say which objects there are', async () => {
      server.failNames = FAILED;
      const page = await drawn();
      server.failNames = null;
      await refresh(() => expect(screen.getByTestId('record-view')).toBe(page));
      expect(screen.getByTestId('record-view')).toBe(page);
    });

    it('when a refresh brings the object, whose list then has it', async () => {
      const page = await drawn();
      server.objects = OBJECTS.concat(RETIRED);
      await refresh(() => expect(screen.getByTestId('record-view')).toBe(page));
      expect(screen.getByTestId('record-view')).toBe(page);
      expect(page).toHaveTextContent('crm_retired');
    });

    it('when a refresh brings the object the palette asked for, before its own read has answered', async () => {
      const page = await drawn();
      await step(() => controls.go(`${URL}?palette=1`));
      server.objects = OBJECTS.concat(RETIRED);
      let land!: () => void;
      server.holdItems = new Promise<void>((resolve) => { land = resolve; });
      let refreshed: Promise<void> | undefined;
      await step(() => { refreshed = controls.refresh(); });
      expect(screen.getByTestId('record-view')).toBe(page);
      await step(() => { land(); return refreshed; });
      expect(screen.getByTestId('record-view')).toBe(page);
      expect(page).toHaveTextContent('crm_retired');
    });
  });

  it('a presence read that fails with no answer from the server does not hold the page', async () => {
    server.failNames = {};
    await open(slotted('crm_campaign'));
    expect(recordViewRenders[0]).not.toContain('crm_campaign');
  });

  describe('opened with the palette in its address, which asks for a listed object by name', () => {
    const paletteOver = (objectName: string) => {
      const app: Doc = { ...CRM_APP, navigation: [...CRM_APP.navigation, objectEntry(objectName)] };
      server.apps = [app];
      return () => open(slotted(objectName), app, '/apps/crm/crm_account/record/r1?palette=1');
    };

    it('it is drawn without the list of an object this install does not register', async () => {
      await paletteOver('crm_retired')();
      expect(recordViewRenders[0]).not.toContain('crm_retired');
    });

    it('a by-name read that fails does not hold it', async () => {
      server.failItem = { name: 'crm_campaign', httpStatus: 503, code: 'SERVICE_UNAVAILABLE' };
      await paletteOver('crm_campaign')();
      expect(server.calls).toContain('object/crm_campaign');
      expect(screen.getByTestId('record-view')).toBeInTheDocument();
    });

    it('it is not drawn before the object it lists is there', async () => {
      let land!: () => void;
      server.holdItems = new Promise<void>((resolve) => { land = resolve; });
      const opened = paletteOver('crm_campaign')();
      await waitFor(() => expect(objectCalls().some((c) => c.startsWith('object?names='))).toBe(true));
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is drawn before the read answers
      await act(async () => { await settle(); });
      expect(screen.queryByTestId('record-view')).toBeNull();
      land();
      await opened;
      expect(recordViewRenders[0]).toContain('crm_campaign');
    });
  });

  it('CONTROL: a slotted page that lists only what points at the record asks nothing more', async () => {
    await open(slotted('crm_contact'));
    expect(objectCalls()).toEqual(['object?names=sys_user,sys_comment_reaction']);
  });
});

/**
 * objectstack#46457 — HotCRM's contract: its one page is a print page, which
 * the record never opens on, and other packages contribute lists to it. Release
 * 19.0.0 read only what the print page binds at 768 px and wider, so those
 * lists were missing until a phone's width had read their objects
 * (`declaredRecordPage`, corrected by objectstack#43602).
 */
describe('the first record of a session shows the related lists other packages contribute, at every width (objectstack#46457)', () => {
  const DESKTOP = window.innerWidth;
  const widthListeners = new Set<() => void>();
  const setWidth = (width: number) => {
    window.innerWidth = width;
    widthListeners.forEach((listener) => listener());
  };
  beforeEach(() => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener: (_type: string, listener: () => void) => widthListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => widthListeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
    }));
    server.objects = OBJECTS.concat(
      { name: 'fin_invoice', _packageId: 'app.finance', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
      { name: 'fin_payment', _packageId: 'app.finance', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
    );
    server.pages = [{
      name: 'account_print', type: 'record', object: 'crm_account', kind: 'full', _packageId: CRM, print: { paperSize: 'A4' },
      regions: [{ name: 'main', components: [{ type: 'record:related_list', properties: { objectName: 'crm_contact' } }] }],
    }];
    server.peek = { status: 'ready', items: serverBundle(CRM_APP) };
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    widthListeners.clear();
    window.innerWidth = DESKTOP;
  });

  it.each([['a desktop', 1500], ['a phone', 390]])('on %s (%i px), from the first render', async (_label, width) => {
    window.innerWidth = width;
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    expect(recordViewRenders[0]).toEqual(expect.arrayContaining(['fin_invoice', 'fin_payment']));
    expect(sorted(drawnRelated())).toEqual(sorted(registryRelated('crm_account')));
  });

  it('and a window made narrow and wide again shows the same lists', async () => {
    window.innerWidth = 1500;
    boot('/apps/crm/crm_account/record/r1');
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    const first = drawnRelated();
    expect(first).toContain('fin_invoice.account');
    act(() => setWidth(600));
    act(() => setWidth(1500));
    await waitFor(() => expect(screen.getByTestId('record-view')).toBeInTheDocument());
    expect(drawnRelated()).toEqual(first);
  });
});
