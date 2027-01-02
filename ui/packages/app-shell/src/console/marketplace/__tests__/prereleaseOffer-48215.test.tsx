// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An app with pre-releases only can be installed from its page (objectstack#48215).
 *
 * - The page offers its newest pre-release, says it is one, and every request
 *   that asks about a version or installs one names it: the manifest, the dry
 *   run, the upgrade plan and the install, on each of the three doors.
 * - The list draws that version, its languages and its verdict.
 * - An app that has a release sends what it always sent and reads as it did,
 *   also where a newer pre-release exists.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path and
 * records what was asked.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// The page reaches `import('@objectstack/formula/eval-permissions')` (ExpressionProvider's loader); its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/formula/eval-permissions';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  Link: ({ children }: { children?: unknown }) => children,
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_desk' }),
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
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));

import en from '../../../../../i18n/src/namespaces/marketplace/en';
import { ActiveOrganizationStorage } from '@object-ui/auth';
import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import type { MarketplacePackageVersion } from '../marketplaceApi';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
import { MarketplacePage } from '../MarketplacePage';
import { prereleaseOfferOf } from '../prereleaseOffer';

const words = en.marketplace;
i18n.t = (key, options = {}) => {
  const text = key.split('.').reduce<unknown>((at, k) => (at as Record<string, unknown> | undefined)?.[k], en);
  return typeof text === 'string'
    ? text.replace(/\{\{(\w+)\}\}/g, (slot, name: string) => (options[name] === undefined ? slot : String(options[name])))
    : key;
};

const release = (version: string): MarketplacePackageVersion => ({ id: `ver_${version}`, version, is_prerelease: false });
const pre = (version: string, extra: object = {}): MarketplacePackageVersion => ({ id: `ver_${version}`, version, is_prerelease: true, ...extra });
const TARGET = [{ object: 'sys_user', platform: true, fields: ['desk__c'], field_patches: [], validations: [], indexes: 0, relabels: false }];
// The catalog's own order is by date: the newest version is not the first.
const BETAS = [pre('0.2.0-beta.2'), pre('0.2.0-beta.10', { supported_locales: ['en', 'zh-CN'] }), pre('0.1.0-beta.1')];

const listing = (latest: MarketplacePackageVersion | null) => ({ id: 'pkg_desk', manifest_id: 'com.acme.desk', display_name: 'Desk', latest_version: latest });

type Door = 'runtime' | 'hosted' | 'controlPlane';
let asked: string[] = [];
let sent: Array<[string, Record<string, unknown>]> = [];

async function boot({ door = 'runtime', latest = null, versions = BETAS, rows, held }: {
  door?: Door; latest?: MarketplacePackageVersion | null; versions?: MarketplacePackageVersion[]; rows?: unknown[]; held?: string;
} = {}) {
  asked = [];
  sent = [];
  resetRuntimeConfigForTesting();
  ActiveOrganizationStorage.set('org_1');
  const ok = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'content-type': 'application/json' } });
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string; body?: string }) => {
    const url = new URL(String(input), 'http://console.test');
    const path = url.pathname.replace('/api/v1', '');
    if (path === '/runtime/config') {
      return new Response(JSON.stringify({
        cloudUrl: door === 'hosted' ? 'https://cloud.example.test' : '', singleEnvironment: true, defaultEnvironmentId: 'env_1',
        features: { installLocal: door === 'runtime', marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    // The progress read names an id of its own on every run.
    if (!path.includes('/progress/')) asked.push(`${init?.method ?? 'GET'} ${path}${url.search}`);
    if (init?.method === 'POST') {
      const { progressId: _progressId, ...body } = JSON.parse(init.body ?? '{}');
      sent.push([path, body]);
      return ok(body.dryRun ? {} : { installation: {} });
    }
    if (path === '/marketplace/packages') return ok({ items: rows ?? [listing(latest)], total: 1, limit: 24, offset: 0 });
    if (path === '/marketplace/packages/pkg_desk') return ok({ package: listing(latest), versions });
    if (held && path === '/cloud/environments/env_1/installations/pkg_desk') return ok({ installed: true, installationId: 'inst_1', version: held });
    const manifest = /^\/marketplace\/packages\/pkg_desk\/versions\/([^/]+)\/manifest$/.exec(path);
    const named = manifest && (manifest[1] === 'latest' ? latest : versions.find((v) => v.id === manifest[1]));
    if (named) return ok({ manifest: { id: 'com.acme.desk', version: named.version, type: 'app', objects: [{ name: 'desk_booking' }] }, version_id: named.id, version: named.version });
    return new Response(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: path } }), { status: 404, headers: { 'content-type': 'application/json' } });
  }));
  await initRuntimeConfig();
}

