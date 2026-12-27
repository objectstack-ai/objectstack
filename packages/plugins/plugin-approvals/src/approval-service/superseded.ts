// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which request is the live frontier of its flow run (ADR-0044). A `returned`
// request is only actionable — resubmit, or recall from the revise window —
// until the approval goes on past it: a resubmit opens the next round, and a
// later approval node opens its own request, and either one supersedes it. The
// recall and resubmit doors refuse a superseded request
// (`assertLatestForRun`), and the served `viewer.superseded` leaf answers the
// same question for the page, from this one module, so the Recall and Resubmit
// buttons are hidden exactly where those doors refuse (#41042). The two closes
// of a request whose run ended in the revise window ask it too, for which
// request the window was (#42869).
//
// "Newer" is by `created_at`, then `id`, so two requests stamped the same
// instant read in one order whichever door asks and whatever the driver does
// with a tie.
//
// A newer request on the run supersedes a `returned` one where it came from
// it, never by being newer alone (#42184):
//
//  - it is a later round of the SAME node (ADR-0044 D3 judges the latest
//    request "for its (run, node)"); or
//  - it opened at or after this request was resubmitted. The run waits in the
//    revise window until then, so nothing opened before it is where the
//    approval went after this request, on whatever node.
//
// What that leaves out is a PARALLEL SIBLING. A flow stored before the
// fan-out refusal (`flow-concurrent-pause.ts` in `packages/spec`) still arms,
// with a finding, and one node of it may lead to two approval steps over
// unconditional edges. When the first is sent back before the slower branch
// reaches the second, the second opens on the same run while the run stands in
// the first one's revise window. Read as superseding, it made both doors
// refuse the returned request for good, with the run parked and no other door
// that could move it.
//
// The slower branch may also lead to the SAME step (#42873). The run cannot
// park there a second time, so the engine closes that request as it opens:
// `recalled`, by nobody. It never was a round. A round opens through this
// request's own resubmit, so a request that no resubmit came before, and that
// nobody closed, does not supersede. Every other newer request on the node
// still does, a round no resubmit was recorded for included.
//
// Only a `returned` request is judged that way. One of any other status is
// asked about by `continueRestoredRun` alone, and there every newer request on
// the run supersedes it: a decided step records no act the next step could be
// measured from, and that door identifies the pause it continues itself.
//
// Why one read per run and not one grouped read: `ApprovalEngine` exposes
// `find` / `insert` / `update` / `delete` only, so a newest-per-run has no
// grouped verb to go through, and one `$in` read reduced in the application
// either reads every row of every run or caps them and leaves some runs
// unanswered. A list page asks once per distinct run among its `returned`
// rows, and not at all when it has none.
//
// What each read costs, and how many run at once: `sys_approval_request`
// declares an index on (`flow_run_id`, `created_at`), so each read is an index
// seek, not a scan. Where the newest request is another one on another node, or
// a `recalled` one, two more reads settle it: the request's last `resubmit`
// (`sys_approval_action`, indexed by `request_id`) and the requests on its own
// node, within the one run. Each `recalled` one found there, newer than the
// request, costs one more. A page can hold up to 500 rows, so the
// reads go {@link RUN_READS_AT_ONCE} at a time, as `approver-holders.ts` bounds
// its own per-member resolutions.
// A leaf module: it imports nothing from `../approval-service.ts`.

import type { ApprovalEngine } from './options.js';
import { instantOf } from './run-step-log.js';

/** What the rule needs of the engine. */
type Reads = Pick<ApprovalEngine, 'find'>;

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** How many reads one list call has in flight at once. */
export const RUN_READS_AT_ONCE = 8;

/** The columns of a run's newest request that the rule reads. */
export interface NewestRequest {
  readonly id: string;
  readonly flow_node_id?: unknown;
  readonly status?: unknown;
  readonly created_at?: unknown;
}

/** How many requests of one step of one run are read: its rounds, and what its branches opened beside them. */
const REQUESTS_OF_A_STEP = 100;

/** The newest `limit` requests matching `where`, by `created_at` then `id`, the newest first. */
async function newestRequests(
  engine: Reads,
  where: { flow_run_id: string; flow_node_id?: string },
  limit: number,
): Promise<NewestRequest[]> {
  // SortNode's key is `order` (spec/data/query.zod.ts) — `direction` would
  // silently default to ascending and return the OLDEST row.
  const rows = await engine.find('sys_approval_request', {
    where,
    fields: ['id', 'flow_run_id', 'flow_node_id', 'status', 'created_at'],
    orderBy: [{ field: 'created_at', order: 'desc' }, { field: 'id', order: 'desc' }],
    limit,
    context: SYSTEM_CTX,
  });
  return (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.id != null)
    .map((row) => ({ ...row, id: String(row.id) }));
}

