// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39291 — the home-state question box of an app's AI inquiry page
 * (`componentRef: 'ai:chat'`) offers the conversation composer's model picker
 * when there is a real choice (two or more models), and the model picked there
 * is the one the conversation that follows holds. With one model there is no
 * picker, as in the composer.
 *
 * ## Real subjects
 *
 * The real `AppAskPage` and its `AskHome`, the real `ModelPicker`, the real
 * `useAiModels` and `ChatDockConversation` over a stubbed `fetch`, and the real
 * router. Stand-ins: the agent catalog, the AI-surface gate, the app metadata,
 * and `ChatPane`, which records the model it is mounted with.
 */

import '@testing-library/jest-dom/vitest';
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AI_CHAT_COMPONENT_REF } from '@objectstack/spec/ui';

const PKG = 'com.acme.policy';

vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAgents: () => ({ agents: [{ name: 'ask' }], isLoading: false, error: undefined, refetch: () => {} }),
}));
vi.mock('../../../hooks/useAiSurface', () => ({
  useAiSurfaceEnabled: () => ({ enabled: true, isLoading: false, buildServed: true }),
}));
vi.mock('../../../providers/MetadataProvider', () => ({
  useMetadata: () => ({
    apps: [
      {
        name: 'brightrule',
        _packageId: PKG,
        navigation: [
          {
            id: 'nav_ask',
            type: 'component',
            label: 'Ask',
            componentRef: AI_CHAT_COMPONENT_REF,
            params: { placeholder: 'Type a question', suggestions: ['How do I apply?'] },
          },
        ],
      },
    ],
  }),
}));
vi.mock('../../../hooks/useHomePath', () => ({ useHomePath: () => '/home' }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../AiUnavailable', () => ({ AiUnavailable: () => <div data-testid="ai-unavailable" /> }));
vi.mock('../AiChatPage', () => ({
  ChatPane: (props: {
    conversationId?: string;
    pendingFirstMessageRef: { current: { content: string; files?: File[] } | null };
    ensureConversation?: () => unknown;
    selectedModelId?: string;
  }) => {
    const held = React.useRef(props.pendingFirstMessageRef.current);
    React.useEffect(() => {
      if (props.pendingFirstMessageRef.current && !props.conversationId) void props.ensureConversation?.();
    }, [props.conversationId, props.ensureConversation, props.pendingFirstMessageRef]);
    return (
      <div
        data-testid="chat-pane"
        data-held={held.current?.content ?? ''}
        data-held-files={(held.current?.files ?? []).map((f) => f.name).join(',')}
        data-model={props.selectedModelId ?? ''}
      />
    );
  },
}));

import { AppAskPage } from '../AppAskPage';

function mount() {
  return render(
    <MemoryRouter initialEntries={['/apps/brightrule/component/ai/chat']}>
      <Routes>
        <Route path="/apps/:appName/component/ai/chat" element={<AppAskPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

let fetchMock: ReturnType<typeof vi.fn>;

function stubModels(models: Array<{ id: string; label: string; default?: boolean }>) {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    if (String(input).endsWith('/ai/models')) {
      return jsonResponse({ models, defaultModel: models.find((m) => m.default)?.id ?? models[0]?.id });
    }
    return jsonResponse({ id: 'conv-1', messages: [], metadata: { activePackageId: PKG } });
  });
  vi.stubGlobal('fetch', fetchMock);
}

beforeEach(() => {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:attached') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AppAskPage home box offers the composer's model picker (objectstack#39291)", () => {
  it('shows the picker for two models, on the default one', async () => {
    stubModels([
      { id: 'fast', label: 'Fast', default: true },
      { id: 'deep', label: 'Deep' },
    ]);
    mount();
    const picker = await screen.findByRole('combobox', { name: 'Model' });
    expect(picker).toHaveTextContent('Fast');
  });

  it('the model picked on the home box is the one the conversation holds', async () => {
    stubModels([
      { id: 'fast', label: 'Fast', default: true },
      { id: 'deep', label: 'Deep' },
    ]);
    mount();
    const picker = await screen.findByRole('combobox', { name: 'Model' });
    fireEvent.keyDown(picker, { key: 'ArrowDown' });
    const listbox = await screen.findByRole('listbox');
    fireEvent.click(within(listbox).getAllByRole('option').find((o) => o.textContent === 'Deep')!);
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveTextContent('Deep'));

    fireEvent.change(screen.getByTestId('app-ask-input'), { target: { value: 'How do I apply?' } });
    fireEvent.click(screen.getByTestId('app-ask-send'));
    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-model', 'deep');
  });

  it('shows no picker for a single model, as the composer does', async () => {
    stubModels([{ id: 'only', label: 'Only', default: true }]);
    mount();
    await waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).endsWith('/ai/models'))).toBe(true),
    );
    expect(screen.getByTestId('app-ask-input')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Model' })).toBeNull();
  });
});
