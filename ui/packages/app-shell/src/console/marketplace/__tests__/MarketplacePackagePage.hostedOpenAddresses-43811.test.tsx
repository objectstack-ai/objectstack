// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package page lists the addresses an app installed into a HOSTED
 * environment opens to callers who are not signed in (objectstack#43811), as
 * it does for an install of this runtime's own (objectstack#43415).
 *
 * The control plane says them twice as `openAddresses`: on its install answer
 * (`new: true` on the ones an upgrade added) and on its installation read. A
 * list, `null` when they were not read, no key when the app opens none. A
 * `null` reads "not known yet" until the environment serves the app
 * (objectstack#44070), and "could not be read" only from the read made then.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path, so what
 * the page draws crossed the wire. The sentences are the real `en` pack's, and
 * the real `zh` pack's in one case. The two waits are gates the test opens.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { AdapterCtx } from '@object-ui/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_psa' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));

/** Lets the environment serve the install: both waits stay open until it is called. */
const gate = vi.hoisted(() => ({ open: () => {}, opened: Promise.resolve() }));
vi.mock('../waitForServedApp', () => ({
  waitForServedApp: async () => { await gate.opened; return { served: true, apps: [] }; },
}));
vi.mock('../waitForServedInstallation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  waitForServedInstallation: async () => { await gate.opened; return { state: 'live' }; },
}));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
// The page reaches this lazily; warmed here so its first load is paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';

const INTAKE = { kind: 'endpoint', method: 'POST', path: '/api/v1/apps/psa/intake', name: 'psa_intake', packageId: 'com.acme.psa' };
const STATUS = { kind: 'endpoint', method: 'GET', path: '/api/v1/apps/psa/status', name: 'psa_status', packageId: 'com.acme.psa' };
const OPENS_ONE = 'This app opens 1 address that anyone can call without signing in:';
const UNREAD = /^The app is installed, but which of its addresses anyone can call without signing in could not be read\. It may open some\..* and the server log gives the reason\.$/;
/** An install answered before the app runs (objectstack#44070): the whole sentence, so a word about a log or a failure is red. */
const PENDING = /^The app is installed, but which of its addresses anyone can call without signing in is not known yet\. It may open some\. The app’s marketplace page lists them once the app is running\.$/;
const PENDING_ZH = /^应用已安装，但现在还不知道它开放了哪些不用登录就能访问的地址，它可能开放了一些。应用启动后，它的市场页面会列出这些地址。$/;

/** The runtimes the page meets, as each serves `/runtime/config`. */
const RUNTIMES = {
  hosted: { cloudUrl: 'https://cloud.example', defaultEnvironmentId: 'env_1', installLocal: false },
  controlPlane: { cloudUrl: '', defaultEnvironmentId: undefined, installLocal: false },
  selfHosted: { cloudUrl: 'https://cloud.example', defaultEnvironmentId: 'env_1', installLocal: true },
} as const;

const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** What the servers answer. A test replaces the parts it is about, also between two reads. */
const server = {
  /** The installation read; `null` is an environment that does not hold the app. */
  installation: null as Record<string, unknown> | null,
  /** What the install answers, and what the installation read answers from then on. */
  installAnswer: {} as Record<string, unknown>,
  installationAfter: {} as Record<string, unknown>,
  /** What the installation read waits for before it answers, and the status it answers with. */
  readHeld: Promise.resolve() as Promise<void>,
  readStatus: 200,
  localInstalls: [] as unknown[],
  localAnswer: {} as Record<string, unknown>,
};
/** Every installation read's path, in order. */
let installationReads: string[] = [];

