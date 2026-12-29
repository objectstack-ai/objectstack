/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A `row-table` placed on a record page reads again after its own `api` row
 * action succeeds, as it does on a `PageView` (objectstack#40232).
 *
 * The record page is the real `RecordDetailView` with its real
 * `ActionProvider` and `api` handler. Its page body is replaced by one real
 * `row-table` drawn through the real `SchemaRenderer`, so the row menu runs
 * through the record page's own runner. Only the network (`authFetch` for the
 * action, `apiFetch` for the table's binding) and the toast library are
 * stubbed.
 *
 * - success: the table's binding and the count's binding read again, and the
 *   removed row and the old count go;
 * - refusal, or an action that opts out with `refreshAfter: false`: nothing
 *   reads again;
 * - inside a page's own re-read scope: the record page's scope answers, and
 *   the outer page is not asked to read again.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const authFetchSpy = vi.fn();
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetchSpy,
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    loading: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

vi.mock('../hooks/useActionModal', () => ({
  useActionModal: () => ({
    modalHandler: vi.fn(async () => ({ success: true })),
    modalElement: null,
    closeModal: () => {},
    resolveModalTarget: vi.fn(async () => null),
  }),
}));

/** What the record page body draws: a count and a row-table, in the first renderer mounted. */
const table = vi.hoisted(() => ({
  schemas: [] as unknown[],
  apiFetch: null as unknown,
  claimed: false,
  providers: [] as Array<{ handlers: Record<string, (action: any) => Promise<any>>; context: any }>,
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  const React = await import('react');
  function PageBody() {
    const [mine] = React.useState(() => {
      if (table.claimed) return false;
      table.claimed = true;
      return true;
    });
    if (!mine) return null;
    return React.createElement(
      actual.SchemaRendererContext.Provider,
      { value: { dataSource: null, apiFetch: table.apiFetch } as any },
      ...table.schemas.map((schema, i) => React.createElement(actual.SchemaRenderer as any, { key: i, schema })),
    );
  }
  // The handler set the record page really hands its ActionProvider.
  function CapturingActionProvider(props: any) {
    table.providers.push({ handlers: props.handlers, context: props.context });
    return React.createElement(actual.ActionProvider as any, props);
  }
  return { ...actual, SchemaRenderer: PageBody, ActionProvider: CapturingActionProvider };
});

import { MetadataCtx, ElementApiRereadScope, createElementApiReread } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
import { RecordDetailView } from './RecordDetailView';
import '../console/blocks/productBlocks';

const OBJECT_NAME = 'biz_environment';
const RECORD_ID = 'env-1';

const UNINSTALL = {
  name: 'uninstall_app',
  label: 'Uninstall',
  type: 'api',
  target: '/api/v1/apps/{id}/uninstall',
};

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Environment',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } },
  },
];

const METADATA = {
  objects: OBJECTS,
  pages: [],
  loading: false,
  error: null,
  refresh: async () => {},
  invalidate: () => {},
  ensureType: async () => [],
  getItem: async () => null,
  getItemsByType: () => [],
} as any;

const FIRST = [
  { id: 'a1', name: 'Alpha' },
  { id: 'a2', name: 'Beta' },
];

let urlSeq = 0;

function capturedHandlers() {
  const found = [...table.providers].reverse().find((p) => p.handlers && p.context?.record?.id === RECORD_ID);
  if (!found) throw new Error('the record page mounted no ActionProvider');
  return found.handlers;
}

const isActionCall = (call: unknown[]) => String(call[0]).includes('/uninstall');
const actionCalls = () => authFetchSpy.mock.calls.filter(isActionCall);

