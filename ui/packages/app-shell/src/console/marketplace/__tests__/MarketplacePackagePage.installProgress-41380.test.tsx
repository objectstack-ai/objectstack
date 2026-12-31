// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#41380 — the hosted install's elapsed-time hint while the request
 * is open, and, for an install into ANOTHER environment from the control
 * plane's console, the served two-step after it answers.
 *
 * Real subject: `MarketplacePackagePage`, the real `installPackage` over a
 * control-plane runtime-config boot (no cloud base, no environment of its own:
 * the picker), and the real `waitForServedInstallation` with its interval and
 * bound shrunk and driven by a virtual clock (objectstack#41648): `sleep`
 * advances it and yields one real macrotask, so the bound counts READS, never
 * wall time, and a loaded shard cannot expire it before the test has looked.
 * The install goes through `fetch`; the `served` reading through the SDK
 * client the page's adapter hands out (`environments.packages.get`). `t`
 * echoes the KEY.
 *
 * - CONTROL: without an adapter, or when the answer carries no `served`, the
 *   page says what the install answered (`marketplace.install.success`), as
 *   before.
 */

import '@testing-library/jest-dom/vitest';
// The permission loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

/**
 * The environments the picker lists. One listed is picked on open; with two
 * listed none is, so the two-environment case picks Staging, then Production.
 */
const STAGING = { id: 'env_2', display_name: 'Staging', organization_id: 'org_1' };
const PRODUCTION = { id: 'env_3', display_name: 'Production', organization_id: 'org_1' };
let envs = [STAGING];

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_hotcrm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { step?: number; total?: number; phase?: string }) =>
      (opts?.step !== undefined ? `«${key}|${opts.step}/${opts.total}|${opts.phase}»` : `«${key}»`),
    language: 'en',
  }),
}));

vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getMarketplacePackage: async () => ({
    package: {
      id: 'pkg_hotcrm',
      manifest_id: 'com.hotcrm.app',
      display_name: 'HotCRM',
      description: 'A CRM.',
      latest_version: { version: '7.0.1' },
    },
    versions: [{ id: 'v701', version: '7.0.1' }],
  }),
  getCloudInstallationInfo: async () => null,
  listLocalInstalls: async () => [],
  listCloudEnvironments: async () => envs,
  listInstallableOrgIds: async () => new Set(['org_1']),
  cloudConsoleUrl: () => '',
  countLocalSampleData: async () => null,
}));

/**
 * The wait's clock. `sleep(ms)` moves it on by `ms`, then yields one real
 * macrotask so React renders between reads; `now()` reads it. With an interval
 * of 10 and a bound of 60 one wait is seven reads, however slow the shard. A
 * read that is held (see `adapterServing`) does not move it.
 */
const clock = vi.hoisted(() => ({ now: 0 }));

vi.mock('../waitForServedInstallation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../waitForServedInstallation')>();
  return {
    ...actual,
    waitForServedInstallation: (o: Parameters<typeof actual.waitForServedInstallation>[0]) =>
      actual.waitForServedInstallation({
        ...o,
        intervalMs: 10,
        capMs: 60,
        now: () => clock.now,
        sleep: async (ms: number) => {
          clock.now += ms;
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        },
      }),
  };
});
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));
vi.mock('../../../components/suggestedSetLabel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackagePermissionSets: () => [],
}));

import { AdapterCtx } from '@object-ui/react';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const INSTALL_URL = '/api/v1/actions/sys_package/install_package';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Releases the held install request. */
let releaseInstall: (() => void) | null = null;
let holdInstall = false;

async function bootControlPlane() {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.endsWith('/api/v1/runtime/config')) {
      return json({
        features: { installLocal: false, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (url.endsWith(INSTALL_URL)) {
      if (holdInstall) await new Promise<void>((resolve) => { releaseInstall = resolve; });
      return json({ success: true, data: { installation: { id: 'inst_1', environment_id: 'env_2', package_id: 'pkg_hotcrm', version: '7.0.1' } } });
    }
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'not stubbed' } }, 404);
  }));
  await initRuntimeConfig();
}

/**
 * An adapter whose SDK client answers `environments.packages.get` from
 * `readings`, the last one repeating. With `holdFrom`, the read at that index
 * and every later one waits until `open()` is called: the test then decides
 * when the wait may settle.
 */
function adapterServing(readings: unknown[], { holdFrom }: { holdFrom?: number } = {}) {
  const asked: string[][] = [];
  let i = 0;
  let open: () => void = () => {};
  const gate = holdFrom === undefined ? null : new Promise<void>((resolve) => { open = resolve; });
  const adapter = {
    getClient: () => ({
      environments: {
        packages: {
          get: async (env: string, pkg: string) => {
            asked.push([env, pkg]);
            const at = i++;
            if (gate && at >= holdFrom!) await gate;
            return readings[Math.min(at, readings.length - 1)];
          },
        },
      },
    }),
  };
  return { adapter, asked, open: () => open() };
}

