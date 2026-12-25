// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40905 — the run history of a customer agent (frame 5) and the reads behind
 * it; #40917 — what started each run, the skipped status with its reason and
 * chain start, and the filter chips as the route's own filters. Fixtures are
 * parsed by the contract's `AiAgentRunsResponseSchema` first.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, renderHook, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import {
  AiAgentRunErrorSchema,
  AiAgentRunFailureReasonSchema,
  AiAgentRunSkipReasonSchema,
  AiAgentRunsResponseSchema,
  type AiAgentRun,
} from '@objectstack/spec/api';
import { loadStudioCatalogue } from '@object-ui/i18n/namespaces/studio';
import { AgentRunsPanel, RECENT_RUNS_COUNT, failureReasonText, skipReasonText } from './AgentRunsPanel';
import {
  AGENT_RUNS_FILTERS,
  fetchAgentRuns,
  runAgent,
  runsQueryFor,
  useAgentRuns,
  type AgentRunsSelection,
  type AgentRunsState,
} from './agent-run-api';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const run = (id: string, over: Partial<AiAgentRun> = {}): AiAgentRun => ({
  id,
  agentName: 'ticket_summarizer',
  version: 'published',
  definitionVersion: '3',
  object: 'support_ticket',
  recordId: `T-${id}`,
  field: 'ai_summary',
  startedBy: { id: 'usr_1', name: 'Elon' },
  startedAt: '2026-12-12T10:41:00.000Z',
  durationMs: 4200,
  status: 'succeeded',
  dryRun: false,
  writeBack: 'written',
  ...over,
});

const RUNS = AiAgentRunsResponseSchema.parse({
  runs: [
    run('1024'),
    run('1019', { version: 'draft', definitionVersion: undefined, dryRun: true, writeBack: 'preview', durationMs: 3800 }),
    run('0998', {
      status: 'failed',
      writeBack: 'refused',
      error: { code: 'PERMISSION_DENIED', message: 'You may not edit the field ai_summary.' },
    }),
    run('0997', { dryRun: true, writeBack: 'preview', startedBy: { id: 'usr_2', name: 'Mia' } }),
    run('0990', {
      status: 'failed',
      writeBack: 'none',
      durationMs: undefined,
      error: { code: 'INTERNAL_ERROR', message: 'The model call timed out.' },
    }),
    run('0980'),
  ],
  nextCursor: 'c2',
}).runs as AiAgentRun[];

const ready = (runs: AiAgentRun[], nextCursor?: string): AgentRunsState => ({
  status: 'ready',
  runs,
  nextCursor,
  loadingMore: false,
});

const rows = () => screen.getAllByTestId('agent-runs-row');

