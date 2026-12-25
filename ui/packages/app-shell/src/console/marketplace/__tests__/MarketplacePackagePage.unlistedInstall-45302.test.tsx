// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Details of an installed app the marketplace catalog does not list
 * (objectstack#45302).
 *
 * An app installed from a file is in no catalog, and Installed Apps links its
 * Details here. The page drew nothing without the catalog's answer, so the app
 * read "Failed to load package / not found" while it was running. It now shows
 * what this environment knows of the app, with the actions an installed app
 * has here, and says the marketplace does not list it.
 *
 * `marketplaceApi` is NOT mocked: every case boots the real runtime config and
 * the real request helpers over one stubbed `fetch` that answers by path.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';

const route = vi.hoisted(() => ({ packageId: 'com.acme.repairs' }));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: route.packageId }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

// `t` echoes the KEY and the version it was given: the claim is which sentence
// the page draws, and that it is the console's own and not the server's.
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: { version?: string }) => `«${key}${options?.version ? ` ${options.version}` : ''}»`,
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {}, apps: [] }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

// Loaded during collection, not inside a case's clocked window.
import '@objectstack/formula/eval-permissions';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
import { forgetSampleData, sampleDataNotice } from '../sampleDataNotice';

const LEDGER = '/api/v1/marketplace/install-local';
const ENTRY = {
  packageId: 'com.acme.repairs',
  versionId: '1.0.0',
  manifestId: 'com.acme.repairs',
  version: '1.0.0',
  installedAt: '2026-12-25T00:00:00.000Z',
  withSampleData: true,
};
const ROW = {
  manifest: { id: 'com.acme.repairs', name: 'Repairs', description: 'Repair tickets and visits.', version: '1.0.0' },
  enabled: true,
  status: 'installed',
};

interface Answer { status: number; body: unknown }
const ok = (data: unknown): Answer => ({ status: 200, body: { success: true, data } });
const refused = (status: number, message: string): Answer => ({ status, body: { success: false, error: { code: 'X', message } } });

let served: Record<string, Answer | Promise<Answer>> = {};
let calls: string[] = [];

/** Boot a runtime with a marketplace, whose catalog answers 404 for every package unless `answers` says otherwise. */
async function boot(answers: Record<string, Answer | Promise<Answer>> = {}, marketplace = true) {
  resetRuntimeConfigForTesting();
  served = {
    'GET /api/v1/runtime/config': {
      status: 200,
      body: {
        cloudUrl: 'https://cloud.test',
        singleEnvironment: true,
        features: { installLocal: true, marketplace, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      },
    },
    [`GET ${LEDGER}`]: ok({ items: [ENTRY], total: 1 }),
    'GET /api/v1/packages/com.acme.repairs': ok(ROW),
    'GET /api/v1/cloud-connection/installation': ok({ installed: false }),
    ...answers,
  };
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const key = `${(init?.method ?? 'GET').toUpperCase()} ${new URL(String(input), 'http://console.test').pathname}`;
    calls.push(key);
    const { status, body } = await (served[key] ?? refused(404, 'not found'));
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }));
  await initRuntimeConfig();
  calls = [];
}

const openMenu = () => {
  const trigger = screen.getByRole('button', { name: '«marketplace.detail.moreOptions»' });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
};

