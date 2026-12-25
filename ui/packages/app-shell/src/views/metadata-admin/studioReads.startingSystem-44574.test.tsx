// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44574 — the reads of Studio that have a fetch of their own (flow
 * states, runs, node types, connectors, the activation ledger, sharing rules,
 * agent runs, datasources, the changes panel, publish history, packages and more), the two asked
 * by a listed POST included, go out through the console's shared fetch,
 * so the data adapter waits for a system that is still starting and sends them
 * again. An answer that is no declared "still starting" is never waited on, and
 * the writes beside the reads are sent once.
 *
 * Real subjects: the readers, writers, hooks and pages, the factory's shared
 * fetch and `ObjectStackAdapter`. The network is a fake `fetch`; time is fake.
 */

// The source loads these lazily; pay that load during collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/spec/identity';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveOrganizationStorage, TokenStorage } from '@object-ui/auth';
import { ObjectStackAdapter } from '@object-ui/data-objectstack';
import { fetchCommits, revertCommit } from '../../preview/commitHistory';
import { CommitTimeline } from '../../preview/CommitTimeline';
import { DraftChangesPanel } from '../../preview/DraftChangesPanel';
import { readDraftChecks } from '../../preview/flowDraftChecks';
import {
  confirmSuggestedBinding,
  dismissSuggestedBinding,
  listSuggestedBindings,
  reopenSuggestedBinding,
} from '../../services/suggestedBindingsApi';
import { emitMetadataRefresh } from '../../assistant/assistantBus';
import { fetchPendingDrafts, PENDING_DRAFTS_POLL_MS, usePendingDrafts } from '../../preview/usePendingDrafts';
import { readFlowRuntimeRows } from '../studio-design/FlowOffMark';
import { StudioPackageOverviewPage } from '../studio-design/StudioPackageOverviewPage';
import { AccessExplainPanel } from './AccessExplainPanel';
import { readAgentActivation, readCatalogLedger, writeAgentActivation, writeCatalogActivation } from './catalog-activation';
import { DatasourceResourcePage } from './datasource/DatasourceResourcePage';
import { generateObjectDraft, importRemoteTable, listRemoteTables, refreshCatalog, validateDatasource } from './external/api';
import { useConnectorRegistry } from './inspectors/connector-input-fields';
import { ReferenceCombobox } from './inspectors/FlowReferenceField';
import { fetchStoreRetrieval } from './knowledgeRetrieval';
import { sendMetadataThrough } from './metadataClientFactory';
import { readPackageAccessCensus } from './packageAccessCensus';
import { deletePackage, packagesApiJson, readPackageLifecycle, revertPackage, setPackageEnabled } from './packageActions';
import {
  AGENT_BATCH_POLL_MS,
  fetchAgentBatch,
  fetchAgentBatches,
  previewAgentBatch,
  startAgentBatch,
  stopAgentBatch,
  useAgentBatches,
} from './previews/agent-batch-api';
import { fetchAgentBackground, fetchAgentRuns, fetchAgentWebSearch, runAgent, updateAgentBackground } from './previews/agent-run-api';
import { renderEmailTemplate } from './previews/email-template-render';
import { fetchFlowRuns } from './previews/FlowRunsPanel';
import { PagePreview } from './previews/PagePreview';
import { useActionDescriptors } from './previews/useFlowNodePalette';
import { readSharingRuleProjection } from './sharing-rule-catalog';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const starting = () => json({ error: 'The environment is starting', code: 'SERVICE_UNAVAILABLE', retryable: true, retryAfterSeconds: 5 }, 503);

