// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * import-users: the fields an installed code package adds to `sys_user`, and
 * the columns of the file that nothing took (#42798).
 *
 * ## Added fields, saved in a SECOND pass
 *
 * The rows are written by better-auth and under the system identity, so a
 * package's field cannot ride that write: the standard permissions (ADR-0092
 * D2 Amendment) would not judge it. The import collects the coerced values
 * while the rows land and saves them afterwards, one update per row under the
 * IMPORTING administrator's own execution context, as the `positions` pass
 * does. Field permissions, `readonly`, `unique` and the object's validation
 * judge it exactly as they judge an edit of that user. ⛔ Never under the
 * system identity, and ⛔ no rule about who may write is stated here.
 *
 *  - **Which fields** is {@link packageAddedFields}, read once per request.
 *  - **A refused field costs that field, never the user.** `rows[].addedFields`
 *    names each field with its outcome and the refusal's own code, and the row
 *    stays `ok`. One refused field refuses the whole update, so a refused
 *    update of several fields is repeated field by field: each is then judged
 *    alone, and the ones that may be written are.
 *  - **`strictReadonlyWrites`** makes a read-only field a refusal. Without it
 *    the engine drops the value and answers success.
 *  - **A blank cell writes nothing**, as in the import's other columns.
 *  - **A cell of the wrong type** fails its row before the account exists, in
 *    the runner's own coercion, dry run included.
 *  - **The pass does not run on `dryRun`**, for the position pass's reason.
 *
 * ## Columns nothing took
 *
 * The import writes a fixed set of columns plus the added fields. A value in
 * any other column used to disappear without a word. {@link ignoredColumns}
 * names each such column with the number of rows it held a value on, dry run
 * included. It reports; ⛔ it never widens what is written.
 */

import { isBlank } from '@objectstack/core';
import { isSummaryRecomputeRefusal, resolveThrownHttpError } from '@objectstack/types';
import { BUSINESS_UNIT_COLUMN } from './admin-import-users-business-unit.js';
import { packageAddedFields } from './package-added-fields.js';
import { SYS_USER_IMPORT_UPDATE_FIELDS } from './sys-user-writable-fields.js';

/** One added field's outcome on a row that landed. */
export interface ImportAddedFieldOutcome {
  field: string;
  outcome: 'saved' | 'refused';
  /**
   * The refusal's own error code, on `refused` only: `PERMISSION_DENIED` for a
   * field the importer may not edit or that is read-only, `DUPLICATE_RECORD`
   * for a value a unique field already holds, and so on. Every field of a
   * request that cannot be judged at all reads `NOT_IMPLEMENTED` (the host
   * wires no grant seam) or `PERMISSION_DENIED` (the caller's own access does
   * not resolve).
   */
  code?: string;
}

/** A column of the file that held a value and that the import did not take. */
export interface ImportIgnoredColumn {
  column: string;
  /** How many landed rows held a value in it (on a dry run: would land). */
  rows: number;
}

type Row = Record<string, unknown>;

/** The slice of a result row both halves read and stamp. */
interface LandedRow {
  id?: string;
  action?: string;
  error?: string;
  addedFields?: ImportAddedFieldOutcome[];
}

interface AddedFieldsEngine {
  update(objectName: string, data: any, options?: any): Promise<any>;
}

/** The importing administrator's own write access, or why there is none. */
export type ImportActorAccess =
  | { context: Row }
  | { code: 'NOT_IMPLEMENTED' | 'PERMISSION_DENIED' };

const landed = (row: LandedRow | undefined): row is LandedRow =>
  row?.action === 'created' || row?.action === 'updated';

/**
 * The added-field half of one import request. `keep` is called once for every
 * row that landed, with the row's coerced data; `save` runs after
 * the last row.
 */
