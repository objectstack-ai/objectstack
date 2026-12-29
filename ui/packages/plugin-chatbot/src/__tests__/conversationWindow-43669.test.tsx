/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43669 — the line above the first message the assistant sees
 * directly, through the real chat runtime (`useObjectChat` over a stubbed
 * event stream) and the real `<ChatbotEnhanced>`.
 *
 * One window per conversation, and the newest turn that ran decides it. The
 * host's read of the conversation counts until a later turn says otherwise, and
 * again once a read holds that turn's end.
 */
import '@testing-library/jest-dom/vitest';
import { useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@object-ui/i18n';
import { builtInLocales } from '@object-ui/i18n/locales';
import { CONVERSATION_WINDOW_PART_TYPE, TURN_END_PART_TYPE } from '@objectstack/spec/ai';
import { ChatbotEnhanced } from '../ChatbotEnhanced';
import { toRuntimeMessages } from '../chatMessageAdapter';
import { useObjectChat, type ObjectChatMessage, type UseObjectChatOptions } from '../useObjectChat';
import type { ConversationRead } from '../chat/conversationWindow';

const API = 'https://example.test/api/v1/ai/agents/ask/chat';
const EN = 'The assistant sees the conversation from here on, and looks up earlier parts when needed';
const enc = new TextEncoder();
const sse = (chunk: unknown) => enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);

const windowPart = (data: unknown) => ({ type: CONVERSATION_WINDOW_PART_TYPE, data });
const turnEnd = (extra: Record<string, unknown> = {}) => ({
  type: TURN_END_PART_TYPE,
  data: { reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 0, turnId: 't', ...extra },
});

/** What each request's stream carries besides its text: after `start`, and at the end. `breaks` drops the connection. */
interface Turn { first?: unknown[]; last?: unknown[]; breaks?: boolean }
let turns: Turn[];
let sent: Array<{ messages: Array<Record<string, unknown>> }>;

function answer({ first = [], last = [], breaks = false }: Turn): Response {
  const chunks = [
    { type: 'start' },
    ...first,
    { type: 'text-start', id: 'x' },
    { type: 'text-delta', id: 'x', delta: `Answer ${sent.length}` },
    { type: 'text-end', id: 'x' },
    ...last,
    ...(breaks ? [] : [{ type: 'finish' }]),
  ];
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(sse(chunk));
      if (breaks) setTimeout(() => controller.error(new Error('connection lost')), 5);
      else controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' },
  });
}

