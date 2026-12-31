// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The install-local door's other two confirmations, and the catalog org card
 * (objectstack#39183).
 *
 * The install-local door stops an install `409` for three decisions, one at a
 * time, in this order: `UNIQUE_SCOPE_CONFIRMATION_REQUIRED` (confirmed by
 * `confirmGlobalUniques`, the listed finding ids), then
 * `ACCESS_UPGRADE_CONFIRMATION_REQUIRED` (`confirmAccessUpgrade`, the finding
 * set's token), then `SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`
 * (`confirmSchemaUpgrade`, objectstack#39149). A confirmation is recorded only
 * when the install goes through, so each resend carries every confirmation
 * the console has sent before it.
 *
 * - The package page's confirm in front of the local Install draws each
 *   refusal's findings in turn, and its button sends them confirmed.
 * - The catalog org card opens its own confirm for the same refusals; on a
 *   hosted environment (the tenant-runtime door, which forwards
 *   `confirm_schema_upgrade` and `confirm_access_upgrade`, objectstack#42663)
 *   it confirms those two families and not the unique-scope one.
 * - The package page's hosted dialog confirms the same two.
 *
 * Real subjects: `MarketplacePackagePage` and `MarketplacePage`, the real
 * `installLocal` and `installPackage` and the genuine runtime-config boot;
 * only `fetch` (and the catalog lists of the org card) are stubbed, so each
 * assertion reads the request that left. `t` echoes the KEY.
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
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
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

const PKG = 'com.example.crm';
const ORG_ROW = {
  id: 'pkg_crm',
  manifest_id: PKG,
  display_name: 'Example CRM',
  description: 'A CRM.',
  category: null,
  icon_url: null,
  visibility: 'org',
  latest_version: '5.0.0',
};

vi.mock('../waitForServedApp', () => ({ waitForServedApp: async () => ({ served: true, apps: [] }) }));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));
vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  listMarketplacePackages: async () => ({ items: [] }),
  listLocalInstalls: async () => [],
  listOrgPackages: async () => ({ connected: true, items: [ORG_ROW] }),
  listInstalledPackages: async () => ({ connected: true, items: [] }),
}));

import { ActiveOrganizationStorage } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
import { MarketplacePage } from '../MarketplacePage';

const MANIFEST_PATH = '/api/v1/marketplace/packages/pkg_crm/versions/latest/manifest';
const LOCAL_INSTALL_PATH = '/api/v1/marketplace/install-local';
const CLOUD_INSTALL_PATH = '/api/v1/cloud-connection/install';
const HOSTED_CLOUD = 'https://cloud.example.test';

const CATALOG_PACKAGE = {
  package: { id: 'pkg_crm', manifest_id: PKG, display_name: 'Example CRM', latest_version: { id: 'ver_5', version: '5.0.0' } },
  versions: [{ id: 'ver_5', version: '5.0.0' }],
};

const MANAGED_ANSWER = {
  manifestId: PKG, version: '5.0.0', versionId: 'ver_5', installedAt: '2026-12-03T00:00:00.000Z',
  hotLoaded: true, upgradedFrom: '4.0.1',
};

const UNIQUE_CODE = {
  id: 'crm_account:field:code', object: 'crm_account', kind: 'field', columns: ['code'], spelling: "unique: 'global'",
  describe: "crm_account.code is unique across the whole installation (unique: 'global')",
};
const UNIQUE_EMAIL = {
  id: 'crm_contact:index:email_idx', object: 'crm_contact', kind: 'index', name: 'email_idx', columns: ['email'], spelling: 'index unique',
  describe: 'crm_contact index email_idx is unique across the whole installation',
};
const ACCESS_ORPHAN = {
  kind: 'orphan', type: 'permission_set', name: 'crm_viewer', packageId: PKG, switchedOff: true,
  describe: "permission_set 'crm_viewer' carries a switch-off in this system, and the upgrade no longer ships it",
};
const RETYPE = {
  kind: 'type_change', object: 'crm_deal', field: 'stage', from: 'text', to: 'select', category: 'needs_confirm',
  describe: 'crm_deal.stage changes type text → select (needs_confirm): …', rows: 12,
};

