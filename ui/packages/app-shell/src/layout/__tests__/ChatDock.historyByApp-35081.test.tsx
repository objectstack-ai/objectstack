// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35081 — the drawer's conversation history follows the app
 * (objectstack#35014 item 4, with service-ai recording each conversation's app):
 *
 * - in an app, the history lists the conversations started in that app (the
 *   list route's `packageId` filter), with an 「All」 switch to every one;
 * - with no app in view (Home, a built-in app) it lists every conversation and
 *   draws no switch;
 * - a row started in another app moves the console to that app first, and the
 *   conversation opens there; a row of the app in view opens in place;
 * - a new conversation sends the app it starts in at create.
 *
 * ## Real subjects
 *
 * The console host (`useConsoleChatDock`) with its REAL default body, the REAL
 * `ConversationsSidebar` and `useConversationList`, the REAL `ChatPane` and
 * `useChatConversation`, under a router whose address decides the app in view.
 * The stand-ins are those of `ChatDock.appBinding-10926.test.tsx` (the agent
 * catalog, the metadata apps list, the chat transport, `ChatbotEnhanced`), and
 * the conversation API is a `fetch` stub that filters its list by `packageId`
 * as service-ai does. Its own file because that harness replaces the history
 * list with a stub for every one of its pins.
 */

// The chat surfaces reach these through the console chrome, which loads them
// lazily: pay their first load at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import React from 'react';

interface ChatOptions {
  conversationId?: string;
}

const state = {
  agents: [] as Array<{ name: string; label: string }>,
  chat: undefined as ChatOptions | undefined,
};

vi.mock('@object-ui/plugin-chatbot', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useAiModels: () => ({ models: [], defaultModelId: undefined }),
    useHitlInChat: () => ({ decide: vi.fn(), decisions: {} }),
    useObjectChat: (options: ChatOptions) => {
      state.chat = options;
      return {
        messages: [],
        isLoading: false,
        error: undefined,
        sendMessage: vi.fn(),
        stop: vi.fn(),
        reload: vi.fn(),
        clear: vi.fn(),
        setMessages: vi.fn(),
      };
    },
    ChatbotEnhanced: (props: { headerSlot?: React.ReactNode; onSendMessage?: (text: string) => void }) => (
      <div data-testid="pane">
        {props.headerSlot}
        <button data-testid="pane-send" onClick={() => props.onSendMessage?.('first message')}>
          send
        </button>
      </div>
    ),
  };
});
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({ agents: state.agents, isLoading: false, error: undefined, refetch: vi.fn() }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));

const APPS = [
  { name: 'crm_app', label: 'Customer Desk', _packageId: 'app.crm' },
  { name: 'notes_app', label: 'Meeting Notes', _packageId: 'app.notes' },
  { name: 'setup', label: 'Setup', _packageId: 'com.objectstack.setup' },
];
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: APPS }),
}));
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));
vi.mock('../AiUsageIndicator', () => ({ AiUsageIndicator: () => null }));

import { I18nProvider } from '@object-ui/i18n';
// The dock body is a `lazy()` chunk carrying the whole chat UI. Loaded at module
// scope, so no test's wait spends its budget on the first cold import.
import '../ChatDockConversation';
import { DOCK_EXPANDED_STORAGE_KEY } from '../chatDockState';
import { DOCK_TARGET_STORAGE_KEY } from '../chatDockTarget';
import { useConsoleChatDock } from '../useConsoleChatDock';

window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const API = '/api/v1/ai';

/** The caller's conversations, each with the app service-ai recorded for it (or none). */
const ROWS = [
  { id: 'crm-1', title: 'Open deals', agentId: 'ask', packageId: 'app.crm', updatedAt: new Date().toISOString() },
  { id: 'notes-1', title: 'Action items', agentId: 'ask', packageId: 'app.notes', updatedAt: new Date(Date.now() - 1000).toISOString() },
  { id: 'home-1', title: 'General question', agentId: 'ask', updatedAt: new Date(Date.now() - 2000).toISOString() },
];

let lists: URL[];
let creates: Array<Record<string, unknown>>;

function installFetch(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), 'http://console.test');
      const method = init?.method ?? 'GET';
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.pathname === `${API}/conversations` && method === 'POST') {
        creates.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return json({ id: `conv-minted-${creates.length}`, messages: [] }, 201);
      }
      if (url.pathname === `${API}/conversations` && method === 'GET') {
        lists.push(url);
        // service-ai's list: `packageId` names one app's conversations; absent, every one.
        const app = url.searchParams.get('packageId');
        return json({ conversations: ROWS.filter((row) => !app || row.packageId === app), hasMore: false });
      }
      const one = url.pathname.match(/\/conversations\/([^/]+)$/);
      if (one && method === 'GET') {
        const row = ROWS.find((r) => r.id === decodeURIComponent(one[1]));
        return row ? json({ ...row, messages: [] }) : json({}, 404);
      }
      return json({ success: true, data: [] });
    }),
  );
}

/** The console's host, in the app the address names (`/apps/SEGMENT`); none at `/home`. */
function DockHost() {
  const location = useLocation();
  const segment = location.pathname.match(/^\/apps\/([^/]+)/)?.[1];
  const app = segment
    ? APPS.find((a) => a._packageId === decodeURIComponent(segment) || a.name === segment)
    : undefined;
  const dock = useConsoleChatDock({ enabled: true, userId: 'u1', appPackageId: app?._packageId });
  return (
    <>
      <span data-testid="location">{location.pathname}</span>
      {dock.rail}
    </>
  );
}

