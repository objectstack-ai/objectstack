// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43669 — the console draws where the assistant's view of a
 * conversation starts, on the one `ChatPane` that the AI page and the chat
 * drawer both mount: live, after a reload, and off every read of the
 * conversation by id.
 *
 * ## Real subjects
 *
 * The real `useChatConversation`, `ChatPane`, `useObjectChat`,
 * `useReconcileOnError` and `<ChatbotEnhanced>` over a stubbed `fetch` that
 * plays the AI service. No service sends the window yet: the stub is the only
 * producer here. Its rows and stream follow `@objectstack/spec`.
 */

import '@testing-library/jest-dom/vitest';
// ChatPane reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { CONVERSATION_WINDOW_PART_TYPE, ConversationWindowSchema, TURN_END_PART_TYPE } from '@objectstack/spec/ai';

vi.mock('../../../providers/MetadataProvider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useMetadata: () => ({ apps: [] }) };
});
vi.mock('../../../providers/AdapterProvider', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, useAdapter: () => null };
});

import { I18nProvider } from '@object-ui/i18n';
import type { AgentDescriptor } from '@object-ui/plugin-chatbot';
import { ChatPane } from '../ChatPane';
import { hydratedMessagesToChatMessages } from '../aiChatHydration';
import {
  aiMessageRowsToServerMessages,
  purgeChatCaches,
  toUIMessages,
  useChatConversation,
} from '../../../hooks/useChatConversation';

window.matchMedia = ((query: string) => ({
  matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
  addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const BASE = '/api/v1/ai';
const LINE = 'The assistant sees the conversation from here on, and looks up earlier parts when needed';
const AGENTS = [{ name: 'ask', label: 'Ask' }] as unknown as AgentDescriptor[];

type Row = Record<string, unknown>;
const call = (id: string) => ({ type: 'tool-call', toolCallId: id, toolName: 'query_records', input: {} });
const result = (id: string) => ({ type: 'tool-result', toolCallId: id, toolName: 'query_records', output: { type: 'text', value: '{}' } });
/** Two turns; the second one's answer is five stored rows. */
const ROWS: Row[] = [
  { id: 'r1', role: 'user', content: 'First question', turnId: 'c1' },
  { id: 'r2', role: 'assistant', content: 'First answer', turnId: 'c1' },
  { id: 'r3', role: 'user', content: 'Second question', turnId: 'c2' },
  { id: 'r4', role: 'assistant', content: [call('k1')], turnId: 'c2' },
  { id: 'r5', role: 'tool', content: [result('k1')], turnId: 'c2' },
  { id: 'r6', role: 'assistant', content: [call('k2')], turnId: 'c2' },
  { id: 'r7', role: 'tool', content: [result('k2')], turnId: 'c2' },
  { id: 'r8', role: 'assistant', content: 'Second answer', turnId: 'c2' },
];

/** The stub AI service: what it stores, and what the next turn does. */
let store: { messages: Row[]; conversationWindow?: unknown };
let turn: (body: { turnId: string; messages: Array<{ id: string }> }) => { parts: unknown[]; breaks?: boolean };
let reads: number;

const enc = new TextEncoder();
const sse = (chunk: unknown) => enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const windowPart = (firstMessageId: string) => ({ type: CONVERSATION_WINDOW_PART_TYPE, data: { firstMessageId } });
const turnEnd = (turnId: string, extra: Row = {}) => ({
  type: TURN_END_PART_TYPE, data: { reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 0, turnId, ...extra },
});
const text = (words: string) => [
  { type: 'text-start', id: 'x' }, { type: 'text-delta', id: 'x', delta: words }, { type: 'text-end', id: 'x' },
];

beforeEach(() => {
  localStorage.clear();
  purgeChatCaches();
  reads = 0;
  store = { messages: [...ROWS] };
  turn = ({ turnId }) => ({ parts: [...text('Third answer'), turnEnd(turnId)] });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/conversations/conv-1')) {
      reads += 1;
      return json({ id: 'conv-1', ...store });
    }
    if (url.endsWith('/agents/ask/chat')) {
      const { parts, breaks } = turn(JSON.parse(String(init?.body)));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of [{ type: 'start' }, ...parts, ...(breaks ? [] : [{ type: 'finish' }])]) controller.enqueue(sse(chunk));
          if (breaks) setTimeout(() => controller.error(new Error('connection lost')), 5);
          else controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } });
    }
    return new Response(null, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Host({ scope = 'ask' }: { scope?: string }) {
  const conversation = useChatConversation({ userId: 'u1', scope, apiBase: BASE, activeId: 'conv-1' });
  const pending = React.useRef(null);
  return (
    <ChatPane
      key={conversation.conversationId ?? 'pending'}
      agents={AGENTS}
      agentsLoading={false}
      agentsError={undefined}
      activeAgent="ask"
      chatApi={`${BASE}/agents/ask/chat`}
      apiBase={BASE}
      conversationId={conversation.conversationId}
      initialMessages={conversation.initialMessages}
      pendingFirstMessageRef={pending}
      onSent={vi.fn()}
      onShare={vi.fn()}
    />
  );
}
const page = (scope?: string) => (
  <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
    <MemoryRouter><Host scope={scope} /></MemoryRouter>
  </I18nProvider>
);
async function open() {
  const view = render(page());
  await screen.findByText('First question');
  return view;
}
/** A reload of the tab: nothing of the page survives, the store does. */
async function reload() {
  cleanup();
  purgeChatCaches();
  return open();
}
async function ask(words: string, answer = 'Third answer') {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: words } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await screen.findByText(answer);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull());
}
/** The words under the line; null with no line. More than one line fails. */
function under(): string | null {
  const lines = screen.queryAllByRole('separator', { name: LINE });
  expect(lines.length).toBeLessThanOrEqual(1);
  return lines.length === 0 ? null : (lines[0].nextElementSibling?.textContent ?? '');
}

