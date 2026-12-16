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
  useObjectTranslation: () => ({ t: (key: string) => `«${key}»`, language: 'en' }),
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
