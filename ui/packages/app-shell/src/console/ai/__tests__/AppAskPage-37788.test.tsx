// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#37788 — an app's AI inquiry page (ui ADR-0057 Amendment A4).
 *
 * ## Real subjects
 *
 * The real `AppAskPage`, the real `useChatConversation` over a stubbed
 * `fetch` (so the create body and the `?c=` check are the wire's), the real
 * router, and the real registry entry. Stand-ins: the agent catalog and the
 * AI-surface gate (their answers are the input), the app metadata, and the
 * two heavy children — `ChatPane` (it records the props it is mounted with:
 * which agent, which package, which conversation, the held first message)
 * and `AiUnavailable` (the page's job is to render it, not what it draws).
 */

// The chat surfaces reach these through the console chrome, which loads them
// lazily: pay their first load at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@testing-library/jest-dom/vitest';
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AI_CHAT_COMPONENT_REF } from '@objectstack/spec/ui';

const PKG = 'com.acme.policy';

let surface = { enabled: true, isLoading: false, buildServed: true };
let agents: Array<{ name: string; label?: string }> = [{ name: 'ask' }, { name: 'build' }];
let apps: unknown[] = [];

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAgents: () => ({ agents, isLoading: false, error: undefined, refetch: () => {} }),
}));
vi.mock('../../../hooks/useAiSurface', () => ({ useAiSurfaceEnabled: () => surface }));
vi.mock('../../../providers/MetadataProvider', () => ({ useMetadata: () => ({ apps }) }));
vi.mock('../../../hooks/useHomePath', () => ({ useHomePath: () => '/home' }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../AiUnavailable', () => ({ AiUnavailable: () => <div data-testid="ai-unavailable" /> }));
vi.mock('../AiChatPage', () => ({
  ChatPane: (props: {
    activeAgent?: string;
    activeAppPackageId?: string;
    conversationId?: string;
    hideHeader?: boolean;
    openLinksInNewTab?: boolean;
    pendingFirstMessageRef: { current: { content: string } | null };
    ensureConversation?: () => unknown;
  }) => {
    // The real pane's replay: a held first message asks for its conversation.
    const held = React.useRef(props.pendingFirstMessageRef.current?.content ?? '');
    React.useEffect(() => {
      if (props.pendingFirstMessageRef.current && !props.conversationId) void props.ensureConversation?.();
    }, [props.conversationId, props.ensureConversation, props.pendingFirstMessageRef]);
    return (
      <div
        data-testid="chat-pane"
        data-agent={props.activeAgent ?? ''}
        data-package={props.activeAppPackageId ?? ''}
        data-conversation={props.conversationId ?? ''}
        data-hide-header={String(Boolean(props.hideHeader))}
        data-new-tab={String(props.openLinksInNewTab)}
        data-held={held.current}
        data-record-reader={String(Boolean(useRecordReader()))}
      />
    );
  },
}));

import { AppAskPage } from '../AppAskPage';
import { useRecordReader } from '../recordReader';
import { PHONE_BELOW_WIDTH } from '../../../hooks/usePhoneViewport';
import { getAppComponent } from '../../../services/componentRegistry';
import { FavoritesProvider, useFavorites, type FavoriteItem } from '../../../context/FavoritesProvider';
import { conversationFavoritePage } from '../../../layout/conversationFavorites';

function appWith(params?: Record<string, unknown>) {
  return {
    name: 'brightrule',
    _packageId: PKG,
    navigation: [
      { id: 'nav_ask', type: 'component', label: 'Ask', componentRef: AI_CHAT_COMPONENT_REF, ...(params ? { params } : {}) },
      { id: 'nav_policy', type: 'object', objectName: 'policy' },
    ],
  };
}

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function mount(entry = '/apps/brightrule/component/ai/chat') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/apps/:appName/component/ai/chat" element={<AppAskPage />} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>,
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let fetchMock: ReturnType<typeof vi.fn>;
const creates = () =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]).endsWith('/conversations') && (c[1] as RequestInit | undefined)?.method === 'POST',
  );

