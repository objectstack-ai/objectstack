// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44482 — one list page draws every type. When another type is
 * opened, the former one's rows leave before the new read, so a read that is
 * still out or has failed never shows them as items of the new type. A re-read
 * of the same type (here: a new client) keeps what it has.
 *
 * objectstack#45027 — a list that is open when something is published (the
 * metadata-refresh pulse) reads again by itself.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import '@objectstack/spec/identity';
import { MetadataAreaHostContext, type MetadataAreaHost } from './metadataAreaHost';

const PKG = 'com.acme.crm';
const AREA: MetadataAreaHost = { packageId: PKG, readOnly: false, basePath: `/studio/${PKG}/metadata` };
const row = (name: string, label: string) => ({ name, label, _packageId: PKG });
const DASHBOARDS = [row('pipeline', 'Pipeline board'), row('service', 'Service board')];
const REPORTS = [row('sales', 'Sales report')];

/** One list read that was sent, answered by the case. */
interface Read {
  type: string;
  answer: (rows: unknown[]) => Promise<void>;
  fail: () => Promise<void>;
}
let reads: Read[] = [];
const newClient = () => ({
  list: (type: string) =>
    type === 'app' || type === 'package'
      ? Promise.resolve([])
      : new Promise<unknown[]>((resolve, reject) => {
          reads.push({
            type,
            answer: (rows) => act(async () => resolve(rows)),
            fail: () => act(async () => reject(new Error('The environment is starting'))),
          });
        }),
  listResponse: async () => ({ items: [], changedAt: {} }),
  listDrafts: async () => [],
});
const current = vi.hoisted(() => ({ client: null as unknown }));
const ENTRIES = ['dashboard', 'report'].map((type) => ({
  type,
  label: type,
  domain: 'ui',
  allowEnvironmentOverlay: true,
  allowRuntimeCreate: true,
}));

vi.mock('./useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => current.client,
  useMetadataTypes: () => ({ loading: false, error: null, entries: ENTRIES }),
}));
vi.mock('./i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataLocale: () => 'en-US',
}));

import { MetadataResourceListPage } from './ResourceListPage';
import { t, tFormat, translateMetadataType } from './i18n';
import { emitMetadataRefresh } from '../../assistant/assistantBus';

const page = () => (
  <MemoryRouter initialEntries={['/dashboard']}>
    <Link to="/dashboard">to dashboard</Link>
    <Link to="/report">to report</Link>
    <MetadataAreaHostContext.Provider value={AREA}>
      <Routes>
        <Route path="/:type" element={<MetadataResourceListPage />} />
      </Routes>
    </MetadataAreaHostContext.Provider>
  </MemoryRouter>
);

const go = (type: string) => fireEvent.click(screen.getByRole('link', { name: `to ${type}` }));
const rowsDrawn = () => screen.queryAllByTestId(/^metadata-row-(?!api-name|lock)/).map((el) => el.getAttribute('data-testid'));
const FAILURE = 'The environment is starting';
/** The count the source filter shows for the whole list. */
const counted = () => screen.getByTestId('metadata-source-filter').textContent;
const allOf = (count: number) => tFormat('engine.list.sourceFilter.all', 'en-US', { count });
const emptyTitle = (type: string) =>
  tFormat('engine.list.emptyType', 'en-US', { type: translateMetadataType(type, 'en-US', type) });
const loadingLine = () => screen.queryByText(new RegExp(`^${t('engine.edit.loading', 'en-US')} `));

/** The dashboards are open, and their read has answered. */
async function openDashboards() {
  const view = render(page());
  await reads[0].answer(DASHBOARDS);
  await screen.findByTestId('metadata-row-pipeline');
  expect(counted()).toBe(allOf(2));
  return view;
}