/** Whether `request` was closed with nobody closing it: `recalled`, and its `recall` row names no actor. */
async function closedByNobody(engine: Reads, request: NewestRequest): Promise<boolean> {
  if (request.status !== 'recalled') return false;
  const recalls = await engine.find('sys_approval_action', {
    where: { request_id: request.id, action: 'recall' },
    fields: ['id', 'actor_id'],
    limit: 1,
    context: SYSTEM_CTX,
  });
  const recall = Array.isArray(recalls) ? recalls[0] : undefined;
  return recall !== undefined && recall.actor_id == null;
}

/** Run `ask` over `items`, {@link RUN_READS_AT_ONCE} at a time, in order. */
async function inBatches<T, R>(items: readonly T[], ask: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let at = 0; at < items.length; at += RUN_READS_AT_ONCE) {
    out.push(...await Promise.all(items.slice(at, at + RUN_READS_AT_ONCE).map(ask)));
  }
  return out;
}

/** The newest request on each of `runIds`' runs. A run with no request is absent from the map. */
export async function newestRequestByRun(
  engine: Reads,
  runIds: readonly string[],
): Promise<Map<string, NewestRequest>> {
  const runs = [...new Set(runIds.filter(Boolean).map(String))];
  const newest = new Map<string, NewestRequest>();
  const answers = await inBatches(runs, async (run) => (await newestRequests(engine, { flow_run_id: run }, 1))[0]);
  answers.forEach((request, i) => { if (request) newest.set(runs[i], request); });
  return newest;
}

/**
 * Whether the approval went on past `raw`, given the newest request on its run
 * (the module header is the rule). A request with no run is not superseded.
 */
async function isSuperseded(engine: Reads, raw: any, newest: NewestRequest | undefined): Promise<boolean> {
  const id = String(raw.id);
  if (newest === undefined || newest.id === id) return false;
  if (raw.status !== 'returned') return true;
  // A row that names no node cannot be told from a sibling: the run's newest decides.
  if (raw.flow_node_id == null || newest.flow_node_id == null) return true;
  const node = String(raw.flow_node_id);
  if (String(newest.flow_node_id) === node && newest.status !== 'recalled') return true;

  const resubmits = await engine.find('sys_approval_action', {
    where: { request_id: id, action: 'resubmit' },
    fields: ['id', 'created_at'],
    orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: 1,
    context: SYSTEM_CTX,
  });
  const resubmit = Array.isArray(resubmits) ? resubmits[0] : undefined;
  // An instant that cannot be read is not evidence of a parallel branch.
  if (resubmit && !(instantOf(newest.created_at) < instantOf(resubmit.created_at))) return true;

  // Nothing opened since a resubmit. What is newer on its own node is a round
  // no resubmit was recorded for, or a parallel branch's request that the
  // engine closed as it opened.
  const onNode = await newestRequests(
    engine, { flow_run_id: String(raw.flow_run_id), flow_node_id: node }, REQUESTS_OF_A_STEP,
  );
  for (const request of onNode) {
    if (request.id === id) return false;
    if (!await closedByNobody(engine, request)) return true;
  }
  // Every request read is newer than this one, or the step has none.
  return onNode.length > 0;
}

/** The ids among `raws` that are superseded; a request that names no run never is. */
export async function supersededIds(engine: Reads, raws: readonly any[]): Promise<Set<string>> {
  const onRuns = raws.filter((raw) => raw?.flow_run_id);
  const newest = await newestRequestByRun(engine, onRuns.map((raw) => String(raw.flow_run_id)));
  const answers = await inBatches(onRuns, (raw) => isSuperseded(engine, raw, newest.get(String(raw.flow_run_id))));
  return new Set(onRuns.filter((_, i) => answers[i]).map((raw) => String(raw.id)));
}

/**
 * The ids among `raws` that are `returned` and superseded — the requests the
 * recall and resubmit doors refuse for being superseded. Only `returned` rows
 * are asked about: that is the one status both doors apply the rule to, so a
 * row of any other status reads not superseded even when a later request
 * exists on its run, and no read happens for a page holding no `returned` row.
 */
export async function supersededReturnedIds(
  engine: Reads,
  raws: readonly any[],
): Promise<Set<string>> {
  return supersededIds(engine, raws.filter((raw) => raw?.status === 'returned'));
}