beforeEach(() => { route.packageId = 'com.acme.repairs'; });
afterEach(() => {
  cleanup();
  forgetSampleData(ENTRY.manifestId);
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('Details of an installed app the catalog does not list (objectstack#45302)', () => {
  it('names the app and its version and says the marketplace does not list it, instead of a load failure', async () => {
    await boot();
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    expect(screen.getByText('com.acme.repairs')).toBeInTheDocument();
    expect(screen.getByText('Repair tickets and visits.')).toBeInTheDocument();
    expect(screen.getByText('«marketplace.detail.installedV 1.0.0»')).toBeInTheDocument();
    expect(screen.getByTestId('marketplace-package-unlisted')).toHaveTextContent('«marketplace.detail.unlisted»');
    expect(screen.queryByTestId('marketplace-package-disabled')).not.toBeInTheDocument();
    expect(screen.queryByText('«marketplace.load.packageFailed»')).not.toBeInTheDocument();
    expect(screen.queryByText('not found')).not.toBeInTheDocument();
    // Nothing that installs or updates: the page has no newer version to offer.
    expect(screen.queryByText(/action\.(install|reinstall|updateTo|installToCloud)»|updateTo/)).not.toBeInTheDocument();
  });

  it('offers the sample data actions and Uninstall, and Uninstall removes the app', async () => {
    await boot({
      [`DELETE ${LEDGER}/com.acme.repairs`]: ok({ manifestId: 'com.acme.repairs' }),
      [`GET ${LEDGER}/com.acme.repairs/sample-data`]: ok({ count: 3 }),
    });
    const asked = vi.fn(() => true);
    vi.stubGlobal('confirm', asked);
    render(<MarketplacePackagePage />);
    await screen.findByRole('heading', { name: 'Repairs' });
    await waitFor(() => expect(sampleDataNotice(ENTRY.manifestId)).toBeDefined());
    openMenu();
    expect(await screen.findByText('«marketplace.detail.reseedAgain»')).toBeInTheDocument();
    expect(screen.getByText('«marketplace.detail.purgeSampleData»')).toBeInTheDocument();
    served[`GET ${LEDGER}`] = ok({ items: [], total: 0 });
    fireEvent.click(screen.getByText('«marketplace.detail.uninstallFromRuntime»'));
    expect(await screen.findByText('«marketplace.uninstall.successInDetail»')).toBeInTheDocument();
    expect(asked).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.startsWith('DELETE'))).toEqual([`DELETE ${LEDGER}/com.acme.repairs`]);
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Repairs' })).not.toBeInTheDocument());
    // Nothing is installed to clear the sample data of, so no banner offers it.
    expect(sampleDataNotice(ENTRY.manifestId)).toBeUndefined();
    // The app is gone because the reader removed it: no failure beside that answer.
    expect(screen.queryByText('«marketplace.load.packageFailed»')).not.toBeInTheDocument();
  });

  it('never shows the id before the name, and records its sample data under the name', async () => {
    let answerName: (a: Answer) => void = () => {};
    await boot({
      'GET /api/v1/packages/com.acme.repairs': new Promise<Answer>((resolve) => { answerName = resolve; }),
      [`GET ${LEDGER}/com.acme.repairs/sample-data`]: ok({ count: 3 }),
    });
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain('GET /api/v1/packages/com.acme.repairs'));
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
    answerName(ok(ROW));
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    // What the banner raised on leaving this page names the app by.
    await waitFor(() => expect(sampleDataNotice(ENTRY.manifestId)).toMatchObject({ name: 'Repairs', count: 3 }));
  });

  it('finds the install by the id Installed apps links with, where that is not the manifest id', async () => {
    route.packageId = 'pkg_repairs';
    await boot({ [`GET ${LEDGER}`]: ok({ items: [{ ...ENTRY, packageId: 'pkg_repairs' }], total: 1 }) });
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    expect(screen.getByTestId('marketplace-package-unlisted')).toBeInTheDocument();
  });

  it('shows a copy this environment holds, by its base', async () => {
    await boot({
      [`GET ${LEDGER}`]: ok({ items: [], total: 0 }),
      'GET /api/v1/cloud-connection/installation': ok({ installed: true, installMode: 'unmanaged', copy: { packageId: 'app.repairs' } }),
    });
    render(<MarketplacePackagePage />);
    expect(await screen.findByTestId('marketplace-installed-as-copy')).toBeInTheDocument();
    expect(screen.getByTestId('marketplace-package-unlisted')).toBeInTheDocument();
  });

  it('names the app by its own name where the runtime has no marketplace', async () => {
    await boot({}, false);
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-package-unlisted')).not.toBeInTheDocument();
    expect(calls).not.toContain('GET /api/v1/marketplace/packages/com.acme.repairs');
  });

  it('says that the app is disabled', async () => {
    await boot({ 'GET /api/v1/packages/com.acme.repairs': ok({ ...ROW, enabled: false, status: 'disabled' }) });
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(screen.getByTestId('marketplace-package-disabled')).toHaveTextContent('«marketplace.detail.disabledBadge»'));
    expect(screen.getByText('«marketplace.detail.installedV 1.0.0»')).toBeInTheDocument();
  });

  it('says that the app was not loaded and why, by its id, with Uninstall alone', async () => {
    const { withSampleData: _none, ...entry } = ENTRY;
    await boot({
      [`GET ${LEDGER}`]: ok({
        items: [{ ...entry, notLoaded: { code: 'PROTOCOL_INCOMPATIBLE', message: 'x', requiredRange: '^99' } }], total: 1,
      }),
    });
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'com.acme.repairs' })).toBeInTheDocument();
    expect(screen.getByText('«marketplace.notLoaded.badge»')).toBeInTheDocument();
    expect(screen.getByText(/«marketplace\.notLoaded\.(protocolIncompatible|otherReason)»/)).toBeInTheDocument();
    openMenu();
    expect(await screen.findByText('«marketplace.detail.uninstallFromRuntime»')).toBeInTheDocument();
    expect(screen.queryByText(/reseedAgain|addSampleData|purgeSampleData/)).not.toBeInTheDocument();
  });

  it('shows an app the control plane installed here, at the version it installed', async () => {
    await boot({
      [`GET ${LEDGER}`]: ok({ items: [], total: 0 }),
      'GET /api/v1/cloud-connection/installation': ok({ installed: true, installationId: 'ins_1', version: '2.3.0', withSampleData: false }),
    });
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    expect(screen.getByText('«marketplace.detail.installedV 2.3.0»')).toBeInTheDocument();
    expect(screen.getByTestId('marketplace-package-unlisted')).toBeInTheDocument();
  });
});

