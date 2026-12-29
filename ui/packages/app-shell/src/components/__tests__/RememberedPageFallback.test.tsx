// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46560 — a dashboard, report or page that is gone or closed to
 * the person, opened because it was the last one open in its app, gives way to
 * the app's landing. The real views draw; opened by its address, each keeps
 * its own answer (the CONTROL).
 */

// The source loads these on demand; loading them here keeps that out of a test's time limit.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MetadataCtx } from '@object-ui/react';

const metadata = vi.hoisted(() => ({
  apps: [], objects: [], dashboards: [] as object[], reports: [], pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {},
  ensureType: async () => [], getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
}));
vi.mock('../../providers/MetadataProvider', () => ({ useMetadata: () => metadata }));
const adapter = vi.hoisted(() => ({ value: {} as unknown }));
vi.mock('../../providers/AdapterProvider', () => ({ useAdapter: () => adapter.value }));
vi.mock('../../providers/ExpressionProvider', () => ({ useExpressionContext: () => ({ app: undefined }) }));
vi.mock('../../views/MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: (key: string) => key, language: 'en' }),
}));

import { DashboardView } from '../../views/DashboardView';
import { PageView } from '../../views/PageView';
import { ReportView } from '../../views/ReportView';
import { REMEMBERED_PAGE_STATE } from '../RememberedPageFallback';

const tree = (pathname: string, state?: object) => (
    <MetadataCtx.Provider value={metadata as never}>
      <MemoryRouter initialEntries={[{ pathname, state }]}>
        <Routes>
          <Route path="/apps/crm" element={<h1>Landing</h1>} />
          <Route path="/apps/crm/dashboard/:dashboardName" element={<DashboardView />} />
          <Route path="/apps/crm/report/:reportName" element={<ReportView />} />
          <Route path="/apps/crm/page/:pageName" element={<PageView />} />
        </Routes>
      </MemoryRouter>
    </MetadataCtx.Provider>
);
const mount = (pathname: string, state?: object) => render(tree(pathname, state));

beforeEach(() => {
  adapter.value = {};
});

describe.each([
  ['a dashboard that is gone', '/apps/crm/dashboard/gone', 'not_found', 'empty.dashboardNotFound'],
  ['a dashboard closed to the person', '/apps/crm/dashboard/closed', 'denied', 'dashboard.widgetForbiddenTitle'],
  ['a report that is gone', '/apps/crm/report/gone', 'not_found', 'empty.reportNotFound'],
  ['a page that is gone', '/apps/crm/page/gone', 'not_found', 'empty.pageNotFound'],
])('%s', (_what, pathname, verdict, answer) => {
  beforeEach(() => {
    adapter.value = { probeMetaItemAccess: async () => ({ verdict }) };
  });

  it('opened from memory, gives way to the landing', async () => {
    mount(pathname, { [REMEMBERED_PAGE_STATE]: '/apps/crm' });
    expect(await screen.findByRole('heading', { name: 'Landing' })).toBeInTheDocument();
    expect(screen.queryByText(answer)).not.toBeInTheDocument();
  });

  it('CONTROL: opened by its address, keeps its answer', async () => {
    mount(pathname);
    expect(await screen.findByText(answer)).toBeInTheDocument();
  });
});

it('a dashboard withdrawn while it was open says so in its place', async () => {
  adapter.value = { probeMetaItemAccess: async () => ({ verdict: 'not_found' }) };
  metadata.dashboards = [{ name: 'sales', label: 'Sales figures', widgets: [] }];
  const at = ['/apps/crm/dashboard/sales', { [REMEMBERED_PAGE_STATE]: '/apps/crm' }] as const;
  const view = mount(...at);
  expect((await screen.findAllByText('Sales figures')).length).toBeGreaterThan(0);
  metadata.dashboards = [];
  view.rerender(tree(...at));
  expect(await screen.findByText('empty.dashboardNotFound')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Landing' })).not.toBeInTheDocument();
});
