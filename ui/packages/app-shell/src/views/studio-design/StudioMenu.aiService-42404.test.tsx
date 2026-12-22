// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Studio's menu lists no AI-service type — agents, tool records, skills — on a
 * deployment that serves no AI, and lists them unchanged on one that does
 * (objectstack#42404). The provider, the sidebar primitive, the router and
 * the deployment read are real; the metadata reads and the adapter are doubled.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const SERVED = [
  { type: 'object', domain: 'data' },
  { type: 'flow', domain: 'automation' },
  { type: 'agent', domain: 'ai' },
  { type: 'tool', domain: 'ai' },
  { type: 'skill', domain: 'ai' },
];

// The menu asks the package list whether the package has a pair (objectstack#43260); this deployment lists none.
vi.mock('./packages-io', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./packages-io')>()),
  fetchListedPackageIds: async () => new Set<string>(),
}));

vi.mock('../metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({}),
  useMetadataTypes: () => ({ loading: false, error: null, entries: SERVED }),
  useGlobalDiagnostics: () => ({ loading: false, error: null, countsByType: {}, packagesByType: {}, reload: () => {} }),
}));

let adapter: unknown = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));

import { StudioMenu, StudioMenuProvider } from './StudioMenu';
import { resetAiServicePresenceCache } from '../../hooks/useAiService';

const PKG = 'com.acme.app';
const AI_TYPES = ['agent', 'tool', 'skill'];

function renderMenu() {
  return render(
    <MemoryRouter initialEntries={[`/studio/${PKG}/data`]}>
      <StudioMenuProvider>
        <StudioMenu segment={PKG} locale="en" />
      </StudioMenuProvider>
    </MemoryRouter>,
  );
}

let probeStatus = 404;
beforeEach(() => {
  resetAiServicePresenceCache();
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: probeStatus })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Studio menu and the deployment\'s AI service (objectstack#42404)', () => {
  it('open edition (discovery: no ai service): no AI group and no request', async () => {
    adapter = { getDiscovery: async () => ({ services: { ai: { enabled: false, status: 'unavailable' } } }) };
    renderMenu();
    await waitFor(() => expect(screen.queryByTestId('studio-menu-group-ai')).not.toBeInTheDocument());
    // The answer is in: the menu no longer changes after it.
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('studio-menu-group-ai')).not.toBeInTheDocument();
    for (const t of AI_TYPES) expect(screen.queryByTestId(`studio-menu-entry-${t}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-menu-group-data')).toBeInTheDocument();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('unlicensed Enterprise (service listed, probe answers 501): the AI group goes', async () => {
    probeStatus = 501;
    adapter = { getDiscovery: async () => ({ services: { ai: { enabled: true, status: 'available', handlerReady: true } } }) };
    renderMenu();
    // Listed until the answer is in, then withheld.
    expect(screen.getByTestId('studio-menu-group-ai')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('studio-menu-group-ai')).not.toBeInTheDocument());
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: AI served (probe answers 404 from a served route table): the AI group stays', async () => {
    probeStatus = 404;
    adapter = { getDiscovery: async () => ({ services: { ai: { enabled: true, status: 'available', handlerReady: true } } }) };
    renderMenu();
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.getByTestId('studio-menu-group-ai')).toBeInTheDocument();
  });
});
