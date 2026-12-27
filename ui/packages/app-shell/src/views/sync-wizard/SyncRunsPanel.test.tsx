// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** objectstack#32064 — a synced object's Sync tab: the last run, the ones before, and one more now. */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const state = vi.hoisted(() => ({
  runs: [] as unknown[],
  runsStatus: 200,
  asked: [] as string[],
  start: { status: 202, body: { data: { runId: 'run_9' } } } as { status: number; body: unknown },
  capabilities: true,
  scheduledWork: undefined as unknown,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAuthenticatedFetch: () => async (url: string, init: { method: string; body?: string }) => {
    const path = url.replace(/^.*\/api\/v1/, '');
    state.asked.push(`${init.method} ${decodeURIComponent(path)} ${init.body ?? ''}`.trim());
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (path.startsWith('/data/sys_sync_run')) return json({ records: state.runs }, state.runsStatus);
    if (path === '/datasources') return json({ data: { datasources: [{ name: 'erp', label: 'ERP' }] } });
    if (path === '/meta/object/orders_source') return json({ item: { external: { remoteName: 'orders' } } });
    if (path === '/automation/connectors') return json({ data: { connectors: [{ name: 'orders_api', label: 'Orders service', actions: [] }] } });
    if (path === '/automation/_status') return json({ data: { flows: [], scheduledWork: state.scheduledWork } });
    if (path === '/automation/_sync-run') return json(state.start.body, state.start.status);
    return json({}, 404);
  },
}));
vi.mock('@object-ui/permissions', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePermissions: () => ({ hasCapabilities: () => state.capabilities }),
}));
const LISTS: Record<string, unknown[]> = {
  mapping: [{ name: 'orders_sync', targetObject: 'orders', _packageId: 'com.acme.crm' }],
  job: [{ name: 'orders_sync_job', _packageId: 'com.acme.crm', pull: { mapping: 'orders_sync' } }],
};
const client = { list: async (type: string) => LISTS[type] };
const FROM_SERVICE = { name: 'orders_sync', targetObject: 'orders', _packageId: 'com.acme.crm', connectorSource: { connector: 'orders_api', action: 'request', input: { path: '/orders' } } };
vi.mock('../metadata-admin/useMetadata.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => client,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }, Toaster: () => null }));

import { toast } from 'sonner';
import { t, tFormat } from '../metadata-admin/i18n';
import { SyncRunsPanel } from './SyncRunsPanel';

const L = 'en-US' as const;
/** The panel's own interval. */
const RUNNING_POLL_MS = 3000;
const run = (over: Record<string, unknown> = {}) => ({
  id: 'r1', status: 'completed', started_at: '2026-12-23T10:00:00Z', ended_at: '2026-12-23T10:00:02Z', source: 'orders_source', datasource: 'erp',
  read_count: 48, created_count: 40, updated_count: 8, refused_count: 0, marked_deleted_count: 0, failure: null, failure_reason: null, ...over,
});

beforeEach(() => {
  Object.assign(state, { runs: [run()], runsStatus: 200, asked: [], start: { status: 202, body: { data: { runId: 'run_9' } } }, capabilities: true, scheduledWork: undefined });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('shows the last run and where it reads from, and asks for pulls only', async () => {
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect((await screen.findAllByText(t('engine.studio.sync.completed', L))).length).toBeGreaterThan(0);
  expect(await screen.findByText(/ERP · orders/)).toBeInTheDocument();
  expect(state.asked.find((a) => a.includes('sys_sync_run'))).toContain('"operation":"pull"');
});

it('names the web service a run reads from, and what it was asked for', async () => {
  const databases = LISTS.mapping;
  LISTS.mapping = [FROM_SERVICE];
  state.runs = [run({ source: 'orders_api', datasource: null })];
  try {
    render(<SyncRunsPanel objectName="orders" locale={L} />);
    expect(await screen.findByText(/Orders service · \/orders/)).toBeInTheDocument();
  } finally { LISTS.mapping = databases; }
});

it.each([
  { deletes: 'unjudged, next page marker not found' },
  // Where deleted records are kept, only the status is left to say it.
  { deletes: 'ignored', open_refused_count: 0 },
])('says when the service did not tell whether it has more records: %o', async (over) => {
  state.runs = [run({ status: 'degraded', source: 'orders_api', datasource: null, refused_count: 0, ...over })];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText(t('engine.studio.sync.moreUnknown', L))).toBeInTheDocument();
  expect(screen.queryByText(t('engine.studio.sync.deletesUnjudged', L))).toBeNull();
});

it('says nothing of further records where some were refused, now or in an earlier run', async () => {
  const kept = { status: 'degraded', source: 'orders_api', datasource: null, deletes: 'ignored' };
  state.runs = [run({ id: 'a', ...kept, refused_count: 2 }), run({ id: 'b', ...kept, refused_count: 0, open_refused_count: 1 }),
    // More were refused than the list keeps: it is empty now, and the run read on from a time.
    run({ id: 'c', ...kept, refused_count: 0, open_refused_count: 0, watermark_from: '2026-12-01T00:00:00.000Z' })];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  await screen.findByTestId('sync-runs');
  expect(screen.queryByText(t('engine.studio.sync.moreUnknown', L))).toBeNull();
});

it('counts the records it skipped for an empty change time, and only then', async () => {
  state.runs = [run({ skipped_null_watermark: 3 }), run({ id: 'r0', skipped_null_watermark: 0 })];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText(t('engine.studio.sync.skipped', L))).toBeInTheDocument();
  expect(screen.getAllByText(/records were skipped, because the column/)).toHaveLength(1);
  expect(screen.getByText(tFormat('engine.studio.sync.skippedWhy', L, { n: 3 }))).toBeInTheDocument();
});

it('says when a run did not look for deleted records', async () => {
  state.runs = [run({ skipped_null_watermark: 1, deletes: 'unjudged, null watermark' }), run({ id: 'r0', deletes: 'judged' })];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText(new RegExp(t('engine.studio.sync.deletesUnjudged', L)))).toBeInTheDocument();
});