describe('#40905 AgentRunsPanel — full list (frame 5)', () => {
  it('shows one row per run: status, start, what started it, whose identity, record, version, write, web searches, credits, duration', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    expect(rows()).toHaveLength(RUNS.length);
    const first = within(rows()[0]).getAllByRole('cell').map((c) => c.textContent);
    expect(first).toHaveLength(10);
    expect(first[0]).toContain('Done');
    expect(first[2]).toBe('Test run');
    expect(first[3]).toBe('Elon');
    expect(first[4]).toBe('T-1024');
    expect(first[5]).toBe('Published v3');
    expect(first[6]).toBe('Written');
    expect(first[7]).toBe('');
    expect(first[8]).toBe('—');
    expect(first[9]).toBe('4.2 s');
    expect(within(rows()[1]).getAllByRole('cell')[5].textContent).toBe('Draft');
    expect(within(rows()[4]).getAllByRole('cell')[9].textContent).toBe('—');
  });

  it('asks the host for the chip’s selection instead of narrowing the loaded rows', () => {
    const onSelectionChange = vi.fn();
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" onSelectionChange={onSelectionChange} />);
    const chips = within(screen.getByRole('group', { name: 'Filter runs' })).getAllByRole('button');
    expect(chips.map((c) => c.textContent)).toEqual(['All', 'Background', 'Existing records', 'Test runs', 'Written', 'Skipped', 'Failed']);
    fireEvent.click(screen.getByRole('button', { name: 'Skipped' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith({ filter: 'skipped' });
    // The rows on screen are the read's: a chip alone never hides one.
    expect(rows()).toHaveLength(RUNS.length);
  });

  it('marks the chip of the selection it was given', () => {
    render(<AgentRunsPanel state={ready([])} variant="full" selection={{ filter: 'background' }} />);
    expect(screen.getByRole('button', { name: 'Background' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('puts a failed run’s reason on a line under its row, and never shows a reply', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    const reasons = screen.getAllByTestId('agent-runs-reason').map((r) => r.textContent);
    expect(reasons).toEqual(['Why: You may not edit the field ai_summary.', 'Why: The model call timed out.']);
  });

  it('tells a batch’s run apart, and gives its skip reason without naming a save (#42990)', () => {
    const batchRun = run('2001', { trigger: 'batch', status: 'skipped', skipReason: 'expired', writeBack: 'none', durationMs: undefined });
    render(<AgentRunsPanel state={ready([batchRun])} variant="full" />);
    expect(within(rows()[0]).getAllByRole('cell')[2].textContent).toBe('Existing records');
    expect(screen.getByTestId('agent-runs-reason').textContent).toBe('Why: the batch ran out of time');
  });

  it('carries the same runs as stacked rows for phone width, a failed one with its reason', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items).toHaveLength(RUNS.length);
    expect(items[2].textContent).toContain('Why: You may not edit the field ai_summary.');
    expect(items[0].textContent).not.toContain('Why:');
  });

  it('offers the next page when the read has one, and refreshes on request', () => {
    const onLoadMore = vi.fn();
    const onRefresh = vi.fn();
    render(<AgentRunsPanel state={ready(RUNS, 'c2')} variant="full" onLoadMore={onLoadMore} onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole('button', { name: /load more/i }));
    fireEvent.click(screen.getByRole('button', { name: /refresh/i }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('says so when there are no runs, and when the filter leaves none', () => {
    const { unmount } = render(<AgentRunsPanel state={ready([])} variant="full" />);
    expect(screen.getByTestId('agent-runs-empty')).toBeTruthy();
    unmount();
    render(<AgentRunsPanel state={ready([])} variant="full" selection={{ filter: 'failed' }} />);
    expect(screen.getByTestId('agent-runs-filtered-empty')).toBeTruthy();
  });

  it('shows the no-AI-service sentence on an edition that cannot run, not an empty list', () => {
    render(<AgentRunsPanel state={{ status: 'not_configured' }} variant="full" />);
    expect(screen.getByTestId('agent-run-not-configured')).toBeTruthy();
    expect(screen.queryByTestId('agent-runs-empty')).toBeNull();
  });
});

describe('#40917 AgentRunsPanel — background runs', () => {
  const BACKGROUND = AiAgentRunsResponseSchema.parse({
    runs: [
      run('2001', {
        trigger: 'record_update',
        startedBy: { id: 'usr_ai', name: 'Ticket AI' },
        status: 'skipped',
        skipReason: 'chain_cap',
        chainRootRunId: '1990',
        writeBack: 'none',
        durationMs: undefined,
      }),
      run('2000', { trigger: 'record_create', startedBy: { id: 'usr_ai', name: 'Ticket AI' } }),
      run('1999', {
        trigger: 'record_update',
        startedBy: undefined,
        status: 'skipped',
        skipReason: 'no_account',
        writeBack: 'none',
        durationMs: undefined,
      }),
    ],
  }).runs as AiAgentRun[];

  it('shows what started a background run and the account it ran as', () => {
    render(<AgentRunsPanel state={ready(BACKGROUND)} variant="full" />);
    const created = within(rows()[1]).getAllByRole('cell').map((c) => c.textContent);
    expect(created[2]).toBe('Record created');
    expect(created[3]).toBe('Ticket AI');
  });

  it('shows a skipped run as skipped, with no write and no duration, and its reason under the row', () => {
    render(<AgentRunsPanel state={ready(BACKGROUND)} variant="full" />);
    const skipped = within(rows()[0]).getAllByRole('cell').map((c) => c.textContent);
    expect(skipped[0]).toContain('Skipped');
    expect(skipped[2]).toBe('Record updated');
    expect(skipped[6]).toBe('—');
    expect(skipped[8]).toBe('—');
    const reasons = screen.getAllByTestId('agent-runs-reason').map((r) => r.textContent);
    expect(reasons[0]).toContain('the chain reached its limit of 5 runs');
    expect(reasons[1]).toContain('no AI service account is bound');
    // A no_account skip ran as nobody.
    expect(within(rows()[2]).getAllByRole('cell')[3].textContent).toBe('—');
  });

  it('links a run a bound refused to its chain start, and asks for that chain', () => {
    const onSelectionChange = vi.fn();
    render(<AgentRunsPanel state={ready(BACKGROUND)} variant="full" onSelectionChange={onSelectionChange} />);
    const links = within(screen.getByTestId('agent-runs-table')).getAllByTestId('agent-runs-chain-root');
    // Only the chain-cap row: a no_account skip has no chain.
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toBe('run 1990');
    fireEvent.click(links[0]);
    expect(onSelectionChange).toHaveBeenLastCalledWith({ filter: 'all', chainRootRunId: '1990' });
  });

  it('shows the chain being read as a chip that clears back to every run', () => {
    const onSelectionChange = vi.fn();
    render(
      <AgentRunsPanel
        state={ready(BACKGROUND)}
        variant="full"
        selection={{ filter: 'all', chainRootRunId: '1990' }}
        onSelectionChange={onSelectionChange}
      />,
    );
    expect(screen.getByTestId('agent-runs-chain-filter').textContent).toContain('Chain from run 1990');
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Show every run again' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith({ filter: 'all' });
  });

  it('carries the skip reason and the chain start on the phone rows too', () => {
    render(<AgentRunsPanel state={ready(BACKGROUND)} variant="full" />);
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[0].textContent).toContain('the chain reached its limit of 5 runs');
    expect(items[0].textContent).toContain('chain start');
    expect(items[0].textContent).toContain('Record updated');
  });
});

describe('#41499 AgentRunsPanel — how many web searches each run ran', () => {
  // `webSearches` is a count only (ADR-0164 point 7), absent on a run recorded
  // before the count: that run shows an empty cell, never a made-up 0.
  const SEARCH_RUNS = AiAgentRunsResponseSchema.parse({
    runs: [run('2001', { webSearches: 3 }), run('2002', { webSearches: 0 }), run('2003'), run('2004', { webSearches: 1200 })],
  }).runs as AiAgentRun[];

  it('has a web searches column holding the count, empty for a run with none recorded', () => {
    render(<AgentRunsPanel state={ready(SEARCH_RUNS)} variant="full" />);
    expect(screen.getByRole('columnheader', { name: 'Web searches' })).toBeTruthy();
    expect(screen.getAllByTestId('agent-runs-web-searches').map((c) => c.textContent)).toEqual(['3', '0', '', '1,200']);
  });

  it('writes the count in the display locale, not the machine locale', () => {
    // The count's digits follow `useDisplayLocale()` (en-US here); 1,200 would
    // read 1.200 under a German machine locale if it came from toLocaleString(undefined).
    render(<AgentRunsPanel state={ready([SEARCH_RUNS[3]])} variant="full" />);
    expect(screen.getByTestId('agent-runs-web-searches').textContent).toBe((1200).toLocaleString('en-US'));
  });

  it('carries the count on the phone rows, and says nothing for a run with none recorded', () => {
    render(<AgentRunsPanel state={ready(SEARCH_RUNS)} variant="full" />);
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[0].textContent).toContain('Web searches: 3');
    expect(items[1].textContent).toContain('Web searches: 0');
    expect(items[2].textContent).not.toContain('Web searches');
  });

  it('has the column and the phone line in Chinese', async () => {
    // The zh catalogue loads lazily: in hand before the first render.
    await loadStudioCatalogue('zh');
    render(<AgentRunsPanel state={ready(SEARCH_RUNS)} variant="full" locale="zh-CN" />);
    expect(screen.getByRole('columnheader', { name: '搜索次数' })).toBeTruthy();
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[0].textContent).toContain('联网搜索 3 次');
  });
});

describe('#41633 AgentRunsPanel — what each run cost in AI credits', () => {
  // `creditsUsed` (cloud#6012) is absent on a run recorded before the cost and
  // on a skipped run: that row reads "not measured", never a made-up 0. The
  // token counts beside it are never shown (ADR-0057 D5).
  const CREDIT_RUNS = AiAgentRunsResponseSchema.parse({
    runs: [
      run('3001', { creditsUsed: 12.4, promptTokens: 4000, completionTokens: 900, totalTokens: 4900 }),
      run('3002', { creditsUsed: 0 }),
      run('3003'),
      run('3004', { creditsUsed: 1530 }),
    ],
  }).runs as AiAgentRun[];

  it('has a credits column with the cost, and a dash that says not measured when none was recorded', () => {
    render(<AgentRunsPanel state={ready(CREDIT_RUNS)} variant="full" />);
    expect(screen.getByRole('columnheader', { name: 'Credits' })).toBeTruthy();
    const cells = screen.getAllByTestId('agent-runs-credits');
    expect(cells.map((c) => c.textContent)).toEqual(['12', '0', '—', '1,530']);
    const dash = cells[2].querySelector('[data-not-measured]');
    expect(dash?.getAttribute('title')).toBe('Not measured');
    expect(cells[1].querySelector('[data-not-measured]')).toBeNull();
  });

  it('shows no token count anywhere', () => {
    render(<AgentRunsPanel state={ready(CREDIT_RUNS)} variant="full" />);
    const table = screen.getByTestId('agent-runs-table');
    expect(table.textContent).not.toMatch(/4,?900|4,?000|token/i);
  });

  it('carries the cost on the phone rows, and says nothing for a run with none recorded', () => {
    render(<AgentRunsPanel state={ready(CREDIT_RUNS)} variant="full" />);
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[0].textContent).toContain('12 credits');
    expect(items[1].textContent).toContain('0 credits');
    expect(items[2].textContent).not.toContain('credits');
  });

  it('has the column and the phone line in Chinese', async () => {
    await loadStudioCatalogue('zh');
    render(<AgentRunsPanel state={ready(CREDIT_RUNS)} variant="full" locale="zh-CN" />);
    expect(screen.getByRole('columnheader', { name: '积分' })).toBeTruthy();
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[3].textContent).toContain('1,530 积分');
  });
});

describe('#40905 AgentRunsPanel — recent strip', () => {
  it('shows the newest runs only, and opens the full list', () => {
    const onShowAll = vi.fn();
    render(<AgentRunsPanel state={ready(RUNS)} variant="recent" onShowAll={onShowAll} />);
    const items = within(screen.getByTestId('agent-runs-recent-list')).getAllByRole('listitem');
    expect(items).toHaveLength(RECENT_RUNS_COUNT);
    expect(items[1].textContent).toContain('Draft · Preview');
    fireEvent.click(screen.getByRole('button', { name: /all runs/i }));
    expect(onShowAll).toHaveBeenCalledTimes(1);
  });
});

describe('#40905 fetchAgentRuns — what each answer reads as', () => {
  const answer = (status: number, body: unknown) =>
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
  // Every fake body is parsed by the contract's own schema first.
  const page = (data: unknown) => ({ success: true, data: AiAgentRunsResponseSchema.parse(data) });
  const fail = (error: unknown) => ({ success: false, error: AiAgentRunErrorSchema.parse(error) });

  it('reads a page of runs, asking the closed query set', async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify(page({ runs: [] })), { status: 200 }));
    vi.stubGlobal('fetch', spy);
    const result = await fetchAgentRuns('ticket_summarizer', { limit: 50, cursor: 'c2' });
    expect(result).toEqual({ kind: 'ok', data: { runs: [] } });
    const url = new URL(String((spy.mock.calls[0] as unknown[])[0]), 'http://x');
    expect(url.pathname).toMatch(/\/api\/v1\/ai\/agents\/ticket_summarizer\/runs$/);
    expect([...url.searchParams.keys()].sort()).toEqual(['cursor', 'limit']);
  });

  it('sends each chip as the route’s own filter', async () => {
    const asked: Record<string, string>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = new URL(String(input), 'http://x');
        asked.push(Object.fromEntries(url.searchParams));
        return new Response(JSON.stringify(page({ runs: [] })), { status: 200 });
      }),
    );
    for (const filter of AGENT_RUNS_FILTERS) await fetchAgentRuns('a', runsQueryFor({ filter }));
    await fetchAgentRuns('a', runsQueryFor({ filter: 'all', chainRootRunId: '1990' } satisfies AgentRunsSelection));
    expect(asked).toEqual([
      {},
      { trigger: 'background' },
      { trigger: 'batch' },
      { trigger: 'test_panel' },
      { writeBack: 'written' },
      { status: 'skipped' },
      { status: 'failed' },
      { chainRootRunId: '1990' },
    ]);
  });

  it("names the agent's package as the route's `package` when given, and nothing when not (#42611)", async () => {
    const asked: Record<string, string>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        asked.push(Object.fromEntries(new URL(String(input), 'http://x').searchParams));
        return new Response(JSON.stringify(page({ runs: [] })), { status: 200 });
      }),
    );
    await fetchAgentRuns('a', { package: 'com.acme.alpha', limit: 50, cursor: 'c2' });
    await fetchAgentRuns('a', { limit: 50 });
    expect(asked).toEqual([{ package: 'com.acme.alpha', limit: '50', cursor: 'c2' }, { limit: '50' }]);
  });

  it('escapes the agent name into one path segment', async () => {
    const spy = vi.fn(async () => new Response(JSON.stringify(page({ runs: [] })), { status: 200 }));
    vi.stubGlobal('fetch', spy);
    await fetchAgentRuns('a/b c?d');
    const url = String((spy.mock.calls[0] as unknown[])[0]);
    expect(url).toMatch(/\/api\/v1\/ai\/agents\/a%2Fb%20c%3Fd\/runs$/);
  });

  it('reads 501 and a route the service lacks as not configured, and an unknown agent as refused', async () => {
    answer(501, fail({ code: 'NOT_IMPLEMENTED', message: 'no AI' }));
    expect((await fetchAgentRuns('a')).kind).toBe('not_configured');
    answer(404, fail({ code: 'ROUTE_NOT_FOUND', message: 'Route Not Found' }));
    expect((await fetchAgentRuns('a')).kind).toBe('not_configured');
    answer(404, fail({ code: 'RESOURCE_NOT_FOUND', message: 'No such agent' }));
    const unknown = await fetchAgentRuns('a');
    expect(unknown.kind).toBe('refused');
    expect(unknown.kind === 'refused' && unknown.error.code).toBe('RESOURCE_NOT_FOUND');
  });

  it('reads a gateway answer and a page the contract does not describe as unknown, not refused', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 504 })));
    expect(await fetchAgentRuns('a')).toEqual({ kind: 'unknown', status: 504 });
    answer(504, { success: false, error: { code: 'TIMEOUT', message: 'Upstream request timed out' } });
    expect(await fetchAgentRuns('a')).toEqual({ kind: 'unknown', status: 504, message: 'Upstream request timed out' });
    answer(200, { success: true, data: { runs: [{ id: 'r1' }] } });
    expect((await fetchAgentRuns('a')).kind).toBe('unknown');
  });
});