export function addedFieldsPass(engine: AddedFieldsEngine, logger?: { warn(msg: string): void }) {
  const fields = packageAddedFields(engine, 'sys_user');
  const counts = { saved: 0, refused: 0 };
  // By record id: no two landed rows share one, since the runner refuses rows
  // that carry the same match key.
  const kept = new Map<string, Row>();

  const write = (id: string, values: Row, context: Row) =>
    engine.update('sys_user', { id, ...values }, { context, strictReadonlyWrites: true }).catch((error: unknown) => {
      // The user's row was written; only a roll-up that reads it was not.
      if (!isSummaryRecomputeRefusal(error)) throw error;
    });

  const saveRow = async (id: string, values: Row, context: Row): Promise<ImportAddedFieldOutcome[]> => {
    const names = Object.keys(values);
    if (names.length > 1) {
      try {
        await write(id, values, context);
        return names.map((field) => ({ field, outcome: 'saved' as const }));
      } catch {
        // Refused as a whole; each field answers for itself below.
      }
    }
    const outcomes: ImportAddedFieldOutcome[] = [];
    for (const field of names) {
      try {
        await write(id, { [field]: values[field] }, context);
        outcomes.push({ field, outcome: 'saved' });
      } catch (error) {
        const { code, status } = resolveThrownHttpError(error, 500);
        if (status >= 500) {
          logger?.warn(`[AuthPlugin] import-users: the added field '${field}' of user ${id} was not saved (${code}): ${
            (error as Error)?.message ?? error
          }`);
        }
        outcomes.push({ field, outcome: 'refused', code });
      }
    }
    return outcomes;
  };

  return {
    fields,
    counts,
    /** Does any row name an added field? A request that names none reads no access. */
    wanted: (rows: readonly Row[], nullValues?: string[]): boolean =>
      fields.size > 0 && rows.some((row) => Object.keys(row).some((k) => fields.has(k) && !isBlank(row[k], nullValues))),
    keep(id: string, data: Row): void {
      const values: Row = {};
      for (const [k, v] of Object.entries(data)) {
        if (fields.has(k) && v !== undefined && v !== null && v !== '') values[k] = v;
      }
      kept.set(id, values);
    },
    async save(results: ReadonlyArray<LandedRow | undefined>, access: ImportActorAccess | undefined): Promise<void> {
      for (const row of results) {
        if (!landed(row) || !row.id) continue;
        const values = kept.get(row.id) ?? {};
        const names = Object.keys(values);
        if (names.length === 0) continue;
        // `access` is read whenever a row names a field; without it nothing is
        // written, and every field says so.
        const outcomes = access && 'context' in access
          ? await saveRow(row.id, values, access.context)
          : names.map((field) => ({ field, outcome: 'refused' as const, code: access?.code ?? 'PERMISSION_DENIED' }));
        row.addedFields = outcomes;
        const refused = outcomes.filter((o) => o.outcome === 'refused');
        counts.saved += outcomes.length - refused.length;
        counts.refused += refused.length;
        // The shared sentence channel, claimed only when free (`noteManagerFailure`).
        if (refused.length > 0 && row.error === undefined) {
          row.error = `${refused.length === 1 ? 'Field' : 'Fields'} ${
            refused.map((o) => `${o.field} (${o.code})`).join(', ')} could not be saved. `
            + `This row landed; only ${refused.length === 1 ? 'that field' : 'those fields'} did not.`;
        }
      }
    },
  };
}

/** Read off every row: the identity, the profile, and the second-pass columns. */
const TAKEN_ON_CREATE: ReadonlySet<string> = new Set([
  'email', 'phone_number', 'phoneNumber', 'phone', 'name', 'role', 'manager_id', 'positions',
  BUSINESS_UNIT_COLUMN,
]);

/**
 * The columns that held a value on a row that landed (on a dry run: would land)
 * and that the import did not take, in the order the file names them.
 *
 * What is taken depends on the row: an updated user also takes the profile
 * fields an upsert may write (`image`, `locale`), and does not take an `email`
 * the rows were not matched by, because an import never changes one.
 */
export function ignoredColumns(input: {
  rows: readonly Row[];
  results: ReadonlyArray<LandedRow | undefined>;
  addedFields: ReadonlySet<string>;
  matchBy: 'email' | 'phone';
  nullValues?: string[];
}): ImportIgnoredColumn[] {
  const counts = new Map<string, number>();
  input.rows.forEach((row, i) => {
    const result = input.results[i];
    if (!landed(result)) return;
    const updated = result.action === 'updated';
    for (const column of Object.keys(row)) {
      const taken = updated && column === 'email'
        ? input.matchBy === 'email'
        : TAKEN_ON_CREATE.has(column)
          || input.addedFields.has(column)
          || (updated && SYS_USER_IMPORT_UPDATE_FIELDS.has(column));
      if (!taken && !isBlank(row[column], input.nullValues)) counts.set(column, (counts.get(column) ?? 0) + 1);
    }
  });
  return [...counts].map(([column, rows]) => ({ column, rows }));
}
