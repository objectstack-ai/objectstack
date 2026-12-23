// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44010 — a first message the server refuses goes back into the
 * drawer's composer, wherever it was asked.
 *
 * The first message creates the conversation, and the chat pane is keyed on
 * its id: the pane that sends the message is not the one it was given to, so
 * its composer never saw the words. A question from the Home page's ask box
 * reaches the drawer the same way, as a handoff. Refused for the AI limit
 * (HTTP 429), both were lost.
 *
 * ## Real subjects
 *
 * The real `ChatDockConversation`, `ChatPane`, `useChatConversation`,
 * `useObjectChat` transport and `ChatbotEnhanced`. Stand-ins: the agent
 * catalog, the model allowlist, the approval decisions, the signed-in user,
 * the metadata apps list, and `fetch`, whose chat endpoint answers what the case queued.
 */

// The chat surfaces reach these lazily: pay their first load at collection
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@object-ui/plugin-grid';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';

/** The pane's own send after an approval is decided, for a case to make. */
const hitl = vi.hoisted(() => ({ continueConversation: undefined as ((prompt: string) => void) | undefined }));
vi.mock('@object-ui/plugin-chatbot', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAiModels: () => ({ models: [], defaultModelId: undefined }),
  useHitlInChat: (opts: { continueConversation?: (prompt: string) => void }) => {
    hitl.continueConversation = opts.continueConversation;
    return { decide: vi.fn(), decisions: {} };
  },
}));
vi.mock('@object-ui/plugin-chatbot/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-chatbot/core')>()),
  useAgents: () => ({
    agents: [{ name: 'ask', label: 'Ask' }],
    isLoading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
}));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1' } }),
}));
vi.mock('../../providers/MetadataProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadata: () => ({ apps: [] }),
}));
vi.mock('../../providers/AdapterProvider', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAdapter: () => null,
}));
vi.mock('../AiUsageIndicator', () => ({ AiUsageIndicator: () => null }));

import { I18nProvider } from '@object-ui/i18n';
import { ChatDockConversation } from '../ChatDockConversation';
import type { ChatDockHandoff } from '../chatDockTarget';

const API = '/api/v1/ai';
const QUESTION = 'Which deals close this month?';

type Answer = 'refuse' | 'reply';
/** What the chat endpoint answers, one per send; a send past the list is answered. */
let answers: Answer[];
/** The words of the newest user message of every chat request, in order. */
let sent: string[];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const limitReached = () =>
  json({ success: false, error: { code: 'AI_ALLOWANCE_EXHAUSTED', message: 'The AI allowance is used up.' } }, 429);

function reply(): Response {
  const events = [
    { type: 'start' },
    { type: 'text-start', id: 't1' },
    { type: 'text-delta', id: 't1', delta: 'Two deals close.' },
    { type: 'text-end', id: 't1' },
    { type: 'finish' },
  ];
  return new Response(`${events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')}data: [DONE]\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

function newestUserText(body: string): string {
  const { messages = [] } = JSON.parse(body) as { messages?: Array<{ role: string; parts?: Array<{ type: string; text?: string }> }> };
  const newest = messages.filter((m) => m.role === 'user').at(-1);
  return (newest?.parts ?? []).filter((p) => p.type === 'text').map((p) => p.text ?? '').join('');
}

beforeEach(() => {
  answers = [];
  sent = [];
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (/\/agents\/[^/]+\/chat$/.test(url) && method === 'POST') {
        sent.push(newestUserText(String(init?.body)));
        return answers.shift() === 'refuse' ? limitReached() : reply();
      }
      if (url === `${API}/conversations` && method === 'POST') return json({ id: 'conv-new', messages: [] });
      if (/\/conversations\/[^/?]+$/.test(url) && method === 'GET') return json({ id: 'conv-new', messages: [] });
      return json({ success: true, data: [] });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The drawer, opened by the Home ask box when `handoff` is given. */
function openDrawer(handoff?: ChatDockHandoff): void {
  render(
    <React.StrictMode>
      <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
        <MemoryRouter initialEntries={['/apps/workbench']}>
          <ChatDockConversation
            userId="u1"
            apiBase={API}
            presentation="rail"
            target={{ agent: 'ask', fresh: true }}
            onTargetChange={vi.fn()}
            handoff={handoff}
          />
        </MemoryRouter>
      </I18nProvider>
    </React.StrictMode>,
  );
}

const askedOnHome = (question: string): ChatDockHandoff => ({ seq: 1, state: { handoffPrompt: question } });

/** The composer on screen now: the pane, and its box with it, is replaced once the conversation exists. */
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox');

async function typeAndSend(text: string): Promise<void> {
  await screen.findByRole('textbox');
  fireEvent.change(box(), { target: { value: text } });
  fireEvent.submit(box().closest('form')!);
}

const inThread = (text: string) => within(screen.getByRole('log')).queryAllByText(text, { exact: false }).length;

describe('a first message refused for the AI limit is back in the composer (objectstack#44010)', () => {
  it('asked in the Home box: the question is in the box, out of the thread, and sends again', async () => {
    answers = ['refuse'];
    openDrawer(askedOnHome(QUESTION));

    await waitFor(() => expect(box().value).toBe(QUESTION));
    expect(sent).toEqual([QUESTION]);
    expect(inThread(QUESTION)).toBe(0);

    fireEvent.submit(box().closest('form')!);
    await waitFor(() => expect(inThread('Two deals close.')).toBe(1));
    expect(sent).toEqual([QUESTION, QUESTION]);
    expect(box().value).toBe('');
  });

  it('typed in the drawer on a new conversation: the same', async () => {
    answers = ['refuse'];
    openDrawer();
    await typeAndSend(QUESTION);

    await waitFor(() => expect(sent).toEqual([QUESTION]));
    await waitFor(() => expect(box().value).toBe(QUESTION));
  });

  it('a second message refused after it gives back its own words, not the first ones', async () => {
    answers = ['refuse', 'refuse'];
    openDrawer(askedOnHome(QUESTION));
    await waitFor(() => expect(box().value).toBe(QUESTION));

    await typeAndSend('Which deals are late?');
    await waitFor(() => expect(sent).toEqual([QUESTION, 'Which deals are late?']));
    await waitFor(() => expect(box().value).toBe('Which deals are late?'));
  });

  it('CONTROL: an answered first message stays in the thread, and never comes back', async () => {
    answers = ['reply', 'refuse'];
    openDrawer(askedOnHome(QUESTION));
    await waitFor(() => expect(inThread('Two deals close.')).toBe(1));
    expect(inThread(QUESTION)).toBe(1);
    expect(box().value).toBe('');

    await typeAndSend('Which deals are late?');
    await waitFor(() => expect(box().value).toBe('Which deals are late?'));
    expect(inThread(QUESTION)).toBe(1);
  });

  it('CONTROL: a refused send the person did not type brings nothing back', async () => {
    answers = ['reply', 'refuse'];
    openDrawer(askedOnHome(QUESTION));
    await waitFor(() => expect(inThread('Two deals close.')).toBe(1));

    act(() => hitl.continueConversation?.('The action was approved.'));
    await screen.findByText('The AI allowance is used up.');
    expect(sent).toEqual([QUESTION, 'The action was approved.']);
    expect(box().value).toBe('');
  });
});
