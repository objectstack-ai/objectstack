// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An organization's own app with pre-releases only is installed from its card
 * in "Your organization" (objectstack#48431).
 *
 * - A row that names its newest pre-release (`latest_prerelease`) is drawn at
 *   that version, marked as one, and the install of each door names it.
 * - A row without that field, as from a control plane that does not serve it
 *   yet, and a row with a release are drawn and installed as they were.
 * - The control plane's refusal of an install that names no version has words
 *   of its own.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The page reaches `import('@objectstack/formula/eval-permissions')` (ExpressionProvider's loader); its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/formula/eval-permissions';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Link: ({ children }: { children?: unknown }) => children,
  useNavigate: () => vi.fn(),
  useParams: () => ({}),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  useAuth: () => ({ activeOrganization: { id: 'org_1' } }),
}));
const i18n = vi.hoisted(() => ({ language: 'en', t: ((key: string) => key) as (key: string, options?: Record<string, unknown>) => string }));
vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => i18n,
}));
vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));

import en from '../../../../../i18n/src/namespaces/marketplace/en';
import { ActiveOrganizationStorage } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePage } from '../MarketplacePage';
import { orgPrereleaseOfferOf } from '../prereleaseOffer';

const words = en.marketplace;
i18n.t = (key, options = {}) => {
  const text = key.split('.').reduce<unknown>((at, k) => (at as Record<string, unknown> | undefined)?.[k], en);
  return typeof text === 'string'
    ? text.replace(/\{\{(\w+)\}\}/g, (slot, name: string) => (options[name] === undefined ? slot : String(options[name])))
    : key;
};

const BETA = { id: 'ver_b1', version: '0.2.0-beta.1', is_prerelease: true };
const row = (versions: object) => ({ id: 'pkg_org', manifest_id: 'com.acme.org', display_name: 'Tickets', visibility: 'org', ...versions });

type Door = 'runtime' | 'hosted';
const DOOR_PATH: Record<Door, string> = { runtime: '/api/v1/marketplace/install-local', hosted: '/api/v1/cloud-connection/install' };
let installs: Array<[string, unknown]> = [];

async function boot(door: Door, orgRow: object, refusal?: { status: number; code: string }) {
  installs = [];
  resetRuntimeConfigForTesting();
  ActiveOrganizationStorage.set('org_1');
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    if (path === '/api/v1/runtime/config') {
      return json({
        cloudUrl: door === 'hosted' ? 'https://cloud.example.test' : '', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal: door === 'runtime', marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (init?.method === 'POST') {
      installs.push([path, JSON.parse(init.body ?? '{}')]);
      return refusal
        ? json({ success: false, error: { code: refusal.code, message: 'SERVER-ENGLISH' } }, refusal.status)
        : json({ success: true, data: { installation: {} } });
    }
    if (path === '/api/v1/cloud-connection/org-packages') return json({ success: true, data: { connected: true, items: [orgRow] } });
    if (path === '/api/v1/marketplace/packages') return json({ success: true, data: { items: [], total: 0, limit: 24, offset: 0 } });
    return json({ success: false, error: { code: 'NOT_FOUND', message: path } }, 404);
  }));
  await initRuntimeConfig();
}

/** Draws the card, presses its Install, and gives the card's text from before the press. */
async function installFromCard() {
  render(<MarketplacePage />);
  const card = await screen.findByTestId('org-card-com.acme.org');
  const text = card.textContent ?? '';
  const marked = within(card).queryByTestId('org-card-prerelease') !== null;
  fireEvent.click(within(card).getByRole('button', { name: words.org.install }));
  await waitFor(() => expect(installs).toHaveLength(1));
  return { text, marked };
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetRuntimeConfigForTesting(); });

describe('which pre-release a row offers', () => {
  it.each([
    ['no release', { latest_version: null, latest_prerelease: BETA }, true],
    ['the same version as its latest', { latest_version: BETA.version, latest_prerelease: BETA }, true],
    ['a release beside it', { latest_version: '1.0.0', latest_prerelease: BETA }, false],
    ['the field is absent', { latest_version: null }, false],
    ['the field is null', { latest_version: null, latest_prerelease: null }, false],
    ['it is not marked as one', { latest_version: null, latest_prerelease: { id: 'v', version: '1.0.0' } }, false],
    ['no id', { latest_version: null, latest_prerelease: { ...BETA, id: '' } }, false],
  ])('%s', (_name, pkg, offered) => {
    expect(orgPrereleaseOfferOf(pkg)).toEqual(offered ? { id: BETA.id, version: BETA.version } : null);
  });
});

/** What each door is asked for when no version is named: as before objectstack#48431. */
const UNNAMED: Record<Door, unknown> = {
  runtime: { packageId: 'com.acme.org', versionId: 'latest' },
  hosted: { package_id: 'pkg_org', seed_sample_data: true },
};

describe.each<Door>(['runtime', 'hosted'])('the card, installing through the %s door', (door) => {
  it('draws the pre-release, marked as one, and installs exactly it', async () => {
    await boot(door, row({ latest_version: null, latest_prerelease: BETA }));
    const { text, marked } = await installFromCard();
    expect(text).toContain('v0.2.0-beta.1');
    expect(marked).toBe(true);
    expect(installs).toEqual([[DOOR_PATH[door], door === 'runtime'
      ? { packageId: 'com.acme.org', versionId: 'ver_b1' }
      : { package_id: 'pkg_org', seed_sample_data: true, version: '0.2.0-beta.1' }]]);
  });

  it.each([
    ['a row that names no pre-release', { latest_version: null }, null],
    ['an app with a release', { latest_version: '1.0.0' }, 'v1.0.0'],
    ['an app with a release, whose row names a pre-release too', { latest_version: '1.0.0', latest_prerelease: BETA }, 'v1.0.0'],
  ])('%s is drawn and asked for as before', async (_name, versions, version) => {
    await boot(door, row(versions));
    const { text, marked } = await installFromCard();
    expect(text.match(/v\d[\w.-]*/)?.[0].replace(/Install$/, '') ?? null).toBe(version);
    expect(marked).toBe(false);
    expect(installs).toEqual([[DOOR_PATH[door], UNNAMED[door]]]);
  });
});

it('the refusal for want of a release is said in its own words', async () => {
  await boot('hosted', row({ latest_version: null }), { status: 409, code: 'PACKAGE_HAS_NO_RELEASE' });
  await installFromCard();
  await waitFor(() => expect(document.body).toHaveTextContent(words.install.refused.noRelease));
  expect(document.body).not.toHaveTextContent(words.install.refused.nameTaken);
  expect(document.body).not.toHaveTextContent('SERVER-ENGLISH');
});
