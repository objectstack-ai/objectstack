// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The workbench start wizard (objectstack#39874): the scenario cards from a
 * stubbed start-scenarios read, one click installing the scenario as the
 * environment's own copy with its sample data and opening the copy's app, a
 * refusal that says why and links the listing, no cards (never an empty list)
 * where the list is empty or no hosted door installs, the collapsed row and
 * who sees what. The landing reading and the preference rules have their own
 * describe blocks below.
 *
 * `t` echoes the KEY (and the interpolated `name`), so an assertion fails if
 * a string is ever hardcoded.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';

const navigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const { createElement } = await import('react');
  return {
    useNavigate: () => navigate,
    Link: ({ to, ...rest }: { to: string } & Record<string, unknown>) => createElement('a', { ...rest, href: to }),
  };
});

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, opts?: { name?: string }) => (opts?.name ? `«${key}:${opts.name}»` : `«${key}»`),
    language: 'zh-CN',
  }),
}));

const viewer = { isAdmin: true, canAuthor: true };
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
  useWorkspaceAdminStatus: () => ({ isAdmin: viewer.isAdmin, isResolved: true }),
}));
vi.mock('../../../hooks/useCanAuthorMetadata', () => ({
  useCanAuthorMetadata: () => viewer.canAuthor,
  useCanReadPendingDrafts: () => false,
}));

const runtime = { cloudBase: 'https://cloud.example', installLocal: false, marketplace: true };
vi.mock('../../../runtime-config', () => ({
  getRuntimeConfig: () => ({ features: { installLocal: runtime.installLocal }, defaultEnvironmentId: 'env_1' }),
  getCloudBase: () => runtime.cloudBase,
  isMarketplaceEnabled: () => runtime.marketplace,
  isAiStudioEnabled: () => true,
}));
vi.mock('../../../hooks/useNewPackageDoorPath', () => ({ useNewPackageDoorPath: () => '/apps/setup/new-package' }));

const refresh = vi.fn(async () => undefined);
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps: [], loading: false, refresh }) }));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: vi.fn() }));

const api = {
  call: vi.fn(),
  installPackage: vi.fn(),
  getMarketplacePackage: vi.fn(),
  getServedPackageBody: vi.fn(),
};
vi.mock('../../marketplace/marketplaceApi', () => ({
  call: (...args: unknown[]) => api.call(...args),
  installPackage: (...args: unknown[]) => api.installPackage(...args),
  getMarketplacePackage: (...args: unknown[]) => api.getMarketplacePackage(...args),
  getServedPackageBody: (...args: unknown[]) => api.getServedPackageBody(...args),
}));

import { WorkbenchStartWizard, scenarioListingPath } from '../WorkbenchStartWizard';
import { scenarioLandingApp, readStartScenarios } from '../../marketplace/startScenarios';
import { startWizardFace, startWizardKey } from '../startWizardPreference';

const STARTER = {
  package_id: 'pkg_getting_started',
  manifest_id: 'com.objectstack.getting_started',
  app_name: 'getting_started',
  display_name: '入门应用',
  display_name_locale: 'zh-CN',
  description: '客户、联系人和商机，开箱即用',
  icon_url: null,
  order: 1,
};

function serveScenarios(items: unknown[]) {
  api.call.mockImplementation(async (path: string) => {
    if (path.startsWith('/start-scenarios')) return { locale: 'zh-CN', items };
    throw new Error(`unexpected read ${path}`);
  });
}

beforeEach(() => {
  viewer.isAdmin = true;
  viewer.canAuthor = true;
  runtime.cloudBase = 'https://cloud.example';
  runtime.installLocal = false;
  runtime.marketplace = true;
  localStorage.clear();
  navigate.mockReset();
  refresh.mockClear();
  for (const fn of Object.values(api)) fn.mockReset();
  api.getMarketplacePackage.mockResolvedValue({
    package: { latest_version: { id: 'v1', version: '1.0.0', supported_locales: ['zh-CN', 'en'] } },
    versions: [],
  });
  api.getServedPackageBody.mockResolvedValue({ objects: [{ name: 'account' }, { name: 'contact' }, { name: 'opportunity' }] });
});

afterEach(() => cleanup());

function renderWizard(noProductApp = true) {
  return render(<WorkbenchStartWizard noProductApp={noProductApp} setupPath="/apps/com.objectstack.setup" />);
}