beforeEach(() => {
  turns = [];
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(init?.body ?? '{}'));
    return answer(turns[sent.length - 1] ?? {});
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A restored thread: two turns, the second one's answer folded from three stored rows. */
const HISTORY: NonNullable<UseObjectChatOptions['initialMessages']> = [
  { id: 'r1', role: 'user', content: 'First question', turnId: 'client-1' },
  { id: 'r2', role: 'assistant', content: 'First answer', turnId: 'client-1' },
  { id: 'r3', role: 'user', content: 'Second question', turnId: 'client-2' },
  { id: 'r4', role: 'assistant', content: 'Second answer', turnId: 'client-2', rowIds: ['r5-tool', 'r6'] },
];
const read = (firstMessageId?: unknown, extra: Partial<ConversationRead> = {}): ConversationRead => ({
  readAt: Date.now(),
  ...(firstMessageId === undefined ? {} : { conversationWindow: { firstMessageId } }),
  ...extra,
});
/** A turn as the store holds it: the person's message, and the answer with the turn's end, or with none yet. */
const rowsOf = (turnId: string, end?: Record<string, unknown>) => [
  { id: `${turnId}-u`, role: 'user', turnId },
  { id: `${turnId}-a`, role: 'assistant', turnId, turnEnd: end ? turnEnd({ turnId, ...end }).data : null },
];

/** The hook's last answer, for a test to act on. */
const held = {} as { chat: ReturnType<typeof useObjectChat> };
function Host({ history, conversationRead }: { history?: typeof HISTORY; conversationRead?: ConversationRead }) {
  const chat = useObjectChat({ api: API, conversationId: 'c1', initialMessages: history, conversationRead, onError: () => {} });
  useLayoutEffect(() => {
    held.chat = chat;
  });
  return <ChatbotEnhanced messages={toRuntimeMessages(chat.messages)} isLoading={chat.isLoading} />;
}
const show = (props: Parameters<typeof Host>[0]) => {
  const view = render(<Host {...props} />);
  return { ...view, update: (next: Parameters<typeof Host>[0]) => view.rerender(<Host {...next} />) };
};
async function ask(text: string) {
  const before = sent.length;
  act(() => held.chat.sendMessage(text));
  await waitFor(() => {
    expect(sent.length).toBe(before + 1);
    expect(held.chat.isLoading).toBe(false);
  });
}

/** The words of the message right under the line, or null with no line; more than one line fails. */
function under(): string | null {
  const lines = screen.queryAllByRole('separator', { name: EN });
  expect(lines.length).toBeLessThanOrEqual(1);
  return lines.length === 0 ? null : (lines[0].nextElementSibling?.textContent ?? '').replace(/Copy$/, '');
}
const idOf = (text: string) => (held.chat.messages as ObjectChatMessage[]).find((m) => m.content === text)?.id ?? '';

describe('a conversation as it was read (objectstack#43669)', () => {
  it.each([
    ['a plain row', 'r3', 'Second question'],
    ['the first row of an answer', 'r4', 'Second answer'],
    ['a folded tool row', 'r5-tool', 'Second answer'],
    ['a later row of an answer', 'r6', 'Second answer'],
    ['the first message of the list', 'r1', 'First question'],
    ['a person\'s message by the id its client gave it', 'client-2', 'Second question'],
  ])('draws one line above the message that holds %s', (_what, id, text) => {
    show({ history: HISTORY, conversationRead: read(id) });
    expect(under()).toBe(text);
  });

  it.each([
    ['no window', read()],
    ['no read at all', undefined],
    ['an id no message has', read('r99')],
    ['a shape the contract refuses: an unknown key', read(undefined, { conversationWindow: { firstMessageId: 'r3', size: 60 } })],
    ['a shape the contract refuses: a number', read(3)],
    ['a null window', read(undefined, { conversationWindow: null })],
  ])('draws nothing with %s, and every message all the same', (_what, conversationRead) => {
    show({ history: HISTORY, conversationRead });
    expect(under()).toBeNull();
    for (const { content } of HISTORY) expect(screen.getByText(String(content))).toBeInTheDocument();
  });

  it('a thread without a window is drawn exactly as before', () => {
    const markup = (conversationRead?: ConversationRead) => {
      const { container } = show({ history: HISTORY, conversationRead });
      const html = container.innerHTML.replace(/(id|for|aria-controls|aria-labelledby)="[^"]*"/g, '');
      cleanup();
      return html;
    };
    expect(markup(read('r99'))).toBe(markup());
    expect(markup(read('r3'))).not.toBe(markup());
  });
});

describe('a live turn (objectstack#43669)', () => {
  it('a turn that cut history marks its window, before its answer ends, and a later window replaces it', async () => {
    show({ history: HISTORY });
    turns = [{ first: [windowPart({ firstMessageId: 'r3' })], last: [turnEnd()] }];
    await ask('Third question');
    expect(under()).toBe('Second question');

    turns.push({ first: [windowPart({ firstMessageId: idOf('Third question') })], last: [turnEnd()] });
    await ask('Fourth question');
    expect(under()).toBe('Third question');
  });

  it('a turn that cut nothing takes the mark away, the one the read gave too', async () => {
    show({ history: HISTORY, conversationRead: read('r3', { readAt: Date.now() - 1000 }) });
    expect(under()).toBe('Second question');
    turns = [{ last: [turnEnd()] }];
    await ask('Third question');
    expect(under()).toBeNull();
  });

  it.each([
    ['a stopped turn end', { last: [turnEnd({ stopped: true })] }],
    ['no turn end', {}],
    ['a turn end the contract refuses', { last: [turnEnd({ extra: 1 })] }],
    ['a stream that broke off', { breaks: true }],
  ])('%s leaves the mark where it was', async (_what, turn: Turn) => {
    show({ history: HISTORY, conversationRead: read('r3', { readAt: Date.now() - 1000 }) });
    turns = [{ first: [windowPart({ firstMessageId: 'r4' })], last: [turnEnd()] }, turn];
    await ask('Third question');
    expect(under()).toBe('Second answer');
    await ask('Fourth question');
    expect(under()).toBe('Second answer');
  });

  it('a window part the contract refuses costs the mark only: the answer is drawn', async () => {
    show({ history: HISTORY, conversationRead: read('r3', { readAt: Date.now() - 1000 }) });
    turns = [{ first: [windowPart({ first: 'r4' })], last: [turnEnd()] }];
    await ask('Third question');
    expect(under()).toBeNull();
    expect(screen.getByText('Answer 1')).toBeInTheDocument();
  });

  it('a window part from a stream that broke off counts, and the next read then decides', async () => {
    const { update } = show({ history: HISTORY });
    turns = [{ first: [windowPart({ firstMessageId: 'r3' })], breaks: true }];
    await ask('Third question');
    expect(under()).toBe('Second question');
    update({ history: HISTORY, conversationRead: read(undefined, { messages: rowsOf(idOf('Third question'), {}) }) });
    expect(under()).toBeNull();
  });

  it('a read sent before the turn said its window does not undo it', async () => {
    const { update } = show({ history: HISTORY });
    const early = read('r1', { readAt: Date.now() - 1000 });
    turns = [{ first: [windowPart({ firstMessageId: 'r3' })], last: [turnEnd()] }];
    await ask('Third question');
    update({ history: HISTORY, conversationRead: early });
    expect(under()).toBe('Second question');
  });

  it('a later read names live messages by the store\'s ids, and the line still finds them', async () => {
    const { update } = show({ history: HISTORY });
    turns = [{ last: [turnEnd()] }];
    await ask('Third question');
    const turnId = idOf('Third question');
    const messages = [
      { id: 'r7', role: 'user', turnId },
      { id: 'r8', role: 'assistant', turnId },
      { id: 'r9', role: 'tool', turnId },
      { id: 'r10', role: 'assistant', turnId, turnEnd: turnEnd({ turnId }).data },
    ];
    for (const [row, text] of [['r7', 'Third question'], ['r8', 'Answer 1'], ['r9', 'Answer 1'], ['r10', 'Answer 1']]) {
      update({ history: HISTORY, conversationRead: read(row, { messages }) });
      expect(under(), row).toBe(text);
    }
  });

  it('a thread put back from the store keeps its folded ids, and sends none of them to the server', async () => {
    const { update } = show({});
    act(() => held.chat.setMessages?.([
      { id: 'r3', role: 'user', parts: [{ type: 'text', text: 'Second question' }] },
      { id: 'r4', role: 'assistant', parts: [{ type: 'text', text: 'Second answer' }], rowIds: ['r5-tool', 'r6'] },
    ]));
    update({ conversationRead: read('r6') });
    expect(under()).toBe('Second answer');
    await ask('Third question');
    expect(sent[0].messages).toHaveLength(3);
    for (const message of sent[0].messages) expect(message).not.toHaveProperty('rowIds');
  });
});

describe('a read whose store is behind the stream (objectstack#43669)', () => {
  /** The third turn cut history down to the second answer; `turn` says how its stream went on. */
  async function thirdTurn(turn: Turn, conversationRead?: ConversationRead) {
    const view = show({ history: HISTORY, conversationRead });
    turns = [{ first: [windowPart({ firstMessageId: 'r4' })], ...turn }];
    await ask('Third question');
    return { turnId: idOf('Third question'), next: (r: ConversationRead) => view.update({ history: HISTORY, conversationRead: r }) };
  }

  it.each([
    ['does not name the turn', () => []],
    ['holds the turn without its end', (id: string) => rowsOf(id)],
    ['holds an end of the turn that the contract refuses', (id: string) => rowsOf(id, { extra: 1 })],
    ['holds another turn to its end', () => rowsOf('client-2', {})],
  ])('a stream that broke off with no turn end: a read that %s leaves the line, and one that holds its end decides', async (_what, rows) => {
    const { turnId, next } = await thirdTurn({ breaks: true });
    for (const earlier of ['r2', undefined]) {
      next(read(earlier, { messages: rows(turnId) }));
      expect(under()).toBe('Second answer');
    }
    next(read('r3', { messages: rowsOf(turnId, {}) }));
    expect(under()).toBe('Second question');
  });

  it('a turn that cut nothing: a later read that still has the old window does not bring the line back', async () => {
    const early = read('r3', { readAt: Date.now() - 1000 });
    const { update } = show({ history: HISTORY, conversationRead: early });
    turns = [{ last: [turnEnd()] }];
    await ask('Third question');
    update({ history: HISTORY, conversationRead: read('r3', { messages: rowsOf('client-2', {}) }) });
    expect(under()).toBeNull();
    // The store has the turn now, and another tab may have cut since: the read decides again.
    update({ history: HISTORY, conversationRead: read('r3', { messages: rowsOf(idOf('Third question'), {}) }) });
    expect(under()).toBe('Second question');
  });

  it('rows that name no turn: the stream\'s word stays, until the next turn says it anew', async () => {
    const { next } = await thirdTurn({ breaks: true });
    next(read('r3', { messages: [{ id: 'r9', role: 'user' }, { id: 'r10', role: 'assistant', turnId: null, turnEnd: turnEnd().data }] }));
    expect(under()).toBe('Second answer');
    turns.push({ last: [turnEnd()] });
    await ask('Fourth question');
    expect(under()).toBeNull();
  });

  it('a turn that is never stored to its end: the end of a turn sent after it lets the read decide', async () => {
    const { turnId, next } = await thirdTurn({ breaks: true });
    turns.push({ breaks: true });
    await ask('Fourth question');
    expect(under()).toBe('Second answer');
    next(read('r3', { messages: [...rowsOf(turnId), ...rowsOf(idOf('Fourth question'), {})] }));
    expect(under()).toBe('Second question');
  });

  it('a turn tried again under the same id: the read of its first run, sent earlier, does not undo what the second says', async () => {
    const { update } = show({ history: HISTORY });
    turns = [{ breaks: true }];
    await ask('Third question');
    const turnId = idOf('Third question');
    update({ history: HISTORY, conversationRead: read('r3', { readAt: Date.now() - 1000, messages: rowsOf(turnId, { reason: 'refused' }) }) });
    expect(under()).toBe('Second question');
    turns.push({ first: [windowPart({ firstMessageId: 'r4' })], breaks: true });
    act(() => void held.chat.reload());
    await waitFor(() => expect(sent).toHaveLength(2));
    await waitFor(() => expect(held.chat.isLoading).toBe(false));
    expect(sent[1]).toMatchObject({ turnId });
    expect(under()).toBe('Second answer');
    // Sent after the second run spoke, and the store still holds the first run only.
    update({ history: HISTORY, conversationRead: read('r3', { messages: rowsOf(turnId, { reason: 'refused' }) }) });
    expect(under()).toBe('Second answer');
  });

  const refused = { reason: 'refused' };
  it.each<[string, { history?: typeof HISTORY; first?: Turn[]; lastRead?: boolean }]>([
    ['the thread had it from its stream', { first: [{ last: [turnEnd(refused)] }] }],
    ['the thread had it, before a Retry that failed', { first: [{ last: [turnEnd(refused)] }, { breaks: true }] }],
    ['the thread was opened with it', {
      history: [...HISTORY.slice(0, 2), { ...HISTORY[2], id: 'client-2' }, { ...HISTORY[3], turnEnd: turnEnd(refused).data }],
    }],
    ['only the last read had it', { first: [{ breaks: true }], lastRead: true }],
  ])('a Retry of a turn whose end is stored (%s): that end does not let the read decide, the new one does', async (_what, { history = HISTORY, first, lastRead }) => {
    const { update } = show({ history });
    turns = [...(first ?? []), { first: [windowPart({ firstMessageId: 'r2' })], breaks: true }];
    if (first) await ask('Third question');
    const turnId = first ? idOf('Third question') : 'client-2';
    if (lastRead) update({ history, conversationRead: read(undefined, { readAt: Date.now() - 1000, messages: rowsOf(turnId, refused) }) });
    while (sent.length < turns.length) {
      const before = sent.length;
      act(() => void held.chat.reload());
      await waitFor(() => expect(sent).toHaveLength(before + 1));
      await waitFor(() => expect(held.chat.isLoading).toBe(false));
      expect(sent[before]).toMatchObject({ turnId });
    }
    expect(under()).toBe('First answer');
    update({ history, conversationRead: read('r1', { messages: rowsOf(turnId, refused) }) });
    expect(under()).toBe('First answer');
    for (const later of ['r1', 'r2', 'r1']) {
      update({ history, conversationRead: read(later, { messages: rowsOf(turnId, {}) }) });
      expect(under()).toBe(later === 'r1' ? 'First question' : 'First answer');
    }
  });

  it('a resumed turn has an end from before: only a new one lets the read decide', async () => {
    const before = { turnId: 'client-2', reason: 'time_limit', wrapUp: true, resumable: true, resumesLeft: 2 };
    const history: typeof HISTORY = [...HISTORY.slice(0, 3), { ...HISTORY[3], turnEnd: turnEnd(before).data }];
    const { update } = show({ history });
    turns = [{ first: [windowPart({ firstMessageId: 'r4' })], breaks: true }];
    act(() => held.chat.resumeTurn?.('client-2'));
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(held.chat.isLoading).toBe(false));
    expect(sent[0]).toMatchObject({ resume: { turnId: 'client-2' } });
    update({ history, conversationRead: read('r2', { messages: rowsOf('client-2', before) }) });
    expect(under()).toContain('Second answer');
    // The same end: `stopped` left out reads as `false`.
    update({ history, conversationRead: read('r2', { messages: rowsOf('client-2', { ...before, stopped: false }) }) });
    expect(under()).toContain('Second answer');
    update({ history, conversationRead: read('r2', { messages: rowsOf('client-2', { ...before, resumesLeft: 1 }) }) });
    expect(under()).toBe('First answer');
  });
});

