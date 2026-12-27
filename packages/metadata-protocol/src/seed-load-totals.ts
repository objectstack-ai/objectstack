// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44314] The roll-up `summary` values of the parents a seed load's rows
 * point to, checked at the end of the load for the rows it found already
 * there.
 *
 * A row this load writes recomputes its parents as every write does. A row it
 * finds and leaves alone recomputes nothing, and that is where a total stayed
 * wrong for good: a load cut off between a batch's rows and its parents'
 * totals leaves the rows stored, and every later load finds them unchanged.
 *
 * [#44359] So does a row this load stored without its parents' totals: the
 * answer to its insert was lost and a retry found it, or what runs after the
 * write failed ({@link SeedLoadTotals.noteStored}).
 *
 * The engine does the work (`ObjectQL#repairStaleSummaries`, probed for as
 * `insertMany` is: an engine without it loads as before). This class only
 * remembers, per object, the rows the load found, as they were read for the
 * write decision. They serve twice: as child rows, whose foreign keys name the
 * only parents looked at, and as parent rows, whose stored totals then need no
 * second read. So a load of a complete set writes nothing and adds one grouped
 * read per roll-up (and per 500 parents), plus one read of the parents that are
 * not rows of the load.
 */

/** A row's write options: its context names the organization the row is in. */
interface RowWriteOptions {
  readonly context: Record<string, unknown>;
}

/** One roll-up value the engine names: the shape of its recompute failure. */
export interface SeedTotalFailure {
  parentObject?: string;
  parentId?: string;
  field?: string;
  error?: unknown;
}

/** The engine's entry, as the loader reads it. */
interface TotalsRepairEngine {
  repairStaleSummaries?(request: {
    childObject: string;
    rows: ReadonlyArray<Record<string, unknown>>;
    stored?: (parentObject: string, parentId: string) => Record<string, unknown> | undefined;
    context?: unknown;
  }): Promise<{ failures: SeedTotalFailure[]; unchecked: SeedTotalFailure[] }>;
}

/**
 * Told of the totals of one object's parents the repair could not bring up to
 * date: `wrong` ones it could not write, or ones it could not check, which may
 * be wrong.
 */
export type SeedTotalsReport = (objectName: string, failures: SeedTotalFailure[], wrong: boolean) => void;

/** The log line for totals that could not be checked: what may be wrong, that nothing else says so, and the way out. */
export function uncheckedTotalsLine(objectName: string, failures: readonly SeedTotalFailure[]): string {
  const columns = [...new Set(failures.filter((f) => f.parentObject && f.field).map((f) => `${f.parentObject}.${f.field}`))];
  const cause = failures[0]?.error;
  return `[SeedLoader] ${failures.length} roll-up summary value(s) on ${columns.length > 0 ? columns.join(', ') : 'the parent record(s)'} ` +
    `could NOT be checked against the ${objectName} rows this load found already there. If an earlier load was cut off ` +
    `before it wrote them, they still disagree with their child rows, and this load reports success: true all the same: ` +
    `they are counted in summariesStale. Clear the cause below and re-run the seed. ` +
    `Cause: ${cause instanceof Error ? cause.message : String(cause ?? 'unknown')}`;
}

export class SeedLoadTotals {
  /** Per object: a row read before the write decision by its id, any other by itself. */
  private readonly rowsByObject = new Map<string, Map<unknown, { row: Record<string, unknown>; options: RowWriteOptions }>>();

  /** Keep the rows of `existing` a dataset landed on without inserting them. */
  noteFound(
    objectName: string,
    existing: ReadonlyArray<ReadonlyMap<string, Record<string, unknown>> | undefined>,
    landedIds: readonly string[],
    insertedIds: readonly string[],
    writeOptionsOf: (row: Record<string, unknown>) => RowWriteOptions,
  ): void {
    const inserted = new Set(insertedIds);
    const found = new Set(landedIds.filter((id) => !inserted.has(id)));
    if (found.size === 0) return;
    const rows = this.rowsOf(objectName);
    for (const map of existing) {
      for (const row of map?.values() ?? []) {
        const id = row?.id == null ? '' : String(row.id);
        if (found.has(id)) rows.set(id, { row, options: writeOptionsOf(row) });
      }
    }
  }

  /**
   * [#44359] Keep a row an insert of this load stored without computing its
   * parents' totals: as the retry read it, or as it was given to the insert.
   * Only its foreign keys are used, so it is not handed over as a parent row.
   */
  noteStored(objectName: string, row: Record<string, unknown>, options: RowWriteOptions): void {
    this.rowsOf(objectName).set(row, { row, options });
  }

  private rowsOf(objectName: string): Map<unknown, { row: Record<string, unknown>; options: RowWriteOptions }> {
    let rows = this.rowsByObject.get(objectName);
    if (!rows) this.rowsByObject.set(objectName, (rows = new Map()));
    return rows;
  }

  /**
   * Have the engine check the totals over the rows found, the objects loaded
   * last first: a child loads after its parent, so a repaired total has moved
   * the total above it before that one is checked. Never throws.
   */
  async repair(engine: unknown, report: SeedTotalsReport): Promise<void> {
    const target = engine as TotalsRepairEngine;
    if (typeof target?.repairStaleSummaries !== 'function') return;
    const stored = (object: string, id: string) => this.rowsByObject.get(object)?.get(id)?.row;
    for (const [objectName, rows] of [...this.rowsByObject].reverse()) {
      // One question per organization: a row is checked inside the one it is in.
      const byOptions = new Map<RowWriteOptions, Array<Record<string, unknown>>>();
      for (const { row, options } of rows.values()) {
        const group = byOptions.get(options);
        if (group) group.push(row);
        else byOptions.set(options, [row]);
      }
      for (const [options, group] of byOptions) {
        let outcome: { failures: SeedTotalFailure[]; unchecked: SeedTotalFailure[] };
        try {
          outcome = await target.repairStaleSummaries({ childObject: objectName, rows: group, stored, context: options.context });
        } catch (error) {
          outcome = { failures: [], unchecked: [{ error }] };
        }
        if (outcome.failures.length > 0) report(objectName, outcome.failures, true);
        if (outcome.unchecked.length > 0) report(objectName, outcome.unchecked, false);
      }
    }
  }
}
