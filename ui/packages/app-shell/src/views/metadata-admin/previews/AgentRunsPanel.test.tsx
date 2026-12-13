// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #40905 — the run history of a customer agent (frame 5) and the reads behind
 * it. Fixtures are parsed by the contract's `AiAgentRunsResponseSchema` first.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { AiAgentRunErrorSchema, AiAgentRunsResponseSchema, type AiAgentRun } from '@objectstack/spec/api';
import { AgentRunsPanel, RECENT_RUNS_COUNT, filterAgentRuns } from './AgentRunsPanel';
import { fetchAgentRuns, type AgentRunsState } from './agent-run-api';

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
  it('shows one row per run with who, which record, which version, what it wrote and how long', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    expect(rows()).toHaveLength(RUNS.length);
    const first = within(rows()[0]).getAllByRole('cell').map((c) => c.textContent);
    expect(first[0]).toContain('Done');
    expect(first[2]).toBe('Elon');
    expect(first[3]).toBe('T-1024');
    expect(first[4]).toBe('Published v3');
    expect(first[5]).toBe('Written');
    expect(first[6]).toBe('4.2 s');
    expect(within(rows()[1]).getAllByRole('cell')[4].textContent).toBe('Draft');
    expect(within(rows()[4]).getAllByRole('cell')[6].textContent).toBe('—');
  });

  it('filters by what a run wrote, and by failure', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(rows().map((r) => within(r).getAllByRole('cell')[3].textContent)).toEqual(['T-1019', 'T-0997']);
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
    expect(rows().map((r) => within(r).getAllByRole('cell')[3].textContent)).toEqual(['T-0998', 'T-0990']);
    fireEvent.click(screen.getByRole('button', { name: 'Written' }));
    expect(rows()).toHaveLength(2);
    expect(filterAgentRuns(RUNS, 'all')).toHaveLength(RUNS.length);
  });

  it('expands a failed row to the run record’s reason, and never shows a reply', () => {
    render(<AgentRunsPanel state={ready(RUNS)} variant="full" />);
    expect(screen.queryByTestId('agent-runs-reason')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: /show why/i })[0]);
    expect(screen.getByTestId('agent-runs-reason').textContent).toBe('Why: You may not edit the field ai_summary.');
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
    render(<AgentRunsPanel state={ready([run('1')])} variant="full" />);
    fireEvent.click(screen.getByRole('button', { name: 'Failed' }));
    expect(screen.getByTestId('agent-runs-filtered-empty')).toBeTruthy();
  });

  it('shows the no-AI-service sentence on an edition that cannot run, not an empty list', () => {
    render(<AgentRunsPanel state={{ status: 'not_configured' }} variant="full" />);
    expect(screen.getByTestId('agent-run-not-configured')).toBeTruthy();
    expect(screen.queryByTestId('agent-runs-empty')).toBeNull();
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