/** Opens the page and installs from it, through whichever dialog its door draws. */
async function installFromPage(door: Door) {
  render(<MarketplacePackagePage />);
  const button = await screen.findByRole('button', { name: door === 'runtime' ? words.action.install : words.action.installToCloud });
  // What the page reads of the version on offer: its manifest, and the runtime's check of it.
  if (door !== 'controlPlane') await waitFor(() => expect(asked.some((a) => a.endsWith('/manifest'))).toBe(true));
  if (door === 'runtime') await waitFor(() => expect(sent.some(([, body]) => body.dryRun)).toBe(true));
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  const dialog = await screen.findByRole(door === 'runtime' ? 'alertdialog' : 'dialog');
  if (door === 'runtime') await within(dialog).findByTestId('install-preview');
  else await waitFor(() => expect(within(dialog).getByRole('button', { name: words.action.install })).toBeEnabled());
  const text = dialog.textContent ?? '';
  const readsOfTheApp = [...new Set(asked.filter((a) => a.includes('/marketplace/packages/')))].sort();
  fireEvent.click(door === 'runtime'
    ? within(dialog).getByTestId('install-preview-confirm')
    : within(dialog).getByRole('button', { name: words.action.install }));
  await waitFor(() => expect(sent.some(([, body]) => !body.dryRun)).toBe(true));
  return { text, readsOfTheApp };
}
const installOf = () => sent.find(([, body]) => !body.dryRun)!;

afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetRuntimeConfigForTesting(); });

describe('which version is offered', () => {
  it('the newest pre-release by precedence, and only where the app has no release', () => {
    expect(prereleaseOfferOf(null, BETAS)?.version).toBe('0.2.0-beta.10');
    expect(prereleaseOfferOf(release('0.1.0'), BETAS)).toBeNull();
    expect(prereleaseOfferOf(null, [...BETAS, release('0.1.0')])).toBeNull();
    expect(prereleaseOfferOf(null, [{ id: 'v', version: '1.0.0-beta.1' }])).toBeNull();
    expect(prereleaseOfferOf(null, [])).toBeNull();
    expect(prereleaseOfferOf(undefined, undefined)).toBeNull();
  });
});

describe('the page of an app with pre-releases only', () => {
  const NOTE = words.detail.prereleaseOnly.replace('{{version}}', '0.2.0-beta.10');

  it.each<[Door, string, unknown]>([
    ['runtime', '/marketplace/install-local', expect.objectContaining({ packageId: 'pkg_desk', versionId: 'ver_0.2.0-beta.10' })],
    ['hosted', '/cloud-connection/install', { package_id: 'pkg_desk', seed_sample_data: false, version: '0.2.0-beta.10' }],
    ['controlPlane', '/actions/sys_package/install_package', { recordId: 'pkg_desk', params: { environment_id: 'env_1', seed_sample_data: false, version: '0.2.0-beta.10' } }],
  ])('%s: says so on the page and in the dialog, and the install names the version', async (door, path, body) => {
    await boot({ door });
    const { text: dialog } = await installFromPage(door);

    expect(dialog).toContain(NOTE);
    expect(document.body.textContent).toContain(NOTE);
    expect(screen.getByTestId('marketplace-detail-prerelease')).toHaveTextContent(words.detail.prerelease);
    expect(installOf()).toEqual([path, body]);
  });

  it('the manifest and the dry run are of that version, so the dialog can say what it adds and changes', async () => {
    await boot();
    const { text: dialog } = await installFromPage('runtime');
    expect(asked).toContain('GET /marketplace/packages/pkg_desk/versions/ver_0.2.0-beta.10/manifest');
    expect(sent.filter(([, body]) => body.dryRun)).toEqual([['/marketplace/install-local', { packageId: 'pkg_desk', versionId: 'ver_0.2.0-beta.10', dryRun: true }]]);
    expect(dialog).not.toContain(words.install.preview.unreadable);
  });

  it('a platform object that version changes is shown, and acknowledged before Install', async () => {
    await boot({ door: 'hosted', versions: [pre('0.2.0-beta.1', { object_extensions: TARGET })] });
    render(<MarketplacePackagePage />);
    fireEvent.click(await screen.findByRole('button', { name: words.action.installToCloud }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog).toHaveTextContent('sys_user'));
    expect(within(dialog).getByRole('button', { name: words.action.install })).toBeDisabled();
  });
});

