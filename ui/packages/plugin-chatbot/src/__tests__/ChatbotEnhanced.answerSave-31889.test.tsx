/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#31889 — a member keeps an assistant answer: "Save question",
 * "Save as my view", "Save as report draft", "Add as dashboard widget draft",
 * and the composer's Saved questions side panel (run again, delete).
 *
 * - Each action calls its route with the answer's turn and the tool call whose
 *   query it keeps (the turn's last object-query `source`).
 * - A refusal renders the server's reason; the manage-metadata refusal hides
 *   the two draft actions from then on.
 * - No action on a turn without a `source` (a dataset `provenance` is none),
 *   on a `readOnly` transcript, with saving off, or while the answer streams.
 */
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ChatbotEnhanced, type ChatbotEnhancedMessage } from '../ChatbotEnhanced';
import { assignTurnIds } from '../mapMessages';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

interface Call {
  url: string;
  method: string;
  body?: unknown;
}

type Reply = { status: number; body?: unknown };
type Route = (call: Call) => Reply | undefined;

const ok = (data: unknown, status = 200): Reply => ({ status, body: { success: true, data } });
const refused = (status: number, code: string, message: string, reason?: string): Reply => ({
  status,
  body: { success: false, error: { code, message, ...(reason ? { details: { reason } } : {}) } },
});

/** A stand-in for the save routes: `route` answers a call, else 404. */
function stubRoutes(route: Route) {
  const calls: Call[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const call: Call = { url, method, ...(body !== undefined ? { body } : {}) };
    calls.push(call);
    const reply = route(call) ?? { status: 404, body: { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'nope' } } };
    return {
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      statusText: String(reply.status),
      json: async () => {
        if (reply.body === undefined) throw new Error('empty');
        return reply.body;
      },
    };
  });
  vi.stubGlobal('fetch', fetchMock);
  return calls;
}

const source = (object: string) => ({ object, scope: 'visible_to_you' as const, line: `Read from ${object}` });

/** A turn whose answer ran two object queries; the second one is the kept one. */
function answerTurn(userId: string, answerId: string): ChatbotEnhancedMessage[] {
  return [
    { id: userId, role: 'user', content: 'How many open deals by stage?' },
    {
      id: answerId,
      role: 'assistant',
      content: 'There are 12 open deals.',
      toolInvocations: [
        { toolCallId: `${answerId}-call-1`, toolName: 'query_records', state: 'output-available', result: {}, answerSource: source('account') },
        { toolCallId: `${answerId}-call-2`, toolName: 'aggregate_data', state: 'output-available', result: {}, answerSource: source('deal') },
      ],
    },
  ];
}

const LIVE = assignTurnIds(answerTurn('u1', 'a1'), new Map());

/** A typed message list, so inline tool states keep their literal types. */
const msgs = (list: ChatbotEnhancedMessage[]) => list;

const openSave = (index = 0) => {
  const trigger = document.querySelectorAll('[data-answer-save-trigger]')[index] as HTMLElement;
  fireEvent.click(trigger);
};
const action = (kind: string) => document.querySelector(`[data-answer-save="${kind}"]`) as HTMLElement | null;

const VIEW_ARTIFACT = { kind: 'view', view: { object_name: 'deal', label: 'Open deals by stage', config: {} } };
const REPORT_ARTIFACT = {
  kind: 'report',
  published: false,
  drafts: [
    { type: 'dataset', name: 'open_deals_ds' },
    { type: 'report', name: 'open_deals_report' },
  ],
  dataset: {},
  report: {},
};
const WIDGET_ARTIFACT = {
  kind: 'widget',
  published: false,
  drafts: [
    { type: 'dataset', name: 'open_deals_ds' },
    { type: 'dashboard', name: 'open_deals_dash' },
  ],
  dataset: {},
  dashboard: {},
};

