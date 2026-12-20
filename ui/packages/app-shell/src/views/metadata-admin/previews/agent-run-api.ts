// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * agent-run-api — the Studio side of a customer agent's run routes
 * (`@objectstack/spec/api` `ai-agent-run.zod.ts`, ADR-0164 D4 and D6):
 *
 *   POST /api/v1/ai/agents/:agentName/run   → runAgent()
 *   GET  /api/v1/ai/agents/:agentName/runs  → fetchAgentRuns() / useAgentRuns()
 *
 * and of its background routes (`ai-agent-background.zod.ts`, ADR-0165 D3/D4/D6):
 *
 *   GET  /api/v1/ai/agents/:agentName/background → fetchAgentBackground() / useAgentBackground()
 *   PUT  /api/v1/ai/agents/:agentName/background → updateAgentBackground()
 *
 * and of the web-search availability read (`ai-agent-run.zod.ts`):
 *
 *   GET  /api/v1/ai/agents/:agentName/web-search → fetchAgentWebSearch() / useAgentWebSearch()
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
 *                      before the model was called. On the run route, also a
 *                      host's allowance refusal (`makeAiAgentRunErrorSchema`):
 *                      a 429 whose code is outside the contract's set and whose
 *                      `details` read as `AiAgentRunAllowanceDetailsSchema`
 *                      ({@link readAllowanceRefusal});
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
  AiAgentBackgroundErrorSchema,
  AiAgentBackgroundSchema,
  AiAgentBackgroundWriteBackAccessSchema,
  AiAgentRunAllowanceDetailsSchema,
  AiAgentRunErrorCodeSchema,
  AiAgentRunErrorSchema,
  AiAgentRunResponseSchema,
  AiAgentRunSkipReasonSchema,
  AiAgentRunsResponseSchema,
  AiAgentWebSearchAvailabilitySchema,
  StandardErrorCode,
  makeAiAgentRunErrorSchema,
  type AiAgentBackground,
  type AiAgentBackgroundError,
  type AiAgentBackgroundUpdateRequest,
  type AiAgentRun,
  type AiAgentRunAllowanceError,
  type AiAgentRunError,
  type AiAgentRunRequest,
  type AiAgentRunResponse,
  type AiAgentRunsQuery,
  type AiAgentRunsResponse,
  type AiAgentWebSearchAvailability,
  type AiAgentWebSearchUnavailableCause,
} from '@objectstack/spec/api';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { apiBase } from '../../../utils/apiBase.js';

export type AgentRunCallResult<T, E = AiAgentRunError> =
  | { kind: 'ok'; data: T }
  | { kind: 'not_configured' }
  | { kind: 'refused'; status: number; error: E }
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

/** What the run route's `refused` answer carries: a named refusal, or a host's allowance refusal. */
export type AgentRunRefusal = AiAgentRunError | AiAgentRunAllowanceError;

/** An error code as ADR-0112 spells one (SCREAMING_SNAKE). */
const ERROR_CODE_SPELLING = /^[A-Z][A-Z0-9_]*$/;

/**
 * A host's allowance refusal of a run (objectstack#41765), or `null`.
 *
 * The allowance codes are the host's, registered in its own ledger, so this
 * bundle cannot list them. It recognises the refusal by what the contract
 * fixes instead: the status is 429, the code is spelled as a code and is
 * neither one of the run contract's own (`AiAgentRunErrorCodeSchema`) nor a
 * standard code (`StandardErrorCode`: a host registers its own), and the whole
 * `error` parses with `makeAiAgentRunErrorSchema` for that code, so its
 * `details` are the allowance details (`messageEn`, `resetsAt`, …). A 429 with
 * anything else, a limiter's RATE_LIMIT_EXCEEDED included, is not one.
 */
