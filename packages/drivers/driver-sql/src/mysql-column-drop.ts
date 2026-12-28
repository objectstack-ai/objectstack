// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Dropping a column on MySQL together with what stands on it.
 *
 * PostgreSQL's `DROP COLUMN` takes every index over the column with it. MySQL's
 * does not, in two shapes, both measured on 8.0.46:
 *
 *  - A UNIQUE index too wide for a MySQL key is carried by the driver's hash
 *    shadow, a generated column that reads the declared ones (see
 *    `SqlDriver.createHashShadowUniqueIndex`). MySQL refuses to drop a column a
 *    generated column reads: "has a generated column dependency".
 *  - A multi-column UNIQUE index keeps its remaining columns. `UNIQUE (a, b)`
 *    without `b` is `UNIQUE (a)`, a constraint nobody declared: it refuses rows
 *    that were valid, or refuses the drop when such rows are already stored.
 *
 * So {@link dropMysqlColumn} reads both from the catalog and removes them in
 * the SAME `ALTER TABLE` as the column. One statement, because a refusal then
 * leaves the table as it was: never a column without the constraint over it.
 *
 * A generated column is removed only when it is proved to be the driver's own
 * ({@link isDriverHashShadow}). Any other one refuses the drop, by name, before
 * a statement runs.
 *
 * Module-local functions, not `SqlDriver` methods: the class's `.d.ts` carries
 * its protected members, so a method would move a published entry point.
 */

import type { Knex } from 'knex';
import { GLOBAL_TENANT, NO_COMPANY, hashShadowColumnFor, isHashShadowColumn, type DriftOp } from './schema-drift.js';

/**
 * A `drop_column` op as the apply loop hands it on. `keepIndexes` names the
 * indexes metadata still declares whose rebuild was refused earlier in the same
 * run: the drop must not remove one of them as a side effect.
 */
export type ColumnDropOp = Extract<DriftOp, { type: 'drop_column' }> & { keepIndexes?: readonly string[] };

/** The digest `hashShadowDigestSql` builds, as the catalog stores it, each identifier replaced by `?`. */
const DIGEST_PART = `(?:\\?|coalesce\\(\\?,(?:_\\w+)?\\\\?'(?:${GLOBAL_TENANT}|${NO_COMPANY})\\\\?'\\))`;
const DRIVER_DIGEST = new RegExp(`^unhex\\(sha2\\((?:${DIGEST_PART}|concat\\(${DIGEST_PART}(?:,0x1f,${DIGEST_PART})+\\)),256\\)\\)$`);

/**
 * Is this generated column the driver's own hash shadow? Its name carries the
 * shadow suffix, its expression is exactly the digest the driver writes, and at
 * most one index keys it: the one whose name the shadow is derived from. A
 * shadow with no index left is one an earlier, interrupted run left behind; it
 * holds derived values only.
 */
function isDriverHashShadow(name: string, expression: string, keyedBy: readonly string[]): boolean {
  if (!isHashShadowColumn(name)) return false;
  const shape = expression.replace(/`(?:[^`]|``)+`/g, '?').replace(/\s+/g, '').toLowerCase();
  if (!DRIVER_DIGEST.test(shape)) return false;
  return keyedBy.length === 0 || (keyedBy.length === 1 && hashShadowColumnFor(keyedBy[0]!) === name);
}

/**
 * Drop `op.column`, with the driver's hash shadows that read it, their indexes,
 * and every multi-column UNIQUE index over it. Throws, with nothing changed,
 * when a generated column that is not the driver's reads it, or when the drop
 * would remove an index in `op.keepIndexes`.
 */
export async function dropMysqlColumn(
  host: { knex: Knex; logger: { warn: (message: string, meta?: any) => void } },
  op: ColumnDropOp,
): Promise<void> {
  const { knex } = host;
  const { table, column } = op;
  const inTable = { TABLE_SCHEMA: knex.client.database(), TABLE_NAME: table };
  const generated: Array<{ name: string; expression: string | null }> = await knex
    .select({ name: 'COLUMN_NAME', expression: 'GENERATION_EXPRESSION' })
    .from('information_schema.COLUMNS')
    .where(inTable);
  // A functional key part has no COLUMN_NAME; it still counts as a part.
  const keyParts: Array<{ index: string; column: string | null; nonUnique: number }> = await knex
    .select({ index: 'INDEX_NAME', column: 'COLUMN_NAME', nonUnique: 'NON_UNIQUE' })
    .from('information_schema.STATISTICS')
    .where(inTable);

  const indexes = new Set<string>();
  const shadows: string[] = [];
  const foreign: string[] = [];
  const kept = new Set<string>();
  const quoted = `\`${column.replace(/`/g, '``')}\``;
  for (const { name, expression } of generated) {
    if (name === column || !expression?.includes(quoted)) continue;
    const keyedBy = [...new Set(keyParts.filter((p) => p.column === name).map((p) => p.index))];
    if (!isDriverHashShadow(name, expression, keyedBy)) {
      foreign.push(name);
      continue;
    }
    shadows.push(name);
    for (const index of keyedBy) indexes.add(index);
    for (const index of op.keepIndexes ?? []) if (hashShadowColumnFor(index) === name) kept.add(index);
  }
  if (foreign.length > 0) {
    throw new Error(
      `column '${column}' was not dropped: the generated column(s) ${foreign.map((c) => `'${c}'`).join(', ')} read it `
        + 'and are not the driver\'s to remove. Drop or change them first, then run this again.',
    );
  }

  for (const part of keyParts) {
    if (part.column !== column || Number(part.nonUnique) !== 0 || part.index === 'PRIMARY') continue;
    if (keyParts.filter((p) => p.index === part.index).length > 1) indexes.add(part.index);
  }
  for (const index of op.keepIndexes ?? []) if (indexes.has(index)) kept.add(index);
  if (kept.size > 0) {
    throw new Error(
      `column '${column}' was not dropped: the unique index(es) ${[...kept].map((i) => `'${i}'`).join(', ')} still use it, `
        + 'metadata declares them over other columns now, and their rebuild did not succeed in this run.',
    );
  }

  const drops = [...[...indexes].map((i) => ['INDEX', i]), ...[...shadows, column].map((c) => ['COLUMN', c])];
  await knex.raw(
    `ALTER TABLE ?? ${drops.map(([kind]) => `DROP ${kind} ??`).join(', ')}`,
    [table, ...drops.map(([, name]) => name!)],
  );
  if (indexes.size > 0) {
    host.logger.warn(
      `[schema-drift] dropping '${column}' from '${table}' also removed the unique index(es) `
        + `${[...indexes].map((i) => `'${i}'`).join(', ')}, which cannot stand without it.`,
      { table, column, indexes: [...indexes], shadows },
    );
  }
}