const served = (state: string, error: string | null = null) =>
  ({ package: {}, installed: true, version: '7.0.1', served: { state, observedStatus: null, observedAt: null, error } });

/** Pick the environment whose option reads `name` in the dialog's picker. */
async function pickEnvironment(dialog: HTMLElement, name: RegExp) {
  fireEvent.keyDown(within(dialog).getByRole('combobox'), { key: 'ArrowDown' });
  fireEvent.click(within(await screen.findByRole('listbox')).getByRole('option', { name }));
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
}

/** Open the dialog and press Install; with more than one environment listed, pick `env` first. */
async function installFromDialog(adapter?: unknown, env?: RegExp) {
  await bootControlPlane();
  const page = <MarketplacePackagePage />;
  render(adapter ? <AdapterCtx.Provider value={adapter as never}>{page}</AdapterCtx.Provider> : page);
  await screen.findByText('HotCRM');
  fireEvent.click(await screen.findByRole('button', { name: /«marketplace\.action\.installToCloud»/ }));
  const dialog = await screen.findByRole('dialog');
  if (env) await pickEnvironment(dialog, env);
  const install = await within(dialog).findByRole('button', { name: '«marketplace.action.install»' });
  await waitFor(() => expect(install).toBeEnabled());
  fireEvent.click(install);
  return dialog;
}

beforeEach(() => {
  clock.now = 0;
  envs = [STAGING];
  holdInstall = false;
  releaseInstall = null;
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the open install request draws its elapsed time (objectstack#41380)', () => {
  it('while the request is open, and no longer once it answers', async () => {
    holdInstall = true;
    const { adapter } = adapterServing([served('live')]);
    const dialog = await installFromDialog(adapter);
    expect(await within(dialog).findByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed»');
    await waitFor(() => expect(releaseInstall).not.toBeNull());
    releaseInstall!();
    await waitFor(() => expect(within(dialog).queryByTestId('install-elapsed')).toBeNull());
  });
});

describe('an install into another environment waits for its served reading (objectstack#41380)', () => {
  it('installed, taking effect → live', async () => {
    // The third read, the one that settles, is held until the note has been
    // read pending: nothing can settle or expire the wait before that.
    const { adapter, asked, open } = adapterServing([served('pending'), served('pending'), served('live')], { holdFrom: 2 });
    const dialog = await installFromDialog(adapter);
    const note = await within(dialog).findByTestId('install-served-status');
    expect(note).toHaveTextContent('«marketplace.install.servedPending»');
    open();
    await waitFor(() => expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'live'));
    expect(within(dialog).getByTestId('install-served-status')).toHaveTextContent('«marketplace.install.servedLive»');
    expect(asked[0]).toEqual(['env_2', 'com.hotcrm.app']);
    expect(within(dialog).queryByText('«marketplace.install.success»')).toBeNull();
  });

  it('a failed build says so, with the reason the environment reported', async () => {
    const { adapter } = adapterServing([served('failed', 'object crm_deal: field stage refused')]);
    const dialog = await installFromDialog(adapter);
    await waitFor(() => expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'failed'));
    expect(within(dialog).getByTestId('install-served-status')).toHaveTextContent('«marketplace.install.servedFailed»');
    expect(within(dialog).getByTestId('install-served-error')).toHaveTextContent('object crm_deal: field stage refused');
  });

  it('a bound that expires while pending offers another check, which can settle', async () => {
    const readings = [served('pending')];
    const { adapter } = adapterServing(readings);
    const dialog = await installFromDialog(adapter);
    await waitFor(() => expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'timeout'));
    expect(within(dialog).getByTestId('install-served-status')).toHaveTextContent('«marketplace.install.servedTimeout»');
    readings.push(served('live'));
    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.checkAgain»' }));
    await waitFor(() => expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'live'));
  });

  it('CONTROL: an answer with no `served` says what the install answered', async () => {
    const { adapter } = adapterServing([{ package: {}, installed: true, version: '7.0.1' }]);
    const dialog = await installFromDialog(adapter);
    expect(await within(dialog).findByText('«marketplace.install.success»')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('install-served-status')).toBeNull();
  });

  it('CONTROL: with no adapter the page says what the install answered', async () => {
    const dialog = await installFromDialog();
    expect(await within(dialog).findByText('«marketplace.install.success»')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('install-served-status')).toBeNull();
  });
});

