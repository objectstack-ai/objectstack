// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] `bulkUpdate` in one statement on PostgreSQL.
 *
 * `bulkUpdate` runs `update` once per entry, and each `update` is an UPDATE and
 * a read-back: 1,000 rows are 2,000 round trips, and the rows stay locked for
 * all of them. PostgreSQL can take every entry's own values as rows of one
 * derived table and join it to the stored rows by id:
 *
 * ```sql
 * update "stock" set "on_hand" = "v"."c0", "updated_at" = CURRENT_TIMESTAMP
 *   from (select "id" as "k", "on_hand" as "c0" from "stock" where false
 *         union all select $1, $2
 *         union all select $3, $4) as "v"
 *  where "id" = "v"."k"
 * ```
 *
 * The first branch answers no row. It is there for its column types: a UNION
 * reads each parameter as its column's type, so a value is converted exactly as
 * `set "on_hand" = $1` converts it, and no column type has to be known here.
 *
 * ## What it must not change
 *
 * The answer, the stored rows and the error are those of the loop:
 *
 * - each entry goes through the same `formatInput`, `updated_at` stamp and
 *   organization scope as `update`, and the rows are read back the same way;
 * - a batch this shape does not carry ({@link entriesForOneStatement}) is left
 *   to the loop;
 * - when PostgreSQL refuses a value or a constraint, the statement is rolled
 *   back whole and the loop runs instead ({@link isRefusalOfOneRow}), so the
 *   refusal is the one `update` words for the entry it refuses.
 *
 * Two differences are left:
 *
 * - A unique column: the loop refuses a batch that is in conflict halfway
 *   through (`a` takes `b`'s old value before `b` has given it up), and one
 *   statement may accept it, when it happens to reach `b` first. What is then
 *   stored is what the batch asked for, and the unique index holds.
 * - The order of the row locks: the loop locks the rows in the order of the
 *   batch, and one statement locks them in the order its plan reads them. So
 *   two transactions that name the same rows in the same order can still
 *   deadlock. A caller that needs an order locks the rows first, with a
 *   `lockRows` read ordered by id.
 */

import type { DriverOptions } from '@objectstack/spec/data';
import type { Knex } from 'knex';
import type { BulkOperationsHost } from './sql-driver-bulk-operations.js';
import { lockConflictRefusal } from './sql-driver-lock-conflict.js';

/** The driver members this module reads. */
export type UpdateEachHost = Pick<
  BulkOperationsHost,
  | 'applyTenantScope'
  | 'auditMissingTenant'
  | 'formatInput'
  | 'formatOutput'
  | 'getBuilder'
  | 'keepSuppliedUpdatedAt'
  | 'knex'
  | 'physicalTableByObject'
  | 'rotationShardsOf'
  | 'stampsUpdatedAt'
  | 'updatedAtStamp'
  | 'updatedAtStampIsPresumed'
>;

/** One entry of a `bulkUpdate` batch. */
export interface UpdateEachEntry {
  id: string | number;
  data: Record<string, any>;
}

/** Entries that write the same columns: one statement carries them. */
interface ColumnGroup {
  readonly columns: readonly string[];
  /** Whether the driver stamps `updated_at` (else it is one of `columns`, or not written). */
  readonly stamped: boolean;
  readonly rows: { readonly id: string; readonly values: readonly unknown[] }[];
}

/** The rows of one statement. Past a few hundred, a longer list saves no measurable time. */
const ROWS_PER_STATEMENT = 500;

/** PostgreSQL numbers a statement's parameters in 16 bits. */
const PARAMETERS_PER_STATEMENT = 65_535;

/**
 * The batch as column groups, or `undefined` when it goes through the loop:
 *
 * - another dialect, an external object, a rotated object, or an `updated_at`
 *   column that is only presumed to exist (`update` recovers from a wrong guess);
 * - a single entry, which gains nothing;
 * - an id that is no string, or named twice (the loop applies both, in order);
 * - an entry that changes the row's id, writes nothing, or carries a database
 *   expression in place of a value.
 */
export function entriesForOneStatement(
  host: UpdateEachHost,
  object: string,
  updates: readonly UpdateEachEntry[],
  options?: DriverOptions,
): ColumnGroup[] | undefined {
  if ((host.knex.client as { dialect?: string }).dialect !== 'postgresql') return undefined;
  if (updates.length < 2) return undefined;
  if (host.physicalTableByObject[object] !== undefined || host.rotationShardsOf(object)) return undefined;
  const stamps = host.stampsUpdatedAt(object);
  if (stamps && host.updatedAtStampIsPresumed(object)) return undefined;

  const seen = new Set<string>();
  const groups = new Map<string, ColumnGroup>();
  for (const { id, data } of updates) {
    if (typeof id !== 'string' || seen.has(id)) return undefined;
    seen.add(id);
    const formatted: Record<string, unknown> = host.formatInput(object, data);
    const stamped = stamps && !host.keepSuppliedUpdatedAt(formatted, options);
    const columns: string[] = [];
    for (const column of Object.keys(formatted).sort()) {
      const value = formatted[column];
      // knex leaves an `undefined` out of an UPDATE's SET list.
      if (value === undefined || (stamped && column === 'updated_at')) continue;
      if (column === 'id') {
        if (value !== id) return undefined;
        continue;
      }
      if (isDatabaseExpression(value)) return undefined;
      columns.push(column);
    }
    if (columns.length === 0 && !stamped) return undefined;
    const key = JSON.stringify([stamped, columns]);
    let group = groups.get(key);
    if (group === undefined) groups.set(key, (group = { columns, stamped, rows: [] }));
    group.rows.push({ id, values: columns.map((column) => formatted[column]) });
  }
  return [...groups.values()];
}

/** A knex `Raw`, `Ref` or builder, which compiles into the statement instead of being bound. */
function isDatabaseExpression(value: unknown): boolean {
  return value !== null && (typeof value === 'object' || typeof value === 'function')
    && typeof (value as { toSQL?: unknown }).toSQL === 'function';
}

/**
 * Write `groups` and read the rows back, in the batch's order. `scoped` carries
 * the transaction the caller opened for the batch. A row that does not exist,
 * or that the organization scope hides, is left out, as the loop leaves it out.
 */
export async function updateInOneStatement(
  host: UpdateEachHost,
  object: string,
  updates: readonly UpdateEachEntry[],
  groups: readonly ColumnGroup[],
  scoped: DriverOptions,
): Promise<Record<string, unknown>[]> {
  host.auditMissingTenant(object, 'update', scoped);
  for (const { columns, stamped, rows } of groups) {
    const size = Math.min(ROWS_PER_STATEMENT, Math.floor(PARAMETERS_PER_STATEMENT / (columns.length + 1)));
    for (let from = 0; from < rows.length; from += size) {
      const payload: Record<string, unknown> = {};
      columns.forEach((column, i) => {
        payload[column] = host.knex.raw('??', [`v.c${i}`]);
      });
      if (stamped) payload.updated_at = host.updatedAtStamp();
      const builder = host.getBuilder(object, scoped).where('id', host.knex.raw('??', ['v.k']));
      host.applyTenantScope(builder, object, scoped);
      await builder
        .updateFrom(valuesTable(host.knex, object, columns, rows.slice(from, from + size)) as unknown as string)
        .update(payload);
    }
  }

  const stored = new Map<string, Record<string, unknown>>();
  for (let from = 0; from < updates.length; from += ROWS_PER_STATEMENT) {
    const ids = updates.slice(from, from + ROWS_PER_STATEMENT).map(({ id }) => id);
    const readback = host.getBuilder(object, scoped).whereIn('id', ids);
    host.applyTenantScope(readback, object, scoped);
    for (const row of await readback) stored.set(row.id, row);
  }
  const results: Record<string, unknown>[] = [];
  for (const { id } of updates) {
    const row = stored.get(id as string);
    if (row !== undefined) results.push(host.formatOutput(object, row));
  }
  return results;
}

/** The entries as the derived table `v`: the id as `k`, the values as `c0`, `c1`, … */
function valuesTable(knex: Knex, object: string, columns: readonly string[], rows: ColumnGroup['rows']): Knex.Raw {
  const typed = ['?? as ??', ...columns.map(() => '?? as ??')].join(', ');
  const row = `union all select ${['?', ...columns.map(() => '?')].join(', ')}`;
  const names = ['id', 'k', ...columns.flatMap((column, i) => [column, `c${i}`])];
  return knex.raw(
    `(select ${typed} from ?? where false ${rows.map(() => row).join(' ')}) as ??`,
    [...names, object, ...rows.flatMap(({ id, values }) => [id, ...values]), 'v'] as Knex.RawBinding[],
  );
}

/**
 * Whether the loop has to say what is wrong: PostgreSQL refused a value (class
 * 22), a constraint (23) or a name (42), and its error is about the joined
 * statement, not about one entry. Anything else (a lost connection, a timeout)
 * is no entry's fault, and running the batch again would only repeat it.
 */
export function isRefusalOfOneRow(error: unknown): boolean {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' && /^(?:22|23|42)[0-9A-Z]{3}$/.test(code);
}

/** What a statement that lost to another transaction owes its caller; every other error as it is. */
export function updateEachFault(error: unknown): unknown {
  return lockConflictRefusal(error) ?? error;
}