describe('WorkbenchStartWizard: scenario cards (objectstack#39874)', () => {
  it('reads the scenarios in the person\'s language and draws one card each, with its contents and languages', async () => {
    serveScenarios([STARTER]);
    renderWizard();
    const wizard = screen.getByTestId('workbench-start-wizard');
    expect(wizard).toHaveAttribute('data-state', 'expanded');
    const card = await screen.findByTestId('workbench-start-scenario-pkg_getting_started');
    expect(api.call).toHaveBeenCalledWith('/start-scenarios?locale=zh-CN');
    expect(card).toHaveTextContent('入门应用');
    expect(card).toHaveTextContent('客户、联系人和商机，开箱即用');
    // What it holds, from the manifest the install installs; its languages from its listing.
    await waitFor(() => expect(within(card).getByTestId('workbench-start-scenario-sample-data')).toHaveTextContent('«workbench.startWizard.contents»'));
    expect(api.getMarketplacePackage).toHaveBeenCalledWith('pkg_getting_started');
    expect(within(card).getByTestId('workbench-start-scenario-languages')).toHaveAttribute('data-ships-mine', 'true');
    expect(within(card).queryByTestId('workbench-start-scenario-no-language')).not.toBeInTheDocument();
    // The 「Add app」 entries follow, as other ways in.
    expect(within(wizard).getByTestId('workbench-add-apps-marketplace')).toBeInTheDocument();
    expect(within(wizard).getByText('«workbench.startWizard.otherWays»')).toBeInTheDocument();
  });

  it('says so when a scenario does not ship the person\'s language', async () => {
    serveScenarios([STARTER]);
    api.getMarketplacePackage.mockResolvedValue({
      package: { latest_version: { id: 'v1', version: '1.0.0', supported_locales: ['en'] } },
      versions: [],
    });
    renderWizard();
    const card = await screen.findByTestId('workbench-start-scenario-pkg_getting_started');
    expect(await within(card).findByTestId('workbench-start-scenario-no-language')).toBeInTheDocument();
  });

  it('one click installs the scenario unmanaged with its sample data, then opens the copy\'s app', async () => {
    serveScenarios([STARTER]);
    api.installPackage.mockResolvedValue({
      installMode: 'unmanaged',
      namespace: 'starter',
      copied: [{ type: 'object', name: 'account' }, { type: 'app', name: 'getting_started' }],
    });
    localStorage.setItem(startWizardKey('u1'), 'expanded');
    renderWizard();
    fireEvent.click(await screen.findByTestId('workbench-start-scenario-pkg_getting_started'));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/apps/getting_started'));
    expect(api.installPackage).toHaveBeenCalledWith({
      packageId: 'pkg_getting_started',
      environmentId: 'env_1',
      seedSampleData: true,
      installMode: 'unmanaged',
    });
    expect(refresh).toHaveBeenCalledWith('app');
    // The install clears the person's record: with an app, the wizard collapses.
    expect(localStorage.getItem(startWizardKey('u1'))).toBeNull();
  });

  it('a refused install says why and links the listing; nothing is opened', async () => {
    serveScenarios([STARTER]);
    api.installPackage.mockRejectedValue(Object.assign(new Error('Your plan does not include this app.'), { code: 'PLAN_LIMIT', status: 402 }));
    renderWizard();
    fireEvent.click(await screen.findByTestId('workbench-start-scenario-pkg_getting_started'));
    const alert = await screen.findByTestId('workbench-start-wizard-failed');
    expect(alert).toHaveTextContent('«workbench.startWizard.failed:入门应用»');
    expect(within(alert).getByTestId('workbench-start-wizard-failed-listing')).toHaveAttribute(
      'href',
      scenarioListingPath('pkg_getting_started'),
    );
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId('workbench-start-scenario-pkg_getting_started')).not.toBeDisabled();
  });

  it('with an empty list it draws no cards, never an empty list: the 「Add app」 entries alone', async () => {
    serveScenarios([]);
    renderWizard();
    await waitFor(() => expect(screen.queryByTestId('workbench-start-wizard-loading')).not.toBeInTheDocument());
    const wizard = screen.getByTestId('workbench-start-wizard');
    expect(within(wizard).queryByTestId('workbench-start-scenarios')).not.toBeInTheDocument();
    expect(wizard).toHaveTextContent('«workbench.startWizard.subtitleNoScenarios»');
    const doors = Array.from(wizard.querySelectorAll('a[data-testid^="workbench-add-apps-"]')).map((a) => a.getAttribute('data-testid'));
    expect(doors[0]).toBe('workbench-add-apps-new-in-studio');
    expect(doors).toContain('workbench-add-apps-marketplace');
  });

  it('a failed list read reads as no scenarios', async () => {
    api.call.mockRejectedValue(Object.assign(new Error('Service Unavailable'), { status: 503 }));
    renderWizard();
    await waitFor(() => expect(screen.getByTestId('workbench-start-wizard')).toHaveTextContent('«workbench.startWizard.subtitleNoScenarios»'));
    expect(screen.queryByTestId('workbench-start-scenarios')).not.toBeInTheDocument();
  });

  it('a runtime that installs locally (no hosted door) reads no list at all', () => {
    runtime.installLocal = true;
    renderWizard();
    expect(api.call).not.toHaveBeenCalled();
    expect(screen.queryByTestId('workbench-start-wizard-loading')).not.toBeInTheDocument();
    expect(screen.getByTestId('workbench-add-apps-new-in-studio')).toBeInTheDocument();
  });

  it('links Setup\'s home for the first-run checklist rather than listing it again', () => {
    runtime.cloudBase = '';
    renderWizard();
    expect(screen.getByTestId('workbench-start-wizard-setup')).toHaveAttribute('href', '/apps/com.objectstack.setup');
  });
});