beforeEach(() => {
  reads = [];
  current.client = newClient();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('another type is opened in the same list page (objectstack#44482)', () => {
  it('its read fails: the error, and no row of the former type', async () => {
    await openDashboards();
    go('report');
    await reads[1].fail();
    expect(screen.getByText(FAILURE)).toBeInTheDocument();
    expect(rowsDrawn()).toEqual([]);
    expect(counted()).toBe(allOf(0));
  });

  it('while its read is out: the loading line, no former count, and no word of an empty list', async () => {
    await openDashboards();
    go('report');
    expect(reads.map((r) => r.type)).toEqual(['dashboard', 'report']);
    expect(loadingLine()).toBeInTheDocument();
    expect(rowsDrawn()).toEqual([]);
    expect(counted()).toBe(allOf(0));
    expect(screen.queryByText(emptyTitle('report'))).toBeNull();
  });

  it('its read answers: its own rows; and back again after a failure, the former ones are read anew', async () => {
    await openDashboards();
    go('report');
    await reads[1].answer(REPORTS);
    expect(await screen.findByTestId('metadata-row-sales')).toBeInTheDocument();
    expect(rowsDrawn()).toEqual(['metadata-row-sales']);
    expect(counted()).toBe(allOf(1));

    go('dashboard');
    await reads[2].fail();
    expect(rowsDrawn()).toEqual([]);
    go('report');
    expect(screen.queryByText(FAILURE)).toBeNull();
    await reads[3].answer(REPORTS);
    expect(await screen.findByTestId('metadata-row-sales')).toBeInTheDocument();
  });
});

describe('the same type is read again (objectstack#44482)', () => {
  it('its items stay counted while the read is out, and stand under its error when it fails', async () => {
    const view = await openDashboards();
    current.client = newClient();
    view.rerender(page());
    expect(reads.map((r) => r.type)).toEqual(['dashboard', 'dashboard']);
    expect(counted()).toBe(allOf(2));

    await reads[1].fail();
    expect(screen.getByText(FAILURE)).toBeInTheDocument();
    expect(rowsDrawn()).toEqual(['metadata-row-pipeline', 'metadata-row-service']);
    expect(counted()).toBe(allOf(2));
  });
});

describe('something is published while the list is open (objectstack#45027)', () => {
  /** Every publish path sends this pulse when it lands. */
  const publish = () => act(async () => emitMetadataRefresh());
  const setHidden = (hidden: boolean) =>
    act(async () => {
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
      document.dispatchEvent(new Event('visibilitychange'));
    });
  afterEach(() => vi.restoreAllMocks());

  it('an empty list shows the published items without a reload', async () => {
    render(page());
    await reads[0].answer([]);
    expect(screen.getByText(emptyTitle('dashboard'))).toBeInTheDocument();

    await publish();
    expect(reads.map((r) => r.type)).toEqual(['dashboard', 'dashboard']);
    expect(loadingLine()).toBeNull();
    expect(screen.getByText(emptyTitle('dashboard'))).toBeInTheDocument();

    await reads[1].answer(DASHBOARDS);
    expect(rowsDrawn()).toEqual(['metadata-row-pipeline', 'metadata-row-service']);
    expect(counted()).toBe(allOf(2));
    expect(screen.queryByText(emptyTitle('dashboard'))).toBeNull();
  });

  it('the rows and the search stay while the read is out, and the search holds over the new rows', async () => {
    await openDashboards();
    const box = screen.getByTestId('metadata-list-search');
    fireEvent.change(box, { target: { value: 'service' } });
    expect(rowsDrawn()).toEqual(['metadata-row-service']);

    await publish();
    expect(reads).toHaveLength(2);
    expect(loadingLine()).toBeNull();
    expect(rowsDrawn()).toEqual(['metadata-row-service']);

    await reads[1].answer([...DASHBOARDS, row('service_week', 'Service week'), row('stock', 'Stock board')]);
    expect(box).toHaveValue('service');
    expect(rowsDrawn()).toEqual(['metadata-row-service', 'metadata-row-service_week']);
    expect(counted()).toBe(allOf(4));
  });

  it('a list whose read failed reads again, and says it is loading', async () => {
    render(page());
    await reads[0].fail();
    expect(screen.getByText(FAILURE)).toBeInTheDocument();

    await publish();
    expect(reads).toHaveLength(2);
    expect(loadingLine()).toBeInTheDocument();
    expect(screen.queryByText(emptyTitle('dashboard'))).toBeNull();
    await reads[1].answer(DASHBOARDS);
    expect(rowsDrawn()).toEqual(['metadata-row-pipeline', 'metadata-row-service']);
  });

  it('pulses sent together are one read; a hidden tab reads once, when it is shown; a closed list never', async () => {
    const view = await openDashboards();
    await act(async () => {
      emitMetadataRefresh();
      emitMetadataRefresh();
    });
    expect(reads).toHaveLength(2);
    await reads[1].answer(DASHBOARDS);

    await setHidden(true);
    await publish();
    await publish();
    expect(reads).toHaveLength(2);
    await setHidden(false);
    expect(reads).toHaveLength(3);
    await setHidden(false);
    expect(reads).toHaveLength(3);

    view.unmount();
    await publish();
    expect(reads).toHaveLength(3);
  });
});
