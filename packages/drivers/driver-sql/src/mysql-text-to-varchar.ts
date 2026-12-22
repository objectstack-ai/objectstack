// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The MySQL TEXT → `varchar(n)` conversion at the migration door (ruling A1′
 * on the keyed-TEXT index card).
 *
 * A column created as TEXT before its field declared a usable `maxLength`
 * stays TEXT, because the additive sync never rewrites a column's type, and
 * MySQL refuses every index that keys it (ER_BLOB_KEY_WITHOUT_LENGTH).
 * `diffManagedTable` reports it as `narrow_varchar` over the TEXT column at
 * category `needs_confirm` (never `destructive`: the artifact-pinned boot
 * refuses `destructive` alone, and every database this describes is already
 * serving). The two halves here decide the rest from the DATA:
 *
 * - {@link applyTextToVarcharPreflight}, the plan-side probe: clean rows keep
 *   the entry at `warning`; rows longer than n add an `applyLimit` naming them,
 *   which `os migrate apply` refuses however the entry is confirmed.
 * - {@link convertMysqlTextColumnToVarchar}, the apply arm `applyDriftOpInPlace`
 *   routes a TEXT-source `narrow_varchar` to: it probes again, under strict SQL
 *   mode and a bounded metadata-lock wait, and restates the column's NOT NULL,
 *   DEFAULT, character set, collation and comment from the catalog.
 *
 * Module-local functions, not `SqlDriver` methods: the class's `.d.ts` carries
 * its protected members, so a method would move a published entry point.
 */

import type { Knex } from 'knex';
import { isMariaDbServerVersion } from './mysql-column-restatement.js';
import { isTextFamilyColumn, type ManagedDriftEntry } from './schema-drift.js';

type RunRaw = (sql: string, bindings: unknown[]) => Promise<unknown>;

/** The row array of a `knex.raw` answer: mysql2 answers `[rows, fields]`. */
const rowsOf = (res: any): any[] => (Array.isArray(res?.[0]) ? res[0] : (res?.rows ?? res ?? []));

/**
 * Rows of `table` whose `column` holds a value longer than `chars`
 * characters, as the operator needs them named: the count, and the ids and
 * lengths of the first five. MySQL only (`CHAR_LENGTH`); every caller is.
 */
async function probeOverLongTextRows(
  run: RunRaw,
  table: string,
  column: string,
  chars: number,
): Promise<{ count: number; sample: string }> {
  const counted = rowsOf(await run('SELECT COUNT(*) AS n FROM ?? WHERE CHAR_LENGTH(??) > ?', [table, column, chars]));
  const count = Number(counted?.[0]?.n ?? 0);
  if (count === 0) return { count, sample: '' };
  const sampled = rowsOf(
    await run('SELECT ?? AS id, CHAR_LENGTH(??) AS len FROM ?? WHERE CHAR_LENGTH(??) > ? ORDER BY ?? LIMIT 5', [
      'id',
      column,
      table,
      column,
      chars,
      'id',
    ]),
  );
  const shown = sampled.map((r) => `id ${String(r.id)} (${Number(r.len)} chars)`).join('; ');
  return { count, sample: count > sampled.length ? `${shown}; …and ${count - sampled.length} more` : shown };
}

/**
 * The plan-side probe of every TEXT-source `narrow_varchar` entry in
 * `entries`, rewritten in place. Clean data keeps the entry `needs_confirm`,
 * at `warning`: the conversion loses nothing. Rows longer than n keep it
 * `needs_confirm` and add an `applyLimit` naming them. A failed probe leaves
 * the entry as the differ wrote it; the apply probes again before it alters
 * anything.
 */
export async function applyTextToVarcharPreflight(knex: Knex, entries: ManagedDriftEntry[]): Promise<void> {
  for (const d of entries) {
    const op = d.op;
    if (op.type !== 'narrow_varchar' || op.from !== undefined || !isTextFamilyColumn(d.actual)) continue;
    let found: { count: number; sample: string };
    try {
      found = await probeOverLongTextRows((sql, b) => knex.raw(sql, b as any), op.table, op.column, op.to);
    } catch {
      continue;
    }
    if (found.count === 0) {
      d.severity = 'warning';
      d.message =
        `${op.table}.${op.column}: the column is ${String(d.actual).toUpperCase()} but metadata builds it as ` +
        `varchar(${op.to}), and MySQL cannot key a TEXT column. No stored value is longer than ${op.to} ` +
        `characters, so "os migrate apply" converts it without losing data, keeping its NOT NULL and DEFAULT.`;
      continue;
    }
    d.applyLimit = `${found.count} row(s) hold a value longer than ${op.to} characters: ${found.sample}`;
    d.message =
      `${op.table}.${op.column}: the column is ${String(d.actual).toUpperCase()} but metadata builds it as ` +
      `varchar(${op.to}), and MySQL cannot key a TEXT column. ${d.applyLimit}. The conversion is BLOCKED: ` +
      `"os migrate apply" probes again and refuses, and the column stays ${String(d.actual).toUpperCase()}. ` +
      `Shorten or remove those values, or declare a larger \`maxLength\`, then re-run "os migrate plan".`;
  }
}

