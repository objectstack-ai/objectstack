/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * ADR-0057 P3c — ChatDockPanel chrome contract: the `children` body override,
 * and the collapse button still driving the dock state.
 *
 * objectstack#34608 (ui ADR-0057 as amended) — the drawer is the assistant's
 * only container: its expand button fills the window IN PLACE (the same aside,
 * no navigation; acceptance 2 of the card) and the same button restores it;
 * the rail keeps the conversation history behind a History button, the full
 * window draws it as a column beside the chat. The phone sheet already takes
 * the screen, so it has no expand button, only History.
 *
 * objectstack#35445 — the title bar is ONE row: History, 「···」 and the
 * drawer's 「×」 close. Usage, Share and filling the window are items of the
 * 「···」 menu (the Build Doctor entry left with the build chat, objectstack#37682).
 */
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
// The same for the dock's other dynamic imports (expression permissions, metadata, CEL authoring).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import React from 'react';
import { ChatDockPanel, ChatDockMobileSheet, useChatDockState, type ChatDockState } from '../ChatDock';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
  }),
}));

// The default body (ChatDockConversation) drags in the whole chat graph
// (plugin-chatbot, hooks, AiChatPage) — irrelevant to the chrome under test,
// and every case here overrides the body via `children` anyway.
vi.mock('../../console/ai/AiChatPage', () => ({
  ChatPane: () => null,
  resolveApiBase: (explicit?: string) => explicit ?? '/api/v1/ai',
}));
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({ agents: [], isLoading: false, error: undefined }),
}));
vi.mock('../../hooks', () => ({
  useChatConversation: () => ({ conversationId: undefined, initialMessages: [] }),
}));
// The usage reading the 「···」 menu shows: the hook stands in for the endpoint.
const usageState = { usage: null as null | { pool: Record<string, unknown>; credits?: Record<string, unknown> } };
vi.mock('../../hooks/useAiUsage', () => ({
  useAiUsage: () => ({ usage: usageState.usage, isLoading: false, error: undefined, refetch: () => {} }),
}));
// What the default body reports to the chrome (objectstack#35445); `undefined`
// = a body that reports nothing.
const bodyState = {
  actions: undefined as
    | undefined
    | { conversationId?: string; showDebug: boolean; label?: string; labelPending?: boolean; startNew?: () => void },
};
// The default body, as a recorder of the presentation, history and dialog
// state the chrome hands it (its own behaviour is pinned in the ChatDock.*
// body files).
vi.mock('../ChatDockConversation', async () => {
  const ReactActual = await import('react');
  return {
    ChatDockConversation: (props: {
      presentation?: string;
      historyOpen?: boolean;
      shareOpen?: boolean;
      onActionsChange?: (a: unknown) => void;
    }) => {
      const { onActionsChange } = props;
      ReactActual.useEffect(() => {
        onActionsChange?.(bodyState.actions);
      }, [onActionsChange]);
      return (
        <div
          data-testid="default-dock-body"
          data-presentation={props.presentation}
          data-history-open={String(Boolean(props.historyOpen))}
          data-share-open={String(Boolean(props.shareOpen))}
        />
      );
    },
  };
});

/** Open the drawer's 「···」 menu and return its items' visible names. */
function openMenu(): HTMLElement {
  const trigger = screen.getByTestId('chat-dock-more');
  fireEvent.keyDown(trigger, { key: 'Enter' });
  return screen.getByTestId('chat-dock-menu');
}

function dockState(overrides: Partial<ChatDockState> = {}): ChatDockState {
  return {
    expanded: true,
    width: 420,
    dragging: false,
    fullWindow: false,
    setFullWindow: vi.fn(),
    toggle: vi.fn(),
    expand: vi.fn(),
    collapse: vi.fn(),
    onResizePointerDown: vi.fn(),
    ...overrides,
  };
}