function renderConsole(path: string): void {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter initialEntries={[path]}>
        <DockHost />
      </MemoryRouter>
    </I18nProvider>,
  );
}

async function openHistory(): Promise<void> {
  fireEvent.click(await screen.findByTestId('chat-dock-history-toggle'));
  await screen.findByTestId('ai-conversations-sidebar');
}

function listedIds(): string[] {
  return screen
    .queryAllByTestId(/^ai-conversation-row-/)
    .map((row) => row.getAttribute('data-testid')!.replace('ai-conversation-row-', ''));
}

const lastList = () => lists[lists.length - 1];

beforeEach(() => {
  state.agents = [{ name: 'ask', label: 'Ask' }];
  state.chat = undefined;
  lists = [];
  creates = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.sessionStorage.setItem(DOCK_EXPANDED_STORAGE_KEY, '1');
  installFetch();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the drawer history lists the app's conversations, with an All switch (objectstack#35081)", () => {
  it("in an app, the history lists that app's conversations by default", async () => {
    renderConsole('/apps/app.crm');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1']));
    expect(lastList().searchParams.get('packageId')).toBe('app.crm');
    expect(screen.getByTestId('ai-conversations-scope-app')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('ai-conversations-scope-all')).toHaveAttribute('aria-pressed', 'false');
  });

  it('All lists every conversation, and This app goes back to the app\'s own', async () => {
    renderConsole('/apps/app.crm');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1']));

    fireEvent.click(screen.getByTestId('ai-conversations-scope-all'));
    await waitFor(() => expect(listedIds()).toEqual(['crm-1', 'notes-1', 'home-1']));
    expect(lastList().searchParams.has('packageId')).toBe(false);
    expect(screen.getByTestId('ai-conversations-scope-all')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('ai-conversations-scope-app'));
    await waitFor(() => expect(listedIds()).toEqual(['crm-1']));
    expect(lastList().searchParams.get('packageId')).toBe('app.crm');
  });

  it('with no app in view (Home, the built-in Setup app) the list holds every conversation and draws no switch', async () => {
    renderConsole('/home');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1', 'notes-1', 'home-1']));
    expect(lastList().searchParams.has('packageId')).toBe(false);
    expect(screen.queryByTestId('ai-conversations-scope')).toBeNull();
    cleanup();

    renderConsole('/apps/setup');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1', 'notes-1', 'home-1']));
    expect(lastList().searchParams.has('packageId')).toBe(false);
    expect(screen.queryByTestId('ai-conversations-scope')).toBeNull();
  });

  it('a row started in another app moves the console to that app first, and the conversation opens there', async () => {
    renderConsole('/apps/app.crm');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1']));
    fireEvent.click(screen.getByTestId('ai-conversations-scope-all'));
    await waitFor(() => expect(listedIds()).toContain('notes-1'));

    fireEvent.click(screen.getByTestId('ai-conversation-select-notes-1'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/apps/app.notes'));
    await waitFor(() => expect(state.chat?.conversationId).toBe('notes-1'), { timeout: 4000 });
    // Placed in the app it moved to, so that app shows it.
    expect(JSON.parse(window.sessionStorage.getItem(DOCK_TARGET_STORAGE_KEY) ?? 'null')).toMatchObject({
      conversationId: 'notes-1',
      app: 'app.notes',
    });
    expect(screen.queryByTestId('chat-dock-history')).toBeNull();
  });

  it('from Home, a row started in an app moves the console into that app first', async () => {
    renderConsole('/home');
    await openHistory();
    await waitFor(() => expect(listedIds()).toContain('crm-1'));
    fireEvent.click(screen.getByTestId('ai-conversation-select-crm-1'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/apps/app.crm'));
    await waitFor(() => expect(state.chat?.conversationId).toBe('crm-1'), { timeout: 4000 });
  });

  it("a row of the app in view, or with no app, opens in place", async () => {
    renderConsole('/apps/app.crm');
    await openHistory();
    await waitFor(() => expect(listedIds()).toEqual(['crm-1']));
    fireEvent.click(screen.getByTestId('ai-conversation-select-crm-1'));
    await waitFor(() => expect(state.chat?.conversationId).toBe('crm-1'), { timeout: 4000 });
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/app.crm');

    await openHistory();
    fireEvent.click(screen.getByTestId('ai-conversations-scope-all'));
    await waitFor(() => expect(listedIds()).toContain('home-1'));
    fireEvent.click(screen.getByTestId('ai-conversation-select-home-1'));
    await waitFor(() => expect(state.chat?.conversationId).toBe('home-1'), { timeout: 4000 });
    expect(screen.getByTestId('location')).toHaveTextContent('/apps/app.crm');
  });

  it('a new conversation sends the app it starts in at create, and none outside an authorable app', async () => {
    renderConsole('/apps/app.crm');
    fireEvent.click(await screen.findByTestId('pane-send'));
    await waitFor(() => expect(creates).toHaveLength(1));
    // The create also names the agent the turn runs on (the ask agent here).
    expect(creates[0]).toEqual({ packageId: 'app.crm', agentId: 'ask' });
    cleanup();
    window.localStorage.clear();

    renderConsole('/apps/setup');
    fireEvent.click(await screen.findByTestId('pane-send'));
    await waitFor(() => expect(creates).toHaveLength(2));
    expect(creates[1]).toEqual({ agentId: 'ask' });
  });
});
