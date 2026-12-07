// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#38454 — `ChatDockConversation`'s host props (the app's
 * `ai:chat` page passes them) leave the drawer as it was when none is passed:
 * the drawer's own key with a create that records no metadata, every history
 * row, the target's agent, the pane with its agent row and the shared empty
 * conversation for a fresh target.
 *
 * ## Real subjects
 *
 * The real `ChatDockConversation`, `ConversationsSidebar`,
 * `useChatConversation` and `useConversationList` over a `fetch` stub.
 * Stand-ins: the agent catalog, the signed-in user, and `ChatPane` (it
 * records the props it is mounted with and replays a held first message).
 */

// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({
    agents: [
      { name: 'ask', label: 'Ask' },
      { name: 'build', label: 'Build' },
    ],
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
}));
vi.mock('../../console/ai/AiChatPage', () => ({
  ChatPane: (props: {
    activeAgent?: string;
    conversationId?: string;
    hideHeader?: boolean;
    emptyConversation?: unknown;
    openLinksInNewTab?: boolean;
    pendingFirstMessageRef: { current: { content: string; files?: File[] } | null };
    pendingSignal?: number;
    ensureConversation?: () => unknown;
  }) => (
    <div
      data-testid="chat-pane"
      data-agent={props.activeAgent ?? ''}
      data-conversation={props.conversationId ?? ''}
      data-hide-header={String(Boolean(props.hideHeader))}
      data-empty-conversation={String(props.emptyConversation !== undefined)}
      data-new-tab={String(props.openLinksInNewTab)}
      data-held={props.pendingFirstMessageRef.current?.content ?? ''}
      data-held-files={(props.pendingFirstMessageRef.current?.files ?? []).map((f) => f.name).join(',')}
      data-signal={String(props.pendingSignal ?? 0)}
    >
      <button type="button" data-testid="pane-send" onClick={() => void props.ensureConversation?.()} />
    </div>
  ),
}));

import { ChatDockConversation } from '../ChatDockConversation';
import type { ChatDockHandoff, ChatDockTarget } from '../chatDockTarget';

const API = '/api/v1/ai';
const ROWS = [
  { id: 'p1', title: 'Page thread', agentId: 'ask', updatedAt: '2026-11-26T10:00:00Z', metadata: { activePackageId: 'com.acme' } },
  { id: 'o1', title: 'Other app thread', agentId: 'ask', updatedAt: '2026-11-26T09:00:00Z', metadata: { activePackageId: 'com.other' } },
  { id: 'd1', title: 'Drawer thread', agentId: 'ask', updatedAt: '2026-11-26T08:00:00Z' },
];
let createBodies: unknown[];

beforeEach(() => {
  localStorage.clear();
  createBodies = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const json = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (url.startsWith(`${API}/conversations?`) && method === 'GET') return json({ conversations: ROWS, hasMore: false });
      if (url === `${API}/conversations` && method === 'POST') {
        createBodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
        return json({ id: 'conv-new', messages: [] });
      }
      if (/\/conversations\/[^/?]+$/.test(url) && method === 'GET') return json({ messages: [] });
      return json({ success: true, data: [] });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderDrawer(target: ChatDockTarget | undefined) {
  render(
    <MemoryRouter initialEntries={['/apps/crm_app']}>
      <ChatDockConversation userId="u1" apiBase={API} presentation="full" target={target} onTargetChange={vi.fn()} />
    </MemoryRouter>,
  );
}

const listed = () =>
  Array.from(document.querySelectorAll('[data-testid^="ai-conversation-row-"]')).map((el) =>
    el.getAttribute('data-testid')!.replace('ai-conversation-row-', ''),
  );

describe('ChatDockConversation with no host props is the drawer, unchanged (objectstack#38454)', () => {
  it('runs the target\'s agent, with its agent row and the shared empty conversation', async () => {
    renderDrawer({ agent: 'build', fresh: true });
    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-agent', 'build');
    expect(pane).toHaveAttribute('data-hide-header', 'false');
    expect(pane).toHaveAttribute('data-empty-conversation', 'true');
  });

  it('lists every row of the agent, whatever app or surface started it', async () => {
    renderDrawer({ agent: 'ask', fresh: true });
    await waitFor(() => expect(listed().sort()).toEqual(['d1', 'o1', 'p1']));
  });

  it('a fresh target shows the pane, and its first send creates on the drawer key with no metadata', async () => {
    renderDrawer({ agent: 'ask', fresh: true });
    fireEvent.click(await screen.findByTestId('pane-send'));
    await waitFor(() => expect(createBodies).toHaveLength(1));
    const body = createBodies[0] as { metadata?: unknown } | undefined;
    expect(body?.metadata).toBeUndefined();
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'conv-new'));
    // The drawer's own key: the product alone (ui ADR-0057 A2).
    const keys = Object.keys(localStorage).filter((k) => localStorage.getItem(k) === 'conv-new');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/:u1:ask$/);
  });
});

