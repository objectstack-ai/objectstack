// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42692 — what a record embedded in the inbox draws with is read
 * by object, never from the whole `/meta/object`, `/meta/page` or `/meta/view`
 * list, and nothing that showed is lost.
 *
 * The double serves an app's bundle (the "Desk" app, whose navigation opens
 * `desk_case`) and every door, recording each request. The registry is in an
 * order that is not alphabetical, because a record page draws its related lists
 * in the registry's order and the reference door answers by name.
 *
 *   - a record of the current app is answered from its bundle;
 *   - a record of another app, and one of an object no app lists, are answered
 *     by the reference door and one `?names=` read: every object pointing at
 *     the record, in the registry's order, with its views; one the caller may
 *     not read is never asked by name;
 *   - a server or an adapter that cannot answer, a failed read and a draft
 *     preview read the whole list, and the same objects are there;
 *   - a refresh never empties what is drawn; an organization switch forgets it.
 */

import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { I18nProvider } from '@object-ui/i18n';

const authState: { activeOrganization: { id: string } | null; user: { id: string } | null } = {
  activeOrganization: { id: 'org_a' },
  user: { id: 'u1' },
};
vi.mock('@object-ui/auth', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAuth: () => authState };
});

const previewList = vi.hoisted(() => ({ calls: [] as string[], serve: (_type: string): unknown[] => [] }));
vi.mock('../../views/metadata-admin/metadataClientFactory', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createConsoleMetadataClient: () => ({
    list: async (type: string) => {
      previewList.calls.push(type);
      return previewList.serve(type);
    },
    get: async () => null,
  }),
}));

const drawn = vi.hoisted(() => ({ objects: [] as Array<{ name: string }>, first: null as string[] | null }));
vi.mock('../../views/RecordDetailView', () => ({
  RecordDetailView: (props: { objects: Array<{ name: string }>; objectNameOverride: string }) => {
    drawn.objects = props.objects;
    drawn.first ??= props.objects.map((o) => o.name);
    return <div data-testid="record-stub">{props.objectNameOverride}</div>;
  },
}));

vi.mock('../../views/lazyDetailSurfaces', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  LazyRelatedList: (props: { api: string }) => <div data-testid="child-table">{props.api}</div>,
}));

// Pay the source's dynamic imports at collection, never inside a case's
// clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { MetadataProvider, useMetadata } from '../MetadataProvider';
import { PreviewModeProvider } from '../../preview/PreviewModeContext';
import { AdapterCtx } from '@object-ui/react';
import { useLinkTargets, useObjectsReferencing, useStartEmbeddedRecordReads } from '../../console/appObjectScope';
import { SubmittedChildTables, useSubmittedRecord } from '../../views/approval-decision/SubmittedRecord';
import { InboxEmbeddedRecord } from '../../views/inbox/InboxPageDetail';

type Doc = { name: string; [key: string]: any };

const pointsAt = (reference: string, type = 'lookup') => ({ parent: { type, reference } });
/** The registry, in its own order: `zeta` before `alpha`. */
const OBJECTS: Doc[] = [
  { name: 'desk_reply', fields: pointsAt('desk_case', 'master_detail') },
  { name: 'desk_case', fields: { title: { type: 'text' } } },
  { name: 'sales_zeta', fields: pointsAt('sales_deal') },
  { name: 'sales_deal', fields: { title: { type: 'text' }, parent: { type: 'lookup', reference: 'sales_deal' } }, relatedLists: ['*', 'sys_task'] },
  { name: 'sales_secret', fields: pointsAt('sales_deal') },
  { name: 'sales_alpha', fields: { ...pointsAt('sales_deal', 'master_detail'), item: { type: 'lookup', reference: 'sales_item' } } },
  { name: 'sales_item', fields: { title: { type: 'text' } } },
  { name: 'lone_line', fields: pointsAt('lone_order', 'master_detail') },
  { name: 'lone_order', fields: { title: { type: 'text' } } },
  { name: 'unrelated', fields: { title: { type: 'text' } } },
  { name: 'sys_task', fields: { object_name: { type: 'text' }, record_id: { type: 'text', referenceVia: 'object_name' } } },
];
/** Registered, and served to this caller by no door. */
const UNREADABLE = new Set(['sales_secret']);
const SERVED = OBJECTS.filter((o) => !UNREADABLE.has(o.name));
const VIEWS: Doc[] = OBJECTS.map((o) => ({
  name: `${o.name}.all`, object: o.name, viewKind: 'list', isDefault: true, label: `All ${o.name}`, config: { type: 'grid', columns: ['title'] },
}));
const PAGES: Doc[] = [
  { name: 'request_page', type: 'record', object: 'sys_approval_request', regions: [] },
  { name: 'case_page', type: 'record', object: 'desk_case', regions: [] },
];
const DESK = { name: 'desk', _packageId: 'app.desk', navigation: [{ id: 'n1', type: 'object', objectName: 'desk_case' }] };
const SALES = { name: 'sales', _packageId: 'app.sales', navigation: [{ id: 'n1', type: 'object', objectName: 'sales_deal' }] };