describe('ChatbotEnhanced answer save actions (objectstack#31889)', () => {
  it('Save question posts the turn and the tool call whose query it keeps', async () => {
    const calls = stubRoutes((c) =>
      c.method === 'POST' && c.url === '/api/v1/ai/saved-questions'
        ? ok({ question: { id: 'q1', question: 'How many open deals by stage?', source: null, agentId: null, conversationId: 'c1', turnId: 'u1', createdAt: '2026-11-29T00:00:00.000Z' } }, 201)
        : undefined,
    );
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers />);

    // Nothing is read or sent before the member asks.
    expect(calls).toHaveLength(0);
    openSave();
    fireEvent.click(action('question')!);

    await screen.findByText('Question saved. Find it under Saved questions.');
    expect(calls).toEqual([
      {
        url: '/api/v1/ai/saved-questions',
        method: 'POST',
        body: { conversationId: 'c1', turnId: 'u1', toolCallId: 'a1-call-2' },
      },
    ]);
  });

  it.each([
    ['view', VIEW_ARTIFACT, 'Saved as your view "Open deals by stage".'],
    ['report', REPORT_ARTIFACT, 'Report draft saved (open_deals_ds, open_deals_report). It is not published.'],
    ['widget', WIDGET_ARTIFACT, 'Dashboard widget draft saved (open_deals_ds, open_deals_dash). It is not published.'],
  ])('the %s action posts the artifact route under the turn with its tool call', async (kind, artifact, done) => {
    const calls = stubRoutes((c) =>
      c.method === 'POST' && c.url === '/api/v1/ai/conversations/c1/turns/u1/artifact' ? ok(artifact, 201) : undefined,
    );
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers />);

    openSave();
    fireEvent.click(action(kind)!);

    await screen.findByText(done);
    expect(calls).toEqual([
      {
        url: '/api/v1/ai/conversations/c1/turns/u1/artifact',
        method: 'POST',
        body: { kind, toolCallId: 'a1-call-2' },
      },
    ]);
  });

  it('says on the open row that report and widget results are drafts, nothing published', () => {
    stubRoutes(() => undefined);
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers />);
    openSave();
    expect(document.querySelector('[data-answer-save-drafts-note]')).toHaveTextContent(
      'Report and dashboard widget results are saved as drafts. Nothing is published from the chat.',
    );
  });

  it('the manage-metadata refusal is shown, and the draft actions are not offered again on any answer', async () => {
    const messages = assignTurnIds([...answerTurn('u1', 'a1'), ...answerTurn('u2', 'a2')], new Map());
    const calls = stubRoutes((c) =>
      c.url.endsWith('/artifact')
        ? refused(403, 'PERMISSION_DENIED', 'Forbidden', 'report_authoring_requires_manage_metadata')
        : undefined,
    );
    render(<ChatbotEnhanced messages={messages} conversationId="c1" saveAnswers />);

    openSave(0);
    fireEvent.click(action('report')!);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Saving report and dashboard drafts needs permission to manage metadata.');
    expect(alert).toHaveAttribute('data-answer-save-refusal', 'report_authoring_requires_manage_metadata');
    expect(calls).toHaveLength(1);
    expect(action('report')).toBeNull();
    expect(action('widget')).toBeNull();
    // The answer's own save actions stay.
    expect(action('question')).not.toBeNull();
    expect(action('view')).not.toBeNull();

    // The next answer offers no draft action either.
    openSave(1);
    const panels = document.querySelectorAll('[data-answer-save-panel]');
    expect(panels).toHaveLength(2);
    expect(within(panels[1] as HTMLElement).queryByText('Save as report draft')).toBeNull();
    expect(within(panels[1] as HTMLElement).getByText('Save as my view')).toBeInTheDocument();
  });

  it('any other refusal renders the server\'s reason', async () => {
    stubRoutes((c) =>
      c.url.endsWith('/artifact')
        ? refused(422, 'VALIDATION_ERROR', 'This answer is not a record list, so it cannot become a view.', 'not_a_record_list')
        : undefined,
    );
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers />);

    openSave();
    fireEvent.click(action('view')!);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This answer is not a record list, so it cannot become a view.');
    expect(alert).toHaveAttribute('data-answer-save-refusal', 'not_a_record_list');
    // Not the manage-metadata refusal: the draft actions stay.
    expect(action('report')).not.toBeNull();
  });

  it('a failure with no message says so in the chat\'s words', async () => {
    stubRoutes(() => ({ status: 500 }));
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers />);
    openSave();
    fireEvent.click(action('question')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('This answer could not be saved. Try again.');
  });

  it('the host names the AI service base the routes hang off', async () => {
    const calls = stubRoutes((c) => (c.method === 'POST' ? ok({ question: { id: 'q1' } }, 201) : undefined));
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers answerSaveApiBase="/svc/ai/" />);
    openSave();
    fireEvent.click(action('question')!);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].url).toBe('/svc/ai/saved-questions');
  });

  it('a turn stored as several assistant messages draws one Save button, keeping the turn\'s last query', async () => {
    const messages = assignTurnIds(
      msgs([
        { id: 'u1', role: 'user', content: 'Deals?' },
        {
          id: 'a1',
          role: 'assistant',
          content: 'Looking.',
          toolInvocations: [
            { toolCallId: 'early', toolName: 'aggregate_data', state: 'output-available', result: {}, answerSource: source('deal') },
          ],
        },
        { id: 'a2', role: 'assistant', content: 'There are 12 open deals.' },
      ]),
      new Map(),
    );
    const calls = stubRoutes((c) => (c.method === 'POST' ? ok({ question: { id: 'q1' } }, 201) : undefined));
    render(<ChatbotEnhanced messages={messages} conversationId="c1" saveAnswers />);

    expect(document.querySelectorAll('[data-answer-save-trigger]')).toHaveLength(1);
    openSave();
    fireEvent.click(action('question')!);
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0].body).toEqual({ conversationId: 'c1', turnId: 'u1', toolCallId: 'early' });
  });

  describe('where no save action shows', () => {
    const noSource = assignTurnIds(
      [
        { id: 'u1', role: 'user', content: 'Hi' },
        { id: 'a1', role: 'assistant', content: 'Hello!' },
      ],
      new Map(),
    );
    const datasetOnly = assignTurnIds(
      msgs([
        { id: 'u1', role: 'user', content: 'Revenue?' },
        {
          id: 'a1',
          role: 'assistant',
          content: 'Revenue is 3M.',
          toolInvocations: [
            {
              toolCallId: 'ds-1',
              toolName: 'query_dataset',
              state: 'output-available',
              result: {},
              answerSource: { kind: 'dataset', dataset: { name: 'rev', label: 'Revenue' }, measures: [], dimensions: [] } as never,
            },
          ],
        },
      ]),
      new Map(),
    );

    it.each([
      ['a turn without a source', <ChatbotEnhanced key="1" messages={noSource} conversationId="c1" saveAnswers />],
      ['a turn whose only source is a dataset provenance', <ChatbotEnhanced key="2" messages={datasetOnly} conversationId="c1" saveAnswers />],
      ['a readOnly transcript', <ChatbotEnhanced key="3" messages={LIVE} conversationId="c1" saveAnswers readOnly />],
      ['saving off', <ChatbotEnhanced key="4" messages={LIVE} conversationId="c1" />],
      ['no conversation', <ChatbotEnhanced key="5" messages={LIVE} saveAnswers />],
      [
        'an answer still streaming',
        <ChatbotEnhanced
          key="6"
          messages={LIVE.map((m) => (m.role === 'assistant' ? { ...m, streaming: true } : m))}
          conversationId="c1"
          saveAnswers
        />,
      ],
    ])('none on %s', (_name, element) => {
      const calls = stubRoutes(() => undefined);
      render(element);
      expect(document.querySelector('[data-answer-save-trigger]')).toBeNull();
      expect(calls).toHaveLength(0);
    });

    it('a restored answer with no turn shows none', () => {
      stubRoutes(() => undefined);
      const restored = assignTurnIds(answerTurn('row-1', 'row-2'), new Map([['row-1', null], ['row-2', null]]));
      render(<ChatbotEnhanced messages={restored} conversationId="c1" saveAnswers />);
      expect(document.querySelector('[data-answer-save-trigger]')).toBeNull();
    });
  });

  it('draws the Save button beside the rating thumbs when both are on', () => {
    stubRoutes((c) => (c.method === 'GET' ? ok({ feedback: null }) : undefined));
    render(<ChatbotEnhanced messages={LIVE} conversationId="c1" saveAnswers rateAnswers />);
    const bar = document.querySelector('[data-answer-save-trigger]')!.parentElement!;
    expect(bar.querySelector('[data-answer-rating="up"]')).not.toBeNull();
  });
});

