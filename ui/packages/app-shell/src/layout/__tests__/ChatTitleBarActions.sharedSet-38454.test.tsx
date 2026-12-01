/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * objectstack#38454 — the chat title bar's button set, shared by the drawer
 * and (next) the app's `ai:chat` page.
 *
 * - The drawer's set: ☆, ＋, the history toggle, 「···」 and ×, in that order;
 *   × closes and the menu's expand item fills the window.
 * - A host that leaves out `fill` and `onClose` (the page has no drawer) draws
 *   the same set less × and less the menu's expand item; ☆, ＋, Share and the
 *   rest still act.
 *
 * Harness: the component alone under the real `FavoritesProvider`, signed out
 * (the store is the provider's local key), no agent catalog, so the menu has
 * no usage reading and holds only what the props give it.
 */
import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import React from 'react';
import { ChatTitleBarActions, type ChatTitleBarActionsProps } from '../ChatTitleBarActions';
import type { ChatDockConversationActions } from '../chatDockTarget';
import { FavoritesProvider } from '../../context/FavoritesProvider';

vi.mock('@object-ui/i18n', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useObjectTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => String(options?.defaultValue ?? key),
    language: 'en',
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: null, activeOrganization: null }),
}));
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({ agents: [], isLoading: false, error: undefined }),
}));
vi.mock('../../hooks/useAiUsage', () => ({
  useAiUsage: () => ({ usage: null, isLoading: false, error: undefined, refetch: () => {} }),
}));

const SENT: ChatDockConversationActions = {
  conversationId: 'c1',
  showDebug: false,
  label: 'Quarterly revenue',
  startNew: () => {},
  agent: 'ask',
};

function renderSet(props: Partial<ChatTitleBarActionsProps> = {}) {
  const all: ChatTitleBarActionsProps = {
    apiBase: '/api/v1/ai',
    actions: SENT,
    size: 'rail',
    onShare: vi.fn(),
    ...props,
  };
  render(
    <FavoritesProvider>
      <div data-testid="title-bar">
        <ChatTitleBarActions {...all} />
      </div>
    </FavoritesProvider>,
  );
  return all;
}

function controls(): string[] {
  return Array.from(screen.getByTestId('title-bar').querySelectorAll('button')).map(
    (b) => b.getAttribute('aria-label') ?? b.textContent ?? '',
  );
}

function openMenu(): HTMLElement {
  fireEvent.keyDown(screen.getByTestId('chat-dock-more'), { key: 'Enter' });
  return screen.getByTestId('chat-dock-menu');
}

beforeEach(() => {
  localStorage.clear();
});

describe('the shared title-bar set with the drawer’s expand and close (objectstack#38454)', () => {
  it('draws ☆, ＋, history, 「···」, × in order; × closes, the menu expands', () => {
    const onClose = vi.fn();
    const fill = { full: false, onToggle: vi.fn() };
    renderSet({ history: { open: false, onToggle: vi.fn() }, fill, onClose });
    expect(controls()).toEqual(['Add to favorites', 'New conversation', 'History', 'More actions', 'Close']);

    fireEvent.click(screen.getByTestId('chat-dock-collapse'));
    expect(onClose).toHaveBeenCalledTimes(1);

    const menu = openMenu();
    expect(within(menu).getByTestId('chat-dock-share')).toBeInTheDocument();
    fireEvent.click(within(menu).getByTestId('chat-dock-maximize'));
    expect(fill.onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('the shared title-bar set without expand and close (objectstack#38454)', () => {
  it('draws the same set less × and less the menu’s expand item', () => {
    renderSet({ history: { open: false, onToggle: vi.fn() } });
    expect(controls()).toEqual(['Add to favorites', 'New conversation', 'History', 'More actions']);
    expect(screen.queryByTestId('chat-dock-collapse')).toBeNull();

    const menu = openMenu();
    expect(within(menu).getByTestId('chat-dock-share')).toBeInTheDocument();
    expect(within(menu).queryByTestId('chat-dock-maximize')).toBeNull();
  });

  it('its ☆, ＋, history and Share still act', () => {
    const startNew = vi.fn();
    const onStartNew = vi.fn();
    const history = { open: false, onToggle: vi.fn() };
    const { onShare } = renderSet({ actions: { ...SENT, startNew }, history, onStartNew });

    fireEvent.click(screen.getByTestId('chat-dock-favorite'));
    expect(screen.getByTestId('chat-dock-favorite')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('chat-dock-new'));
    expect(onStartNew).toHaveBeenCalledTimes(1);
    expect(startNew).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('chat-dock-history-toggle'));
    expect(history.onToggle).toHaveBeenCalledTimes(1);

    fireEvent.click(within(openMenu()).getByTestId('chat-dock-share'));
    expect(onShare).toHaveBeenCalledTimes(1);
  });

  it('with no history toggle (history beside the chat) and no thread yet, only ＋ and 「···」 remain', () => {
    renderSet({ actions: { showDebug: false, startNew: () => {}, agent: 'ask' } });
    expect(controls()).toEqual(['New conversation', 'More actions']);
  });
});
