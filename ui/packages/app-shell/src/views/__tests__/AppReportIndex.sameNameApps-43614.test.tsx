// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43614 — the empty report index lists the reader's other apps
 * that have reports. An app that shares the current app's NAME but belongs to
 * another package is another app: it is listed, at its own address, and only
 * the app the reader is in is left out.
 *
 * The harness is `AppReportIndex.otherAppsAddress-29024.test.tsx`'s.
 */

// Pays the source's first dynamic loads at collection, never inside a clocked case.
import '@objectstack/formula/eval-permissions';
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, cleanup, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u_admin' }, activeOrganization: null }),
}));

import { MetadataProvider } from '../../providers/MetadataProvider';
import { ExpressionProvider } from '../../providers/ExpressionProvider';
import { AppReportIndexView } from '../AppReportIndexView';

const MINE = { name: 'sales', label: 'My Sales', active: true, _packageId: 'com.example.mine', navigation: [] };
const VENDOR = { name: 'sales', label: 'Vendor Sales', active: true, _packageId: 'com.example.vendor', navigation: [] };
const VENDOR_TWO = { name: 'sales', label: 'Sales Two', active: true, _packageId: 'com.example.two', navigation: [] };

const REPORTS = [
  { name: 'win_rate', label: 'Win Rate', dataset: 'ds_accounts', _packageId: 'com.example.vendor' },
  { name: 'pipeline', label: 'Pipeline', dataset: 'ds_accounts', _packageId: 'com.example.two' },
];

const DATASETS = [{ name: 'ds_accounts', object: 'crm_account' }];

const ANSWER: MePermissionsAuthenticatedResponse = {
  authenticated: true,
  userId: 'u_admin',
  tenantId: null,
  positions: [],
  hasAnyQueue: false,
  objectsUsingQueues: [],
  permissionSets: ['admin'],
  systemPermissions: [],
  objects: {
    crm_account: { allowRead: true },
  },
  fields: {},
};

function adapterFor(apps: unknown[]) {
  const items: Record<string, unknown[]> = { app: apps, report: REPORTS, dataset: DATASETS };
  return {
    clearCache: vi.fn(),
    getObjectSchema: () => Promise.resolve(null),
    getClient: () => ({
      meta: {
        getItems: (type: string) => Promise.resolve({ type, items: items[type] ?? [] }),
        getItem: () => Promise.resolve({ item: null }),
      },
    }),
  } as unknown as Parameters<typeof MetadataProvider>[0]['adapter'];
}

function renderIndex(current: typeof MINE) {
  const fetcher = vi.fn(async () => ({ ok: true, status: 200, json: async () => ANSWER }) as unknown as Response);
  render(
    <I18nProvider instance={createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false })} persistLanguage={false}>
      <MePermissionsProvider endpoint="/api/v1/auth/me/permissions" fetcher={fetcher as unknown as typeof fetch}>
        <MetadataProvider adapter={adapterFor([MINE, VENDOR, VENDOR_TWO])}>
          <ExpressionProvider app={current}>
            <MemoryRouter initialEntries={[`/apps/${current._packageId}/reports`]}>
              <Routes>
                <Route path="/apps/:appName/reports" element={<AppReportIndexView />} />
              </Routes>
            </MemoryRouter>
          </ExpressionProvider>
        </MetadataProvider>
      </MePermissionsProvider>
    </I18nProvider>,
  );
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

describe('the other apps of the report index are told apart by package (objectstack#43614)', () => {
  it('an app with the current app\'s name in another package is listed at its own address', async () => {
    renderIndex(MINE);
    const nav = await screen.findByTestId('report-index-other-apps');
    expect(within(nav).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Vendor Sales', '/apps/com.example.vendor/reports'],
      ['Sales Two', '/apps/com.example.two/reports'],
    ]);
  });
});
