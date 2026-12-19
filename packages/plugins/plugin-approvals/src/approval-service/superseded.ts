// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which request is the live frontier of its flow run (ADR-0044). A `returned`
// request is only actionable — resubmit, or recall from the revise window —
// while it is still the newest request on its run: a resubmit opens the next
// round, and a later approval node opens its own request, and either one
// supersedes it. The recall and resubmit doors refuse a superseded request
// (`assertLatestForRun`), and the served `viewer.superseded` leaf answers the
// same question for the page, from this one module, so the Recall and Resubmit
// buttons are hidden exactly where those doors refuse (#41042).
// A leaf module: it imports nothing from `../approval-service.ts`.

import type { ApprovalEngine } from './options.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * The rows one batched read scans per run before it stops. A run seen in the
 * scan is answered exactly: rows come newest first, so a run's first row in
 * the scan is its newest row overall. A run the cap leaves unseen is not
 * answered, and its requests read "not superseded" — the page then offers what
 * it offered before this module, and the door still refuses.
 */
const ROWS_PER_RUN = 50;

/**
 * The id of the newest request on each of `runIds`' runs, by `created_at`.
 * One run reads exactly the row the door's guard reads (newest, limit 1);
 * several are read in one query. A run with no request is absent from the map.
 */
export async function newestRequestIdByRun(
  engine: ApprovalEngine,
  runIds: readonly string[],
): Promise<Map<string, string>> {
  const runs = [...new Set(runIds.filter(Boolean).map(String))];
  const newest = new Map<string, string>();
  if (runs.length === 0) return newest;
  // SortNode's key is `order` (spec/data/query.zod.ts) — `direction` would
  // silently default to ascending and return the OLDEST row.
  const rows = await engine.find('sys_approval_request', {
    where: { flow_run_id: runs.length === 1 ? runs[0] : { $in: runs } },
    orderBy: [{ field: 'created_at', order: 'desc' }],
    limit: runs.length === 1 ? 1 : runs.length * ROWS_PER_RUN,
    context: SYSTEM_CTX,
  });
  for (const row of Array.isArray(rows) ? rows : []) {
    const run = row?.flow_run_id != null ? String(row.flow_run_id) : '';
    if (run && !newest.has(run)) newest.set(run, String(row.id));
  }
  return newest;
}

/**
 * Whether `raw` is superseded given the newest-by-run map: it names a run, and
 * a different request is the newest on it. A request with no run, or whose run
 * was not read, is not superseded.
 */
export function isSupersededBy(raw: any, newest: ReadonlyMap<string, string>): boolean {
  const run = raw?.flow_run_id != null ? String(raw.flow_run_id) : '';
  if (!run) return false;
  const latest = newest.get(run);
  return latest !== undefined && latest !== String(raw.id);
}

/**
 * The ids among `raws` that are `returned` and superseded — the requests the
 * recall and resubmit doors refuse for being superseded. Only `returned` rows
 * are asked about: that is the one status both doors apply the rule to, so no
 * read happens for a page holding none.
 */
export async function supersededReturnedIds(
  engine: ApprovalEngine,
  raws: readonly any[],
): Promise<Set<string>> {
  const returned = raws.filter((raw) => raw?.status === 'returned' && raw?.flow_run_id != null);
  const out = new Set<string>();
  if (returned.length === 0) return out;
  const newest = await newestRequestIdByRun(engine, returned.map((raw) => String(raw.flow_run_id)));
  for (const raw of returned) if (isSupersededBy(raw, newest)) out.add(String(raw.id));
  return out;
}
