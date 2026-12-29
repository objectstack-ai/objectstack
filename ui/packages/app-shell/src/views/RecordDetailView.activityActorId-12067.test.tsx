/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#12067 — the console record page's activity feed names the user
 * behind a `sys_activity` row that carries `actor_id` and no `actor_name`.
 *
 * On `@objectstack/*` 17.7.0 the audit writer fills `actor_id` (a lookup to
 * `sys_user`) and never `actor_name` (objectstack#22510). The page builds its
 * feed items with `activityRowToFeedItem`, which read `actor_name` alone, so
 * every such row read "System". The constructor now names the expanded
 * `actor_id`, and this page's `sys_activity` read asks for that expansion.
 *
 * The data source answers the way objectql does: a read that passes
 * `$expand: ['actor_id']` gets the user's record in place of the id, and a
 * read without it gets the bare id, so the pin goes red if the page stops
 * asking.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';
import { I18nProvider } from '@object-ui/i18n';
// Paid at collection, not inside a clocked case: the page reaches this module lazily.
import '@objectstack/formula/eval-permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u-me', name: 'Viewer', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => vi.fn(),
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

// Orthogonal chrome, stubbed so the only asynchrony in this file is the feed.
vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionParamDialog', () => ({ ActionParamDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

import { RecordDetailView } from './RecordDetailView';

const OBJECT_NAME = 'crm_lead';
const RECORD_ID = 'rec-1';
const ADA = { id: 'u-ada', name: 'Ada Lovelace' };

const ACTIVITY_ROWS = [
  {
    id: 'a-1',
    type: 'updated',
    summary: 'Stage changed',
    timestamp: '2026-01-02T00:00:00.000Z',
    actor_id: 'u-ada',
  },
];

function makeDataSource(
  activityRows: ReadonlyArray<Record<string, unknown>> = ACTIVITY_ROWS,
  others: Record<string, ReadonlyArray<Record<string, unknown>>> = {},
) {
  return {
    find: vi.fn((objectName: string, params: { $expand?: string[] } = {}) =>
      Promise.resolve({
        data:
          objectName === 'sys_activity'
            ? activityRows.map((r) =>
                params.$expand?.includes('actor_id') ? { ...r, actor_id: ADA } : { ...r },
              )
            : (others[objectName] ?? []),
      }),
    ),
    create: vi.fn(async (_o: string, row: any) => row),
    findOne: vi.fn(async (_o: string, recordId: string) => ({
      id: recordId,
      name: `Record ${recordId}`,
    })),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Lead',
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
  },
];

function makeMetadata() {
  return {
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
}

beforeEach(() => {
  cleanup();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // Unrelated chrome (approvals, favourites…) reaches for the platform API.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the record page feed names the actor of an id-only activity row (objectui#12067)', () => {
  it('reads `sys_activity` with `actor_id` expanded and shows the user, not "System"', async () => {
    const dataSource = makeDataSource();
    render(
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <RecordDetailView
            dataSource={dataSource}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={OBJECT_NAME}
            recordIdOverride={RECORD_ID}
            embedded
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText('Stage changed')).toBeTruthy();
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    expect(screen.queryByText('System')).toBeNull();

    await waitFor(() => {
      const reads = dataSource.find.mock.calls.filter((c: unknown[]) => c[0] === 'sys_activity');
      expect(reads).toHaveLength(1);
      expect(reads[0][1].$expand).toEqual(['actor_id']);
    });
  });
});

describe('the record page feed names the AI employee and the run behind a write (objectstack#41776)', () => {
  const agentRow = (id: string, actor: string, runId: string, timestamp: string) => ({
    id,
    type: 'updated',
    summary: 'AI summary updated',
    timestamp,
    actor_id: id === 'a-try' ? 'u-admin' : 'u-bot',
    actor_name: actor,
    metadata: JSON.stringify({
      old: null, new: {}, performed_by: 'ticket_summarizer', performed_by_name: 'Ticket summarizer', agent_run_id: runId,
    }),
  });

  it('a try-run and a background run each read as the agent, the subject it ran as, and the run', async () => {
    const dataSource = makeDataSource([
      agentRow('a-try', 'Dev Admin', 'run_try_7', '2026-01-02T00:00:00.000Z'),
      agentRow('a-bg', 'Summary service account', 'run_bg_8', '2026-01-03T00:00:00.000Z'),
    ]);
    render(
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <RecordDetailView
            dataSource={dataSource}
            objects={OBJECTS}
            onEdit={() => {}}
            objectNameOverride={OBJECT_NAME}
            recordIdOverride={RECORD_ID}
            embedded
          />
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );

    // The actor, then the run as its own piece (objectstack#41776).
    expect(await screen.findByText('AI employee Ticket summarizer (as Dev Admin)')).toBeTruthy();
    expect(screen.getByText('AI employee Ticket summarizer (as Summary service account)')).toBeTruthy();
    const runs = Array.from(document.querySelectorAll('[data-stream-agent-run]')).map((el) => el.textContent);
    expect(runs.sort()).toEqual(['· run run_bg_8', '· run run_try_7']);
  });
});

describe('the record page feed names an application the person connected over OAuth (objectstack#42850)', () => {
  const priyaRow = (id: string, timestamp: string, meta: Record<string, unknown>) => ({
    id,
    type: 'updated',
    summary: 'Credit limit raised',
    timestamp,
    actor_id: 'u-priya',
    actor_name: 'Priya Shah',
    metadata: JSON.stringify({ old: null, new: {}, performed_by: 'cli_0b1c2d3e4f', on_behalf_of: 'u-priya', ...meta }),
  });

  // Chinese as well: the English pack spells the renderer's own fallback, so
  // only another language says the page hands its translated texts over.
  it.each([
    ['en', 'Claude (as Priya Shah)', 'Connected app (as Priya Shah)'],
    ['zh', 'Claude（以 Priya Shah 身份）', '已连接的应用（以 Priya Shah 身份）'],
  ])('%s: reads the application beside the person, and the generic words on a row written before the name was recorded', async (language, named, older) => {
    const dataSource = makeDataSource([
      priyaRow('a-named', '2026-01-02T00:00:00.000Z', { performed_by_client_name: 'Claude' }),
      priyaRow('a-older', '2026-01-03T00:00:00.000Z', {}),
    ]);
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
        <MetadataCtx.Provider value={makeMetadata()}>
          <RecordDetailView
            dataSource={dataSource}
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

    expect(await screen.findByText(named)).toBeTruthy();
    expect(screen.getByText(older)).toBeTruthy();
    expect(screen.queryByText('Priya Shah')).toBeNull();
  });
});

describe('the Changes filter reads the same actor as the activity row (objectstack#42850)', () => {
  // The filter's rows are the ledger's: the object keeps its field history, and
  // this stack has the ledger.
  const TRACKED = [
    {
      ...OBJECTS[0],
      enable: { trackHistory: true },
      fields: { ...OBJECTS[0].fields, credit_limit: { type: 'text', label: 'Credit limit' } },
    },
    { name: 'sys_audit_log', label: 'Audit log', fields: { id: { type: 'text' } } },
  ];
  const OAUTH = { performed_by: 'cli_0b1c2d3e4f', on_behalf_of: 'u-priya' };
  // Ten minutes apart, on one day: each write is its own pair.
  const WRITES: Array<[string, Record<string, unknown>]> = [
    ['1', { ...OAUTH, performed_by_client_name: 'Claude' }],
    ['2', OAUTH],
    ['3', { ...OAUTH, performed_by_client_name: 'Claude', impersonated_by: 'u-admin' }],
    ['4', {}],
  ];
  const when = (id: string) => `2026-01-02T00:${id}0:00.000Z`;

  it.each([
    ['en', 'Changes', ['Priya Shah', 'Claude (as Dev Admin on behalf of Priya Shah)', 'Connected app (as Priya Shah)', 'Claude (as Priya Shah)']],
    ['zh', '变更', ['Priya Shah', 'Claude（以 Dev Admin 代 Priya Shah 操作身份）', '已连接的应用（以 Priya Shah 身份）', 'Claude（以 Priya Shah 身份）']],
  ])('%s: named, generic, impersonated and the person\'s own', async (language, chip, expected) => {
    const dataSource = makeDataSource(
      WRITES.map(([id, meta]) => ({
        id: `a-${id}`,
        type: 'updated',
        summary: `Change ${id}`,
        timestamp: when(id),
        actor_id: 'u-priya',
        actor_name: 'Priya Shah',
        metadata: JSON.stringify({ ...meta, ...('impersonated_by' in meta ? { impersonated_by_name: 'Dev Admin' } : {}) }),
      })),
      {
        sys_audit_log: WRITES.map(([id, meta]) => ({
          id,
          action: 'update',
          created_at: when(id),
          user_id: 'u-priya',
          old_value: JSON.stringify({ credit_limit: '40000' }),
          new_value: JSON.stringify({ credit_limit: '60000' }),
          metadata: Object.keys(meta).length > 0 ? JSON.stringify(meta) : null,
        })),
        sys_user: [{ id: 'u-priya', name: 'Priya Shah' }, { id: 'u-admin', name: 'Dev Admin' }],
      },
    );
    render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }}>
        <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}?related=timeline`]}>
          <MetadataCtx.Provider value={{ ...makeMetadata(), objects: TRACKED }}>
            <RecordDetailView
              dataSource={dataSource}
              objects={TRACKED}
              onEdit={() => {}}
              objectNameOverride={OBJECT_NAME}
              recordIdOverride={RECORD_ID}
              embedded
            />
          </MetadataCtx.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );

    const actors = () => Array.from(document.querySelectorAll('[data-stream-actor]')).map((el) => el.textContent);
    const chipButton = await screen.findByRole('button', { name: chip });
    await waitFor(() => expect(actors()).toEqual(expected));
    fireEvent.click(chipButton);
    await waitFor(() => expect(chipButton.getAttribute('aria-pressed')).toBe('true'));
    expect(document.querySelectorAll('[data-stream-row]')).toHaveLength(4);
    expect(actors()).toEqual(expected);
  });
});
