// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// Which request is the live frontier of its flow run (ADR-0044). A `returned`
// request is only actionable — resubmit, or recall from the revise window —
// while it is still the newest request on its run: a resubmit opens the next
// round, and a later approval node opens its own request, and either one
// supersedes it. The recall and resubmit doors refuse a superseded request
// (`assertLatestForRun`), and the served `viewer.superseded` leaf answers the
// same question for the page, from this one module, so the Recall and Resubmit
// buttons are hidden exactly where those doors refuse (#41042).
//
// "Newest" is the door's reading: the run's row with the latest `created_at`,
// whichever node opened it.
//
// Why one read per run and not one grouped read: `ApprovalEngine` exposes
// `find` / `insert` / `update` / `delete` only, so a newest-per-run has no
// grouped verb to go through, and one `$in` read reduced in the application
// either reads every row of every run or caps them and leaves some runs
// unanswered. Each run is therefore asked exactly what the door asks — newest
// by `created_at`, limit 1 — projected to the columns read. A list page asks
// once per distinct run among its `returned` rows, and not at all when it has
// none, so the list answer is the door's answer for every row.
//
// What each read costs, and how many run at once: `sys_approval_request`
// declares an index on (`flow_run_id`, `created_at`), so each read is an index
// seek, not a scan (the door reads through this module too). A page can
// hold up to 500 rows, so the reads go {@link RUN_READS_AT_ONCE} at a time,
// as `approver-holders.ts` bounds its own per-member resolutions.
// A leaf module: it imports nothing from `../approval-service.ts`.

import type { ApprovalEngine } from './options.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** How many per-run reads one list call has in flight at once. */
export const RUN_READS_AT_ONCE = 8;

/**
 * The id of the newest request on each of `runIds`' runs, by `created_at`:
 * per run, the row the door's guard reads (newest, limit 1). A run with no
 * request is absent from the map.
 */
export async function newestRequestIdByRun(
  engine: ApprovalEngine,
  runIds: readonly string[],
): Promise<Map<string, string>> {
  const runs = [...new Set(runIds.filter(Boolean).map(String))];
  const newest = new Map<string, string>();
  for (let at = 0; at < runs.length; at += RUN_READS_AT_ONCE) {
    for (const [run, id] of await Promise.all(runs.slice(at, at + RUN_READS_AT_ONCE).map(newestOnRun))) {
      if (id !== null) newest.set(run, id);
    }
  }
  return newest;

  async function newestOnRun(run: string): Promise<readonly [string, string | null]> {
    // SortNode's key is `order` (spec/data/query.zod.ts) — `direction` would
    // silently default to ascending and return the OLDEST row.
    const rows = await engine.find('sys_approval_request', {
      where: { flow_run_id: run },
      fields: ['id', 'flow_run_id', 'created_at'],
      orderBy: [{ field: 'created_at', order: 'desc' }],
      limit: 1,
      context: SYSTEM_CTX,
    });
    const row = Array.isArray(rows) ? rows[0] : null;
    return [run, row?.id != null ? String(row.id) : null] as const;
  }
}

/**
 * Whether `raw` is superseded given the newest-by-run map: it names a run, and
 * a different request is the newest on it. A request with no run is not
 * superseded.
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
 * are asked about: that is the one status both doors apply the rule to, so a
 * row of any other status reads not superseded even when a later request
 * exists on its run, and no read happens for a page holding no `returned` row.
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
