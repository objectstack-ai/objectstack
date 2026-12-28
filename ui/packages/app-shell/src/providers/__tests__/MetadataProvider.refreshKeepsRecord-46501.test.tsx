// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46501 — the refresh signal keeps an open record on the screen.
 *
 * A publish, a save in Studio or an install announces itself with
 * `emitMetadataRefresh()`. `MetadataProvider` then empties the adapter's app
 * bundle and asks everything again. While the new bundle was on the wire, the
 * record route no longer knew which objects point at its record, nor the views
 * and pages of an object outside the bundle, so it went back to its skeleton:
 * the page was mounted again, without what was typed in it.
 *
 * What runs: a REAL `ObjectStackAdapter`, so the real bundle store behind the
 * real client, over a `fetch` that serves one app's bundle and every other
 * door; the real `MetadataProvider` and `AppContent`; the inbox's own
 * `InboxEmbeddedRecord`. The record view is a stand-in that draws a text field
 * and the objects that point at its record, so what is typed is lost exactly
 * when the view is taken down: the stand-in counts that. The page is looked at
 * outside `act`, which would show the last of several states alone. After the signal the new bundle is held while
 * every other answer lands, and the page is looked at then, and again once the
 * bundle has landed.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { ActiveOrganizationStorage, AuthProvider } from '@object-ui/auth';
import type { AuthClient, AuthOrganization } from '@object-ui/auth';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
// Pay the console's lazy loads at collection, never inside a case (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';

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
const view = vi.hoisted(() => ({ takenDown: 0 }));
vi.mock('../../views/RecordDetailView', () => ({
  RecordDetailView: function RecordDetailView({ objects, objectNameOverride }: { objects: Doc[]; objectNameOverride?: string }) {
    React.useEffect(() => () => { view.takenDown += 1; }, []);
    const { objectName = objectNameOverride } = useParams();
    const points = (o: Doc) => Object.values(o.fields ?? {}).some((f: any) => f.reference === objectName);
    return (
      <div data-testid="record-view" data-lists={objects.filter(points).map((o) => o.name).join(',')}>
        <input aria-label="subject" />
      </div>
    );
  },
}));

vi.mock('../../views/ObjectView', () => ({ ObjectView: () => <div data-testid="object-list" /> }));

const connected = vi.hoisted(() => ({ adapter: null as unknown }));
vi.mock('../AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => connected.adapter,
}));

import { AppContent } from '../../console/AppContent';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { InboxEmbeddedRecord } from '../../views/inbox/InboxPageDetail';
import { MetadataProvider } from '../MetadataProvider';

type Doc = { name: string; [key: string]: any };

const CRM = 'app.crm';
const pointsAt = (reference: string) => ({ parent: { type: 'lookup', reference } });
const objectEntry = (objectName: string) => ({ id: `nav_${objectName}`, type: 'object', label: objectName, objectName });
const section = (...objectNames: string[]) => ({
  type: 'page:section',
  children: objectNames.map((objectName) => ({ type: 'record:related_list', properties: { objectName } })),
});

