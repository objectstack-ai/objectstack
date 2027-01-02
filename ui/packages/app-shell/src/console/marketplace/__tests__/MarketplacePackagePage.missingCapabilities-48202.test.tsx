// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package page says which parts of an app do not work because this server
 * does not run a service the app requires (objectstack#48202): the install
 * answer's `advisories` elements of rule `required-capability-not-running`,
 * drawn as a caution in the install result.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path. `t`
 * echoes the KEY and the service names.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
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
    t: (key: string, o?: Record<string, unknown>) => {
      const fact = o?.names;
      return fact !== undefined ? `«${key}|${String(fact)}»` : `«${key}»`;
    },
    language: 'en',
  }),
}));

vi.mock('../../../assistant/assistantBus', () => ({ emitMetadataRefresh: () => {} }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ refresh: async () => {} }) }));
vi.mock('../../../components/SuggestedBindingsPanel', () => ({ SuggestedBindingsPanel: () => null }));
vi.mock('../ConnectorCredentialsStep', () => ({ ConnectorCredentialsStep: () => null }));

import { initRuntimeConfig, resetRuntimeConfigForTesting } from '../../../runtime-config';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
// The page reaches this lazily; warmed here so its first load is paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';

const INSTALL_PATH = '/api/v1/marketplace/install-local';
const missing = (edition: string, ...names: string[]) => ({
  rule: 'required-capability-not-running', severity: 'warning', message: 'English for the CLI.', hint: '',
  packageId: 'com.acme.psa', capabilities: names.map((capability) => ({ capability, edition })),
});
const OTHER = { rule: 'agent-without-ai-service', severity: 'warning', message: 'No AI service here.', hint: '' };
const MANAGED = { manifestId: 'com.acme.psa', version: '2.0.0', versionId: 'ver_2', installedAt: '2026-12-28T00:00:00Z', upgradedFrom: null, hotLoaded: true };

const answer = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: '',
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => body,
  text: async () => JSON.stringify(body),
});

async function install(post: { status: number; body: unknown }) {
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
    if (path === INSTALL_PATH && method === 'POST') return answer(post.status, post.body);
    if (path === '/api/v1/marketplace/packages/pkg_psa/versions/latest/manifest') {
      return answer(200, { success: true, data: { manifest: { id: 'com.acme.psa', version: '2.0.0', type: 'app' }, version: '2.0.0', version_id: 'ver_2' } });
    }
    if (path === '/api/v1/marketplace/packages/pkg_psa') {
      return answer(200, { success: true, data: {
        package: { id: 'pkg_psa', manifest_id: 'com.acme.psa', display_name: 'PSA', latest_version: { id: 'ver_2', version: '2.0.0' } },
        versions: [{ id: 'ver_2', version: '2.0.0' }],
      } });
    }
    return answer(404, { success: false, error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } });
  }));
  await initRuntimeConfig();
  render(<MemoryRouter><MarketplacePackagePage /></MemoryRouter>);
  const button = await screen.findByRole('button', { name: '«marketplace.action.install»' });
  await act(async () => {});
  fireEvent.click(button);
  fireEvent.click(await screen.findByTestId('install-preview-confirm'));
}

const succeeded = (advisories?: unknown[]) => ({ status: 200, body: { success: true, data: { ...MANAGED, ...(advisories ? { advisories } : {}) } } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  resetRuntimeConfigForTesting();
});

const K = 'marketplace.install.missingServices';
const linesOf = (note: HTMLElement) => [...note.querySelectorAll('p')].map((p) => p.textContent);

describe('the install result names what the server does not run', () => {
  it('what does not work, and who turns it on; a service of another edition apart', async () => {
    await install(succeeded([OTHER, missing('open', 'automation', 'triggers', 'approvals'), missing('cloud', 'ai')]));
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([
      `«${K}.title»`, `«${K}.flows»`, `«${K}.approvals»`,
      `«${K}.turnOn|automation, triggers, approvals»`, `«${K}.notInEdition|ai»`,
    ]);
  });

  it('what the next start turns on by itself asks for a restart, and for nothing else', async () => {
    const atRestart = missing('open', 'automation', 'approvals', 'audit');
    atRestart.capabilities = atRestart.capabilities.map((c) => (c.capability === 'audit' ? c : { ...c, atRestart: true }));
    await install(succeeded([atRestart]));
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([
      `«${K}.title»`, `«${K}.flows»`, `«${K}.approvals»`,
      `«${K}.restart|automation, approvals»`, `«${K}.scheduled»`, `«${K}.turnOn|audit»`,
    ]);
  });

  it('only the approvals wait for the restart: nothing is said of scheduled flows', async () => {
    const approvals = missing('open', 'approvals');
    await install(succeeded([{ ...approvals, capabilities: [{ ...approvals.capabilities[0], atRestart: true }] }]));
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([`«${K}.title»`, `«${K}.approvals»`, `«${K}.restart|approvals»`]);
  });

  it('where someone else hosts the environment, a service of another edition can be turned on too', async () => {
    await install(succeeded([{ ...missing('cloud', 'ai'), hosted: true }]));
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([`«${K}.title»`, `«${K}.turnOn|ai»`]);
  });

  it('only the triggers are missing: the flows run, but do not start by themselves', async () => {
    await install(succeeded([missing('open', 'triggers')]));
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([`«${K}.title»`, `«${K}.flowStarts»`, `«${K}.turnOn|triggers»`]);
  });

  it('an install that loads at the next restart says it too', async () => {
    await install({ status: 200, body: { success: true, data: { ...MANAGED, hotLoaded: false, advisories: [missing('open', 'audit')] } } });
    expect(linesOf(await screen.findByTestId('missing-capabilities'))).toEqual([`«${K}.title»`, `«${K}.turnOn|audit»`]);
  });

  it('CONTROL: an answer with no such advisory draws none', async () => {
    await install(succeeded([OTHER]));
    expect(await screen.findByText(/marketplace\.install\.localSuccess/)).toBeInTheDocument();
    expect(screen.queryByTestId('missing-capabilities')).toBeNull();
  });
});