beforeEach(() => {
  localStorage.clear();
  surface = { enabled: true, isLoading: false, buildServed: true };
  agents = [{ name: 'ask' }, { name: 'build' }];
  apps = [appWith({ title: 'Ask about our policies', subtitle: 'Rules, forms and deadlines.', placeholder: 'Type a question', suggestions: ['How do I apply?', 'What is the deadline?'] })];
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AppAskPage (objectstack#37788)', () => {
  it('is the registry entry for ai:chat', async () => {
    await import('../../../services/builtinComponents');
    expect(getAppComponent(AI_CHAT_COMPONENT_REF)?.component).toBeDefined();
  });

  it('draws the copy the entry declares', () => {
    mount();
    expect(screen.getByTestId('empty-conversation-heading')).toHaveTextContent('Ask about our policies');
    expect(screen.getByTestId('empty-conversation-subtitle')).toHaveTextContent('Rules, forms and deadlines.');
    expect(screen.getByTestId('app-ask-input')).toHaveAttribute('placeholder', 'Type a question');
    expect(screen.getByTestId('app-ask-scope')).toHaveTextContent('Answers prefer this app');
    expect(screen.getByRole('button', { name: 'How do I apply?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'What is the deadline?' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-pane')).not.toBeInTheDocument();
  });

  it('falls back to the neutral copy for every key the entry omits', () => {
    apps = [appWith()];
    mount();
    // objectstack#37862 — with no declared title the home state greets by
    // the time of day (the seat's ruling on the claim); the subtitle keeps the
    // neutral platform line.
    expect(screen.getByTestId('empty-conversation-heading').textContent).toMatch(
      /^(Good morning|Good afternoon|Good evening|Working late)\.$/,
    );
    expect(screen.getByTestId('empty-conversation-subtitle')).toHaveTextContent(/Ask questions about your records/);
    expect(screen.getByTestId('app-ask-input')).toHaveAttribute('placeholder', 'Ask anything…');
    expect(screen.queryByTestId('empty-conversation-suggestions')).not.toBeInTheDocument();
  });

  it('never reads its copy from the URL', () => {
    mount('/apps/brightrule/component/ai/chat?title=Injected');
    expect(screen.getByTestId('empty-conversation-heading')).toHaveTextContent('Ask about our policies');
  });

  it('a suggestion asks it: the pane mounts on ask, bound to the package, and the create records the app', async () => {
    fetchMock.mockImplementation(async () =>
 jsonResponse({ id: 'conv-1', messages: [], metadata: { activePackageId: PKG } }));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How do I apply?' }));
    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-agent', 'ask');
    expect(pane).toHaveAttribute('data-package', PKG);
    expect(pane).toHaveAttribute('data-hide-header', 'true');
    expect(pane).toHaveAttribute('data-held', 'How do I apply?');
    await waitFor(() => expect(creates()).toHaveLength(1));
    // objectstack#35081 — and the app it was started in, the drawer history's per-app filter.
    expect(JSON.parse(String((creates()[0][1] as RequestInit).body))).toEqual({
      metadata: { activePackageId: PKG },
      packageId: PKG,
      // The agent the turn runs on, not the page's conversation key (`app:PKG:ask`).
      agentId: 'ask',
    });
    // The address names the conversation once it exists.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?c=conv-1'));
  });

  it('a maker gets ask here too, even with build served', async () => {
    fetchMock.mockImplementation(async () =>
 jsonResponse({ id: 'conv-1', messages: [] }));
    mount();
    fireEvent.change(screen.getByTestId('app-ask-input'), { target: { value: 'Count my policies' } });
    fireEvent.click(screen.getByTestId('app-ask-send'));
    expect(await screen.findByTestId('chat-pane')).toHaveAttribute('data-agent', 'ask');
  });

  it('a reload restores this app\'s conversation from ?c=', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ id: 'conv-9', messages: [{ id: 'm1', role: 'user', content: 'hi' }], metadata: { activePackageId: PKG } }),
    );
    mount('/apps/brightrule/component/ai/chat?c=conv-9');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'conv-9'));
    expect(screen.queryByTestId('app-ask-home')).not.toBeInTheDocument();
  });

  it('another app\'s conversation opens the home state and leaves the address', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ id: 'conv-x', messages: [{ id: 'm1', role: 'user', content: 'secret' }], metadata: { activePackageId: 'com.other' } }),
    );
    mount('/apps/brightrule/component/ai/chat?c=conv-x');
    expect(await screen.findByTestId('app-ask-home')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location')).not.toHaveTextContent('c=conv-x'));
    expect(screen.queryByTestId('chat-pane')).not.toBeInTheDocument();
  });

  it('a conversation that is not the caller\'s (403) opens the home state', async () => {
    fetchMock.mockImplementation(async () =>
 jsonResponse({ error: 'forbidden' }, 403));
    mount('/apps/brightrule/component/ai/chat?c=conv-other-user');
    expect(await screen.findByTestId('app-ask-home')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-pane')).not.toBeInTheDocument();
  });

  it('New conversation returns to the home state', async () => {
    fetchMock.mockImplementation(async () =>
 jsonResponse({ id: 'conv-1', messages: [], metadata: { activePackageId: PKG } }));
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How do I apply?' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?c=conv-1'));
    // objectstack#38454 — ＋ is the shared title bar's (`ChatTitleBarActions`).
    await act(async () => {
      fireEvent.click(screen.getByTestId('chat-dock-new'));
    });
    expect(await screen.findByTestId('app-ask-home')).toBeInTheDocument();
    expect(screen.getByTestId('location')).not.toHaveTextContent('c=');
  });

  it('renders the unavailable state where this person has no AI', () => {
    surface = { enabled: false, isLoading: false, buildServed: false };
    agents = [];
    mount();
    expect(screen.getByTestId('ai-unavailable')).toBeInTheDocument();
    expect(screen.queryByTestId('app-ask-home')).not.toBeInTheDocument();
  });
});

