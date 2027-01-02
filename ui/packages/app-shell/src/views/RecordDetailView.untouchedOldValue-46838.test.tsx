/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46838 — the record page's own `api` handler writes an action's
 * params through the data source as the list's does: an old value the dialog was
 * filled with and nobody entered is not sent, and a field somebody else changed
 * is reported before it is written over. The rule is `writeActionFields`; its
 * cases are in `useConsoleActionRuntime.untouchedOldValue-46838`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  ),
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
vi.mock('../utils/consoleServerAction', () => ({
  createConsoleServerActionHandler: () => vi.fn(async () => ({ success: true })),
}));

type ProviderProps = React.ComponentProps<typeof import('@object-ui/react').ActionProvider>;
type Execute = (action: import('@object-ui/core').ActionDef) => Promise<import('@object-ui/core').ActionResult>;

/**
 * Every `<ActionProvider>` rendered, with the `execute` of the real provider
 * it renders. A probe child reads it through `useAction`, the provider's own
 * consumer hook.
 */
const captured: Array<{ context: ProviderProps['context']; handlers: ProviderProps['handlers']; execute: Execute }> = [];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  const Probe = ({ onExecute }: { onExecute: (execute: Execute) => void }) => {
    onExecute(actual.useAction().execute);
    return null;
  };
  return {
    ...actual,
    ActionProvider: (props: ProviderProps) =>
      React.createElement(
        actual.ActionProvider,
        props,
        React.createElement(Probe, {
          onExecute: (execute: Execute) => {
            captured.push({ context: props.context, handlers: props.handlers, execute });
          },
        }),
        props.children,
      ),
    SchemaRenderer: () => null,
  };
});

import { I18nProvider } from '@object-ui/i18n';
import type { ActionDef, ActionResult } from '@object-ui/core';
import { MetadataCtx } from '@object-ui/react';
import { RecordDetailView } from './RecordDetailView';
// The source's `import()` targets, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import '@object-ui/plugin-detail';

const OBJECT_NAME = 'crm_call';
const RECORD_ID = 'rec-call-1';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Call',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      status: { type: 'text', label: 'Status' },
      outcome: { type: 'text', label: 'Outcome' },
    },
  },
  { name: 'crm_note', label: 'Note', fields: { body: { type: 'text', label: 'Body' }, tag: { type: 'text', label: 'Tag' } } },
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
} as never;

/** One global `fetch` double, never torn down. */
vi.stubGlobal(
  'fetch',
  vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }),
  ),
);

const EN = { defaultLanguage: 'en', detectBrowserLanguage: false } as const;
const PARAMS = [
  { name: 'status', field: 'status', defaultFromRow: true },
  { name: 'outcome', field: 'outcome', defaultFromRow: true },
];

/** One stored record; a write naming another version than the stored one is refused. */
function server(initial: Record<string, unknown>) {
  let version = 1;
  const stored: Record<string, unknown> = { ...initial, updated_at: 'v1' };
  const put = (data: Record<string, unknown>) => Object.assign(stored, data, { updated_at: `v${++version}` });
  const update = vi.fn(async (_object: string, _id: string, data: Record<string, unknown>, opts?: { ifMatch?: string }) => {
    if (opts?.ifMatch && opts.ifMatch !== stored.updated_at) {
      throw Object.assign(new Error('Record was modified by another user'), {
        name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE',
        currentVersion: stored.updated_at, currentRecord: { ...stored },
      });
    }
    return { ...put(data) };
  });
  return { stored, update, colleague: put };
}

