// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46638] The narrower unique index that a runtime-owned index lets go.
 *
 * Where a declared unique key gains a nullable column, the index of the narrower
 * key stays the only rule over the rows without that column, until the guard
 * over those rows stands (`widenedUniqueReplacements`, `@objectstack/driver-sql`).
 * `os migrate apply` builds that guard after it read the drift, so the narrower
 * index was retired only by the NEXT run, and until then it refused what the new
 * declaration admits: one person in the same position in two business units.
 *
 * So the plan names that index beside the guard, and once the guard stands the
 * run reads the drift again and applies that one step: the drift differ decides
 * then whether the index is superseded. Where the guard was not built, the index
 * stays. Nothing that the plan did not name is applied.
 */

import type { ManagedDriftEntry } from '@objectstack/driver-sql';
import type { SchemaStack } from './schema-migrate.js';
import type { SchemaSyncIndexStep } from './schema-sync-indexes.js';

interface PhysicalUnique { name: string; columns: string[]; unique: boolean; partial?: boolean }
interface EngineFace {
  registry?: { getObject?: (name: string) => { indexes?: unknown } | undefined };
  getDriverForObject?: (name: string) => { introspectIndexes?: (table: string) => Promise<PhysicalUnique[]> } | undefined;
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((c, i) => c === b[i]);

/** Does `wider` hold the parts of `key` in order, and more? */
function widens(wider: readonly string[], key: readonly string[]): boolean {
  let at = 0;
  for (const column of wider) if (column === key[at]) at += 1;
  return at === key.length && wider.length > key.length;
}

/** The unique keys an object declares without a name of its own, as `driver-sql` reads them. */
function declaredKeys(engine: EngineFace, object: string): string[][] {
  const indexes = engine.registry?.getObject?.(object)?.indexes;
  return (Array.isArray(indexes) ? indexes : [])
    .filter((i) => (i?.unique === true || i?.unique === 'global') && !i.name && Array.isArray(i.fields))
    .map((i) => i.fields as string[]);
}

/**
 * The steps, each one that is to be built with the index it lets go (`retires`).
 * Where the indexes of the table cannot be read, none is named and none is dropped.
 */
export async function nameRetiredKeys(steps: SchemaSyncIndexStep[], engineOf: () => unknown): Promise<SchemaSyncIndexStep[]> {
  if (!steps.some((step) => step.status === 'build' && step.rowScope !== null && !step.onCreatedTable)) return steps;
  const { buildIndexName } = await import('@objectstack/driver-sql');
  let engine: EngineFace;
  try { engine = engineOf() as EngineFace; } catch { return steps; }
  return Promise.all(steps.map(async (step) => {
    if (step.status !== 'build' || step.rowScope === null || step.onCreatedTable) return step;
    const keys = declaredKeys(engine, step.table);
    if (!keys.some((key) => widens(key, step.keyParts)) || keys.some((key) => same(key, step.keyParts))) return step;
    const name = buildIndexName(step.table, step.keyParts, true);
    try {
      const standing = await engine.getDriverForObject?.(step.table)?.introspectIndexes?.(step.table);
      const old = standing?.find((i) => i.name === name && i.unique && i.partial !== true && same(i.columns, step.keyParts));
      return old ? { ...step, retires: name } : step;
    } catch {
      return step;
    }
  }));
}

/** What became of the superseded indexes, by name. All but `retired` still stand. */
export interface SupersededKeys {
  retired: string[];
  /** The drop was sent and did not go through: the driver's log says why. */
  failed: string[];
  /** The guard was not built, or the differ does not let the index go yet. */
  stay: string[];
  /** Not named in the plan, so left: the next run drops it. */
  nextRun: string[];
}

/**
 * Retire the named indexes whose guard this run has built.
 *
 * A guard over a column this run adds reads `unreadable` in the plan, which
 * then names no index for it. What the second reading finds on such a table is
 * reported as `nextRun` and not applied, since nobody confirmed it.
 */
export async function retireSupersededKeys(
  stack: Pick<SchemaStack, 'detectManagedDrift' | 'applyMigrationEntries'>,
  planned: readonly SchemaSyncIndexStep[],
  built: readonly SchemaSyncIndexStep[],
  applied: readonly ManagedDriftEntry[],
): Promise<SupersededKeys> {
  const names = planned.flatMap((step) => step.retires ?? []);
  const unread = new Set(planned.filter((step) => step.status === 'unreadable' && step.rowScope !== null).map((step) => step.table));
  if (names.length === 0 && unread.size === 0) return { retired: [], failed: [], stay: [], nextRun: [] };
  const droppedBy = (entries: readonly ManagedDriftEntry[]): string[] =>
    entries.flatMap((d) => (d.op.type === 'replace_unique_index' ? d.op.dropIndexNames : []));
  const gone = droppedBy(applied);
  const waiting = new Set(built.flatMap((step) => step.retires ?? []).filter((name) => !gone.includes(name)));
  let failed: string[] = [];
  let nextRun: string[] = [];
  if (waiting.size > 0 || unread.size > 0) {
    const safe = (await stack.detectManagedDrift()).filter((d) => d.op.type === 'replace_unique_index' && d.category === 'safe');
    nextRun = droppedBy(safe.filter((d) => unread.has(d.table)));
    const due = safe.filter((d) => droppedBy([d]).every((name) => waiting.has(name)));
    if (due.length > 0) {
      const now = droppedBy((await stack.applyMigrationEntries(due, { allowDestructive: false })).applied);
      gone.push(...now);
      failed = droppedBy(due).filter((name) => !now.includes(name));
    }
  }
  return {
    retired: names.filter((name) => gone.includes(name)),
    failed,
    stay: names.filter((name) => !gone.includes(name) && !failed.includes(name)),
    nextRun,
  };
}
