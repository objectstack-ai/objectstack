// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45810] The row budget (`OS_DATA_QUERY_ROW_BUDGET`) on the rows
 * `engine.aggregate` reads to group them itself.
 *
 * When the driver cannot run the grouping, `engine.aggregate` asks it for every
 * matching row and groups them in memory. The doors judge the budget on the
 * GROUPS a read answers, so they never see those rows: a chart of twelve months
 * over a million records is twelve groups to its door. Only the engine can
 * count them, so the engine does, before it holds them: it asks the driver for
 * ONE row more than the budget and refuses when that row comes back. The table
 * is never read whole first, and no answer is built from part of the rows.
 *
 * ## Which callers are held
 *
 * Every caller except a SYSTEM context (`context.isSystem === true`) and a
 * roll-up's own aggregate ({@link ROLLUP_AGGREGATE_OPTION}). That is what the
 * engine already knows, and the line its evaluation guards draw
 * (`credential-evaluation-guard.ts`):
 *
 * - a read that comes through a door (a list, a dataset or page chart, a
 *   report, an MCP tool) carries the person's context, or none when the
 *   request is anonymous. An absent context is never the system (ADR-0118 D2),
 *   so it is held too;
 * - the platform's own work (a roll-up recompute, a sharing sweep, a job, an
 *   action body) says `isSystem`. A budget an operator set for the doors must
 *   not make a stored total or a grant fail.
 *
 * The context is judged, not the door: a hook that aggregates through its
 * `ctx.api` reads as the person whose write fired it, and is held as they are.
 *
 * With no budget set the read runs exactly as it was handed in. A driver that
 * groups by itself never comes here: it walks no row into this server.
 */

import type { QueryAST } from '@objectstack/spec/data';
import { refuseGroupedRowsOverBudget, resolveQueryReadLimits, type QueryReadLimitLogger } from '@objectstack/types';
import { ROLLUP_AGGREGATE_OPTION } from './record-currency-aggregate-door.js';

/** Who asked for the aggregate: the context it runs in and the read options it was given. */
export interface GroupedRowsCaller {
  readonly context?: { readonly isSystem?: unknown } | null;
  readonly options?: unknown;
}

/** The budget this caller's rows are held to; `undefined` when none is set or the read is the platform's own. */
function rowBudgetFor(caller: GroupedRowsCaller): number | undefined {
  if (caller.context?.isSystem === true) return undefined;
  if ((caller.options as Record<symbol, unknown> | null | undefined)?.[ROLLUP_AGGREGATE_OPTION] !== undefined) return undefined;
  return resolveQueryReadLimits().rowBudget;
}

/**
 * Read the rows an aggregate groups in memory, held to the row budget. `read`
 * is the driver call; it gets `ast` as it is when nothing holds the read, and
 * otherwise `ast` with a `limit` one past the budget. Throws
 * `QueryRowBudgetExceededError` when that one extra row comes back.
 */
export async function readRowsToGroup<R>(
  object: string,
  ast: QueryAST,
  caller: GroupedRowsCaller,
  read: (ast: QueryAST) => Promise<R[]>,
  logger?: QueryReadLimitLogger,
): Promise<R[]> {
  const budget = rowBudgetFor(caller);
  if (budget === undefined) return read(ast);
  const rows = await read({ ...ast, limit: budget + 1 });
  if (rows.length > budget) refuseGroupedRowsOverBudget(object, budget, rows.length, logger);
  return rows;
}