async function boot(runtime: keyof typeof RUNTIMES) {
  const { cloudUrl, defaultEnvironmentId, installLocal } = RUNTIMES[runtime];
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const { pathname } = new URL(String(input), 'http://console.test');
    const method = (init?.method ?? 'GET').toUpperCase();
    const ok = (data: unknown) => answer(200, { success: true, data });
    if (pathname === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl, defaultEnvironmentId, singleEnvironment: true,
        features: { installLocal, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (pathname === '/api/v1/marketplace/packages/pkg_psa') {
      return ok({
        package: { id: 'pkg_psa', manifest_id: 'com.acme.psa', display_name: 'PSA', latest_version: { id: 'ver_2', version: '2.0.0' } },
        versions: [{ id: 'ver_2', version: '2.0.0' }],
      });
    }
    if (pathname === '/api/v1/cloud-connection/install' || pathname === '/api/v1/actions/sys_package/install_package') {
      server.installation = server.installationAfter;
      return ok({ installation: { id: 'inst_1', environment_id: 'env_1', package_id: 'pkg_psa', version: '2.0.0' }, ...server.installAnswer });
    }
    if (pathname === '/api/v1/cloud-connection/installation' || /^\/api\/v1\/cloud\/environments\/[^/]+\/installations\//.test(pathname)) {
      installationReads.push(pathname);
      await server.readHeld;
      if (server.readStatus !== 200) return answer(server.readStatus, { success: false, error: { code: 'INTERNAL_ERROR', message: 'no' } });
      return ok(server.installation
        ? { installed: true, installationId: 'inst_1', version: '2.0.0', withSampleData: false, ...server.installation }
        : { installed: false });
    }
    if (pathname === '/api/v1/marketplace/install-local') {
      return method === 'POST'
        ? ok({ manifestId: 'com.acme.psa', version: '2.0.0', versionId: 'ver_2', installedAt: '2026-12-23T00:00:00Z', upgradedFrom: null, hotLoaded: true, ...server.localAnswer })
        : ok({ items: server.localInstalls, total: server.localInstalls.length });
    }
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${pathname}` } });
  }));
  await initRuntimeConfig();
}

vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // The control plane's console only offers the environments these name; every other read is the real client.
  listCloudEnvironments: async () => [{ id: 'env_2', display_name: 'Staging', organization_id: 'org_1' }],
  listInstallableOrgIds: async () => new Set(['org_1']),
}));

function renderPage(language: 'en' | 'zh' = 'en', adapter?: unknown) {
  const page = adapter
    ? <AdapterCtx.Provider value={adapter as never}><MarketplacePackagePage /></AdapterCtx.Provider>
    : <MarketplacePackagePage />;
  render(<I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>{page}</I18nProvider>);
}

/** Open the hosted dialog from the page's button and press its own Install or Update. */
async function installHosted(open: RegExp = /Install to Cloud/i, confirm = 'Install') {
  fireEvent.click(await screen.findByRole('button', { name: open }));
  const dialog = await screen.findByRole('dialog');
  const button = await within(dialog).findByRole('button', { name: confirm });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  return dialog;
}

const serveNow = () => act(async () => { gate.open(); await gate.opened; });
const notes = () => [...screen.queryAllByTestId('open-addresses'), ...screen.queryAllByTestId('open-addresses-unread')];

beforeEach(() => {
  gate.opened = new Promise<void>((resolve) => { gate.open = resolve; });
  installationReads = [];
  Object.assign(server, { installation: null, installAnswer: {}, installationAfter: {}, readHeld: Promise.resolve(), readStatus: 200, localInstalls: [], localAnswer: {} });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('a hosted install says which addresses the app opens without a sign-in (objectstack#43811)', () => {
  it('the answer\'s list, in the dialog while the app deploys, and on the page once it is closed', async () => {
    server.installAnswer = server.installationAfter = { openAddresses: [INTAKE] };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();

    const note = await within(dialog).findByTestId('open-addresses');
    expect(within(dialog).getByTestId('install-deploy-status')).toHaveTextContent('Deploying the app…');
    expect(note).toHaveTextContent(OPENS_ONE);
    expect(note).toHaveTextContent('POST /api/v1/apps/psa/intake');
    expect(within(note).queryByText('New')).toBeNull();
    expect(notes()).toHaveLength(1);

    await serveNow();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake'));
    expect(notes()).toHaveLength(1);
  });

  it('an update marks the address it added, and only that one', async () => {
    server.installation = { version: '1.0.0', openAddresses: [INTAKE] };
    server.installAnswer = { openAddresses: [INTAKE, { ...STATUS, new: true }] };
    server.installationAfter = { openAddresses: [INTAKE, STATUS] };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted(/^Update/, 'Update');

    const items = within(await within(dialog).findByTestId('open-addresses')).getAllByRole('listitem');
    expect(items.map((li) => li.textContent)).toEqual(['POST /api/v1/apps/psa/intake', 'GET /api/v1/apps/psa/statusNew']);
  });

  it('not read yet: the page says so, not that there is none, and lists them once the environment serves the app', async () => {
    server.installAnswer = server.installationAfter = { openAddresses: null };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();

    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    expect(notes()).toHaveLength(1);
    const readsBefore = installationReads.length;

    server.installation = { openAddresses: [INTAKE] };
    await serveNow();
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake'));
    expect(notes()).toHaveLength(1);
    expect(installationReads).toHaveLength(readsBefore + 1);
  });

  it('an update not read yet: the list the environment held before does not stand in for it', async () => {
    server.installation = { version: '1.0.0', openAddresses: [INTAKE] };
    server.installAnswer = { openAddresses: null };
    server.installationAfter = { openAddresses: [INTAKE] };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted(/^Update/, 'Update');

    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    expect(notes()).toHaveLength(1);
  });

  it('still not read once served: "not known yet" holds until that read answers, then the list could not be read', async () => {
    server.installAnswer = server.installationAfter = { openAddresses: null };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    const readsBefore = installationReads.length;

    let answerRead = () => {};
    server.readHeld = new Promise<void>((resolve) => { answerRead = resolve; });
    await serveNow();
    expect(await within(dialog).findByText('The app is deployed and ready.')).toBeInTheDocument();
    await waitFor(() => expect(installationReads).toHaveLength(readsBefore + 1));
    expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING);

    await act(async () => { answerRead(); });
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(notes()).toHaveLength(1);
    expect(installationReads).toHaveLength(readsBefore + 1);
  });

  it('a read once served that fails: the list could not be read, and is not asked for again', async () => {
    server.installAnswer = server.installationAfter = { openAddresses: null };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    const readsBefore = installationReads.length;

    server.readStatus = 500;
    await serveNow();
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(installationReads).toHaveLength(readsBefore + 1);
  });

  it('not read yet, and read as none once served: the caution goes', async () => {
    server.installAnswer = server.installationAfter = { openAddresses: null };
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();
    await within(dialog).findByTestId('open-addresses-unread');

    server.installation = {};
    await serveNow();
    await waitFor(() => expect(notes()).toHaveLength(0));
  });

  it.each([
    ['an app that opens none', {}],
    ['a control plane that predates the key and echoes no installation', { installation: undefined }],
  ])('CONTROL: %s: no key, nothing drawn', async (_name, installAnswer) => {
    server.installAnswer = installAnswer;
    await boot('hosted');
    renderPage();
    const dialog = await installHosted();
    await within(dialog).findByTestId('install-deploy-status');
    await serveNow();
    expect(await within(dialog).findByText('The app is deployed and ready.')).toBeInTheDocument();
    expect(notes()).toHaveLength(0);
  });

  it('the control plane\'s console, into another environment: the list, and an unread one read again there', async () => {
    server.installAnswer = { openAddresses: null };
    await boot('controlPlane');
    renderPage('en', { getClient: () => ({}) });
    const dialog = await installHosted();

    await waitFor(() => expect(within(dialog).getByTestId('open-addresses-unread')).toHaveTextContent(PENDING));
    expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'waiting');
    installationReads = [];
    server.installation = { openAddresses: [INTAKE] };
    await serveNow();
    await waitFor(() => expect(within(dialog).getByTestId('open-addresses')).toHaveTextContent('POST /api/v1/apps/psa/intake'));
    expect(installationReads).toEqual(['/api/v1/cloud/environments/env_2/installations/pkg_psa']);
  });
});

describe('an app installed in the hosted environment keeps its addresses on its page (objectstack#43811)', () => {
  it('a visit after the install: the list the installation read answers', async () => {
    server.installation = { openAddresses: [INTAKE] };
    await boot('hosted');
    renderPage();
    const note = await screen.findByTestId('open-addresses');
    expect(note).toHaveTextContent(OPENS_ONE);
    expect(note).toHaveTextContent('POST /api/v1/apps/psa/intake');
    expect(notes()).toHaveLength(1);
  });

  it.each([
    ['en', PENDING],
    ['zh', PENDING_ZH],
  ] as const)('a list that is not there yet, in %s: said, with no word of a failure', async (language, sentence) => {
    server.installation = { openAddresses: null };
    await boot('hosted');
    renderPage(language);
    await waitFor(() => expect(screen.getByTestId('open-addresses-unread')).toHaveTextContent(sentence));
    expect(notes()).toHaveLength(1);
  });

  it('in Chinese, from the real pack', async () => {
    server.installation = { openAddresses: [INTAKE] };
    await boot('hosted');
    renderPage('zh');
    const note = await screen.findByTestId('open-addresses');
    expect(note).toHaveTextContent('此应用开放了 1 个地址，任何人不用登录就能访问：');
    expect(note).toHaveTextContent('POST /api/v1/apps/psa/intake');
  });

  it('CONTROL: no key, from an app that opens none or a control plane that predates it: nothing drawn', async () => {
    server.installation = {};
    await boot('hosted');
    renderPage();
    expect(await screen.findByText('Installed · v2.0.0')).toBeInTheDocument();
    expect(notes()).toHaveLength(0);
  });

  it.each([
    ['a string', 'POST /api/v1/apps/psa/intake'],
    ['an object', { POST: '/api/v1/apps/psa/intake' }],
    ['an entry without its path', [{ kind: 'endpoint', method: 'POST' }]],
  ])('%s where the list belongs does not break the page', async (_name, openAddresses) => {
    server.installation = { openAddresses };
    await boot('hosted');
    renderPage();
    expect(await screen.findByText('Installed · v2.0.0')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'PSA' })).toBeInTheDocument();
  });
});

describe('a self-hosted runtime\'s own install is unchanged (objectstack#43415)', () => {
  const LOCAL = { packageId: 'pkg_psa', versionId: 'ver_2', manifestId: 'com.acme.psa', version: '2.0.0', installedAt: '2026-12-23T00:00:00Z', withSampleData: false };

  it('its own listing speaks, once, whatever the control plane answers', async () => {
    server.installation = { openAddresses: [STATUS] };
    server.localInstalls = [{ ...LOCAL, openAddresses: [INTAKE] }];
    await boot('selfHosted');
    renderPage();
    expect(await screen.findByText('POST /api/v1/apps/psa/intake')).toBeInTheDocument();
    await waitFor(() => expect(installationReads).toHaveLength(1));
    expect(screen.queryByText('GET /api/v1/apps/psa/status')).toBeNull();
    expect(notes()).toHaveLength(1);
  });

  it('a list its own listing could not read: could not be read, with the server log', async () => {
    server.localInstalls = [{ ...LOCAL, openAddresses: null }];
    await boot('selfHosted');
    renderPage();
    await waitFor(() => expect(screen.getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(notes()).toHaveLength(1);
  });

  it('a list its install answer could not read: could not be read, with the server log', async () => {
    server.localAnswer = { openAddresses: null };
    await boot('selfHosted');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Install' }));
    fireEvent.click(await screen.findByTestId('install-preview-confirm'));
    await waitFor(() => expect(screen.getByTestId('open-addresses-unread')).toHaveTextContent(UNREAD));
    expect(notes()).toHaveLength(1);
  });

  it('an install result draws one note, inside the result', async () => {
    server.localAnswer = { openAddresses: [INTAKE] };
    await boot('selfHosted');
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Install' }));
    fireEvent.click(await screen.findByTestId('install-preview-confirm'));
    const note = await screen.findByTestId('open-addresses');
    expect(note.closest('[role="status"]')).toHaveTextContent('Installed v2.0.0 to this runtime.');
    expect(notes()).toHaveLength(1);
  });
});