describe('ChatDockConversation pinnedAgent (objectstack#38454)', () => {
  function renderPinned(target: ChatDockTarget, pinnedAgent = 'ask') {
    const onTargetChange = vi.fn();
    render(
      <MemoryRouter initialEntries={['/apps/crm_app']}>
        <ChatDockConversation
          userId="u1"
          apiBase={API}
          presentation="full"
          pinnedAgent={pinnedAgent}
          target={target}
          onTargetChange={onTargetChange}
        />
      </MemoryRouter>,
    );
    return { onTargetChange };
  }

  it('runs the pinned agent whatever the target names, with no agent switcher row', async () => {
    renderPinned({ agent: 'build', fresh: true });
    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-agent', 'ask');
    expect(pane).toHaveAttribute('data-hide-header', 'true');
  });

  it('never reads a pin the catalog does not serve as a bare conversation id', async () => {
    const { onTargetChange } = renderPinned({ fresh: true }, 'unserved_agent');
    expect(await screen.findByTestId('chat-pane')).toHaveAttribute('data-agent', 'ask');
    await waitFor(() => expect(listed().length).toBeGreaterThan(0));
    const reads = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.map((c) => String(c[0]));
    expect(reads.filter((url) => url.endsWith('/conversations/unserved_agent'))).toEqual([]);
    expect(onTargetChange).not.toHaveBeenCalled();
  });
});

describe('ChatDockConversation openLinksInNewTab (objectstack#38463)', () => {
  it('the drawer passes none: the pane keeps same-tab links (ui ADR-0057 A3)', async () => {
    renderDrawer({ agent: 'ask', fresh: true });
    expect(await screen.findByTestId('chat-pane')).toHaveAttribute('data-new-tab', 'undefined');
  });

  it('a host that passes it hands it to the pane', async () => {
    render(
      <MemoryRouter initialEntries={['/apps/crm_app']}>
        <ChatDockConversation
          userId="u1"
          apiBase={API}
          presentation="full"
          target={{ agent: 'ask', fresh: true }}
          onTargetChange={vi.fn()}
          openLinksInNewTab
        />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('chat-pane')).toHaveAttribute('data-new-tab', 'true');
  });
});

describe('ChatDockConversation handoff: a question asked outside the drawer (objectstack#39878)', () => {
  const handoff = (seq: number, handoffPrompt: string): ChatDockHandoff => ({ seq, state: { handoffPrompt } });
  function renderWithHandoff(target: ChatDockTarget, held: ChatDockHandoff | undefined) {
    const ui = (h: ChatDockHandoff | undefined) => (
      <MemoryRouter initialEntries={['/apps/workbench']}>
        <ChatDockConversation userId="u1" apiBase={API} presentation="rail" target={target} onTargetChange={vi.fn()} handoff={h} />
      </MemoryRouter>
    );
    const view = render(ui(held));
    return { rerender: (h: ChatDockHandoff | undefined) => view.rerender(ui(h)) };
  }

  it("holds the prompt as the fresh thread's first message and signals the pane to send it", async () => {
    renderWithHandoff({ agent: 'ask', fresh: true }, handoff(1, '  Which deals close this month?  '));
    const pane = await screen.findByTestId('chat-pane');
    await waitFor(() => expect(pane).toHaveAttribute('data-held', 'Which deals close this month?'));
    expect(pane).toHaveAttribute('data-signal', '1');
    expect(pane).toHaveAttribute('data-agent', 'ask');
  });

  it('takes each seq once: the same handoff rendered again is not held again', async () => {
    const { rerender } = renderWithHandoff({ agent: 'ask', fresh: true }, handoff(1, 'First'));
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '1'));
    rerender(handoff(1, 'First'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '1');
    rerender(handoff(2, 'Second'));
    // Asked again before the conversation exists: joined, never replaced.
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '2'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-held', 'First\n\nSecond');
  });

  it('never puts the prompt into a thread that already exists', async () => {
    renderWithHandoff({ agent: 'ask', conversationId: 'd1' }, handoff(1, 'Not for this thread'));
    await screen.findByTestId('chat-pane');
    // The thread is read (so its id is in hand) before anything could be held.
    await waitFor(() =>
      expect((fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.some((c) => String(c[0]).endsWith('/conversations/d1'))).toBe(true),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-held', '');
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '0');
  });

  it('a blank prompt sends nothing', async () => {
    renderWithHandoff({ agent: 'ask', fresh: true }, handoff(1, '   '));
    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-held', '');
    expect(pane).toHaveAttribute('data-signal', '0');
  });
});