describe('AppAskPage recent conversations (objectstack#37790)', () => {
  const lists = () => fetchMock.mock.calls.filter((c) => String(c[0]).includes('/conversations?limit=50'));
  function serveList(rows: unknown[]) {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: rows, hasMore: false });
      const id = decodeURIComponent(url.split('/conversations/')[1] ?? '');
      const row = (rows as Array<{ id: string }>).find((r) => r.id === id);
      return row ? jsonResponse({ messages: [], ...row }) : jsonResponse({ error: 'not found' }, 404);
    });
  }
  const row = (id: string, title: string, updatedAt: string, metadata?: unknown) => ({
    id,
    title,
    createdAt: updatedAt,
    updatedAt,
    ...(metadata === undefined ? {} : { metadata }),
  });

  it('lists only this app\'s page conversations, newest first, at most five', async () => {
    serveList([
      row('p1', 'Leave policy', '2026-11-20T10:00:00Z', { activePackageId: PKG }),
      row('o1', 'Other app thread', '2026-11-26T10:00:00Z', { activePackageId: 'com.other' }),
      row('d1', 'Drawer thread', '2026-11-26T09:00:00Z'),
      row('s1', 'String metadata', '2026-11-26T08:00:00Z', JSON.stringify({ activePackageId: PKG })),
      ...[2, 3, 4, 5, 6].map((n) => row(`p${n}`, `Question ${n}`, `2026-11-2${n}T10:00:00Z`, { activePackageId: PKG })),
    ]);
    mount();
    const items = await screen.findAllByTestId('empty-conversation-recent-item');
    expect(items.map((i) => i.getAttribute('data-conversation'))).toEqual(['p6', 'p5', 'p4', 'p3', 'p2']);
    expect(screen.queryByText('Other app thread')).not.toBeInTheDocument();
    expect(screen.queryByText('Drawer thread')).not.toBeInTheDocument();
    expect(screen.queryByText('String metadata')).not.toBeInTheDocument();
    expect(items[0]).toHaveTextContent('Question 6');
    // objectstack#38454 — one read for this list, one for the history beside
    // it (`ConversationsSidebar`), as the drawer's full window reads them.
    expect(lists()).toHaveLength(2);
  });

  it('shows the empty state when this app has none', async () => {
    serveList([
      row('o1', 'Other app thread', '2026-11-26T10:00:00Z', { activePackageId: 'com.other' }),
      row('d1', 'Drawer thread', '2026-11-26T09:00:00Z'),
    ]);
    mount();
    expect(await screen.findByTestId('empty-conversation-recent-empty')).toHaveTextContent('Questions you ask here will appear here.');
    expect(screen.queryByTestId('empty-conversation-recent-item')).not.toBeInTheDocument();
  });

  it('draws nothing while the list fails, never an empty state', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ error: 'boom' }, 500));
    mount();
    // objectstack#38454 — this list and the history beside it each read once.
    await waitFor(() => expect(lists()).toHaveLength(2));
    await act(async () => {});
    expect(screen.queryByTestId('empty-conversation-recent')).not.toBeInTheDocument();
  });

  it('a click opens the conversation in the page through ?c=', async () => {
    serveList([row('p1', 'Leave policy', '2026-11-20T10:00:00Z', { activePackageId: PKG })]);
    mount();
    // objectstack#38454 — the history beside the home state lists it too; this
    // is the home state's own list.
    fireEvent.click(await within(await screen.findByTestId('empty-conversation-recent')).findByRole('button', { name: /Leave policy/ }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?c=p1'));
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    expect(screen.queryByTestId('app-ask-home')).not.toBeInTheDocument();
  });
});

