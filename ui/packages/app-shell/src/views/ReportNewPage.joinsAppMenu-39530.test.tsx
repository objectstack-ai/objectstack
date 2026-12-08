// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39530 — a new report joins the menu of its package's one app on
 * its first save, as a new object does (objectstack#36748): the report is
 * otherwise reached from no menu.
 *
 *  - one published app in the package: the stored menu gains a report entry
 *    with no label, saved as a draft and published;
 *  - no app, several apps, or an entry already opening the report: the menu
 *    is not written;
 *  - a refused menu save (a draft pending on the app) keeps the report, lands
 *    on its page, and says the menu was left as it was.
 *
 * Real subjects: `ReportNewPage`, the menu join and the design mode's menu
 * save. The builder is a stub with a Save; the metadata client and the
 * package list are fakes.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const DRAFT = vi.hoisted(() => ({
  name: '',
  label: 'Payment analysis',
  type: 'summary',
  dataset: 'invoice_metrics',
  values: ['invoice_count'],
  chart: { type: 'metric', xAxis: '', yAxis: 'invoice_count' },
}));

vi.mock('./ReportBuilderHost.js', () => ({
  ReportBuilderHost: (props: { onSave: (draft: Record<string, unknown>) => Promise<boolean> }) => (
    <div data-testid="builder">
      <button type="button" onClick={() => void props.onSave(DRAFT)}>
        save
      </button>
    </div>
  ),
}));

/** The app `crm` is routed by its name; its package is {@link PKG}. */
const PKG = 'com.example.crm';

/** What the fake server holds: the package's apps, and the app's stored menu. */
const server = vi.hoisted(() => ({
  apps: [] as Array<Record<string, unknown>>,
  menu: [] as unknown[],
  appSaveRefusal: null as Error | null,
}));

const client = vi.hoisted(() => ({
  get: vi.fn(async (): Promise<unknown> => null),
  list: vi.fn(async (_type: string, _options: { packageId: string }): Promise<unknown> => server.apps),
  layered: vi.fn(async (_type: string, name: string): Promise<unknown> => ({
    effective: { name, label: 'CRM', navigation: server.menu },
    code: null,
  })),
  save: vi.fn(async (type: string, _name: string, _body: unknown, _options: Record<string, unknown>): Promise<unknown> => {
    if (type === 'app' && server.appSaveRefusal) throw server.appSaveRefusal;
    return { success: true };
  }),
  publish: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ success: true })),
  reset: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ success: true })),
}));
vi.mock('./metadata-admin/useMetadata.js', () => ({ useMetadataClient: () => client }));

const refresh = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../providers/MetadataProvider.js', () => ({
  useMetadata: () => ({ reports: [], apps: [{ name: 'crm', _packageId: 'com.example.crm' }], loading: false, refresh }),
}));

vi.mock('./studio-design/packages-io.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageManifests: async () =>
    new Map([['com.example.crm', { manifest: { id: 'com.example.crm', version: '0.1.0' }, writable: true }]]),
  ensureCustomizationPackage: async () => {
    throw new Error('not asked');
  },
}));

vi.mock('../assistant/assistantBus.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  emitMetadataRefresh: vi.fn(),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));
vi.mock('../hooks/useCanAuthorMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCanAuthorMetadata: () => true,
}));

const toastError = vi.hoisted(() => vi.fn());
const toastWarning = vi.hoisted(() => vi.fn());
vi.mock('sonner', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  toast: { error: toastError, warning: toastWarning, info: vi.fn(), success: vi.fn() },
}));

// The source under test reaches dynamic imports of `@objectstack/lint` (through the
// draft bar's package rule): their first load is paid here, at collection.
import '@objectstack/lint';
import { ReportNewPage } from './ReportNewPage';
import { loadHanRomanizer } from './metadata-admin/romanizeHan';