const APPS: Doc[] = [
  { name: 'crm', label: 'CRM', _packageId: CRM, navigation: ['crm_account', 'crm_ticket', 'crm_order', 'crm_deal', 'crm_visit'].map(objectEntry) },
  // The server has no bundle for it (its route answers 404).
  { name: 'plain', label: 'Plain', navigation: [objectEntry('crm_account')] },
];
const OBJECTS: Doc[] = [
  { name: 'crm_account', _packageId: CRM, fields: { owner: { type: 'lookup', reference: 'sys_user' } } },
  { name: 'crm_contact', _packageId: CRM, fields: pointsAt('crm_account') },
  { name: 'crm_ticket', _packageId: CRM, fields: {} },
  { name: 'crm_reply', _packageId: CRM, fields: pointsAt('crm_ticket') },
  { name: 'crm_order', _packageId: CRM, enable: { trackHistory: true }, fields: {} },
  { name: 'crm_line', _packageId: CRM, fields: pointsAt('crm_order') },
  // Both name an object this reader is not served.
  { name: 'crm_deal', _packageId: CRM, relatedLists: ['*', 'sys_task'], fields: {} },
  { name: 'crm_quote', _packageId: CRM, fields: pointsAt('crm_deal') },
  { name: 'crm_visit', _packageId: CRM, fields: {} },
  { name: 'crm_step', _packageId: CRM, fields: pointsAt('crm_visit') },
  // Another app's: outside the bundle.
  { name: 'fin_invoice', _packageId: 'app.fin', fields: {} },
  { name: 'fin_payment', _packageId: 'app.fin', fields: pointsAt('fin_invoice') },
  { name: 'fin_claim', _packageId: 'app.fin', fields: {} },
  { name: 'fin_reply', _packageId: 'app.fin', fields: pointsAt('fin_claim') },
  // Keeps its authored page in the inbox.
  { name: 'sys_approval_request', _packageId: 'plugin.approvals', fields: {} },
  { name: 'sys_approval_step', _packageId: 'plugin.approvals', fields: pointsAt('sys_approval_request') },
  // Listed by the ticket's page, and pointing at nothing (objectstack#46443).
  { name: 'sys_note', _packageId: 'plugin.notes', fields: {} },
  { name: 'sys_user', _packageId: 'plugin.auth', fields: {} },
  { name: 'sys_audit_log', _packageId: 'plugin.audit', fields: {} },
];
const BUNDLED = ['crm_account', 'crm_contact', 'crm_ticket', 'crm_reply', 'crm_order', 'crm_line', 'crm_deal', 'crm_quote', 'crm_visit', 'crm_step', 'crm_call'];
const PAGES: Doc[] = [
  { name: 'ticket_page', type: 'record', object: 'crm_ticket', kind: 'slotted', isDefault: true, slots: { details: [{ type: 'record:details' }, section('crm_reply', 'sys_note')] } },
  { name: 'visit_page', type: 'record', object: 'crm_visit', isDefault: true, regions: [{ name: 'main', components: [section('crm_step', 'sys_unserved')] }] },
  { name: 'claim_page', type: 'record', object: 'fin_claim', isDefault: true, regions: [{ name: 'main', components: [section('fin_reply', 'sys_unserved')] }] },
  { name: 'request_page', type: 'record', object: 'sys_approval_request', isDefault: true, regions: [{ name: 'main', components: [section('sys_approval_step')] }] },
];

const server = {
  objects: OBJECTS,
  calls: [] as string[],
  /** While set, the bundle's answer waits for it. */
  bundleHeld: null as Promise<void> | null,
  /** The answers to these requests (as `calls` has them) wait for their promise. */
  held: new Map<string, Promise<void>>(),
  /** Requests that are not held, and have not answered yet. */
  landing: 0,
  /** These requests answer a 503. */
  failing: new Set<string>(),
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json(200, { success: true, data });
const envelope = (type: string) => (doc: Doc) => ({ type, name: doc.name, item: doc });
const notFound = () => json(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'not found' } });

function answer(url: URL): Response {
  const [type = '', name, door] = url.pathname.replace('/api/v1/meta/', '').split('/').map(decodeURIComponent);
  const all = ({ app: APPS, object: server.objects, page: PAGES } as Record<string, Doc[]>)[type] ?? [];
  if (name === undefined) {
    const names = url.searchParams.get('names')?.split(',');
    const object = url.searchParams.get('object');
    return ok({ type, items: all.filter((doc) => (!names || names.includes(doc.name)) && (!object || doc.object === object)) });
  }
  if (door === 'references') {
    const references = server.objects
      .filter((o) => Object.values(o.fields).some((f: any) => f.reference === name))
      .map((o) => ({ type: 'object', name: o.name, path: 'fields.parent.reference', kind: 'object reference' }));
    return ok({ references });
  }
  if (door === 'bundle') {
    if (name !== 'crm') return notFound();
    const objects = server.objects.filter((o) => BUNDLED.includes(o.name));
    const pages = PAGES.filter((p) => BUNDLED.includes(p.object));
    const bundle = ok({ app: envelope('app')(APPS[0]!), objects: objects.map(envelope('object')), views: [], pages: pages.map(envelope('page')), dashboards: [] });
    // Without a validator the bundle is read as `no-store`, and not kept.
    bundle.headers.set('ETag', `"${objects.length}"`);
    return bundle;
  }
  const doc = all.find((d) => d.name === name);
  return doc ? ok(envelope(type)(doc)) : notFound();
}

