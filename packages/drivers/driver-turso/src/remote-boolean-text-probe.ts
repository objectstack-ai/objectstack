// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Prove REMOTE boolean columns clean, by a read only.
 *
 * A SQLite boolean column whose cells may still hold a legacy text spelling
 * (`'true'`, `'false'`, `'1.0'`, `'0.0'`) is filtered through the driver's
 * boolean cell expression, which reads each cell as the boolean it spells
 * (`sql-driver-boolean-text-cell.ts` in `@objectstack/driver-sql`). That keeps
 * every filter correct, but the expression cannot use an index. The local face
 * drops it for a column its boot convergence leaves clean; the remote face
 * rewrites no stored row, so it drops it only for a column this probe reads and
 * finds holding no legacy text. A column the probe could not read stays
 * unproved and keeps the expression: correct answers, just unindexed.
 *
 * One statement for up to 200 columns, so a boot's steady state is one round-trip.
 * Each column's arm is an `exists`, so a column stops being read at its first
 * legacy cell.
 */

import { quoteSqliteIdentifier } from '@objectstack/driver-sql';
import { assertSafeIdentifier, type RemoteBackfillClient, type RemoteBackfillLogger } from './remote-canonical-backfill.js';

/** Arms per statement: below SQLite's default compound-select ceiling of 500. */
const PROBE_ARMS_PER_STATEMENT = 200;

/** A remote boolean column to probe. */
export interface RemoteBooleanProbeColumn {
  table: string;
  field: string;
}

/**
 * Read every column in `columns` and return the ones that hold no legacy text
 * spelling. `legacyTextSql` is the driver's own predicate (handed over, never
 * copied). Never throws: a failed read proves nothing and is logged.
 */
export async function probeRemoteBooleanColumns(
  client: RemoteBackfillClient,
  columns: readonly RemoteBooleanProbeColumn[],
  legacyTextSql: (columnSql: string) => string,
  logger: RemoteBackfillLogger,
): Promise<RemoteBooleanProbeColumn[]> {
  if (columns.length === 0) return [];
  try {
    const arms = columns.map(({ table, field }, i) => {
      assertSafeIdentifier(table);
      assertSafeIdentifier(field);
      return `select ${i} as i, exists(select 1 from "${table}" where ${legacyTextSql(quoteSqliteIdentifier(field))}) as dirty`;
    });
    const clean: RemoteBooleanProbeColumn[] = [];
    for (let start = 0; start < arms.length; start += PROBE_ARMS_PER_STATEMENT) {
      const result = await client.execute(arms.slice(start, start + PROBE_ARMS_PER_STATEMENT).join(' union all '));
      for (const row of result.rows as Array<{ i: unknown; dirty: unknown }>) {
        const column = columns[Number(row.i)];
        if (column && Number(row.dirty) === 0) clean.push(column);
      }
    }
    return clean;
  } catch (err) {
    logger.warn(
      `[driver-turso] could not read the remote boolean columns for legacy text; their filters keep reading ` +
        `each cell as the boolean it spells, without an index`,
      { error: err instanceof Error ? err.message : String(err) },
    );
    return [];
  }
}
