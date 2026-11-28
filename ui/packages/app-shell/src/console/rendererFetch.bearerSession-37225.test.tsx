// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The renderer packages' same-server requests ride the host's authenticated
 * fetch (objectstack#37225): the share dialog (`@object-ui/components`) and the
 * chatbot hooks (`@object-ui/plugin-chatbot`) send through
 * `SchemaRendererProvider`'s `apiFetch`, which the console builds as
 * `createAuthenticatedFetch({ sameOriginOnly: true })` (`ConsoleShell`).
 *
 * The defect: each sent the bare global `fetch` with `credentials: 'include'`,
 * the session cookie and nothing else. A session held by its bearer token alone
 * (no cookie: a cross-site embed, a blocked third-party cookie) was answered as
 * anonymous: no share links, no agents, no models, no pending approvals, and an
 * in-chat approval refused. Against a server that refuses any request without
 * the bearer, mounted the way the console mounts them:
 *
 *   - with a token stored, each loads (or decides), and its request carries
 *     `Authorization: Bearer <token>` beside the cookie (`credentials: 'include'`),
 *     and a `401` reaches the console's session-ended check;
 *   - CONTROL, no token stored (a cookie session): the same requests go out
 *     cookie-only, as before.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { SchemaRendererProvider } from '@object-ui/react';
import { TokenStorage, createAuthenticatedFetch } from '@object-ui/auth';
import { sessionEndEvents } from '../../../auth/src/session-end-events';
import { ShareDialog } from '@object-ui/components';
import { useAgents, useAiModels, useHitlInChat, usePendingActions } from '@object-ui/plugin-chatbot';
import { __resetAgentsCatalog } from '../../../plugin-chatbot/src/useAgents';
import { resetAiModelsSession } from '../../../plugin-chatbot/src/useAiModels';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TOKEN = 'stored-session-token';
const AI = '/api/v1/ai';

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Sent = { path: string; method: string; credentials: RequestCredentials | undefined; authorization: string | null };
let sent: Sent[] = [];

function answer(path: string, method: string): Response {
  if (path === '/api/v1/share-links' && method === 'GET') {
    return reply({ links: [{ id: 'sl_1', token: 'tok_1', permission: 'view', audience: 'link_only', label: 'Board review link' }] });
  }
  if (path === '/api/v1/share-links' && method === 'POST') {
    return reply({ link: { id: 'sl_2', token: 'tok_2', permission: 'view', audience: 'link_only', label: 'New link' } });
  }
  if (path === '/api/v1/share-links/sl_1' && method === 'DELETE') return new Response(null, { status: 204 });
  if (path === `${AI}/agents`) return reply({ agents: [{ name: 'helper', label: 'Helper', active: true }] });
  if (path === `${AI}/models`) {
    return reply({ models: [{ id: 'm_fast', label: 'Fast' }, { id: 'm_deep', label: 'Deep' }], defaultModelId: 'm_fast' });
  }
  if (path === `${AI}/pending-actions` && method === 'GET') {
    return reply({ items: [{ id: 'pa_1', toolName: 'delete_record', status: 'pending' }], total: 1 });
  }
  if (path === `${AI}/pending-actions/pa_1/approve` && method === 'POST') {
    return reply({ id: 'pa_1', status: 'executed', result: { ok: true } });
  }
  return reply({ error: { code: 'NOT_FOUND', message: `no route ${method} ${path}` } }, 404);
}

/** A server that answers only the bearer: no cookie rides in a unit test, so a request without it is refused. */
function bearerOnlyServer(input: RequestInfo | URL, init?: RequestInit): Response {
  const path = new URL(String(input instanceof Request ? input.url : input), 'http://console.test').pathname;
  const method = (init?.method ?? 'GET').toUpperCase();
  const authorization = new Headers(init?.headers).get('Authorization');
  sent.push({ path, method, credentials: init?.credentials, authorization });
  if (authorization !== `Bearer ${TOKEN}`) {
    return reply({ error: { code: 'UNAUTHENTICATED', message: 'Authentication is required to access this endpoint.' } }, 401);
  }
  return answer(path, method);
}

/** The console's composition: the renderers' `apiFetch` is the authenticated fetch (`ConsoleShell`). */
const hostFetch = createAuthenticatedFetch({ sameOriginOnly: true });
const wrapper = ({ children }: { children: ReactNode }) => (
  <SchemaRendererProvider dataSource={null} apiFetch={hostFetch}>
    {children}
  </SchemaRendererProvider>
);

const withBearer = { credentials: 'include', authorization: `Bearer ${TOKEN}` } as const;
const cookieOnly = { credentials: 'include', authorization: null } as const;

let sessionEnds = 0;
let unsubscribe: () => void = () => {};

beforeEach(() => {
  sent = [];
  sessionEnds = 0;
  unsubscribe = sessionEndEvents.subscribe(() => {
    sessionEnds += 1;
  });
  __resetAgentsCatalog();
  resetAiModelsSession();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => bearerOnlyServer(input, init)));
});