const AGENT = '/api/v1/ai/agents/helper';
const BATCH = {
  id: 'b1', agentName: 'helper', object: 'ticket', fields: ['summary'], status: 'running',
  startedAt: '2026-12-22T06:10:00.000Z', expiresAt: '2026-12-23T06:10:00.000Z',
  total: 1, done: 0, failed: 0, skipped: 0, remaining: 1, running: 1,
};
const CONNECTORS = '/api/v1/automation/connectors';
const LEDGER = '/api/v1/data/sys_metadata_activation';
/** What a system that is up answers; any other path gets an empty success. */
const ANSWERS: Record<string, unknown> = {
  '/api/v1/automation/_status': { flows: [{ name: 'nightly', enabled: false }] },
  '/api/v1/automation/nightly/runs': { runs: [{ id: 'r1', status: 'completed' }] },
  '/api/v1/automation/actions': { actions: [{ type: 'send_sms', name: 'Send SMS' }] },
  [CONNECTORS]: { connectors: [{ name: 'slack', label: 'Slack', actions: [{ key: 'post', label: 'Post' }] }] },
  [LEDGER]: { records: [{ metadata_type: 'position', name: 'clerk', active: false }] },
  '/api/v1/security/suggested-bindings': { suggestions: [{ id: 's1' }] },
  '/api/v1/sharing/rules/open_deals': { name: 'open_deals' },
  '/api/v1/meta/object/ticket': { name: 'ticket', fields: { name: { type: 'text' } } },
  '/api/v1/data/ticket': [{ id: 't1', name: 'Broken lamp' }],
  '/api/v1/datasources': { datasources: [{ name: 'warehouse', driver: 'postgres', schemaMode: 'external', origin: 'runtime', active: true }] },
  '/api/v1/datasources/erp/external/tables': { tables: [{ name: 'orders' }] },
  '/api/v1/security/package-access-census': { package: 'app.crm', adjustments: [] },
  '/api/v1/meta/_drafts': { drafts: [{ type: 'dashboard', name: 'sales', packageId: null }] },
  '/api/v1/meta/dashboard': { items: [] },
  '/api/v1/meta/dashboard/sales': { type: 'dashboard', name: 'sales', item: { name: 'sales', label: 'Sales' } },
  '/api/v1/meta/flow/nightly': { item: { name: 'nightly', _diagnostics: { warnings: [{ message: 'No trigger.' }] } } },
  '/api/v1/packages/app.crm': { writable: true },
  '/api/v1/packages/app.crm/commits': { commits: [{ id: 'c1', operation: 'apply', message: 'Add tickets', itemCount: 1 }] },
  '/api/v1/email/render': { subject: 'Welcome', html: '', text: '', version: 'published', locale: 'en-US' },
  [`${AGENT}/batches`]: { batches: [BATCH] },
  [`${AGENT}/batches/b1`]: BATCH,
};
/** Doors read here that answer with no envelope. */
const BARE = /^\/api\/v1\/(?:meta\/(?:_drafts|dashboard|flow)|security\/explain)/;
const EXPLAIN = '/api/v1/security/explain';
const EXPLAINED = { allowed: true, object: 'ticket', operation: 'read', principal: { positions: [], permissionSets: [] }, layers: [] };
const up = (path: string) => {
  const body = path === EXPLAIN ? EXPLAINED : (ANSWERS[path] ?? {});
  return json(BARE.test(path) ? body : { success: true, data: body });
};

const server = { sent: [] as Array<{ path: string; init: RequestInit }>, answer: up as (path: string) => Response };
const sentTo = (path: string) => server.sent.filter((s) => s.path === path);
let adapter: ObjectStackAdapter;
let undo = () => {};
let seq = 0;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(async () => {
  server.sent = [];
  server.answer = up;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      server.sent.push({ path, init });
      return server.answer(path);
    }),
  );
  seq += 1;
  adapter = new ObjectStackAdapter({ baseUrl: `http://starting-44574-${seq}.test`, fetch: async () => json({ success: true, data: {} }) });
  await adapter.connect();
  undo = sendMetadataThrough(adapter);
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  undo();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  TokenStorage.clear();
  ActiveOrganizationStorage.clear();
});