describe('AppAskPage review follow-ups (objectstack#37908)', () => {
  const conversationGets = (id: string) =>
    fetchMock.mock.calls.filter((c) => String(c[0]).endsWith(`/conversations/${id}`) && !(c[1] as RequestInit | undefined)?.method);

  it('a check that fails keeps ?c= and offers a retry, which opens the conversation', async () => {
    let fail = true;
    fetchMock.mockImplementation(async (input: unknown) => {
      if (String(input).endsWith('/conversations/conv-9') && fail) return jsonResponse({ error: 'unavailable' }, 503);
      return jsonResponse({ id: 'conv-9', messages: [{ id: 'm1', role: 'user', content: 'hi' }], metadata: { activePackageId: PKG } });
    });
    mount('/apps/brightrule/component/ai/chat?c=conv-9');
    expect(await screen.findByTestId('app-ask-page-restore-failed')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?c=conv-9');
    expect(screen.queryByTestId('app-ask-home')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chat-pane')).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByTestId('app-ask-page-restore-retry'));
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'conv-9'));
  });

  it('a check the network drops is a failure too, never another app\'s conversation', async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError('Failed to fetch');
    });
    mount('/apps/brightrule/component/ai/chat?c=conv-9');
    expect(await screen.findByTestId('app-ask-page-restore-failed')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('?c=conv-9');
    expect(conversationGets('conv-9')).toHaveLength(1);
  });

  it('opening this app\'s conversation from ?c= reads its history once: the check\'s read hydrates the thread', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ id: 'conv-9', messages: [{ id: 'm1', role: 'user', content: 'hi' }], metadata: { activePackageId: PKG } }),
    );
    mount('/apps/brightrule/component/ai/chat?c=conv-9');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'conv-9'));
    await act(async () => {});
    // objectstack#38454 — the check's read hydrates the thread, which reads
    // no history of its own; the one other read is the title bar's label
    // (`useConversationLabel`, the drawer's same read, which the ☆ stores).
    expect(conversationGets('conv-9')).toHaveLength(2);
  });

  it('an app with no package says it cannot keep conversations, and offers no question box', async () => {
    apps = [{ ...appWith({ suggestions: ['How do I apply?'] }), _packageId: undefined }];
    fetchMock.mockImplementation(async () => jsonResponse({ conversations: [], hasMore: false }));
    mount();
    expect(screen.getByTestId('app-ask-page-no-package')).toHaveTextContent("This app can't keep conversations here");
    expect(screen.queryByTestId('app-ask-input')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'How do I apply?' })).not.toBeInTheDocument();
    await act(async () => {});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a question the entry declares twice draws twice, with no key warning', () => {
    apps = [appWith({ suggestions: ['How do I apply?', 'How do I apply?'] })];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      mount();
      expect(screen.getAllByRole('button', { name: 'How do I apply?' })).toHaveLength(2);
      expect(errors.mock.calls.map((c) => String(c[0])).filter((m) => /same key/i.test(m))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });
});