describe('ChatDockPanel', () => {
  it('renders the children body override instead of the default conversation', () => {
    render(
      <ChatDockPanel dock={dockState()}>
        <div data-testid="studio-dock-body" />
      </ChatDockPanel>,
    );
    expect(screen.getByTestId('studio-dock-body')).toBeInTheDocument();
  });

  it('the menu\'s expand item asks the dock to fill the window; filled, the same item restores it', () => {
    const dock = dockState();
    const { rerender } = render(
      <ChatDockPanel dock={dock}>
        <div />
      </ChatDockPanel>,
    );
    openMenu();
    const button = screen.getByTestId('chat-dock-maximize');
    expect(button).toHaveAccessibleName('Expand');
    expect(screen.getByTestId('chat-dock-panel')).not.toHaveAttribute('data-full-window');
    fireEvent.click(button);
    expect(dock.setFullWindow).toHaveBeenCalledWith(true);

    const full = dockState({ fullWindow: true });
    rerender(
      <ChatDockPanel dock={full}>
        <div />
      </ChatDockPanel>,
    );
    const panel = screen.getByTestId('chat-dock-panel');
    expect(panel).toHaveAttribute('data-full-window', 'true');
    expect(panel.className).toContain('fixed');
    expect(panel.className).toContain('inset-0');
    // No resize handle on a window-filling panel.
    expect(screen.queryByRole('separator')).not.toBeInTheDocument();
    openMenu();
    const restore = screen.getByTestId('chat-dock-maximize');
    expect(restore).toHaveAccessibleName('Restore side panel');
    fireEvent.click(restore);
    expect(full.setFullWindow).toHaveBeenCalledWith(false);
  });

  it('the rail shows History behind a button; the full window shows it as a column (no button)', async () => {
    const { rerender } = render(<ChatDockPanel dock={dockState()} />);
    const body = await screen.findByTestId('default-dock-body');
    expect(body).toHaveAttribute('data-presentation', 'rail');
    expect(body).toHaveAttribute('data-history-open', 'false');
    const history = screen.getByTestId('chat-dock-history-toggle');
    expect(history).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(history);
    expect(screen.getByTestId('default-dock-body')).toHaveAttribute('data-history-open', 'true');
    expect(history).toHaveAttribute('aria-pressed', 'true');

    rerender(<ChatDockPanel dock={dockState({ fullWindow: true })} />);
    expect(screen.getByTestId('default-dock-body')).toHaveAttribute('data-presentation', 'full');
    expect(screen.queryByTestId('chat-dock-history-toggle')).not.toBeInTheDocument();
  });

  it('the same aside element switches to full window — the conversation is not remounted', async () => {
    function Host() {
      const dock = useChatDockState();
      return <ChatDockPanel dock={dock} />;
    }
    render(<Host />);
    const before = await screen.findByTestId('default-dock-body');
    const aside = screen.getByTestId('chat-dock-panel');
    openMenu();
    fireEvent.click(screen.getByTestId('chat-dock-maximize'));
    expect(screen.getByTestId('chat-dock-panel')).toBe(aside);
    expect(aside).toHaveAttribute('data-full-window', 'true');
    expect(screen.getByTestId('default-dock-body')).toBe(before);
    openMenu();
    fireEvent.click(screen.getByTestId('chat-dock-maximize'));
    expect(aside).not.toHaveAttribute('data-full-window');
  });

  it('renders the title override and keeps collapse wired to the dock state', () => {
    const dock = dockState();
    render(
      <ChatDockPanel dock={dock} title="AI copilot">
        <div />
      </ChatDockPanel>,
    );
    expect(screen.getByText('AI copilot')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-dock-collapse'));
    expect(dock.collapse).toHaveBeenCalledTimes(1);
  });
});

describe('ChatDockMobileSheet', () => {
  it('renders the children body when open and closes via onOpenChange', () => {
    const onOpenChange = vi.fn();
    render(
      <ChatDockMobileSheet open onOpenChange={onOpenChange}>
        <div data-testid="mobile-dock-body" />
      </ChatDockMobileSheet>,
    );
    expect(screen.getByTestId('chat-dock-mobile-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-dock-body')).toBeInTheDocument();
    // The built-in close ✕ / Escape drives onOpenChange(false).
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('has no expand button, and its History button opens the history inside the sheet', async () => {
    render(<ChatDockMobileSheet open onOpenChange={() => {}} />);
    const body = await screen.findByTestId('default-dock-body');
    expect(body).toHaveAttribute('data-presentation', 'sheet');
    expect(screen.queryByTestId('chat-dock-maximize')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('chat-dock-mobile-history-toggle'));
    expect(screen.getByTestId('default-dock-body')).toHaveAttribute('data-history-open', 'true');
  });

  it('renders nothing while closed', () => {
    render(
      <ChatDockMobileSheet open={false} onOpenChange={() => {}}>
        <div data-testid="mobile-dock-body" />
      </ChatDockMobileSheet>,
    );
    expect(screen.queryByTestId('mobile-dock-body')).not.toBeInTheDocument();
  });
});

describe.each([
  { dir: 'ltr', widen: -1 },
  { dir: 'rtl', widen: 1 },
])('the rail\'s resize edge in a $dir page (objectstack#44676)', ({ dir, widen }) => {
  function Rail() {
    return (
      <ChatDockPanel dock={{ ...useChatDockState(), expanded: true }}>
        <div />
      </ChatDockPanel>
    );
  }

  it('widens the rail when dragged toward the page', () => {
    window.localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    document.documentElement.setAttribute('dir', dir);
    try {
      render(<Rail />);
      const width = () => parseFloat(screen.getByTestId('chat-dock-panel').style.width);
      const before = width();
      fireEvent.pointerDown(screen.getByRole('separator'), { clientX: 800 });
      fireEvent.pointerMove(window, { clientX: 800 + widen * 40 });
      fireEvent.pointerUp(window, { clientX: 800 + widen * 40 });
      expect(width()).toBe(before + 40);
    } finally {
      document.documentElement.removeAttribute('dir');
      window.localStorage.clear();
    }
  });
});

describe('useChatDockState — full window (objectstack#34608)', () => {
  function Probe({ onState }: { onState: (s: ChatDockState) => void }) {
    onState(useChatDockState({ persistFullWindow: true }));
    return null;
  }

  it('filling the window opens the drawer; closing or toggling it off leaves full window', () => {
    window.sessionStorage.clear();
    let state!: ChatDockState;
    render(<Probe onState={(s) => (state = s)} />);
    expect(state.expanded).toBe(false);
    expect(state.fullWindow).toBe(false);

    act(() => state.setFullWindow(true));
    expect(state.expanded).toBe(true);
    expect(state.fullWindow).toBe(true);

    act(() => state.collapse());
    expect(state.expanded).toBe(false);
    expect(state.fullWindow).toBe(false);

    act(() => state.setFullWindow(true));
    act(() => state.toggle());
    expect(state.expanded).toBe(false);
    expect(state.fullWindow).toBe(false);
  });

  it('persists per tab, so an old full-page link can arm it before the layout mounts', () => {
    window.sessionStorage.clear();
    let state!: ChatDockState;
    const first = render(<Probe onState={(s) => (state = s)} />);
    act(() => state.setFullWindow(true));
    first.unmount();
    render(<Probe onState={(s) => (state = s)} />);
    expect(state.fullWindow).toBe(true);
    window.sessionStorage.clear();
  });
});

describe('the drawer title bar is one row: History, 「···」, Close (objectstack#35445)', () => {
  afterEach(() => {
    bodyState.actions = undefined;
    usageState.usage = null;
  });

  /** The header's own controls, by accessible name, in order. */
  function headerControls(): string[] {
    const header = screen.getByTestId('chat-dock-header');
    return Array.from(header.querySelectorAll('button')).map(
      (b) => b.getAttribute('aria-label') ?? b.textContent ?? '',
    );
  }

  it('the rail draws History, 「···」 and Close, and nothing else; Close is the drawer 「×」 that keeps the thread', async () => {
    bodyState.actions = { conversationId: 'c1', showDebug: true };
    usageState.usage = { pool: { fraction: 0.3, unmetered: false, upgrade: false, topUp: false } };
    const dock = dockState();
    render(<ChatDockPanel dock={dock} />);
    await screen.findByTestId('default-dock-body');
    expect(headerControls()).toEqual(['History', 'More actions', 'Close']);
    // Usage, share, fill and the doctor are not header controls.
    expect(screen.queryByTestId('ai-usage-indicator')).toBeNull();
    expect(screen.queryByTestId('chat-dock-share')).toBeNull();
    expect(screen.queryByTestId('chat-dock-maximize')).toBeNull();
    expect(screen.queryByTestId('chat-dock-build-doctor')).toBeNull();
    const close = screen.getByTestId('chat-dock-collapse');
    expect(close).toHaveAccessibleName('Close');
    expect(close.querySelector('svg.lucide-x')).not.toBeNull();
    fireEvent.click(close);
    expect(dock.collapse).toHaveBeenCalledTimes(1);
  });

  it('filled, the bar is 「···」 and the same 「×」 Close (history sits beside the chat)', async () => {
    render(<ChatDockPanel dock={dockState({ fullWindow: true })} />);
    await screen.findByTestId('default-dock-body');
    expect(headerControls()).toEqual(['More actions', 'Close']);
    expect(screen.getByTestId('chat-dock-collapse').querySelector('svg.lucide-x')).not.toBeNull();
  });

  it('the menu holds usage, Share and Expand, and opens the body\'s Share dialog (no Build Doctor, objectstack#37682)', async () => {
    bodyState.actions = { conversationId: 'c1', showDebug: true };
    usageState.usage = { pool: { fraction: 0.3, unmetered: false, upgrade: false, topUp: false } };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    const menu = openMenu();
    expect(within(menu).getByTestId('chat-dock-usage')).toHaveTextContent('AI usage');
    expect(within(menu).getByTestId('chat-dock-usage')).toHaveTextContent('Plenty left');
    // A body that still reports `showDebug: true` draws no doctor entry: the
    // drawer it opened left with the build chat.
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Share', 'Expand']);
    expect(within(menu).queryByTestId('chat-dock-build-doctor')).toBeNull();
    fireEvent.click(within(menu).getByTestId('chat-dock-share'));
    expect(screen.getByTestId('default-dock-body')).toHaveAttribute('data-share-open', 'true');
  });

  it('a pool running low marks the 「···」 trigger, so the warning is seen with the menu closed', async () => {
    usageState.usage = { pool: { fraction: 0.9, unmetered: false, upgrade: false, topUp: false } };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.getByTestId('chat-dock-more-usage-alert')).toBeInTheDocument();
    expect(within(openMenu()).getByTestId('chat-dock-usage')).toHaveTextContent('Running low');
  });

  // objectstack#41633 — on the credit balance the menu speaks credits.
  it('on the credit balance the menu shows the balance, this month\'s use, the purchased credits and the next grant', async () => {
    usageState.usage = {
      pool: { fraction: 0.2, unmetered: false, upgrade: false, topUp: false },
      credits: { balance: 12340, includedRemaining: 11840, purchasedRemaining: 500, usedThisMonth: 3210, nextGrantAt: '2027-01-01T00:00:00.000Z' },
    };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    const menu = openMenu();
    expect(within(menu).getByTestId('chat-dock-usage')).toHaveTextContent('AI credits');
    expect(within(menu).getByTestId('chat-dock-usage-status')).toHaveTextContent(/^Plenty left · .*credits left$/);
    expect(within(menu).getByTestId('chat-dock-usage-used-this-month')).toHaveTextContent('3,210');
    expect(within(menu).getByTestId('chat-dock-usage-purchased')).toHaveTextContent('500');
    expect(within(menu).getByTestId('chat-dock-usage-next-grant')).toHaveTextContent('Jan 1, 2027');
    expect(within(menu).getByTestId('chat-dock-usage')).not.toHaveTextContent('%');
    expect(screen.queryByTestId('chat-dock-more-usage-alert')).toBeNull();
  });

  // objectstack#41633 step 3 — the month's split (cloud#6014) opens in its own panel.
  it("with the month's split on the answer the menu opens the usage panel", async () => {
    usageState.usage = {
      pool: { fraction: 0.2, unmetered: false, upgrade: false, topUp: false },
      credits: {
        balance: 12340,
        includedRemaining: 11840,
        purchasedRemaining: 500,
        usedThisMonth: 3210,
        nextGrantAt: '2027-01-01T00:00:00.000Z',
        split: { total: 3210, bySource: { chat: 3000, web_search: 210 }, webSearches: { count: 21, credits: 210 } },
      },
    };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    const item = within(openMenu()).getByTestId('chat-dock-usage-details');
    fireEvent.click(item);
    const panel = await screen.findByTestId('ai-usage-breakdown');
    expect(within(panel).getByTestId('ai-usage-source-chat')).toBeInTheDocument();
    expect(within(panel).getByTestId('ai-usage-source-web_search')).toBeInTheDocument();
  });

  it('CONTROL: no split on the answer, no usage-panel item', async () => {
    usageState.usage = {
      pool: { fraction: 0.2, unmetered: false, upgrade: false, topUp: false },
      credits: { balance: 12340, includedRemaining: 11840, purchasedRemaining: 500, usedThisMonth: 3210, nextGrantAt: '2027-01-01T00:00:00.000Z' },
    };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(within(openMenu()).queryByTestId('chat-dock-usage-details')).toBeNull();
  });

  it('a spent balance marks the trigger and shows the server sentence, whatever the fraction', async () => {
    usageState.usage = {
      pool: { fraction: 0.5, unmetered: false, upgrade: false, topUp: true },
      credits: {
        balance: 0,
        includedRemaining: 0,
        purchasedRemaining: 0,
        usedThisMonth: 26000,
        nextGrantAt: '2027-01-01T00:00:00.000Z',
        notice: {
          messages: { en: "This month's AI credits are used up.", zh: '本月 AI 积分已用完。', ja: 'ja', es: 'es' },
          actionLabels: { en: 'Top up credits', zh: '充值积分', ja: 'ja', es: 'es' },
        },
      },
    };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.getByTestId('chat-dock-more-usage-alert')).toBeInTheDocument();
    const menu = openMenu();
    expect(within(menu).getByTestId('chat-dock-usage-status')).toHaveTextContent(/^Limit reached · .*credits left$/);
    expect(within(menu).getByTestId('chat-dock-usage-notice')).toHaveTextContent("This month's AI credits are used up.");
  });

  it('CONTROL: a pool with room left puts no marker on the trigger', async () => {
    usageState.usage = { pool: { fraction: 0.3, unmetered: false, upgrade: false, topUp: false } };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.queryByTestId('chat-dock-more-usage-alert')).toBeNull();
  });

  it('the phone sheet: History and 「···」 beside the title, no fill item', async () => {
    bodyState.actions = { conversationId: 'c1', showDebug: false };
    render(<ChatDockMobileSheet open onOpenChange={() => {}} />);
    await screen.findByTestId('default-dock-body');
    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Share']);
    expect(screen.queryByTestId('ai-usage-indicator')).toBeNull();
  });
});