afterEach(() => {
  cleanup();
  unsubscribe();
  __resetAgentsCatalog();
  resetAiModelsSession();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  TokenStorage.clear();
});

describe('the share dialog (components) under a bearer-only session', () => {
  const dialog = () =>
    render(
      <ShareDialog open onOpenChange={() => {}} objectName="ai_conversations" recordId="c1" apiBase="/api" />,
      { wrapper },
    );

  it("lists the record's links, sending the stored bearer beside the cookie", async () => {
    TokenStorage.set(TOKEN);
    dialog();
    expect(await screen.findByText('Board review link')).toBeTruthy();
    expect(sent).toEqual([{ path: '/api/v1/share-links', method: 'GET', ...withBearer }]);
  });

  it('CONTROL: with no token stored the read goes out cookie-only, and its 401 reaches the session-ended check', async () => {
    dialog();
    expect(await screen.findByTestId('share-dialog-error')).toBeTruthy();
    expect(sent).toEqual([{ path: '/api/v1/share-links', method: 'GET', ...cookieOnly }]);
    expect(sessionEnds).toBe(1);
  });
});

describe('the chatbot hooks (plugin-chatbot) under a bearer-only session', () => {
  it('useAgents loads the agent catalog with the stored bearer', async () => {
    TokenStorage.set(TOKEN);
    const { result } = renderHook(() => useAgents({ apiBase: AI }), { wrapper });
    await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['helper']));
    expect(sent).toEqual([{ path: `${AI}/agents`, method: 'GET', ...withBearer }]);
  });

  it('useAiModels loads the model allowlist with the stored bearer', async () => {
    TokenStorage.set(TOKEN);
    const { result } = renderHook(() => useAiModels({ apiBase: AI }), { wrapper });
    await waitFor(() => expect(result.current.models.map((m) => m.id)).toEqual(['m_fast', 'm_deep']));
    expect(sent).toEqual([{ path: `${AI}/models`, method: 'GET', ...withBearer }]);
  });

  it('usePendingActions lists and approves with the stored bearer', async () => {
    TokenStorage.set(TOKEN);
    const { result } = renderHook(() => usePendingActions({ apiBase: AI, pollInterval: 0 }), { wrapper });
    await waitFor(() => expect(result.current.items.map((row) => row.id)).toEqual(['pa_1']));
    await act(async () => {
      await result.current.approve('pa_1');
    });
    expect(sent.slice(0, 2)).toEqual([
      { path: `${AI}/pending-actions`, method: 'GET', ...withBearer },
      { path: `${AI}/pending-actions/pa_1/approve`, method: 'POST', ...withBearer },
    ]);
    expect(sent.every((request) => request.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('useHitlInChat reads the card’s row and sends the in-chat approval with the stored bearer', async () => {
    TokenStorage.set(TOKEN);
    const messages = [
      {
        id: 'm1',
        role: 'assistant' as const,
        content: '',
        toolInvocations: [
          { toolCallId: 'call_1', toolName: 'delete_record', pendingActionId: 'pa_1', state: 'approval-requested' as const },
        ],
      },
    ];
    const { result } = renderHook(() => useHitlInChat({ messages: messages as never, apiBase: AI }), { wrapper });
    await act(async () => {
      await result.current.decide('call_1', true);
    });
    // The awaiting card's row read (objectstack#38250) rides the same channel.
    expect(sent).toEqual([
      { path: `${AI}/pending-actions/pa_1`, method: 'GET', ...withBearer },
      { path: `${AI}/pending-actions/pa_1/approve`, method: 'POST', ...withBearer },
    ]);
    expect(result.current.decisions.call_1?.state).not.toBe('error');
  });

  it('CONTROL: with no token stored the agent read goes out cookie-only, refused as before', async () => {
    const { result } = renderHook(() => useAgents({ apiBase: AI }), { wrapper });
    await waitFor(() => expect(result.current.error).toBeDefined());
    expect(sent).toEqual([{ path: `${AI}/agents`, method: 'GET', ...cookieOnly }]);
    expect(sessionEnds).toBe(1);
  });
});

/**
 * Split origin: the console built with `VITE_SERVER_URL` on another origin than
 * the page (happy-dom's `http://localhost:3000`). The console's composition
 * passes the configured server's origin as `trustedOrigin`, read once when
 * `configuredServerOrigin` loads, so each case reloads that module under the
 * build env it names.
 */
describe('split origin: the server configured on another origin than the console', () => {
  const SERVER = 'https://api.example.com';

  type SentTo = { origin: string; method: string; path: string; authorization: string | null };
  let sentTo: SentTo[] = [];

  /**
   * The configured server answers only the bearer; any other host answers
   * whatever it is sent, so every flow runs to its end and each of its requests
   * can be read.
   */
  function splitOriginServer(input: RequestInfo | URL, init?: RequestInit): Response {
    const url = new URL(String(input instanceof Request ? input.url : input), 'http://localhost:3000');
    const method = (init?.method ?? 'GET').toUpperCase();
    const authorization = new Headers(init?.headers).get('Authorization');
    sentTo.push({ origin: url.origin, method, path: url.pathname, authorization });
    if (url.origin === SERVER && authorization !== `Bearer ${TOKEN}`) {
      return reply({ error: { code: 'UNAUTHENTICATED', message: 'Authentication is required to access this endpoint.' } }, 401);
    }
    return answer(url.pathname, method);
  }

  beforeEach(() => {
    sentTo = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => splitOriginServer(input, init)));
  });

  type Wrap = (props: { children: ReactNode }) => ReactNode;

  /** The console's host fetch, as a build with `env` composes it. */
  async function consoleBuiltWith(env: Record<string, string>) {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    vi.resetModules();
    const { CONFIGURED_SERVER_ORIGIN } = await import('./configuredServerOrigin');
    const hostFetch = createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin: CONFIGURED_SERVER_ORIGIN });
    const wrap: Wrap = ({ children }) => (
      <SchemaRendererProvider dataSource={null} apiFetch={hostFetch}>
        {children}
      </SchemaRendererProvider>
    );
    return { trustedOrigin: CONFIGURED_SERVER_ORIGIN, wrap };
  }

  const sawRequest = (method: string, pathname: string) =>
    waitFor(() => expect(sentTo.some((r) => r.method === method && r.path === pathname)).toBe(true));

  /** The share dialog's three requests: list, revoke, create. */
  async function driveShareDialog(apiBase: string, wrap: Wrap) {
    render(<ShareDialog open onOpenChange={() => {}} objectName="ai_conversations" recordId="c1" apiBase={apiBase} />, {
      wrapper: wrap,
    });
    await screen.findByText('Board review link');
    fireEvent.click(screen.getByTestId('share-link-revoke'));
    await sawRequest('DELETE', '/api/v1/share-links/sl_1');
    fireEvent.click(screen.getByTestId('share-create'));
    await sawRequest('POST', '/api/v1/share-links');
    cleanup();
  }

  /** The chatbot hooks' requests: agents, models, pending list and approve, in-chat approve. */
  async function driveAiCalls(aiBase: string, wrap: Wrap) {
    const agents = renderHook(() => useAgents({ apiBase: aiBase }), { wrapper: wrap });
    await waitFor(() => expect(agents.result.current.agents.map((a) => a.name)).toEqual(['helper']));
    const models = renderHook(() => useAiModels({ apiBase: aiBase }), { wrapper: wrap });
    await waitFor(() => expect(models.result.current.models.map((m) => m.id)).toEqual(['m_fast', 'm_deep']));
    const pending = renderHook(() => usePendingActions({ apiBase: aiBase, pollInterval: 0 }), { wrapper: wrap });
    await waitFor(() => expect(pending.result.current.items.map((row) => row.id)).toEqual(['pa_1']));
    await act(async () => {
      await pending.result.current.approve('pa_1');
    });
    const messages = [
      {
        id: 'm1',
        role: 'assistant' as const,
        content: '',
        toolInvocations: [
          { toolCallId: 'call_1', toolName: 'delete_record', pendingActionId: 'pa_1', state: 'approval-requested' as const },
        ],
      },
    ];
    const hitl = renderHook(() => useHitlInChat({ messages: messages as never, apiBase: aiBase }), { wrapper: wrap });
    await act(async () => {
      await hitl.result.current.decide('call_1', true);
    });
    cleanup();
  }

  /** The requests each flow must have sent; a flow may send more (a refresh, a read before a decision). */
  const SHARE_REQUESTS = [
    ['GET', '/api/v1/share-links'],
    ['DELETE', '/api/v1/share-links/sl_1'],
    ['POST', '/api/v1/share-links'],
  ] as const;
  const AI_REQUESTS = [
    ['GET', `${AI}/agents`],
    ['GET', `${AI}/models`],
    ['GET', `${AI}/pending-actions`],
    ['POST', `${AI}/pending-actions/pa_1/approve`],
    ['GET', `${AI}/pending-actions/pa_1`],
  ] as const;
  const isShare = (r: SentTo) => r.path.startsWith('/api/v1/share-links');

  /**
   * Every request matching `which` went to `origin` carrying `authorization`,
   * and each of `required` was among them.
   */
  function expectSent(
    which: (r: SentTo) => boolean,
    origin: string,
    authorization: string | null,
    required: ReadonlyArray<readonly [string, string]>,
  ) {
    const rows = sentTo.filter(which);
    expect(rows.filter((r) => r.origin !== origin || r.authorization !== authorization)).toEqual([]);
    const missing = required.filter(([method, pathname]) => !rows.some((r) => r.method === method && r.path === pathname));
    expect(missing).toEqual([]);
  }

  it('the seven calls carry the bearer to the configured server origin, and go nowhere else', async () => {
    TokenStorage.set(TOKEN);
    const built = await consoleBuiltWith({ VITE_SERVER_URL: `${SERVER}/` });
    expect(built.trustedOrigin).toBe(SERVER);
    // With no separate AI base configured, the AI base is the server URL's `/api/v1/ai`.
    await driveShareDialog(`${SERVER}/api`, built.wrap);
    await driveAiCalls(`${SERVER}${AI}`, built.wrap);
    expectSent(() => true, SERVER, `Bearer ${TOKEN}`, [...SHARE_REQUESTS, ...AI_REQUESTS]);
    expect(sessionEnds).toBe(0);
  });

  it.each([
    ['another domain', 'https://other.test'],
    ['the same host on another port', 'https://api.example.com:8443'],
    ['the same host on another scheme', 'http://api.example.com'],
    ['a host that has the server host as a prefix', 'https://api.example.com.other.test'],
    ['a host that has the server host as a suffix', 'https://otherapi.example.com'],
  ])('the same calls send no bearer to %s', async (_label, elsewhere) => {
    TokenStorage.set(TOKEN);
    const built = await consoleBuiltWith({ VITE_SERVER_URL: SERVER });
    await driveShareDialog(`${elsewhere}/api`, built.wrap);
    await driveAiCalls(`${elsewhere}${AI}`, built.wrap);
    expectSent(() => true, elsewhere, null, [...SHARE_REQUESTS, ...AI_REQUESTS]);
  });

  it('a separately configured AI origin gets no bearer, while the server origin keeps it', async () => {
    TokenStorage.set(TOKEN);
    const AI_ORIGIN = 'https://ai.example.com';
    const built = await consoleBuiltWith({ VITE_SERVER_URL: SERVER, VITE_AI_BASE_URL: `${AI_ORIGIN}${AI}` });
    expect(built.trustedOrigin).toBe(SERVER);
    await driveShareDialog(`${SERVER}/api`, built.wrap);
    await driveAiCalls(`${AI_ORIGIN}${AI}`, built.wrap);
    expectSent(isShare, SERVER, `Bearer ${TOKEN}`, SHARE_REQUESTS);
    expectSent((r) => !isShare(r), AI_ORIGIN, null, AI_REQUESTS);
  });

  it.each([
    ['no server URL', ''],
    ['a relative server URL', '/backend'],
    ['a server URL that does not parse', 'https://api.example.com:99999'],
    ['a server URL on another scheme than http(s)', 'ftp://api.example.com'],
  ])('CONTROL: with %s configured, the server origin gets no bearer (the page origin alone is trusted)', async (_label, value) => {
    TokenStorage.set(TOKEN);
    const built = await consoleBuiltWith({ VITE_SERVER_URL: value });
    expect(built.trustedOrigin).toBeUndefined();
    const agents = renderHook(() => useAgents({ apiBase: `${SERVER}${AI}` }), { wrapper: built.wrap });
    await waitFor(() => expect(agents.result.current.error).toBeDefined());
    expectSent(() => true, SERVER, null, [['GET', `${AI}/agents`]]);
  });
});

