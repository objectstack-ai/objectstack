// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44314] Bring the roll-up `summary` values of the parents a set of stored
 * child rows points to up to date, writing only where a value differs.
 *
 * A child write stores its rows and then its parents' roll-ups. Cut the
 * connection between the two and the rows are there while the totals are not,
 * and a seed replay, which finds every row unchanged and writes none, never
 * recomputed them. The seed loader asks this for the rows it found already
 * there, through `ObjectQL#repairStaleSummaries`.
 *
 * Nothing here computes a total. The value a roll-up should have is
 * {@link aggregateSummaryValues}' (the recompute's own grouped aggregate: one
 * read per roll-up and per 500 parents, the filter and the empty-set value
 * included), and a parent that needs writing goes through the child-write
 * recompute itself, which reads it again and moves the parent's own parents.
 * This module only compares ({@link summaryHolds}), and leaves a value alone
 * that is what its column makes of the right one: writing it again would store
 * the same rounded number, at every load.
 *
 * The caller may hand over the parent rows it has read (`stored`). A parent
 * whose handed value already matches costs no read of its own; one that
 * differs, or was not handed over, is read once more before anything is
 * written, so a value that moved since is not written again. A parent that no
 * longer exists has no roll-up to repair.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { withTransientRetry } from '@objectstack/core';
import type { ObjectQL } from './engine.js';
import { summariesAndExpansionHost } from './engine-facet-hosts.js';
import { SummariesAndExpansionFacet } from './engine-summaries-and-expansion.js';
import { SUMMARY_GROUPED_AGGREGATE_CHUNK, aggregateSummaryValues, type SummaryDescriptor } from './summary-aggregate.js';
import { sameSummaryValue } from './summary-enable-refresh.js';
import type { SummaryRecomputeFailure } from './summary-errors.js';

export interface SummaryRepairRequest {
  /** The object the rows are of: the roll-ups over it are the ones looked at. */
  childObject: string;
  /** Child rows as stored: only their foreign keys are read, and only the parents they name are touched. */
  rows: ReadonlyArray<Record<string, unknown>>;
  /** A parent row the caller has already read, if it has. */
  stored?: (parentObject: string, parentId: string) => Record<string, unknown> | undefined;
  /** The context the rows are written with: its tenant scopes every read and write here. */
  context?: ExecutionContext;
}

export interface SummaryRepairOutcome {
  /** Roll-ups found wrong that could not be written: they are stale. */
  failures: SummaryRecomputeFailure[];
  /** Roll-ups that could not be read or compared: they may be stale. */
  unchecked: SummaryRecomputeFailure[];
}

/** The shortest decimal that names the single-precision number `single`, which is how PostgreSQL prints a `real`. */
function shortestSingle(single: number): number {
  for (let digits = 1; digits < 9; digits++) {
    const decimal = Number(single.toPrecision(digits));
    if (Math.fround(decimal) === single) return decimal;
  }
  return Number(single.toPrecision(9));
}

/**
 * Is `stored` what a parent's column holds once `computed` is written to it?
 * Equal as {@link sameSummaryValue} says, or different only by
 *  - the last digits of a double: a sum over the same rows in another order;
 *  - the rounding of a `summary` column made before #16318, which no upgrade
 *    changed: `real` on PostgreSQL (1234567.89 reads back as 1234567.9), and a
 *    column of two decimals (MySQL's `float(8,2)`, a generated migration's
 *    `numeric(18,2)`). A wrong total that is exactly such a rounding of the
 *    right one is taken for right: nothing here can tell the two apart.
 */
export function summaryHolds(stored: unknown, computed: unknown): boolean {
  if (sameSummaryValue(stored, computed)) return true;
  if (stored == null || computed == null || stored === '' || computed === '') return false;
  const held = Number(stored);
  const right = Number(computed);
  if (!Number.isFinite(held) || !Number.isFinite(right)) return false;
  if (Math.abs(held - right) <= 1e-13 * Math.max(Math.abs(held), Math.abs(right))) return true;
  const single = Math.fround(right);
  if (held === single || held === shortestSingle(single)) return true;
  return held === Number(right.toFixed(2));
}

const parentIdOf = (row: Record<string, unknown>, field: string): string | undefined => {
  const value = row?.[field];
  return value == null || value === '' ? undefined : String(value);
};

/** The body of `ObjectQL#repairStaleSummaries`; see the module comment. */
export async function repairStaleSummaries(engine: ObjectQL, request: SummaryRepairRequest): Promise<SummaryRepairOutcome> {
  const host = summariesAndExpansionHost.of(engine);
  const { childObject, rows, stored, context } = request;
  const outcome: SummaryRepairOutcome = { failures: [], unchecked: [] };
  const systemCtx = { ...(context ?? {}), isSystem: true } as ExecutionContext;
  const uncheckedOf = (desc: SummaryDescriptor, parentIds: Iterable<string>, error: unknown): void => {
    for (const parentId of parentIds) {
      outcome.unchecked.push({ childObject, parentObject: desc.parentObject, parentId, field: desc.summaryField, error });
    }
  };

  // The roll-ups whose value differs from the row the caller read, or that it read no row for.
  type Suspect = { desc: SummaryDescriptor; values: Map<string, unknown>; ids: string[] };
  const suspects = new Map<string, Suspect[]>();
  for (const desc of host.getSummaryDescriptors(childObject)) {
    const ids = [...new Set(rows.map((row) => parentIdOf(row, desc.fkField)).filter((id): id is string => id !== undefined))];
    if (ids.length === 0) continue;
    let values: Map<string, unknown>;
    try {
      values = await withTransientRetry(() => aggregateSummaryValues(engine, desc, ids, systemCtx), host.summaryRetryOptions);
    } catch (error) {
      uncheckedOf(desc, ids, error);
      continue;
    }
    const differing = ids.filter((id) => {
      const row = stored?.(desc.parentObject, id);
      return !row || !summaryHolds(row[desc.summaryField], values.get(id));
    });
    if (differing.length === 0) continue;
    suspects.set(desc.parentObject, [...(suspects.get(desc.parentObject) ?? []), { desc, values, ids: differing }]);
  }

  // The parents as they are now, and the ones still wrong: `foreign key` + parent id, each once.
  const stale = new Map<string, Record<string, unknown>>();
  for (const [parentObject, wrong] of suspects) {
    const ids = [...new Set(wrong.flatMap((s) => s.ids))];
    const current = new Map<string, Record<string, unknown>>();
    try {
      for (let start = 0; start < ids.length; start += SUMMARY_GROUPED_AGGREGATE_CHUNK) {
        const chunk = ids.slice(start, start + SUMMARY_GROUPED_AGGREGATE_CHUNK);
        const page = await withTransientRetry(() => host.find(parentObject, {
          where: { id: { $in: chunk } },
          fields: ['id', ...new Set(wrong.map((s) => s.desc.summaryField))],
          context: systemCtx,
        }), host.summaryRetryOptions);
        for (const row of page) current.set(String(row.id), row);
      }
    } catch (error) {
      for (const s of wrong) uncheckedOf(s.desc, s.ids, error);
      continue;
    }
    for (const { desc, values, ids: suspected } of wrong) {
      for (const id of suspected) {
        const row = current.get(id);
        if (!row || summaryHolds(row[desc.summaryField], values.get(id))) continue;
        stale.set(JSON.stringify([desc.fkField, id]), { [desc.fkField]: id });
      }
    }
  }

  if (stale.size > 0) {
    outcome.failures.push(...await SummariesAndExpansionFacet.recomputeSummaries.call(host, childObject, [...stale.values()], null, context));
  }
  return outcome;
}
