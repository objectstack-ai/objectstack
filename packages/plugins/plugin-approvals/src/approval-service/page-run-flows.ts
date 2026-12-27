// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43126] The flows that the runs behind a page of requests resume on, read
 * once for the whole page.
 *
 * Whether a waiting request can be sent back is judged on the flow its own run
 * goes on in (`ApprovalRuns.assertReviseEdge`). A page asks that per row, so
 * the page reads its runs here first, in one engine read, and hands the answer
 * to each row's check. The check itself is the door's: only where it reads the
 * run from changes. The doors and the single-request read ask the engine for
 * their one run, as before.
 *
 * A leaf module: it imports nothing from `../approval-service.ts`.
 */

import type { ApprovalResumeSurface, ApprovalServiceOptions } from './options.js';

/** What a page's read answers about the run behind one of its requests. */
export type PageRunFlow =
  /** A run waits under this id: the key its flow is filed under, and the body it resumes on (none: it can never resume). */
  | { state: 'waiting'; flowName: string; flow: any | undefined }
  /** No run waits under this id. */
  | { state: 'none' }
  /** The run, or the version of the flow it started on, could not be read. */
  | { state: 'unread' };

/** A page's runs, by run id. */
export interface PageRunFlows {
  of(runId: string): PageRunFlow;
}

/**
 * Read the flows of the runs behind `raws`. `undefined` where the attached
 * engine has no read for many runs, or no request of a flow names a run: each check then
 * asks the engine for its own run, as before.
 *
 * Never throws. What could not be read answers `unread`, and is told in one
 * line for the page, however many of its requests it touches.
 */
export async function readPageRunFlows(
  automation: ApprovalResumeSurface | undefined,
  raws: readonly any[],
  logger?: ApprovalServiceOptions['logger'],
): Promise<PageRunFlows | undefined> {
  if (typeof automation?.suspendedRunFlows !== 'function') return undefined;
  const runIds = [...new Set(raws
    .filter((raw) => String(raw?.process_name ?? '').startsWith('flow:'))
    .map((raw) => raw.flow_run_id)
    .filter((id): id is string => typeof id === 'string' && id !== ''))];
  if (runIds.length === 0) return undefined;
  const unread: Array<{ run: string; error: unknown }> = [];
  const read = new Map<string, PageRunFlow>();
  try {
    for (const [runId, answer] of await automation.suspendedRunFlows(runIds)) {
      if ('error' in answer) unread.push({ run: runId, error: answer.error });
      read.set(runId, 'error' in answer
        ? { state: 'unread' }
        : { state: 'waiting', flowName: answer.flowName, flow: answer.flow });
    }
  } catch (error) {
    for (const run of runIds) {
      unread.push({ run, error });
      read.set(run, { state: 'unread' });
    }
  }
  if (unread.length > 0) {
    const { run, error } = unread[0];
    logger?.warn?.('[approvals] the flows that waiting runs resume on could not be read, so send-back is not offered on their requests in this list', {
      runs: unread.length, run, error: (error as Error)?.message ?? String(error),
    });
  }
  return { of: (runId) => read.get(runId) ?? { state: 'none' } };
}