describe('AppAskPage recent conversations read previews for listed rows only (objectstack#37959)', () => {
  it('the home state reads no detail beyond the rows it lists', async () => {
    const untitled = (id: string, updatedAt: string, metadata?: unknown) => ({
      id,
      createdAt: updatedAt,
      updatedAt,
      ...(metadata === undefined ? {} : { metadata }),
    });
    const rows = [
      ...[1, 2, 3, 4, 5, 6, 7].map((n) => untitled(`p${n}`, `2026-11-1${n}T10:00:00Z`, { activePackageId: PKG })),
      ...[1, 2, 3, 4, 5, 6].map((n) => untitled(`o${n}`, `2026-11-2${n}T10:00:00Z`, { activePackageId: 'com.other' })),
      ...[1, 2, 3].map((n) => untitled(`d${n}`, `2026-11-0${n}T10:00:00Z`)),
    ];
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: rows, hasMore: false });
      const id = decodeURIComponent(url.split('/conversations/')[1] ?? '');
      return jsonResponse({ ...rows.find((r) => r.id === id), messages: [{ role: 'user', content: `Asked in ${id}` }] });
    });
    mount();
    await waitFor(() => expect(screen.getAllByTestId('empty-conversation-recent-item')[0]).toHaveTextContent('Asked in p7'));
    const details = fetchMock.mock.calls
      .map((c) => String(c[0]))
      .filter((url) => url.includes('/conversations/'))
      .map((url) => decodeURIComponent(url.split('/conversations/')[1]));
    // objectstack#38454 — the history beside the home state lists all seven
    // of this app's rows and reads their previews; neither list reads a row
    // of another app or a drawer thread.
    expect([...new Set(details)].sort()).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
  });
});

/**
 * objectstack#38454 — the page is the drawer's conversation body in its
 * full-window presentation: the history beside the chat (this app's page
 * conversations only) and the drawer's title-bar set less expand and ×.
 * The real `ChatDockConversation`, `ConversationsSidebar` and
 * `ChatTitleBarActions`; the pane is the stand-in above.
 */