/** The door's `409 UNIQUE_SCOPE_CONFIRMATION_REQUIRED`, its pending findings in `error.details` when given. */
const uniqueRefusal = (findings?: unknown[]) => ({
  status: 409,
  body: {
    success: false,
    error: {
      code: 'UNIQUE_SCOPE_CONFIRMATION_REQUIRED',
      message: 'Install of com.example.crm stopped: installation-wide unique constraints need a decision …',
      ...(findings
        ? { details: { posture: 'isolated', findings, confirmWith: { body: { confirmGlobalUniques: findings.map((f: any) => f.id) }, cli: 'os package install … --confirm-global-uniques' } } }
        : {}),
    },
  },
});

/** The door's `409 ACCESS_UPGRADE_CONFIRMATION_REQUIRED`, its findings and token in `error.details` when given. */
const accessRefusal = (details?: { findings: unknown[]; findingSet: string }) => ({
  status: 409,
  body: {
    success: false,
    error: {
      code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED',
      message: 'Upgrading "com.example.crm" would change what access choices made in this system cover — … send the same request with "confirmAccessUpgrade": "…".',
      ...(details
        ? { details: { manifestId: PKG, ...details, confirmWith: { body: { confirmAccessUpgrade: details.findingSet }, cli: '…' } } }
        : {}),
    },
  },
});