export function readAllowanceRefusal(status: number, raw: Record<string, unknown> | null): AiAgentRunAllowanceError | null {
  if (status !== 429 || !raw) return null;
  const code = raw.code;
  if (typeof code !== 'string' || !ERROR_CODE_SPELLING.test(code)) return null;
  if (AiAgentRunErrorCodeSchema.safeParse(code).success || StandardErrorCode.safeParse(code).success) return null;
  return makeAiAgentRunErrorSchema([code]).safeParse(raw).success ? (raw as AiAgentRunAllowanceError) : null;
}

/** Whether a `refused` run answer is a host's allowance refusal (its details are the allowance details). */
export function isAllowanceRefusal(error: AgentRunRefusal | null | undefined): error is AiAgentRunAllowanceError {
  const details = error?.details as Record<string, unknown> | undefined;
  return !!details && !('reason' in details) && AiAgentRunAllowanceDetailsSchema.safeParse(details).success;
}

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

/**
 * A host newer than this bundle can record a skip word the bundle's
 * `AiAgentRunSkipReasonSchema` does not hold yet. The contract's own reading of
 * an unknown `error.code` (its jsdoc on `AiAgentRunErrorCodeSchema`: shown as a
 * generic failure "rather than refusing the body") applies to it the same way:
 * a skipped run whose `skipReason` is a word this bundle does not know reads as
 * a skipped run with no reason, and the rest of the page is shown.
 *
 * Narrow on purpose: only a string `skipReason` outside the enum, on a run whose
 * `status` is `skipped`, is dropped. Every other shape — a non-string word, an
 * unknown word on a run that is not skipped, any other field off the contract —
 * is left as it came and still fails the page's parse (`unknown`).
 */
function dropUnknownSkipReasons(data: unknown): unknown {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { runs?: unknown }).runs)) return data;
  const page = data as { runs: unknown[] };
  let changed = false;
  const runs = page.runs.map((run) => {
    if (!run || typeof run !== 'object') return run;
    const { skipReason, status } = run as { skipReason?: unknown; status?: unknown };
    if (status !== 'skipped' || typeof skipReason !== 'string') return run;
    if (AiAgentRunSkipReasonSchema.safeParse(skipReason).success) return run;
    changed = true;
    const { skipReason: _unknown, ...rest } = run as Record<string, unknown>;
    return rest;
  });
  return changed ? { ...page, runs } : data;
}

async function classify<T, E = AiAgentRunError>(
  res: Response,
  dataSchema: ParseableSchema,
  errorSchema: ParseableSchema = AiAgentRunErrorSchema,
  readData: (data: unknown) => unknown = (data) => data,
  readHostRefusal?: (status: number, raw: Record<string, unknown> | null) => E | null,
): Promise<AgentRunCallResult<T, E>> {
  const body = (await res.json().catch(() => null)) as
    | { success?: boolean; data?: T; error?: unknown }
    | null;
  if (body && body.data !== undefined) body.data = readData(body.data) as T;
  const raw = body && typeof body.error === 'object' && body.error !== null ? (body.error as Record<string, unknown>) : null;
  if (res.status === 501 || (res.status === 404 && raw?.code === 'ROUTE_NOT_FOUND')) {
    return { kind: 'not_configured' };
  }
  if (res.ok && body && body.success !== false && body.data !== undefined) {
    const data = readData(body.data) as T;
    return dataSchema.safeParse(data).success
      ? { kind: 'ok', data }
      : { kind: 'unknown', status: res.status };
  }
  if (body === null && res.ok) return { kind: 'offline' };
  if (raw && REFUSAL_CODES.has(String(raw.code)) && errorSchema.safeParse(raw).success) {
    return { kind: 'refused', status: res.status, error: raw as E };
  }
  const hostRefusal = readHostRefusal?.(res.status, raw);
  if (hostRefusal) return { kind: 'refused', status: res.status, error: hostRefusal };
  const message = typeof raw?.message === 'string' && raw.message ? raw.message : undefined;
  return { kind: 'unknown', status: res.status, ...(message ? { message } : {}) };
}

