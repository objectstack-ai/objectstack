/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#46838, ruling 8296524382 — the record page's own `api` handler
 * sends an endpoint the current value of a param its dialog was filled with and
 * nobody entered, as the list's does. The rule is `currentActionValues`; its
 * cases are in `useConsoleActionRuntime.endpointOldValue-46838`.
 */

import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, waitFor, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { request } = vi.hoisted(() => ({
  request: vi.fn(async (_url: string, _init?: { body?: string }) =>
    new Response(JSON.stringify({ success: true, data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => request,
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

const OBJECT_NAME = 'sso_provider';
const RECORD_ID = 'sso-1';
const TARGET = '/api/v1/auth/sso/update-provider';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Sign-in provider',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      allow_jit: { type: 'boolean', label: 'Allow sign-up' },
      skip_user_info: { type: 'boolean', label: 'Skip user info' },
    },
  },
  { name: 'team', label: 'Team', fields: { name: { type: 'text', label: 'Name' }, code: { type: 'text', label: 'Code' } } },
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
  { name: 'name', field: 'name', defaultFromRow: true },
  { name: 'allowJit', field: 'allow_jit', defaultFromRow: true },
  { name: 'skipUserInfo', field: 'skip_user_info', defaultFromRow: true },
];
const ROW = { id: RECORD_ID, name: 'Okta', allow_jit: true, skip_user_info: false };

/** Mounts the page on `page` and answers its `api` handler once the record is here. */
async function openPage(page: Record<string, unknown>) {
  const findOne = vi.fn(async (_object: string, _id: string): Promise<unknown> => ({ ...page }));
  render(
    <I18nProvider config={EN} persistLanguage={false}>
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}`]}>
        <MetadataCtx.Provider value={METADATA}>
          <RecordDetailView
            dataSource={{ find: vi.fn(async () => ({ data: [] })), findOne, create: vi.fn(), update: vi.fn(), delete: vi.fn() }}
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
        result = await pick()!({ type: 'api', name: 'edit_options', target: TARGET, ...action } as ActionDef, {} as never);
      });
      return result;
    },
  };
}

const sent = () => JSON.parse(request.mock.calls.find(([url]) => String(url).endsWith(TARGET))![1]!.body!);

afterEach(() => { cleanup(); captured.length = 0; request.mockClear(); });

describe('RecordDetailView `api` handler — an endpoint gets the current value of what nobody entered (objectstack#46838)', () => {
  it('sends the colleague\'s newer value of a param left as it was filled, under the param\'s own name', async () => {
    const page = await openPage(ROW);
    page.findOne.mockClear();
    page.findOne.mockImplementation(async () => ({ ...ROW, name: 'Theirs', skip_user_info: true }));
    const result = await page.run({
      actionParams: PARAMS as never, params: { _rowRecord: ROW, name: 'Mine', allowJit: true, skipUserInfo: false },
    });
    expect(result.success).toBe(true);
    expect(sent()).toEqual({ name: 'Mine', allowJit: true, skipUserInfo: true });
    expect(page.findOne.mock.calls[0]).toEqual([OBJECT_NAME, RECORD_ID]);
  });

  it('sends what it sent before when the read fails', async () => {
    const page = await openPage(ROW);
    page.findOne.mockRejectedValue(new Error('offline'));
    const result = await page.run({
      actionParams: PARAMS as never, params: { _rowRecord: ROW, name: 'Mine', allowJit: true, skipUserInfo: false },
    });
    expect(result.success).toBe(true);
    expect(sent()).toEqual({ name: 'Mine', allowJit: true, skipUserInfo: false });
  });

  it('reads a related list\'s row, not the page\'s record, for an action on that row', async () => {
    const page = await openPage(ROW);
    page.findOne.mockClear();
    page.findOne.mockImplementation(async (object) => (object === 'team' ? { id: 't1', name: 'Old', code: 'NEW' } : { ...ROW }));
    await page.run({
      objectName: 'team', recordId: 't1',
      actionParams: [{ field: 'name', defaultFromRow: true }, { field: 'code', defaultFromRow: true }] as never,
      params: { _rowRecord: { id: 't1', name: 'Old', code: 'OLD' }, name: 'Mine', code: 'OLD' },
    } as Partial<ActionDef>);
    expect(sent()).toEqual({ name: 'Mine', code: 'NEW' });
    expect(page.findOne.mock.calls[0]).toEqual(['team', 't1']);
  });

  it('reads nothing for an action without a param filled from the row', async () => {
    const page = await openPage(ROW);
    page.findOne.mockClear();
    await page.run({ actionParams: [{ name: 'note', type: 'text' }] as never, params: { _rowRecord: ROW, note: 'Hi' } });
    expect(sent()).toEqual({ note: 'Hi' });
    expect(page.findOne).not.toHaveBeenCalled();
  });
});
