// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45882] The hook events around a recycle-bin restore: `beforeRestore` and
 * `afterRestore`, once for each row of the entry, each on the row's own object.
 * An app that lists neither is not touched: with no matching hook this module
 * builds nothing and reads nothing. The contract an author reads stands on
 * `HookEvent` (`@objectstack/spec/data`).
 *
 * ## The context is an insert's
 *
 * One hook body may list `beforeInsert` and `beforeRestore`, so the context is
 * built as `insert` builds it (`engine-insert.ts`): the row in `input.data`, no
 * `input.id`, no `previous`, booleans as booleans, and one context object for
 * the row through both phases. `input.data` is the whole row as it will be
 * written, its `id`, `created_by` and `created_at` included. It holds no value
 * of a `secret` field: the delete released it (ADR-0148 D4).
 *
 * ## The row cannot be changed
 *
 * A restore writes a row back as it stood (ADR-0148 D2). Each row's hooks get a
 * copy, and a copy that differs afterwards refuses the restore
 * ({@link restoredRowChangedRefusal}): the engine refuses a hook that moves its
 * target or an `increment`, and does not drop the change in silence.
 *
 * ## Where the two phases stand (`writeBack`, `restore.ts`)
 *
 * `beforeRestore` runs for every row, in the snapshot's order, after the
 * restore's own refusals and before the first write. `afterRestore` runs for
 * every row after the rows and the re-links are written, and before the entry
 * is removed. Both run inside the restore's unit of work, so a throw undoes it.
 * The entry goes last because a restore over two datasources has no transaction:
 * a throw then undoes write by write, and an entry that still stands needs no
 * undo. Roll-ups follow `afterRestore`, as they follow `afterInsert` on an insert
 * (in the unit's transaction where there is one), and `data.record.restored`
 * follows the unit, so nothing is announced for a restore that a hook undid.
 */

import { isDeepStrictEqual } from 'node:util';
import type { HookContext, RecycleBinSnapshotRow } from '@objectstack/spec/data';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { withContextTimezone } from '../context-timezone.js';
import { declaredColumnSet, selectedStoredColumns, storedColumnsLeftUnwritten, withDeclaredColumnsOnly, withSelectedColumnsAnswered } from '../declared-read-columns.js';
import type { InsertHost } from '../engine-insert.js';
import { hydrateWriteFormulas } from '../engine-top-level.js';
import { formulaWorkCalendarsFor } from '../formula-work-calendars.js';
import { copyValue } from '../hook-stored-row.js';
import { coerceBooleanFields } from '../validation/record-validator.js';

/** The code of a restore refused because a `beforeRestore` hook changed the row. */
export const HOOK_CHANGED_RESTORED_ROW_ERROR_CODE = 'ERR_HOOK_CHANGED_RESTORED_ROW';

/** The insert members a restore's hook context is built from, and the check whether a hook matches. */
export type RestoreHookHost = Pick<
  InsertHost,
  | '_registry' | 'buildHookApi' | 'buildProvenance' | 'buildSession' | 'buildUser' | 'facade' | 'formulaFaultSink'
  | 'formulaOptionLabels' | 'permissionResolution' | 'resolveFormulaPermissions' | 'resolveFormulaRelated' | 'triggerHooks'
>;

type Row = Record<string, unknown>;

/** The two dispatches of one restore, for {@link restoreHooksFor}'s caller to run inside its unit. */
export interface RestoreHooks {
  /** The restore's context, with the organization's time zone when the caller named none. */
  readonly context: ExecutionContext | undefined;
  /** Dispatch `beforeRestore` for every row; a throw refuses the restore. */
  before(writeContext: ExecutionContext | undefined): Promise<void>;
  /** Dispatch `afterRestore` for every row; `stored` is what the driver answered for each. */
  after(writeContext: ExecutionContext | undefined, stored: readonly unknown[]): Promise<void>;
}

/**
 * The refusal of a restore whose row a `beforeRestore` hook changed. The hook
 * needs the fix, not the caller, so it carries a code and no status, as the
 * other hook refusals do (`HookTargetRebindError`).
 */
function restoredRowChangedRefusal(row: RecycleBinSnapshotRow, fields: string[]): Error {
  const err: any = new Error(
    `Refusing the restore: a 'beforeRestore' hook on '${row.object}' changed ${fields.map((f) => `'${f}'`).join(', ')} of record '${row.id}'. ` +
      'A restore writes a record back as it was deleted, so the change would be lost. Nothing was restored. ' +
      'To refuse the restore, throw from the hook. To change the record, write it from an \'afterRestore\' hook through `ctx.api`. ' +
      "In a hook that also runs on 'beforeInsert', make the change only when `ctx.event` is 'beforeInsert'.",
  );
  err.name = 'RestoredRowChangedError';
  err.code = HOOK_CHANGED_RESTORED_ROW_ERROR_CODE;
  err.object = row.object;
  err.recordId = row.id;
  err.fields = fields;
  return err;
}

/** The fields whose value differs, in the order the row holds them; an absent key and `undefined` are the same. */
function changedFields(before: Row, after: unknown): string[] {
  const now = (after !== null && typeof after === 'object' ? after : {}) as Row;
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((key) => !isDeepStrictEqual(before[key], now[key]));
}

/** The stored row as an `afterInsert` hook is handed one: declared columns, unwritten ones `null`, formulas, booleans. A copy. */
async function storedRow(host: RestoreHookHost, object: string, written: Row, answer: unknown, context: ExecutionContext | undefined): Promise<Row> {
  const schema = host._registry.getObject(object);
  const row = answer !== null && typeof answer === 'object' && !Array.isArray(answer) ? (answer as Row) : written;
  const left = storedColumnsLeftUnwritten(selectedStoredColumns(schema, undefined), written);
  const shaped = withSelectedColumnsAnswered(withDeclaredColumnsOnly(row, declaredColumnSet(schema)), left);
  const stored = copyValue({ ...shaped }, new Map()) as Row;
  await hydrateWriteFormulas(
    schema, [stored], context,
    (plan, records) => host.resolveFormulaPermissions(object, plan, records, context, host.permissionResolution(context)),
    host.formulaFaultSink(object),
    (plan, records) => host.resolveFormulaRelated(schema, plan, records, context),
    (plan) => host.formulaOptionLabels(schema, plan, context),
    (plan, records) => formulaWorkCalendarsFor(host.facade, plan, records, context),
  );
  return coerceBooleanFields(schema as Parameters<typeof coerceBooleanFields>[0], stored);
}

/**
 * The hook dispatches of a restore of `rows`, or `undefined` when no hook
 * matches either event on any of their objects.
 */
export async function restoreHooksFor(
  host: RestoreHookHost,
  hasHooksFor: (event: string, object: string) => boolean,
  rows: readonly RecycleBinSnapshotRow[],
  caller: ExecutionContext | undefined,
): Promise<RestoreHooks | undefined> {
  const matching = (event: string) => new Set([...new Set(rows.map((r) => r.object))].filter((object) => hasHooksFor(event, object)));
  const guarded = matching('beforeRestore');
  const followed = matching('afterRestore');
  if (guarded.size === 0 && followed.size === 0) return undefined;
  // A person's context has its zone from the middleware chain. A system
  // restore's has none, and a hook's condition may name a day.
  const context = await withContextTimezone(host.facade, caller);

  const scope: Record<string, unknown> = {};
  const contexts = new Map<RecycleBinSnapshotRow, HookContext>();
  const positions = new Map<string, number>();
  const indexOf = new Map(rows.map((row) => {
    const index = positions.get(row.object) ?? 0;
    positions.set(row.object, index + 1);
    return [row, index] as const;
  }));
  /** The row as it is written, the caller's to compare with; the hooks get a copy. */
  const writtenRow = (row: RecycleBinSnapshotRow): Row =>
    coerceBooleanFields(host._registry.getObject(row.object) as Parameters<typeof coerceBooleanFields>[0], { ...row.values, id: row.id } as Row);
  const contextOf = (row: RecycleBinSnapshotRow, event: 'beforeRestore' | 'afterRestore', writeContext: ExecutionContext | undefined): HookContext => {
    const held = contexts.get(row);
    if (held) {
      held.event = event;
      return held;
    }
    const built: HookContext = {
      object: row.object,
      event,
      input: { data: copyValue(writtenRow(row), new Map()), options: { context: caller } },
      dispatch: { mode: rows.length > 1 ? 'per-row' : 'record', index: indexOf.get(row)!, scope },
      session: host.buildSession(writeContext),
      provenance: host.buildProvenance(writeContext),
      user: host.buildUser(writeContext),
      api: host.buildHookApi(writeContext),
      transaction: writeContext?.transaction,
      ql: host.facade,
    };
    contexts.set(row, built);
    return built;
  };

  return {
    context,
    async before(writeContext) {
      for (const row of rows) {
        if (!guarded.has(row.object)) continue;
        const hookContext = contextOf(row, 'beforeRestore', writeContext);
        await host.triggerHooks('beforeRestore', hookContext);
        const changed = changedFields(writtenRow(row), (hookContext.input as { data?: unknown }).data);
        if (changed.length > 0) throw restoredRowChangedRefusal(row, changed);
      }
    },
    async after(writeContext, stored) {
      for (const [index, row] of rows.entries()) {
        if (!followed.has(row.object)) continue;
        const hookContext = contextOf(row, 'afterRestore', writeContext);
        hookContext.result = await storedRow(host, row.object, writtenRow(row), stored[index], writeContext);
        await host.triggerHooks('afterRestore', hookContext);
      }
    },
  };
}
