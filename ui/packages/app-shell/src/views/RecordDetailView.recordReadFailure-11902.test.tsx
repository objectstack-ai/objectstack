/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11902 — the record page says what its record read actually answered:
 * no access, not found, or could not load.
 *
 * The page's record load mapped EVERY rejection to `missing`, so a viewer whose
 * read was refused (403 `PERMISSION_DENIED`) was told the record "does not
 * exist or may have been deleted" — measured in a real browser against a
 * published 17.7.0 server by objectui#11878's run — and so was a viewer whose
 * read failed in transit or on a 5xx, where the page told them to stop trying.
 *
 * This file mounts the REAL page over the REAL `ObjectStackAdapter`, with only
 * the HTTP transport doubled, so each answer reaches the page in the shape the
 * adapter really hands it (measured before the fix, same harness):
 *
 *   - 403 → rejects with `httpStatus: 403`, `code: 'PERMISSION_DENIED'`;
 *   - 404 → RESOLVES `null` on both read paths (the `$expand` list read and the
 *     by-id GET), which is why `missing` stays the not-found state;
 *   - 500 → rejects with `httpStatus: 500`;
 *   - a transport failure → rejects with the `TypeError` `fetch` threw.
 *
 * The object declares a lookup, so the page's read takes the `$expand` path —
 * the one whose non-404 failure the adapter retries as a by-id GET before it
 * rejects (two wire requests for ONE page read). The pins count the page's
 * reads at the adapter, not at the wire, so they say how often the PAGE asked.
 * Since objectstack#27627 the open's read is the record page payload
 * (`getRecordPage`, which answers each status as the record read does) and a
 * Retry is the record alone with what lets the reader read it, which the failed
 * open never said (`getRecordPage` again, objectstack#46763); both are counted.
 *
 * Copy is asserted in `en` and `zh`, from the packs (no `defaultValue` path):
 * each answer renders its own state, a refusal names the object and never says
 * "not found", a failure offers a Retry that re-runs the page's own read, and
 * the two controls — a 404 and a found record — render as they did before.
 */
// The source loads these on demand; loading them here keeps that out of a test's time limit.
import '@objectstack/formula/eval-permissions';
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

import { MetadataCtx, notifyDataChanged } from '@object-ui/react';
import { I18nProvider, type I18nConfig } from '@object-ui/i18n';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { REMEMBERED_PAGE_STATE } from '../components/RememberedPageFallback';
import { RecordDetailView } from './RecordDetailView';

const BASE = 'http://test.local';
const OBJECT = 'probe_invoice';
const REC = 'inv-11902';
const RECORD = { id: REC, name: 'Acme invoice', account: null };

const objectDef = {
  name: OBJECT,
  label: 'Invoice',
  managedBy: 'platform',
  fields: {
    id: { label: 'Id', type: 'text' },
    name: { label: 'Name', type: 'text' },
    account: { label: 'Account', type: 'lookup', reference: 'probe_account' },
  },
};

/** What the server answers for this object's record reads. */
type Answer = 'ok' | 'forbidden' | 'notFound' | 'serverError' | 'network';
let answer: Answer = 'ok';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * One transport for the adapter and for the page's global-`fetch` side reads.
 * Stubbed at module scope and never torn down, so no late side read can reach
 * a real socket after a test ends (the network-escape guard, objectui#6640).
 */
const transport = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const path = url.replace(BASE, '');
  if (path.endsWith('/api/v1/discovery')) {
    return json(200, { success: true, data: { capabilities: {}, routes: {} } });
  }
  if (path.startsWith(`/api/v1/data/${OBJECT}`)) {
    switch (answer) {
      // The refusal as the server sends it (measured on objectui#11878).
      case 'forbidden':
        return json(403, { error: `Permission denied: read on ${OBJECT}`, code: 'PERMISSION_DENIED', object: OBJECT });
      case 'notFound':
        return json(404, { error: 'Record not found', code: 'RECORD_NOT_FOUND' });
      // objectstack#29704 — the runtime dispatcher's wrapped envelope: a code
      // and a sentence the page now shows.
      case 'serverError':
        return json(500, {
          success: false,
          error: { code: 'INTERNAL_ERROR', message: 'The invoice store is restarting', httpStatus: 500 },
        });
      case 'network':
        throw new TypeError('Failed to fetch');
      default:
        return path.includes('?')
          ? json(200, { success: true, data: { records: [RECORD], total: 1 } })
          : json(200, { success: true, data: { object: OBJECT, id: REC, record: RECORD } });
    }
  }
  if (path.endsWith('/security/explain')) return json(200, { allowed: true });
  return json(200, { success: true, data: [] });
});
vi.stubGlobal('fetch', transport);