describe('[#41708] every skip reason the run contract names has a sentence', () => {
  // The words a host records when a queued run starts (condition_not_met,
  // field_locked, expired), its own cap on one agent (agent_run_cap) and a run
  // that cannot search (web_search_unavailable) joined the closed set; the panel must say each in words, never echo its key.
  for (const locale of ['en', 'zh']) {
    it(`in ${locale}`, () => {
      for (const reason of AiAgentRunSkipReasonSchema.options) {
        const text = skipReasonText(reason, locale);
        expect(text, reason).not.toMatch(/^engine\.agentRun\.skip\./);
        expect(text.length, reason).toBeGreaterThan(0);
      }
    });
  }
});

describe('[#44115] a run skipped at the agent’s own monthly credit limit says so', () => {
  it.each([
    ['en', 'this agent reached its monthly credit limit'],
    ['zh', '这个 AI 员工已达本月积分上限'],
  ])('in %s, from the route’s answer to the row', async (locale, sentence) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({
        success: true,
        data: {
          runs: [
            run('3101', {
              trigger: 'record_update', status: 'skipped', skipReason: 'agent_credit_limit', writeBack: 'none', durationMs: undefined,
            }),
          ],
        },
      }), { status: 200 })),
    );
    const result = await fetchAgentRuns('ticket_summarizer');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    render(<AgentRunsPanel state={ready(result.data.runs as AiAgentRun[])} variant="full" locale={locale} />);
    expect(screen.getByTestId('agent-runs-reason').textContent).toContain(sentence);
    // The organization's budget is another cause, with another remedy.
    expect(skipReasonText('budget_exhausted', locale)).not.toBe(sentence);
  });
});

