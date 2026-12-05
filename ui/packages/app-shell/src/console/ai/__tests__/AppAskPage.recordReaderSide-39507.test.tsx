// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39507 — the `ai:chat` page opens a cited record in a body
 * reader on its right, and on a phone it has no reader at all: the page there
 * is the chat's sheet, and a record opens as it always has.
 *
 * The real `AppAskPage` and the real phone breakpoint (the window's width).
 * Stand-ins: the agent catalog, the AI-surface gate and the app metadata (their
 * answers are the input), and `ChatDockConversation`, which records the reader
 * side and the presentation it is mounted with.
 */

import '@testing-library/jest-dom/vitest';
// The page's chat reaches `import('@object-ui/plugin-grid')`; load it here so
// collection pays that transform, not the clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AI_CHAT_COMPONENT_REF } from '@objectstack/spec/ui';
import { PHONE_BELOW_WIDTH } from '../../../hooks/usePhoneViewport';

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAgents: () => ({ agents: [{ name: 'ask' }], isLoading: false, error: undefined, refetch: () => {} }),
}));
vi.mock('../../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: true, isLoading: false, buildServed: false }),
}));
vi.mock('../../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [
      {
        name: 'brightrule',
        _packageId: 'com.acme.policy',
        navigation: [{ id: 'nav_ask', type: 'component', label: 'Ask', componentRef: AI_CHAT_COMPONENT_REF }],
      },
    ],
  }),
}));
vi.mock('../../../hooks/useHomePath', () => ({ useHomePath: () => '/home' }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../../../layout/ChatDockConversation', () => ({
  ChatDockConversation: (props: { recordReaderSide?: 'left' | 'right'; presentation?: string }) => (
    <div
      data-testid="chat-dock-conversation"
      data-reader-side={props.recordReaderSide ?? 'none'}
      data-presentation={props.presentation ?? ''}
    />
  ),
}));

import { AppAskPage } from '../AppAskPage';

const width = window.innerWidth;

function mountAt(innerWidth: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: innerWidth });
  return render(
    <MemoryRouter initialEntries={['/apps/brightrule/component/ai/chat']}>
      <Routes>
        <Route path="/apps/:appName/component/ai/chat" element={<AppAskPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } })),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
});

describe('objectstack#39507 — AppAskPage record reader side', () => {
  it('on a phone the page passes no reader side; CONTROL: on a wider window the reader opens on the right', () => {
    mountAt(PHONE_BELOW_WIDTH - 1);
    const phone = screen.getByTestId('chat-dock-conversation');
    expect(phone).toHaveAttribute('data-presentation', 'sheet');
    expect(phone).toHaveAttribute('data-reader-side', 'none');
    cleanup();
    mountAt(PHONE_BELOW_WIDTH + 256);
    const wide = screen.getByTestId('chat-dock-conversation');
    expect(wide).toHaveAttribute('data-presentation', 'full');
    expect(wide).toHaveAttribute('data-reader-side', 'right');
  });
});