describe('Saved questions side panel (objectstack#31889)', () => {
  const QUESTIONS = [
    { id: 'q1', question: 'Open deals by stage', source: source('deal'), agentId: 'ask', conversationId: 'c1', turnId: 'u1', createdAt: '2026-11-29T00:00:00.000Z' },
    { id: 'q2', question: 'Typed question', source: null, agentId: null, conversationId: null, turnId: null, createdAt: '2026-11-28T00:00:00.000Z' },
  ];

  const openPanel = async () => {
    fireEvent.click(screen.getByTestId('saved-questions-open'));
    return screen.findByTestId('saved-questions-panel');
  };

  it('lists the saved questions when opened, runs one and shows the fresh result', async () => {
    const calls = stubRoutes((c) => {
      if (c.method === 'GET' && c.url === '/api/v1/ai/saved-questions') return ok({ questions: QUESTIONS });
      if (c.method === 'POST' && c.url === '/api/v1/ai/saved-questions/q1/run') {
        return ok({ question: 'Open deals by stage', toolName: 'aggregate_data', result: 'Prospecting: 7, Negotiation: 5' });
      }
      return undefined;
    });
    render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);

    // Not read until the panel opens.
    expect(calls).toHaveLength(0);
    const panel = await openPanel();
    await within(panel).findByText('Open deals by stage');
    expect(within(panel).getByText('Typed question')).toBeInTheDocument();
    expect(calls).toEqual([{ url: '/api/v1/ai/saved-questions', method: 'GET' }]);

    fireEvent.click(within(panel).getByRole('button', { name: 'Run: Open deals by stage' }));
    await within(panel).findByText('Prospecting: 7, Negotiation: 5');
    expect(calls[1]).toEqual({ url: '/api/v1/ai/saved-questions/q1/run', method: 'POST' });
  });

  it('draws a rerun summary as a table in labels, with its query, never as JSON', async () => {
    const run = (result: unknown) =>
      stubRoutes((c) =>
        c.method === 'GET'
          ? ok({ questions: QUESTIONS })
          : ok({ question: 'Open deals by stage', toolName: 'aggregate_data', result }),
      );
    const summary = {
      rows: [
        { stage: 'closed_won', stage__label: 'Closed Won', count: 2, sum_amount: 1294000 },
        { stage: null, count: 1, sum_amount: 500, sum_amount__formatted: '$500' },
      ],
      totalGroups: 2,
      fieldLabels: { stage: 'Stage', amount: 'Amount' },
      source: {
        ...source('deal'),
        groupBy: ['stage'],
        aggregations: [{ function: 'count' }, { function: 'sum', field: 'amount' }],
      },
    };
    const cells = (panel: HTMLElement) =>
      within(panel).getAllByRole('row').map((r) => Array.from(r.children).map((c) => c.textContent));
    const runFirst = async () => {
      const { unmount } = render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);
      const panel = await openPanel();
      fireEvent.click(await within(panel).findByRole('button', { name: 'Run: Open deals by stage' }));
      await waitFor(() => expect(panel.querySelector('[data-saved-question-result]')).not.toBeNull());
      return { panel, unmount };
    };

    run(summary);
    const first = await runFirst();
    expect(cells(first.panel)).toEqual([
      ['Stage', 'Count', 'Amount Sum'],
      ['Closed Won', '2', '1,294,000'],
      ['—', '1', '$500'],
    ]);
    expect(within(first.panel).getByTestId('answer-source')).toBeInTheDocument();
    first.unmount();

    // A result that lacks a column its source names is not a table to draw.
    run({ ...summary, rows: [{ stage: 'closed_won', count: 2 }] });
    const second = await runFirst();
    expect(within(second.panel).queryByRole('table')).toBeNull();
    second.unmount();

    run({ ...summary, rows: [] });
    const third = await runFirst();
    expect(third.panel).toHaveTextContent('No data');
  });

  it('deletes a saved question and drops it from the list', async () => {
    const calls = stubRoutes((c) => {
      if (c.method === 'GET') return ok({ questions: QUESTIONS });
      if (c.method === 'DELETE' && c.url === '/api/v1/ai/saved-questions/q2') return { status: 204 };
      return undefined;
    });
    render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);
    const panel = await openPanel();
    await within(panel).findByText('Typed question');

    fireEvent.click(within(panel).getByRole('button', { name: 'Delete: Typed question' }));
    await waitFor(() => expect(within(panel).queryByText('Typed question')).toBeNull());
    expect(calls[1]).toEqual({ url: '/api/v1/ai/saved-questions/q2', method: 'DELETE' });
    expect(within(panel).getByText('Open deals by stage')).toBeInTheDocument();
  });

  it('a run refusal renders the server\'s reason', async () => {
    stubRoutes((c) => {
      if (c.method === 'GET') return ok({ questions: QUESTIONS });
      if (c.url.endsWith('/q2/run')) {
        return refused(409, 'RESOURCE_CONFLICT', 'Saved without a query', 'saved_question_has_no_query');
      }
      if (c.url.endsWith('/q1/run')) {
        return refused(422, 'VALIDATION_ERROR', 'The field stage no longer exists.', 'saved_question_run_failed');
      }
      return undefined;
    });
    render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);
    const panel = await openPanel();
    await within(panel).findByText('Typed question');

    fireEvent.click(within(panel).getByRole('button', { name: 'Run: Typed question' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Run: Open deals by stage' }));
    await within(panel).findByText('This question was saved without a query, so it cannot be run again.');
    await within(panel).findByText('The field stage no longer exists.');
    const reasons = Array.from(panel.querySelectorAll('[data-saved-question-refusal]')).map((n) =>
      n.getAttribute('data-saved-question-refusal'),
    );
    expect(reasons.sort()).toEqual(['saved_question_has_no_query', 'saved_question_run_failed']);
  });

  it('says when there are none, and when the list cannot be read', async () => {
    stubRoutes((c) => (c.method === 'GET' ? ok({ questions: [] }) : undefined));
    const { unmount } = render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);
    const panel = await openPanel();
    expect(await within(panel).findByTestId('saved-questions-empty')).toHaveTextContent(
      'No saved questions yet. Save one from an answer.',
    );
    unmount();

    stubRoutes(() => ({ status: 500 }));
    render(<ChatbotEnhanced messages={[]} conversationId="c1" saveAnswers />);
    const failedPanel = await openPanel();
    expect(await within(failedPanel).findByRole('alert')).toHaveTextContent('Saved questions could not be loaded.');
  });

  it('no panel without saving on', () => {
    render(<ChatbotEnhanced messages={[]} conversationId="c1" />);
    expect(screen.queryByTestId('saved-questions-open')).toBeNull();
  });
});