/** A `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, its findings and token in `error.details`. */
const schemaRefusal = (details: { findings: unknown[]; findingSet: string }) => ({
  status: 409,
  body: {
    success: false,
    error: { code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED', message: 'Upgrading would change stored fields …', details: { manifestId: PKG, ...details } },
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
  ActiveOrganizationStorage.set('org_1');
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

describe('the package page: the confirm in front of the local Install confirms every family the door stops for', () => {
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

  it('unique scope, then access, then schema: each refusal is drawn in turn, and each resend carries every confirmation sent so far', async () => {
    await renderLocal();
    installs = [
      uniqueRefusal([UNIQUE_CODE, UNIQUE_EMAIL]),
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:a1' }),
      schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:s1' }),
    ];

    await installLocally();
    await waitFor(() => expect(localPosts).toHaveLength(1));
    expect(localPosts[0]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask' });

    // 1. Unique scope: the door's own sentence per finding, said as this runtime's ask.
    let dialog = await screen.findByTestId('install-preview-dialog');
    const uniques = await within(dialog).findAllByTestId('unique-scope-finding');
    expect(uniques.map((li) => li.textContent)).toEqual([UNIQUE_CODE.describe, UNIQUE_EMAIL.describe]);
    expect(within(dialog).getByTestId('unique-scope-refused')).toHaveTextContent('«marketplace.install.uniqueScope.refused»');
    expect(screen.queryByText(/confirmGlobalUniques/)).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.uniqueScope.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask', confirmGlobalUniques: [UNIQUE_CODE.id, UNIQUE_EMAIL.id] });

    // 2. Access: its findings replace the uniques; the resend keeps the uniques confirmed.
    dialog = await screen.findByTestId('install-preview-dialog');
    const access = await within(dialog).findAllByTestId('access-upgrade-finding');
    expect(access.map((li) => li.textContent)).toEqual([ACCESS_ORPHAN.describe]);
    expect(within(dialog).getByTestId('access-upgrade-refused')).toHaveTextContent('«marketplace.install.accessUpgrade.refused»');
    expect(within(dialog).queryByTestId('unique-scope-findings')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(3));
    expect(localPosts[2]).toEqual({
      packageId: 'pkg_crm',
      earlierSampleData: 'ask',
      confirmGlobalUniques: [UNIQUE_CODE.id, UNIQUE_EMAIL.id],
      confirmAccessUpgrade: 'access-upgrade:a1',
    });

    // 3. Schema: drawn by the #39149 view; the resend carries all three.
    dialog = await screen.findByTestId('install-preview-dialog');
    expect(await within(dialog).findAllByTestId('schema-upgrade-finding')).toHaveLength(1);
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListedLocal»');
    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(4));
    expect(localPosts[3]).toEqual({
      packageId: 'pkg_crm',
      earlierSampleData: 'ask',
      confirmGlobalUniques: [UNIQUE_CODE.id, UNIQUE_EMAIL.id],
      confirmAccessUpgrade: 'access-upgrade:a1',
      confirmSchemaUpgrade: 'schema-upgrade:s1',
    });
    expect(await screen.findByText(/marketplace\.install\.localSuccess/)).toBeInTheDocument();
  });

  it('an access refusal answered again (its findings changed) is confirmed with the fresh token, not the stale one', async () => {
    await renderLocal();
    installs = [
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:old' }),
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:new' }),
    ];

    await installLocally();
    let dialog = await screen.findByTestId('install-preview-dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask', confirmAccessUpgrade: 'access-upgrade:old' });

    dialog = await screen.findByTestId('install-preview-dialog');
    fireEvent.click(await within(dialog).findByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    await waitFor(() => expect(localPosts).toHaveLength(3));
    expect(localPosts[2]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask', confirmAccessUpgrade: 'access-upgrade:new' });
  });

  it('cancelling the confirm installs nothing, and the page\'s Install starts over with no confirmation', async () => {
    await renderLocal();
    installs = [uniqueRefusal([UNIQUE_CODE])];

    await installLocally();
    const dialog = await screen.findByTestId('install-preview-dialog');
    await within(dialog).findAllByTestId('unique-scope-finding');
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));
    await waitFor(() => expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument());
    expect(localPosts).toHaveLength(1);

    await installLocally();
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: 'pkg_crm', earlierSampleData: 'ask' });
  });

  it('a refusal listing nothing to confirm is said in the console\'s words, and no confirm opens', async () => {
    await renderLocal();
    installs = [accessRefusal()];

    await installLocally();
    expect(await screen.findByText('«marketplace.install.accessUpgrade.refusedUnreadable»')).toBeInTheDocument();
    expect(screen.queryByTestId('install-preview-dialog')).not.toBeInTheDocument();
    expect(screen.queryByText(/confirmAccessUpgrade/)).not.toBeInTheDocument();
  });
});

describe('the catalog org card confirms what the door stops its install for', () => {
  async function installFromOrgCard() {
    render(<MarketplacePage />);
    const card = await screen.findByTestId(`org-card-${PKG}`);
    fireEvent.click(within(card).getByRole('button', { name: '«marketplace.org.install»' }));
  }

  it('install-local: unique scope then access, each confirmed in the card\'s confirm, the resend carrying both', async () => {
    await boot(true);
    installs = [
      uniqueRefusal([UNIQUE_CODE]),
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:a1' }),
    ];
    await installFromOrgCard();
    await waitFor(() => expect(localPosts).toHaveLength(1));
    expect(localPosts[0]).toEqual({ packageId: PKG, versionId: 'latest' });

    let dialog = await screen.findByTestId('org-install-confirm-dialog');
    expect(within(dialog).getByText('«marketplace.org.confirmTitle|name=Example CRM»')).toBeInTheDocument();
    expect((await within(dialog).findAllByTestId('unique-scope-finding')).map((li) => li.textContent)).toEqual([UNIQUE_CODE.describe]);
    fireEvent.click(within(dialog).getByTestId('org-install-confirm'));
    await waitFor(() => expect(localPosts).toHaveLength(2));
    expect(localPosts[1]).toEqual({ packageId: PKG, versionId: 'latest', confirmGlobalUniques: [UNIQUE_CODE.id] });

    dialog = await screen.findByTestId('org-install-confirm-dialog');
    expect((await within(dialog).findAllByTestId('access-upgrade-finding')).map((li) => li.textContent)).toEqual([ACCESS_ORPHAN.describe]);
    fireEvent.click(within(dialog).getByTestId('org-install-confirm'));
    await waitFor(() => expect(localPosts).toHaveLength(3));
    expect(localPosts[2]).toEqual({
      packageId: PKG, versionId: 'latest', confirmGlobalUniques: [UNIQUE_CODE.id], confirmAccessUpgrade: 'access-upgrade:a1',
    });
    expect(await screen.findByText('«marketplace.org.installed|name=Example CRM»')).toBeInTheDocument();
  });

  it('install-local: cancelling the card\'s confirm installs nothing', async () => {
    await boot(true);
    installs = [schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:s1' })];
    await installFromOrgCard();

    const dialog = await screen.findByTestId('org-install-confirm-dialog');
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListedLocal»');
    fireEvent.click(within(dialog).getByRole('button', { name: '«common.cancel»' }));
    await waitFor(() => expect(screen.queryByTestId('org-install-confirm-dialog')).not.toBeInTheDocument());
    expect(localPosts).toHaveLength(1);
  });

  it('hosted: a schema refusal relayed by the tenant-runtime door is confirmed, its token sent as confirm_schema_upgrade', async () => {
    await boot(false);
    installs = [schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:h1' })];
    await installFromOrgCard();
    await waitFor(() => expect(cloudPosts).toHaveLength(1));
    expect(cloudPosts[0]).not.toHaveProperty('confirm_schema_upgrade');

    const dialog = await screen.findByTestId('org-install-confirm-dialog');
    // The control plane asked, relayed: said as its ask, not this runtime's.
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListed»');
    fireEvent.click(within(dialog).getByTestId('org-install-confirm'));
    await waitFor(() => expect(cloudPosts).toHaveLength(2));
    expect(cloudPosts[1]).toMatchObject({ package_id: 'pkg_crm', confirm_schema_upgrade: 'schema-upgrade:h1' });
    expect(localPosts).toHaveLength(0);
  });

  it('hosted: access then schema, each confirmed in the card\'s confirm, the resend carrying both tokens (objectstack#42663)', async () => {
    await boot(false);
    installs = [
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:h1' }),
      schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:h1' }),
    ];
    await installFromOrgCard();

    let dialog = await screen.findByTestId('org-install-confirm-dialog');
    expect((await within(dialog).findAllByTestId('access-upgrade-finding')).map((li) => li.textContent)).toEqual([ACCESS_ORPHAN.describe]);
    // The control plane asked, relayed: said as its ask, not this runtime's.
    expect(within(dialog).getByTestId('access-upgrade-refused')).toHaveTextContent('«marketplace.install.accessUpgrade.refusedControlPlane»');
    expect(cloudPosts[0]).not.toHaveProperty('confirm_access_upgrade');
    fireEvent.click(within(dialog).getByTestId('org-install-confirm'));
    await waitFor(() => expect(cloudPosts).toHaveLength(2));
    expect(cloudPosts[1]).toMatchObject({ package_id: 'pkg_crm', confirm_access_upgrade: 'access-upgrade:h1' });
    expect(cloudPosts[1]).not.toHaveProperty('confirm_schema_upgrade');

    dialog = await screen.findByTestId('org-install-confirm-dialog');
    await within(dialog).findAllByTestId('schema-upgrade-finding');
    fireEvent.click(within(dialog).getByTestId('org-install-confirm'));
    await waitFor(() => expect(cloudPosts).toHaveLength(3));
    expect(cloudPosts[2]).toMatchObject({ confirm_access_upgrade: 'access-upgrade:h1', confirm_schema_upgrade: 'schema-upgrade:h1' });
  });

  it('hosted: an access refusal that lists nothing says it cannot be confirmed here, and opens no confirm', async () => {
    await boot(false);
    installs = [accessRefusal()];
    await installFromOrgCard();

    expect(await screen.findByText('«marketplace.install.accessUpgrade.refusedUnreadableControlPlane»')).toBeInTheDocument();
    expect(screen.queryByTestId('org-install-confirm-dialog')).not.toBeInTheDocument();
  });

  it('CONTROL hosted: a unique-scope refusal, which the tenant-runtime door forwards no key for, reads as refused with the door\'s message behind the disclosure, and opens no confirm', async () => {
    await boot(false);
    const refusal = uniqueRefusal([UNIQUE_CODE]);
    installs = [refusal];
    await installFromOrgCard();

    expect(await screen.findByText('«marketplace.install.refused.other»')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('install-refusal-more'));
    expect(screen.getByTestId('install-refusal-cause')).toHaveTextContent((refusal.body.error as { message: string }).message);
    expect(screen.queryByTestId('org-install-confirm-dialog')).not.toBeInTheDocument();
    expect(cloudPosts).toHaveLength(1);
  });
});

describe('the hosted dialog on the package page confirms the access findings the control plane stops an update for (objectstack#42663)', () => {
  async function openHosted() {
    await boot(false);
    render(<MarketplacePackagePage />);
    fireEvent.click(await screen.findByRole('button', { name: '«marketplace.action.installToCloud»' }));
    const dialog = await screen.findByRole('dialog');
    const install = within(dialog).getByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(install).toBeEnabled());
    return { dialog, install };
  }

  it('draws each finding in the door\'s sentence, sends exactly their token, and keeps it beside a later schema confirmation', async () => {
    const { dialog, install } = await openHosted();
    installs = [
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:h1' }),
      schemaRefusal({ findings: [RETYPE], findingSet: 'schema-upgrade:h1' }),
    ];

    fireEvent.click(install);
    expect((await within(dialog).findAllByTestId('access-upgrade-finding')).map((li) => li.textContent)).toEqual([ACCESS_ORPHAN.describe]);
    expect(within(dialog).getByTestId('access-upgrade-refused')).toHaveTextContent('«marketplace.install.accessUpgrade.refusedControlPlane»');
    expect(screen.queryByText(/confirmAccessUpgrade|confirm_access_upgrade/)).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    await within(dialog).findAllByTestId('schema-upgrade-finding');
    expect(cloudPosts[1]).toEqual({ package_id: 'pkg_crm', seed_sample_data: false, confirm_access_upgrade: 'access-upgrade:h1' });
    expect(within(dialog).queryByTestId('access-upgrade-findings')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(cloudPosts).toHaveLength(3));
    expect(cloudPosts[2]).toEqual({
      package_id: 'pkg_crm', seed_sample_data: false, confirm_schema_upgrade: 'schema-upgrade:h1', confirm_access_upgrade: 'access-upgrade:h1',
    });
  });

  it('a token the findings outgrew is refused again: the fresh findings replace the old, and the next click sends the fresh token', async () => {
    const { dialog, install } = await openHosted();
    const fresh = { ...ACCESS_ORPHAN, describe: 'a finding that appeared since' };
    installs = [
      accessRefusal({ findings: [ACCESS_ORPHAN], findingSet: 'access-upgrade:old' }),
      accessRefusal({ findings: [fresh], findingSet: 'access-upgrade:new' }),
    ];

    fireEvent.click(install);
    fireEvent.click(await within(dialog).findByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    expect(await within(dialog).findByText(fresh.describe)).toBeInTheDocument();
    expect(within(dialog).queryByText(ACCESS_ORPHAN.describe)).not.toBeInTheDocument();
    fireEvent.click(await within(dialog).findByRole('button', { name: '«marketplace.install.accessUpgrade.confirm»' }));
    await waitFor(() => expect(cloudPosts).toHaveLength(3));
    expect(cloudPosts.map((b) => b.confirm_access_upgrade)).toEqual([undefined, 'access-upgrade:old', 'access-upgrade:new']);
  });

  it('a refusal that lists nothing is said in the console\'s words, with no list and no confirm', async () => {
    const { dialog, install } = await openHosted();
    installs = [accessRefusal()];

    fireEvent.click(install);
    expect(await within(dialog).findByText('«marketplace.install.accessUpgrade.refusedUnreadableControlPlane»')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('access-upgrade-findings')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '«marketplace.action.install»' })).toBeInTheDocument();
  });

  it('CONTROL — an install nobody refused draws no access findings and sends no token', async () => {
    const { dialog, install } = await openHosted();

    fireEvent.click(install);
    await waitFor(() => expect(cloudPosts).toHaveLength(1));
    expect(cloudPosts[0]).toEqual({ package_id: 'pkg_crm', seed_sample_data: false });
    expect(within(dialog).queryByTestId('access-upgrade-findings')).not.toBeInTheDocument();
  });
});
