// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hosted purge keeps the sample records that records people added depend on,
 * and answers their count in `kept`. The package page says how many stayed and
 * keeps the purge on offer while any did, as the self-hosted purge does
 * (objectstack#43812). An answer without `kept` (nothing stayed, or a control
 * plane that predates it) reads as before.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path, so each
 * case runs from the control plane's answer to the sentence on the page. `t`
 * echoes the KEY and its count.
 */

import '@testing-library/jest-dom/vitest';
// The page's source loads this module on demand; loading it here keeps the load out of a case's own time limit.
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_crm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o?.count !== undefined ? `«${key}|count=${String(o.count)}»` : `«${key}»`),
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { purgeSampleData } from '../marketplaceApi';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const PURGE = '/api/v1/cloud/installations/inst_1/purge-sample-data';
const KEPT = { count: 3, holdingRecords: 2, needed: 1 };

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

let purgeCalls = 0;

/** Boot the console as the control plane itself, where the hosted menu is drawn, over an install that has sample data. */
async function boot(purge: { status?: number; body: unknown }) {
  resetRuntimeConfigForTesting();
  purgeCalls = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal: false, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === '/api/v1/cloud/environments/env_1/installations/pkg_crm') {
      return answer(200, { success: true, data: { installed: true, installationId: 'inst_1', version: '1.0.0', withSampleData: true } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm') {
      return answer(200, { success: true, data: {
        package: { id: 'pkg_crm', manifest_id: 'com.acme.crm', display_name: 'Acme CRM', latest_version: null }, versions: [],
      } });
    }
    if (path === PURGE) {
      purgeCalls += 1;
      return answer(purge.status ?? 200, purge.body);
    }
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${path}` } });
  }));
  await initRuntimeConfig();
}

const removed = (data: Record<string, unknown>) => ({ body: { success: true, data: { installation_id: 'inst_1', skipped: 0, refused: 0, ...data } } });

async function openPurgeItem() {
  fireEvent.keyDown(await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' }), { key: 'Enter' });
  return screen.findByRole('menuitem', { name: '«marketplace.detail.purgeSampleData»' });
}

async function purge() {
  render(<MarketplacePackagePage />);
  fireEvent.click(await openPurgeItem());
  fireEvent.click(await screen.findByTestId('purge-sample-data-confirm'));
  await waitFor(() => expect(purgeCalls).toBe(1));
}

beforeEach(() => {
  vi.stubGlobal('confirm', () => { throw new Error('the browser confirm was used'); });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('a hosted purge that left sample records says so (objectstack#43812)', () => {
  it('some went and some stayed: both counts, and the purge stays on offer', async () => {
    await boot(removed({ deleted: 26, kept: KEPT, outcome: 'records_kept' }));
    await purge();

    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=26» «marketplace.detail.purgeKept|count=3»')).toBeInTheDocument();
    const again = await openPurgeItem();
    expect(again).not.toHaveAttribute('aria-disabled');
    fireEvent.click(again);
    expect(await screen.findByTestId('purge-sample-data-dialog')).toBeInTheDocument();
  });

  it('all stayed: what stayed, never that no sample data was found, and the purge stays on offer', async () => {
    await boot(removed({ deleted: 0, kept: KEPT, outcome: 'records_kept' }));
    await purge();

    expect(await screen.findByText('«marketplace.detail.purgeKept|count=3»')).toBeInTheDocument();
    expect(screen.queryByText(/purgeNoData/)).not.toBeInTheDocument();
    expect(await openPurgeItem()).not.toHaveAttribute('aria-disabled');
  });
});

describe('an answer without `kept` reads as before', () => {
  it('all went: the removed count alone, and the purge is no longer on offer', async () => {
    await boot(removed({ deleted: 29, outcome: 'removed' }));
    await purge();

    expect(await screen.findByText('«marketplace.detail.purgeSuccess|count=29»')).toBeInTheDocument();
    expect(await openPurgeItem()).toHaveAttribute('aria-disabled', 'true');
  });

  it('a control plane that predates `kept` and removed nothing: no sample data was found', async () => {
    await boot({ body: { success: true, data: { deleted: 0 } } });
    await purge();

    expect(await screen.findByText('«marketplace.detail.purgeNoData»')).toBeInTheDocument();
    expect(await openPurgeItem()).toHaveAttribute('aria-disabled', 'true');
  });

  it('the reader hands over no `kept` member', async () => {
    await boot(removed({ deleted: 29 }));
    expect(await purgeSampleData('inst_1')).toEqual({ ok: true, deleted: 29 });
  });
});

describe('a refused hosted purge changes nothing', () => {
  it('shows the refusal, no count, and leaves the purge on offer', async () => {
    await boot({ status: 409, body: { success: false, error: { code: 'CONFLICT', message: 'The environment is being updated.' } } });
    await purge();

    expect(await screen.findByText('The environment is being updated.')).toBeInTheDocument();
    expect(screen.queryByText(/purgeSuccess|purgeKept|purgeNoData/)).not.toBeInTheDocument();
    expect(await openPurgeItem()).not.toHaveAttribute('aria-disabled');
  });
});
