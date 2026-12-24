// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The catalog page's org install into a HOSTED environment lists the addresses
 * the app opens to callers who are not signed in (objectstack#43811), as it
 * does on a self-hosted runtime (objectstack#43415): from the control plane's
 * install answer, in the install's own status, and from its installation read
 * once the environment serves an install whose addresses were not read yet.
 * Until that read answers, the status says that they are not known yet
 * (objectstack#44070), not that they could not be read.
 *
 * The install answers before the environment serves the app, so the wait is a
 * gate the test opens. `installPackage`, `installLocal` and the installation
 * read are the REAL client over a stubbed `fetch`; the catalog's lists are
 * stubbed. The sentences are the real `en` pack's, `zh` in one case.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
}));

vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));

/** Lets the environment serve the install: the wait stays open until it is called. */
const gate = vi.hoisted(() => ({ open: () => {}, opened: Promise.resolve() }));
vi.mock('../waitForServedApp', () => ({
  waitForServedApp: async () => { await gate.opened; return { served: true, apps: [] }; },
}));

const PKG = 'com.acme.psa';
vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listMarketplacePackages: async () => ({ items: [] }),
  listLocalInstalls: async () => [],
  listOrgPackages: async () => ({
    connected: true,
    items: [{
      id: 'pkg_psa', manifest_id: PKG, display_name: 'Acme PSA', description: 'A PSA.',
      category: null, icon_url: null, visibility: 'org', latest_version: '1.0.0',
    }],
  }),
  listInstalledPackages: async () => ({ connected: true, items: [] }),
}));

import { ActiveOrganizationStorage } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePage } from '../MarketplacePage';
// The page reaches this lazily; warmed here so its first load is paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';

const INTAKE = { kind: 'endpoint', method: 'POST', path: '/api/v1/apps/psa/intake', name: 'psa_intake', packageId: PKG };
const STATUS = { kind: 'endpoint', method: 'GET', path: '/api/v1/apps/psa/status', name: 'psa_status', packageId: PKG };
const UNREAD = /^The app is installed, but which of its addresses anyone can call without signing in could not be read\. It may open some\..* and the server log gives the reason\.$/;
/** An install answered before the app runs (objectstack#44070): the whole sentence, so a word about a log or a failure is red. */
const PENDING = /^The app is installed, but which of its addresses anyone can call without signing in is not known yet\. It may open some\. The app’s marketplace page lists them once the app is running\.$/;
const PENDING_ZH = /^应用已安装，但现在还不知道它开放了哪些不用登录就能访问的地址，它可能开放了一些。应用启动后，它的市场页面会列出这些地址。$/;

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What the control plane's installation read answers, and the `package_id` of every read. */
let installation: Record<string, unknown> = {};
let installationReads: Array<string | null> = [];
/** What the installation read waits for before it answers, and the status it answers with. */
let readHeld: Promise<void> = Promise.resolve();
let readStatus = 200;