/** `POST .../run`: run the agent once on one record. */
export async function runAgent(
  agentName: string,
  request: AiAgentRunRequest,
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentRunResponse, AgentRunRefusal>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/run`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    });
    return await classify<AiAgentRunResponse, AgentRunRefusal>(
      res,
      AiAgentRunResponseSchema,
      AiAgentRunErrorSchema,
      undefined,
      readAllowanceRefusal,
    );
  } catch {
    return { kind: 'offline' };
  }
}

/**
 * `GET .../runs`: one page of the agent's runs, newest first. The filters are
 * the route's own (the contract's closed `AiAgentRunsQuerySchema` set), applied
 * by the server before paging, so a filtered list pages through matches only.
 */
export async function fetchAgentRuns(
  agentName: string,
  query: AiAgentRunsQuery = {},
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentRunsResponse>> {
  const params = new URLSearchParams();
  if (query.limit != null) params.set('limit', String(query.limit));
  if (query.cursor) params.set('cursor', query.cursor);
  if (query.trigger) params.set('trigger', query.trigger);
  if (query.status) params.set('status', query.status);
  if (query.writeBack) params.set('writeBack', query.writeBack);
  if (query.chainRootRunId) params.set('chainRootRunId', query.chainRootRunId);
  const qs = params.toString();
  try {
    const res = await authFetch(`${agentPath(agentName)}/runs${qs ? `?${qs}` : ''}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
    return await classify<AiAgentRunsResponse>(res, AiAgentRunsResponseSchema, AiAgentRunErrorSchema, dropUnknownSkipReasons);
  } catch {
    return { kind: 'offline' };
  }
}

/** Page size of the runs list. */
export const AGENT_RUNS_PAGE_SIZE = 50;

/**
 * The filter chips of the runs list, each one a server-side filter of the
 * runs route (no chip narrows only the rows already loaded).
 */
export type AgentRunsFilter = 'all' | 'background' | 'test_panel' | 'written' | 'skipped' | 'failed';

export const AGENT_RUNS_FILTERS: readonly AgentRunsFilter[] = ['all', 'background', 'test_panel', 'written', 'skipped', 'failed'];

/** What the runs list asks the route for: a chip, and optionally one agent chain. */
export interface AgentRunsSelection {
  filter: AgentRunsFilter;
  /** Keep only this agent's runs in the chain this run started (the 「接力起点」 link). */
  chainRootRunId?: string;
}

/** The runs query a selection asks for (paging aside). */
export function runsQueryFor(selection: AgentRunsSelection): AiAgentRunsQuery {
  const query: AiAgentRunsQuery = {};
  switch (selection.filter) {
    case 'background':
      query.trigger = 'background';
      break;
    case 'test_panel':
      query.trigger = 'test_panel';
      break;
    case 'written':
      query.writeBack = 'written';
      break;
    case 'skipped':
      query.status = 'skipped';
      break;
    case 'failed':
      query.status = 'failed';
      break;
    default:
      break;
  }
  if (selection.chainRootRunId) query.chainRootRunId = selection.chainRootRunId;
  return query;
}

