// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44342 — Continue, then Stop or a stream that breaks off: the text
 * streamed since Continue stays on the screen, and the answer that Continue gave
 * replaces it once the store holds it, without a reload.
 *
 * The real `useChatConversation`, `ChatPane`, `useObjectChat`,
 * `useReconcileOnError` and `<ChatbotEnhanced>` over a stubbed `fetch` that plays
 * the AI service. A resumed turn keeps its id and its earlier answer, and the
 * service rewrites that answer's turn end in place, when it takes the resume and
 * when the person stops it; the stub's store does the same.
 */

import '@testing-library/jest-dom/vitest';
// ChatPane reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { TURN_END_PART_TYPE } from '@objectstack/spec/ai';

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
import { purgeChatCaches, useChatConversation } from '../../../hooks/useChatConversation';
import { STOP_RECONCILE_DELAYS_MS } from '../../../hooks/useReconcileOnError';

window.matchMedia = ((query: string) => ({
  matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
  addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia;

const BASE = '/api/v1/ai';
const AGENTS = [{ name: 'ask', label: 'Ask' }] as unknown as AgentDescriptor[];
const TURN = 'c1';
const EARLIER = 'Twelve deals are open so far.';
const STREAMED = 'Three of them are past';
const STORED = 'Three of them are past their close date.';

type Row = Record<string, unknown>;
const end = (extra: Row = {}, turnId = TURN) => ({ reason: 'time_limit', wrapUp: true, resumable: true, resumesLeft: 2, turnId, ...extra });
/** The end the service writes on the earlier answer as it takes the resume. */
const TAKEN = end({ resumable: false, resumesLeft: 1 });
const STOPPED = end({ resumable: false, resumesLeft: 1, stopped: true });
const QUESTION: Row = { id: 'r1', role: 'user', content: 'How are the deals?', turnId: TURN };
const earlier = (turnEnd?: Row): Row => ({ id: 'r2', role: 'assistant', content: EARLIER, turnId: TURN, ...(turnEnd ? { turnEnd } : {}) });
/** The rows once the resumed answer is stored: the turn's end is on the new row alone. */
const ANSWERED = [QUESTION, earlier(), { id: 'r3', role: 'assistant', content: STORED, turnId: TURN, turnEnd: end({ reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 1 }) }];

/** The stub AI service: its rows, how the running stream ends (`ends`: at once, with this turn end), and whether it serves the stop route. */
let rows: Row[];
let onChat: (turnId: string) => void;
let stream: { breaks: () => void; words: string; ends?: Row };
let servesStop: boolean;
let reads: number;
/** The connection is down: a read of the conversation fails. */
let down: boolean;
/** The turn each chat request named, and whether it was a resume. */
let sentTurns: { turnId?: string; resume?: { turnId: string } }[];

const enc = new TextEncoder();
const sse = (chunk: unknown) => enc.encode(`data: ${JSON.stringify(chunk)}\n\n`);
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  purgeChatCaches();
  reads = 0;
  servesStop = false;
  down = false;
  sentTurns = [];
  rows = [QUESTION, earlier(end())];
  onChat = () => {};
  stream = { breaks: () => {}, words: STREAMED };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/conversations/conv-1')) {
      reads += 1;
      if (down) throw new TypeError('Failed to fetch');
      return json({ id: 'conv-1', messages: rows });
    }
    if (url.endsWith('/stop') && servesStop) {
      return json({ success: true, data: { conversationId: 'conv-1', turnId: TURN, outcome: 'stopped' } });
    }
    if (url.endsWith('/agents/ask/chat')) {
      const sent = JSON.parse(String(init?.body)) as { turnId?: string; resume?: { turnId: string } };
      sentTurns.push({ turnId: sent.turnId, resume: sent.resume });
      onChat(sent.resume?.turnId ?? sent.turnId ?? '');
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of [{ type: 'start' }, { type: 'text-start', id: 'x' }, { type: 'text-delta', id: 'x', delta: stream.words }]) {
            controller.enqueue(sse(chunk));
          }
          if (stream.ends) {
            for (const chunk of [{ type: TURN_END_PART_TYPE, data: stream.ends }, { type: 'finish' }]) controller.enqueue(sse(chunk));
            controller.close();
            return;
          }
          stream.breaks = () => controller.error(new Error('connection lost'));
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('stopped', 'AbortError')));
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } });
    }
    return new Response(null, { status: 404 });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Host() {
  const conversation = useChatConversation({ userId: 'u1', scope: 'ask', apiBase: BASE, activeId: 'conv-1' });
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

const continueButton = () => screen.queryByRole('button', { name: /^Continue/ });
const retryButton = () => screen.queryByRole('button', { name: /^Retry/ });

function ask(words: string) {
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: words } });
  fireEvent.keyDown(box, { key: 'Enter' });
}
async function open(shown = rows) {
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }}>
      <MemoryRouter><Host /></MemoryRouter>
    </I18nProvider>,
  );
  await (shown.length > 0 ? screen.findByText(String(QUESTION.content)) : screen.findByRole('textbox'));
}
/** Open the conversation, press Continue, and wait for its text; `taken` is what the store holds from then on. */
async function pressContinue(taken: Row[] = [QUESTION, earlier(TAKEN)]) {
  await open();
  onChat = () => {
    rows = taken;
  };
  fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
  await screen.findByText(stream.words);
}
async function pressStop() {
  fireEvent.click(await screen.findByRole('button', { name: 'Stop response' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull());
}
async function breakOff() {
  act(() => stream.breaks());
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull());
}
/** Let `n` more looks at the store happen. */
async function looks(n: number) {
  const until = reads + n;
  for (let i = 0; reads < until && i < 100; i += 1) await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(reads).toBe(until);
  await act(() => vi.advanceTimersByTimeAsync(50));
}
/** Every look there is, and well past the last one. */
async function everyLook() {
  await act(() => vi.advanceTimersByTimeAsync(STOP_RECONCILE_DELAYS_MS.reduce((sum, ms) => sum + ms, 0) + 60_000));
}
/** The two texts, in one bubble or in two, each drawn once. */
function expectText(...words: string[]) {
  for (const text of words) expect(screen.getAllByText(text)).toHaveLength(1);
}

describe.each([
  ['Stop', pressStop],
  ['a stream that breaks off', breakOff],
])('Continue, then %s (objectstack#44342)', (_what, leave) => {
  it.each([
    ['is behind: the end from before the Continue', [QUESTION, earlier(end())]],
    ['holds the end the service wrote as it took the resume', [QUESTION, earlier(TAKEN)]],
    ['holds the stopped end on the earlier answer', [QUESTION, earlier(STOPPED)]],
    ['holds a tool step of the resumed run, stopped there', [
      QUESTION,
      earlier(),
      { id: 'r3', role: 'assistant', turnId: TURN, content: [{ type: 'text', text: 'I will look up the dates.' }, { type: 'tool-call', toolCallId: 'k1', toolName: 'query_records', input: {} }] },
      { id: 'r4', role: 'tool', turnId: TURN, content: [{ type: 'tool-result', toolCallId: 'k1', toolName: 'query_records', output: { type: 'text', value: '{}' } }], turnEnd: STOPPED },
    ]],
  ])('the text stays while the store %s, and the stored answer replaces it', async (_state, held: Row[]) => {
    await pressContinue(held);
    const before = reads;
    await leave();
    await waitFor(() => expect(reads).toBe(before + 1));
    await looks(1);
    expectText(EARLIER, STREAMED);

    rows = ANSWERED;
    await looks(1);
    expectText(EARLIER, STORED);
    expect(screen.queryByText(STREAMED)).toBeNull();
    expect(retryButton()).toBeNull();
    // It is there: the console asks no more.
    const settled = reads;
    await everyLook();
    expect(reads).toBe(settled);
  });

  it('the answer never arrives: the text stays, and the console stops looking', async () => {
    await pressContinue();
    const before = reads;
    await leave();
    await everyLook();
    expect(reads - before).toBe(STOP_RECONCILE_DELAYS_MS.length);
    expectText(EARLIER, STREAMED);
    // The server took the resume: the end that offered it is not offered again.
    expect(continueButton()).toBeNull();
  });

  it('an answer that also ends on a limit is taken, with the end the earlier one was given', async () => {
    const last = end({ resumable: false, resumesLeft: 0 });
    rows = [QUESTION, earlier(end({ resumesLeft: 1 }))];
    await pressContinue([QUESTION, earlier(last)]);
    await leave();
    await looks(1);
    expectText(EARLIER, STREAMED);
    rows = [QUESTION, earlier(), { id: 'r3', role: 'assistant', content: STORED, turnId: TURN, turnEnd: last }];
    await looks(1);
    expectText(EARLIER, STORED);
  });

  it('after an earlier Continue that broke off: its text is no part of the answer the turn had', async () => {
    await pressContinue([QUESTION, earlier(end())]);
    await breakOff();
    await looks(1);
    stream = { breaks: () => {}, words: 'Three are past their close date, and' };
    onChat = () => {
      rows = [QUESTION, earlier(TAKEN)];
    };
    fireEvent.click(continueButton()!);
    // The two broken-off texts run on in one paragraph: no turn end stands between them.
    await screen.findByText(STREAMED + stream.words);
    await leave();
    await looks(2);
    expectText(EARLIER, STREAMED + stream.words);
    rows = ANSWERED;
    await looks(1);
    expectText(EARLIER, STORED);
    expect(screen.queryByText(stream.words, { exact: false })).toBeNull();
  });

  it('the first looks fail with the connection: the stored answer still replaces the text', async () => {
    await pressContinue();
    down = true;
    await leave();
    await looks(1);
    expectText(EARLIER, STREAMED);
    down = false;
    await looks(1);
    expectText(EARLIER, STREAMED);
    rows = ANSWERED;
    await looks(1);
    expectText(EARLIER, STORED);
    expect(retryButton()).toBeNull();
  });
});

it('an answer that streamed in this chat keeps its text the same way (objectstack#44342)', async () => {
  rows = [];
  await open([]);
  onChat = (turnId) => {
    stream.ends = end({}, turnId);
    rows = [{ ...QUESTION, turnId }, { ...earlier(end({}, turnId)), turnId }];
  };
  stream.words = EARLIER;
  ask(String(QUESTION.content));
  const next = await screen.findByRole('button', { name: /^Continue/ });
  let turn = '';
  onChat = (turnId) => {
    turn = turnId;
    rows = [rows[0], { ...rows[1], turnEnd: { ...TAKEN, turnId } }];
  };
  stream = { breaks: () => {}, words: STREAMED };
  fireEvent.click(next);
  await screen.findByText(STREAMED, { exact: false });
  await pressStop();
  await looks(1);
  expect(screen.getByText(STREAMED, { exact: false })).toBeInTheDocument();
  rows = ANSWERED.map((row) => ({ ...row, turnId: turn, ...(row.turnEnd ? { turnEnd: { ...(row.turnEnd as Row), turnId: turn } } : {}) }));
  await looks(1);
  expectText(EARLIER, STORED);
});

it('a resumed stream that broke off offers Retry until its answer is there (objectstack#44342)', async () => {
  await pressContinue();
  await breakOff();
  await waitFor(() => expect(retryButton()).toBeInTheDocument());
  await everyLook();
  expect(retryButton()).toBeInTheDocument();
});

it('a resume the service gave back may be pressed again (objectstack#44342)', async () => {
  await pressContinue([QUESTION, earlier(end())]);
  await breakOff();
  await looks(1);
  expect(continueButton()).toBeInTheDocument();
});

it('a Continue the person stopped is labelled Stopped, and offers no Continue (objectstack#44342)', async () => {
  servesStop = true;
  await pressContinue([QUESTION, earlier(end())]);
  await pressStop();
  await screen.findByText(/^Stopped/);
  await everyLook();
  expectText(EARLIER, STREAMED);
  expect(continueButton()).toBeNull();
});

describe('a turn opened from the store runs again under its own id, never its row (objectstack#44342)', () => {
  const regenerate = () => screen.findByRole('button', { name: 'Regenerate' });

  it('Retry after a Continue that broke off', async () => {
    await pressContinue();
    await breakOff();
    await waitFor(() => expect(retryButton()).toBeInTheDocument());
    fireEvent.click(retryButton()!);
    await waitFor(() => expect(sentTurns).toHaveLength(2));
    expect(sentTurns).toEqual([{ resume: { turnId: TURN } }, { turnId: TURN }]);
  });

  it('Regenerate, and the Stop of that run', async () => {
    servesStop = true;
    await open();
    fireEvent.click(await regenerate());
    await screen.findByText(STREAMED);
    expect(sentTurns).toEqual([{ turnId: TURN }]);
    rows = [QUESTION];
    await pressStop();
    await screen.findByText(/^Stopped/);
  });

  it('Regenerate once the stored thread has replaced the streamed one', async () => {
    rows = [];
    await open([]);
    ask(String(QUESTION.content));
    await screen.findByText(STREAMED);
    const { turnId } = sentTurns[0];
    rows = [{ ...QUESTION, turnId }, { id: 'r2', role: 'assistant', content: STORED, turnId }];
    await breakOff();
    await screen.findByText(STORED);
    fireEvent.click(await regenerate());
    await waitFor(() => expect(sentTurns).toHaveLength(2));
    expect(turnId).toBeTruthy();
    expect(sentTurns[1]).toEqual({ turnId });
  });
});

describe('a first run answers as before (objectstack#44342)', () => {
  /** Ask a new question; `after` gives the store's rows from the moment the turn runs. */
  async function askNext(after: (turnId: string) => Row[]) {
    await open();
    onChat = (turnId) => {
      rows = after(turnId);
    };
    ask('And next month?');
    await screen.findByText(STREAMED);
  }
  const asked = (turnId: string): Row[] => [QUESTION, earlier(end({ resumable: false })), { id: 'r3', role: 'user', content: 'And next month?', turnId }];
  const answered = (turnId: string): Row[] => [...asked(turnId), { id: 'r4', role: 'assistant', content: STORED, turnId }];

  it.each([
    ['Stop', pressStop],
    ['a stream that breaks off', breakOff],
  ])('%s: the first look takes the stored answer', async (_what, leave) => {
    await askNext(answered);
    await leave();
    await screen.findByText(STORED);
    expectText(EARLIER, STORED);
    expect(screen.queryByText(STREAMED)).toBeNull();
    expect(retryButton()).toBeNull();
  });

  it.each([
    ['Stop', pressStop, false],
    ['a stream that breaks off', breakOff, true],
  ])('%s with no answer stored: the text stays, for as many looks', async (_what, leave, offersRetry) => {
    await askNext(asked);
    const before = reads;
    await leave();
    await everyLook();
    expect(reads - before).toBe(STOP_RECONCILE_DELAYS_MS.length);
    expectText(STREAMED);
    expect(retryButton() !== null).toBe(offersRetry);
  });

  it('a stream that breaks off with the connection: the looks go on for the turn that was asked', async () => {
    await askNext(answered);
    down = true;
    await breakOff();
    await looks(1);
    expect(retryButton()).toBeInTheDocument();
    down = false;
    await looks(1);
    expectText(EARLIER, STORED);
    expect(retryButton()).toBeNull();
  });
});
