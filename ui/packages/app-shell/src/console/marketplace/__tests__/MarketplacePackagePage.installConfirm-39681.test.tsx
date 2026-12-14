// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39681 — the local install confirm, measured on a 简体中文 console
 * over an organization with no language: it named no language for the sample
 * records (HotCRM then loaded its English story), and a reinstall offered
 * again the Everyone grant the administrator had already accepted, under a
 * first install's opening line.
 *
 * Same harness as `MarketplacePackagePage.installPreview-30325.test.tsx`: one
 * stubbed `fetch` answers by path, and `t` echoes the key.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_crm' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => {
      const facts = ['name', 'count', 'set'].filter((k) => o?.[k] !== undefined).map((k) => `${k}=${String(o?.[k])}`);
      return facts.length > 0 ? `«${key}|${facts.join('|')}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({
  SuggestedBindingsPanel: () => <div data-testid="suggested-bindings" />,
}));
vi.mock('../ConnectorCredentialsStep', () => ({
  ConnectorCredentialsStep: () => <div data-testid="credential-step" />,
}));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const PKG = 'app.acme.crm';
const INSTALL_PATH = '/api/v1/marketplace/install-local';
const MANIFEST_PATH = '/api/v1/marketplace/packages/pkg_crm/versions/latest/manifest';
const CATALOG_PACKAGE = {
  package: { id: 'pkg_crm', manifest_id: PKG, display_name: 'Acme CRM', latest_version: { id: 'ver_6', version: '6.0.0' } },
  versions: [{ id: 'ver_6', version: '6.0.0' }],
};
const records = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `r${i}` }));

/** A flattened marketplace bundle, the shape a published app's version serves. */
const BUNDLE = {
  manifest: { id: PKG, version: '6.0.0', type: 'app', name: 'Acme CRM' },
  objects: [{ name: 'crm_account' }, { name: 'crm_contact' }, { name: 'crm_lead' }],
  permissions: [{ name: 'crm_user', isDefault: true }, { name: 'crm_admin' }],
  data: [
    { object: 'crm_account', externalId: 'name', records: records(5) },
    { object: 'crm_contact', externalId: 'email', records: records(4) },
  ],
};

const MANAGED = { manifestId: PKG, version: '6.0.0', versionId: 'ver_6', installedAt: '2026-11-05T00:00:00Z', upgradedFrom: null, hotLoaded: true };

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

let calls: string[] = [];
let seedLocale: { locale: string | null; source: string | null } | null = null;
let seedLocaleQueries: Array<string | null> = [];
let accepted: unknown[] = [];

async function boot(manifest: { status: number; body?: unknown }, catalog: unknown = CATALOG_PACKAGE, installed: unknown[] = []) {
  calls = [];
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push(`${method} ${path}`);
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true,
        features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === INSTALL_PATH && method === 'GET') return answer(200, { success: true, data: { items: installed, total: installed.length } });
    if (path === INSTALL_PATH && method === 'POST') return answer(200, { success: true, data: MANAGED });
    if (path === MANIFEST_PATH) {
      // `status: 0`: the manifest read never answers, so the page stays "reading".
      if (manifest.status === 0) return new Promise<never>(() => {});
      return manifest.status === 200
        ? answer(200, { success: true, data: { manifest: manifest.body, version: '6.0.0', version_id: 'ver_6' } })
        : answer(manifest.status, { success: false, error: { code: 'NOT_FOUND', message: 'no manifest' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_crm') return answer(200, { success: true, data: catalog });
    if (path === `${INSTALL_PATH}/seed-locale`) {
      seedLocaleQueries.push(new URL(String(input), 'http://console.test').searchParams.get('appDefaultLocale'));
      return seedLocale ? answer(200, { success: true, data: seedLocale }) : answer(404, { success: false });
    }
    if (path === '/api/v1/security/suggested-bindings') return answer(200, { success: true, data: { suggestions: accepted } });
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
}

const posts = () => calls.filter((c) => c === `POST ${INSTALL_PATH}`);

/** Render, settle the manifest read, and click the page's Install. */
async function openConfirm() {
  render(<MarketplacePackagePage />);
  const button = await screen.findByRole('button', { name: '«marketplace.action.install»' });
  await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
  await act(async () => {});
  fireEvent.click(button);
  return screen.findByTestId('install-preview-dialog');
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});


const LOCALE_BUNDLE = {
  ...BUNDLE,
  i18n: { defaultLocale: 'en' },
  data: [
    { object: 'crm_account', locale: ['en'], records: records(6) },
    { object: 'crm_account', locale: ['zh-CN'], records: records(6) },
  ],
};

const installedAt = (version: string) => ({
  packageId: PKG, versionId: `ver_${version}`, manifestId: PKG, version,
  installedAt: '2026-11-05T00:00:00Z', withSampleData: true,
});

afterEach(() => { seedLocale = null; seedLocaleQueries = []; accepted = []; });

describe('the confirm names the language the sample records load in (objectstack#39681)', () => {
  it('asks the runtime with the package default and names the answer; a language other than the console\'s is said, with the setting', async () => {
    seedLocale = { locale: 'zh-CN', source: 'organization-setting' };
    await boot({ status: 200, body: LOCALE_BUNDLE });
    const dialog = await openConfirm();

    await waitFor(() => expect(within(dialog).getByTestId('install-preview-sample-language')).not.toHaveTextContent('sampleLanguageReading'));
    expect(seedLocaleQueries).toEqual(['en']);
    expect(within(dialog).getByTestId('install-preview-sample-language').textContent).toMatch(/Chinese|zh/);
    expect(within(dialog).getByTestId('install-preview-language-mismatch')).toHaveTextContent('«marketplace.install.preview.languageMismatch»');
    expect(within(dialog).getByTestId('install-preview-language-settings')).toHaveAttribute('href', '/apps/setup/system/settings/localization');
  });

  it('CONTROL: the console\'s own language: named, and no notice', async () => {
    seedLocale = { locale: 'en', source: 'app-default' };
    await boot({ status: 200, body: LOCALE_BUNDLE });
    const dialog = await openConfirm();

    await waitFor(() => expect(within(dialog).getByTestId('install-preview-sample-language')).toHaveTextContent('English'));
    expect(within(dialog).queryByTestId('install-preview-language-mismatch')).not.toBeInTheDocument();
  });

  it('a runtime that cannot answer: no language is named, and no notice', async () => {
    await boot({ status: 200, body: LOCALE_BUNDLE });
    const dialog = await openConfirm();

    await waitFor(() => expect(within(dialog).getByTestId('install-preview-sample-language')).toHaveTextContent('«marketplace.install.preview.byLanguage»'));
    expect(within(dialog).queryByTestId('install-preview-language-mismatch')).not.toBeInTheDocument();
  });

  it('CONTROL: datasets not scoped by locale: no language row, and the runtime is not asked', async () => {
    await boot({ status: 200, body: BUNDLE });
    const dialog = await openConfirm();

    expect(within(dialog).queryByTestId('install-preview-sample-language')).not.toBeInTheDocument();
    expect(calls.some((c) => c.endsWith('/seed-locale'))).toBe(false);
  });
});

describe('a reinstall confirm describes a reinstall and offers no grant already accepted (objectstack#39681)', () => {
  async function openReinstall() {
    render(<MarketplacePackagePage />);
    await waitFor(() => expect(calls).toContain(`GET ${MANIFEST_PATH}`));
    await act(async () => {});
    // objectstack#39472 — at the current version Reinstall is the local menu's
    // first item (over an older one the page's button is the update).
    fireEvent.keyDown(await screen.findByRole('button', { name: '«marketplace.detail.moreOptions»' }), { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: '«marketplace.action.reinstall»' }));
    return screen.findByTestId('install-preview-dialog');
  }

  it('an accepted Everyone grant is not suggested again, and the opening line is the reinstall\'s', async () => {
    accepted = [{ id: 's1', package_id: PKG, permission_set_name: 'crm_user', anchor: 'everyone', status: 'confirmed' }];
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('6.0.0')]);
    const dialog = await openReinstall();

    expect(within(dialog).getByText('«marketplace.install.preview.reinstallIntro»')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).queryByTestId('install-preview-suggestions')).not.toBeInTheDocument());
  });

  it('CONTROL: a grant not yet accepted is still suggested on a reinstall', async () => {
    await boot({ status: 200, body: BUNDLE }, CATALOG_PACKAGE, [installedAt('6.0.0')]);
    const dialog = await openReinstall();

    expect(within(dialog).getByTestId('install-preview-suggestions')).toHaveTextContent('«marketplace.install.preview.suggestsEveryone|set=crm_user»');
  });

  it('CONTROL: a first install opens with the install\'s line', async () => {
    await boot({ status: 200, body: BUNDLE });
    const dialog = await openConfirm();

    expect(within(dialog).getByText('«marketplace.install.preview.intro»')).toBeInTheDocument();
  });
});