describe('AppAskPage full window (objectstack#38454)', () => {
  const page = (id: string, title: string, updatedAt: string) => ({
    id,
    title,
    agentId: 'ask',
    createdAt: updatedAt,
    updatedAt,
    metadata: { activePackageId: PKG },
  });
  const ROWS = [
    page('p1', 'Leave policy', '2026-11-26T10:00:00Z'),
    page('p2', 'Travel claims', '2026-11-25T10:00:00Z'),
    { ...page('o1', 'Other app thread', '2026-11-26T09:00:00Z'), metadata: { activePackageId: 'com.other' } },
    { id: 'd1', title: 'Drawer thread', agentId: 'ask', createdAt: '2026-11-26T08:00:00Z', updatedAt: '2026-11-26T08:00:00Z' },
  ];
  const USAGE = {
    pool: { planType: 'free', fraction: 0.3, unmetered: false, resetKind: 'monthly', resetsAt: null, upgrade: false, topUp: false },
  };
  function serve() {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.endsWith('/usage')) return jsonResponse(USAGE);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: ROWS, hasMore: false });
      const id = decodeURIComponent(url.split('/conversations/')[1] ?? '');
      const found = ROWS.find((r) => r.id === id);
      return found ? jsonResponse({ messages: [{ id: 'm1', role: 'user', content: 'hi' }], ...found }) : jsonResponse({ error: 'not found' }, 404);
    });
  }
  const listed = () =>
    Array.from(screen.getByTestId('ai-conversations-sidebar').querySelectorAll('[data-testid^="ai-conversation-row-"]')).map(
      (el) => el.getAttribute('data-testid')!.replace('ai-conversation-row-', ''),
    );
  function titleBar(): string[] {
    return Array.from(screen.getByTestId('app-ask-page-actions').querySelectorAll('button')).map(
      (b) => b.getAttribute('data-testid') ?? '',
    );
  }

  it('in a conversation, the history sits beside the chat and lists only this app\'s page conversations', async () => {
    serve();
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    const body = screen.getByTestId('chat-dock-body');
    expect(body).toHaveAttribute('data-presentation', 'full');
    expect(within(body).getByTestId('ai-conversations-sidebar')).toBeInTheDocument();
    await waitFor(() => expect(listed().sort()).toEqual(['p1', 'p2']));
    expect(screen.queryByText('Other app thread')).not.toBeInTheDocument();
    expect(screen.queryByText('Drawer thread')).not.toBeInTheDocument();
    // The pane keeps the page's pinned `ask`, with no agent switcher row.
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-agent', 'ask');
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-hide-header', 'true');
  });

  it('the title bar carries favourite, new, history and the menu with usage and Share, and no expand or close', async () => {
    serve();
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-dock-favorite')).toBeInTheDocument());
    expect(titleBar()).toEqual(['chat-dock-favorite', 'chat-dock-new', 'chat-dock-history-toggle', 'chat-dock-more']);
    expect(screen.queryByTestId('chat-dock-collapse')).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('chat-dock-more'), { key: 'Enter' });
    const menu = await screen.findByTestId('chat-dock-menu');
    await waitFor(() => expect(within(menu).getByTestId('chat-dock-usage')).toHaveTextContent('30% used'));
    expect(within(menu).getByTestId('chat-dock-share')).not.toHaveAttribute('data-disabled');
    expect(within(menu).queryByTestId('chat-dock-maximize')).not.toBeInTheDocument();
  });

  it('the history button folds the history away and brings it back', async () => {
    serve();
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    const toggle = screen.getByTestId('chat-dock-history-toggle');
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('ai-conversations-sidebar')).not.toBeInTheDocument();
    expect(screen.getByTestId('chat-dock-body')).toHaveAttribute('data-presentation', 'rail');
    // The pane is not remounted by the fold.
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1');
    fireEvent.click(screen.getByTestId('chat-dock-history-toggle'));
    expect(screen.getByTestId('ai-conversations-sidebar')).toBeInTheDocument();
  });

  it('a history row opens on the page under ?c=', async () => {
    serve();
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(listed()).toContain('p2'));
    fireEvent.click(screen.getByTestId('ai-conversation-select-p2'));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?c=p2'));
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p2'));
    expect(screen.getByTestId('ai-conversations-sidebar')).toBeInTheDocument();
  });

  it('the home state is the page\'s own start, beside the history', async () => {
    serve();
    mount();
    const body = screen.getByTestId('chat-dock-body');
    expect(within(body).getByTestId('app-ask-home')).toBeInTheDocument();
    expect(within(body).getByTestId('empty-conversation-heading')).toHaveTextContent('Ask about our policies');
    expect(within(body).getByTestId('app-ask-input')).toHaveAttribute('placeholder', 'Type a question');
    expect(within(body).getByTestId('app-ask-scope')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-pane')).not.toBeInTheDocument();
    await waitFor(() => expect(listed().sort()).toEqual(['p1', 'p2']));
    // No favourite before a conversation exists.
    expect(screen.queryByTestId('chat-dock-favorite')).not.toBeInTheDocument();
  });

  it('a first question creates on the page\'s own key, never the drawer\'s', async () => {
    fetchMock.mockImplementation(async (input: unknown) =>
      String(input).includes('/conversations?limit=')
        ? jsonResponse({ conversations: [], hasMore: false })
        : jsonResponse({ id: 'conv-1', messages: [], metadata: { activePackageId: PKG } }),
    );
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'How do I apply?' }));
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('?c=conv-1'));
    const keys = Object.keys(localStorage).filter((k) => localStorage.getItem(k) === 'conv-1');
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(new RegExp(`:u1:app:${PKG.replace(/\./g, '\\.')}:ask$`));
  });

  it('a check that fails draws no title bar, only the retry notice', async () => {
    fetchMock.mockImplementation(async () => jsonResponse({ error: 'unavailable' }, 503));
    mount('/apps/brightrule/component/ai/chat?c=conv-9');
    expect(await screen.findByTestId('app-ask-page-restore-failed')).toBeInTheDocument();
    expect(screen.queryByTestId('app-ask-page-actions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('chat-dock-body')).not.toBeInTheDocument();
  });
});