const EN: I18nConfig = { defaultLanguage: 'en', detectBrowserLanguage: false };
/** `zh`, with the object's label translated, so the copy shows WHICH label it names. */
const ZH: I18nConfig = {
  defaultLanguage: 'zh',
  detectBrowserLanguage: false,
  resources: { zh: { probe: { objects: { [OBJECT]: { label: '发票' } } } } },
};

const NOT_FOUND_EN = 'Record not found';
const NOT_FOUND_DESCRIPTION_EN = 'The record you are looking for does not exist, may have been deleted, or you may not have access to it.';
const NOT_FOUND_ZH = '未找到记录';

/** Open the record page; returns the adapter's two record reads, spied, to count the page's reads. */
async function openRecordPage(config: I18nConfig = EN, state?: object, { embedded = false, known = true } = {}) {
  // The definition as the server serves it in the session's language: a `zh`
  // session holds the `zh` label (objectstack#30390).
  const def = config === ZH ? { ...objectDef, label: '发票' } : objectDef;
  const ds = new ObjectStackAdapter({ baseUrl: BASE, fetch: transport, autoReconnect: false });
  await ds.connect();
  // Object metadata is the metadata service's business, not this file's.
  (ds as unknown as { getObjectSchema: () => Promise<unknown> }).getObjectSchema = async () => def;
  const findOne = vi.spyOn(ds, 'findOne');
  const getRecordPage = vi.spyOn(ds, 'getRecordPage');
  const metadata = {
    objects: [def], pages: [], loading: false, error: null,
    refresh: async () => {}, invalidate: () => {},
    ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
  } as never;
  render(
    <I18nProvider config={config} persistLanguage={false}>
      <MemoryRouter initialEntries={[{ pathname: `/apps/demo/${OBJECT}/record/${REC}`, state }]}>
        <MetadataCtx.Provider value={metadata}>
          {/* The record page, and the two places its not-found state leads: the object's list and Home. */}
          <Routes>
            <Route path="/apps/demo" element={<h1>Landing</h1>} />
            <Route path={`/apps/demo/${OBJECT}`} element={<h1>Invoice list</h1>} />
            <Route path="/home" element={<h1>Home page</h1>} />
            {/* The console's record route: the list link is built from its `:appName`. */}
            <Route
              path="/apps/:appName/:objectName/record/:recordId"
              element={
                <RecordDetailView
                  dataSource={ds as never}
                  objects={(known ? [def] : []) as never}
                  embedded={embedded}
                  onEdit={() => {}}
                  objectNameOverride={OBJECT}
                  recordIdOverride={REC}
                />
              }
            />
          </Routes>
        </MetadataCtx.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  return { findOne, getRecordPage };
}

type Spied = { mock: { calls: unknown[][] } };
const pageReads = ({ findOne, getRecordPage }: { findOne: Spied; getRecordPage: Spied }) =>
  [...findOne.mock.calls, ...getRecordPage.mock.calls].filter(([object, id]) => object === OBJECT && id === REC).length;

const absent = (text: string | RegExp) => expect(screen.queryAllByText(text)).toHaveLength(0);

afterEach(() => {
  cleanup();
  answer = 'ok';
});

describe('a refused read renders a no-access state that names the object (objectui#11902)', () => {
  it('en: 403 PERMISSION_DENIED → "You don’t have access to Invoice records", never not-found', async () => {
    answer = 'forbidden';
    const reads = await openRecordPage(EN);

    const state = await screen.findByTestId('record-access-denied', undefined, { timeout: 5000 });
    expect(state).toHaveTextContent('You don’t have access to Invoice records');
    expect(state).toHaveTextContent(
      'You don’t have permission to view records of this type. Contact your administrator if you think you should have access.',
    );
    absent(NOT_FOUND_EN);
    absent(/may have been deleted/);
    // A permission decision is not retryable: no Retry is offered.
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull();
    // The page asked once; the refusal set off no re-read of its own.
    expect(pageReads(reads)).toBe(1);
  });

  it('zh: 403 → "无权访问发票记录", naming the object by its translated label', async () => {
    answer = 'forbidden';
    await openRecordPage(ZH);

    expect(await screen.findByText('无权访问发票记录', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('你没有查看此类记录的权限。如需访问，请联系管理员。')).toBeInTheDocument();
    absent(NOT_FOUND_ZH);
    absent(/已被删除/);
  });
});

describe('a failed load renders a retryable load error, not not-found (objectui#11902)', () => {
  it('en: a 5xx → "Couldn’t load this record" with Retry; a Retry that succeeds renders the record', async () => {
    answer = 'serverError';
    const reads = await openRecordPage(EN);
    const { findOne, getRecordPage } = reads;

    const state = await screen.findByTestId('record-load-failed', undefined, { timeout: 5000 });
    expect(state).toHaveTextContent('Couldn’t load this record');
    // objectstack#29704 — the server answered: its sentence and code, not the network advice.
    expect(state).toHaveTextContent('The invoice store is restarting');
    expect(screen.getByTestId('record-load-failed-code')).toHaveTextContent('INTERNAL_ERROR');
    expect(state).not.toHaveTextContent(/connection/);
    absent(NOT_FOUND_EN);
    absent(/may have been deleted/);
    expect(pageReads(reads)).toBe(1);

    // The server recovers; Retry re-runs the page's own read, once. The click
    // handler calls the load synchronously, so the count is read right after
    // it — before the recovered page mounts blocks that read on their own.
    answer = 'ok';
    fireEvent.click(screen.getByRole('button', { name: /Retry/ }));
    expect(pageReads(reads)).toBe(2);
    // The retry is the SAME record read: the same object, id and expansion as
    // the open's payload asked.
    expect(getRecordPage.mock.calls[0].slice(0, 2)).toEqual([OBJECT, REC]);
    expect(getRecordPage.mock.calls[1]).toEqual([
      OBJECT, REC, { expand: (getRecordPage.mock.calls[0][2] as any).expand, related: [], readBasis: true },
    ]);
    expect(findOne).not.toHaveBeenCalled();

    expect((await screen.findAllByText(RECORD.name, undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(screen.queryByTestId('record-load-failed')).toBeNull();
  });

  it('en: a transport failure → the same retryable load error', async () => {
    answer = 'network';
    await openRecordPage(EN);

    const state = await screen.findByTestId('record-load-failed', undefined, { timeout: 5000 });
    expect(state).toHaveTextContent('Couldn’t load this record');
    // No answer came back: the network sentence, and no code (objectstack#29704).
    expect(state).toHaveTextContent('Something went wrong while loading it. Check your connection and try again.');
    expect(screen.queryByTestId('record-load-failed-code')).toBeNull();
    expect(screen.getByRole('button', { name: /Retry/ })).toBeInTheDocument();
    absent(NOT_FOUND_EN);
  });

  it('zh: a 5xx → "无法加载此记录" with the pack’s Retry', async () => {
    answer = 'serverError';
    await openRecordPage(ZH);

    expect(await screen.findByText('无法加载此记录', undefined, { timeout: 5000 })).toBeInTheDocument();
    // objectstack#29704 — the server's sentence and code, never 请检查网络连接后重试.
    expect(screen.getByText('The invoice store is restarting')).toBeInTheDocument();
    expect(screen.getByTestId('record-load-failed-code')).toHaveTextContent('INTERNAL_ERROR');
    absent(/请检查网络连接/);
    expect(screen.getByRole('button', { name: /重试/ })).toBeInTheDocument();
    absent(NOT_FOUND_ZH);
  });

  it('zh: a transport failure keeps 「请检查网络连接后重试」, the sentence for a request with no answer', async () => {
    answer = 'network';
    await openRecordPage(ZH);

    expect(await screen.findByText('无法加载此记录', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('加载时出错。请检查网络连接后重试。')).toBeInTheDocument();
    expect(screen.queryByTestId('record-load-failed-code')).toBeNull();
  });
});

describe('controls: not-found and a found record render as before (objectui#11902)', () => {
  it('a 404 (the adapter resolves null) still renders today’s not-found copy', async () => {
    answer = 'notFound';
    await openRecordPage(EN);

    expect(await screen.findByText(NOT_FOUND_EN, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(NOT_FOUND_DESCRIPTION_EN)).toBeInTheDocument();
    expect(screen.queryByTestId('record-access-denied')).toBeNull();
    expect(screen.queryByTestId('record-load-failed')).toBeNull();
  });

  it('a found record renders the page, with none of the three states', async () => {
    answer = 'ok';
    await openRecordPage(EN);

    expect((await screen.findAllByText(RECORD.name, undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    await waitFor(() => expect(screen.queryByTestId('record-access-denied')).toBeNull());
    expect(screen.queryByTestId('record-load-failed')).toBeNull();
    absent(NOT_FOUND_EN);
  });
});

describe('the not-found state offers a way out: the object list, then Home (objectstack#32157)', () => {
  it('Back to the list opens the object list', async () => {
    answer = 'notFound';
    await openRecordPage(EN);

    const state = await screen.findByTestId('record-not-found', undefined, { timeout: 5000 });
    expect(state).toHaveTextContent(NOT_FOUND_EN);
    fireEvent.click(screen.getByRole('link', { name: /^Back to Invoice/ }));
    expect(await screen.findByRole('heading', { name: 'Invoice list' })).toBeInTheDocument();
  });

  // objectstack#37163 — on a desktop (jsdom's 1024 px) the way home names the
  // app start page Home now is; the phone CONTROL is in `NotFoundState.test`.
  it('the way home (「Back to app start page」 on a desktop) opens Home', async () => {
    answer = 'notFound';
    await openRecordPage(EN);

    await screen.findByTestId('record-not-found', undefined, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: 'Back to app start page' }));
    expect(await screen.findByRole('heading', { name: 'Home page' })).toBeInTheDocument();
  });

  it('zh: both ways out read in the reader language', async () => {
    answer = 'notFound';
    await openRecordPage(ZH);

    await screen.findByText(NOT_FOUND_ZH, undefined, { timeout: 5000 });
    expect(screen.getByRole('link', { name: /^返回发票/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '返回应用起始页' })).toBeInTheDocument();
  });
});

describe('a record opened because it was the last page of its app (objectstack#46560)', () => {
  const remembered = { [REMEMBERED_PAGE_STATE]: '/apps/demo' };

  it.each([
    ['gone', 'notFound', 'record-not-found'],
    ['closed to the person', 'forbidden', 'record-access-denied'],
  ] as const)('%s: gives way to the landing', async (_what, served, face) => {
    answer = served;
    await openRecordPage(EN, remembered);
    expect(await screen.findByRole('heading', { name: 'Landing' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByTestId(face)).toBeNull();
  });

  it.each([
    ['is gone', 'notFound', 'record-not-found', true],
    ['is closed to the person', 'forbidden', 'record-access-denied', true],
    ['is of an object nobody knows', 'ok', 'object-not-found', false],
  ] as const)('a drawer over it whose record %s says so, and the page stays', async (_what, served, face, known) => {
    answer = served;
    await openRecordPage(EN, remembered, { embedded: true, known });
    expect(await screen.findByTestId(face, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Landing' })).toBeNull();
  });

  it.each([
    ['deleted by somebody else', 'notFound', 'record-not-found'],
    ['closed to the person', 'forbidden', 'record-access-denied'],
  ] as const)('%s after it was shown: says so in its place', async (_what, served, face) => {
    const reads = await openRecordPage(EN, remembered);
    await waitFor(() => expect(screen.queryAllByText('Acme invoice').length).toBeGreaterThan(0), { timeout: 5000 });
    const before = pageReads(reads);
    answer = served;
    act(() => notifyDataChanged({ objectName: OBJECT, recordId: REC }));
    expect(await screen.findByTestId(face, undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(pageReads(reads)).toBeGreaterThan(before);
    expect(screen.queryByRole('heading', { name: 'Landing' })).toBeNull();
  });
});