describe('WorkbenchStartWizard: collapsed, and who sees it', () => {
  it('with a product app it is one collapsed row that expands, and can be hidden', () => {
    runtime.cloudBase = '';
    renderWizard(false);
    const wizard = screen.getByTestId('workbench-start-wizard');
    expect(wizard).toHaveAttribute('data-state', 'collapsed');
    fireEvent.click(screen.getByTestId('workbench-start-wizard-expand'));
    expect(screen.getByTestId('workbench-start-wizard')).toHaveAttribute('data-state', 'expanded');
    fireEvent.click(screen.getByTestId('workbench-start-wizard-collapse'));
    expect(screen.getByTestId('workbench-start-wizard')).toHaveAttribute('data-state', 'collapsed');
    fireEvent.click(screen.getByTestId('workbench-start-wizard-hide'));
    expect(screen.queryByTestId('workbench-start-wizard')).not.toBeInTheDocument();
    expect(localStorage.getItem(startWizardKey('u1'))).toBe('hidden');
  });

  it('the collapsed row promises scenarios only where a hosted door can install one', () => {
    renderWizard(false);
    expect(screen.getByTestId('workbench-start-wizard')).toHaveTextContent('«workbench.startWizard.collapsedHint»');
    cleanup();
    runtime.cloudBase = '';
    renderWizard(false);
    expect(screen.getByTestId('workbench-start-wizard')).toHaveTextContent('«workbench.startWizard.collapsedHintNoScenarios»');
  });

  it('on an empty environment a closed wizard stays a row and offers no 「Don\'t show again」', () => {
    runtime.cloudBase = '';
    localStorage.setItem(startWizardKey('u1'), 'collapsed');
    renderWizard(true);
    expect(screen.getByTestId('workbench-start-wizard')).toHaveAttribute('data-state', 'collapsed');
    expect(screen.queryByTestId('workbench-start-wizard-hide')).not.toBeInTheDocument();
  });

  it('draws nothing for a member (the Dock tells them)', () => {
    viewer.isAdmin = false;
    renderWizard(true);
    expect(screen.queryByTestId('workbench-start-wizard')).not.toBeInTheDocument();
    expect(api.call).not.toHaveBeenCalled();
  });

  it('tells an admin who may not author why there is no door, on an empty environment only', () => {
    viewer.canAuthor = false;
    renderWizard(true);
    expect(screen.getByTestId('workbench-add-apps-authoring-gate')).toHaveTextContent('«home.build.noCapability»');
    cleanup();
    renderWizard(false);
    expect(screen.queryByTestId('workbench-start-wizard')).not.toBeInTheDocument();
  });
});

describe('scenarioLandingApp: which app of the copy to open', () => {
  const answer = (copied: { type: string; name: string }[], namespace = 'acme') => ({ copied, namespace });
  it('the listing\'s own app when the copy kept its name', () => {
    expect(scenarioLandingApp('crm_enterprise', answer([{ type: 'app', name: 'crm_enterprise' }]))).toBe('crm_enterprise');
  });
  it('the renamed app when the copy took the namespace', () => {
    expect(
      scenarioLandingApp('crm_enterprise', answer([{ type: 'app', name: 'acme_enterprise' }, { type: 'app', name: 'acme_other' }])),
    ).toBe('acme_enterprise');
  });
  it('the only app copied when the listing names none', () => {
    expect(scenarioLandingApp(null, answer([{ type: 'object', name: 'a' }, { type: 'app', name: 'acme_pm' }]))).toBe('acme_pm');
  });
  it('null when the answer names no copied app, or several with no reading', () => {
    expect(scenarioLandingApp('pm', { installMode: 'unmanaged' })).toBeNull();
    expect(scenarioLandingApp(null, answer([{ type: 'app', name: 'a' }, { type: 'app', name: 'b' }]))).toBeNull();
  });
});

describe('readStartScenarios', () => {
  it('keeps the served order and drops an item with no package id or name', () => {
    const read = readStartScenarios({
      items: [STARTER, { package_id: '', display_name: 'x' }, { package_id: 'p2', display_name: 'PM', app_name: null }],
    });
    expect(read.map((s) => s.packageId)).toEqual(['pkg_getting_started', 'p2']);
    expect(read[1]!.appName).toBeNull();
    expect(readStartScenarios(null)).toEqual([]);
  });
});

describe('startWizardFace', () => {
  it('expanded on an empty environment, collapsed once it has an app, unless the person chose', () => {
    expect(startWizardFace(true, null)).toBe('expanded');
    expect(startWizardFace(false, null)).toBe('collapsed');
    expect(startWizardFace(false, 'expanded')).toBe('expanded');
    expect(startWizardFace(true, 'collapsed')).toBe('collapsed');
    expect(startWizardFace(false, 'hidden')).toBeNull();
    expect(startWizardFace(true, 'hidden')).toBe('collapsed');
  });
});
