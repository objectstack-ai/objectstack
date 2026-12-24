// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #42990 — running an agent over existing records from its page: pick, confirm
 * from the host's numbers, watch, stop. The host is a stub on `fetch` whose
 * every answer the contract's schemas parse first; the picker is the real one.
 */

import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import {
  AiAgentBackgroundSchema,
  AiAgentBatchErrorSchema,
  AiAgentBatchPreviewSchema,
  AiAgentBatchProblemReasonSchema,
  AiAgentBatchQuerySchema,
  AiAgentBatchRefusalReasonSchema,
  AiAgentBatchSchema,
  AiAgentBatchesResponseSchema,
  type AiAgentBackground,
  type AiAgentBatch,
  type AiAgentBatchPreview,
} from '@objectstack/spec/api';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { AdapterCtx } from '@object-ui/react';
import { AGENT_BATCH_POLL_MS } from './agent-batch-api.js';
import { AgentBatchPanel, batchDurationText, batchProblemText, batchRefusalText } from './AgentBatchPanel';
import type { AgentBackgroundState } from './agent-run-state';

/** The agents the metadata list serves, one row for each package that holds one. */
let agents: () => Promise<unknown[]>;
vi.mock('../useMetadata', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../useMetadata')>()),
  useMetadataClient: () => ({ list: () => agents() }),
}));

const WRITE_BACK = { object: 'support_ticket', field: 'ai_summary' };

const background = (notRunningReason?: AiAgentBackground['notRunningReason']): AgentBackgroundState => ({
  status: 'ready',
  data: AiAgentBackgroundSchema.parse({
    agentName: 'ticket_summarizer',
    account: { id: 'usr_ai', name: 'Ticket AI', owner: { id: 'usr_1' }, permissionSets: [], state: 'ok' },
    switch: { enabled: true },
    ...(notRunningReason ? { notRunningReason } : {}),
    canChange: true,
  }) as AiAgentBackground,
});

const SCHEMA = {
  name: 'support_ticket',
  label: 'Ticket',
  nameField: 'subject',
  fields: {
    subject: { type: 'text', label: 'Subject' },
    status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
    ai_summary: { type: 'textarea', label: 'AI Summary' },
    due_at: { type: 'datetime', label: 'Due' },
    created_at: { type: 'datetime', label: 'Created', system: true },
  },
};

const TICKETS = [
  { id: 'T-1', subject: 'Printer offline', status: 'open' },
  { id: 'T-2', subject: 'Wrong invoice', status: 'open' },
  { id: 'T-3', subject: 'Blank page', status: 'open' },
];

const PREVIEW: AiAgentBatchPreview = {
  object: 'support_ticket',
  total: 3,
  notReadable: 1,
  fields: ['ai_summary'],
  overwrites: 2,
  timeEstimate: { minSeconds: 1500, maxSeconds: 7200, sampledRuns: 12 },
  averageCreditsPerRun: 4.2,
  expiresAfterSeconds: 86_400,
};

const batch = (over: Partial<AiAgentBatch> = {}): AiAgentBatch => ({
  id: 'b1',
  agentName: 'ticket_summarizer',
  object: 'support_ticket',
  fields: ['ai_summary'],
  status: 'running',
  startedBy: { id: 'usr_1', name: 'Mia' },
  startedAt: '2026-12-22T06:10:00.000Z',
  expiresAt: '2026-12-23T06:10:00.000Z',
  total: 3,
  done: 0,
  failed: 0,
  skipped: 0,
  // The running record is one of the remaining ones, as the contract counts them.
  remaining: 3,
  running: 1,
  ...over,
});

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const ok = (schema: { parse(v: unknown): unknown }, data: unknown) => json(200, { success: true, data: schema.parse(data) });
const refused = (status: number, code: string, message: string, reason?: string) =>
  json(status, {
    success: false,
    error: AiAgentBatchErrorSchema.parse({ code, message, httpStatus: status, ...(reason ? { details: { reason } } : {}) }),
  });

/** The host: what each route answers now, and what it was asked. */
let host: {
  list: () => Response | Promise<Response>;
  one: (id: string) => Response;
  preview: () => Response;
  start: () => Response;
  stop: () => Response;
};
/** `package` is what `?package=` said, absent when the call sent no query. */
let calls: Array<{ method: string; tail: string; package?: string; body?: unknown }>;

const listed = (...batches: AiAgentBatch[]) => () =>
  ok(AiAgentBatchesResponseSchema, { batches: batches.map(({ problems: _p, ...b }) => b) });

