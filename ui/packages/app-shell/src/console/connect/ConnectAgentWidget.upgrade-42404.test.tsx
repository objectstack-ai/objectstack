// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Connect an assistant page carries one upgrade line, with a fixed public
 * link, on a deployment that serves no AI inside the product — and nothing on
 * one that does (objectstack#42404, card item 3). Read in the real en and
 * zh-Hans words of the developer namespace.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { builtInLocales } from '@object-ui/i18n/locales';

let language: keyof typeof builtInLocales = 'en';

function lookup(key: string, opts?: Record<string, unknown>): string {
  let node: unknown = builtInLocales[language];
  for (const part of key.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  if (typeof node !== 'string') return key;
  return node.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(opts?.[name] ?? ''));
}

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({ t: lookup, language }),
}));

let adapter: unknown = null;
vi.mock('@object-ui/react', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => adapter,
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'user_me' }, activeOrganization: null, organizations: [] }),
}));

import { AI_EDITIONS_URL, ConnectAgent } from './ConnectAgentWidget';
import { resetAiServicePresenceCache } from '../../hooks/useAiService';

const OPEN_EDITION = {
  routes: { data: '/api/v1/data', mcp: '/api/v1/mcp' },
  services: { ai: { enabled: false, status: 'unavailable', handlerReady: false } },
};
const AI_SERVED = {
  routes: { data: '/api/v1/data', mcp: '/api/v1/mcp', ai: '/api/v1/ai' },
  services: { ai: { enabled: true, status: 'available', handlerReady: true } },
};

function adapterWith(discovery: unknown) {
  return {
    getDiscovery: async () => discovery,
    getClient: () => ({
      oauth: { authorizedClients: { list: vi.fn(async () => ({ clients: [], truncated: false })), withdraw: vi.fn() } },
    }),
    find: vi.fn(async () => ({ data: [] })),
    update: vi.fn(),
  };
}

beforeEach(() => {
  language = 'en';
  window.localStorage.clear();
  resetAiServicePresenceCache();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/v1/discovery')) {
        return new Response(JSON.stringify({ data: { routes: { mcp: '/api/v1/mcp' } } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the upgrade line (objectstack#42404)', () => {
  for (const lang of ['en', 'zh-Hans'] as const) {
    it(`${lang}: shown with the public link where the deployment serves no AI`, async () => {
      language = lang;
      adapter = adapterWith(OPEN_EDITION);
      render(<ConnectAgent />);
      const line = await screen.findByTestId('connect-upgrade');
      const words = builtInLocales[lang].connectAgent.upgrade;
      expect(line).toHaveTextContent(words.text);
      const link = within(line).getByRole('link', { name: words.link });
      expect(link).toHaveAttribute('href', AI_EDITIONS_URL);
      expect(AI_EDITIONS_URL.startsWith('https://')).toBe(true);
    });
  }

  it('is absent where the deployment serves AI', async () => {
    adapter = adapterWith(AI_SERVED);
    render(<ConnectAgent />);
    await screen.findByTestId('connect-footer');
    // The probe answered (404: a route table is served) before the assertion.
    await waitFor(() =>
      expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.some(([u]) => String(u).includes('/ai/_deployment-probe'))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('connect-upgrade')).not.toBeInTheDocument();
  });
});
