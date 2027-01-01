/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47928 — a queue's record page names a position that was created
 * after the console first read the list of positions.
 *
 * The label directory kept its first list, and every name it lacked, until the
 * page was reloaded: an administrator who made a position and put it in a
 * queue saw the stored `position_…` in the Members list. Driven through the
 * whole record page, with the real related list, cells and directory, since a
 * test of the list alone was green while the page was wrong.
 */
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

import { MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import { RelatedCountStore } from '@object-ui/components';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { __clearRecordEditableCache } from '../../../../../plugin-detail/src/useRecordEditable';
import { __resetRecordApprovalsStore } from '../../../hooks/useRecordApprovals';
import { RecordDetailView } from '../../RecordDetailView';
// The lazy faces' and the loader's `import()` targets, paid at collection.
import '../WidgetRefCellFaces';
import '@objectstack/formula/eval-permissions';
import { QueueRefCell, SharingRuleRefCell } from '../widget-ref-cell-renderers';

const BASE = 'http://test.local';
const QUEUE = { id: 'q-1', name: 'front_desk', label: 'Front desk' };

const text = (label: string, extra: Record<string, unknown> = {}) => ({ type: 'text', label, ...extra });
const ALL = [
  { name: 'sys_queue', label: 'Queue', nameField: 'label', fields: { id: text('Id'), name: text('API Name'), label: text('Name') } },
  {
    name: 'sys_queue_member',
    label: 'Queue Member',
    fields: {
      id: text('Id'),
      queue: text('Queue', { widget: 'queue-ref' }),
      recipient_type: { type: 'select', label: 'Member Type', options: [{ value: 'position', label: 'Position' }, { value: 'user', label: 'User' }] },
      recipient_id: text('Member', { widget: 'recipient-picker', dependsOn: ['recipient_type'] }),
    },
  },
];

/** The Members list of the platform's own `sys_queue_detail` page. */
const QUEUE_PAGE = {
  name: 'sys_queue_detail', label: 'Queue', type: 'record', object: 'sys_queue', kind: 'full', template: 'default', isDefault: true,
  regions: [{
    name: 'main',
    width: 'full',
    components: [{
      type: 'record:related_list',
      properties: {
        objectName: 'sys_queue_member',
        relationshipField: 'queue',
        relationshipValueField: 'name',
        columns: ['recipient_type', 'recipient_id'],
        limit: 50,
        title: 'Members',
      },
    }],
  }],
};

/** What the server holds; a test adds to it between two visits. */
let positions: Array<{ name: string; label: string }>;
let members: Array<Record<string, unknown>>;
const addMember = (recipient_id: string, recipient_type = 'position') =>
  members.push({ id: `m-${members.length}`, queue: QUEUE.name, recipient_type, recipient_id });

function answerFor(path: string, body: any): unknown {
  if (path.endsWith('/api/v1/discovery')) return { capabilities: {}, routes: {} };
  if (path.endsWith(`/sys_queue/${QUEUE.id}/page`)) {
    return {
      object: 'sys_queue', id: QUEUE.id, record: QUEUE, related: [],
      ...(body?.explain ? { explain: Object.fromEntries(body.explain.map((op: string) => [op, { allowed: true, record: { recordId: QUEUE.id, visible: true } }])) } : {}),
      ...(body?.approvals ? { approvals: { requests: [], lock: null } } : {}),
    };
  }
  const rows = /\/data\/sys_queue_member\b/.test(path) ? members
    : /\/data\/sys_user\b/.test(path) ? [{ id: 'usr_1', name: 'Grace' }]
      : /\/data\/sys_queue\b/.test(path) ? [QUEUE] : [];
  return { records: rows, total: rows.length };
}

/** One console session: one data source and one metadata store, over which pages are opened and left. */
async function openSession() {
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    return new Response(JSON.stringify({ success: true, data: answerFor(decodeURIComponent(url.replace(BASE, '')), body) }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetch);
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch, autoReconnect: false });
  await ds.connect();
  (ds as unknown as { getObjectSchema: (n: string) => Promise<unknown> }).getObjectSchema = async (n: string) =>
    ALL.find((o) => o.name === n) ?? null;
  const ensureType = vi.fn(async (type: string) => (type === 'position' ? [...positions] : type === 'page' ? [QUEUE_PAGE] : type === 'object' ? ALL : []));
  const store = {
    objects: ALL, pages: [QUEUE_PAGE], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType, getItem: async () => null, getItemsByType: (type: string) => (type === 'page' ? [QUEUE_PAGE] : []),
  } as never;
  const ui = () => (
    <React.StrictMode>
      <MemoryRouter initialEntries={[`/apps/setup/sys_queue/record/${QUEUE.id}`]}>
        <MetadataCtx.Provider value={store}>
          {/* The console's app shell supplies the data source above every page. */}
          <SchemaRendererProvider dataSource={ds as never}>
            <RecordDetailView dataSource={ds as never} objects={ALL as never} onEdit={() => {}} objectNameOverride="sys_queue" recordIdOverride={QUEUE.id} />
          </SchemaRendererProvider>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </React.StrictMode>
  );
  return {
    ds, store, ui,
    /** Leaves the page that is open and opens the queue's record page. */
    visit: () => { cleanup(); return render(ui()); },
    positionReads: () => ensureType.mock.calls.filter(([type]) => type === 'position').length,
  };
}

