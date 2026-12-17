/**
 * `RecordDetailView`'s param-collection handler — the SECOND reader of the
 * param dialog's seam — hands the dialog the companion
 * `resolveParamDialogCompanion` picks, as `useConsoleActionRuntime`'s does
 * (objectstack#30205). The record header's `action:bar` stamps the page's
 * record into `params._rowRecord`, which is the row the companion reads.
 * The harness is the one `RecordDetailView.paramCancelText-28879.test.tsx`
 * mounts.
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

/**
 * Capture the state the param dialog is handed — it IS the assertion subject.
 * The sibling dialogs are orthogonal chrome, stubbed like the other
 * RecordDetailView suites do.
 */
let paramDialogState: any = null;
vi.mock('./ActionParamDialog', () => ({
  ActionParamDialog: ({ state }: any) => {
    if (state?.open) paramDialogState = state;
    return null;
  },
}));
vi.mock('./ActionConfirmDialog', () => ({ ActionConfirmDialog: () => null }));
vi.mock('./ActionResultDialog', () => ({ ActionResultDialog: () => null }));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// Importing the client modal transport for real drags in <ModalForm> and the
// whole plugin-form graph — same posture as the modal-dispatch suite.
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

/**
 * Capture every <ActionProvider>'s props while keeping the real provider. The
 * record page's own provider is the one whose CONTEXT carries this record, so
 * the selector below picks it even if a nested surface mounts one of its own.
 * `useObjectLabel` stays real except `actionCancelText` and `actionPreflight`, and
 * `useObjectTranslation` stays real except its `language`, so an inline locale
 * map has a non-default language to collapse to.
 */
const captured: Array<{ onParamCollection: any; context: any }> = [];
/** The bundle, keyed `KEY_OBJECT|ACTION` (`global` for no key object). */
let bundle: Record<string, string> = {};
const asked: Array<{ objectName: string | undefined; actionName: string | undefined; fallback: unknown }> = [];
const LANGUAGE = 'zh-CN';
/** Preflight row labels, keyed `KEY_OBJECT|ACTION|PATH` (`global` for no key object). */
let preflightLabels: Record<string, string> = {};
const preflightAsked: Array<{ objectName: string | undefined; actionName: string | undefined }> = [];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    ActionProvider: (props: any) => {
      captured.push({ onParamCollection: props.onParamCollection, context: props.context });
      return React.createElement(actual.ActionProvider as any, props);
    },
    SchemaRenderer: () => null,
    // The REAL resolvers, with `actionCancelText` standing in for the bundle
    // so this file pins what the handler asks and passes on; the bundle node
    // lookup is `@object-ui/i18n`'s own pin.
    useObjectLabel: () => ({
      ...actual.useObjectLabel(),
      actionCancelText: (objectName: string | undefined, actionName: string | undefined, fallback?: string) => {
        asked.push({ objectName, actionName, fallback });
        return bundle[`${objectName ?? 'global'}|${actionName}`] ?? (fallback || undefined);
      },
      actionPreflight: (objectName: string | undefined, actionName: string | undefined, spec: any) => {
        preflightAsked.push({ objectName, actionName });
        if (!spec || !Array.isArray(spec.fields)) return spec;
        return {
          ...spec,
          fields: spec.fields.map((field: any) => {
            const label = preflightLabels[`${objectName ?? 'global'}|${actionName}|${field.path}`];
            return label ? { ...field, label } : field;
          }),
        };
      },
    }),
    useObjectTranslation: () => ({ ...actual.useObjectTranslation(), language: LANGUAGE }),
  };
});

import { MetadataCtx } from '@object-ui/react';
import { ActionRunner, type PreflightReadFiller } from '@object-ui/core';
import { RecordDetailView } from './RecordDetailView';
// The schema module `resolveParamDialogCompanion` loads with `import()`
// (#40029), loaded before the first test: the collect step below waits a fixed
// flush, which a cold load can outlast under a busy runner.
import '../specUiSchemas';

const OBJECT_NAME = 'sys_user';
const RECORD_ID = 'u_lee';

const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'User',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
    },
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

const PARAMS = [{ name: 'subject', label: 'Subject', type: 'text' }] as any[];

