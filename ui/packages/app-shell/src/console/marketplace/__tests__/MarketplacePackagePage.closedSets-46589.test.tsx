// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The package page says when an update leaves an adjusted permission set
 * granting nothing (objectstack#46589): the install answer's `advisories`
 * element of rule `access-adjustment-set-grants-nothing`, drawn as a caution
 * in the install result with the set, how many people hold it, and the way to
 * Upgrade Notices; and, when the update was stopped for another access
 * finding, in the confirm beside that finding.
 *
 * `marketplaceApi` is NOT mocked: one stubbed `fetch` answers by path. `t`
 * echoes the KEY and the count.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
      const fact = o?.count ?? o?.set ?? o?.reason;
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
import { UPGRADE_NOTICES_PATH } from '../../../views/setup/accessDirectoryRef';
import { MarketplacePackagePage } from '../MarketplacePackagePage';
// The page reaches this lazily; warmed here so its first load is paid at import, not inside a test's bounded wait.
import '@objectstack/formula/eval-permissions';

const INSTALL_PATH = '/api/v1/marketplace/install-local';
const REASON = 'objects.psa_task: allowDelete needs allowRead';
const closed = (holderCount: number | null) => ({
  rule: 'access-adjustment-set-grants-nothing', severity: 'warning', message: 'English for the CLI.', hint: '',
  permissionSet: 'psa_user', packageId: 'com.acme.psa', label: 'PSA user', reason: REASON, holderCount,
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

describe('[#46589] the install result names a permission set the update left granting nothing', () => {
  it('the set, its holders, and the way to Upgrade Notices; another advisory is not one', async () => {
    await install(succeeded([OTHER, closed(12)]));
    const note = await screen.findByTestId('closed-sets');
    const rows = within(note).getAllByTestId('closed-set');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('«marketplace.install.closedSets.set|PSA user»');
    // The reason comes last, after the way back.
    expect(note.textContent?.endsWith(`«marketplace.install.closedSets.reason|${REASON}»`)).toBe(true);
    expect(note).toHaveTextContent('«marketplace.install.closedSets.wayBack»');
    expect(rows[0]).toHaveTextContent('«marketplace.install.closedSets.holders|12»');
    expect(within(note).getByTestId('closed-sets-open')).toHaveAttribute('href', UPGRADE_NOTICES_PATH);
  });

  it('holders the server could not read are said to be unread, never as a number', async () => {
    await install(succeeded([closed(null)]));
    const row = await screen.findByTestId('closed-set');
    expect(row).toHaveTextContent('«marketplace.install.closedSets.holdersUnread»');
    expect(row).not.toHaveTextContent('closedSets.holders|');
  });

  it('nobody holds it: said as nobody', async () => {
    await install(succeeded([closed(0)]));
    await waitFor(() =>
      expect(screen.getByTestId('closed-set')).toHaveTextContent('«marketplace.install.closedSets.holdersNone»'),
    );
  });

  it('CONTROL: an answer with no such advisory draws none', async () => {
    await install(succeeded([OTHER]));
    expect(await screen.findByText(/marketplace\.install\.localSuccess/)).toBeInTheDocument();
    expect(screen.queryByTestId('closed-sets')).toBeNull();
  });

  it('an update stopped for another access finding says it in the confirm, apart from what is confirmed', async () => {
    await install({ status: 409, body: { success: false, error: {
      code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', message: 'stopped',
      details: { findingSet: 'token_1', findings: [{ kind: 'orphan', describe: 'Another finding.' }], advisories: [closed(1)] },
    } } });
    const findings = await screen.findByTestId('access-upgrade-findings');
    expect(within(findings).getAllByTestId('access-upgrade-finding').map((li) => li.textContent)).toEqual(['Another finding.']);
    const note = within(findings).getByTestId('closed-sets');
    expect(note).toHaveTextContent('«marketplace.install.closedSets.pending»');
    expect(note).toHaveTextContent('«marketplace.install.closedSets.holders|1»');
    expect(within(note).queryByTestId('closed-sets-open')).toBeNull();
  });
});

/** objectstack#44414 — the flows whose short address the install ended, from the same list. */
describe('the install result says which flow\'s short address the install ended', () => {
  const ENDED = { rule: 'flow-bare-address-ended', severity: 'warning', message: 'English for the CLI.', hint: '', userMessage: 'The short address no longer works.' };

  it('the server\'s sentence, once per flow, and nothing of another rule', async () => {
    await install(succeeded([OTHER, ENDED, { ...ENDED, userMessage: 'Nor does this one.' }]));
    const note = await screen.findByTestId('flow-addresses-ended');
    expect([...note.querySelectorAll('p')].map((p) => p.textContent)).toEqual([ENDED.userMessage, 'Nor does this one.']);
    expect(screen.queryByTestId('closed-sets')).toBeNull();
  });

  it('CONTROL: an answer with no such advisory draws none', async () => {
    await install(succeeded([OTHER]));
    expect(await screen.findByText(/marketplace\.install\.localSuccess/)).toBeInTheDocument();
    expect(screen.queryByTestId('closed-sets')).toBeNull();
  });

  it('an update stopped for another access finding says it in the confirm, apart from what is confirmed', async () => {
    await install({ status: 409, body: { success: false, error: {
      code: 'ACCESS_UPGRADE_CONFIRMATION_REQUIRED', message: 'stopped',
      details: { findingSet: 'token_1', findings: [{ kind: 'orphan', describe: 'Another finding.' }], advisories: [closed(1)] },
    } } });
    const findings = await screen.findByTestId('access-upgrade-findings');
    expect(within(findings).getAllByTestId('access-upgrade-finding').map((li) => li.textContent)).toEqual(['Another finding.']);
    const note = within(findings).getByTestId('closed-sets');
    expect(note).toHaveTextContent('«marketplace.install.closedSets.pending»');
    expect(note).toHaveTextContent('«marketplace.install.closedSets.holders|1»');
    expect(within(note).queryByTestId('closed-sets-open')).toBeNull();
  });
});

/** objectstack#44414 — the flows whose short address the install ended, from the same list. */
describe('the install result says which flow\'s short address the install ended', () => {
  const ENDED = { rule: 'flow-bare-address-ended', severity: 'warning', message: 'English for the CLI.', hint: '', userMessage: 'The short address no longer works.' };

  it('the server\'s sentence, once per flow, and nothing of another rule', async () => {
    await install(succeeded([OTHER, ENDED, { ...ENDED, userMessage: 'Nor does this one.' }]));
    const note = await screen.findByTestId('flow-addresses-ended');
    expect([...note.querySelectorAll('p')].map((p) => p.textContent)).toEqual([ENDED.userMessage, 'Nor does this one.']);
    expect(screen.queryByTestId('closed-sets')).toBeNull();
  });

  it('on a copy\'s result too', async () => {
    await install({ status: 200, body: { success: true, data: {
      installMode: 'unmanaged', manifestId: 'com.acme.psa', version: '2.0.0', versionId: 'ver_2', installedAt: '2026-12-28T00:00:00Z',
      installedFrom: { packageId: 'com.acme.psa' }, targetPackageId: 'app.psa', namespace: 'psa', copiedCount: 1, copied: [], strippedLocks: [], advisories: [ENDED],
    } } });
    expect(await screen.findByTestId('flow-addresses-ended')).toHaveTextContent(ENDED.userMessage);
  });

  it('CONTROL: an answer with no such advisory draws none', async () => {
    await install(succeeded([OTHER]));
    expect(await screen.findByText(/marketplace\.install\.localSuccess/)).toBeInTheDocument();
    expect(screen.queryByTestId('flow-addresses-ended')).toBeNull();
  });
});