describe('a package that is in neither place, and a catalog that fails (objectstack#45302)', () => {
  it.each([
    ['the ledger', `GET ${LEDGER}`, ok({ items: [], total: 0 }), 'GET /api/v1/cloud-connection/installation', ok({ installed: false })],
    ['the cloud', 'GET /api/v1/cloud-connection/installation', ok({ installed: false }), `GET ${LEDGER}`, ok({ items: [], total: 0 })],
  ])('says not found in the console\'s words, and not before %s has answered', async (_name, late, lateAnswer, early, earlyAnswer) => {
    let answerLate: (a: Answer) => void = () => {};
    await boot({ [early]: earlyAnswer, [late]: new Promise<Answer>((resolve) => { answerLate = resolve; }) });
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toEqual(expect.arrayContaining([late, early])));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- the point is that nothing is said while one answer is open
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    expect(screen.queryByText('«marketplace.load.packageFailed»')).not.toBeInTheDocument();
    answerLate(lateAnswer);
    expect(await screen.findByText('«marketplace.load.notFound»')).toBeInTheDocument();
    expect(screen.queryByText('not found')).not.toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-package-unlisted')).not.toBeInTheDocument();
  });

  it('does not carry the previous package\'s installation over to the next one', async () => {
    await boot({
      [`GET ${LEDGER}`]: ok({ items: [], total: 0 }),
      'GET /api/v1/cloud-connection/installation': ok({ installed: true, installationId: 'ins_1', version: '2.3.0', withSampleData: false }),
    });
    const { rerender } = render(<MarketplacePackagePage />);
    expect(await screen.findByText('«marketplace.detail.installedV 2.3.0»')).toBeInTheDocument();
    served['GET /api/v1/cloud-connection/installation'] = ok({ installed: false });
    route.packageId = 'com.acme.nowhere';
    rerender(<MarketplacePackagePage />);
    expect(await screen.findByText('«marketplace.load.notFound»')).toBeInTheDocument();
    expect(screen.queryByText('«marketplace.detail.installedV 2.3.0»')).not.toBeInTheDocument();
  });

  it('does not say not found when what is installed here could not be read', async () => {
    await boot({ [`GET ${LEDGER}`]: refused(500, 'The ledger could not be read.') });
    render(<MarketplacePackagePage />);
    expect(await screen.findByText('The ledger could not be read.')).toBeInTheDocument();
    expect(screen.queryByText('«marketplace.load.notFound»')).not.toBeInTheDocument();
  });

  it('keeps the catalog\'s own failure, beside the installed app', async () => {
    await boot({ 'GET /api/v1/marketplace/packages/com.acme.repairs': refused(502, 'The control plane is unreachable.') });
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs' })).toBeInTheDocument();
    expect(screen.getByText('The control plane is unreachable.')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-package-unlisted')).not.toBeInTheDocument();
  });

  it('draws a listed package from the catalog, and asks this runtime for no name', async () => {
    await boot({
      'GET /api/v1/marketplace/packages/com.acme.repairs': ok({
        package: { id: 'pkg_1', manifest_id: 'com.acme.repairs', display_name: 'Repairs from the catalog', latest_version: { version: '1.0.0' } },
        versions: [{ version: '1.0.0' }],
      }),
    });
    render(<MarketplacePackagePage />);
    expect(await screen.findByRole('heading', { name: 'Repairs from the catalog' })).toBeInTheDocument();
    expect(await screen.findByText('«marketplace.detail.installedV 1.0.0»')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-package-unlisted')).not.toBeInTheDocument();
    expect(calls).not.toContain('GET /api/v1/packages/com.acme.repairs');
  });
});