function makeDataSource() {
  return {
    find: vi.fn(async () => ({ data: [] })),
    findOne: vi.fn(async () => ({ id: RECORD_ID, name: 'Intro call' })),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/** The record page's OWN `onParamCollection` — the provider given this record. */
function recordPageParamCollection() {
  return [...captured]
    .reverse()
    .find((c) => c.onParamCollection && c.context?.record?.id === RECORD_ID)?.onParamCollection;
}

/**
 * Mount the view, then drive its `onParamCollection` the way `DeclaredActionsBar`
 * does and read back the state the dialog received. The promise stays pending —
 * that is the real shape too: nothing is POSTed until the dialog's own Confirm.
 */
async function collectParams(dispatch: Record<string, unknown>, interpolate?: (text: string) => string, interpolateRead?: unknown) {
  render(
    <MemoryRouter initialEntries={[`/app/demo/${OBJECT_NAME}/${RECORD_ID}`]}>
      <MetadataCtx.Provider value={METADATA}>
        <RecordDetailView
          dataSource={makeDataSource()}
          objects={OBJECTS}
          onEdit={() => {}}
          objectNameOverride={OBJECT_NAME}
          recordIdOverride={RECORD_ID}
          embedded
        />
      </MetadataCtx.Provider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(recordPageParamCollection()).toBeTruthy());
  const collect = recordPageParamCollection()!;
  paramDialogState = null;
  await act(async () => {
    void collect(PARAMS, dispatch as any, interpolate, undefined, interpolateRead);
    await Promise.resolve();
  });
}

beforeEach(() => {
  cleanup();
  captured.length = 0;
  paramDialogState = null;
  bundle = {};
  asked.length = 0;
  preflightLabels = {};
  preflightAsked.length = 0;
  // Unrelated chrome on this view (approvals, favourites, …) reaches for the
  // platform API; in jsdom that is a real socket. Answer it locally so the only
  // asynchrony left is the record load the capture waits on.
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
});

describe('RecordDetailView — the ban dialog\'s companion (objectstack#30205)', () => {
  it('hands the ban dialog the assigned-work panel for the page\'s user', async () => {
    await collectParams({ name: 'ban_user', label: 'Ban User', objectName: OBJECT_NAME, params: { _rowRecord: { id: RECORD_ID } } });
    expect(paramDialogState.companion).toEqual({ kind: 'user-assigned-work', userId: RECORD_ID });
  });

  it('CONTROL: another sys_user action carries no companion', async () => {
    await collectParams({ name: 'unban_user', label: 'Unban User', objectName: OBJECT_NAME, params: { _rowRecord: { id: RECORD_ID } } });
    expect(paramDialogState.companion).toBeUndefined();
  });
});

describe('RecordDetailView — the declared preflight read (objectstack#31808)', () => {
  const PREFLIGHT = { read: { url: '/api/v1/notes/plan?name=${ctx.record.name}&subject=${param.subject}' } };

  it('hands the dialog the action\'s preflight, judged by the spec, with the runner\'s filler', async () => {
    const fill = () => '/api/v1/notes/plan';
    await collectParams({ name: 'send_note', label: 'Send', objectName: OBJECT_NAME, preflight: PREFLIGHT }, undefined, fill);
    expect(paramDialogState.companion).toMatchObject({ kind: 'preflight', judged: { ok: true } });
    expect(paramDialogState.companion.interpolateRead).toBe(fill);
  });

  it('a header dispatch binds `${ctx.record.FIELD}` to the record the page loaded', async () => {
    await collectParams({ name: 'send_note', label: 'Send', objectName: OBJECT_NAME, preflight: PREFLIGHT });
    // The runner the page's own provider builds, from the context it is handed:
    // a header dispatch carries no row, so `ctx.record` is that context's record.
    const context = [...captured].reverse().find((c) => c.context?.record?.id === RECORD_ID)?.context;
    await waitFor(() => expect(context?.record?.name).toBe('Intro call'));
    const runner = new ActionRunner(context);
    let fill: PreflightReadFiller | undefined;
    runner.registerHandler('api', vi.fn(async () => ({ success: true })));
    runner.setParamCollectionHandler(async (_p, _a, _i, _r, interpolateRead) => {
      fill = interpolateRead;
      return null;
    });
    await runner.execute({ type: 'api', name: 'send_note', target: '/api/v1/x', params: PARAMS, preflight: PREFLIGHT } as never);
    expect(fill!(PREFLIGHT.read.url, { subject: 'Hello' })).toBe('/api/v1/notes/plan?name=Intro%20call&subject=Hello');
  });
});

describe('RecordDetailView — the preflight rows read the bundle (objectstack#31937)', () => {
  const PREFLIGHT = {
    read: { url: '/api/v1/notes/plan?subject=${param.subject}' },
    fields: [
      { path: 'plan.total', label: 'Total' },
      { path: 'plan.note', label: { en: 'Note', 'zh-CN': '备注' } },
    ],
  };

  it('hands the companion the localized rows, asked on the action\'s own object', async () => {
    preflightLabels = { [`${OBJECT_NAME}|send_note|plan.total`]: '合计' };
    await collectParams({ name: 'send_note', label: 'Send', objectName: OBJECT_NAME, preflight: PREFLIGHT });
    expect(preflightAsked).toEqual([{ objectName: OBJECT_NAME, actionName: 'send_note' }]);
    expect(paramDialogState.companion.judged).toMatchObject({ ok: true });
    expect(paramDialogState.companion.judged.preflight.fields).toEqual([
      { path: 'plan.total', label: '合计' },
      // No bundle string: the authored inline map goes on as written.
      { path: 'plan.note', label: { en: 'Note', 'zh-CN': '备注' } },
    ]);
  });

  it('CONTROL: an action that declares no preflight asks nothing', async () => {
    await collectParams({ name: 'send_note', label: 'Send', objectName: OBJECT_NAME });
    expect(preflightAsked).toEqual([]);
    expect(paramDialogState.companion).toBeUndefined();
  });
});