let origins = 0;
function makeAdapter(): ObjectStackAdapter {
  // A fresh origin for each: the adapter shares discovery per base URL.
  return new ObjectStackAdapter({
    baseUrl: `http://refresh-keeps-record-${(origins += 1)}.test`,
    autoReconnect: false,
    fetch: (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith('/discovery')) return ok({});
      if (!url.pathname.startsWith('/api/v1/meta/')) return notFound();
      const call = decodeURIComponent(url.pathname.replace('/api/v1/meta/', '') + url.search);
      server.calls.push(call);
      if (url.pathname.endsWith('/bundle')) await server.bundleHeld;
      await server.held.get(call);
      server.landing += 1;
      // No two answers land together, as on a network.
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- the delay of the server that this stands in for
      await new Promise((resolve) => setTimeout(resolve, (server.calls.length % 5) + 1));
      server.landing -= 1;
      return server.failing.has(call) ? json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'busy' } }) : answer(url);
    }) as typeof fetch,
  });
}

const USER = 'u_46501';
const ORG: AuthOrganization = { id: 'org_a', name: 'Org A', slug: 'a' };
function authClient(): AuthClient {
  return {
    getSession: vi.fn(async () => ({
      user: { id: USER, name: 'Ada', email: 'ada@test.com', role: 'admin', positions: ['admin'] },
      session: { token: 'tok-46501', activeOrganizationId: ORG.id },
    })),
    signOut: vi.fn(async () => undefined),
    getConfig: vi.fn(async () => ({ features: {} })),
    listOrganizations: vi.fn(async () => [ORG]),
    getActiveOrganization: vi.fn(async () => ORG),
    setActiveOrganization: vi.fn(async () => ORG),
    getActiveMember: vi.fn(async () => ({ id: 'm1', organizationId: ORG.id, userId: USER, role: 'owner' })),
  } as unknown as AuthClient;
}

/** The inbox's right pane, in the app the URL names. */
function InboxPane() {
  const { object = '' } = useParams();
  return <InboxEmbeddedRecord objectName={object} recordId="r1" dataSource={null} />;
}

let go: (url: string) => void;
function Navigator() {
  const navigate = useNavigate();
  React.useEffect(() => { go = navigate; }, [navigate]);
  return null;
}

