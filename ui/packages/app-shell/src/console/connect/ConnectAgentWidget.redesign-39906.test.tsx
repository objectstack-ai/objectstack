// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Connect an AI Assistant, redesigned as pick an assistant → three steps, with
 * a Connected rail where every assistant and API key revokes in place
 * (objectstack#39906).
 *
 *  - §1 that the assistant (or key) acts as the person is said exactly once on
 *    the page, under the rail's title, read in the real en and zh-Hans words;
 *  - §2 the rail sits beside the steps when the page is wide and under them
 *    when it is narrow, where a jump bar on top counts what is connected;
 *  - §3 the footer's New API key opens the rail's key form;
 *  - §4 with connecting turned off (no `routes.mcp`), the steps give way to the
 *    disabled note but the rail stays, so access granted earlier can still be
 *    revoked here (objectstack#39905 item C).
 *
 * `t` resolves keys from the real built-in pack of the language a case picks
 * (the developer namespace's strings included), with `{{x}}` filled in.
 */

import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

import { ConnectAgent } from './ConnectAgentWidget';

const GRANT = {
  id: 'consent_desktop',
  clientId: 'client_desktop',
  name: 'Claude Desktop',
  scopes: ['data:read'],
  organizationId: null,
  authorizedAt: '2026-11-05T09:00:00.000Z',
  lastUsedAt: '2026-11-06T21:00:00.000Z',
};
const KEY = {
  id: 'k_live',
  name: 'ci key',
  prefix: 'osk_c',
  created_at: '2026-11-01T10:00:00.000Z',
  last_used_at: null,
  expires_at: null,
  revoked: false,
};

let granted: (typeof GRANT)[];
let withdrawMock: ReturnType<typeof vi.fn>;
let discovered: Record<string, unknown>;

beforeEach(() => {
  language = 'en';
  window.localStorage.clear();
  granted = [GRANT];
  discovered = { mcp: '/api/v1/mcp' };
  withdrawMock = vi.fn(async (id: string) => {
    granted = granted.filter((c) => c.id !== id);
    return { id };
  });
  adapter = {
    getClient: () => ({
      oauth: {
        authorizedClients: {
          list: vi.fn(async () => ({ clients: [...granted], truncated: false })),
          withdraw: withdrawMock,
        },
      },
    }),
    find: vi.fn(async () => ({ data: [{ ...KEY }] })),
    update: vi.fn(),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/v1/discovery')) {
        return new Response(JSON.stringify({ data: { routes: discovered } }), {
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

/** Renders the page and waits until the rail has read both lists. */
async function renderPage() {
  const view = render(<ConnectAgent />);
  await screen.findAllByTestId('authorized-assistant');
  await screen.findAllByTestId('api-key-row');
  return view;
}

describe('§1 "acts as you" is said once', () => {
  const cases: Array<[keyof typeof builtInLocales, RegExp]> = [
    ['en', /acts as you/gi],
    ['zh-Hans', /以你的身份/g],
  ];
  for (const [lang, phrase] of cases) {
    it(`${lang}: exactly once on the page, in the rail under its title`, async () => {
      language = lang;
      await renderPage();
      const text = document.body.textContent ?? '';
      expect(text.match(phrase) ?? []).toHaveLength(1);
      const rail = screen.getByTestId('connected-rail');
      expect(within(rail).getByText(builtInLocales[lang].connectAgent.access.body)).toBeInTheDocument();
      // Every assistant's steps are drawn with the page: none says it again.
      for (const id of ['codex', 'cursor', 'workbuddy', 'doubao', 'qwenwork', 'claude']) {
        const tile = document.querySelector(`[role="radio"][data-client="${id}"]`);
        expect(tile, id).not.toBeNull();
        fireEvent.click(tile!);
        expect((document.body.textContent ?? '').match(phrase) ?? []).toHaveLength(1);
      }
    });
  }
});

describe('§2 the rail beside the steps, and the phone jump bar', () => {
  it('lays the steps and the rail out in two columns from desktop width', async () => {
    await renderPage();
    const rail = screen.getByTestId('connected-rail');
    const grid = rail.closest('aside')?.parentElement;
    // objectstack#42693: by the page's own width (container query), not the window's.
    expect(grid?.className).toMatch(/@4xl:grid-cols-/);
    expect(grid?.firstElementChild).toContainElement(screen.getByTestId('connect-step-1'));
  });

  it('counts what is connected in a bar shown only below desktop width', async () => {
    await renderPage();
    const bar = await screen.findByTestId('connected-jump');
    expect(bar).toHaveTextContent('Connected2·View and revoke');
    expect(bar.className).toContain('@4xl:hidden');
    // Above the steps: it is the first thing at phone width.
    expect(bar.compareDocumentPosition(screen.getByTestId('connect-step-1')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('§3 the footer opens the rail\'s New API key', () => {
  it('opens the form with its name box', async () => {
    await renderPage();
    expect(screen.queryByPlaceholderText(/Key name/)).toBeNull();
    fireEvent.click(within(screen.getByTestId('connect-footer')).getByRole('button', { name: 'New API key' }));
    const form = await screen.findByTestId('new-api-key');
    expect(screen.getByTestId('connected-rail')).toContainElement(form);
    expect(within(form).getByPlaceholderText(/Key name/)).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Create key' })).toBeDisabled();
  });
});

describe('§4 connecting turned off (objectstack#39905 item C)', () => {
  it('still lists what is connected, and an assistant can be revoked in place', async () => {
    discovered = {};
    await renderPage();
    expect(screen.getByText(builtInLocales.en.connectAgent.disabled.title)).toBeInTheDocument();
    expect(screen.queryByTestId('connect-step-1')).toBeNull();
    const row = screen.getAllByTestId('authorized-assistant')[0];
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }));
    const asking = screen.getAllByTestId('authorized-assistant')[0];
    expect(asking).toHaveTextContent('Revoke access for Claude Desktop?');
    fireEvent.click(within(asking).getByRole('button', { name: 'Revoke' }));
    await waitFor(() => expect(withdrawMock).toHaveBeenCalledWith('consent_desktop'));
    await waitFor(() => expect(screen.queryByText('Claude Desktop')).toBeNull());
  });
});