describe('the line itself (objectstack#43669)', () => {
  it('reads the language pack: its words are drawn, and are the separator\'s name', () => {
    for (const [language, pack] of Object.entries(builtInLocales)) {
      const text = (pack as unknown as { chatbot: { conversationWindow: { start: string } } }).chatbot.conversationWindow.start;
      render(
        <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
          <ChatbotEnhanced messages={[{ id: 'a', role: 'user', content: 'x' }, { id: 'b', role: 'user', content: 'y', windowStart: true }]} />
        </I18nProvider>,
      );
      expect(screen.getByRole('separator', { name: text }), language).toHaveTextContent(text);
      cleanup();
    }
  });

  it('stands above a whole group of step turns, never inside it', () => {
    const step = (id: string, windowStart = false) => ({
      id, role: 'assistant' as const, content: '', windowStart,
      toolInvocations: [{ toolCallId: `call-${id}`, toolName: 'query_records', state: 'output-available' as const }],
    });
    render(<ChatbotEnhanced messages={[{ id: 'q', role: 'user', content: 'x' }, step('s1'), step('s2', true)]} />);
    const group = screen.getByTestId('assistant-step-group');
    expect(screen.getByRole('separator', { name: EN }).nextElementSibling).toBe(group);
  });

  it('never remounts a message when it comes', () => {
    const messages = [{ id: 'a', role: 'user' as const, content: 'one' }, { id: 'b', role: 'user' as const, content: 'two' }];
    const { rerender } = render(<ChatbotEnhanced messages={messages} />);
    const bubble = screen.getByText('two');
    rerender(<ChatbotEnhanced messages={[messages[0], { ...messages[1], windowStart: true }]} />);
    expect(screen.getByText('two')).toBe(bubble);
  });
});