/**
 * The apply arm of `narrow_varchar` over a MySQL TEXT column. On ONE pinned
 * connection: a bounded metadata-lock wait (`lockWaitSeconds`), strict SQL
 * mode (so the ALTER refuses rather than truncates a value written after the
 * probe), a re-probe that refuses on any value longer than `chars`, then
 * `MODIFY` to `varchar(chars)` restating the column's NOT NULL, DEFAULT,
 * character set, collation and comment from the catalog — MODIFY drops
 * whatever it does not repeat. Answers `false` (skipped) on a refusal, with
 * the rows named at warn. The session's prior `lock_wait_timeout` and
 * `sql_mode` are restored.
 */
export async function convertMysqlTextColumnToVarchar(
  host: { knex: Knex; logger: { warn(message: string, ...rest: any[]): void } },
  table: string,
  column: string,
  chars: number,
  lockWaitSeconds: number,
): Promise<boolean> {
  return host.knex.transaction(async (trx) => {
    const run = (sql: string, bindings: unknown[] = []) => trx.raw(sql, bindings as any);
    const prior = rowsOf(await run('SELECT @@session.lock_wait_timeout AS lw, @@session.sql_mode AS sm'))[0] ?? {};
    await run('SET SESSION lock_wait_timeout = ?', [lockWaitSeconds]);
    await run(`SET SESSION sql_mode = CONCAT_WS(',', NULLIF(@@session.sql_mode, ''), 'STRICT_ALL_TABLES')`);
    try {
      const found = await probeOverLongTextRows(run, table, column, chars);
      if (found.count > 0) {
        host.logger.warn(
          `[schema-drift] did not convert ${table}.${column} to varchar(${chars}): ${found.count} row(s) hold a ` +
            `value longer than ${chars} characters: ${found.sample}. The column stays TEXT.`,
        );
        return false;
      }
      const cat = rowsOf(
        await run(
          `SELECT is_nullable AS nl, column_default AS dv, extra AS ex, character_set_name AS cs,
                  collation_name AS co, column_comment AS cm, version() AS sv
             FROM information_schema.columns
            WHERE table_schema = database() AND table_name = ? AND column_name = ?`,
          [table, column],
        ),
      )[0];
      if (!cat) return false;
      const lit = (v: unknown) => trx.raw('?', [v as any]).toQuery();
      const parts = [`varchar(${chars})`];
      if (cat.cs) parts.push(`CHARACTER SET ${String(cat.cs)}`);
      if (cat.co) parts.push(`COLLATE ${String(cat.co)}`);
      parts.push(String(cat.nl).toUpperCase() === 'NO' ? 'NOT NULL' : 'NULL');
      if (isMariaDbServerVersion(cat.sv)) {
        // MariaDB reports a default as the SQL that states it: a string comes
        // quoted, and a nullable column with none reads `NULL` (measured on
        // 10.11.14). Quoting that again would store the text 'NULL' in every
        // row that leaves the column out.
        if (cat.dv !== null && cat.dv !== undefined && String(cat.dv) !== 'NULL') parts.push(`DEFAULT (${String(cat.dv)})`);
      } else if (cat.dv !== null && cat.dv !== undefined) {
        // An expression default (MySQL 8.0.13+, the only form a TEXT column
        // can carry) is reported as its expression, with the catalog's
        // backslash escaping of quotes (measured on 8.0.46:
        // `_utf8mb4\'anon\'`); restate it as that expression. A default
        // this cannot restate makes the ALTER fail, and the failure is
        // reported and skipped: the column is never left without it.
        const expr = String(cat.dv).replace(/\\(['\\])/g, '$1');
        parts.push(/DEFAULT_GENERATED/i.test(String(cat.ex ?? '')) ? `DEFAULT (${expr})` : `DEFAULT ${lit(cat.dv)}`);
      }
      if (cat.cm) parts.push(`COMMENT ${lit(cat.cm)}`);
      await run(`ALTER TABLE ?? MODIFY ?? ${parts.join(' ')}`, [table, column]);
      return true;
    } finally {
      try {
        await run('SET SESSION lock_wait_timeout = ?', [Number(prior.lw ?? lockWaitSeconds)]);
        await run('SET SESSION sql_mode = ?', [String(prior.sm ?? '')]);
      } catch {
        // Best-effort: never mask the refusal being thrown past this block.
      }
    }
  });
}