describe('a skip word newer than the bundle reads as a skipped run with no reason', () => {
  // A host newer than this console can record a skip word the bundle's enum
  // does not hold yet. The page is not parsed through the contract here: the
  // point is a body the bundle's schema refuses as sent.
  const NEW_WORD = 'a_word_from_a_newer_host';
  const answerPage = (runs: unknown[]) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ success: true, data: { runs, nextCursor: 'c2' } }), { status: 200 })),
    );
  const skippedWith = (id: string, skipReason: unknown, over: Record<string, unknown> = {}) => ({
    ...run(id, { trigger: 'record_update', status: 'skipped', writeBack: 'none', durationMs: undefined }),
    skipReason,
    ...over,
  });

  it('lists every run of the page, the unknown one as skipped with no reason line', async () => {
    expect(AiAgentRunSkipReasonSchema.safeParse(NEW_WORD).success).toBe(false);
    answerPage([run('3002'), skippedWith('3001', NEW_WORD), skippedWith('3000', 'no_account')]);
    const result = await fetchAgentRuns('ticket_summarizer');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.data.runs.map((r) => r.id)).toEqual(['3002', '3001', '3000']);
    expect(result.data.nextCursor).toBe('c2');
    expect(result.data.runs[1].status).toBe('skipped');
    expect(result.data.runs[1]).not.toHaveProperty('skipReason');
    expect(result.data.runs[2].skipReason).toBe('no_account');

    render(<AgentRunsPanel state={ready(result.data.runs as AiAgentRun[], result.data.nextCursor)} variant="full" />);
    expect(rows()).toHaveLength(3);
    expect(within(rows()[1]).getAllByRole('cell')[0].textContent).toContain('Skipped');
    // Only the known word has a reason line, and the new word is never echoed.
    const reasons = screen.getAllByTestId('agent-runs-reason').map((r) => r.textContent);
    expect(reasons).toHaveLength(1);
    expect(reasons[0]).toContain('no AI service account is bound');
    expect(screen.queryByText(new RegExp(NEW_WORD))).toBeNull();
  });

  it('still reads any other shape off the contract as unknown', async () => {
    // An unknown word on a run that is not skipped.
    answerPage([run('3002'), { ...run('3001'), skipReason: NEW_WORD }]);
    expect((await fetchAgentRuns('a')).kind).toBe('unknown');
    // A skip word that is not a string.
    answerPage([run('3002'), skippedWith('3001', 7)]);
    expect((await fetchAgentRuns('a')).kind).toBe('unknown');
    // An unknown word beside another field off the contract.
    answerPage([run('3002'), skippedWith('3001', NEW_WORD, { writeBack: 'a_new_outcome' })]);
    expect((await fetchAgentRuns('a')).kind).toBe('unknown');
    // An unknown status, whatever its skip word.
    answerPage([run('3002'), skippedWith('3001', NEW_WORD, { status: 'a_new_status' })]);
    expect((await fetchAgentRuns('a')).kind).toBe('unknown');
  });
});