/** A reader called straight: `read()` starts it, the result says what it answered. */
type Read = () => () => unknown;
const calling = (send: () => Promise<unknown>): Read => () => {
  let answer: unknown;
  send().then((value) => { answer = value; }, () => {});
  return () => answer;
};
const pickerOf = (resolved: React.ComponentProps<typeof ReferenceCombobox>['resolved']): Read => () => {
  render(
    <ReferenceCombobox
      resolved={resolved}
      value=""
      onCommit={() => {}}
      context={{ draft: {}, node: { id: 'n', type: 'connector_action', connectorConfig: { connectorId: 'slack' } } }}
    />,
  );
  return () => document.querySelectorAll('datalist option').length;
};
const pagePreview: Read = () => {
  const draft = { name: 'ticket_page', type: 'record', object: 'ticket', kind: 'full', regions: [] };
  render(<PagePreview type="page" name="ticket_page" draft={draft} editing={false} locale="en-US" />);
  return () => sentTo('/api/v1/data/ticket').length > 0 && document.body.textContent?.includes('Broken lamp');
};

const explainPanel: Read = () => {
  render(<AccessExplainPanel open onOpenChange={() => {}} defaultObject="ticket" />);
  fireEvent.click(screen.getByRole('button', { name: /explain$/i }));
  return () => screen.queryByTestId('explain-verdict');
};

/** Name, the read, the path it asks, and whether the answer of a system that is up has arrived. */
const READS: Array<[string, Read, string, (got: any) => boolean]> = [
  ['the flow states', calling(readFlowRuntimeRows), '/api/v1/automation/_status', (rows) => rows?.[0]?.name === 'nightly'],
  ["a flow's runs", calling(() => fetchFlowRuns('nightly')), '/api/v1/automation/nightly/runs', (runs) => runs?.[0]?.id === 'r1'],
  ['the node types', () => { const h = renderHook(() => useActionDescriptors()); return () => h.result.current; }, '/api/v1/automation/actions', (types) => types.length === 1],
  ["the connectors' inputs", () => { const h = renderHook(() => useConnectorRegistry(true)); return () => h.result.current; }, CONNECTORS, (list) => list.length === 1],
  ['the connector picker', pickerOf({ kind: 'connector' }), CONNECTORS, (options) => options === 1],
  ['the connector action picker', pickerOf({ kind: 'connector-action', connectorSource: 'connectorId' }), CONNECTORS, (options) => options === 1],
  ['the switches of a catalog', calling(() => readCatalogLedger('position')), LEDGER, (read) => read?.states.get('clerk') === false],
  ["an agent's switch", calling(() => readAgentActivation('helper')), LEDGER, (on) => on === true],
  ['the suggested access', calling(() => listSuggestedBindings()), '/api/v1/security/suggested-bindings', (rows) => rows?.length === 1],
  ['a declared sharing rule', calling(() => readSharingRuleProjection('open_deals')), '/api/v1/sharing/rules/open_deals', (rule) => rule?.name === 'open_deals'],
  ["the page preview's object", pagePreview, '/api/v1/meta/object/ticket', (shown) => !!shown],
  ['the datasources', () => { render(<DatasourceResourcePage />); return () => screen.queryAllByText('warehouse').length; }, '/api/v1/datasources', (rows) => rows > 0],
  ["a datasource's remote tables", calling(() => listRemoteTables('erp')), '/api/v1/datasources/erp/external/tables', (tables) => tables?.length === 1],
  ["a package's access count", calling(() => readPackageAccessCensus('app.crm')), '/api/v1/security/package-access-census', (census) => census?.package === 'app.crm'],
  ["an agent's runs", calling(() => fetchAgentRuns('helper')), `${AGENT}/runs`, (result) => !!result],
  ["an agent's background state", calling(() => fetchAgentBackground('helper')), `${AGENT}/background`, (result) => !!result],
  ["an agent's web search", calling(() => fetchAgentWebSearch('helper')), `${AGENT}/web-search`, (result) => !!result],
  ["an agent's batches", calling(() => fetchAgentBatches({ agentName: 'helper' })), `${AGENT}/batches`, (result) => result?.kind === 'ok'],
  ["what a flow draft's publish would say", calling(() => readDraftChecks([{ type: 'flow', name: 'nightly', packageId: null }])), '/api/v1/meta/flow/nightly', (checks) => checks?.length === 1],
  ["a package's own row", calling(() => readPackageLifecycle('app.crm')), '/api/v1/packages/app.crm', (facts) => facts?.writable === true],
  ["a package's publish history", calling(() => fetchCommits('app.crm')), '/api/v1/packages/app.crm/commits', (commits) => commits?.[0]?.id === 'c1'],
  ['why a person has access', explainPanel, EXPLAIN, (verdict) => !!verdict],
  ['the preview of an email template', calling(() => renderEmailTemplate({ template: 'welcome', data: {} })), '/api/v1/email/render', (result) => result?.kind === 'rendered'],
  ['one batch', calling(() => fetchAgentBatch({ agentName: 'helper' }, 'b1')), `${AGENT}/batches/b1`, (result) => result?.kind === 'ok'],
];

