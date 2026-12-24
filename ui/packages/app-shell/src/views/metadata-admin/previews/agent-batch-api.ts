// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * agent-batch-api — the Studio side of a customer agent's batch routes
 * (`@objectstack/spec/api` `ai-agent-batch.zod.ts`, objectstack#42990): run the
 * agent over records that already exist.
 *
 *   POST /api/v1/ai/agents/:agentName/batches/preview        → previewAgentBatch()
 *   POST /api/v1/ai/agents/:agentName/batches                → startAgentBatch()
 *   GET  /api/v1/ai/agents/:agentName/batches                → fetchAgentBatches()
 *   GET  /api/v1/ai/agents/:agentName/batches/:batchId       → fetchAgentBatch()
 *   POST /api/v1/ai/agents/:agentName/batches/:batchId/stop  → stopAgentBatch()
 *
 * Each call sends the package holding the agent as `?package=`
 * (`AiAgentBatchQuerySchema`), so a name two packages hold means this holder's
 * agent and its batches; none for an agent no package holds.
 *
 * Each call answers the outcomes `agent-run-api.ts` names. `unknown` on the
 * start says the batch may have started: the caller reads the list again
 * rather than offering the same start a second time.
 */

import * as React from 'react';
import {
  AiAgentBatchErrorSchema,
  AiAgentBatchPreviewSchema,
  AiAgentBatchProblemReasonSchema,
  AiAgentBatchRefusalReasonSchema,
  AiAgentBatchSchema,
  AiAgentBatchesResponseSchema,
  type AiAgentBatch,
  type AiAgentBatchError,
  type AiAgentBatchPreview,
  type AiAgentBatchRequest,
  type AiAgentBatchesResponse,
} from '@objectstack/spec/api';
import { agentPath, authFetch, classify, packageParam, type AgentRunCallResult } from './agent-run-api.js';

export type AgentBatchCallResult<T> = AgentRunCallResult<T, AiAgentBatchError>;

/** A batch as the list answers it: without its problems. */
export type AgentBatchSummary = AiAgentBatchesResponse['batches'][number];

/** The most records one batch takes (`AiAgentBatchRequestSchema`). */
export const AGENT_BATCH_MAX_RECORDS = 500;

/** How often a running batch is read again. */
export const AGENT_BATCH_POLL_MS = 3000;

/**
 * A host newer than this bundle can name a problem with a word the bundle's
 * `AiAgentBatchProblemReasonSchema` does not hold yet. The record is still
 * shown, with no reason, instead of the whole batch being refused: the reading
 * `agent-run-api.ts` gives an unknown word on a run. Only a string outside the
 * set is dropped; every other shape still fails the parse.
 */
export function dropUnknownProblemWords(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const { problems } = data as { problems?: unknown };
  if (!Array.isArray(problems)) return data;
  let dropped = false;
  const read = problems.map((problem: unknown) => {
    if (!problem || typeof problem !== 'object') return problem;
    const { reason, ...rest } = problem as { reason?: unknown };
    if (typeof reason !== 'string' || AiAgentBatchProblemReasonSchema.safeParse(reason).success) return problem;
    dropped = true;
    return rest;
  });
  return dropped ? { ...(data as Record<string, unknown>), problems: read } : data;
}

/** The contract's error, read past a refusal word this bundle does not know: the host's message is shown then. */
const batchErrorSchema = {
  safeParse(value: unknown) {
    const details = value && typeof value === 'object' ? (value as { details?: unknown }).details : undefined;
    const reason = details && typeof details === 'object' ? (details as { reason?: unknown }).reason : undefined;
    if (typeof reason === 'string' && !AiAgentBatchRefusalReasonSchema.safeParse(reason).success) {
      const { details: _unknown, ...rest } = value as Record<string, unknown>;
      return AiAgentBatchErrorSchema.safeParse(rest);
    }
    return AiAgentBatchErrorSchema.safeParse(value);
  },
};

/** The agent a batch call means: its name, and the package holding it when one does. */
export interface AgentBatchAddress {
  agentName: string;
  packageId?: string;
}

async function call<T>(
  { agentName, packageId }: AgentBatchAddress,
  tail: string,
  dataSchema: { safeParse(value: unknown): { success: boolean } },
  init: RequestInit = {},
): Promise<AgentBatchCallResult<T>> {
  try {
    const res = await authFetch(`${agentPath(agentName)}/batches${tail}${packageParam(packageId)}`, {
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      ...init,
    });
    return await classify<T, AiAgentBatchError>(res, dataSchema, batchErrorSchema, dropUnknownProblemWords);
  } catch {
    return { kind: 'offline' };
  }
}

/** `POST .../batches/preview`: what a batch over these records would do. Starts nothing. */
export function previewAgentBatch(agent: AgentBatchAddress, request: AiAgentBatchRequest, signal?: AbortSignal) {
  return call<AiAgentBatchPreview>(agent, '/preview', AiAgentBatchPreviewSchema, {
    method: 'POST',
    body: JSON.stringify(request),
    signal,
  });
}

/** `POST .../batches`: start the batch. */
export function startAgentBatch(agent: AgentBatchAddress, request: AiAgentBatchRequest) {
  return call<AiAgentBatch>(agent, '', AiAgentBatchSchema, { method: 'POST', body: JSON.stringify(request) });
}

/** `GET .../batches`: the latest batches, without their problems. */
export function fetchAgentBatches(agent: AgentBatchAddress, signal?: AbortSignal) {
  return call<AiAgentBatchesResponse>(agent, '', AiAgentBatchesResponseSchema, { signal });
}

/** `GET .../batches/:batchId`: one batch with its problems. */
export function fetchAgentBatch(agent: AgentBatchAddress, batchId: string, signal?: AbortSignal) {
  return call<AiAgentBatch>(agent, `/${encodeURIComponent(batchId)}`, AiAgentBatchSchema, { signal });
}

/** `POST .../batches/:batchId/stop`: keep the records not started yet from being run. */
export function stopAgentBatch(agent: AgentBatchAddress, batchId: string) {
  return call<AiAgentBatch>(agent, `/${encodeURIComponent(batchId)}/stop`, AiAgentBatchSchema, { method: 'POST' });
}

export type AgentBatchesState =
  | { status: 'loading' }
  /** The section is not this caller's, or not this deployment's: nothing is drawn. */
  | { status: 'hidden' }
  | { status: 'unreadable'; message?: string }
  /** `current` is the newest batch, with its problems once they were read. */
  | { status: 'ready'; batches: readonly AgentBatchSummary[]; current: AiAgentBatch | null };

/**
 * Whether a batch's counts can still change: while it runs, and after a stop
 * while the record that was running then has not ended.
 */
export function isBatchLive(batch: AgentBatchSummary): boolean {
  return batch.status === 'running' || batch.running > 0;
}

/** The records no run was started for. The contract counts the running one in `remaining` too. */
export function batchNotStarted(batch: AgentBatchSummary): number {
  return Math.max(0, batch.remaining - batch.running);
}

/** Install one batch's newest reading over the list's row of it, or as its first row. */
function withBatch(state: AgentBatchesState, batch: AiAgentBatch): AgentBatchesState {
  const { problems: _problems, ...summary } = batch;
  const batches = state.status === 'ready' ? state.batches : [];
  const known = batches.some((b) => b.id === batch.id);
  return {
    status: 'ready',
    batches: known ? batches.map((b) => (b.id === batch.id ? summary : b)) : [summary, ...batches],
    current: batch,
  };
}

/**
 * The agent's batches: the list once, then the newest batch with its problems,
 * read again every {@link AGENT_BATCH_POLL_MS} while it is live. A poll that
 * fails keeps what is shown and is tried again. `reload` reads the list
 * again; `install` puts in the batch a start or a stop answered. `onEnded` is
 * called when a batch seen live no longer is.
 */
export function useAgentBatches(
  { agentName, packageId }: AgentBatchAddress,
  onEnded?: () => void,
): { state: AgentBatchesState; reload: () => void; install: (batch: AiAgentBatch) => void } {
  const agent = React.useMemo(() => ({ agentName, packageId }), [agentName, packageId]);
  const [state, setState] = React.useState<AgentBatchesState>({ status: 'loading' });
  const [reloadKey, setReloadKey] = React.useState(0);
  const onEndedRef = React.useRef(onEnded);
  React.useEffect(() => {
    onEndedRef.current = onEnded;
  });
  // Bumped by each installed answer: a read that started before it carries an older batch.
  const installs = React.useRef(0);

  React.useEffect(() => {
    const controller = new AbortController();
    const startedAfter = installs.current;
    void (async () => {
      const list = await fetchAgentBatches(agent, controller.signal);
      if (controller.signal.aborted || installs.current !== startedAfter) return;
      if (list.kind !== 'ok') {
        const hidden = list.kind === 'not_configured' || (list.kind === 'refused' && list.error.code === 'PERMISSION_DENIED');
        const message = list.kind === 'refused' ? list.error.message : list.kind === 'unknown' ? list.message : undefined;
        setState((prev) => (hidden ? { status: 'hidden' } : prev.status === 'ready' ? prev : { status: 'unreadable', message }));
        return;
      }
      const { batches } = list.data;
      const newest = batches[0];
      setState({ status: 'ready', batches, current: newest ?? null });
      if (!newest) return;
      const one = await fetchAgentBatch(agent, newest.id, controller.signal);
      if (controller.signal.aborted || installs.current !== startedAfter || one.kind !== 'ok') return;
      setState((prev) => withBatch(prev, one.data));
    })();
    return () => controller.abort();
  }, [agent, reloadKey]);

  const current = state.status === 'ready' ? state.current : null;
  const runningId = current && isBatchLive(current) ? current.id : null;
  React.useEffect(() => {
    if (!runningId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const startedAfter = installs.current;
      const one = await fetchAgentBatch(agent, runningId, controller.signal);
      if (controller.signal.aborted) return;
      if (one.kind === 'ok' && installs.current === startedAfter) {
        setState((prev) => withBatch(prev, one.data));
        if (!isBatchLive(one.data)) {
          onEndedRef.current?.();
          return;
        }
      }
      timer = setTimeout(() => void poll(), AGENT_BATCH_POLL_MS);
    };
    timer = setTimeout(() => void poll(), AGENT_BATCH_POLL_MS);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [agent, runningId]);

  const reload = React.useCallback(() => setReloadKey((k) => k + 1), []);
  const install = React.useCallback((batch: AiAgentBatch) => {
    installs.current += 1;
    setState((prev) => withBatch(prev, batch));
  }, []);
  return { state, reload, install };
}