describe('[#42135] a failed run says why in the display language, from its failure word', () => {
  const ENGLISH = 'The agent or its background runs were turned off while the run ran, so the reply was not written.';
  const failed = (id: string, error: Record<string, unknown>) =>
    AiAgentRunsResponseSchema.parse({
      runs: [run(id, { trigger: 'record_update', status: 'failed', writeBack: 'none', error: error as AiAgentRun['error'] })],
    }).runs[0] as AiAgentRun;
  const reasonLines = () => screen.getAllByTestId('agent-runs-reason').map((r) => r.textContent);

  for (const locale of ['en', 'zh']) {
    it(`has a sentence for every failure word the run contract names, in ${locale}`, async () => {
      await loadStudioCatalogue(locale);
      for (const reason of AiAgentRunFailureReasonSchema.options) {
        const text = failureReasonText(reason, locale);
        expect(text, reason).not.toMatch(/^engine\.agentRun\.failure\./);
        expect(text.length, reason).toBeGreaterThan(0);
        if (locale === 'zh') expect(text, reason).toMatch(/[\u4e00-\u9fff]/);
      }
    });
  }

  it('shows the word in Chinese, never the English sentence, in a Chinese console', async () => {
    await loadStudioCatalogue('zh');
    render(
      <AgentRunsPanel
        state={ready([failed('4001', { code: 'PERMISSION_DENIED', message: ENGLISH, reason: 'turned_off' })])}
        variant="full"
        locale="zh-CN"
      />,
    );
    expect(reasonLines()).toEqual(['原因：运行期间 AI 员工或它的后台运行被关闭，回答没有写入']);
    expect(screen.queryByText(new RegExp(ENGLISH))).toBeNull();
  });

  it('shows the word in English in an English console, the same on the phone rows', () => {
    render(
      <AgentRunsPanel
        state={ready([failed('4001', { code: 'RUN_CREDIT_EXHAUSTED', message: 'm', reason: 'credit_exhausted' })])}
        variant="full"
      />,
    );
    const sentence = 'Why: the AI credits ran out before the run finished, so nothing was written';
    expect(reasonLines()).toEqual([sentence]);
    const items = within(screen.getByTestId('agent-runs-stacked-list')).getAllByRole('listitem');
    expect(items[0].textContent).toContain(sentence);
    expect(items[0].textContent).not.toContain('Why: m');
  });

  it('says a write-back answer that did not fit (objectstack#42636) in English and in Chinese', async () => {
    const invalid = () => ready([failed('4001', { code: 'WRITE_BACK_ANSWER_INVALID', message: ENGLISH, reason: 'write_back_answer_invalid' })]);
    const { unmount } = render(<AgentRunsPanel state={invalid()} variant="full" />);
    expect(reasonLines()).toEqual([
      'Why: the model\'s answer was not one JSON object or did not fit the fields the agent writes (a missing or unknown field, the wrong type, a number out of range or a value that is not allowed), so nothing was written',
    ]);
    unmount();
    await loadStudioCatalogue('zh');
    render(<AgentRunsPanel state={invalid()} variant="full" locale="zh-CN" />);
    expect(reasonLines()).toEqual([
      '原因：模型的回答不是一个 JSON 对象，或与 AI 员工要写入的字段不符（缺少或多出字段、类型不对、数值超出范围或取值不在允许范围内），没有写入',
    ]);
  });

  it('shows the producer\'s sentence when the run carries no word', async () => {
    await loadStudioCatalogue('zh');
    render(<AgentRunsPanel state={ready([failed('4001', { code: 'PERMISSION_DENIED', message: ENGLISH })])} variant="full" locale="zh-CN" />);
    expect(reasonLines()).toEqual([`原因：${ENGLISH}`]);
  });

  describe('a failure word newer than the bundle reads as a failed run with no word', () => {
    const NEW_WORD = 'a_failure_word_from_a_newer_host';
    const answer = (data: unknown) =>
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ success: true, data }), { status: 200 })));
    const failedWith = (id: string, reason: unknown, over: Record<string, unknown> = {}) => ({
      ...run(id, { status: 'failed', writeBack: 'none' }),
      error: { code: 'INTERNAL_ERROR', message: 'The model call failed, so the run produced no reply.', reason },
      ...over,
    });

    it('lists every run of the page, the unknown word dropped and its message shown', async () => {
      expect(AiAgentRunFailureReasonSchema.safeParse(NEW_WORD).success).toBe(false);
      answer({ runs: [run('5002'), failedWith('5001', NEW_WORD), failedWith('5000', 'model_failed')] });
      const result = await fetchAgentRuns('ticket_summarizer');
      expect(result.kind).toBe('ok');
      if (result.kind !== 'ok') return;
      expect(result.data.runs.map((r) => r.id)).toEqual(['5002', '5001', '5000']);
      expect(result.data.runs[1].error).toEqual({ code: 'INTERNAL_ERROR', message: 'The model call failed, so the run produced no reply.' });
      expect(result.data.runs[2].error?.reason).toBe('model_failed');

      render(<AgentRunsPanel state={ready(result.data.runs as AiAgentRun[])} variant="full" />);
      expect(reasonLines()).toEqual([
        'Why: The model call failed, so the run produced no reply.',
        'Why: the model call failed, so the run produced no reply',
      ]);
      expect(screen.queryByText(new RegExp(NEW_WORD))).toBeNull();
    });

    it('reads the run route\'s answer the same way', async () => {
      answer({ run: failedWith('5003', NEW_WORD) });
      const result = await runAgent('ticket_summarizer', { recordId: 'T-1', dryRun: true });
      expect(result.kind).toBe('ok');
      if (result.kind !== 'ok') return;
      expect(result.data.run.error).not.toHaveProperty('reason');
    });

    it('still reads any other shape off the contract as unknown', async () => {
      // An unknown word on a run that is not failed.
      answer({ runs: [run('5002'), { ...run('5001'), error: { code: 'X', message: 'm', reason: NEW_WORD } }] });
      expect((await fetchAgentRuns('a')).kind).toBe('unknown');
      // A failure word that is not a string.
      answer({ runs: [failedWith('5001', 7)] });
      expect((await fetchAgentRuns('a')).kind).toBe('unknown');
      // An unknown word beside another field off the contract.
      answer({ runs: [failedWith('5001', NEW_WORD, { writeBack: 'a_new_outcome' })] });
      expect((await fetchAgentRuns('a')).kind).toBe('unknown');
    });
  });
});