describe('a read of Studio with a fetch of its own (objectstack#44574)', () => {
  it.each(READS)('%s: is sent again until the system answers, the same request each time', async (_name, read, path, arrived) => {
    TokenStorage.set('tok-1');
    ActiveOrganizationStorage.set('org-1');
    server.answer = (p) => (sentTo(path).length < 3 ? starting() : up(p));
    const states: string[] = [];
    adapter.onConnectionStateChange((e) => states.push(e.state));

    const got = read();
    await pass(4_900);
    expect(sentTo(path)).toHaveLength(1);
    expect(arrived(got())).toBe(false);
    await pass(5_200);
    expect(arrived(got())).toBe(true);

    const [first, ...again] = sentTo(path);
    expect(again).toHaveLength(2);
    for (const { init } of again) expect([init.method, init.credentials, init.cache]).toEqual([first.init.method, first.init.credentials, first.init.cache]);
    for (const { init } of [first, ...again]) {
      const headers = new Headers(init.headers);
      expect([headers.get('authorization'), headers.get('x-tenant-id')]).toEqual(['Bearer tok-1', 'org-1']);
    }
    expect(states).toEqual(['waking', 'connected']);
  });

  it.each(READS)('%s: a 404, a 501 and a 503 that declares no start are answers, not waited on', async (_name, read, path) => {
    const states: string[] = [];
    adapter.onConnectionStateChange((e) => states.push(e.state));
    for (const [status, code] of [[404, 'ROUTE_NOT_FOUND'], [501, 'NOT_IMPLEMENTED'], [503, 'SERVICE_UNAVAILABLE']] as const) {
      server.sent = [];
      server.answer = () => json({ success: false, error: { code, message: 'The service is not available.' } }, status);
      read();
      await pass(20_000);
      expect(sentTo(path), String(status)).toHaveLength(1);
      cleanup();
    }
    expect(states).toEqual([]);
  });
});

it("the page preview's sample records wait too", async () => {
  const records = '/api/v1/data/ticket';
  server.answer = (p) => (p === records && sentTo(records).length < 2 ? starting() : up(p));
  const shown = pagePreview();
  await pass(4_900);
  expect(shown()).toBe(false);
  await pass(200);
  expect(shown()).toBe(true);
  expect(sentTo('/api/v1/meta/object/ticket')).toHaveLength(1);
});

it.each([
  ['whether a pending change is new', 'review', '/api/v1/meta/dashboard', 'New'],
  ["a pending change's contents", 'confirm', '/api/v1/meta/dashboard/sales', 'Publishing adds this item.'],
] as const)('the changes panel, its list read: %s waits too', async (_name, posture, path, text) => {
  server.answer = (p) => (p === path && sentTo(path).length < 2 ? starting() : up(p));
  render(<DraftChangesPanel open onOpenChange={() => {}} posture={posture} onPublish={() => {}} />);
  await pass(4_900);
  expect(sentTo(path)).toHaveLength(1);
  expect(screen.queryByText(text)).toBeNull();
  await pass(5_000);
  expect(sentTo(path)).toHaveLength(2);
  expect(screen.queryByText(text)).not.toBeNull();
});