const ALL_RUNS: AgentRunsSelection = { filter: 'all' };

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
  selection: AgentRunsSelection = ALL_RUNS,
): { state: AgentRunsState; loadMore: () => void } {
  const [state, setState] = React.useState<AgentRunsState>({ status: 'idle' });
  // Keyed on the selection's primitives, never on the object's identity.
  const { filter, chainRootRunId } = selection;

  React.useEffect(() => {
    if (!enabled || !agentName) return;
    const controller = new AbortController();
    let alive = true;
    // Keep the rows on screen while a refresh is in flight.
    setState((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }));
    (async () => {
      const result = await fetchAgentRuns(
        agentName,
        { ...runsQueryFor({ filter, chainRootRunId }), limit: AGENT_RUNS_PAGE_SIZE },
        controller.signal,
      );
      if (!alive) return;
      setState(toState(result));
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agentName, enabled, reloadKey, filter, chainRootRunId]);

  const cursor = state.status === 'ready' && !state.loadingMore ? state.nextCursor : undefined;
  const loadMore = React.useCallback(() => {
    if (!cursor) return;
    setState((prev) => (prev.status === 'ready' ? { ...prev, loadingMore: true } : prev));
    void (async () => {
      const result = await fetchAgentRuns(agentName, {
        ...runsQueryFor({ filter, chainRootRunId }),
        limit: AGENT_RUNS_PAGE_SIZE,
        cursor,
      });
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
  }, [agentName, cursor, filter, chainRootRunId]);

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

// ── The background routes ─────────────────────────────────────────────────

/** `GET .../background`: the agent's background state as the host keeps it. */
const WRITE_BACK_ACCESS_VALUES: ReadonlySet<string> = new Set(AiAgentBackgroundWriteBackAccessSchema.options);

/**
 * The background answer as this console reads it: a `writeBackAccess`
 * reading it does not know (a value a newer host added) is dropped, so an
 * advisory reading never fails the whole answer and blanks the tab. Every
 * other member is judged by the contract as it stands.
 */
export function readBackgroundAnswer(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return data;
  const reading = (data as { writeBackAccess?: unknown }).writeBackAccess;
  if (reading === undefined || (typeof reading === 'string' && WRITE_BACK_ACCESS_VALUES.has(reading))) return data;
  const { writeBackAccess: _unknown, ...rest } = data as Record<string, unknown>;
  return rest;
}

/**
 * Re-read while the Background tab is shown and the person comes back to the
 * page (the window regains focus or the document becomes visible again): the
 * fix for a warning on the tab, such as assigning the account permissions, is
 * made in another tab. Back-to-back focus and visibility events within a
 * second count once.
 */
export function useReloadOnReturn(active: boolean, reload: () => void): void {
  const reloadRef = React.useRef(reload);
  reloadRef.current = reload;
  React.useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    let last = 0;
    const onReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      reloadRef.current();
    };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [active]);
}

export async function fetchAgentBackground(
  agentName: string,
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentBackground, AiAgentBackgroundError>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/background`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
    return await classify<AiAgentBackground, AiAgentBackgroundError>(
      res,
      AiAgentBackgroundSchema,
      AiAgentBackgroundErrorSchema,
      readBackgroundAnswer,
    );
  } catch {
    return { kind: 'offline' };
  }
}

/**
 * `PUT .../background`: bind an account, turn the switch, or both. A `refused`
 * answer's `error` reads as the contract's `AiAgentBackgroundErrorSchema`.
 */
export async function updateAgentBackground(
  agentName: string,
  body: AiAgentBackgroundUpdateRequest,
): Promise<AgentRunCallResult<AiAgentBackground, AiAgentBackgroundError>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/background`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await classify<AiAgentBackground, AiAgentBackgroundError>(
      res,
      AiAgentBackgroundSchema,
      AiAgentBackgroundErrorSchema,
      readBackgroundAnswer,
    );
  } catch {
    return { kind: 'offline' };
  }
}

export type AgentBackgroundState =
  | { status: 'loading' }
  | { status: 'ready'; data: AiAgentBackground }
  | { status: 'not_configured' }
  | { status: 'refused'; httpStatus: number; message?: string }
  | { status: 'offline' };

/** Whether the agent runs in the background now, as far as the panel knows. */
export function isBackgroundIdle(state: AgentBackgroundState): boolean {
  return state.status === 'not_configured' || (state.status === 'ready' && !!state.data.notRunningReason);
}

/**
 * The agent's background state, read when `enabled` first turns on and again
 * on each `reloadKey` change. `replace` installs the answer a `PUT` returned,
 * which is the same shape, without a second read. Once a state is shown, a
 * re-read that fails keeps it, and a re-read that started before the latest
 * `PUT` answer was installed is dropped: it would put back what the write
 * changed.
 */
export function useAgentBackground(
  agentName: string,
  enabled: boolean,
  reloadKey: number,
): { state: AgentBackgroundState; replace: (data: AiAgentBackground) => void } {
  const [state, setState] = React.useState<AgentBackgroundState>({ status: 'loading' });
  // Bumped by each installed `PUT` answer: a read that started before it carries an older state.
  const writes = React.useRef(0);

  React.useEffect(() => {
    if (!enabled || !agentName) return;
    const controller = new AbortController();
    let alive = true;
    const startedAfter = writes.current;
    setState((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }));
    (async () => {
      const result = await fetchAgentBackground(agentName, controller.signal);
      if (!alive || writes.current !== startedAfter) return;
      // A re-read that fails keeps the state already shown rather than replacing it with the failure.
      setState((prev) => (prev.status === 'ready' && result.kind !== 'ok' ? prev : toBackgroundState(result)));
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agentName, enabled, reloadKey]);

  const replace = React.useCallback((data: AiAgentBackground) => {
    writes.current += 1;
    setState({ status: 'ready', data });
  }, []);
  return { state, replace };
}

function toBackgroundState(result: AgentRunCallResult<AiAgentBackground, AiAgentBackgroundError>): AgentBackgroundState {
  switch (result.kind) {
    case 'ok':
      return { status: 'ready', data: result.data };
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

// ── The web-search availability read ──────────────────────────────────────

/** `GET .../web-search`: whether a run of the agent can search the web here, and why not. */
export async function fetchAgentWebSearch(
  agentName: string,
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentWebSearchAvailability>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/web-search`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
    return await classify<AiAgentWebSearchAvailability>(res, AiAgentWebSearchAvailabilitySchema);
  } catch {
    return { kind: 'offline' };
  }
}

/**
 * The availability read as the test panel uses it. Only a `ready` answer is
 * ever acted on: an answer that is not one (no AI service, a refusal, a body
 * the contract does not describe, no answer at all) is `unread`, which says
 * nothing and keeps nothing off, since the run route itself still refuses a run
 * that cannot search with `web_search_unavailable`.
 */
export type AgentWebSearchState =
  | { status: 'loading' }
  | { status: 'ready'; data: AiAgentWebSearchAvailability }
  | { status: 'unread' };

/**
 * The agent's web-search availability, read when `enabled` first turns on and
 * again on each `reloadKey` change. A re-read keeps the answer on screen while
 * it is in flight; a re-read that fails replaces it with `unread`, so a stale
 * "unavailable" never keeps Run off.
 */
export function useAgentWebSearch(agentName: string, enabled: boolean, reloadKey: number): AgentWebSearchState {
  const [state, setState] = React.useState<AgentWebSearchState>({ status: 'loading' });

  React.useEffect(() => {
    if (!enabled || !agentName) return;
    const controller = new AbortController();
    let alive = true;
    setState((prev) => (prev.status === 'ready' ? prev : { status: 'loading' }));
    (async () => {
      const result = await fetchAgentWebSearch(agentName, controller.signal);
      if (!alive) return;
      setState(result.kind === 'ok' ? { status: 'ready', data: result.data } : { status: 'unread' });
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agentName, enabled, reloadKey]);

  return state;
}

/**
 * Why a run of the PUBLISHED definition cannot start, as far as web search
 * goes: the cause when the agent asks for web search and it is not available
 * here, otherwise `null` (it does not ask, it is available, or nothing was read).
 */
export function webSearchUnavailableCause(state: AgentWebSearchState): AiAgentWebSearchUnavailableCause | null {
  if (state.status !== 'ready') return null;
  const { data } = state;
  return data.asks && data.available === false ? data.cause : null;
}