/** Mounts the page on `page` and answers its `api` handler once the record is here. */
async function openPage(page: Record<string, unknown>, update: unknown) {
  const findOne = vi.fn(async () => ({ ...page }));
  render(
    <I18nProvider config={EN} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={METADATA}>
          <RecordDetailView
            dataSource={{ find: vi.fn(async () => ({ data: [] })), findOne, create: vi.fn(), update, delete: vi.fn() }}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={OBJECT_NAME}
            recordIdOverride={RECORD_ID}
            embedded
          />
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  const pick = () => [...captured].reverse()
    .find((c) => c.handlers?.api && (c.context?.record as { id?: unknown } | undefined)?.id === RECORD_ID)?.handlers?.api;
  await waitFor(() => expect(pick()).toBeTruthy());
  return {
    findOne,
    run: async (action: Partial<ActionDef>) => {
      let result: ActionResult = { success: false };
      await act(async () => {
        result = await pick()!({ type: 'api', name: 'close_call', target: 'close_call', ...action } as ActionDef, {} as never);
      });
      return result;
    },
  };
}

afterEach(() => { cleanup(); captured.length = 0; });

describe('RecordDetailView `api` handler — an old value nobody entered is not written (objectstack#46838)', () => {
  it('keeps the colleague\'s newer value of a field left as it was filled', async () => {
    const source = server({ id: RECORD_ID, name: 'Intro call', status: 'open', outcome: 'none' });
    const row = { ...source.stored };
    const page = await openPage(row, source.update);
    source.colleague({ outcome: 'booked' });
    const result = await page.run({
      undoable: true, actionParams: PARAMS as never, params: { _rowRecord: row, status: 'done', outcome: 'none' },
    });
    expect(result.success).toBe(true);
    expect(source.stored).toMatchObject({ status: 'done', outcome: 'booked' });
    expect(result.undo).toMatchObject({ undoData: { status: 'open' }, redoData: { status: 'done' } });
  });

  it('reports a field both changed, reads the page again, and writes it when the person confirms again', async () => {
    const source = server({ id: RECORD_ID, name: 'Intro call', status: 'open', outcome: 'none' });
    const row = { ...source.stored };
    const page = await openPage(row, source.update);
    source.colleague({ status: 'missed' });
    const reads = page.findOne.mock.calls.length;
    const action = { undoable: true, actionParams: PARAMS as never, params: { _rowRecord: row, status: 'done', outcome: 'none' } };
    const refused = await page.run(action);
    expect(refused.success).toBe(false);
    expect(refused.error).toMatch(/was changed by someone else while you were editing/);
    expect(source.stored.status).toBe('missed');
    await waitFor(() => expect(page.findOne.mock.calls.length).toBeGreaterThan(reads));

    const second = await page.run(action);
    expect(second.success).toBe(true);
    expect(source.stored.status).toBe('done');
    expect(second.undo?.undoData).toEqual({ status: 'missed' });
  });

  it('judges an action without a row by this page\'s record', async () => {
    const source = server({ id: RECORD_ID, name: 'Intro call', status: 'open' });
    const page = await openPage({ ...source.stored }, source.update);
    source.colleague({ status: 'missed' });
    const refused = await page.run({ bodyExtra: { status: 'done' } });
    expect(refused).toMatchObject({ success: false, error: 'This record was modified by someone else' });
    expect(source.stored.status).toBe('missed');
  });

  it('judges a related list\'s row by that row, never by the page\'s record', async () => {
    const source = server({ id: 'n1', body: 'Old', tag: 'a' });
    const row = { ...source.stored };
    const page = await openPage({ id: RECORD_ID, name: 'Intro call', updated_at: 'page' }, source.update);
    source.colleague({ tag: 'b' });
    const result = await page.run({
      objectName: 'crm_note', recordId: 'n1',
      actionParams: [{ field: 'body', defaultFromRow: true }, { field: 'tag', defaultFromRow: true }] as never,
      params: { _rowRecord: row, body: 'Mine', tag: 'a' },
    } as Partial<ActionDef>);
    expect(result.success).toBe(true);
    expect(source.update.mock.calls[0]).toEqual(['crm_note', 'n1', { body: 'Mine' }, { ifMatch: 'v1' }]);
    expect(source.stored).toMatchObject({ body: 'Mine', tag: 'b' });
  });
});
