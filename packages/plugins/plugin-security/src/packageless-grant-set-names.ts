// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The grants that name a
 * permission set with NO package column, bound to the engine's registry so the
 * install doors and the metadata save door can keep such a name to one holder.
 *
 * A grant whose `permission_set_package` is null resolves its set with no
 * caller (ADR-0150 D8 R1, `storedPermissionSetScope`), so a name such a grant
 * carries keeps one holder, whatever the namespaces
 * (`callerless-permission-set-names.ts` in `@objectstack/objectql` states the
 * rule). The registry's doors are synchronous and read no store, so this
 * module reads the store for them and binds the answer
 * (`bindPackagelessGrantPermissionSets`, `@objectstack/core`):
 *
 *  - **at boot** — `kernel:bootstrapped`, after the package backfill has bound
 *    every grant it can to its one holder, the grants with no package column
 *    are read once and bound by name. The store answers the question: one
 *    aggregate counts those grants per set name (the package-less predicate
 *    and the grouping run in the database), then one bounded read per name
 *    fetches a handful of their ids for the refusals to cite — never the whole
 *    grant table, never every id;
 *  - **on every write** — an engine `afterInsert` / `afterUpdate` /
 *    `afterDelete` hook keeps the binding current for each row it sees; a
 *    write it cannot attribute to one row id is read at the next boot.
 *
 * Until the boot read the binding is absent and the doors read no grant row:
 * the cold boot judges nothing (the boot report names a name two packages
 * already hold). A read that fails leaves no binding and says so at `warn`.
 */

import { bindPackagelessGrantPermissionSets, notePackagelessGrantRow } from '@objectstack/core';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD } from './grant-permission-set-name.js';
import { PERMISSION_SET_PACKAGE_COLUMN } from './stored-permission-set-package-backfill.js';

/** The `packageId` the hooks register under, so they bind and unbind as one. */
export const PACKAGELESS_GRANT_HOOK_PACKAGE = 'plugin-security:packageless-grant-set-names';

/** Grant ids the boot read fetches per set name: what a refusal cites (the count is always complete). */
const LISTED_ROWS_PER_NAME = 10;

/** The grants with no package column: null, or blank (`storedPermissionSetScope` reads blank as absent). */
const PACKAGELESS_WHERE = Object.freeze({
  $or: [{ [PERMISSION_SET_PACKAGE_COLUMN]: null }, { [PERMISSION_SET_PACKAGE_COLUMN]: '' }],
});

/** The alias the boot aggregate counts each set name's grants under. */
const COUNT_ALIAS = 'grants';

const SYSTEM_CTX = { isSystem: true } as const;

