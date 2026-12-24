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
  AiAgentRunFailureReasonSchema,
  AiAgentRunResponseSchema,
  AiAgentRunSkipReasonSchema,
  AiAgentRunsResponseSchema,
  AiAgentWebSearchAvailabilitySchema,
  StandardErrorCode,
  makeAiAgentRunErrorSchema,
  type AiAgentBackground,
  type AiAgentBackgroundError,
  type AiAgentBackgroundUpdateRequest,
  type AiAgentRunAllowanceError,
  type AiAgentRunError,
  type AiAgentRunRequest,
  type AiAgentRunResponse,
  type AiAgentRunsQuery,
  type AiAgentRunsResponse,
  type AiAgentWebSearchAvailability,
  type AiAgentWebSearchUnavailableCause,
} from '@objectstack/spec/api';
import { consoleApiFetch } from '../metadataClientFactory.js';
import { apiBase } from '../../../utils/apiBase.js';
export {
  AGENT_RUNS_FILTERS,
  AGENT_RUNS_PAGE_SIZE,
  isBackgroundIdle,
  runsQueryFor,
  useAgentBackground,
  useAgentRuns,
  useReloadOnReturn,
  type AgentBackgroundState,
  type AgentRunsFilter,
  type AgentRunsSelection,
  type AgentRunsState,
} from './agent-run-state.js';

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

/** The console's one authenticated fetch: a read waits there while the system starts, a write is sent once (objectstack#44574). */
export function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return consoleApiFetch()(input, init);
}

export function agentPath(agentName: string): string {
  return `${apiBase()}/ai/agents/${encodeURIComponent(agentName)}`;
}

/**
 * The `package` query parameter of the run, runs, background and batch doors (ADR-0150 D4):
 * the package holding the agent, so a name two packages hold resolves to that
 * holder's agent instead of being refused. Absent for an agent no package
 * holds, where the bare name resolves.
 */
export function packageParam(packageId: string | undefined): string {
  return packageId ? `?${new URLSearchParams({ package: packageId }).toString()}` : '';
}

/**
 * A host newer than this bundle can record a skip word the bundle's
 * `AiAgentRunSkipReasonSchema` does not hold yet, or a failure word
 * (`error.reason`) its `AiAgentRunFailureReasonSchema` does not hold yet. The
 * contract's own reading of an unknown `error.code` (its jsdoc on
 * `AiAgentRunErrorCodeSchema`: shown as a generic failure "rather than refusing
 * the body") applies to them the same way: a skipped run whose `skipReason` is
 * a word this bundle does not know reads as a skipped run with no reason, a
 * failed run whose `error.reason` is one reads as a failed run with no word
 * (its `error.message` is shown), and the rest of the page is shown.
 *
 * Narrow on purpose: only a string `skipReason` outside the enum, on a run whose
 * `status` is `skipped`, and only a string `error.reason` outside the enum, on a
 * run whose `status` is `failed`, is dropped. Every other shape — a non-string
 * word, an unknown word on a run of another status, any other field off the
 * contract — is left as it came and still fails the parse (`unknown`).
 */
function dropUnknownRunWords(run: unknown): unknown {
  if (!run || typeof run !== 'object') return run;
  const { skipReason, status, error } = run as { skipReason?: unknown; status?: unknown; error?: unknown };
  if (status === 'skipped' && typeof skipReason === 'string' && !AiAgentRunSkipReasonSchema.safeParse(skipReason).success) {
    const { skipReason: _unknown, ...rest } = run as Record<string, unknown>;
    return rest;
  }
  if (status === 'failed' && error && typeof error === 'object') {
    const { reason } = error as { reason?: unknown };
    if (typeof reason === 'string' && !AiAgentRunFailureReasonSchema.safeParse(reason).success) {
      const { reason: _unknown, ...errorRest } = error as Record<string, unknown>;
      return { ...(run as Record<string, unknown>), error: errorRest };
    }
  }
  return run;
}

/** The runs page, with {@link dropUnknownRunWords} applied to each run. */
function dropUnknownRunsPageWords(data: unknown): unknown {
  if (!data || typeof data !== 'object' || !Array.isArray((data as { runs?: unknown }).runs)) return data;
  const page = data as { runs: unknown[] };
  const runs = page.runs.map(dropUnknownRunWords);
  return runs.some((run, i) => run !== page.runs[i]) ? { ...page, runs } : data;
}

/** The run route's answer, with {@link dropUnknownRunWords} applied to its run. */
function dropUnknownRunResponseWords(data: unknown): unknown {
  if (!data || typeof data !== 'object' || !('run' in data)) return data;
  const answer = data as { run: unknown };
  const run = dropUnknownRunWords(answer.run);
  return run === answer.run ? data : { ...answer, run };
}

export async function classify<T, E = AiAgentRunError>(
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

/**
 * `POST .../run`: run the agent once on one record. `packageId` is the package
 * holding the agent, sent as `?package=` (the contract's `AiAgentRunQuerySchema`).
 */
export async function runAgent(
  agentName: string,
  request: AiAgentRunRequest,
  signal?: AbortSignal,
  packageId?: string,
): Promise<AgentRunCallResult<AiAgentRunResponse, AgentRunRefusal>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/run${packageParam(packageId)}`, {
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
      dropUnknownRunResponseWords,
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
 * `query.package` is not a filter: it names which package's agent the name
 * means, as on {@link runAgent}.
 */
export async function fetchAgentRuns(
  agentName: string,
  query: AiAgentRunsQuery = {},
  signal?: AbortSignal,
): Promise<AgentRunCallResult<AiAgentRunsResponse>> {
  const params = new URLSearchParams();
  if (query.package) params.set('package', query.package);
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
    return await classify<AiAgentRunsResponse>(res, AiAgentRunsResponseSchema, AiAgentRunErrorSchema, dropUnknownRunsPageWords);
  } catch {
    return { kind: 'offline' };
  }
}

/** Page size of the runs list. */
/** Seconds, one decimal (`4.2`), for a run's `durationMs`. */
export function formatRunSeconds(ms: number | undefined): string | null {
  if (ms == null) return null;
  return (ms / 1000).toFixed(1);
}

// ── The background routes ─────────────────────────────────────────────────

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
 * `GET .../background`: the agent's background state as the host keeps it.
 * `packageId` is the package holding the agent, sent as `?package=`
 * (`AiAgentRunQuerySchema`): the account and the switch are the name's, and
 * the rest of the answer describes that package's agent.
 */
export async function fetchAgentBackground(
  agentName: string,
  signal?: AbortSignal,
  packageId?: string,
): Promise<AgentRunCallResult<AiAgentBackground, AiAgentBackgroundError>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/background${packageParam(packageId)}`, {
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
 * `packageId` as on {@link fetchAgentBackground}.
 */
export async function updateAgentBackground(
  agentName: string,
  body: AiAgentBackgroundUpdateRequest,
  packageId?: string,
): Promise<AgentRunCallResult<AiAgentBackground, AiAgentBackgroundError>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/background${packageParam(packageId)}`, {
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
