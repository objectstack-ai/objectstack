// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * agent-run-api — the Studio side of a customer agent's run routes
 * (`@objectstack/spec/api` `ai-agent-run.zod.ts`, ADR-0164 D4 and D6):
 *
 *   POST /api/v1/ai/agents/:agentName/run   → runAgent()
 *   GET  /api/v1/ai/agents/:agentName/runs  → fetchAgentRuns() / useAgentRuns()
 *
 * Each call answers one of four outcomes, so the panels never read a status
 * code themselves:
 *
 *   - `ok`             the envelope's `data` (a run that started, or a page of runs);
 *   - `not_configured` 501 NOT_IMPLEMENTED (the deployment serves no AI) or 404
 *                      ROUTE_NOT_FOUND (an AI service older than the routes) —
 *                      the contract reads the two the same way;
 *   - `refused`        any other failure envelope, with its `error` as sent
 *                      (`code`, `message`, `details.reason`, ...);
 *   - `offline`        no answer at all (network failure, a body that is not JSON).
 *
 * A run that reached the model is always `ok`, whether it succeeded or failed:
 * the run record's own `status` and `writeBack` say how it ended.
 */

import * as React from 'react';
import type {
  AiAgentRun,
  AiAgentRunError,
  AiAgentRunRequest,
  AiAgentRunResponse,
  AiAgentRunsResponse,
} from '@objectstack/spec/api';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { apiBase } from '../../../utils/apiBase.js';

export type AgentRunCallResult<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'not_configured' }
  | { kind: 'refused'; status: number; error: AiAgentRunError | null }
  | { kind: 'offline' };

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

function agentPath(agentName: string): string {
  return `${apiBase()}/ai/agents/${encodeURIComponent(agentName)}`;
}

async function classify<T>(res: Response): Promise<AgentRunCallResult<T>> {
  const body = (await res.json().catch(() => null)) as
    | { success?: boolean; data?: T; error?: unknown }
    | null;
  const error =
    body && typeof body.error === 'object' && body.error !== null ? (body.error as AiAgentRunError) : null;
  if (res.status === 501 || (res.status === 404 && error?.code === 'ROUTE_NOT_FOUND')) {
    return { kind: 'not_configured' };
  }
  if (res.ok && body && body.success !== false && body.data !== undefined) {
    return { kind: 'ok', data: body.data };
  }
  if (body === null && res.ok) return { kind: 'offline' };
  return { kind: 'refused', status: res.status, error };
}

/** `POST .../run`: run the agent once on one record. */
export async function runAgent(
  agentName: string,
  request: AiAgentRunRequest,
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentRunResponse>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/run`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    });
    return await classify<AiAgentRunResponse>(res);
  } catch {
    return { kind: 'offline' };
  }
}

/** `GET .../runs`: one page of the agent's runs, newest first. */
export async function fetchAgentRuns(
  agentName: string,
  query: { limit?: number; cursor?: string } = {},
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentRunsResponse>> {
  const params = new URLSearchParams();
  if (query.limit != null) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  const qs = params.toString();
  try {
    const res = await authFetch(`${agentPath(agentName)}/runs${qs ? `?${qs}` : ''}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
    return await classify<AiAgentRunsResponse>(res);
  } catch {
    return { kind: 'offline' };
  }
}

/** Page size of the runs list. */
export const AGENT_RUNS_PAGE_SIZE = 50;

export type AgentRunsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; runs: AiAgentRun[]; nextCursor?: string; loadingMore: boolean }
  | { status: 'not_configured' }
  | { status: 'refused'; httpStatus: number; error: AiAgentRunError | null }
  | { status: 'offline' };

/**
 * The agent's runs, read once when `enabled` first turns on and again on each
 * `reloadKey` change. The first read is also the panel's probe: a
 * `not_configured` answer greys the run button before anyone presses it.
 */
export function useAgentRuns(
  agentName: string,
  enabled: boolean,
  reloadKey: number,
): { state: AgentRunsState; loadMore: () => void } {
  const [state, setState] = React.useState<AgentRunsState>({ status: 'idle' });

  React.useEffect(() => {
    if (!enabled || !agentName) return;
    const controller = new AbortController();
    let alive = true;
    // Keep the rows on screen while a refresh is in flight.
    setState((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }));
    (async () => {
      const result = await fetchAgentRuns(agentName, { limit: AGENT_RUNS_PAGE_SIZE }, controller.signal);
      if (!alive) return;
      setState(toState(result));
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agentName, enabled, reloadKey]);

  const cursor = state.status === 'ready' && !state.loadingMore ? state.nextCursor : undefined;
  const loadMore = React.useCallback(() => {
    if (!cursor) return;
    setState((prev) => (prev.status === 'ready' ? { ...prev, loadingMore: true } : prev));
    void (async () => {
      const result = await fetchAgentRuns(agentName, { limit: AGENT_RUNS_PAGE_SIZE, cursor });
      setState((prev) => {
        if (prev.status !== 'ready') return prev;
        if (result.kind !== 'ok') return { ...prev, loadingMore: false };
        return {
          status: 'ready',
          runs: [...prev.runs, ...result.data.runs],
          nextCursor: result.data.nextCursor,
          loadingMore: false,
        };
      });
    })();
  }, [agentName, cursor]);

  return { state, loadMore };
}

function toState(result: AgentRunCallResult<AiAgentRunsResponse>): AgentRunsState {
  switch (result.kind) {
    case 'ok':
      return { status: 'ready', runs: result.data.runs, nextCursor: result.data.nextCursor, loadingMore: false };
    case 'not_configured':
      return { status: 'not_configured' };
    case 'refused':
      return { status: 'refused', httpStatus: result.status, error: result.error };
    default:
      return { status: 'offline' };
  }
}

/** Seconds, one decimal (`4.2`), for a run's `durationMs`. */
export function formatRunSeconds(ms: number | undefined): string | null {
  if (ms == null) return null;
  return (ms / 1000).toFixed(1);
}