/** The engine surface this module reads and hooks — ObjectQL satisfies it. */
export interface PackagelessGrantEngine {
  getObject?(name: string): unknown;
  find?(object: string, options: Record<string, unknown>): Promise<unknown>;
  aggregate?(object: string, query: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  registerHook?: (event: string, handler: (ctx: any) => void | Promise<void>, options?: Record<string, unknown>) => void;
  unregisterHooksByPackage?: (packageId: string) => void;
}

/** The kernel logger, as this module uses it. */
export interface PackagelessGrantLogger {
  warn: (message: string, meta?: Record<string, unknown>) => void;
}

const text = (value: unknown): string | undefined => {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

/** The set a grant row names with no package column, or `undefined` for a row naming a package or nothing. */
export function packagelessGrantSetName(row: unknown): string | undefined {
  if (!row || typeof row !== 'object') return undefined;
  const r = row as Record<string, unknown>;
  if (text(r[PERMISSION_SET_PACKAGE_COLUMN]) !== undefined) return undefined;
  return text(r[GRANT_SET_NAME_FIELD]);
}

/** A count the store answered, as a whole number; `0` for anything else. */
const countOf = (value: unknown): number => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/**
 * Read the grants naming a set with no package column and bind them, by name,
 * to `engine` (and its registry): per name, how many there are and the ids of
 * a handful of them (module doc). Returns how many grants were bound, or
 * `undefined` when the store was not read (no grant object in this
 * composition, an engine that cannot aggregate, or a read that failed —
 * reported at `warn`).
 */
export async function bindPackagelessGrantSetNamesAtBoot(
  engine: PackagelessGrantEngine | null | undefined,
  logger?: PackagelessGrantLogger,
): Promise<number | undefined> {
  if (!engine || typeof engine.find !== 'function' || typeof engine.aggregate !== 'function') return undefined;
  if (typeof engine.getObject === 'function' && !engine.getObject(GRANT_OBJECT)) return undefined;
  const counts = new Map<string, number>();
  const byName = new Map<string, string[]>();
  let bound = 0;
  try {
    const groups = await engine.aggregate(
      GRANT_OBJECT,
      {
        where: PACKAGELESS_WHERE,
        groupBy: [GRANT_SET_NAME_FIELD],
        aggregations: [{ function: 'count', field: 'id', alias: COUNT_ALIAS }],
      },
      { context: SYSTEM_CTX },
    );
    for (const group of Array.isArray(groups) ? groups : []) {
      const name = text((group as Record<string, unknown> | null)?.[GRANT_SET_NAME_FIELD]);
      const count = countOf((group as Record<string, unknown> | null)?.[COUNT_ALIAS]);
      if (name === undefined || count === 0) continue;
      counts.set(name, (counts.get(name) ?? 0) + count);
    }
    for (const name of counts.keys()) {
      const page = await engine.find(GRANT_OBJECT, {
        where: { $and: [{ [GRANT_SET_NAME_FIELD]: name }, PACKAGELESS_WHERE] },
        fields: ['id', GRANT_SET_NAME_FIELD, PERMISSION_SET_PACKAGE_COLUMN],
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: LISTED_ROWS_PER_NAME,
        context: SYSTEM_CTX,
      });
      const ids: string[] = [];
      for (const row of Array.isArray(page) ? page : []) {
        // The store filtered by name and package; this re-check keeps a store
        // that reads the predicate loosely from listing a row it should not.
        const id = text((row as Record<string, unknown> | null)?.id);
        if (id !== undefined && packagelessGrantSetName(row) === name) ids.push(id);
      }
      byName.set(name, ids);
      bound += Math.max(counts.get(name)!, ids.length);
    }
  } catch (e) {
    logger?.warn(
      `[security] the ${GRANT_OBJECT} rows could not be read, so a permission-set name a grant carries with no ` +
        'package is NOT kept to one holder by the install and save doors until the next boot reads them',
      { error: (e as Error)?.message ?? String(e) },
    );
    return undefined;
  }
  bindPackagelessGrantPermissionSets(engine, byName, counts);
  return bound;
}

/**
 * The row an after-hook saw: its id, the set it names with no package
 * (`undefined`: none, or deleted), and — when the hook knows it — the set it
 * named with no package before the write (`before`: absent when unknown).
 */
function rowSeen(
  ctx: any,
  event: 'insert' | 'update' | 'delete',
): { id: string; name: string | undefined; before?: { name: string | undefined } } | undefined {
  const previous = ctx?.previous && typeof ctx.previous === 'object' ? ctx.previous : undefined;
  const result = ctx?.result && typeof ctx.result === 'object' && !Array.isArray(ctx.result) ? ctx.result : undefined;
  const data = ctx?.input?.data && typeof ctx.input.data === 'object' ? ctx.input.data : undefined;
  const id = text(result?.id) ?? text(previous?.id) ?? text(ctx?.input?.id);
  if (id === undefined) return undefined;
  // An insert's row is new; an update's or a delete's pre-image is known only
  // when the engine handed one that carries the set's name.
  const before = event === 'insert'
    ? { name: undefined }
    : previous && GRANT_SET_NAME_FIELD in previous ? { name: packagelessGrantSetName(previous) } : undefined;
  const name = event === 'delete' ? undefined : packagelessGrantSetName({ ...previous, ...data, ...result });
  return { id, name, ...(before ? { before } : {}) };
}

/**
 * Keep the binding current: every grant written or removed is noted again by
 * its id. Returns `false` when the engine exposes no hook registry.
 */
export function registerPackagelessGrantSetNameHooks(engine: PackagelessGrantEngine | null | undefined): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  const note = (event: 'insert' | 'update' | 'delete') => (ctx: any): void => {
    if (ctx?.object !== GRANT_OBJECT) return;
    const seen = rowSeen(ctx, event);
    if (seen) notePackagelessGrantRow(engine, seen.id, seen.name, seen.before);
  };
  engine.registerHook('afterInsert', note('insert'), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  engine.registerHook('afterUpdate', note('update'), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  engine.registerHook('afterDelete', note('delete'), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  return true;
}

/** Unbind the hooks (plugin teardown). */
export function unregisterPackagelessGrantSetNameHooks(engine: PackagelessGrantEngine | null | undefined): void {
  if (engine && typeof engine.unregisterHooksByPackage === 'function') engine.unregisterHooksByPackage(PACKAGELESS_GRANT_HOOK_PACKAGE);
}
