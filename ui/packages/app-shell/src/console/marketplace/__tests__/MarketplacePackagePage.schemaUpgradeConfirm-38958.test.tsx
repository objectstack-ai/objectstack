// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The hosted install dialog confirms a schema upgrade (objectstack#38958).
 *
 * An upgrade whose plan renames or retypes stored fields is refused `409
 * SCHEMA_UPGRADE_CONFIRMATION_REQUIRED` until the install carries the verdict's
 * finding-set token as `confirm_schema_upgrade`. The dialog now reads the
 * verdict (`GET /api/v1/cloud/packages/:id/upgrade-plan?environment_id=`) when
 * the picked environment holds the package, draws each finding in words, and
 * sends the token with the one click that confirms. With nothing to confirm,
 * or on a fresh install, the request is the one it always was.
 *
 * Real subject: `MarketplacePackagePage` and the real `installPackage` over the
 * genuine runtime-config boot of a control-plane console (no cloud base: the
 * install goes to `/api/v1/actions/sys_package/install_package`). Only the
 * catalog and environment reads are stubbed at the module boundary; the
 * upgrade-plan read and the install itself go through `fetch`, so each
 * assertion reads the request that left. `t` echoes the KEY and its values.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_hotcrm' }),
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

const getCloudInstallationInfo = vi.fn();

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
    versions: [{ id: 'v701', version: '7.0.1' }, { id: 'v660', version: '6.6.0' }],
  }),
  getCloudInstallationInfo: (...a: unknown[]) => getCloudInstallationInfo(...a),
  listLocalInstalls: async () => [],
  listCloudEnvironments: async () => [{ id: 'env_1', display_name: 'Production', organization_id: 'org_1' }],
  listInstallableOrgIds: async () => new Set(['org_1']),
  cloudConsoleUrl: () => '',
  countLocalSampleData: async () => null,
}));

vi.mock('../waitForServedApp', () => ({
  waitForServedApp: async () => ({ served: true, apps: [] }),
}));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
// The panels an install into THIS environment mounts once served read this
// runtime's own routes; this suite is about the request that installs.
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));
vi.mock('../../../components/suggestedSetLabel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePackagePermissionSets: () => [],
}));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const PLAN_URL = '/api/v1/cloud/packages/pkg_hotcrm/upgrade-plan?environment_id=env_1';
const INSTALL_URL = '/api/v1/actions/sys_package/install_package';

const RENAME = {
  kind: 'suspected_rename',
  object: 'crm_account',
  field: 'receivable_balance',
  type: 'currency',
  candidates: [{ field: 'unpaid_amount', type: 'currency' }, { field: 'uninvoiced_amount', type: 'currency' }],
  describe: 'crm_account.receivable_balance (currency) is removed while …',
  rows: 42,
};
const RETYPE = {
  kind: 'type_change',
  object: 'crm_deal',
  field: 'stage',
  from: 'text',
  to: 'select',
  category: 'needs_confirm',
  describe: 'crm_deal.stage changes type text → select (needs_confirm): …',
};

/**
 * The plan route's answer: findings at `data.findings`, the token at
 * `data.verdict.findingSet` — where the install action's declared preflight
 * shows and seeds them (`actions.mdx`, the param dialog's preflight test).
 */
const planAnswer = (findings: unknown[], findingSet: string) =>
  ({ success: true, data: { findings, verdict: { findingSet } } });