// ui ADR-0057 Amendment A5 (objectstack#37860) — the header row: the thread's
// label on the left (as its history row reads it; "New conversation" before
// the first send), then ＋, the history as an icon (rail and sheet), 「···」
// and the close.
describe('the header row: the label, ＋, history, 「···」, × (ui ADR-0057 A5, objectstack#37860)', () => {
  afterEach(() => {
    bodyState.actions = undefined;
  });

  function headerControls(testId = 'chat-dock-header'): string[] {
    const header = screen.getByTestId(testId);
    return Array.from(header.querySelectorAll('button')).map(
      (b) => b.getAttribute('aria-label') ?? b.textContent ?? '',
    );
  }

  it('the rail: the label titles it; ＋, History (an icon, pressed while open), 「···」, Close', async () => {
    const startNew = vi.fn();
    bodyState.actions = { conversationId: 'c1', showDebug: false, label: 'Quarterly revenue', startNew };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.getByTestId('chat-dock-title')).toHaveTextContent('Quarterly revenue');
    expect(screen.getByRole('heading', { name: 'Quarterly revenue' })).toBeInTheDocument();
    expect(headerControls()).toEqual(['New conversation', 'History', 'More actions', 'Close']);

    const history = screen.getByTestId('chat-dock-history-toggle');
    // An icon button: its name is its label, it draws no words.
    expect(history).toHaveTextContent('');
    expect(history.querySelector('svg.lucide-history')).not.toBeNull();
    fireEvent.click(history);
    expect(history).toHaveAttribute('aria-pressed', 'true');
    expect(history).toHaveAccessibleName('Back to chat');

    // ＋ starts the new conversation and puts the chat back in view.
    fireEvent.click(screen.getByTestId('chat-dock-new'));
    expect(startNew).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('default-dock-body')).toHaveAttribute('data-history-open', 'false');
  });

  it('before the first send the title reads "New conversation"; while a label is read it reads nothing', async () => {
    bodyState.actions = { showDebug: false, startNew: () => {} };
    const { unmount } = render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.getByTestId('chat-dock-title')).toHaveTextContent('New conversation');
    unmount();

    bodyState.actions = { conversationId: 'c1', showDebug: false, labelPending: true, startNew: () => {} };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(screen.getByTestId('chat-dock-title')).toHaveTextContent('');
  });

  it('control: the entry\'s old title "AI Assistant" is gone from the header', async () => {
    bodyState.actions = { conversationId: 'c1', showDebug: false, label: 'Quarterly revenue', startNew: () => {} };
    render(<ChatDockPanel dock={dockState()} />);
    await screen.findByTestId('default-dock-body');
    expect(within(screen.getByTestId('chat-dock-header')).queryByText('AI Assistant')).toBeNull();
  });

  it('the full window: ＋, 「···」, Close (history sits beside the chat)', async () => {
    bodyState.actions = { conversationId: 'c1', showDebug: false, label: 'Quarterly revenue', startNew: () => {} };
    render(<ChatDockPanel dock={dockState({ fullWindow: true })} />);
    await screen.findByTestId('default-dock-body');
    expect(headerControls()).toEqual(['New conversation', 'More actions', 'Close']);
    expect(screen.getByTestId('chat-dock-title')).toHaveTextContent('Quarterly revenue');
  });

  it('the phone sheet: the same row, finger-sized, its own ✕ last', async () => {
    const startNew = vi.fn();
    bodyState.actions = { conversationId: 'c1', showDebug: false, label: 'Quarterly revenue', startNew };
    render(<ChatDockMobileSheet open onOpenChange={() => {}} />);
    await screen.findByTestId('default-dock-body');
    const sheet = screen.getByTestId('chat-dock-mobile-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Quarterly revenue' })).toBeInTheDocument();
    const names = Array.from(sheet.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '');
    expect(names.slice(0, 3)).toEqual(['New conversation', 'History', 'More actions']);
    expect(names[names.length - 1]).toMatch(/close/i);
    expect(screen.getByTestId('chat-dock-mobile-new')).toHaveClass('h-9', 'w-9');
    fireEvent.click(screen.getByTestId('chat-dock-mobile-new'));
    expect(startNew).toHaveBeenCalledTimes(1);
  });
});