describe('the upgrade plan, for an environment that holds the app', () => {
  it.each([
    ['names the pre-release offered', null, BETAS, '&version=0.2.0-beta.10'],
    ['names no version for an app with a release', release('1.0.0'), [pre('1.1.0-beta.1'), release('1.0.0')], ''],
  ])('%s', async (_name, latest, versions, named) => {
    await boot({ door: 'controlPlane', latest, versions, held: '0.1.0-beta.1' });
    render(<MarketplacePackagePage />);
    fireEvent.click(await screen.findByRole('button', { name: words.action.updateTo }));
    await screen.findByRole('dialog');
    await waitFor(() => expect(asked.filter((a) => a.includes('/upgrade-plan'))).toEqual([
      `GET /cloud/packages/pkg_desk/upgrade-plan?environment_id=env_1${named}`,
    ]));
  });
});

describe('an app that has a release', () => {
  const only = { latest: release('1.0.0'), versions: [release('1.0.0')] };
  const withNewerBeta = { latest: release('1.0.0'), versions: [pre('1.1.0-beta.1'), release('1.0.0')] };

  it.each<Door>(['runtime', 'hosted', 'controlPlane'])('%s: a newer pre-release changes no request and nothing said, and no request names a version', async (door) => {
    const run = async (app: typeof only) => {
      await boot({ door, ...app });
      const { text: dialog, readsOfTheApp } = await installFromPage(door);
      expect(screen.queryByTestId('marketplace-prerelease-note')).not.toBeInTheDocument();
      expect(screen.queryByTestId('marketplace-detail-prerelease')).not.toBeInTheDocument();
      const seen = { dialog, readsOfTheApp, sent: [...sent] };
      cleanup();
      return seen;
    };
    const plain = await run(only);
    expect(await run(withNewerBeta)).toEqual(plain);
    expect(JSON.stringify(plain.sent)).not.toMatch(/version/i);
    expect(plain.readsOfTheApp.filter((a) => a.includes('/versions/')).every((a) => a.includes('/versions/latest/'))).toBe(true);
  });
});

describe('the list', () => {
  it('draws the newest pre-release of an app without a release: version, badge, languages and verdict', async () => {
    await boot({ versions: [pre('0.2.0-beta.1', { supported_locales: ['en', 'zh-CN'], protocol_check: { compatible: false, code: 'OS_PROTOCOL_INCOMPATIBLE' } })] });
    render(<MarketplacePage />);
    const card = await screen.findByTestId('marketplace-card-com.acme.desk');
    await waitFor(() => expect(within(card).getByTestId('marketplace-card-prerelease')).toHaveTextContent(words.detail.prerelease));
    expect(card).toHaveTextContent('v0.2.0-beta.1');
    expect(within(card).getByTestId('marketplace-card-languages')).toHaveAttribute('data-state', 'listed');
    expect(within(card).getByTestId('version-unfit-badge')).toBeInTheDocument();
  });

  it('asks about no app that has a release', async () => {
    await boot({ latest: release('1.0.0'), versions: [pre('1.1.0-beta.1'), release('1.0.0')] });
    render(<MarketplacePage />);
    await waitFor(() => expect(screen.getByTestId('marketplace-card-com.acme.desk')).toHaveTextContent('v1.0.0'));
    expect(asked.filter((a) => a.startsWith('GET /marketplace/packages/'))).toEqual([]);
  });

  it('an app with no version at all, or whose own answer fails, keeps its card without one', async () => {
    await boot({ versions: [], rows: [listing(null), { ...listing(null), id: 'pkg_gone', manifest_id: 'com.acme.gone' }] });
    render(<MarketplacePage />);
    await screen.findByTestId('marketplace-card-com.acme.gone');
    await waitFor(() => expect(asked).toEqual(expect.arrayContaining(['GET /marketplace/packages/pkg_desk', 'GET /marketplace/packages/pkg_gone'])));
    await act(async () => {});
    expect(screen.getByTestId('marketplace-card-com.acme.gone')).toBeInTheDocument();
    expect(screen.queryByTestId('marketplace-card-prerelease')).not.toBeInTheDocument();
  });
});