/**
 * Every `sameOriginOnly` builder in app-shell hands the configured server's
 * origin as its `trustedOrigin`, read off its source.
 */
describe('the sameOriginOnly builders pass the configured server origin', () => {
  const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const BUILDERS = [
    'console/ConsoleShell.tsx',
    'hooks/useConsoleActionRuntime.tsx',
    'layout/ContextSelectors.tsx',
    'views/personalViews.ts',
  ];

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
    });
  }

  /** The option objects of every `createAuthenticatedFetch({ … })` call naming `sameOriginOnly`. */
  function sameOriginOnlyOptions(text: string): string[] {
    return [...text.matchAll(/createAuthenticatedFetch\(\s*\{([^}]*)\}\s*\)/g)]
      .map((m) => m[1])
      .filter((options) => /sameOriginOnly\s*:/.test(options));
  }

  it('each named builder builds with trustedOrigin: CONFIGURED_SERVER_ORIGIN', () => {
    for (const file of BUILDERS) {
      const options = sameOriginOnlyOptions(readFileSync(path.join(SRC, file), 'utf8'));
      expect(options.length, file).toBeGreaterThan(0);
      for (const option of options) expect(option, file).toMatch(/trustedOrigin\s*:\s*CONFIGURED_SERVER_ORIGIN\b/);
    }
  });

  it('no other sameOriginOnly builder in app-shell leaves it out', () => {
    const missing = sourceFiles(SRC).filter((file) =>
      sameOriginOnlyOptions(readFileSync(file, 'utf8')).some(
        (option) => !/trustedOrigin\s*:\s*CONFIGURED_SERVER_ORIGIN\b/.test(option),
      ),
    );
    expect(missing.map((file) => path.relative(SRC, file))).toEqual([]);
  });
});