describe('the stored rows an answer was folded from (objectstack#43669)', () => {
  const ui = () => toUIMessages(ROWS as unknown as Parameters<typeof toUIMessages>[0]);

  it('every row of an answer is kept on the message that holds it, tool rows too', () => {
    expect(ui().map(({ id, rowIds }) => ({ id, rowIds }))).toEqual([
      { id: 'r1', rowIds: undefined },
      { id: 'r2', rowIds: undefined },
      { id: 'r3', rowIds: undefined },
      { id: 'r4', rowIds: ['r5', 'r6', 'r7', 'r8'] },
    ]);
    expect(hydratedMessagesToChatMessages(ui())[3].rowIds).toEqual(['r5', 'r6', 'r7', 'r8']);
  });

  it('a tool row stored with no turn goes to the message that called it; a row nobody holds goes nowhere', () => {
    const rows = [
      { id: 'a1', role: 'assistant', content: [call('k1')] },
      { id: 'a2', role: 'tool', content: [result('k1')] },
      { id: 'a3', role: 'tool', content: [result('unknown')] },
      { id: 'a4', role: 'user', content: 'Hello', turnId: 'c9' },
      { id: 'a5', role: 'assistant', content: '', turnId: 'c9' },
    ];
    expect(toUIMessages(rows).map(({ id, rowIds }) => ({ id, rowIds }))).toEqual([
      { id: 'a1', rowIds: ['a2'] },
      { id: 'a4', rowIds: undefined },
    ]);
  });

  it('CONTROL: the flat rows a share page reads map as before, with no window anywhere', () => {
    const flat = aiMessageRowsToServerMessages([{ id: 's1', role: 'user', content: 'Hi' }, { id: 's2', role: 'assistant', content: 'Hello' }]);
    for (const message of hydratedMessagesToChatMessages(toUIMessages(flat))) {
      expect(message).not.toHaveProperty('windowStart');
      expect(message).not.toHaveProperty('rowIds');
    }
  });
});

