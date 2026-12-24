// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The agent's run and background READ STATE, as hooks (objectstack#41899).
 *
 * Split from `agent-run-api.ts` so the agent's item-page tabs, which load with
 * the item page, hold no runtime import of `@objectstack/spec/api`: the calls
 * and their contract parsing load with the first read (`import()` below), and
 * the item page keeps `clientValidation`'s lazy `@objectstack/spec/api` lazy.
 * Only types come from the spec here. `agent-run-api.ts` re-exports all of it.
 */
import * as React from 'react';
import type { AiAgentBackground, AiAgentBackgroundError, AiAgentRun, AiAgentRunsQuery, AiAgentRunsResponse } from '@objectstack/spec/api';
import type { AgentRunCallResult } from './agent-run-api.js';

export const AGENT_RUNS_PAGE_SIZE = 50;

/**
 * The filter chips of the runs list, each one a server-side filter of the
 * runs route (no chip narrows only the rows already loaded).
 */
export type AgentRunsFilter = 'all' | 'background' | 'batch' | 'test_panel' | 'written' | 'skipped' | 'failed';

export const AGENT_RUNS_FILTERS: readonly AgentRunsFilter[] = ['all', 'background', 'batch', 'test_panel', 'written', 'skipped', 'failed'];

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
    case 'batch':
      query.trigger = 'batch';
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
 * `packageId` is the package holding the agent, sent as the runs door's
 * `package` on every page; left out for an agent no package holds.
 */
export function useAgentRuns(
  agentName: string,
  enabled: boolean,
  reloadKey: number,
  selection: AgentRunsSelection = ALL_RUNS,
  packageId?: string,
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
      const { fetchAgentRuns } = await import('./agent-run-api.js');
      const result = await fetchAgentRuns(
        agentName,
        { ...runsQueryFor({ filter, chainRootRunId }), ...packageQuery(packageId), limit: AGENT_RUNS_PAGE_SIZE },
        controller.signal,
      );
      if (!alive) return;
      setState(toState(result));
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agentName, packageId, enabled, reloadKey, filter, chainRootRunId]);

  const cursor = state.status === 'ready' && !state.loadingMore ? state.nextCursor : undefined;
  const loadMore = React.useCallback(() => {
    if (!cursor) return;
    setState((prev) => (prev.status === 'ready' ? { ...prev, loadingMore: true } : prev));
    void (async () => {
      const { fetchAgentRuns } = await import('./agent-run-api.js');
      const result = await fetchAgentRuns(agentName, {
        ...runsQueryFor({ filter, chainRootRunId }),
        ...packageQuery(packageId),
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
  }, [agentName, packageId, cursor, filter, chainRootRunId]);

  return { state, loadMore };
}

/** The runs door's `package` address: the package holding the agent, or nothing for an agent no package holds. */
function packageQuery(packageId: string | undefined): { package?: string } {
  return packageId ? { package: packageId } : {};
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

export type AgentBackgroundState =
  | { status: 'loading' }
  | { status: 'ready'; data: AiAgentBackground }
  | { status: 'not_configured' }
  | { status: 'refused'; httpStatus: number; message?: string }
  | { status: 'offline' };

const BACKGROUND_LOADING: AgentBackgroundState = { status: 'loading' };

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
 * changed. `packageId` is the package holding the agent, sent as the door's
 * `package`; left out for an agent no package holds. A state is one agent's:
 * when the name or the package changes, the page is loading again, and an
 * answer to the agent it left is not installed.
 */
export function useAgentBackground(
  agentName: string,
  enabled: boolean,
  reloadKey: number,
  packageId?: string,
): { state: AgentBackgroundState; replace: (data: AiAgentBackground) => void } {
  const agent = `${packageId ?? ''}:${agentName}`;
  const [read, setRead] = React.useState<{ agent: string; state: AgentBackgroundState }>({ agent, state: BACKGROUND_LOADING });
  const state = read.agent === agent ? read.state : BACKGROUND_LOADING;
  const shownAgent = React.useRef(agent);
  React.useEffect(() => {
    shownAgent.current = agent;
  }, [agent]);
  // Bumped by each installed `PUT` answer: a read that started before it carries an older state.
  const writes = React.useRef(0);

  React.useEffect(() => {
    if (!enabled || !agentName) return;
    const controller = new AbortController();
    let alive = true;
    const startedAfter = writes.current;
    const isShown = (prev: { agent: string; state: AgentBackgroundState }) => prev.agent === agent && prev.state.status === 'ready';
    setRead((prev) => (isShown(prev) ? prev : { agent, state: BACKGROUND_LOADING }));
    (async () => {
      const { fetchAgentBackground } = await import('./agent-run-api.js');
      const result = await fetchAgentBackground(agentName, controller.signal, packageId);
      if (!alive || writes.current !== startedAfter) return;
      // A re-read that fails keeps the state already shown rather than replacing it with the failure.
      setRead((prev) => (isShown(prev) && result.kind !== 'ok' ? prev : { agent, state: toBackgroundState(result) }));
    })();
    return () => {
      alive = false;
      controller.abort();
    };
  }, [agent, agentName, packageId, enabled, reloadKey]);

  const replace = React.useCallback((data: AiAgentBackground) => {
    if (shownAgent.current !== agent) return;
    writes.current += 1;
    setRead({ agent, state: { status: 'ready', data } });
  }, [agent]);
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