const unresolved = () => [...document.querySelectorAll('[data-slot="unresolved-reference"]')].map((n) => n.textContent);

beforeEach(() => {
  cleanup();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  __clearRecordEditableCache();
  __resetRecordApprovalsStore();
  RelatedCountStore._reset();
  positions = [{ name: 'contributor', label: 'Contributor' }];
  members = [];
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('objectstack#47928 — the Members list on the record page of a queue', () => {
  it('names a position created after the positions were first read', async () => {
    const session = await openSession();
    addMember('contributor');
    addMember('usr_1', 'user');
    session.visit();
    expect(await screen.findByText('Contributor', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(await screen.findByText('Grace')).toBeInTheDocument();
    expect(session.positionReads()).toBe(1);

    positions.push({ name: 'position_epmkzs', label: 'Front desk clerk' });
    addMember('position_epmkzs');
    session.visit();
    expect(await screen.findByText('Front desk clerk', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByText('position_epmkzs')).toBeNull();
    expect(screen.getByText('Contributor')).toBeInTheDocument();
    expect(session.positionReads()).toBe(2);

    // Every name is known now: another visit reads nothing.
    session.visit();
    expect(await screen.findByText('Front desk clerk', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(session.positionReads()).toBe(2);
  });

  it('names, on the next visit, a position that was missing on the last one', async () => {
    const session = await openSession();
    addMember('position_late');
    session.visit();
    await waitFor(() => expect(unresolved()).toEqual(['position_late']), { timeout: 5000 });

    positions.push({ name: 'position_late', label: 'Night clerk' });
    session.visit();
    expect(await screen.findByText('Night clerk', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(unresolved()).toEqual([]);
  });

  it('reads the positions once a visit for names that do not exist, however many cells ask and however often they draw', async () => {
    const session = await openSession();
    for (const name of ['gone_a', 'gone_b', 'gone_c', 'contributor']) addMember(name);
    session.visit();
    await waitFor(() => expect(unresolved()).toHaveLength(3), { timeout: 5000 });
    expect(session.positionReads()).toBe(1);

    const page = session.visit();
    await waitFor(() => expect(unresolved()).toHaveLength(3), { timeout: 5000 });
    await waitFor(() => expect(session.positionReads()).toBe(2));

    for (let i = 0; i < 3; i++) await act(async () => { page.rerender(session.ui()); });
    expect(unresolved()).toHaveLength(3);
    expect(session.positionReads()).toBe(2);
  });
});

describe('objectstack#47928 — the same directory, asked for a queue', () => {
  it('names a queue created after the queues were first read', async () => {
    const session = await openSession();
    const rows = [{ name: 'front_desk', label: 'Front desk' }];
    const find = vi.fn(async () => ({ data: [...rows] }));
    const show = (...names: string[]) => {
      cleanup();
      render(
        <MetadataCtx.Provider value={session.store}>
          <SchemaRendererProvider dataSource={source}>
            {names.map((name) => <QueueRefCell key={name} value={name} field={{ name: 'queue', type: 'text' } as never} />)}
          </SchemaRendererProvider>
        </MetadataCtx.Provider>,
      );
    };
    const source = { find } as never;
    show('front_desk');
    expect(await screen.findByText('Front desk')).toBeInTheDocument();

    rows.push({ name: 'night_desk', label: 'Night desk' });
    show('front_desk', 'night_desk', 'no_such_desk');
    expect(await screen.findByText('Night desk')).toBeInTheDocument();
    await waitFor(() => expect(unresolved()).toEqual(['no_such_desk']));
    expect(find).toHaveBeenCalledTimes(2);
  });
});

describe('objectstack#47928 — the same directory, asked for a sharing rule', () => {
  it('names a rule published after the rules were first read, and still says a deleted one is deleted', async () => {
    const rules = [{ name: 'open_deals', label: 'Open deals to sales' }];
    const store = { ensureType: vi.fn(async () => [...rules]), getTypeStatus: () => 'ready' } as never;
    const source = { find: vi.fn(async () => ({ data: [] })) } as never;
    const show = (...names: string[]) => {
      cleanup();
      render(
        <MetadataCtx.Provider value={store}>
          <SchemaRendererProvider dataSource={source}>
            {names.map((name) => (
              <SharingRuleRefCell key={name} value={name} field={{ name: 'source_id', type: 'text' } as never} dependentValues={{ source: 'rule' }} />
            ))}
          </SchemaRendererProvider>
        </MetadataCtx.Provider>,
      );
    };
    const deleted = () => [...document.querySelectorAll('[data-slot="sharing-rule-deleted"]')];
    show('open_deals');
    expect(await screen.findByText('Open deals to sales')).toBeInTheDocument();

    rules.push({ name: 'night_shift', label: 'Night shift cases' });
    show('night_shift', 'rule_gone');
    expect(await screen.findByText('Night shift cases')).toBeInTheDocument();
    await waitFor(() => expect(deleted()).toHaveLength(1));
  });
});
