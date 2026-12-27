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
 *
 * objectstack#45716, objectstack#45717 — over the same service: a refused Retry or
 * Regenerate leaves the thread as it was, and the drafts a turn saved stay listed
 * under its answer when the stored thread replaces the streamed one.
 */

import '@testing-library/jest-dom/vitest';
// ChatPane reads a dropped spreadsheet through `import('@object-ui/plugin-grid')`; load it
// here so collection pays that transform, not a clocked case (check-test-source-alias).
import '@object-ui/plugin-grid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import { DRAFT_REVIEW_PART_TYPE, TURN_END_PART_TYPE } from '@objectstack/spec/ai';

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

/** `stream.ends` of a turn the service answers from its store. */
const REPLAYED: Row = {};

/** The stub AI service: its rows, how the running stream ends (`ends`: at once, with this turn end), the drafts it lists, and whether it serves the stop route. */
let rows: Row[];
let onChat: (turnId: string) => void;
let stream: { breaks: () => void; words: string; ends?: Row; drafts?: Row };
let servesStop: boolean;
let reads: number;
/** The connection is down: a read of the conversation fails. */
let down: boolean;
/** Set for a slow read of the conversation: it is answered, with the rows of its start, once this has settled. */
let slowRead: Promise<void> | undefined;
/** The turn each chat request named, and whether it was a resume. */
let sentTurns: { turnId?: string; resume?: { turnId: string } }[];
/** The thread each chat request sent: the id and the texts of each message. */
let sentThreads: [id: string, text: string][][];
/** The service refuses a chat request before any answer. */
let refuses: boolean;
/** The connection is down: a chat request reaches nobody. */
let offline: boolean;
/** The body of each publish the service was sent. */
let published: unknown[];
/** Set for a request the service holds back: its answer starts once this has settled. */
let held: Promise<void> | undefined;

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
  sentThreads = [];
  held = undefined;
  slowRead = undefined;
  refuses = false;
  offline = false;
  published = [];
  rows = [QUESTION, earlier(end())];
  onChat = () => {};
  stream = { breaks: () => {}, words: STREAMED };
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/conversations/conv-1')) {
      reads += 1;
      if (down) throw new TypeError('Failed to fetch');
      const read = json({ id: 'conv-1', messages: rows });
      if (slowRead) await slowRead;
      return read;
    }
    if (url.endsWith('/stop') && servesStop) {
      return json({ success: true, data: { conversationId: 'conv-1', turnId: TURN, outcome: 'stopped' } });
    }
    if (url.endsWith('/agents/ask/chat')) {
      const sent = JSON.parse(String(init?.body)) as {
        turnId?: string;
        resume?: { turnId: string };
        messages: { id: string; parts: { type: string; text?: string }[] }[];
      };
      sentTurns.push({ turnId: sent.turnId, resume: sent.resume });
      sentThreads.push(sent.messages.map(({ id, parts }) => [id, parts.map((part) => part.text ?? '').join('')]));
      if (offline) throw new TypeError('Failed to fetch');
      if (refuses) return new Response('Too many requests', { status: 429 });
      onChat(sent.resume?.turnId ?? sent.turnId ?? '');
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          init?.signal?.addEventListener('abort', () => controller.error(new DOMException('stopped', 'AbortError')));
          stream.breaks = () => controller.error(new Error('connection lost'));
          if (held) await held;
          if (init?.signal?.aborted) return;
          for (const chunk of [{ type: 'start' }, { type: 'text-start', id: 'x' }, { type: 'text-delta', id: 'x', delta: stream.words }]) {
            controller.enqueue(sse(chunk));
          }
          if (stream.drafts) controller.enqueue(sse({ type: DRAFT_REVIEW_PART_TYPE, id: 'draft-review', data: stream.drafts }));
          if (stream.ends) {
            // A turn answered from the store streams no turn end: nothing ran.
            const last = stream.ends === REPLAYED ? [] : [{ type: TURN_END_PART_TYPE, data: stream.ends }];
            for (const chunk of [...last, { type: 'finish' }]) controller.enqueue(sse(chunk));
            controller.close();
          }
        },
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' } });
    }
    if (url.includes('/publish')) {
      published.push(JSON.parse(String(init?.body)));
      return json({ success: true, data: {} });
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
/** The banner of a request that failed, and the notice of a typed message that was not sent. */
const failure = () => screen.queryByRole('alert');
const notSent = () => screen.queryByTestId('chat-send-error');
/** A refused Retry or Regenerate sent no message: the banner says it failed, with its Retry. */
function expectRefusedRerun() {
  expect(notSent()).toBeNull();
  expect(within(failure()!).getByRole('button', { name: /^Retry/ })).toBeEnabled();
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

describe('Retry and Regenerate of a turn that Continue carried on (objectstack#44342)', () => {
  const press = (name: 'Retry' | 'Regenerate') => fireEvent.click(screen.getAllByRole('button', { name: new RegExp(`^${name}`) }).pop()!);
  /** The service answers a known turn from its store: the turn's last answer alone, once it no longer runs. */
  function answersFromStore() {
    let answer = () => {};
    held = new Promise<void>((resolve) => {
      answer = () => {
        stream.words = String(rows[rows.length - 1].content);
        stream.ends = REPLAYED;
        resolve();
      };
    });
    return () => act(async () => answer());
  }
  const idle = () => waitFor(() => expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull());
  const running = (requests: number) => waitFor(() => expect(sentThreads).toHaveLength(requests));
  const THE_QUESTION = [['r1', QUESTION.content]];

  /** Continue, a stream that broke off, Retry: the service still runs the resume. */
  async function retry(taken?: Row[]) {
    await pressContinue(taken);
    await breakOff();
    await waitFor(() => expect(retryButton()).toBeInTheDocument());
    const answer = answersFromStore();
    press('Retry');
    await running(2);
    return answer;
  }

  /** What the thread draws: the words of each message, its steps and its controls. */
  const thread = () => [...document.querySelectorAll('.is-user, .is-assistant')].map((message) => message.textContent);
  /** The thread is what a reload draws: the rows of the store, the earlier answer's tool step with them. */
  async function expectAsStored(...words: string[]) {
    expectText(...words);
    const shown = thread();
    cleanup();
    purgeChatCaches();
    await open();
    await screen.findByText(words[words.length - 1]);
    await waitFor(() => expect(thread()).toEqual(shown));
    expect(shown.join()).toContain(STEP);
  }
  /** A look at the store is drawn: the request has ended and its read is in. */
  const settle = () => act(() => vi.advanceTimersByTimeAsync(50));

  /** The earlier answer called a tool first, as an answer that ran out of time does. */
  const STEP = '1 step';
  const CALLED: Row[] = [
    { id: 's1', role: 'assistant', turnId: TURN, content: [{ type: 'tool-call', toolCallId: 'k1', toolName: 'query_records', input: {} }] },
    { id: 's2', role: 'tool', turnId: TURN, content: [{ type: 'tool-result', toolCallId: 'k1', toolName: 'query_records', output: { type: 'text', value: '{}' } }] },
  ];
  const withStep = ([question, ...answers]: Row[]) => [question, ...CALLED, ...answers];
  const TAKEN_ROWS = withStep([QUESTION, earlier(TAKEN)]);
  const TWO = withStep(ANSWERED);
  beforeEach(() => {
    rows = withStep([QUESTION, earlier(end())]);
  });

  it('Continue, a stream that broke off, Retry: both answers, as stored', async () => {
    const answer = await retry(TAKEN_ROWS);
    expect(sentThreads[1]).toEqual(THE_QUESTION);
    await everyLook();
    rows = TWO;
    const before = reads;
    await answer();
    await idle();
    await settle();
    expect(retryButton()).toBeNull();
    await everyLook();
    // The answer is there at the first look: one read.
    expect(reads).toBe(before + 1);
    await expectAsStored(EARLIER, STORED);
  });

  it('the same when the first read after it fails: the screen stays, and the next look draws the thread', async () => {
    const answer = await retry(TAKEN_ROWS);
    rows = TWO;
    down = true;
    await answer();
    await idle();
    await settle();
    expectText(STORED);
    down = false;
    await looks(1);
    await expectAsStored(EARLIER, STORED);
  });

  it('two Continues, the second broken before its first word, Retry: three answers', async () => {
    const second: Row = { ...ANSWERED[2], turnEnd: end({ resumesLeft: 1 }) };
    const third = 'All three belong to one owner.';
    stream = { breaks: () => {}, words: STORED, ends: end({ resumesLeft: 1 }) };
    await pressContinue(withStep([QUESTION, earlier(), second]));
    await idle();
    stream = { breaks: () => {}, words: '' };
    onChat = () => {
      rows = withStep([QUESTION, earlier(), { ...second, turnEnd: end({ resumable: false, resumesLeft: 0 }) }]);
    };
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
    await running(2);
    await breakOff();
    await waitFor(() => expect(retryButton()).toBeInTheDocument());
    const answer = answersFromStore();
    press('Retry');
    await running(3);
    expect(sentThreads[2]).toEqual(THE_QUESTION);
    rows = [...withStep([QUESTION, earlier(), { ...second, turnEnd: undefined }]), { id: 'r4', role: 'assistant', content: third, turnId: TURN, turnEnd: end({ reason: 'answered', resumable: false, resumesLeft: 0 }) }];
    await answer();
    await idle();
    await settle();
    await expectAsStored(EARLIER, STORED, third);
  });

  it('Regenerate refused, then Regenerate again: the thread is drawn again, and the refusal stays said', async () => {
    rows = TWO;
    await open();
    await screen.findByText(STORED);
    refuses = true;
    press('Regenerate');
    await running(1);
    await settle();
    expectText(EARLIER, STORED);
    expectRefusedRerun();
    // Refused again, and the store cannot be read either: the question is left until a look can.
    down = true;
    press('Regenerate');
    await running(2);
    await settle();
    expect(thread()).toEqual([QUESTION.content]);
    down = false;
    await looks(1);
    expectText(EARLIER, STORED);
    expectRefusedRerun();
    refuses = false;
    const answer = answersFromStore();
    press('Regenerate');
    await running(3);
    expect(sentThreads).toEqual([THE_QUESTION, THE_QUESTION, THE_QUESTION]);
    expect(sentTurns[2]).toEqual({ turnId: TURN });
    await answer();
    await idle();
    await settle();
    expect(failure()).toBeNull();
    await expectAsStored(EARLIER, STORED);
  });

  it('a Continue that stored nothing: the earlier answer once, with its Continue', async () => {
    const answer = await retry(rows);
    await answer();
    await idle();
    await settle();
    expect(screen.queryByText(STREAMED)).toBeNull();
    expect(continueButton()).toBeInTheDocument();
    await expectAsStored(EARLIER);
  });

  it('a Continue that still runs when the service gives the earlier answer again: its own answer follows', async () => {
    const answer = await retry(TAKEN_ROWS);
    await answer();
    await idle();
    await settle();
    expectText(EARLIER);
    expect(continueButton()).toBeNull();
    rows = TWO;
    await looks(1);
    await expectAsStored(EARLIER, STORED);
  });

  it.each([
    ['Stop', pressStop],
    ['a stream that breaks off', breakOff],
  ])('Retry, then %s: the earlier answer is drawn, and the stored answer still arrives', async (_what, leave) => {
    await retry(TAKEN_ROWS);
    await leave();
    await settle();
    expectText(EARLIER);
    expect(continueButton()).toBeNull();
    rows = TWO;
    await looks(1);
    expect(retryButton()).toBeNull();
    await expectAsStored(EARLIER, STORED);
  });

  it.each(['Regenerate', 'Retry'] as const)('%s of a turn stored as two answers sends its question alone', async (name) => {
    if (name === 'Retry') {
      // The second answer ended on a limit too, and its Continue broke off.
      rows = withStep([QUESTION, earlier(), { ...ANSWERED[2], turnEnd: end({ resumesLeft: 1 }) }]);
      await pressContinue(rows);
      await breakOff();
      await waitFor(() => expect(retryButton()).toBeInTheDocument());
    } else {
      rows = TWO;
      await open();
      await screen.findByText(STORED);
    }
    const before = sentThreads.length;
    const answer = answersFromStore();
    press(name);
    await running(before + 1);
    expect(sentThreads[before]).toEqual(THE_QUESTION);
    expect(sentTurns[before]).toEqual({ turnId: TURN });
    await answer();
    await idle();
    await settle();
    await expectAsStored(EARLIER, STORED);
  });

  it('Regenerate after a Continue that finished in this chat', async () => {
    stream = { breaks: () => {}, words: STORED, ends: end({ reason: 'answered', wrapUp: false, resumable: false, resumesLeft: 1 }) };
    await pressContinue(TAKEN_ROWS);
    await idle();
    const answer = answersFromStore();
    press('Regenerate');
    await running(2);
    rows = TWO;
    expect(sentThreads[1]).toEqual(THE_QUESTION);
    await answer();
    await idle();
    await settle();
    await expectAsStored(EARLIER, STORED);
  });

  it('a second press while a request runs sends nothing', async () => {
    const asked = { ...QUESTION, id: 'q0', turnId: 'c0', content: 'How many accounts?' };
    rows = [asked, { ...ANSWERED[2], id: 'a0', turnId: 'c0', turnEnd: undefined, content: 'Forty.' }, ...TWO];
    await open();
    await screen.findByText(STORED);
    const answer = answersFromStore();
    press('Regenerate');
    await running(1);
    // The turn above still draws its own Regenerate.
    press('Regenerate');
    await settle();
    await answer();
    await idle();
    await settle();
    expect(sentThreads).toHaveLength(1);
    await expectAsStored('Forty.', EARLIER, STORED);
  });

  describe('a message sent before the thread is drawn again', () => {
    const NEXT = 'And next month?';
    const NEXT_ANSWER = 'Five more close next month.';
    /** The store from the moment the next turn runs, and once its answer is stored. */
    const asked = (turnId: string): Row[] => [...TWO, { id: 'n1', role: 'user', content: NEXT, turnId }];
    const answered = (turnId: string): Row[] => [...asked(turnId), { id: 'n2', role: 'assistant', content: NEXT_ANSWER, turnId }];

    /** Regenerate the turn stored as two answers; `next` is what the service does with the message after it. */
    async function regenerate(next: (turnId: string) => void) {
      rows = TWO;
      await open();
      await screen.findByText(STORED);
      const answer = answersFromStore();
      press('Regenerate');
      await running(1);
      onChat = next;
      return answer;
    }
    /** What the service does with the next message: it stores its answer, or it streams and has none yet. */
    let turn = '';
    const stores = (turnId: string) => { rows = answered(turnId); };
    const streams = (turnId: string) => {
      turn = turnId;
      rows = asked(turnId);
      stream = { breaks: () => {}, words: STREAMED };
    };
    /**
     * Regenerate, and `words` sent before the read that draws the thread again is in:
     * waiting in the composer (`queued`), or typed once the Regenerate has ended.
     * Returns with the next request running and that read in, which draws nothing.
     */
    async function sentBeforeTheRead(next: (turnId: string) => void, words = [NEXT], queued = true) {
      const answer = await regenerate(next);
      let readIsIn = () => {};
      slowRead = new Promise<void>((resolve) => { readIsIn = resolve; });
      const send = () => words.reduce(async (sent, text, i) => {
        await sent;
        ask(text);
        if (queued) await waitFor(() => expect(screen.getAllByTestId('composer-queued-item')).toHaveLength(i + 1));
      }, Promise.resolve());
      if (queued) await send();
      const answerNext = next === stores ? answersFromStore() : undefined;
      const before = reads;
      await answer();
      if (!queued) {
        await idle();
        await send();
      }
      await running(2);
      expect(reads).toBe(before + 1);
      slowRead = undefined;
      readIsIn();
      await settle();
      expect(screen.queryByText(EARLIER)).toBeNull();
      return answerNext ?? (async () => {});
    }

    it.each([
      ['queued while the Retry waits', true],
      ['typed right after the Retry ended', false],
    ])('%s, and answered: all answers, as stored', async (_when, queued) => {
      const answerNext = await sentBeforeTheRead(stores, [NEXT], queued);
      expectText(NEXT);
      const before = reads;
      await answerNext();
      await idle();
      await settle();
      await everyLook();
      expect(reads).toBe(before + 1);
      await expectAsStored(EARLIER, STORED, NEXT_ANSWER);
    });

    it('queued, and refused: the answers are drawn again, and the refusal stays said', async () => {
      const answer = await regenerate(() => {});
      let readIsIn = () => {};
      slowRead = new Promise<void>((resolve) => { readIsIn = resolve; });
      ask(NEXT);
      await screen.findByTestId('composer-queued-item');
      refuses = true;
      const before = reads;
      await answer();
      await running(2);
      // The first read is dropped, and the refused message starts the next one.
      await waitFor(() => expect(reads).toBe(before + 2));
      slowRead = undefined;
      readIsIn();
      await settle();
      expect(notSent()).toBeInTheDocument();
      expect(thread().join()).not.toContain(NEXT);
      await expectAsStored(EARLIER, STORED);
    });

    it('two queued, the first answered and the second refused: the first is drawn with the rest', async () => {
      const answerNext = await sentBeforeTheRead(stores, [NEXT, 'And after that?']);
      refuses = true;
      await answerNext();
      await running(3);
      await settle();
      expect(notSent()).toBeInTheDocument();
      await expectAsStored(EARLIER, STORED, NEXT_ANSWER);
    });

    it.each([
      ['Stop', pressStop],
      ['a stream that breaks off', breakOff],
    ])('queued, then %s: its text stays until its answer is stored, and then all are drawn', async (_what, leave) => {
      await sentBeforeTheRead(streams);
      await screen.findByText(STREAMED);
      await leave();
      await settle();
      expectText(STORED, STREAMED);
      expect(screen.queryByText(EARLIER)).toBeNull();
      rows = answered(turn);
      await looks(1);
      expect(screen.queryByText(STREAMED)).toBeNull();
      expect(retryButton()).toBeNull();
      await expectAsStored(EARLIER, STORED, NEXT_ANSWER);
    });

    it('queued, broken off, and its own Retry answered: all answers, as stored', async () => {
      await sentBeforeTheRead(streams);
      await screen.findByText(STREAMED);
      await breakOff();
      await waitFor(() => expect(retryButton()).toBeInTheDocument());
      onChat = stores;
      const answerNext = answersFromStore();
      press('Retry');
      await running(3);
      await answerNext();
      await idle();
      await settle();
      await expectAsStored(EARLIER, STORED, NEXT_ANSWER);
    });

    it('CONTROL: once the thread is drawn, a message that is answered reads nothing', async () => {
      const answer = await regenerate(stores);
      await answer();
      await idle();
      await settle();
      expectText(EARLIER, STORED);
      const before = reads;
      ask(NEXT);
      const answerNext = answersFromStore();
      await running(2);
      await answerNext();
      await idle();
      await everyLook();
      expectText(EARLIER, STORED, NEXT_ANSWER);
      expect(reads).toBe(before);
    });
  });

  it('CONTROL: Regenerate of a turn with one answer is sent and shown as before, and reads nothing', async () => {
    rows = [QUESTION, earlier(end())];
    await open();
    const before = reads;
    const answer = answersFromStore();
    press('Regenerate');
    await running(1);
    expect(sentThreads[0]).toEqual(THE_QUESTION);
    expect(screen.queryByText(EARLIER)).toBeNull();
    await answer();
    await idle();
    await everyLook();
    expectText(EARLIER);
    expect(reads).toBe(before);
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

/** What the thread draws, message by message. */
const drawn = () => [...document.querySelectorAll('.is-user, .is-assistant')].map((message) => message.textContent);
const composer = () => (screen.getByRole('textbox') as HTMLTextAreaElement).value;
const pressLast = (name: string) => fireEvent.click(screen.getAllByRole('button', { name }).pop()!);

describe('a refused Retry or Regenerate leaves the thread as it was (objectstack#45716)', () => {
  /** Ask in this chat, so that the composer knows the words, and let the answer finish. */
  async function askAndRead() {
    rows = [];
    await open([]);
    onChat = (turnId) => {
      stream.ends = end({ reason: 'answered', resumable: false }, turnId);
      rows = [{ ...QUESTION, turnId }, { ...earlier(), turnId }];
    };
    stream.words = EARLIER;
    ask(String(QUESTION.content));
    await screen.findByRole('button', { name: 'Regenerate' });
  }

  it.each([
    ['the service refuses it', () => { refuses = true; }],
    ['the connection is down', () => { offline = true; }],
  ])('Regenerate of a turn with one answer, and %s', async (_why, fails) => {
    await askAndRead();
    const before = drawn();
    const read = reads;
    fails();
    pressLast('Regenerate');
    await waitFor(() => expect(failure()).toBeInTheDocument());
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(sentTurns).toHaveLength(2);
    expectRefusedRerun();
    expect(drawn()).toEqual(before);
    expectText(String(QUESTION.content), EARLIER);
    // The question was asked and answered: it is no message to send again.
    expect(composer()).toBe('');
    expect(reads).toBe(read);

    refuses = false;
    offline = false;
    stream.words = STORED;
    fireEvent.click(retryButton()!);
    await screen.findByText(STORED);
    expect(sentTurns[2]).toEqual(sentTurns[0]);
    expectText(String(QUESTION.content), STORED);
    expect(failure()).toBeNull();
  });

  it('Regenerate of a turn opened from the store', async () => {
    await open();
    const before = drawn();
    refuses = true;
    pressLast('Regenerate');
    await waitFor(() => expect(failure()).toBeInTheDocument());
    expectRefusedRerun();
    expect(drawn()).toEqual(before);
    expect(continueButton()).toBeInTheDocument();
  });

  it('Retry of a first run that broke off before its first word: the question stays, with its Retry', async () => {
    rows = [];
    await open([]);
    held = new Promise(() => {});
    ask(String(QUESTION.content));
    await waitFor(() => expect(sentTurns).toHaveLength(1));
    rows = [{ ...QUESTION, turnId: sentTurns[0].turnId }];
    await breakOff();
    await waitFor(() => expect(retryButton()).toBeInTheDocument());
    refuses = true;
    fireEvent.click(retryButton()!);
    await waitFor(() => expect(sentTurns).toHaveLength(2));
    await waitFor(() => expect(failure()).toBeInTheDocument());
    expectRefusedRerun();
    expect(drawn()).toEqual([QUESTION.content]);
    expect(composer()).toBe('');

    refuses = false;
    held = undefined;
    fireEvent.click(retryButton()!);
    await screen.findByText(STREAMED);
    expect(sentTurns[2]).toEqual(sentTurns[0]);
    expectText(String(QUESTION.content));
  });

  it('a refused Continue puts no question back in the composer, and offers no Retry of the whole turn', async () => {
    await askAndRead();
    cleanup();
    purgeChatCaches();
    rows = [];
    stream = { breaks: () => {}, words: EARLIER };
    await open([]);
    onChat = (turnId) => {
      stream.ends = end({}, turnId);
      rows = [{ ...QUESTION, turnId }, { ...earlier(end({}, turnId)), turnId }];
    };
    ask(String(QUESTION.content));
    const next = await screen.findByRole('button', { name: /^Continue/ });
    refuses = true;
    fireEvent.click(next);
    await waitFor(() => expect(failure()).toBeInTheDocument());
    expect(notSent()).toBeNull();
    expect(retryButton()).toBeNull();
    expect(continueButton()).toBeEnabled();
    expectText(String(QUESTION.content), EARLIER);
    expect(composer()).toBe('');
  });

  it.each([
    ['answered', false],
    ['refused', true],
  ])('CONTROL: after a Regenerate that was %s, a refused message is still taken off, and its words are back in the composer', async (_how, refused) => {
    await askAndRead();
    refuses = refused;
    pressLast('Regenerate');
    await waitFor(() => expect(sentTurns).toHaveLength(2));
    await screen.findByRole('button', { name: 'Regenerate' });
    refuses = true;
    ask('And next month?');
    await waitFor(() => expect(notSent()).toBeInTheDocument());
    expect(retryButton()).toBeNull();
    expect(drawn().join()).not.toContain('And next month?');
    expect(composer()).toBe('And next month?');
  });
});

describe('the drafts a turn saved stay listed when the stored thread is drawn (objectstack#45717)', () => {
  const draft = (name: string, version: string): Row => ({
    type: 'object', name, package: 'acme', label: name, version,
    verdict: { publishable: true, refusals: [], advisories: [] }, verdictRead: 'save',
    review: { changes: '/studio/acme/data?changes=review', item: `/studio/acme/metadata/object/${name}?review=1` },
  });
  const DRAFTS = { drafts: [draft('acme_invoice', 'v1'), draft('acme_payment', 'v1')] };
  const idle = () => waitFor(() => expect(screen.queryByRole('button', { name: 'Stop response' })).toBeNull());
  let turn = '';
  const inTurn = (stored: Row[]) => stored.map((row) => ({ ...row, turnId: turn, ...(row.turnEnd ? { turnEnd: { ...(row.turnEnd as Row), turnId: turn } } : {}) }));

  /** Ask, and read the drafts under the answer; `ends` ends the stream, and without it the answer still streams. */
  async function askForDrafts(ends?: Row) {
    rows = [];
    await open([]);
    stream = { breaks: () => {}, words: ends ? EARLIER : STREAMED, drafts: DRAFTS };
    onChat = (turnId) => {
      turn = turnId;
      if (ends) stream.ends = { ...ends, turnId };
      rows = inTurn(ends ? [QUESTION, earlier(ends)] : [QUESTION]);
    };
    ask(String(QUESTION.content));
    await screen.findByTestId('draft-review-card');
    onChat = () => {};
  }
  /** One card, under the last answer, with the drafts it had. */
  function expectCard() {
    const card = screen.getByTestId('draft-review-card');
    expect([...document.querySelectorAll('.is-assistant')].pop()).toContainElement(card);
    expect(within(card).getAllByTestId('draft-review-row').map((row) => row.textContent)).toEqual([
      expect.stringContaining('acme_invoice'),
      expect.stringContaining('acme_payment'),
    ]);
  }

  it.each([
    ['Stop', pressStop],
    ['a stream that breaks off', breakOff],
  ])('%s, and the stored answer replaces the streamed one', async (_what, leave) => {
    await askForDrafts();
    await leave();
    await looks(1);
    expectCard();
    rows = inTurn([QUESTION, { id: 'r2', role: 'assistant', content: STORED }]);
    await looks(1);
    expectText(STORED);
    expect(screen.queryByText(STREAMED)).toBeNull();
    expectCard();
  });

  it('a draft published from the card is not offered again, and the other one is', async () => {
    await askForDrafts();
    fireEvent.click(screen.getByRole('button', { name: 'Publish the draft acme_invoice' }));
    await screen.findByText('Published');
    expect(published).toEqual([expect.objectContaining({ draftVersion: 'v1' })]);
    rows = inTurn([QUESTION, { id: 'r2', role: 'assistant', content: STORED }]);
    await pressStop();
    await screen.findByText(STORED);
    expectCard();
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish the draft acme_invoice' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Publish the draft acme_payment' })).toBeEnabled();
  });

  it('Regenerate of a turn that Continue carried on: drawn without the new answer, then with it', async () => {
    await askForDrafts(end());
    stream = { breaks: () => {}, words: STREAMED };
    fireEvent.click(await screen.findByRole('button', { name: /^Continue/ }));
    await screen.findByText(STREAMED, { exact: false });
    expectCard();
    rows = inTurn([QUESTION, earlier(TAKEN)]);
    await breakOff();
    await waitFor(() => expect(retryButton()).toBeInTheDocument());
    // The service still runs the Continue, and gives the earlier answer again.
    stream = { breaks: () => {}, words: EARLIER, ends: REPLAYED };
    fireEvent.click(retryButton()!);
    await waitFor(() => expect(sentTurns).toHaveLength(3));
    await idle();
    await act(() => vi.advanceTimersByTimeAsync(50));
    expectText(EARLIER);
    expectCard();
    rows = inTurn(ANSWERED);
    await looks(1);
    expectText(EARLIER, STORED);
    expectCard();
  });

  it('Regenerate of a turn with one answer, given again from the store', async () => {
    await askForDrafts(end({ reason: 'answered', resumable: false }));
    await idle();
    let answer = () => {};
    held = new Promise<void>((resolve) => { answer = resolve; });
    stream = { breaks: () => {}, words: STORED, ends: REPLAYED };
    pressLast('Regenerate');
    await waitFor(() => expect(sentTurns).toHaveLength(2));
    // The answer the card sat under is off the screen until the new one is there.
    expect(screen.queryByTestId('draft-review-card')).toBeNull();
    await act(async () => answer());
    await screen.findByText(STORED);
    await idle();
    expectCard();
  });

  it('Regenerate stopped halfway: no card under the text that still streams, and the card under the stored answer', async () => {
    await askForDrafts(end({ reason: 'answered', resumable: false }));
    await idle();
    stream = { breaks: () => {}, words: STREAMED };
    pressLast('Regenerate');
    await screen.findByText(STREAMED);
    expect(screen.queryByTestId('draft-review-card')).toBeNull();
    await pressStop();
    await screen.findByText(EARLIER);
    expectCard();
  });

  it('Regenerate refused: the card stays, and a draft already published with it', async () => {
    await askForDrafts(end({ reason: 'answered', resumable: false }));
    await idle();
    fireEvent.click(screen.getByRole('button', { name: 'Publish the draft acme_invoice' }));
    await screen.findByText('Published');
    refuses = true;
    pressLast('Regenerate');
    await waitFor(() => expect(failure()).toBeInTheDocument());
    expectCard();
    expect(screen.getByText('Published')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish the draft acme_invoice' })).toBeNull();
  });

  it('Regenerate that saves the drafts anew lists its own, to be published as they are now', async () => {
    await askForDrafts(end({ reason: 'answered', resumable: false }));
    await idle();
    fireEvent.click(screen.getByRole('button', { name: 'Publish the draft acme_invoice' }));
    await screen.findByText('Published');
    stream = { breaks: () => {}, words: STORED, drafts: { drafts: [draft('acme_invoice', 'v2')] } };
    pressLast('Regenerate');
    await screen.findByText(STORED);
    await screen.findByTestId('draft-review-card');
    rows = inTurn([QUESTION, { id: 'r2', role: 'assistant', content: STORED }]);
    const before = reads;
    await pressStop();
    await waitFor(() => expect(reads).toBe(before + 1));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.getAllByTestId('draft-review-row')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Publish the draft acme_invoice' }));
    await screen.findByText('Published');
    expect(published[1]).toEqual(expect.objectContaining({ draftVersion: 'v2' }));
  });

  it('the card stays under its own answer, and the next turn, which saved nothing, draws none', async () => {
    await askForDrafts(end({ reason: 'answered', resumable: false }));
    await idle();
    const before = rows;
    stream = { breaks: () => {}, words: STREAMED };
    let next = '';
    onChat = (turnId) => {
      next = turnId;
      rows = [...before, { id: 'n1', role: 'user', content: 'And next month?', turnId }];
    };
    ask('And next month?');
    await screen.findByText(STREAMED);
    rows = [...rows, { id: 'n2', role: 'assistant', content: STORED, turnId: next }];
    await pressStop();
    await screen.findByText(STORED);
    const card = screen.getByTestId('draft-review-card');
    expect(card.closest('.is-assistant')).toHaveTextContent(EARLIER);
  });
});
