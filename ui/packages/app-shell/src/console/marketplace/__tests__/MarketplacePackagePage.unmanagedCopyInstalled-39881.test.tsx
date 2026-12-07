// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hosted environment's listing shows a package it holds as an unmanaged copy
 * as installed (objectstack#39881).
 *
 * An unmanaged copy (ADR-0131 D6) is the environment's own base under another
 * id, so the control plane keeps no installation row of it, and the listing
 * used to read "not installed": the managed / unmanaged picker and an Install
 * button whose install the door can only refuse (`Package '…-copy' already
 * exists`). The installed-state probe now answers the copy, read by the
 * listing's manifest id; the page says it is installed as a copy, names the
 * copy's base, offers the copy's app, and draws no picker and no Install.
 *
 * Real subject: `MarketplacePackagePage` over the genuine runtime-config boot,
 * the marketplace API stubbed at its module boundary (its pure readers kept
 * real). `t` echoes the KEY so the assertions name the state reached.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const navigate = vi.fn();
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useParams: () => ({ packageId: 'pkg_rec_1' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => (opts && typeof opts.base === 'string' ? `«${key}:${opts.base}»` : `«${key}»`),
    language: 'en',
  }),
}));

const getMarketplacePackage = vi.fn();
const getCloudInstallationInfo = vi.fn();
const served = { apps: [] as unknown[] };

vi.mock('../marketplaceApi', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getMarketplacePackage: (...a: unknown[]) => getMarketplacePackage(...a),
  getCloudInstallationInfo: (...a: unknown[]) => getCloudInstallationInfo(...a),
  // The latest version permits both modes: the page would draw the picker.
  getServedPackageBody: async () => ({ manifest: { id: 'com.example.starter', version: '1.2.0', installModes: ['managed', 'unmanaged'] } }),
  getInstallNamespace: async () => null,
  listLocalInstalls: async () => [],
  listCloudEnvironments: async () => [],
  listInstallableOrgIds: async () => new Set<string>(),
  countLocalSampleData: async () => null,
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: () => {}, apps: served.apps }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

/** A hosted environment's console: marketplace mounted, the cloud install path (no install-local route). */
async function bootHostedConsole() {
  resetRuntimeConfigForTesting();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        cloudUrl: 'https://cloud.objectos.ai',
        singleEnvironment: true,
        defaultEnvironmentId: 'env_1',
        features: { installLocal: false, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      }),
    })),
  );
  await initRuntimeConfig();
}

const LISTING = {
  package: {
    id: 'pkg_rec_1',
    manifest_id: 'com.example.starter',
    display_name: 'Starter',
    description: 'A starter app.',
    latest_version: { version: '1.2.0' },
  },
  versions: [{ version: '1.2.0' }],
};

const COPY_APP = { name: 'CUSTOMERbiz_app', label: 'Customer Biz', _packageId: 'com.example.starter-copy' };

beforeEach(() => {
  navigate.mockReset();
  getMarketplacePackage.mockReset();
  getCloudInstallationInfo.mockReset();
  getMarketplacePackage.mockResolvedValue(LISTING);
  served.apps = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('a package the environment holds as an unmanaged copy', () => {
  it('reads the probe by the listing\'s manifest id and renders installed-as-copy, the copy\'s app, and no picker or Install', async () => {
    await bootHostedConsole();
    served.apps = [{ name: 'other_app', _packageId: 'com.example.other' }, COPY_APP];
    getCloudInstallationInfo.mockResolvedValue({ copy: { packageId: 'com.example.starter-copy', version: '1.2.0' } });

    render(<MarketplacePackagePage />);

    expect(await screen.findByTestId('marketplace-installed-as-copy')).toHaveTextContent(
      '«marketplace.detail.installedAsCopy:com.example.starter-copy»',
    );
    expect(getCloudInstallationInfo).toHaveBeenCalledWith('pkg_rec_1', 'env_1', 'com.example.starter');

    const open = screen.getByTestId('marketplace-copy-open-app');
    expect(open).toHaveTextContent('«marketplace.install.openApp»');
    open.click();
    expect(navigate).toHaveBeenCalledWith('/apps/com.example.starter-copy');

    expect(screen.queryByTestId('install-mode-choice')).not.toBeInTheDocument();
    expect(screen.queryByTestId('install-mode-sole')).not.toBeInTheDocument();
    expect(screen.queryByText('«marketplace.action.installToCloud»')).not.toBeInTheDocument();
    expect(screen.queryByText('«marketplace.detail.installedV»')).not.toBeInTheDocument();
  });

  it('with no app of the copy served, says Installed as a status, still with no picker or Install', async () => {
    await bootHostedConsole();
    getCloudInstallationInfo.mockResolvedValue({ copy: { packageId: 'com.example.starter-copy' } });

    render(<MarketplacePackagePage />);

    expect(await screen.findByTestId('marketplace-copy-status')).toHaveTextContent('«marketplace.action.installed»');
    expect(screen.getByTestId('marketplace-installed-as-copy')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-copy-open-app')).not.toBeInTheDocument();
    expect(screen.queryByTestId('install-mode-choice')).not.toBeInTheDocument();
    expect(screen.queryByText('«marketplace.action.installToCloud»')).not.toBeInTheDocument();
  });
});

describe('CONTROLS', () => {
  it('a managed installation renders as before: Installed · version, no copy state', async () => {
    await bootHostedConsole();
    getCloudInstallationInfo.mockResolvedValue({ installationId: 'inst_1', version: '1.2.0', withSampleData: false });

    render(<MarketplacePackagePage />);

    expect(await screen.findByText('«marketplace.detail.installedV»')).toBeInTheDocument();
    expect(screen.getByText('«marketplace.action.installed»')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-installed-as-copy')).not.toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-copy-open-app')).not.toBeInTheDocument();
    expect(screen.queryByTestId('install-mode-choice')).not.toBeInTheDocument();
  });

  it('nothing held draws the picker and Install, as before', async () => {
    await bootHostedConsole();
    getCloudInstallationInfo.mockResolvedValue(null);

    render(<MarketplacePackagePage />);

    expect(await screen.findByTestId('install-mode-choice')).toBeInTheDocument();
    expect(screen.getByText('«marketplace.action.installToCloud»')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-installed-as-copy')).not.toBeInTheDocument();
  });
});
