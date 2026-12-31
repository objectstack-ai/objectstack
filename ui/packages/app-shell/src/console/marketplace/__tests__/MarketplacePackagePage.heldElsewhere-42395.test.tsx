// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `409 MANIFEST_CONFLICT` install refusal carrying `details.heldElsewhere`
 * (objectstack#42395: the artifact delivers a package another install, this
 * runtime's local code or an unrecorded install holds) reads the page's words
 * for what holds it, from those facts; the door's own message, which names each
 * holder and its remedy, is behind the disclosure (objectstack#47392). The
 * page's local-code words are for the refusal WITHOUT it only: the artifact's
 * own id defined by this runtime's code.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path, so the
 * details the page reads are the ones that crossed the wire. `t` echoes the
 * KEY: the claim is which text the page shows.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
// The page reaches `import('@objectstack/formula/eval-permissions')` (ExpressionProvider's loader); its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/formula/eval-permissions';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useParams: () => ({ packageId: 'pkg_psa' }),
}));

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
}));

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o?.packages !== undefined
      ? `«${key}|${String(o.packages)}|${o.installs === undefined ? '—' : String(o.installs)}»`
      : `«${key}»`),
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({
  SuggestedBindingsPanel: () => <div data-testid="suggested-bindings" />,
}));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';

const INSTALL_PATH = '/api/v1/marketplace/install-local';
const MANIFEST_PATH = '/api/v1/marketplace/packages/pkg_psa/versions/latest/manifest';
const CATALOG_PACKAGE = {
  package: { id: 'pkg_psa', manifest_id: 'com.acme.psa', display_name: 'PSA', latest_version: { id: 'ver_1', version: '1.0.0' } },
  versions: [{ id: 'ver_1', version: '1.0.0' }],
};
const SERVER_MESSAGE = "SERVER-ENGLISH sentinel: Package 'com.acme.psa' cannot be installed: it delivers 'com.acme.helper', which the install of 'com.acme.helper' holds.";

let installBody: unknown;

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

async function boot() {
  resetRuntimeConfigForTesting();
  vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
    const path = new URL(String(input), 'http://console.test').pathname;
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path === '/api/v1/runtime/config') {
      return answer(200, {
        cloudUrl: '', singleEnvironment: true,
        features: { installLocal: true, marketplace: true, aiStudio: true, autoPublishAiBuilds: true },
        branding: { productName: 'ObjectOS', productShortName: 'ObjectOS' },
      });
    }
    if (path === INSTALL_PATH && method === 'GET') return answer(200, { success: true, data: { items: [], total: 0 } });
    if (path === INSTALL_PATH && method === 'POST') return answer(409, installBody);
    if (path === MANIFEST_PATH) {
      return answer(200, { success: true, data: { manifest: { id: 'com.acme.psa', version: '1.0.0', type: 'app' }, version: '1.0.0', version_id: 'ver_1' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_psa') return answer(200, { success: true, data: CATALOG_PACKAGE });
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
}

async function install() {
  render(<MarketplacePackagePage />);
  const button = await screen.findByRole('button', { name: '«marketplace.action.install»' });
  await act(async () => {});
  fireEvent.click(button);
  // objectstack#30325 — Install opens the confirm; its Install installs.
  fireEvent.click(await screen.findByTestId('install-preview-confirm'));
}

const refusal = (details: unknown) => ({
  success: false,
  error: { code: 'MANIFEST_CONFLICT', httpStatus: 409, message: SERVER_MESSAGE, details },
});

beforeEach(() => { installBody = undefined; });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

describe('the package page says what holds a held-elsewhere MANIFEST_CONFLICT (objectstack#42395)', () => {
  it('held by another install: names the package and the install to uninstall, the door\'s own message behind the disclosure', async () => {
    installBody = refusal({
      manifestId: 'com.acme.psa',
      heldElsewhere: [{ package: 'com.acme.helper', kind: 'install', install: 'com.acme.helper', heldBy: "the install of 'com.acme.helper'" }],
    });
    await boot();
    await install();

    expect(await screen.findByText('«marketplace.install.refused.heldByApp|com.acme.helper|com.acme.helper»')).toBeInTheDocument();
    expect(screen.queryByText(/localManifestConflict/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain('SERVER-ENGLISH');
    fireEvent.click(screen.getByTestId('install-refusal-more'));
    expect(screen.getByTestId('install-refusal-cause')).toHaveTextContent(SERVER_MESSAGE);
  });

  it.each([
    ['local code', { package: 'com.acme.helper', kind: 'local-code', file: 'objectstack.config.ts', heldBy: 'local code' }],
    ['two installs', { package: 'com.acme.helper', kind: 'install', install: 'com.acme.one', alsoHeldBy: ['com.acme.two'], heldBy: 'both' }],
  ])('held by %s: says part of the app is here and points at the details, which carry the way on', async (_label, held) => {
    installBody = refusal({ manifestId: 'com.acme.psa', heldElsewhere: [held] });
    await boot();
    await install();

    expect(await screen.findByText('«marketplace.install.refused.held|com.acme.helper|—»')).toBeInTheDocument();
  });

  it('CONTROL: without it (the own id defined by local code) the local-code words stand', async () => {
    installBody = refusal(undefined);
    await boot();
    await install();

    expect(await screen.findByText('«marketplace.install.localManifestConflict»')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('SERVER-ENGLISH');
  });
});