describe('the read of the conversation (objectstack#43669)', () => {
  it.each([
    ['a plain row', 'r3', 'Second question'],
    ['a folded tool row', 'r5', 'Second answer'],
    ['the answer\'s last row', 'r8', 'Second answer'],
  ])('draws the line above the message that holds %s', async (_what, firstMessageId, words) => {
    store.conversationWindow = ConversationWindowSchema.parse({ firstMessageId });
    await open();
    expect(under()).toContain(words);
  });

  it.each([
    ['no window', undefined],
    ['an id no row has', { firstMessageId: 'r99' }],
    ['a window the contract refuses', { firstMessageId: '', size: 3 }],
  ])('%s draws no line, and costs no message', async (_what, conversationWindow) => {
    store.conversationWindow = conversationWindow;
    await open();
    expect(under()).toBeNull();
    for (const words of ['First question', 'First answer', 'Second question', 'Second answer']) {
      expect(screen.getByText(words)).toBeInTheDocument();
    }
  });
});

describe('a turn, live and then reloaded (objectstack#43669)', () => {
  /** What the store holds once the third turn ran. */
  const stored = (turnId: string): Row[] => [
    ...ROWS,
    { id: 'r9', role: 'user', content: 'Third question', turnId },
    { id: 'r10', role: 'assistant', content: 'Third answer', turnId },
  ];

  it.each([
    ['the id its client sent', 'r4'],
    ['a stored row the client folded', 'r7'],
  ])('a turn that cut history, its window naming %s: the line moves, and is there after a reload', async (_what, firstMessageId) => {
    store.conversationWindow = { firstMessageId: 'r2' };
    await open();
    expect(under()).toContain('First answer');
    turn = ({ turnId, messages }) => {
      // The id the client gave the message: `r4`, its first row's, for the folded answer.
      expect(messages.map((m) => m.id)).toEqual(['r1', 'r2', 'r3', 'r4', turnId]);
      store = { messages: stored(turnId), conversationWindow: { firstMessageId } };
      return { parts: [windowPart(firstMessageId), ...text('Third answer'), turnEnd(turnId)] };
    };
    await ask('Third question');
    expect(under()).toContain('Second answer');
    await reload();
    expect(under()).toContain('Second answer');
  });

  it('a turn that cut nothing: the line goes, and stays away after a reload', async () => {
    store.conversationWindow = { firstMessageId: 'r3' };
    await open();
    expect(under()).toContain('Second question');
    turn = ({ turnId }) => {
      store = { messages: stored(turnId) };
      return { parts: [...text('Third answer'), turnEnd(turnId)] };
    };
    await ask('Third question');
    expect(under()).toBeNull();
    await reload();
    expect(under()).toBeNull();
  });

  it('nothing ran (a stopped turn end), or the stream does not say: the line stays, and after a reload the read decides', async () => {
    for (const last of [(id: string) => [turnEnd(id, { stopped: true })], () => []]) {
      store = { messages: [...ROWS], conversationWindow: { firstMessageId: 'r3' } };
      await reload();
      turn = ({ turnId }) => ({ parts: [...text('Third answer'), ...last(turnId)] });
      await ask('Third question');
      expect(under()).toContain('Second question');
      store.conversationWindow = undefined;
      await reload();
      expect(under()).toBeNull();
    }
  });

  it('a stream that broke off: the look at the store that follows takes the read\'s window, by the store\'s ids', async () => {
    await open();
    turn = ({ turnId }) => {
      store = { messages: stored(turnId), conversationWindow: { firstMessageId: 'r9' } };
      return { parts: [windowPart('r3'), ...text('Third ans')], breaks: true };
    };
    await ask('Third question');
    await waitFor(() => expect(under()).toBe('Third question'));
  });

  it('a read again under a new scope keeps the live thread, and its window finds the live message by its turn', async () => {
    const view = await open();
    let turnId = '';
    turn = (body) => {
      turnId = body.turnId;
      return { parts: [...text('Third answer'), turnEnd(turnId)] };
    };
    await ask('Third question');
    expect(under()).toBeNull();
    store = { messages: stored(turnId), conversationWindow: { firstMessageId: 'r9' } };
    const before = reads;
    view.rerender(page('ask:other'));
    await waitFor(() => expect(reads).toBe(before + 1));
    await waitFor(() => expect(under()).toBe('Third question'));
  });
});