describe('AppAskPage favourite reopens on the page (objectstack#38454)', () => {
  const P1 = { id: 'p1', title: 'Leave policy', agentId: 'ask', createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:00:00Z', metadata: { activePackageId: PKG } };
  function FavoritesProbe({ onFavorites }: { onFavorites: (favorites: FavoriteItem[]) => void }) {
    onFavorites(useFavorites().favorites);
    return null;
  }

  it("the page's ☆ stores the page's own ?c= address, which the sidebar follows back here", async () => {
    let favorites: FavoriteItem[] = [];
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: [P1], hasMore: false });
      if (url.endsWith('/conversations/p1')) return jsonResponse({ messages: [{ id: 'm1', role: 'user', content: 'hi' }], ...P1 });
      return jsonResponse({ error: 'not found' }, 404);
    });
    render(
      <MemoryRouter initialEntries={['/apps/brightrule/component/ai/chat?c=p1']}>
        <FavoritesProvider>
          <Routes>
            <Route path="/apps/:appName/component/ai/chat" element={<AppAskPage />} />
          </Routes>
          <FavoritesProbe onFavorites={(next) => { favorites = next; }} />
        </FavoritesProvider>
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByTestId('chat-dock-favorite'));
    await waitFor(() => expect(favorites).toHaveLength(1));
    expect(favorites[0]).toMatchObject({
      id: 'conversation:p1',
      type: 'conversation',
      conversationId: 'p1',
      agent: 'ask',
      href: '/apps/brightrule/component/ai/chat?c=p1',
    });
    expect(conversationFavoritePage(favorites[0])).toBe('/apps/brightrule/component/ai/chat?c=p1');
  });
});

describe('AppAskPage opens an answer\'s links in a new tab (objectstack#38463)', () => {
  it('the page mounts the pane with openLinksInNewTab, so the conversation stays on the page', async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: [], hasMore: false });
      if (url.endsWith('/conversations/p1')) {
        return jsonResponse({ id: 'p1', agentId: 'ask', messages: [{ id: 'm1', role: 'user', content: 'hi' }], metadata: { activePackageId: PKG } });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-new-tab', 'true');
  });
});

describe('AppAskPage opens a cited record in a body reader, and has none on a phone (objectstack#39507)', () => {
  const width = window.innerWidth;
  const setWidth = (value: number) => Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
  afterEach(() => setWidth(width));

  it('on a phone the pane mounts with no reader; CONTROL: on a wider window it mounts inside one', async () => {
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = String(input);
      if (url.includes('/conversations?limit=')) return jsonResponse({ conversations: [], hasMore: false });
      if (url.endsWith('/conversations/p1')) {
        return jsonResponse({ id: 'p1', agentId: 'ask', messages: [{ id: 'm1', role: 'user', content: 'hi' }], metadata: { activePackageId: PKG } });
      }
      return jsonResponse({ error: 'not found' }, 404);
    });
    setWidth(PHONE_BELOW_WIDTH - 1);
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-record-reader', 'false');
    cleanup();
    setWidth(PHONE_BELOW_WIDTH + 256);
    mount('/apps/brightrule/component/ai/chat?c=p1');
    await waitFor(() => expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-conversation', 'p1'));
    expect(screen.getByTestId('chat-pane')).toHaveAttribute('data-record-reader', 'true');
  });
});