/** A `409 SCHEMA_UPGRADE_CONFIRMATION_REQUIRED`, with the findings and token in `error.details` when given. */
const schemaRefusal = (details?: { findings: unknown[]; findingSet: string }) => ({
  status: 409,
  body: {
    success: false,
    error: {
      code: 'SCHEMA_UPGRADE_CONFIRMATION_REQUIRED',
      message: 'send the same request with confirm_schema_upgrade',
      ...(details ? { details } : {}),
    },
  },
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let plans: unknown[];
let installs: Array<{ status: number; body: unknown }>;
let fetchMock: ReturnType<typeof vi.fn>;

const calls = (path: string) => fetchMock.mock.calls.filter(([u]) => String(u).endsWith(path));
const installBodies = () => calls(INSTALL_URL).map(([, init]) => JSON.parse(String((init as RequestInit).body)));

/** A control-plane console: marketplace mounted, no cloud base, no environment of its own (the picker). */
async function bootControlPlane(defaultEnvironmentId?: string) {
  resetRuntimeConfigForTesting();
  fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.endsWith('/api/v1/runtime/config')) {
      return json({
        ...(defaultEnvironmentId ? { defaultEnvironmentId } : {}),
        features: { installLocal: false, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (url.includes('/upgrade-plan')) {
      return plans.length > 0 ? json(plans.shift()) : json({ success: false, error: { code: 'NOT_FOUND' } }, 404);
    }
    if (url.endsWith(INSTALL_URL)) {
      const next = installs.shift() ?? { status: 200, body: { success: true, data: { installation: { id: 'inst_1', environment_id: 'env_1', package_id: 'pkg_hotcrm', version: '7.0.1' } } } };
      return json(next.body, next.status);
    }
    return json({ success: false, error: { code: 'NOT_FOUND', message: 'not stubbed' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
  await initRuntimeConfig();
}

/** The environment holds 6.6.0 (`installed: true`) or nothing. */
function envHolds(installed: boolean) {
  getCloudInstallationInfo.mockImplementation(async (_pkg: string, env: string) =>
    (installed && env === 'env_1' ? { installationId: 'inst_1', version: '6.6.0', withSampleData: false } : null));
}

async function openDialog(buttonKey = 'marketplace.action.installToCloud') {
  await screen.findByText('HotCRM');
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`«${buttonKey.replace(/\./g, '\\.')}»`) }));
  return screen.findByRole('dialog');
}

beforeEach(() => {
  plans = [];
  installs = [];
  getCloudInstallationInfo.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('an upgrade with schema findings — read, shown in words, confirmed in one click', () => {
  it('reads the plan for the picked environment, draws each finding, and sends its token', async () => {
    await bootControlPlane();
    envHolds(true);
    plans = [planAnswer([RENAME, RETYPE], 'schema-upgrade:ab54e742')];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();

    const panel = await within(dialog).findByTestId('schema-upgrade-findings');
    expect(calls(PLAN_URL)).toHaveLength(1);
    const items = within(panel).getAllByTestId('schema-upgrade-finding');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent(
      '«marketplace.install.schemaUpgrade.suspectedRename|name=crm_account.receivable_balance,added=crm_account.unpaid_amount, crm_account.uninvoiced_amount»',
    );
    expect(items[0]).toHaveTextContent('«marketplace.install.schemaUpgrade.rows|rows=42»');
    expect(items[1]).toHaveTextContent('«marketplace.install.schemaUpgrade.typeChange|name=crm_deal.stage,from=text,to=select»');
    // Words, never the raw answer.
    expect(panel).not.toHaveTextContent('suspected_rename');
    expect(panel).not.toHaveTextContent('{');

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0]).toEqual({
      recordId: 'pkg_hotcrm',
      params: { environment_id: 'env_1', seed_sample_data: false, confirm_schema_upgrade: 'schema-upgrade:ab54e742' },
    });
    expect(await within(dialog).findByText('«marketplace.install.success»')).toBeInTheDocument();
  });

  it('a stale token refused 409 reads the plan again and sends the new token on the next click', async () => {
    await bootControlPlane();
    envHolds(true);
    plans = [planAnswer([RENAME], 'schema-upgrade:old'), planAnswer([RENAME, RETYPE], 'schema-upgrade:new')];
    installs = [schemaRefusal()];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    await within(dialog).findByTestId('schema-upgrade-findings');

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(within(dialog).getAllByTestId('schema-upgrade-finding')).toHaveLength(2));
    // Said only once the list it points at is drawn; the envelope's wording,
    // which names a request field, is never shown.
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListed»');
    expect(within(dialog).queryByText(/confirm_schema_upgrade/)).not.toBeInTheDocument();
    expect(calls(PLAN_URL)).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(2));
    expect(installBodies().map((b) => b.params.confirm_schema_upgrade)).toEqual(['schema-upgrade:old', 'schema-upgrade:new']);
  });

  it('the plan answer exactly as the preflight fixture serves it is read, drawn in words, and its token sent', async () => {
    await bootControlPlane();
    envHolds(true);
    // `ActionParamDialog.preflight-31808.test.tsx`, `plan()`: findings that name no kind and no sentence.
    plans = [{ success: true, data: { findings: [{ table: 'crm_account', change: 'add column' }], verdict: { findingSet: 'fs_abc' } } }];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    const items = await within(dialog).findAllByTestId('schema-upgrade-finding');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('table: crm_account, change: add column');
    expect(within(dialog).getByTestId('schema-upgrade-findings')).not.toHaveTextContent('{');

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0]).toEqual({
      recordId: 'pkg_hotcrm',
      params: { environment_id: 'env_1', seed_sample_data: false, confirm_schema_upgrade: 'fs_abc' },
    });
  });

  it('a refusal carrying its findings and token is shown from the refusal itself, and its token sent on the next click', async () => {
    await bootControlPlane();
    // Not known to hold the package (the installed-state read found none), so no plan was read before.
    envHolds(false);
    installs = [schemaRefusal({ findings: [RENAME], findingSet: 'schema-upgrade:from-refusal' })];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    const install = await within(dialog).findByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(install).toBeEnabled());
    fireEvent.click(install);

    const items = await within(dialog).findAllByTestId('schema-upgrade-finding');
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent('«marketplace.install.schemaUpgrade.suspectedRename|name=crm_account.receivable_balance');
    expect(within(dialog).getByTestId('schema-upgrade-refused')).toHaveTextContent('«marketplace.install.schemaUpgrade.refusedListed»');
    // The refusal answered the question: no plan read was sent for it.
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/upgrade-plan'))).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(2));
    expect(installBodies()[1].params.confirm_schema_upgrade).toBe('schema-upgrade:from-refusal');
    expect(await within(dialog).findByText('«marketplace.install.success»')).toBeInTheDocument();
  });

  it('a refusal with no findings and an unreadable plan says the update cannot be confirmed here, and promises no list', async () => {
    await bootControlPlane();
    envHolds(true);
    plans = [{ success: true, data: { plan: {} } }, { success: true, data: { plan: {} } }];
    installs = [schemaRefusal()];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    await within(dialog).findByTestId('schema-upgrade-unreadable');
    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.action.install»' }));

    await waitFor(() => expect(within(dialog).getByTestId('schema-upgrade-refused'))
      .toHaveTextContent('«marketplace.install.schemaUpgrade.refusedUnreadable»'));
    expect(calls(PLAN_URL)).toHaveLength(2);
    expect(within(dialog).queryByTestId('schema-upgrade-findings')).not.toBeInTheDocument();
  });

  it('the update dialog of the environment this console names reads its plan too', async () => {
    await bootControlPlane('env_1');
    envHolds(true);
    plans = [planAnswer([RETYPE], 'schema-upgrade:cur')];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog('marketplace.action.updateTo');
    await within(dialog).findByTestId('schema-upgrade-findings');
    expect(calls(PLAN_URL)).toHaveLength(1);

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.install.schemaUpgrade.confirm»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0].params.confirm_schema_upgrade).toBe('schema-upgrade:cur');
  });
});

