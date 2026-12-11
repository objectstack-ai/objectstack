// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D3, maintainer ruling 2026-12-11] The grants that name a
 * permission set with NO package column, bound to the engine's registry so the
 * install doors and the metadata save door can keep such a name to one holder.
 *
 * A grant whose `permission_set_package` is null resolves its set with no
 * caller (ADR-0150 D8 R1, `storedPermissionSetScope`): two holders of the name
 * leave it refused as ambiguous, and it confers nothing. So a name such a
 * grant carries keeps one holder, whatever the namespaces
 * (`callerless-permission-set-names.ts` in `@objectstack/objectql` states the
 * rule). The registry's doors are synchronous and read no store, so this
 * module reads the store for them and binds the answer
 * (`bindPackagelessGrantPermissionSets`, `@objectstack/core`):
 *
 *  - **at boot** — `kernel:bootstrapped`, after the package backfill has bound
 *    every grant it can to its one holder, every grant row is read once and
 *    those with no package column are bound by name;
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

/** Rows per page of the boot read. */
const SCAN_PAGE_SIZE = 500;

const SYSTEM_CTX = { isSystem: true } as const;

/** The engine surface this module reads and hooks — ObjectQL satisfies it. */
export interface PackagelessGrantEngine {
  getObject?(name: string): unknown;
  find?(object: string, options: Record<string, unknown>): Promise<unknown>;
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

/**
 * Read every grant row and bind those naming a set with no package column to
 * `engine` (and its registry). Returns how many rows were bound, or
 * `undefined` when the store was not read (no grant object in this
 * composition, or a read that failed — reported at `warn`).
 */
export async function bindPackagelessGrantSetNamesAtBoot(
  engine: PackagelessGrantEngine | null | undefined,
  logger?: PackagelessGrantLogger,
): Promise<number | undefined> {
  if (!engine || typeof engine.find !== 'function') return undefined;
  if (typeof engine.getObject === 'function' && !engine.getObject(GRANT_OBJECT)) return undefined;
  const byName = new Map<string, string[]>();
  let bound = 0;
  try {
    for (let offset = 0; ; offset += SCAN_PAGE_SIZE) {
      const page = await engine.find(GRANT_OBJECT, {
        where: {},
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: SCAN_PAGE_SIZE,
        offset,
        context: SYSTEM_CTX,
      });
      const rows = Array.isArray(page) ? page : [];
      for (const row of rows) {
        const name = packagelessGrantSetName(row);
        const id = text((row as Record<string, unknown> | null)?.id);
        if (name === undefined || id === undefined) continue;
        let ids = byName.get(name);
        if (!ids) byName.set(name, ids = []);
        ids.push(id);
        bound += 1;
      }
      if (rows.length < SCAN_PAGE_SIZE) break;
    }
  } catch (e) {
    logger?.warn(
      `[security] the ${GRANT_OBJECT} rows could not be read, so a permission-set name a grant carries with no ` +
        'package is NOT kept to one holder by the install and save doors until the next boot reads them',
      { error: (e as Error)?.message ?? String(e) },
    );
    return undefined;
  }
  bindPackagelessGrantPermissionSets(engine, byName);
  return bound;
}

/** The row an after-hook saw: its id, and the set it names with no package (`undefined`: none, or deleted). */
function rowSeen(ctx: any, deleted: boolean): { id: string; name: string | undefined } | undefined {
  const previous = ctx?.previous && typeof ctx.previous === 'object' ? ctx.previous : undefined;
  const result = ctx?.result && typeof ctx.result === 'object' && !Array.isArray(ctx.result) ? ctx.result : undefined;
  const data = ctx?.input?.data && typeof ctx.input.data === 'object' ? ctx.input.data : undefined;
  const id = text(result?.id) ?? text(previous?.id) ?? text(ctx?.input?.id);
  if (id === undefined) return undefined;
  if (deleted) return { id, name: undefined };
  return { id, name: packagelessGrantSetName({ ...previous, ...data, ...result }) };
}

/**
 * Keep the binding current: every grant written or removed is noted again by
 * its id. Returns `false` when the engine exposes no hook registry.
 */
export function registerPackagelessGrantSetNameHooks(engine: PackagelessGrantEngine | null | undefined): boolean {
  if (!engine || typeof engine.registerHook !== 'function') return false;
  const note = (deleted: boolean) => (ctx: any): void => {
    if (ctx?.object !== GRANT_OBJECT) return;
    const seen = rowSeen(ctx, deleted);
    if (seen) notePackagelessGrantRow(engine, seen.id, seen.name);
  };
  engine.registerHook('afterInsert', note(false), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  engine.registerHook('afterUpdate', note(false), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  engine.registerHook('afterDelete', note(true), { object: GRANT_OBJECT, packageId: PACKAGELESS_GRANT_HOOK_PACKAGE });
  return true;
}

/** Unbind the hooks (plugin teardown). */
export function unregisterPackagelessGrantSetNameHooks(engine: PackagelessGrantEngine | null | undefined): void {
  if (engine && typeof engine.unregisterHooksByPackage === 'function') engine.unregisterHooksByPackage(PACKAGELESS_GRANT_HOOK_PACKAGE);
}