beforeAll(async () => {
  await loadHanRomanizer();
});

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function mount() {
  render(
    <MemoryRouter initialEntries={['/apps/crm/reports/new']}>
      <Routes>
        <Route path="/apps/:appName/reports/new" element={<ReportNewPage />} />
        <Route path="*" element={null} />
      </Routes>
      <Where />
    </MemoryRouter>,
  );
}

/** Save the new report and wait until it lands on its page. */
async function saveAndLand() {
  mount();
  fireEvent.click(screen.getByText('save'));
  await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/apps/crm/report/payment_analysis'));
}

const appSaves = () => client.save.mock.calls.filter(([type]) => type === 'app');
const appPublishes = () => client.publish.mock.calls.filter(([type]) => type === 'app');

beforeEach(() => {
  server.apps = [{ name: 'crm', label: 'CRM' }];
  server.menu = [{ id: 'nav_ticket', type: 'object', objectName: 'ticket' }];
  server.appSaveRefusal = null;
  for (const fn of Object.values(client)) fn.mockClear();
  refresh.mockClear();
  toastError.mockReset();
  toastWarning.mockReset();
});
afterEach(() => cleanup());

describe('a new report joins its package’s one app menu (objectstack#39530)', () => {
  it('one app: the first save appends a report entry with no label, saved as a draft and published', async () => {
    await saveAndLand();
    expect(client.list).toHaveBeenCalledWith('app', { packageId: PKG });
    expect(appSaves()).toHaveLength(1);
    const [, name, body, options] = appSaves()[0];
    expect(name).toBe('crm');
    expect(options).toMatchObject({ mode: 'draft', packageId: PKG, ifNoneMatch: '*' });
    expect((body as { navigation: unknown[] }).navigation).toEqual([
      expect.objectContaining({ id: 'nav_ticket', type: 'object', objectName: 'ticket' }),
      // No `label`: the entry shows the report's current label.
      expect.objectContaining({ id: 'nav_payment_analysis', type: 'report', reportName: 'payment_analysis' }),
    ]);
    const added = (body as { navigation: Array<Record<string, unknown>> }).navigation[1];
    expect(added).not.toHaveProperty('label');
    expect(appPublishes()).toHaveLength(1);
    expect(appPublishes()[0][1]).toBe('crm');
    expect(toastWarning).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ['no app', () => (server.apps = [])],
    ['several apps', () => (server.apps = [{ name: 'crm' }, { name: 'crm_admin' }])],
    [
      'an entry already opening the report',
      () =>
        (server.menu = [
          { id: 'g', type: 'group', label: 'Reports', children: [{ id: 'r', type: 'report', reportName: 'payment_analysis' }] },
        ]),
    ],
  ])('%s: the report is saved and the menu is not written', async (_case, arrange) => {
    arrange();
    await saveAndLand();
    expect(client.save.mock.calls.filter(([type]) => type === 'report')).toHaveLength(1);
    expect(appSaves()).toHaveLength(0);
    expect(appPublishes()).toHaveLength(0);
    expect(toastWarning).not.toHaveBeenCalled();
  });

  it('a refused menu save keeps the report, lands on its page and warns that the menu was left as it was', async () => {
    server.appSaveRefusal = Object.assign(new Error('conflict'), { status: 409, code: 'METADATA_CONFLICT' });
    await saveAndLand();
    expect(client.save.mock.calls.filter(([type]) => type === 'report')).toHaveLength(1);
    expect(appSaves()).toHaveLength(1);
    // The pending draft is refused, never overwritten: nothing of the app is published.
    expect(appPublishes()).toHaveLength(0);
    expect(client.reset).not.toHaveBeenCalled();
    expect(toastWarning).toHaveBeenCalledTimes(1);
    const [warning] = toastWarning.mock.calls[0] as [string];
    expect(warning).toContain('Payment analysis');
    expect(warning).toContain('CRM');
    expect(toastError).not.toHaveBeenCalled();
  });
});