/** Lets everything that is not held land, outside `act`, so that every state in between is drawn. */
async function settle() {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  env.IS_REACT_ACT_ENVIRONMENT = false;
  // An answer may ask the next thing: at rest is a while in which nothing was on the wire.
  for (let quiet = 0; quiet < 4; quiet = server.landing > 0 ? 0 : quiet + 1) {
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing more is asked in this time
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  env.IS_REACT_ACT_ENVIRONMENT = true;
}

async function open(url: string) {
  const adapter = makeAdapter();
  connected.adapter = adapter;
  // The console root enters the app the address names before the shell renders.
  void adapter.loadAppBundle(url.split('/')[2]!);
  render(
    <AuthProvider authUrl="/api/auth" client={authClient()}>
      <MetadataProvider adapter={adapter}>
        <MemoryRouter initialEntries={[url]}>
          <Navigator />
          <Routes>
            <Route path="/inbox/:appName/:object" element={<InboxPane />} />
            <Route path="/apps/:appName/*" element={<AppContent />} />
          </Routes>
        </MemoryRouter>
      </MetadataProvider>
    </AuthProvider>,
  );
  const page = await screen.findByTestId('record-view');
  await settle();
  expect(screen.getByTestId('record-view')).toBe(page);
  view.takenDown = 0;
  fireEvent.change(screen.getByLabelText('subject'), { target: { value: 'typed, not saved' } });
  return page;
}

/** Sends the signal and holds the new bundle, while every other answer lands; the function returned lets it land. */
async function signal() {
  let land!: () => void;
  server.bundleHeld = new Promise<void>((resolve) => { land = resolve; });
  server.calls = [];
  act(() => emitMetadataRefresh());
  await settle();
  return async () => {
    server.bundleHeld = null;
    land();
    await settle();
  };
}

function expectKept(page: HTMLElement) {
  expect(view.takenDown).toBe(0);
  expect(screen.queryByTestId('record-view')).toBe(page);
  expect(screen.getByLabelText('subject')).toHaveValue('typed, not saved');
}

beforeEach(() => {
  server.objects = OBJECTS;
  server.calls = [];
  server.bundleHeld = null;
  server.held.clear();
  server.failing.clear();
  server.landing = 0;
  sessionStorage.clear();
  localStorage.clear();
  ActiveOrganizationStorage.clear();
});
afterEach(cleanup);

describe('the refresh signal keeps an open record on the screen (objectstack#46501)', () => {
  it.each([
    ['a record without a page of its own', '/apps/crm/crm_account/record/r1', 'crm_contact'],
    ['a record with a slotted page', '/apps/crm/crm_ticket/record/r1', 'crm_reply'],
    ['a record whose object keeps a history', '/apps/crm/crm_order/record/r1', 'crm_line'],
    ['a record whose lists name an object this reader is not served', '/apps/crm/crm_deal/record/r1', 'crm_quote'],
    ['a record whose own page lists such an object', '/apps/crm/crm_visit/record/r1', 'crm_step'],
    ['a record of another app', '/apps/crm/fin_invoice/record/r1', 'fin_payment'],
    ['a record of another app whose own page lists such an object', '/apps/crm/fin_claim/record/r1', 'fin_reply'],
    ['a record in an app that has no bundle', '/apps/plain/crm_account/record/r1', 'crm_contact'],
    ['a record of this app, open in the inbox', '/inbox/crm/crm_ticket', 'crm_reply'],
    ['a record of another app, open in the inbox', '/inbox/crm/fin_invoice', 'fin_payment'],
    ['an approval request, open in the inbox with its page', '/inbox/crm/sys_approval_request', 'sys_approval_step'],
  ])('%s', async (_what, url, list) => {
    const page = await open(url);
    expect(page).toHaveAttribute('data-lists', list);
    // Twice: what the first answer to the signal left behind is read by the second.
    for (let sent = 0; sent < 2; sent += 1) {
      const land = await signal();
      expect(server.calls.some((call) => call.endsWith('/bundle'))).toBe(true);
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', list);
      await land();
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', list);
    }
  });

  it.each([
    ['the app’s own', '/apps/crm/crm_account/record/r1', { name: 'crm_call', _packageId: CRM, fields: pointsAt('crm_account') }, 'crm_contact,crm_call'],
    ['another app’s, in the inbox', '/inbox/crm/fin_invoice', { name: 'fin_refund', _packageId: 'app.fin', fields: pointsAt('fin_invoice') }, 'fin_payment,fin_refund'],
  ])('the related lists follow the new answer once it lands: %s', async (_what, url, added, lists) => {
    const page = await open(url);
    server.objects = [...OBJECTS, added];
    const land = await signal();
    expectKept(page);
    await land();
    expectKept(page);
    expect(page).toHaveAttribute('data-lists', lists);
  });

  describe('an object that a publish made point at another app’s record', () => {
    const URL = '/apps/crm/fin_invoice/record/r1';
    const REFUND: Doc = { name: 'fin_refund', _packageId: 'app.fin', fields: pointsAt('fin_invoice') };

    it('is listed when its views cannot be read, and the page stays', async () => {
      const page = await open(URL);
      server.objects = [...OBJECTS, REFUND];
      server.failing.add('view?object=fin_refund');
      await (await signal())();
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', 'fin_payment,fin_refund');
    });

    it('is waited for while its views are on the wire, over a second signal too', async () => {
      const page = await open(URL);
      server.objects = [...OBJECTS, REFUND];
      let views!: () => void;
      server.held.set('view?object=fin_refund', new Promise<void>((resolve) => { views = resolve; }));
      await (await signal())();
      await (await signal())();
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', 'fin_payment');
      views();
      await settle();
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', 'fin_payment,fin_refund');
    });

    /** A signal after which `count` objects point at the record; what it asked for their views. */
    const publish = async (page: HTMLElement, count: number) => {
      const added = Array.from({ length: count }, (_, i) => ({ ...REFUND, name: `fin_refund_${i}` }));
      server.objects = [...OBJECTS, ...added];
      const land = await signal();
      const asked = server.calls.filter((call) => call === 'view' || call.startsWith('view?object=fin_refund'));
      await land();
      expectKept(page);
      expect(page).toHaveAttribute('data-lists', ['fin_payment', ...added.map((o) => o.name)].join(','));
      return asked;
    };

    it('comes with many others: one read of the view list, not one for each', async () => {
      expect(await publish(await open(URL), 15)).toEqual(['view']);
    });

    it('comes with fewer: each by itself, not the whole view list', async () => {
      const asked = await publish(await open(URL), 14);
      expect(asked).toHaveLength(14);
      expect(asked).not.toContain('view');
    });

    it('the page stays when the view list that was read for it cannot be read again', async () => {
      const page = await open(URL);
      await publish(page, 15);
      server.failing.add('view');
      const land = await signal();
      expect(server.calls).toContain('view');
      expectKept(page);
      await land();
      expectKept(page);
    });
  });

  it('an object that was not installed, and cannot be read once it is, is reported as a failed read, not as missing', async () => {
    await open('/apps/crm/crm_account/record/r1');
    act(() => go('/apps/crm/sys_unserved/record/r1'));
    await settle();
    expect(screen.queryByTestId('route-object-read-failed')).toBeNull();
    server.objects = [...OBJECTS, { name: 'sys_unserved', _packageId: 'app.new', fields: {} }];
    server.failing.add('object/sys_unserved');
    server.failing.add('object?names=sys_unserved');
    await (await signal())();
    expect(screen.getByTestId('route-object-read-failed')).toBeInTheDocument();
  });

  it('an app whose views could not be listed: a list in the next app waits for its bundle', async () => {
    // Not by the object, nor from the list.
    server.failing.add('view?object=crm_account').add('view');
    await open('/apps/plain/crm_account/record/r1');
    expect(server.calls).toContain('view');
    let land!: () => void;
    server.bundleHeld = new Promise<void>((resolve) => { land = resolve; });
    act(() => go('/apps/crm/crm_account'));
    await settle();
    expect(server.calls).toContain('app/crm/bundle');
    expect(screen.queryByTestId('object-list')).toBeNull();
    land();
    expect(await screen.findByTestId('object-list')).toBeInTheDocument();
  });

  it('CONTROL: another app’s record, opened while the new bundle is on the wire, waits for it', async () => {
    await open('/apps/crm/crm_account/record/r1');
    const land = await signal();
    server.calls = [];
    act(() => go('/apps/crm/fin_invoice/record/r1'));
    await settle();
    expect(screen.queryByTestId('record-view')).toBeNull();
    expect(server.calls).toEqual([]);
    await land();
    await waitFor(() => expect(screen.getByTestId('record-view')).toHaveAttribute('data-lists', 'fin_payment'));
  });
});