it('starts the object\'s own job and reads the runs again', async () => {
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  const button = await screen.findByRole('button', { name: t('engine.studio.sync.runNow', L) });
  state.runs = [run({ id: 'r2', status: 'running', ended_at: null }), run()];
  fireEvent.click(button);
  await waitFor(() => expect(screen.getAllByText(t('engine.studio.sync.running', L)).length).toBeGreaterThan(0));
  expect(state.asked).toContain('POST /automation/_sync-run {"package":"com.acme.crm","job":"orders_sync_job"}');
  // One at a time: the button waits for the run it started.
  expect(screen.getByRole('button', { name: t('engine.studio.sync.runNow', L) })).toBeDisabled();
});

it('says in words why a start was refused', async () => {
  state.start = { status: 409, body: { error: { code: 'RESOURCE_CONFLICT', message: 'raw', details: { reason: 'pull_running', runId: 'r1' } } } };
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  fireEvent.click(await screen.findByRole('button', { name: t('engine.studio.sync.runNow', L) }));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(t('engine.studio.sync.reason.running', L)));
});

it('a person without the permission reads who can start it, and gets no button', async () => {
  state.capabilities = false;
  state.runs = [];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText(tFormat('engine.studio.sync.whoStarts', L, { capability: 'setup.write' }))).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('where the host turned syncs off, its reason stands in place of the button', async () => {
  state.scheduledWork = { enabled: false, reason: 'Syncs are not in the Free plan.', hostDisabled: true };
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText('Syncs are not in the Free plan.')).toBeInTheDocument();
  expect(screen.queryByText(t('engine.studio.sync.schedulesOffTab', L))).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('where only the deployment\'s switch is off, a sync is still started by hand, and the tab says it is the only way', async () => {
  state.scheduledWork = { enabled: false, reason: 'off here' };
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  await waitFor(() => expect(screen.getByRole('button', { name: t('engine.studio.sync.runNow', L) })).toBeEnabled());
  expect(screen.queryByText('off here')).toBeNull();
  expect(screen.getByText(t('engine.studio.sync.schedulesOffTab', L))).toBeInTheDocument();
});

it('a failed run names the column that is gone', async () => {
  state.runs = [run({ status: 'failed', failure_reason: 'source_column_missing', failure: "orders_sync: the source has no column 'amount'." })];
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  expect(await screen.findByText(tFormat('engine.studio.sync.reason.columnGone', L, { column: 'amount' }))).toBeInTheDocument();
});

it('runs that cannot be read are not shown as none', async () => {
  state.runsStatus = 500;
  render(<SyncRunsPanel objectName="orders" locale={L} />);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(t('engine.studio.sync.loadFailed', L)));
});

it('reads a running sync again after a read that failed', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const reads = () => state.asked.filter((a) => a.includes('sys_sync_run')).length;
    state.runs = [run({ status: 'running', ended_at: null })];
    render(<SyncRunsPanel objectName="orders" locale={L} />);
    await pass(0);
    expect(screen.getByRole('button', { name: t('engine.studio.sync.runNow', L) })).toBeDisabled();
    state.runsStatus = 500;
    await pass(RUNNING_POLL_MS);
    await pass(RUNNING_POLL_MS);
    expect(reads()).toBe(3);
    state.runsStatus = 200;
    state.runs = [run()];
    await pass(RUNNING_POLL_MS);
    expect(screen.getByRole('button', { name: t('engine.studio.sync.runNow', L) })).toBeEnabled();
    // Nothing runs any more, so nothing is read again.
    await pass(RUNNING_POLL_MS * 3);
    expect(reads()).toBe(4);
  } finally { vi.useRealTimers(); }
});