async function boot(installAnswer: Record<string, unknown>, installLocal = false) {
  resetRuntimeConfigForTesting();
  ActiveOrganizationStorage.set('org_1');
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const url = new URL(String(input), 'http://console.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    if (url.pathname === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: 'https://cloud.example', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (url.pathname === '/api/v1/cloud-connection/install' && method === 'POST') {
      return answer(200, {
        success: true,
        data: { installation: { id: 'inst_1', environment_id: 'env_1', package_id: 'pkg_psa', version: '1.0.0' }, ...installAnswer },
      });
    }
    if (url.pathname === '/api/v1/cloud-connection/installation') {
      installationReads.push(url.searchParams.get('package_id'));
      await readHeld;
      if (readStatus !== 200) return answer(readStatus, { success: false, error: { code: 'INTERNAL_ERROR', message: 'no' } });
      return answer(200, { success: true, data: { installed: true, installationId: 'inst_1', version: '1.0.0', withSampleData: true, ...installation } });
    }
    if (url.pathname === '/api/v1/marketplace/install-local' && method === 'POST') {
      return answer(200, {
        success: true,
        data: { manifestId: PKG, version: '1.0.0', versionId: 'ver_1', installedAt: '2026-12-23T00:00:00Z', upgradedFrom: null, hotLoaded: true, ...installAnswer },
      });
    }
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${url.pathname}` } });
  }));
  await initRuntimeConfig();
}

async function installFromOrgCard(language: 'en' | 'zh' = 'en', install = 'Install') {
  render(
    <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
      <MarketplacePage />
    </I18nProvider>,
  );
  const card = await screen.findByTestId(`org-card-${PKG}`);
  fireEvent.click(within(card).getByRole('button', { name: install }));
}

const serveNow = () => act(async () => { gate.open(); await gate.opened; });
const notes = () => [...screen.queryAllByTestId('open-addresses'), ...screen.queryAllByTestId('open-addresses-unread')];

beforeEach(() => {
  gate.opened = new Promise<void>((resolve) => { gate.open = resolve; });
  installation = {};
  installationReads = [];
  readHeld = Promise.resolve();
  readStatus = 200;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('an org install into a hosted environment lists the addresses the app opens without a sign-in (objectstack#43811)', () => {
  it('the answer\'s list, while the app deploys and once it is served, with no read of its own', async () => {
    await boot({ openAddresses: [INTAKE] });
    await installFromOrgCard();

    const status = await screen.findByTestId('org-deploy-status');
    expect(status).toHaveTextContent('Deploying the app…');
    const note = within(status).getByTestId('open-addresses');
    expect(note).toHaveTextContent('This app opens 1 address that anyone can call without signing in:');
    expect(note).toHaveTextContent('POST /api/v1/apps/psa/intake');

    await serveNow();
    await waitFor(() => expect(status).toHaveTextContent('The app is deployed and ready.'));
    expect(within(status).getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake');
    expect(notes()).toHaveLength(1);
    expect(installationReads).toEqual([]);
  });

  it('an upgrade marks the address it added', async () => {
    await boot({ openAddresses: [INTAKE, { ...STATUS, new: true }] });
    await installFromOrgCard();
    const items = within(await screen.findByTestId('open-addresses')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['POST /api/v1/apps/psa/intake', 'GET /api/v1/apps/psa/statusNew']);
  });

  it('not read yet: said, not silent; read again once the environment serves the app', async () => {
    installation = { openAddresses: [INTAKE] };
    await boot({ openAddresses: null });
    await installFromOrgCard();

    const status = await screen.findByTestId('org-deploy-status');
    await waitFor(() => expect(within(status).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    expect(installationReads).toEqual([]);

    await serveNow();
    await waitFor(() => expect(within(status).getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake'));
    expect(notes()).toHaveLength(1);
    expect(installationReads).toEqual(['pkg_psa']);
  });

  it('still not read once served: "not known yet" holds until that read answers, then the list could not be read', async () => {
    installation = { openAddresses: null };
    let answerRead = () => {};
    readHeld = new Promise<void>((resolve) => { answerRead = resolve; });
    await boot({ openAddresses: null });
    await installFromOrgCard();
    const status = await screen.findByTestId('org-deploy-status');
    await serveNow();
    await waitFor(() => expect(status).toHaveTextContent('The app is deployed and ready.'));
    await waitFor(() => expect(installationReads).toHaveLength(1));
    expect(within(status).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING);

    await act(async () => { answerRead(); });
    await waitFor(() => expect(within(status).getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(installationReads).toHaveLength(1);
  });

  it('a read once served that fails: the list could not be read, and is not asked for again', async () => {
    readStatus = 500;
    await boot({ openAddresses: null });
    await installFromOrgCard();
    const status = await screen.findByTestId('org-deploy-status');
    await waitFor(() => expect(within(status).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    await serveNow();
    await waitFor(() => expect(within(status).getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(installationReads).toHaveLength(1);
  });

  it('CONTROL: no key, from an app that opens none or a control plane that predates it: nothing drawn, nothing read', async () => {
    await boot({});
    await installFromOrgCard();
    const status = await screen.findByTestId('org-deploy-status');
    await serveNow();
    await waitFor(() => expect(status).toHaveTextContent('The app is deployed and ready.'));
    expect(notes()).toHaveLength(0);
    expect(installationReads).toEqual([]);
  });

  it.each([
    ['a string', 'POST /api/v1/apps/psa/intake'],
    ['an object', { POST: '/api/v1/apps/psa/intake' }],
    ['an entry without its path', [{ kind: 'endpoint', method: 'POST' }]],
  ])('%s where the list belongs does not break the page', async (_name, openAddresses) => {
    await boot({ openAddresses });
    await installFromOrgCard();
    await waitFor(() => expect(screen.getByTestId('org-deploy-status')).toHaveTextContent('Deploying the app…'));
    expect(screen.getByTestId(`org-card-${PKG}`)).toBeInTheDocument();
  });

  it('in Chinese, from the real pack', async () => {
    await boot({ openAddresses: [INTAKE] });
    await installFromOrgCard('zh', '安装');
    await waitFor(() => expect(screen.getByTestId('open-addresses')).toHaveTextContent('此应用开放了 1 个地址，任何人不用登录就能访问：'));
  });

  it('not read yet, in Chinese, from the real pack', async () => {
    await boot({ openAddresses: null });
    await installFromOrgCard('zh', '安装');
    await waitFor(() => expect(screen.getByTestId('open-addresses-unread')).toHaveTextContent(PENDING_ZH));
  });
});

describe('a self-hosted runtime\'s org install is unchanged (objectstack#43415)', () => {
  it('its own answer\'s list, once, with no deploy status and no control-plane read', async () => {
    await boot({ openAddresses: [INTAKE] }, true);
    await installFromOrgCard();
    await waitFor(() => expect(screen.getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake'));
    expect(screen.queryByTestId('org-deploy-status')).toBeNull();
    expect(notes()).toHaveLength(1);
    expect(installationReads).toEqual([]);
  });

  it('a list its own answer could not read: could not be read, with the server log', async () => {
    await boot({ openAddresses: null }, true);
    await installFromOrgCard();
    await waitFor(() => expect(screen.getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(notes()).toHaveLength(1);
    expect(installationReads).toEqual([]);
  });
});