/** A page the server serves in this case alone. */
let slottedPage: Doc | null = null;
/** While set, a read of an object's pages answers once it resolves. */
let holdPages: Promise<void> | null = null;

function deskBundle() {
  const items = new Map<string, Map<string, { item: unknown; envelope: Record<string, unknown> }>>();
  const put = (type: string, docs: Doc[]) =>
    items.set(type, new Map(docs.map((doc) => [doc.name, { item: structuredClone(doc), envelope: { type, name: doc.name, item: doc } }])));
  put('app', [DESK]);
  put('object', OBJECTS.slice(0, 2));
  put('view', VIEWS.slice(0, 2));
  put('page', PAGES.slice(1));
  return items;
}

interface Server {
  calls: string[];
  /** The reference read: absent from the SDK, or the failure it answers. */
  references?: 'none' | (() => unknown);
  /** The failure the `?names=` read of what it named answers. */
  named?: () => unknown;
  byObject?: 'none' | 'refused';
}

const refusal = (httpStatus: number) => Object.assign(new Error(`request failed: ${httpStatus}`), { httpStatus });

function makeAdapter(server: Server) {
  const { calls } = server;
  const items = deskBundle();
  return {
    clearCache: () => {},
    invalidateCache: () => {},
    peekAppBundle: () => ({ status: 'ready', items }),
    getObjectSchema: async (name: string) => {
      calls.push(`object/${name}`);
      const item = SERVED.find((o) => o.name === name);
      if (!item) throw refusal(404);
      return structuredClone(item);
    },
    ...(server.byObject === 'none' ? {} : {
      readItemsOfObject: async (type: 'page' | 'view', objectName: string) => {
        calls.push(`${type}?object=${objectName}`);
        if (server.byObject === 'refused') throw refusal(503);
        if (type === 'page') await holdPages;
        return structuredClone((type === 'page' ? [...PAGES, ...(slottedPage ? [slottedPage] : [])] : VIEWS).filter((it) => it.object === objectName));
      },
    }),
    getClient: () => ({
      meta: {
        getItems: async (type: string, options?: { names?: readonly string[] }) => {
          calls.push(options?.names ? `${type}?names=${options.names.join(',')}` : type);
          if (server.named && options?.names?.includes('sales_secret')) throw server.named();
          const all = type === 'app' ? [DESK, SALES] : type === 'object' ? SERVED : type === 'view' ? VIEWS : type === 'page' ? PAGES : [];
          return { type, items: structuredClone(options?.names ? all.filter((it) => options.names!.includes(it.name)) : all) };
        },
        getItem: async (type: string, name: string) => {
          calls.push(`${type}/${name}`);
          throw refusal(404);
        },
        ...(server.references === 'none' ? {} : {
          getReferences: async (_type: string, name: string) => {
            calls.push(`references/${name}`);
            if (typeof server.references === 'function') throw server.references();
            const objects = OBJECTS.filter((o) => Object.values(o.fields as Record<string, { reference?: string }>).some((f) => f.reference === name))
              .map((o) => ({ type: 'object', name: o.name, path: 'fields.parent.reference', kind: 'object reference' }))
              .sort((a, b) => a.name.localeCompare(b.name));
            // What names the object outside a field draws no related list.
            return { references: [{ type: 'object', name: 'unrelated', path: 'actions[].objectName', kind: 'object objectName' }, { type: 'flow', name: 'desk_reply', path: 'nodes[]', kind: 'flow' }, ...objects] };
          },
        }),
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

let ctx: ReturnType<typeof useMetadata>;
let childObjects: Array<{ name: string }> = [];
/** Whether the embedded record was ever taken down once drawn. */
let undrawn = 0;
/** The child tables the probe draws, as the approval page does; `null` for none. */
let linksOf: string[] | null = null;

/** What the probe last read, for the cases to look at. */
function onProbe(metadata: ReturnType<typeof useMetadata>, children: Array<{ name: string }>) {
  ctx = metadata;
  childObjects = children;
}

function Probe({ objectName }: { objectName: string }) {
  const metadata = useMetadata();
  const children = useObjectsReferencing(objectName);
  useLinkTargets(linksOf === null ? [] : children.filter((o) => linksOf!.includes(o.name)));
  onProbe(metadata, children);
  return null;
}

function tree(objectName: string, adapter: ReturnType<typeof makeAdapter>, preview = false) {
  return (
    <MemoryRouter initialEntries={['/apps/app.desk/inbox']}>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
        <PreviewModeProvider force={preview}>
          <MetadataProvider adapter={adapter}>
            <Routes>
              <Route path="/apps/:appName/inbox" element={<><Probe objectName={objectName} /><InboxEmbeddedRecord objectName={objectName} recordId="r1" dataSource={null} /></>} />
            </Routes>
          </MetadataProvider>
        </PreviewModeProvider>
      </I18nProvider>
    </MemoryRouter>
  );
}

async function open(objectName: string, over: Omit<Server, 'calls'> = {}, preview = false) {
  const server: Server = { calls: [], ...over };
  const adapter = makeAdapter(server);
  const view = render(tree(objectName, adapter, preview));
  await screen.findByTestId('record-stub');
  await waitFor(() => expect(childObjects.length).toBeGreaterThan(0));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  return { server, view, adapter, calls: server.calls };
}

const names = (objects: Array<{ name: string }>) => objects.map((o) => o.name);
/** The drawn objects that point at `target`, in the order the page draws their lists. */
const pointing = (objects: any[], target: string) =>
  names(objects.filter((o) => o.name !== target && Object.values(o.fields ?? {}).some((f: any) => f?.reference === target)));
const wholeLists = (calls: string[]) => calls.filter((c) => c === 'object' || c === 'page' || c === 'view');
const defaultViewLabel = (objects: any[], name: string) => {
  const views = objects.find((o) => o.name === name)?.listViews ?? {};
  return Object.values(views).map((v: any) => v?.label);
};

beforeEach(() => {
  authState.activeOrganization = { id: 'org_a' };
  previewList.calls = [];
  previewList.serve = (type) => structuredClone(type === 'app' ? [DESK, SALES] : type === 'object' ? SERVED : type === 'view' ? VIEWS : type === 'page' ? PAGES : []);
  drawn.objects = [];
  drawn.first = null;
  slottedPage = null;
  holdPages = null;
  childObjects = [];
  undrawn = 0;
  linksOf = null;
  sessionStorage.clear();
});
afterEach(cleanup);

describe('a record embedded in the inbox reads by object (objectstack#42692)', () => {
  it('of the current app: its bundle answers, and nothing is asked about what points at it', async () => {
    const { calls } = await open('desk_case');
    expect(pointing(drawn.objects, 'desk_case')).toEqual(['desk_reply']);
    expect(pointing(childObjects, 'desk_case')).toEqual(['desk_reply']);
    expect(calls.filter((c) => c.startsWith('references/') || c.includes('?object='))).toEqual([]);
    expect(wholeLists(calls)).toEqual([]);
  });

  it('of another app: every object pointing at it, in the registry order, with its views', async () => {
    const { calls } = await open('sales_deal');
    expect(pointing(drawn.objects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']);
    expect(pointing(childObjects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']);
    expect(defaultViewLabel(drawn.objects, 'sales_alpha')).toEqual(['All sales_alpha']);
    // Itself (a deal may point at a deal), and the pointer its `relatedLists` names.
    expect(names(drawn.objects)).toEqual(expect.arrayContaining(['sales_deal', 'sys_task']));
    expect(wholeLists(calls)).toEqual([]);
    expect(calls.filter((c) => c === 'references/sales_deal')).toHaveLength(1);
    // One read carries their definitions; no name is asked twice, and the
    // unreadable one is never asked by name.
    expect(calls).toContain('object?names=sales_alpha,sales_secret,sales_zeta');
    expect(calls.filter((c) => /^object\/sales_(alpha|zeta|secret)$/.test(c))).toEqual([]);
    expect(names(drawn.objects)).not.toContain('unrelated');
    // What the caller may not read is nowhere: no list, no name, no failure.
    expect(names(drawn.objects)).not.toContain('sales_secret');
    expect(names(childObjects)).not.toContain('sales_secret');
    expect(screen.queryByTestId('route-object-read-failed')).toBeNull();
  });

  it('what a related row links to is held too: a lookup value is a link only when its target is', async () => {
    const { calls } = await open('sales_deal');
    await waitFor(() => expect(names(drawn.objects)).toContain('sales_item'));
    expect(calls.filter((c) => c.includes('sales_item'))).toEqual([expect.stringMatching(/^object\?names=.*sales_item/)]);
  });

  it('CONTROL: a record its app bundle answers asks for no link target', async () => {
    const { calls } = await open('desk_case');
    expect(calls.filter((c) => c.includes('sales_item'))).toEqual([]);
  });

  it('a component that draws child tables itself asks for their link targets, which join the objects held', async () => {
    linksOf = ['sales_alpha'];
    const { calls } = await open('sales_deal');
    await waitFor(() => expect(names(ctx.readObjectScope!({ names: ['sales_deal'] }).objects as never)).toContain('sales_item'));
    expect(calls.filter((c) => c.includes('sales_item'))).toHaveLength(1);
  });

  // objectstack#46443 — the slots of a slotted page are drawn embedded too.
  describe('with a slotted page that lists an object that does not point at the record', () => {
    beforeEach(() => {
      slottedPage = {
        name: 'deal_page', type: 'record', object: 'sales_deal', kind: 'slotted',
        slots: { details: [{ type: 'record:related_list', properties: { objectName: 'unrelated' } }] },
      };
    });

    it('that object is read as well', async () => {
      const { calls } = await open('sales_deal');
      expect(drawn.first).toContain('unrelated');
      expect(pointing(drawn.objects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']);
      expect(wholeLists(calls)).toEqual([]);
      expect(calls).not.toContain('object/unrelated');
    });

    it('the record waits for its pages, which name that object', async () => {
      let land!: () => void;
      holdPages = new Promise<void>((resolve) => { land = resolve; });
      const opened = open('sales_deal');
      await waitFor(() => expect(names(childObjects)).toContain('sales_alpha'));
      // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing is drawn before the pages answer
      await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
      expect(screen.queryByTestId('record-stub')).toBeNull();
      land();
      await opened;
      expect(drawn.first).toContain('unrelated');
    });

    it('a record already drawn stays while its pages are asked again', async () => {
      const { calls } = await open('sales_deal');
      const record = screen.getByTestId('record-stub');
      const asked = calls.filter((c) => c === 'page?object=sales_deal').length;
      act(() => ctx.invalidate('page', 'deal_page'));
      await waitFor(() => expect(calls.filter((c) => c === 'page?object=sales_deal').length).toBe(asked + 1));
      expect(screen.getByTestId('record-stub')).toBe(record);
    });
  });

  it('of an object no app lists in its menu: the same', async () => {
    const { calls } = await open('lone_order');
    expect(pointing(drawn.objects, 'lone_order')).toEqual(['lone_line']);
    expect(pointing(childObjects, 'lone_order')).toEqual(['lone_line']);
    expect(wholeLists(calls)).toEqual([]);
  });

  it.each([
    ['an SDK without the reference read', { references: 'none' as const }],
    ['a server that cannot answer it (501)', { references: () => refusal(501) }],
    ['a caller it refuses (403)', { references: () => refusal(403) }],
    ['a request that got no answer', { references: () => new TypeError('Failed to fetch') }],
    ['a failed read of the objects it named', { named: () => refusal(503) }],
  ])('%s: the whole registry, and the same objects', async (_label, over) => {
    const { calls } = await open('sales_deal', over);
    await waitFor(() => expect(pointing(drawn.objects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']));
    expect(pointing(childObjects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']);
    expect(calls.filter((c) => c === 'object')).toHaveLength(1);
  });

  it.each([
    ['an adapter without the by-object read', { byObject: 'none' as const }],
    ['a by-object read that failed', { byObject: 'refused' as const }],
  ])('%s: the views come from the view list', async (_label, over) => {
    const { calls } = await open('sales_deal', over);
    await waitFor(() => expect(defaultViewLabel(drawn.objects, 'sales_alpha')).toEqual(['All sales_alpha']));
    // objectstack#46443 — and the pages from the page list: the slots name objects
    // to read. `RecordDetailView`, a stub here, reads the same pages itself.
    expect(wholeLists(calls)).toEqual(['page', 'view']);
  });

  it('a draft preview reads the draft lists, and asks nothing by object', async () => {
    const { calls } = await open('sales_deal', {}, true);
    expect(pointing(drawn.objects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']);
    expect(previewList.calls).toContain('object');
    expect(calls.filter((c) => c.startsWith('references/') || c.includes('?object='))).toEqual([]);
  });
});

describe('the answers held by object', () => {
  it('the pages of an object outside the bundle are asked by that object, once', async () => {
    const { calls } = await open('desk_case');
    let read = ctx.readRecordPages!('sys_approval_request');
    expect(read).toEqual({ pages: [], settled: false });
    await waitFor(() => expect((read = ctx.readRecordPages!('sys_approval_request')).settled).toBe(true));
    expect(read.pages.map((p: any) => p.name)).toEqual(['request_page']);
    expect(ctx.readRecordPages!('sys_approval_request').pages).toBe(read.pages);
    expect(calls.filter((c) => c.startsWith('page'))).toEqual(['page?object=sys_approval_request']);

    // A page names its object in its document: any page invalidation drops them.
    act(() => ctx.invalidate('page', 'request_page'));
    expect(ctx.readRecordPages!('sys_approval_request').settled).toBe(false);
  });

  it('an object whose pages could not be read by object takes them from the page list', async () => {
    const { calls } = await open('desk_case', { byObject: 'refused' });
    ctx.readRecordPages!('sys_approval_request');
    await waitFor(() => expect(ctx.readRecordPages!('sys_approval_request').settled).toBe(true));
    expect(ctx.readRecordPages!('sys_approval_request').pages.map((p: any) => p.name)).toEqual(['request_page']);
    expect(wholeLists(calls)).toEqual(['page']);
  });

  it('a refresh asks again and never takes the drawn record down', async () => {
    const { calls } = await open('sales_deal');
    const stub = screen.getByTestId('record-stub');
    const observer = new MutationObserver(() => { if (!document.contains(stub)) undrawn += 1; });
    observer.observe(document.body, { childList: true, subtree: true });
    await act(async () => { await ctx.refresh(); });
    observer.disconnect();
    expect(calls.filter((c) => c === 'references/sales_deal')).toHaveLength(2);
    expect(undrawn).toBe(0);
    expect(screen.getByTestId('record-stub')).toBe(stub);
  });

  it('an organization switch forgets them: the next answer is the new organization’s', async () => {
    const { calls, view, adapter } = await open('sales_deal');
    authState.activeOrganization = { id: 'org_b' };
    view.rerender(tree('sales_deal', adapter));
    await waitFor(() => expect(calls.filter((c) => c === 'references/sales_deal')).toHaveLength(2));
    await waitFor(() => expect(pointing(drawn.objects, 'sales_deal')).toEqual(['sales_zeta', 'sales_alpha']));
  });

  it.each(['an organization switch', 'an invalidation of the views'])('%s while the views of an added object are awaited reads no whole view list', async (what) => {
    const { calls, view, adapter } = await open('sales_deal');
    const host = adapter as any;
    const { getClient, readItemsOfObject } = host;
    // A refresh finds one more object pointing at the deal; its views are on the wire.
    let named = false;
    host.getClient = () => {
      const { meta } = getClient();
      return {
        meta: {
          ...meta,
          getReferences: async (...args: [string, string]) => {
            const { references } = await meta.getReferences(...args);
            return { references: [...references, { type: 'object', name: 'lone_order', path: 'fields.deal.reference', kind: 'object reference' }] };
          },
        },
      };
    };
    let land!: () => void;
    const held = new Promise<void>((resolve) => { land = resolve; });
    host.readItemsOfObject = async (type: string, name: string) => {
      if (name === 'lone_order' && !named) { named = true; await held; }
      return readItemsOfObject(type, name);
    };
    act(() => { void ctx.refresh(); });
    await waitFor(() => expect(named).toBe(true));
    if (what === 'an organization switch') {
      authState.activeOrganization = { id: 'org_b' };
      view.rerender(tree('sales_deal', adapter));
    } else {
      act(() => ctx.invalidate('view'));
    }
    await act(async () => { land(); await held; });
    await waitFor(() => expect(names(drawn.objects)).toContain('lone_order'));
    expect(wholeLists(calls)).toEqual([]);
  });
});

describe('the embedded record while its object cannot be read', () => {
  it('says so, and Retry asks again', async () => {
    const server: Server = { calls: [] };
    const adapter = makeAdapter(server) as any;
    const serve = adapter.getObjectSchema;
    let down = true;
    adapter.getObjectSchema = async (name: string) => {
      if (down && name === 'lone_order') throw refusal(503);
      return serve(name);
    };
    render(tree('lone_order', adapter));
    const retry = await screen.findByTestId('route-object-read-failed-retry');
    expect(screen.queryByTestId('record-stub')).toBeNull();
    down = false;
    fireEvent.click(retry);
    expect(await screen.findByTestId('record-stub')).toBeTruthy();
  });
});

describe('the reads start before what draws them (objectstack#42692)', () => {
  /** The request page's submitted record, as the decision panel mounts it. */
  function Submitted({ request }: { request: Record<string, unknown> }) {
    const model = useSubmittedRecord(request);
    return <div data-testid="submitted">{model && <SubmittedChildTables model={model} />}</div>;
  }
  const DEAL = { object_name: 'sales_deal', record_id: 'd1', payload: { title: 'Big deal' } };

  function mount(element: React.ReactElement, over: Omit<Server, 'calls'> = {}) {
    const server: Server = { calls: [], ...over };
    let answer: (row: unknown) => void = () => {};
    const row = new Promise<unknown>((resolve) => { answer = resolve; });
    const source = { findOne: async (name: string, id: string) => { server.calls.push(`record/${name}/${id}`); return row; } };
    render(
      <MemoryRouter initialEntries={['/apps/app.desk/inbox']}>
        <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
          <AdapterCtx.Provider value={source as never}>
            <MetadataProvider adapter={makeAdapter(server)}>
              <Routes><Route path="/apps/:appName/inbox" element={element} /></Routes>
            </MetadataProvider>
          </AdapterCtx.Provider>
        </I18nProvider>
      </MemoryRouter>,
    );
    return { calls: server.calls, answer: (value: unknown) => act(async () => { answer(value); await row; }) };
  }
  const settle = () => act(async () => { await new Promise((done) => setTimeout(done, 20)); });

  it('while the record is on the wire, what points at its object is asked and nothing is drawn', async () => {
    const { calls, answer } = mount(<Submitted request={DEAL} />);
    await waitFor(() => expect(calls).toContain('object?names=sales_alpha,sales_secret,sales_zeta'));
    expect(calls).toContain('record/sales_deal/d1');
    expect(calls).toContain('references/sales_deal');
    expect(screen.queryByTestId('submitted-child-tables')).toBeNull();

    const asked = calls.filter((c) => c.startsWith('references/')).length;
    await answer({ id: 'd1', title: 'Big deal' });
    expect((await screen.findAllByTestId('child-table')).map((el) => el.textContent)).toEqual(['sales_alpha']);
    expect(calls.filter((c) => c.startsWith('references/'))).toHaveLength(asked);
    expect(wholeLists(calls)).toEqual([]);
  });

  it.each([
    ['read by name', {}],
    ['whose reference read failed: not the whole registry either', { references: () => refusal(503) }],
  ])('a record the user cannot read draws no child table, %s', async (_label, over) => {
    const { calls, answer } = mount(<Submitted request={DEAL} />, over);
    await waitFor(() => expect(calls).toContain('references/sales_deal'));
    await answer(null);
    await settle();
    expect(screen.queryByTestId('submitted-child-tables')).toBeNull();
    expect(wholeLists(calls)).toEqual([]);
  });

  it('an early read that failed: a readable record takes the whole registry, and its child table is drawn', async () => {
    const { calls, answer } = mount(<Submitted request={DEAL} />, { references: () => refusal(503) });
    await waitFor(() => expect(calls).toContain('references/sales_deal'));
    await settle();
    expect(wholeLists(calls)).toEqual([]);
    await answer({ id: 'd1', title: 'Big deal' });
    expect((await screen.findAllByTestId('child-table')).map((el) => el.textContent)).toEqual(['sales_alpha']);
    expect(calls.filter((c) => c === 'object')).toHaveLength(1);
  });

  // objectstack#47919 — a request opened from Home or a notification comes
  // through the approvals route, which has read the whole registry. "Open
  // record" needs the record's object in the scope the page is handed.
  describe('with the whole registry already in hand', () => {
    /** The scope of the request page's own route, which is not the record's. */
    let scope: string[] = [];
    const onScope = (held: string[]) => { scope = held; };
    function Page({ request }: { request: Record<string, unknown> }) {
      const metadata = useMetadata();
      const [ready, setReady] = React.useState(false);
      const { ensureType } = metadata;
      React.useEffect(() => { void ensureType('object').then(() => setReady(true)); }, [ensureType]);
      onScope(names(metadata.readObjectScope!({ names: ['sys_approval_request'] }).objects as never));
      return ready ? <Submitted request={request} /> : null;
    }

    it('the object of a readable record joins the page’s objects, with no further request', async () => {
      const { calls, answer } = mount(<Page request={DEAL} />);
      await waitFor(() => expect(calls).toContain('record/sales_deal/d1'));
      expect(scope).not.toContain('sales_deal');

      await answer({ id: 'd1', title: 'Big deal' });
      await waitFor(() => expect(scope).toContain('sales_deal'));
      expect(calls.filter((c) => c === 'object')).toHaveLength(1);
      expect(calls.filter((c) => c.startsWith('object') && c.includes('sales_deal'))).toEqual([]);
    });

    it('CONTROL: the object of a record the user cannot read does not', async () => {
      const { calls, answer } = mount(<Page request={DEAL} />);
      await waitFor(() => expect(calls).toContain('record/sales_deal/d1'));
      await answer(null);
      expect(scope).not.toContain('sales_deal');
    });
  });

  it('an embedded record’s own reads can be started with no record, and never take the whole registry', async () => {
    function Start() {
      useStartEmbeddedRecordReads('sales_deal');
      return null;
    }
    const held = mount(<Start />);
    await waitFor(() => expect(held.calls).toContain('object?names=sales_alpha,sales_secret,sales_zeta'));
    expect(wholeLists(held.calls)).toEqual([]);
    cleanup();
    const failed = mount(<Start />, { references: () => refusal(503) });
    await waitFor(() => expect(failed.calls).toContain('references/sales_deal'));
    await settle();
    expect(wholeLists(failed.calls)).toEqual([]);
  });
});