describe("#42611 useAgentRuns — every page names the agent's package", () => {
  it('sends `package` on the first page and on the next, and none for an agent no package holds', async () => {
    const asked: Record<string, string>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const query = Object.fromEntries(new URL(String(input), 'http://x').searchParams);
        asked.push(query);
        const data = AiAgentRunsResponseSchema.parse(query.cursor ? { runs: [] } : { runs: [], nextCursor: 'c2' });
        return new Response(JSON.stringify({ success: true, data }), { status: 200 });
      }),
    );
    const held = renderHook(() => useAgentRuns('a', true, 0, undefined, 'com.acme.alpha'));
    await waitFor(() => expect(held.result.current.state.status).toBe('ready'));
    act(() => held.result.current.loadMore());
    await waitFor(() => expect(asked).toHaveLength(2));
    expect(asked.map((q) => q.package)).toEqual(['com.acme.alpha', 'com.acme.alpha']);
    expect(asked[1].cursor).toBe('c2');

    asked.length = 0;
    const bare = renderHook(() => useAgentRuns('a', true, 0));
    await waitFor(() => expect(bare.result.current.state.status).toBe('ready'));
    expect(asked.map((q) => 'package' in q)).toEqual([false]);
  });
});

describe('[#42608] a failed model call says how the provider answered, and what to do next', () => {
  // A sentence the producer could have built from the provider's answer: never
  // shown when the run carries a word.
  const PROVIDER_TEXT = 'Error 429: {"error":{"type":"insufficient_quota","message":"You exceeded your current quota"}}';
  const failed = (id: string, reason?: string) =>
    AiAgentRunsResponseSchema.parse({
      runs: [run(id, { status: 'failed', writeBack: 'none', error: { code: 'SERVICE_UNAVAILABLE', message: PROVIDER_TEXT, ...(reason ? { reason } : {}) } as AiAgentRun['error'] })],
    }).runs[0] as AiAgentRun;
  const reasonLines = () => screen.getAllByTestId('agent-runs-reason').map((r) => r.textContent);

  // Each word with the cause and the next step its sentence must carry.
  const EXPECTED: Record<string, { en: [RegExp, RegExp]; zh: [RegExp, RegExp] }> = {
    model_key_invalid: { en: [/refused the model key/, /check the key/], zh: [/拒绝了模型密钥/, /请检查密钥/] },
    model_rate_limited: { en: [/rate limit.*quota is used up/, /try again later/], zh: [/限流或额度用尽/, /请稍后再试/] },
    model_payment_required: { en: [/asked for payment/, /balance or billing with the provider/], zh: [/要求付款/, /供应商处查看账户余额/] },
    model_unavailable: { en: [/could not be reached or did not answer in time/, /try again later/], zh: [/连不上或没有及时回答/, /请稍后再试/] },
  };

  it('covers every model word of the contract but the fallback', () => {
    const modelWords = AiAgentRunFailureReasonSchema.options.filter((reason) => reason.startsWith('model_') && reason !== 'model_failed');
    expect(modelWords.sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  for (const locale of ['en', 'zh'] as const) {
    for (const [reason, expected] of Object.entries(EXPECTED)) {
      it(`says ${reason} with its next step in ${locale}, never the provider's text`, async () => {
        await loadStudioCatalogue(locale);
        render(<AgentRunsPanel state={ready([failed('6001', reason)])} variant="full" locale={locale === 'zh' ? 'zh-CN' : undefined} />);
        const [line] = reasonLines();
        expect(line).toMatch(expected[locale][0]);
        expect(line).toMatch(expected[locale][1]);
        expect(line).not.toContain('429');
        expect(screen.queryByText(/insufficient_quota|exceeded your current quota/)).toBeNull();
      });
    }
  }

  it('gives each model word its own sentence, apart from model_failed and from each other', async () => {
    for (const locale of ['en', 'zh']) {
      await loadStudioCatalogue(locale);
      const words = [...Object.keys(EXPECTED), 'model_failed'] as const;
      const texts = words.map((reason) => failureReasonText(reason as (typeof AiAgentRunFailureReasonSchema.options)[number], locale));
      expect(new Set(texts).size, locale).toBe(words.length);
    }
  });

  it('shows model_failed as before', async () => {
    render(<AgentRunsPanel state={ready([failed('6002', 'model_failed')])} variant="full" />);
    expect(reasonLines()).toEqual(['Why: the model call failed, so the run produced no reply']);
    await loadStudioCatalogue('zh');
    cleanup();
    render(<AgentRunsPanel state={ready([failed('6002', 'model_failed')])} variant="full" locale="zh-CN" />);
    expect(reasonLines()).toEqual(['原因：模型调用失败，没有得到回答']);
  });

  it('reads a model word newer than the bundle as a failed run with no word, its sentence shown', async () => {
    const NEWER = 'model_region_blocked';
    expect(AiAgentRunFailureReasonSchema.safeParse(NEWER).success).toBe(false);
    const sentence = 'The model call failed, so the run produced no reply.';
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      success: true,
      data: { runs: [{ ...run('6003', { status: 'failed', writeBack: 'none' }), error: { code: 'SERVICE_UNAVAILABLE', message: sentence, reason: NEWER } }] },
    }), { status: 200 })));
    const result = await fetchAgentRuns('ticket_summarizer');
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    render(<AgentRunsPanel state={ready(result.data.runs as AiAgentRun[])} variant="full" />);
    expect(reasonLines()).toEqual([`Why: ${sentence}`]);
    expect(screen.queryByText(new RegExp(NEWER))).toBeNull();
  });
});