beforeEach(() => {
  calls = [];
  agents = async () => [{ name: 'ticket_summarizer', _packageId: 'app.support' }];
  const unexpected = () => json(500, {});
  host = { list: listed(), one: unexpected, preview: () => ok(AiAgentBatchPreviewSchema, PREVIEW), start: unexpected, stop: unexpected };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init: RequestInit = {}) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = init.method ?? 'GET';
      const [tail, query] = (url.split('/api/v1/ai/agents/ticket_summarizer/batches')[1] ?? url).split('?');
      calls.push({ method, tail, ...(query ? AiAgentBatchQuerySchema.parse(Object.fromEntries(new URLSearchParams(query))) : {}), ...(init.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (method === 'GET') return tail === '' ? host.list() : host.one(tail.slice(1));
      if (tail === '/preview') return host.preview();
      return tail === '' ? host.start() : host.stop();
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const find = vi.fn();
const adapter = { getObjectSchema: async () => SCHEMA, find } as unknown as React.ContextType<typeof AdapterCtx>;

function open(props: Partial<React.ComponentProps<typeof AgentBatchPanel>> = {}, tickets: Array<{ id: string }> = TICKETS) {
  find.mockReset();
  find.mockImplementation(async (_object: string, query?: { $filter?: { id?: { $in?: string[] } } }) => {
    const ids = query?.$filter?.id?.$in;
    const data = ids ? tickets.filter((t) => ids.includes(t.id)) : tickets;
    return { data, total: data.length };
  });
  return render(
    <AdapterCtx.Provider value={adapter}>
      <AgentBatchPanel agentName="ticket_summarizer" writeBack={WRITE_BACK} published background={background()} {...props} />
    </AdapterCtx.Provider>,
  );
}

const pickButton = () => screen.findByTestId<HTMLButtonElement>('agent-batch-pick');

/** Open the picker, take the whole page, confirm: the preview dialog follows. */
async function pickAll() {
  const button = await pickButton();
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  const dialog = await screen.findByTestId('record-picker-dialog');
  expect(dialog.textContent).toContain('Pick Ticket records to run on');
  await within(dialog).findByText('Printer offline');
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /select all/i }));
  fireEvent.click(within(dialog).getByTestId('record-picker-confirm'));
}

const counts = () =>
  Object.fromEntries(
    Array.from(screen.getByTestId('agent-batch-counts').children, (c) => [c.querySelector('dt')!.textContent, c.querySelector('dd')!.textContent]),
  );

describe('#42990 AgentBatchPanel', () => {
  it('picks records, shows the preview, starts, follows the progress and stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onEnded = vi.fn();
    open({ onEnded });
    expect((await screen.findByTestId('agent-batch-panel')).textContent).toContain('as “Ticket AI”');
    await pickAll();

    const dialog = await screen.findByTestId('agent-batch-confirm');
    await within(dialog).findByText('Run on 3 Ticket records?');
    expect(calls.at(-1)).toEqual({
      method: 'POST',
      tail: '/preview',
      body: { object: 'support_ticket', recordIds: ['T-1', 'T-2', 'T-3'] },
    });
    expect(screen.getByTestId('agent-batch-confirm-records').textContent).toBe('3');
    expect(screen.getByTestId('agent-batch-confirm-not-readable').textContent).toContain('1, skipped: “Ticket AI” has no read access');
    expect(screen.getByTestId('agent-batch-confirm-writes').textContent).toBe('“AI Summary”');
    expect(screen.getByTestId('agent-batch-confirm-overwrites').textContent).toContain('2 already filled in');
    expect(screen.getByTestId('agent-batch-confirm-time').textContent).toContain('About 25 minutes to 2 hours, possibly longer');
    expect(screen.getByTestId('agent-batch-confirm-limits').textContent).toContain('within 24 hours');
    expect(screen.getByTestId('agent-batch-confirm-credits').textContent).toBe(
      'Past runs averaged 4.2 credits per record. Actual use depends on each run.',
    );

    host.start = () => ok(AiAgentBatchSchema, batch());
    host.one = () => ok(AiAgentBatchSchema, batch({ done: 1, remaining: 2 }));
    fireEvent.click(screen.getByTestId('agent-batch-start'));
    await screen.findByTestId('agent-batch-stop');
    expect(calls.at(-1)).toEqual({ method: 'POST', tail: '', body: { object: 'support_ticket', recordIds: ['T-1', 'T-2', 'T-3'] } });
    expect(counts()).toEqual({ Done: '0', Failed: '0', Skipped: '0', 'Running now': '1', 'Not run yet': '2' });
    expect(screen.queryByTestId('agent-batch-pick')).toBeNull();

    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
    await waitFor(() => expect(counts()).toEqual({ Done: '1', Failed: '0', Skipped: '0', 'Running now': '1', 'Not run yet': '1' }));
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('1');

    // Stopped with one record still in flight: read on until it ends.
    host.stop = () => ok(AiAgentBatchSchema, batch({ status: 'stopped', done: 1, remaining: 2, stoppedBy: { id: 'usr_2', name: 'Lee' } }));
    fireEvent.click(screen.getByTestId('agent-batch-stop'));
    await waitFor(() => expect(screen.getByTestId('agent-batch-ended').textContent).toBe(
      'Stopped by Lee. The record that was running when the batch stopped may still be written.',
    ));
    expect(calls.some((c) => c.method === 'POST' && c.tail === '/b1/stop')).toBe(true);
    expect(onEnded).not.toHaveBeenCalled();

    host.one = () =>
      ok(AiAgentBatchSchema, batch({ status: 'stopped', done: 2, remaining: 1, running: 0, endedAt: '2026-12-22T06:20:00.000Z', stoppedBy: { id: 'usr_2', name: 'Lee' } }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)));
    await waitFor(() => expect(counts()).toEqual({ Done: '2', Failed: '0', Skipped: '0', 'Never run': '1' }));
    expect(onEnded).toHaveBeenCalledTimes(1);
    expect((await pickButton()).disabled).toBe(false);
  });

  it('refuses more than 500 picked records before asking the host', async () => {
    const many = Array.from({ length: 501 }, (_, i) => ({ id: `T-${i}`, subject: i === 0 ? 'Printer offline' : `Ticket ${i}`, status: 'open' }));
    open({}, many);
    await pickAll();
    expect((await screen.findByTestId('agent-batch-notice')).textContent).toBe(
      'You picked 501 records. One batch takes at most 500: open the list again and clear some.',
    );
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('does not offer the same start again when its answer never arrived', async () => {
    open();
    await pickAll();
    host.start = () => {
      throw new TypeError('network');
    };
    host.list = listed(batch());
    host.one = () => ok(AiAgentBatchSchema, batch());
    fireEvent.click(await screen.findByTestId('agent-batch-start'));
    expect((await screen.findByTestId('agent-batch-notice')).textContent).toContain('the batch may have started');
    expect(screen.queryByTestId('agent-batch-confirm')).toBeNull();
    expect(await screen.findByTestId('agent-batch-stop')).toBeTruthy();
  });

  it.each([
    [undefined, null],
    [0.02, 'Past runs averaged 0.1 credits per record. Actual use depends on each run.'],
    [1, 'Past runs averaged 1 credit per record. Actual use depends on each run.'],
    [12.6, 'Past runs averaged 13 credits per record. Actual use depends on each run.'],
  ])('shows a credit average of %s only as a measurement', async (averageCreditsPerRun, text) => {
    host.preview = () => ok(AiAgentBatchPreviewSchema, { ...PREVIEW, averageCreditsPerRun });
    open();
    await pickAll();
    await screen.findByTestId('agent-batch-start');
    expect(screen.queryByTestId('agent-batch-confirm-credits')?.textContent ?? null).toBe(text);
  });

  it('says why a preview was refused, and starts nothing', async () => {
    host.preview = () => refused(409, 'RESOURCE_CONFLICT', 'Conflict', 'object_mismatch');
    open();
    await pickAll();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Nothing was started: the published version now writes to another object; reload the page and pick again.',
    );
    expect(screen.queryByTestId('agent-batch-start')).toBeNull();
  });

  it('says in words that the routes went away between the list and the preview', async () => {
    host.preview = () => json(501, {});
    open();
    await pickAll();
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Nothing was started: this environment does not run AI agents in the background.',
    );
  });

  it('draws nothing until the list has answered', async () => {
    let answer!: (list: Response) => void;
    host.list = () => new Promise<Response>((resolve) => (answer = resolve));
    const { container } = open();
    await waitFor(() => expect(calls).toContainEqual({ method: 'GET', tail: '' }));
    expect(container.textContent).toBe('');
    answer(listed()());
    expect(await pickButton()).toBeTruthy();
  });

  it('reads the names of many records in chunks, and asks again for the ones a failed read left out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const tickets = Array.from({ length: 120 }, (_, i) => ({ id: `T-${i}`, subject: `Ticket number ${i}`, status: 'open' }));
    const ended = batch({
      status: 'completed',
      endReason: 'paused',
      total: 120,
      skipped: 120,
      remaining: 0,
      running: 0,
      endedAt: '2026-12-22T06:58:00.000Z',
      problems: tickets.map((t) => ({ runId: `r-${t.id}`, recordId: t.id, status: 'skipped', reason: 'paused' })),
    });
    host.list = listed(ended);
    host.one = () => ok(AiAgentBatchSchema, ended);
    open({}, tickets);
    const answerNames = find.getMockImplementation()!;
    let down = true;
    find.mockImplementation(async (object: string, query?: { $filter?: { id?: { $in?: string[] } } }) => {
      if (down && query?.$filter?.id?.$in?.includes('T-60')) throw new Error('network');
      return answerNames(object, query);
    });
    const table = await screen.findByTestId('agent-batch-problems');
    await within(table).findByText('Ticket number 0');
    const asked = () => find.mock.calls.map(([, query]) => query?.$filter?.id?.$in).filter(Boolean) as string[][];
    expect(asked().map((ids) => ids.length)).toEqual([50, 50, 20]);
    expect(within(table).queryByText('Ticket number 60')).toBeNull();

    down = false;
    await vi.advanceTimersByTimeAsync(AGENT_BATCH_POLL_MS);
    await within(table).findByText('Ticket number 60');
    expect(asked().slice(3).map((ids) => [ids.length, ids[0]])).toEqual([[50, 'T-50']]);
  });

  it('names each failed or skipped record with its reason, and lists the earlier batches', async () => {
    const newest = batch({
      status: 'completed',
      done: 1,
      failed: 1,
      skipped: 1,
      remaining: 0,
      running: 0,
      endedAt: '2026-12-22T06:58:00.000Z',
      problems: [
        { runId: 'r2', recordId: 'T-2', status: 'failed', reason: 'record_changed' },
        { runId: 'r9', recordId: 'T-9', status: 'skipped', reason: 'expired' },
      ],
    });
    host.list = listed(newest, batch({ id: 'b0', status: 'stopped', total: 200, done: 63, remaining: 137, running: 0 }));
    host.one = () => ok(AiAgentBatchSchema, newest);
    open();
    const table = await screen.findByTestId('agent-batch-problems');
    await within(table).findByText('Wrong invoice');
    const rows = within(table).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').map((c) => c.textContent));
    expect(rows).toEqual([
      ['Wrong invoice', 'Failed', batchProblemText('record_changed')],
      ['T-9', 'Skipped', 'the batch ran out of time'],
    ]);
    expect(screen.getByTestId('agent-batch-earlier').textContent).toContain('63 done · 0 failed · 0 skipped · 137 never run');
  });

  it('says why the host ended a batch, and nothing for a word it does not know', async () => {
    const ended = (endReason: string) => batch({ status: 'completed', skipped: 3, remaining: 0, running: 0, endReason });
    host.list = listed(ended('budget_exhausted'));
    host.one = () => ok(AiAgentBatchSchema, ended('budget_exhausted'));
    open();
    expect((await screen.findByTestId('agent-batch-ended')).textContent).toBe('Ended early: the AI budget is used up.');
    cleanup();
    host.list = listed(ended('a_newer_word'));
    host.one = () => ok(AiAgentBatchSchema, ended('a_newer_word'));
    open();
    await screen.findByTestId('agent-batch-current');
    expect(screen.queryByTestId('agent-batch-ended')).toBeNull();
  });

  it.each([
    ['a caller who is not an administrator', () => refused(403, 'PERMISSION_DENIED', 'No')],
    ['a deployment that serves no batches', () => refused(501, 'NOT_IMPLEMENTED', 'No')],
  ])('draws no section for %s', async (_who, list) => {
    host.list = list;
    open();
    await waitFor(() => expect(screen.queryByTestId('agent-batch-panel')).toBeNull());
    expect(calls).toHaveLength(1);
  });

  it('offers to read again when the list could not be read', async () => {
    host.list = () => json(503, {});
    open();
    const retry = within(await screen.findByTestId('agent-batch-unreadable')).getByRole('button', { name: 'Try again' });
    host.list = listed();
    fireEvent.click(retry);
    await waitFor(() => expect(screen.queryByTestId('agent-batch-unreadable')).toBeNull());
  });

  it.each([
    [{ background: background('paused') }, 'background runs are paused'],
    [{ background: background('no_seat') }, 'the AI service account has no seat'],
    [{ published: false, writeBack: undefined }, 'this agent is not published yet'],
    [{ writeBack: undefined }, 'the published version does not say where to write its answer'],
  ])('keeps the pick button off, with the reason', async (props, reason) => {
    open(props);
    expect((await screen.findByTestId('agent-batch-blocked')).textContent).toBe(`Records cannot be picked now: ${reason}.`);
    expect((await pickButton()).disabled).toBe(true);
  });

  const sharedName = async () => [
    { name: 'ticket_summarizer', _packageId: 'app.support' },
    { name: 'ticket_summarizer', _packageId: 'app.sales' },
  ];

  it('runs the agent of the package the page shows when two hold the name: all five calls name it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    agents = sharedName;
    open({ packageId: 'app.sales' });
    await pickAll();
    expect(screen.queryByTestId('agent-batch-blocked')).toBeNull();
    host.start = () => ok(AiAgentBatchSchema, batch({ packageId: 'app.sales' }));
    host.one = () => ok(AiAgentBatchSchema, batch({ packageId: 'app.sales', done: 1, remaining: 2 }));
    host.stop = () =>
      ok(AiAgentBatchSchema, batch({ packageId: 'app.sales', status: 'stopped', done: 1, remaining: 2, running: 0, stoppedBy: { id: 'usr_1' } }));
    fireEvent.click(await screen.findByTestId('agent-batch-start'));
    await screen.findByTestId('agent-batch-stop');
    await act(async () => void (await vi.advanceTimersByTimeAsync(AGENT_BATCH_POLL_MS)));
    fireEvent.click(await screen.findByTestId('agent-batch-stop'));
    await screen.findByTestId('agent-batch-ended');
    expect(calls.map((c) => [c.method, c.tail, c.package])).toEqual([
      ['GET', '', 'app.sales'],
      ['POST', '/preview', 'app.sales'],
      ['POST', '', 'app.sales'],
      ['GET', '/b1', 'app.sales'],
      ['POST', '/b1/stop', 'app.sales'],
    ]);
  });

  it('names no package for an agent that none holds', async () => {
    open();
    await pickAll();
    await screen.findByTestId('agent-batch-start');
    expect(calls.map((c) => [c.tail, c.package])).toEqual([['', undefined], ['/preview', undefined]]);
  });

  const otherRuns =
    'Nothing was started: the agent named “ticket_summarizer” in another package is running a batch, and the two take turns. Try again when it has finished.';
  const thisRuns = 'Nothing was started: another batch of this agent is still running.';
  it.each([
    ['the other package’s agent, when this list shows none running', sharedName, listed(batch({ status: 'completed', done: 3, remaining: 0, running: 0 })), otherRuns],
    ['this agent, when its own list shows the running batch', sharedName, listed(batch()), thisRuns],
    ['this agent, when no other package holds the name', async () => [{ name: 'ticket_summarizer', _packageId: 'app.sales' }], listed(), thisRuns],
    ['this agent, when the list cannot be read again', sharedName, () => json(503, {}), thisRuns],
  ])('says whose batch is in the way of a start: %s', async (_whose, holders, listAfter, words) => {
    agents = holders;
    host.start = () => refused(409, 'RESOURCE_CONFLICT', 'Conflict', 'batch_running');
    host.one = () => ok(AiAgentBatchSchema, batch());
    open({ packageId: 'app.sales' });
    await pickAll();
    const start = await screen.findByTestId('agent-batch-start');
    host.list = listAfter;
    fireEvent.click(start);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(words));
  });

  it('needs no trigger: an agent without one can still run a batch', async () => {
    open({ background: background('no_trigger') });
    const button = await pickButton();
    await waitFor(() => expect(button.disabled).toBe(false));
    expect(screen.queryByTestId('agent-batch-blocked')).toBeNull();
  });

  it.each(['en', 'zh-CN'])('has its own words for every reason (%s)', async (locale) => {
    await loadStudioCatalogue(locale);
    const isText = (text: string) => expect(text).not.toMatch(/^engine\.|undefined|\{/);
    for (const reason of AiAgentBatchProblemReasonSchema.options) isText(batchProblemText(reason, locale));
    for (const reason of AiAgentBatchRefusalReasonSchema.options) isText(batchRefusalText(reason, locale));
    // No save started a batch, so no reason may name one.
    for (const reason of ['expired', 'agent_changed'] as const) {
      expect(batchProblemText(reason, locale)).not.toMatch(/save|保存/);
    }
  });

  it('says a time in minutes, and in hours from ninety minutes on', () => {
    expect([20, 60, 1500, 3600, 5280, 5400, 86_400].map((s) => batchDurationText(s))).toEqual([
      'less than a minute',
      '1 minute',
      '25 minutes',
      '1 hour',
      '88 minutes',
      '1.5 hours',
      '24 hours',
    ]);
  });
});
