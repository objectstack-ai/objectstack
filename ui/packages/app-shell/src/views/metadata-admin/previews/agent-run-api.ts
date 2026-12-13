// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * agent-run-api — the Studio side of a customer agent's run routes
 * (`@objectstack/spec/api` `ai-agent-run.zod.ts`, ADR-0164 D4 and D6):
 *
 *   POST /api/v1/ai/agents/:agentName/run   → runAgent()
 *   GET  /api/v1/ai/agents/:agentName/runs  → fetchAgentRuns() / useAgentRuns()
 *
 * Each call answers one of five outcomes, so the panels never read a status
 * code themselves:
 *
 *   - `ok`             the envelope's `data`, read through the contract's response
 *                      schema (a run that started, or a page of runs);
 *   - `not_configured` 501 NOT_IMPLEMENTED (the deployment serves no AI) or 404
 *                      ROUTE_NOT_FOUND (an AI service older than the routes) —
 *                      the contract reads the two the same way;
 *   - `refused`        a failure envelope whose `error` reads as the contract's
 *                      `AiAgentRunErrorSchema` AND carries one of the refusal
 *                      codes the contract names: the request was turned away
 *                      before the model was called;
 *   - `unknown`        any other answer: a code outside the contract (a gateway's
 *                      TIMEOUT, a limiter's RATE_LIMIT_EXCEEDED), a server error,
 *                      a 5xx with no envelope, or a 2xx whose `data` the contract
 *                      does not describe. The model may have been called and, on
 *                      a write run, the record written (the contract's jsdoc on
 *                      `AiAgentRunErrorCodeSchema`): the outcome is not known;
 *   - `offline`        no answer at all (network failure, a 2xx body that is not JSON).
 *
 * A run that reached the model is always `ok`, whether it succeeded or failed:
 * the run record's own `status` and `writeBack` say how it ended.
 */

import * as React from 'react';
import {
  AiAgentRunErrorSchema,
  AiAgentRunResponseSchema,
  AiAgentRunsResponseSchema,
  type AiAgentRun,
  type AiAgentRunError,
  type AiAgentRunRequest,
  type AiAgentRunResponse,
  type AiAgentRunsResponse,
} from '@objectstack/spec/api';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { apiBase } from '../../../utils/apiBase.js';

export type AgentRunCallResult<T> =
  | { kind: 'ok'; data: T }
  | { kind: 'not_configured' }
  | { kind: 'refused'; status: number; error: AiAgentRunError }
  | { kind: 'unknown'; status: number; message?: string }
  | { kind: 'offline' };

/**
 * The contract codes that mean "turned away before the model call". The rest of
 * the contract's set is not a refusal: NOT_IMPLEMENTED and ROUTE_NOT_FOUND are
 * `not_configured`, and INTERNAL_ERROR / SERVICE_UNAVAILABLE can come from a
 * failure after the call started (or from a proxy), so they are `unknown`.
 */
const REFUSAL_CODES: ReadonlySet<string> = new Set([
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'VALIDATION_ERROR',
  'RESOURCE_NOT_FOUND',
  'RECORD_NOT_FOUND',
  'RESOURCE_CONFLICT',
  'QUOTA_EXCEEDED',
]);

interface ParseableSchema {
  safeParse(value: unknown): { success: boolean };
}

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

function agentPath(agentName: string): string {
  return `${apiBase()}/ai/agents/${encodeURIComponent(agentName)}`;
}

async function classify<T>(res: Response, dataSchema: ParseableSchema): Promise<AgentRunCallResult<T>> {
  const body = (await res.json().catch(() => null)) as
    | { success?: boolean; data?: T; error?: unknown }
    | null;
  const raw = body && typeof body.error === 'object' && body.error !== null ? (body.error as Record<string, unknown>) : null;
  if (res.status === 501 || (res.status === 404 && raw?.code === 'ROUTE_NOT_FOUND')) {
    return { kind: 'not_configured' };
  }
  if (res.ok && body && body.success !== false && body.data !== undefined) {
    return dataSchema.safeParse(body.data).success
      ? { kind: 'ok', data: body.data }
      : { kind: 'unknown', status: res.status };
  }
  if (body === null && res.ok) return { kind: 'offline' };
  if (raw && REFUSAL_CODES.has(String(raw.code)) && AiAgentRunErrorSchema.safeParse(raw).success) {
    return { kind: 'refused', status: res.status, error: raw as AiAgentRunError };
  }
  const message = typeof raw?.message === 'string' && raw.message ? raw.message : undefined;
  return { kind: 'unknown', status: res.status, ...(message ? { message } : {}) };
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
    return await classify<AiAgentRunResponse>(res, AiAgentRunResponseSchema);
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
    return await classify<AiAgentRunsResponse>(res, AiAgentRunsResponseSchema);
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
  | { status: 'refused'; httpStatus: number; message?: string }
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
      return { status: 'refused', httpStatus: result.status, message: result.error.message || undefined };
    case 'unknown':
      return { status: 'refused', httpStatus: result.status, message: result.message };
    default:
      return { status: 'offline' };
  }
}

/** Seconds, one decimal (`4.2`), for a run's `durationMs`. */
export function formatRunSeconds(ms: number | undefined): string | null {
  if (ms == null) return null;
  return (ms / 1000).toFixed(1);
}