const REQUEST = { object: 'ticket', recordIds: ['t1'] } as never;
const WRITES: Array<[string, () => Promise<unknown>, string]> = [
  ['switch a catalog item', () => writeCatalogActivation('position', 'clerk', true), 'POST'],
  ['switch an agent', () => writeAgentActivation('helper', true), 'POST'],
  ['accept suggested access', () => confirmSuggestedBinding('s1'), 'POST'],
  ['decline suggested access', () => dismissSuggestedBinding('s1'), 'POST'],
  ['open suggested access again', () => reopenSuggestedBinding('s1'), 'POST'],
  ['run an agent', () => runAgent('helper', REQUEST), 'POST'],
  ["change an agent's background", () => updateAgentBackground('helper', {} as never), 'PUT'],
  ['preview a batch', () => previewAgentBatch({ agentName: 'helper' }, REQUEST), 'POST'],
  ['start a batch', () => startAgentBatch({ agentName: 'helper' }, REQUEST), 'POST'],
  ['stop a batch', () => stopAgentBatch({ agentName: 'helper' }, 'b1'), 'POST'],
  ['draft a remote table', () => generateObjectDraft('erp', 'orders'), 'POST'],
  ['read the remote catalog again', () => refreshCatalog('erp'), 'POST'],
  ['check a datasource', () => validateDatasource('erp'), 'POST'],
  ['import a remote table', () => importRemoteTable('erp', { name: 'orders' } as never), 'POST'],
  ['take a package back', () => revertPackage('app.crm'), 'POST'],
  ['revert one publish', () => revertCommit('app.crm', 'c1'), 'POST'],
  ['disable a package', () => setPackageEnabled('app.crm', false), 'PATCH'],
  ['delete a package', () => deletePackage('app.crm', 'structure'), 'DELETE'],
  ['move items into a package', () => packagesApiJson('/api/v1/packages/app.crm/move-in', { method: 'POST', body: '{}' }), 'POST'],
  // A question asked by POST whose door may write (it makes a store's empty tables), so it is no listed read.
  ['the knowledge index state', () => fetchStoreRetrieval(undefined), 'POST'],
];

describe('a write beside them (objectstack#44574)', () => {
  it.each(WRITES)('%s: is answered at once and sent once', async (_name, write, method) => {
    server.answer = starting;
    const settled = vi.fn();
    write().then(settled, settled);
    await pass(0);
    expect(settled).toHaveBeenCalledTimes(1);
    await pass(70_000);
    expect(server.sent.map((s) => s.init.method)).toEqual([method]);
  });

  it('test a datasource: is sent once', async () => {
    render(<DatasourceResourcePage />);
    await pass(0);
    server.sent = [];
    server.answer = starting;
    fireEvent.click(screen.getByRole('button', { name: /^Test/ }));
    await pass(70_000);
    expect(server.sent.map((s) => [s.init.method, s.path])).toEqual([['POST', '/api/v1/datasources/warehouse/test']]);
  });
});

it('the poll of a running batch: one read waits at a time, and leaving ends the wait', async () => {
  const one = `${AGENT}/batches/b1`;
  const { result, unmount } = renderHook(() => useAgentBatches({ agentName: 'helper' }));
  await pass(0);
  expect(result.current.state).toMatchObject({ status: 'ready', current: { id: 'b1' } });

  server.sent = [];
  server.answer = starting;
  await pass(AGENT_BATCH_POLL_MS);
  // Seven poll periods of a starting system: the one read, sent again every 5 s as the server asks.
  await pass(21_000);
  expect(server.sent.map((s) => s.path)).toEqual(Array(5).fill(one));
  expect(result.current.state).toMatchObject({ status: 'ready', current: { id: 'b1' } });

  unmount();
  await pass(30_000);
  expect(server.sent).toHaveLength(5);
});