describe('CONTROL — nothing to confirm sends today’s request', () => {
  it('an upgrade whose verdict lists no finding draws nothing and sends no token', async () => {
    await bootControlPlane();
    envHolds(true);
    plans = [planAnswer([], 'schema-upgrade:empty')];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    await waitFor(() => expect(calls(PLAN_URL)).toHaveLength(1));
    const install = await within(dialog).findByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(install).toBeEnabled());
    expect(within(dialog).queryByTestId('schema-upgrade-findings')).not.toBeInTheDocument();

    fireEvent.click(install);
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0]).toEqual({ recordId: 'pkg_hotcrm', params: { environment_id: 'env_1', seed_sample_data: false } });
    expect(await within(dialog).findByText('«marketplace.install.success»')).toBeInTheDocument();
  });

  it('a fresh install reads no plan and sends no token', async () => {
    await bootControlPlane();
    envHolds(false);

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    const install = await within(dialog).findByRole('button', { name: '«marketplace.action.install»' });
    await waitFor(() => expect(install).toBeEnabled());

    fireEvent.click(install);
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0]).toEqual({ recordId: 'pkg_hotcrm', params: { environment_id: 'env_1', seed_sample_data: false } });
    expect(fetchMock.mock.calls.filter(([u]) => String(u).includes('/upgrade-plan'))).toHaveLength(0);
    expect(within(dialog).queryByTestId('schema-upgrade-unreadable')).not.toBeInTheDocument();
  });

  it('an unreadable plan says so, never “nothing to confirm”, and still installs as before', async () => {
    await bootControlPlane();
    envHolds(true);
    plans = [{ success: true, data: { plan: {} } }];

    render(<MarketplacePackagePage />);
    const dialog = await openDialog();
    expect(await within(dialog).findByTestId('schema-upgrade-unreadable')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: '«marketplace.action.install»' }));
    await waitFor(() => expect(calls(INSTALL_URL)).toHaveLength(1));
    expect(installBodies()[0].params).not.toHaveProperty('confirm_schema_upgrade');
  });
});
