// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The two install doors with no upgrade-plan route confirm a schema upgrade
 * too (objectstack#39149), as the control-plane dialog does since
 * objectstack#38958.
 *
 * - The install-local door (`POST /api/v1/marketplace/install-local`) refuses
 *   an upgrade that renames or retypes stored fields `409
 *   SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, its findings and token in
 *   `error.details`, until the same request carries `confirmSchemaUpgrade`.
 *   The confirm in front of the local Install opens again with those findings,
 *   and its button sends the token.
 * - The tenant-runtime door (`POST /api/v1/cloud-connection/install`, a
 *   hosted environment with a cloud base) relays the control plane's refusal
 *   and forwards `confirm_schema_upgrade`. The hosted dialog draws the
 *   refusal's findings and sends their token on the next click; it reads no
 *   plan, since this runtime serves no plan route.
 *
 * Real subject: `MarketplacePackagePage`, the real `installLocal` and
 * `installPackage` and the genuine runtime-config boot; only `fetch` is
 * stubbed, so each assertion reads the request that left. `t` echoes the KEY.
 */

import '@testing-library/jest-dom/vitest';
// The permission loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_crm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

/** `«key»`, or `«key|a=1,b=2»` with the interpolation values (never `defaultValue`). */
function echo(key: string, opts?: Record<string, unknown>): string {
  const values = Object.entries(opts ?? {}).filter(([k]) => k !== 'defaultValue');
  return values.length ? `«${key}|${values.map(([k, v]) => `${k}=${String(v)}`).join(',')}»` : `«${key}»`;
}

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: echo, language: 'en' }),
}));

vi.mock('../waitForServedApp', () => ({ waitForServedApp: async () => ({ served: true, apps: [] }) }));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const PKG = 'com.example.crm';
const MANIFEST_PATH = '/api/v1/marketplace/packages/pkg_crm/versions/latest/manifest';
const LOCAL_INSTALL_PATH = '/api/v1/marketplace/install-local';
const CLOUD_INSTALL_PATH = '/api/v1/cloud-connection/install';
const HOSTED_CLOUD = 'https://cloud.example.test';

const CATALOG_PACKAGE = {
  package: { id: 'pkg_crm', manifest_id: PKG, display_name: 'Example CRM', latest_version: { id: 'ver_5', version: '5.0.0' } },
  versions: [{ id: 'ver_5', version: '5.0.0' }],
};

const MANAGED_ANSWER = {
  manifestId: PKG, version: '5.0.0', versionId: 'ver_5', installedAt: '2026-12-02T00:00:00.000Z',
  hotLoaded: true, upgradedFrom: '4.0.1',
};

const RETYPE = {
  kind: 'type_change', object: 'crm_deal', field: 'stage', from: 'text', to: 'select', category: 'needs_confirm',
  describe: 'crm_deal.stage changes type text → select (needs_confirm): …', rows: 12,
};
const RENAME = {
  kind: 'suspected_rename', object: 'crm_account', field: 'balance', type: 'currency',
  candidates: [{ field: 'open_balance', type: 'currency' }], describe: 'crm_account.balance (currency) is removed while …',
};

/** A `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` as both doors answer it, the findings and token in `error.details` when given. */
const schemaRefusal = (details?: { findings: unknown[]; findingSet: string }) => ({
  status: 409,
  body: {
    success: false,
    error: {
      code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
      message: 'Upgrading would change stored fields … send the same request with "confirmSchemaUpgrade": "…".',
      ...(details ? { details: { manifestId: PKG, ...details } } : {}),
    },
  },
});

let installs: Array<{ status: number; body: unknown }>;
let localPosts: Array<Record<string, unknown>>;
let cloudPosts: Array<Record<string, unknown>>;
let answered: string[];

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

/** `installLocal: true` is a self-hosted runtime; `false` with a cloud base is a hosted (tenant-runtime) environment. */
async function boot(installLocal: boolean) {
  const cloudUrl = installLocal ? '' : HOSTED_CLOUD;
  resetRuntimeConfigForTesting();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
      const path = new URL(String(input), 'http://console.test').pathname;
      const method = (init?.method ?? 'GET').toUpperCase();
      answered.push(`${method} ${path}`);
      if (path === '/api/v1/runtime/config') {
        return answer(200, {
          cloudUrl,
          singleEnvironment: true,
          ...(cloudUrl ? { defaultEnvironmentId: 'env_1' } : {}),
          features: { installLocal, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
          branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
        });
      }
      if (path === LOCAL_INSTALL_PATH && method === 'GET') return answer(200, { success: true, data: { items: [], total: 0 } });
      if (path === MANIFEST_PATH) {
        return answer(200, { success: true, data: { manifest: { id: PKG, namespace: 'crm', version: '5.0.0', type: 'app', name: 'CRM' }, version: '5.0.0', version_id: 'ver_5' } });
      }
      if (path === LOCAL_INSTALL_PATH && method === 'POST') {
        // objectstack#40908 — each local install sends a fresh `progressId` (pinned in
        // MarketplacePackagePage.installProgress-41380); these pins read the rest of the body.
        const { progressId: _progressId, ...sent } = JSON.parse(init?.body ?? '{}');
        // objectstack#47392 — the page's own dry run (pinned in installRefusal-47392) installs nothing.
        if (sent.dryRun) return answer(200, { success: true, data: {} });
        localPosts.push(sent);
        const next = installs.shift() ?? { status: 200, body: { success: true, data: MANAGED_ANSWER } };
        return answer(next.status, next.body);
      }
      if (path === CLOUD_INSTALL_PATH && method === 'POST') {
        cloudPosts.push(JSON.parse(init?.body ?? '{}'));
        const next = installs.shift()
          ?? { status: 200, body: { success: true, data: { installation: { id: 'inst_1', environment_id: 'env_1', package_id: 'pkg_crm', version: '5.0.0' } } } };
        return answer(next.status, next.body);
      }
      if (path === '/api/v1/cloud-connection/installation') return answer(200, { success: true, data: { installed: false } });
      if (path === '/api/v1/marketplace/packages/pkg_crm') return answer(200, { success: true, data: CATALOG_PACKAGE });
      return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
    }),
  );
  await initRuntimeConfig();
}

const planReads = () => answered.filter((a) => a.includes('/upgrade-plan'));

beforeEach(() => {
  installs = [];
  localPosts = [];
  cloudPosts = [];
  answered = [];
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the install-local door: the runtime\'s refusal is confirmed in the confirm in front of Install', () => {
  async function renderLocal() {
    await boot(true);
    render(<MarketplacePackagePage />);
    await screen.findByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(answered).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
  }

  /** Press the page's Install, then the confirm's own button. */
  async function installLocally() {
    fireEvent.click(screen.getByRole('button', { name: '«marketplace.action.install»' }));
    fireEvent.click(await screen.findByTestId('install-preview-confirm'));
  }

  it('a refusal reopens the confirm with its findings in words, and its button sends exactly their token', async () => {
    await renderLocal();
    installs = [schemaRefusal({ findings: [RETYPE, RENAME], findingSet: 'schema-upgrade:local1' })];

    await installLocally();
    await waitFor(() => expect(localPosts).toHaveLength(1));
    expect(localPosts[0]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask' });

    const dialog = await screen.findByTestId('install-preview-dialog');
    const items = await within(dialog).findAllByTestId('schema-upgrade-finding');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('«marketplace.install.schemaUpgrade.typeChange|name=crm_deal.stage,from=text,to=select»');
    expect(items[0]).toHaveTextContent('«marketplace.install.schemaUpgrade.rows|rows=12»');
    expect(items[1]).toHaveTextContent('«marketplace.install.schemaUpgrade.suspectedRename|name=crm_account.balance,added=crm_account.open_balance»');
    // Said as this runtime's ask, in the console's words: never the envelope, which names a request field.
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListedLocal»');
    expect(screen.queryByText(/confirmSchemaUpgrade/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask', confirmSchemaUpgrade: 'schema-upgrade:local1' });
    expect(await screen.findByText('«marketplace.install.localSuccess|version=5.0.0,name=Example CRM»')).toBeInTheDocument();
    expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument();
  });

  it('a token the findings outgrew is refused again: the fresh findings replace the old, and the next click sends the fresh token', async () => {
    await renderLocal();
    installs = [
      schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:old' }),
      schemaRefusal({ findings: [RETYPE, RENAME], findingSet: 'schema-upgrade:new' }),
    ];

    await installLocally();
    const first = await screen.findByTestId('install-preview-dialog');
    await within(first).findAllByTestId('schema-upgrade-finding');
    fireEvent.click(within(first).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(2));

    const second = await screen.findByTestId('install-preview-dialog');
    await waitFor(() => expect(within(second).getAllByTestId('schema-upgrade-finding')).toHaveLength(2));
    fireEvent.click(within(second).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(3));
    expect(localPosts.map((b) => b.confirmSchemaUpgrade)).toEqual([undefined, 'schema-upgrade:old', 'schema-upgrade:new']);
  });

  it('a refusal that lists no findings says the install cannot be confirmed from the console, and promises no list', async () => {
    await renderLocal();
    installs = [schemaRefusal()];

    await installLocally();
    expect(await screen.findByText('«marketplace.install.schemaUpgrade.refusedUnreadableLocal»')).toBeInTheDocument();
    expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('schema-upgrade-findings')).not.toBeInTheDocument();
    expect(screen.queryByText(/confirmSchemaUpgrade/)).not.toBeInTheDocument();
  });

  it('CONTROL — the confirm opened again from the page after a refusal starts over: no findings, no token', async () => {
    await renderLocal();
    installs = [schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:abandoned' })];

    await installLocally();
    const dialog = await screen.findByTestId('install-preview-dialog');
    await within(dialog).findAllByTestId('schema-upgrade-finding');
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));
    await waitFor(() => expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument());

    await installLocally();
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask' });
    expect(screen.queryByTestId('schema-upgrade-findings')).not.toBeInTheDocument();
  });
});

describe('the tenant-runtime door: the relayed refusal is confirmed in the hosted dialog', () => {
  async function openHosted() {
    await boot(false);
    render(<MarketplacePackagePage />);
    fireEvent.click(await screen.findByRole('button', { name: '«marketplace.action.installToCloud»' }));
    const dialog = await screen.findByRole('dialog');
    const install = within(dialog).getByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(install).toBeEnabled());
    return { dialog, install };
  }

  it('a refusal carrying findings and a token draws them and sends the token as `confirm_schema_upgrade`, with no plan read', async () => {
    const { dialog, install } = await openHosted();
    installs = [schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:hosted' })];

    fireEvent.click(install);
    const items = await within(dialog).findAllByTestId('schema-upgrade-finding');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('«marketplace.install.schemaUpgrade.typeChange|name=crm_deal.stage,from=text,to=select»');
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListed»');

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(cloudPosts).toHaveLength(2));
    expect(cloudPosts[1]).toEqual({ package_id: 'pkg_crm', seed_sample_data: false, confirm_schema_upgrade: 'schema-upgrade:hosted' });
    expect(planReads()).toEqual([]);
  });

  it('a refusal with no findings says the update cannot be confirmed here, reads no plan, and draws no list', async () => {
    const { dialog, install } = await openHosted();
    installs = [schemaRefusal()];

    fireEvent.click(install);
    await waitFor(() => expect(within(dialog).getByTestId('schema-upgrade-refused'))
      .toHaveTextContent('«marketplace.install.schemaUpgrade.refusedUnreadable»'));
    expect(within(dialog).queryByTestId('schema-upgrade-findings')).not.toBeInTheDocument();
    expect(planReads()).toEqual([]);
  });

  it('CONTROL — an install nobody refused reads no plan and sends no `confirm_schema_upgrade`', async () => {
    const { install } = await openHosted();

    fireEvent.click(install);
    await waitFor(() => expect(cloudPosts).toHaveLength(1));
    expect(cloudPosts[0]).toEqual({ package_id: 'pkg_crm', seed_sample_data: false });
    expect(planReads()).toEqual([]);
  });
});