function mountRecordPage(answer: { status: number; body: unknown }, outer?: ReturnType<typeof createElementApiReread>) {
  // Each test reads its own endpoints, so no answer is shared between tests.
  urlSeq += 1;
  const url = `/api/v1/apps/installed-${urlSeq}`;
  const countUrl = `/api/v1/apps/installed-count-${urlSeq}`;
  // Each binding's first read answers two rows, every later one the second alone.
  const reads = { rows: 0, count: 0 };
  const apiFetch = vi.fn(async (input: unknown) => {
    if (String(input).includes(countUrl)) {
      reads.count += 1;
      return new Response(JSON.stringify({ total: reads.count === 1 ? 2 : 1 }), { status: 200 });
    }
    reads.rows += 1;
    const records = reads.rows === 1 ? FIRST : FIRST.slice(1);
    return new Response(JSON.stringify({ records }), { status: 200 });
  });
  table.apiFetch = apiFetch;
  table.schemas = [
    {
      type: 'stat',
      dataSource: { provider: 'api', read: { url: countUrl } },
      properties: { label: 'Installed apps', value: '${data.total}' },
    },
    {
      type: 'row-table',
      dataSource: { provider: 'api', read: { url } },
      properties: { rows: '${data.records}', columns: [{ path: 'name', label: 'App' }], rowActions: [UNINSTALL] },
    },
  ];
  // The page's own reads go through the same authenticated fetch: only the
  // action's request gets the answer under test.
  authFetchSpy.mockImplementation(async (input: unknown) =>
    isActionCall([input])
      ? new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
      : new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
  );
  const page = (
    <RecordDetailView
      dataSource={{
        find: vi.fn(async () => ({ data: [] })),
        findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Production' })),
        create: vi.fn(async () => ({})),
        update: vi.fn(async () => ({})),
        delete: vi.fn(async () => ({})),
      } as any}
      objects={OBJECTS}
      onEdit={() => {}}
      objectNameOverride={OBJECT_NAME}
      recordIdOverride={RECORD_ID}
      embedded
    />
  );
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={METADATA}>
          {outer ? <ElementApiRereadScope reread={outer}>{page}</ElementApiRereadScope> : page}
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { apiFetch, reads };
}

async function uninstallFirstRow() {
  const trigger = await screen.findByTestId('row-table-actions-trigger-0');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitem', { name: 'Uninstall' }));
  await waitFor(() => expect(actionCalls()).toHaveLength(1));
}

beforeEach(() => {
  cleanup();
  table.claimed = false;
  table.providers.length = 0;
  authFetchSpy.mockReset();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a row-table on a record page reads again after its own api row action (objectstack#40232)', () => {
  it('a successful action reads the table again and the removed row goes', async () => {
    const { reads } = mountRecordPage({ status: 200, body: { success: true } });
    expect(await screen.findByTestId('row-table-row-1')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('stat-value')).toHaveTextContent('2'));
    await uninstallFirstRow();
    expect(String(actionCalls()[0][0])).toContain('/api/v1/apps/a1/uninstall');
    await waitFor(() => expect(reads).toEqual({ rows: 2, count: 2 }));
    await waitFor(() => expect(screen.queryByTestId('row-table-row-1')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('stat-value')).toHaveTextContent('1'));
    // The block draws each row twice since #41731 (a table face, and a card face below `md`): read the table face.
    const tableFace = screen.getByTestId('row-table-table-face');
    expect(within(tableFace).getByText('Beta')).toBeInTheDocument();
    expect(screen.queryAllByText('Alpha')).toHaveLength(0);
  });

  it('a refused action reads nothing again', async () => {
    const { reads } = mountRecordPage({
      status: 409,
      body: { success: false, error: { code: 'CONFLICT', message: 'The app is in use' } },
    });
    expect(await screen.findByTestId('row-table-row-1')).toBeInTheDocument();
    await uninstallFirstRow();
    // Give a re-read every chance to start before reading the counts.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads).toEqual({ rows: 1, count: 1 });
    expect(screen.getByTestId('row-table-row-1')).toBeInTheDocument();
  });

  it('a successful action that opts out with refreshAfter: false reads nothing again', async () => {
    const { reads } = mountRecordPage({ status: 200, body: { success: true } });
    expect(await screen.findByTestId('row-table-row-1')).toBeInTheDocument();
    // A row-table action declares no `refreshAfter` (its reader refuses the
    // key), so the record page's api handler, the one every api action on the
    // page runs through, is driven directly.
    const handlers = capturedHandlers();
    await act(async () => {
      await handlers.api({ ...UNINSTALL, refreshAfter: false, params: { _rowRecord: FIRST[0] } });
    });
    expect(actionCalls()).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads).toEqual({ rows: 1, count: 1 });
    expect(screen.getByTestId('row-table-row-1')).toBeInTheDocument();
  });

  it('inside a page\'s own re-read scope, the record page reads its table once and does not ask the page', async () => {
    const outer = createElementApiReread();
    const outerAsked = vi.fn();
    outer.subscribe(outerAsked);
    const { reads } = mountRecordPage({ status: 200, body: { success: true } }, outer);
    expect(await screen.findByTestId('row-table-row-1')).toBeInTheDocument();
    await uninstallFirstRow();
    await waitFor(() => expect(screen.queryByTestId('row-table-row-1')).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads).toEqual({ rows: 2, count: 2 });
    expect(outerAsked).not.toHaveBeenCalled();
    expect(outer.generation()).toBe(0);
  });
});
