// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39239 — the home-state question box of an app's AI inquiry page
 * (`componentRef: 'ai:chat'`) takes the files the conversation composer takes,
 * by paste or by its attach button, and sends them with the first question.
 *
 * ## Real subjects
 *
 * The real `AppAskPage` and its `AskHome`, the real `PromptInput` it is built
 * from, the real `ChatDockConversation` ask path, the real router, and the real
 * `useChatConversation` over a stubbed `fetch`. Stand-ins: the agent catalog,
 * the AI-surface gate, the app metadata, and `ChatPane`, which records the held
 * first message it is mounted with (its text and its files' names): that held
 * message is what the pane's deferred first send replays.
 */

import '@testing-library/jest-dom/vitest';
// AiChatPage reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
// The other dynamic imports this page reaches, paid at collection for the same reason.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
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

const file = (name: string, type: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type });

/** A clipboard paste of files into the question box, the way a browser delivers a screenshot. */
function paste(files: File[]) {
  fireEvent.paste(screen.getByTestId('app-ask-input'), {
    clipboardData: { items: files.map((f) => ({ kind: 'file', getAsFile: () => f })) },
  });
}

/** What the file picker hands the box's hidden file input. */
function pick(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, 'files', { configurable: true, value: files });
  fireEvent.change(input);
}

let fetchMock: ReturnType<typeof vi.fn>;
const creates = () =>
  fetchMock.mock.calls.filter(
    (c) => String(c[0]).endsWith('/conversations') && (c[1] as RequestInit | undefined)?.method === 'POST',
  );

beforeEach(() => {
  // jsdom has no object URLs; the box makes one per attached file.
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:attached') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  fetchMock = vi.fn(async () => jsonResponse({ id: 'conv-1', messages: [], metadata: { activePackageId: PKG } }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('AppAskPage home box takes the composer\'s attachments (objectstack#39239)', () => {
  it('a pasted image is attached and shown before the send, and can be removed', () => {
    mount();
    paste([file('screenshot.png', 'image/png')]);
    expect(screen.getByAltText('screenshot.png')).toBeInTheDocument();
    expect(screen.queryByTestId('chat-attachment-refused')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Remove attachment' }));
    expect(screen.queryByAltText('screenshot.png')).toBeNull();
  });

  it('the attach button opens the file picker, and a picked spreadsheet is attached', () => {
    mount();
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const opened = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByTestId('app-ask-add-attachment'));
    expect(opened).toHaveBeenCalledTimes(1);

    pick([file('report.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')]);
    expect(screen.getByText('report.xlsx', { selector: 'span' })).toBeInTheDocument();
  });

  it('the send carries the question and its files into the first send', async () => {
    mount();
    fireEvent.change(screen.getByTestId('app-ask-input'), { target: { value: 'What is on this form?' } });
    paste([file('form.png', 'image/png')]);
    pick([file('data.csv', 'text/csv')]);
    fireEvent.click(screen.getByTestId('app-ask-send'));

    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-held', 'What is on this form?');
    expect(pane).toHaveAttribute('data-held-files', 'form.png,data.csv');
    await waitFor(() => expect(creates()).toHaveLength(1));
  });

  it('a file alone can be sent, as in the composer: the send is live once a file is attached', async () => {
    mount();
    expect(screen.getByTestId('app-ask-send')).toBeDisabled();
    paste([file('chart.webp', 'image/webp')]);
    expect(screen.getByTestId('app-ask-send')).toBeEnabled();
    fireEvent.click(screen.getByTestId('app-ask-send'));

    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-held', '');
    expect(pane).toHaveAttribute('data-held-files', 'chart.webp');
  });

  it('a suggestion sends the files attached when it is picked', async () => {
    mount();
    paste([file('policy.png', 'image/png')]);
    fireEvent.click(screen.getByRole('button', { name: 'How do I apply?' }));

    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-held', 'How do I apply?');
    expect(pane).toHaveAttribute('data-held-files', 'policy.png');
  });

  it('an unsupported type is refused with the composer\'s own notice and is not attached', () => {
    mount();
    paste([
      file('setup.exe', 'application/x-msdownload'),
      file('policy.pdf', 'application/pdf'),
      file('photo.jpg', 'image/jpeg'),
    ]);

    const notice = screen.getByTestId('chat-attachment-refused');
    expect(notice).toHaveAttribute('role', 'alert');
    expect(notice).toHaveTextContent('setup.exe');
    // The chat takes images and spreadsheets only: a PDF is refused too.
    expect(notice).toHaveTextContent('policy.pdf');
    expect(notice).toHaveTextContent('(images, .txt, .csv, .tsv, .xlsx, .xlsm)');
    expect(screen.queryByText('policy.pdf', { selector: 'span' })).toBeNull();
    expect(notice).not.toHaveTextContent('photo.jpg');
    expect(screen.queryByText('setup.exe', { selector: 'span' })).toBeNull();
    expect(screen.getByAltText('photo.jpg')).toBeInTheDocument();
  });

  it('CONTROL: text alone still asks, with no files held', async () => {
    mount();
    fireEvent.change(screen.getByTestId('app-ask-input'), { target: { value: 'Count my policies' } });
    fireEvent.click(screen.getByTestId('app-ask-send'));

    const pane = await screen.findByTestId('chat-pane');
    expect(pane).toHaveAttribute('data-held', 'Count my policies');
    expect(pane).toHaveAttribute('data-held-files', '');
  });
});