describe('picking another environment drops the reading of the one installed into (objectstack#41380)', () => {
  it('the note goes and Install is offered for the new pick', async () => {
    envs = [STAGING, PRODUCTION];
    const { adapter } = adapterServing([served('live')]);
    const dialog = await installFromDialog(adapter, /Staging/);
    await waitFor(() => expect(within(dialog).getByTestId('install-served-status')).toHaveAttribute('data-phase', 'live'));
    const install = within(dialog).getByRole('button', { name: '«marketplace.action.install»' });
    expect(install).toBeDisabled();

    await pickEnvironment(dialog, /Production/);
    await waitFor(() => expect(within(dialog).queryByTestId('install-served-status')).toBeNull());
    expect(install).toBeEnabled();
  });
});

/**
 * objectstack#40908 — a LOCAL install (install-local, `features.installLocal`)
 * sends a fresh `progressId` with its POST and, while that request is open,
 * reads the phase from `GET …/install-local/progress/:progressId` and names it.
 * The real `installLocal` and `getInstallLocalProgress` go through `fetch`.
 */
describe('a local install names the phase it has reached (objectstack#40908)', () => {
  const LOCAL_INSTALL = '/api/v1/marketplace/install-local';
  let progressAnswer: { status: number; body: unknown };
  let installPosts: Array<Record<string, unknown>>;
  let progressReads: string[];

  async function bootLocal() {
    resetRuntimeConfigForTesting();
    installPosts = [];
    progressReads = [];
    vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      const method = (init?.method ?? 'GET').toUpperCase();
      if (path === '/api/v1/runtime/config') {
        return json({
          features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
          branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
        });
      }
      if (path === LOCAL_INSTALL && method === 'POST') {
        const sent = JSON.parse(init?.body ?? '{}');
        // objectstack#47392 — the page's own dry run (pinned in installRefusal-47392) installs nothing.
        if (sent.dryRun) return json({ success: true, data: {} });
        installPosts.push(sent);
        await new Promise<void>((resolve) => { releaseInstall = resolve; });
        return json({ success: true, data: { manifestId: 'com.hotcrm.app', version: '7.0.1', versionId: 'v701', hotLoaded: true, upgradedFrom: null } });
      }
      if (path.startsWith(`${LOCAL_INSTALL}/progress/`) && method === 'GET') {
        progressReads.push(decodeURIComponent(path.slice(`${LOCAL_INSTALL}/progress/`.length)));
        return json(progressAnswer.body, progressAnswer.status);
      }
      return json({ success: false, error: { code: 'NOT_FOUND', message: 'not stubbed' } }, 404);
    }));
    await initRuntimeConfig();
  }

  async function startLocalInstall() {
    await bootLocal();
    render(<MarketplacePackagePage />);
    await screen.findByText('HotCRM');
    fireEvent.click(await screen.findByRole('button', { name: '«marketplace.action.install»' }));
    fireEvent.click(await screen.findByTestId('install-preview-confirm'));
    await waitFor(() => expect(installPosts).toHaveLength(1));
  }

  it('while the request is open the phase is drawn, read under the id the POST sent; it goes once the install answers', async () => {
    progressAnswer = { status: 200, body: { success: true, data: { progressId: 'x', phase: 'migrate', step: 4, total: 6 } } };
    await startLocalInstall();
    const sent = installPosts[0].progressId;
    expect(typeof sent).toBe('string');
    expect(sent as string).toMatch(/^[A-Za-z0-9_-]{8,64}$/);

    const line = await screen.findByText('«marketplace.install.progressStep|4/6|«marketplace.install.progressPhase.migrate»»');
    expect(line).toHaveAttribute('data-testid', 'install-phase');
    expect(new Set(progressReads)).toEqual(new Set([sent]));
    // The busy button names the phase too.
    expect(screen.getByRole('button', { name: '«marketplace.install.progressPhase.migrate»' })).toBeDisabled();

    await waitFor(() => expect(releaseInstall).not.toBeNull());
    releaseInstall!();
    await waitFor(() => expect(screen.queryByTestId('install-elapsed')).toBeNull());
    expect(screen.queryByTestId('install-phase')).toBeNull();
  });

  it('CONTROL: a runtime with no progress route (404) keeps the elapsed time and the busy label it always had', async () => {
    progressAnswer = { status: 404, body: { success: false, error: { code: 'NOT_FOUND', message: 'no route' } } };
    await startLocalInstall();
    expect(await screen.findByTestId('install-elapsed')).toHaveTextContent('«marketplace.install.progressElapsed»');
    await waitFor(() => expect(progressReads.length).toBeGreaterThan(0));
    expect(screen.getByTestId('install-phase')).toBeEmptyDOMElement();
    expect(screen.getByRole('button', { name: '«marketplace.action.working»' })).toBeDisabled();

    await waitFor(() => expect(releaseInstall).not.toBeNull());
    releaseInstall!();
    await waitFor(() => expect(screen.queryByTestId('install-elapsed')).toBeNull());
  });
});