describe('the list of pending drafts (objectstack#44574)', () => {
  const DRAFTS = '/api/v1/meta/_drafts';
  let ledger: unknown[] = [];
  let tries = 0;
  /** The system answers from the given request on, with the drafts it holds then. */
  const upFrom = (nth: number) => () => (++tries < nth ? starting() : json({ drafts: ledger }));
  const draft = (name: string) => ({ type: 'dashboard', name, packageId: 'app.crm' });
  const mount = () => renderHook(() => usePendingDrafts({ packageId: 'app.crm' }));
  const hidden = (value: boolean) => {
    Object.defineProperty(document, 'hidden', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  beforeEach(() => { ledger = [draft('sales')]; tries = 0; });
  afterEach(() => { Reflect.deleteProperty(document, 'hidden'); });

  it('two readers wait for one request, sent again until the system answers', async () => {
    server.answer = upFrom(3);
    const surfaces = [mount(), mount()];
    let called: unknown;
    void fetchPendingDrafts('app.crm').then((rows) => { called = rows; }, () => {});
    await pass(4_900);
    expect(sentTo(DRAFTS)).toHaveLength(1);
    expect(surfaces.map((s) => s.result.current.count)).toEqual([null, null]);
    await pass(5_200);
    expect(sentTo(DRAFTS)).toHaveLength(3);
    expect(surfaces.map((s) => s.result.current.count)).toEqual([1, 1]);
    expect(called).toHaveLength(1);
  });

  it.each([
    ['a publish', () => emitMetadataRefresh()],
    ['a saved draft', (refresh: (o: { afterSave: boolean }) => Promise<void>) => { void refresh({ afterSave: true }); }],
  ] as const)('%s during the wait: one new request, the older one ends', async (_name, happen) => {
    server.answer = upFrom(2);
    const { result } = mount();
    await pass(1_000);
    ledger = [draft('sales'), draft('costs')];
    act(() => happen(result.current.refresh));
    await pass(0);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    expect(result.current).toMatchObject({ count: 2, behindSave: false });
    expect(sentTo(DRAFTS)[0].init.signal?.aborted).toBe(true);
    await pass(20_000);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    expect(result.current.count).toBe(2);
  });

  it('a refresh that is after no save joins the waiting request', async () => {
    server.answer = upFrom(2);
    const { result } = mount();
    await pass(1_000);
    act(() => { void result.current.refresh(); });
    await pass(3_900);
    expect(sentTo(DRAFTS)).toHaveLength(1);
    await pass(200);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    expect(result.current.count).toBe(1);
  });

  it('the wait ends with its last reader, not with the first', async () => {
    server.answer = starting;
    const [one, two] = [mount(), mount()];
    await pass(1_000);
    one.unmount();
    await pass(5_000);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    two.unmount();
    await pass(70_000);
    expect(sentTo(DRAFTS)).toHaveLength(2);
  });

  it('a check that waits is dropped when the tab is hidden, and asks once on the way back', async () => {
    server.answer = upFrom(1);
    const { result } = mount();
    await pass(0);
    expect(result.current.count).toBe(1);
    server.answer = starting;
    await pass(PENDING_DRAFTS_POLL_MS);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    hidden(true);
    await pass(70_000);
    expect(sentTo(DRAFTS)).toHaveLength(2);
    ledger = [];
    server.answer = upFrom(1);
    hidden(false);
    await pass(0);
    expect(result.current.count).toBe(0);
  });

  it('a wait that ran out leaves the count unknown, and the pulse of Retry reads again', async () => {
    server.answer = starting;
    const { result } = mount();
    await pass(59_000);
    const spent = sentTo(DRAFTS).length;
    expect(result.current.count).toBeNull();
    server.answer = upFrom(1);
    act(() => emitMetadataRefresh());
    await pass(0);
    expect(sentTo(DRAFTS)).toHaveLength(spent + 1);
    expect(result.current.count).toBe(1);
  });
});

describe('publish history on its two surfaces (objectstack#44574)', () => {
  const COMMITS = '/api/v1/packages/app.crm/commits';
  const page = (packageId: string) => (
    <MemoryRouter initialEntries={['/studio/app.crm/overview?tab=history']}>
      <StudioPackageOverviewPage
        packageId={packageId}
        packageName="CRM"
        writable
        pairId={null}
        publishReadOnly={false}
        canManage
        apps={[]}
        app={null}
        pendingCount={null}
        locale="en-US"
        menu={null}
        pending={null}
        refreshKey={0}
        onChanged={() => {}}
        beforeNavigate={() => true}
        navigate={() => {}}
      />
    </MemoryRouter>
  );
  const timeline = (packageId: string) => <CommitTimeline open onOpenChange={() => {}} packageId={packageId} />;
  const SURFACES = [
    ['the overview page', page, 'studio-overview-history-failed'],
    ['the build history panel', timeline, 'commit-history-error'],
  ] as const;

  it.each(SURFACES)('%s: waits with no error, then lists what was published', async (_name, surface, failed) => {
    server.answer = (p) => (p === COMMITS && sentTo(COMMITS).length < 3 ? starting() : up(p));
    render(surface('app.crm'));
    await pass(4_900);
    expect(screen.queryByTestId(failed)).toBeNull();
    expect(screen.queryByText('Add tickets')).toBeNull();
    await pass(5_200);
    expect(sentTo(COMMITS)).toHaveLength(3);
    expect(screen.queryByText('Add tickets')).not.toBeNull();
  });

  it.each(SURFACES)('%s: after the wait ran out, the pulse of Retry reads again', async (_name, surface, failed) => {
    server.answer = (p) => (p === COMMITS ? starting() : up(p));
    render(surface('app.crm'));
    await pass(70_000);
    const spent = sentTo(COMMITS).length;
    expect(spent).toBeGreaterThan(1);
    expect(screen.queryByTestId(failed)).not.toBeNull();
    server.answer = up;
    act(() => emitMetadataRefresh());
    await pass(0);
    expect(sentTo(COMMITS)).toHaveLength(spent + 1);
    expect(screen.queryByTestId(failed)).toBeNull();
    expect(screen.queryByText('Add tickets')).not.toBeNull();
  });

  it.each(SURFACES)('%s: the wait ends when it moves to another package, and when it closes', async (_name, surface, failed) => {
    const other = '/api/v1/packages/app.hr/commits';
    server.answer = (p) => (p === COMMITS || p === other ? starting() : up(p));
    const { rerender, unmount } = render(surface('app.crm'));
    await pass(1_000);
    rerender(surface('app.hr'));
    await pass(5_500);
    expect([sentTo(COMMITS).length, sentTo(other).length]).toEqual([1, 2]);
    expect(screen.queryByTestId(failed)).toBeNull();
    unmount();
    await pass(70_000);
    expect([sentTo(COMMITS).length, sentTo(other).length]).toEqual([1, 2]);
  });
});

it('the changes panel: its list read ends when the panel closes, and is asked anew when it opens again', async () => {
  const drafts = '/api/v1/meta/_drafts';
  server.answer = (p) => (p === drafts ? starting() : up(p));
  const panel = (open: boolean) => <DraftChangesPanel open={open} onOpenChange={() => {}} posture="review" onPublish={() => {}} />;
  const { rerender } = render(panel(true));
  await pass(1_000);
  rerender(panel(false));
  await pass(70_000);
  expect(sentTo(drafts)).toHaveLength(1);
  server.answer = up;
  rerender(panel(true));
  await pass(0);
  expect(sentTo(drafts)).toHaveLength(2);
  expect(screen.queryByText('New')).not.toBeNull();
});