describe('ChatDockConversation handoff files: attached where the question was asked (objectstack#39878)', () => {
  const sheet = new File(['a,b'], 'deals.csv', { type: 'text/csv' });
  const photo = new File(['png'], 'receipt.png', { type: 'image/png' });
  function renderWithHandoff(held: ChatDockHandoff) {
    const ui = (h: ChatDockHandoff) => (
      <MemoryRouter initialEntries={['/apps/workbench']}>
        <ChatDockConversation
          userId="u1"
          apiBase={API}
          presentation="rail"
          target={{ agent: 'ask', fresh: true }}
          onTargetChange={vi.fn()}
          handoff={h}
        />
      </MemoryRouter>
    );
    const view = render(ui(held));
    return { rerender: (h: ChatDockHandoff) => view.rerender(ui(h)) };
  }

  it("holds the files with the prompt as the fresh thread's first message", async () => {
    renderWithHandoff({ seq: 1, state: { handoffPrompt: 'Summarise these', files: [sheet, photo] } });
    const pane = await screen.findByTestId('chat-pane');
    await waitFor(() => expect(pane).toHaveAttribute('data-signal', '1'));
    expect(pane).toHaveAttribute('data-held', 'Summarise these');
    expect(pane).toHaveAttribute('data-held-files', 'deals.csv,receipt.png');
  });

  it('asked again before the conversation exists: the words and the files are joined', async () => {
    const { rerender } = renderWithHandoff({ seq: 1, state: { handoffPrompt: 'First', files: [sheet] } });
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '1'));
    rerender({ seq: 2, state: { handoffPrompt: 'Second', files: [photo] } });
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-signal', '2'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-held', 'First\n\nSecond');
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-held-files', 'deals.csv,receipt.png');
  });

  it('a prompt with no files holds no files', async () => {
    renderWithHandoff({ seq: 1, state: { handoffPrompt: 'Just words' } });
    const pane = await screen.findByTestId('chat-pane');
    await waitFor(() => expect(pane).toHaveAttribute('data-signal', '1'));
    expect(pane).toHaveAttribute('data-held-files', '');
  });
});

describe('ChatDockConversation scope: an ask thread outside any app reads 「范围：全部应用」 (objectstack#39878)', () => {
  function renderAt(props: { appPackageId?: string; agent?: string; hostScope?: { key: string } }) {
    render(
      <MemoryRouter initialEntries={['/apps/workbench']}>
        <ChatDockConversation
          userId="u1"
          apiBase={API}
          presentation="rail"
          appPackageId={props.appPackageId}
          hostScope={props.hostScope}
          target={{ agent: props.agent ?? 'ask', fresh: true }}
          onTargetChange={vi.fn()}
        />
      </MemoryRouter>,
    );
  }

  it('from the workbench (a built-in app) the ask thread says its scope is every app', async () => {
    renderAt({ appPackageId: 'com.objectstack.workbench' });
    await screen.findByTestId('chat-pane');
    expect(screen.getByTestId('chat-dock-scope')).toHaveTextContent('Scope: all apps');
  });

  it('with no app at all (Home) it says the same', async () => {
    renderAt({});
    await screen.findByTestId('chat-pane');
    expect(screen.getByTestId('chat-dock-scope')).toHaveTextContent('Scope: all apps');
  });

  it('inside a product app nothing is added: the page chip stays the only context', async () => {
    renderAt({ appPackageId: 'com.acme.crm' });
    await screen.findByTestId('chat-pane');
    expect(screen.queryByTestId('chat-dock-scope')).not.toBeInTheDocument();
  });

  it('a build thread, and a host with its own key, draw no all-apps scope', async () => {
    renderAt({ agent: 'build' });
    await screen.findByTestId('chat-pane');
    expect(screen.queryByTestId('chat-dock-scope')).not.toBeInTheDocument();
    cleanup();
    renderAt({ hostScope: { key: 'app:com.objectstack.workbench:ask' } });
    await screen.findByTestId('chat-pane');
    expect(screen.queryByTestId('chat-dock-scope')).not.toBeInTheDocument();
  });
});
