// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `purge` ledger row: one `sys_audit_log` row for each recycle-bin entry a
 * person purges, and one per organization whose entries went for each time a
 * person empties an object's bin.
 *
 * ## Why a writer of its own
 *
 * The recycle bin's removals run through the bin's driver, with no hook, and
 * the CRUD mirror leaves `sys_recycle_bin` out so that no snapshot is copied
 * into the ledger (`AUDIT_EXCLUDED_OBJECTS`, ADR-0148 D4). So the ledger named
 * who moved a record to the bin and who restored one, and never who removed it
 * for good. The removal is heard as the engine operation it is dispatched as,
 * the seam `restore-audit.ts` uses: one engine middleware that passes every
 * other operation straight through and, once a `purge` has removed something,
 * writes its rows.
 *
 * ## Which `purge` it records
 *
 * The engine dispatches three verbs as `purge` (`objectql/src/recycle-bin/purge.ts`).
 * The bin's own two, `purge(entryId)` and `empty(object)`, say what they are in
 * `options.recycleBin`, and those are recorded here. The third, a by-id delete
 * with `permanent: true`, carries no such key: it runs the delete hooks, so the
 * CRUD mirror already writes its `delete` row, and a row here would record one
 * act twice.
 *
 * Nothing removed, nothing recorded: a purge that found no entry, an empty of
 * an empty bin, a refusal and a failure that removed nothing write no row. An
 * empty that fails part way records what it had removed by then, and its error
 * still reaches the caller: those entries are gone for good. The retention sweep's
 * reap of an expired entry is a `delete` on the bin itself, never a `purge`, so
 * it is not recorded: no person did it.
 *
 * ## The row
 *
 * `action: 'purge'`, the business object as `object_name`, the caller as
 * `user_id` / `actor` (the CRUD mirror's rule), and in `metadata`:
 *
 *  - a purge: `event: 'recycle_bin.purge'`, the entry's id and how many rows it
 *    held. `record_id` is the deleted record's id, `tenant_id` the entry's own
 *    organization. The ledger's read gate judges the row by that record
 *    (`audit-log-read-visibility.ts`), as it judges the record's `delete` row.
 *  - an empty: `event: 'recycle_bin.empty'` and the number of entries removed,
 *    one row per organization: under the `group` posture an empty removes the
 *    entries of every organization the caller is a member of, and each
 *    organization's own ledger says what went from it. The row names no record,
 *    so `record_id` is null and it is one about no record; `tenant_id` is that
 *    organization, or the caller's active one for entries that belong to none.
 *
 * Beside those, the agent or client that performed the call for the caller and
 * the administrator impersonating them, by the rules every ledger writer
 * applies. ⛔ Never a snapshot value: the record's `delete` row holds what the
 * ledger may keep of it.
 *
 * Never fails the removal: a lost row is reported once per cause, at `error`,
 * as every ledger writer reports it.
 */

import type { RecycleBinRemovalAct } from '@objectstack/objectql';
import {
  auditFailureCauseKey,
  auditFailureCauseSummary,
  AUDIT_EXCLUDED_OBJECTS,
  auditPerformerMetadata,
  createFieldPresenceProbe,
  type AuditPerformerSource,
} from './audit-writers.js';
import { IMPERSONATED_BY_KEY, impersonatorOf } from './impersonation-attribution.js';

/** The `sys_audit_log.action` value this writer emits. */
export const PURGE_AUDIT_ACTION = 'purge';

/** The engine operation the recycle bin's removals are dispatched as. */
const PURGE_OPERATION = 'purge';

/** `metadata.event` on the row of one purged entry. */
export const PURGE_AUDIT_EVENT = 'recycle_bin.purge';

/** `metadata.event` on the row of an emptied bin. */
export const EMPTY_AUDIT_EVENT = 'recycle_bin.empty';

const EXCLUDED = new Set<string>(AUDIT_EXCLUDED_OBJECTS);

/** One removal that landed. */
export type RecycleBinRemoval =
  | { kind: 'purge'; object: string; entryId?: string; recordId?: string; recordCount?: number; organizationId?: string }
  | { kind: 'empty'; object: string; removed: number; organizationId?: string };

/** The caller's half of the row, off the removal's execution context. */
export interface RecycleBinRemovalCaller {
  userId?: unknown;
  actor?: unknown;
  tenantId?: unknown;
  performedBy?: AuditPerformerSource;
  impersonatedBy?: unknown;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/**
 * The removals a `purge` dispatch made, one per ledger row; none when the
 * dispatch is a permanent delete or removed nothing. An empty's are read off
 * its act and not its answer, so they are there for one that failed part way.
 */
export function recycleBinRemovalsOf(opCtx: { object?: unknown; options?: any; result?: unknown }): RecycleBinRemoval[] {
  const object = nonEmpty(opCtx?.object);
  const act = opCtx?.options?.recycleBin as RecycleBinRemovalAct | null | undefined;
  if (!object || !act || typeof act !== 'object') return [];
  if (act.kind === 'purge') {
    if (opCtx.result !== true) return [];
    return [
      {
        kind: 'purge',
        object,
        entryId: nonEmpty(act.entryId),
        recordId: nonEmpty(act.recordId),
        recordCount: typeof act.recordCount === 'number' ? act.recordCount : undefined,
        organizationId: nonEmpty(act.organizationId),
      },
    ];
  }
  if (act.kind === 'empty') {
    return act.removals.map(({ organizationId, removed }) => ({ kind: 'empty', object, removed, organizationId: nonEmpty(organizationId) }));
  }
  return [];
}

/** The row for one removal. Exported so its shape is pinned without an engine. */
export function buildRecycleBinRemovalAuditRow(
  removal: RecycleBinRemoval,
  caller: RecycleBinRemovalCaller | undefined,
  opts: { hasActorColumn?: boolean } = {},
): Record<string, unknown> {
  const userId = nonEmpty(caller?.userId);
  const metadata: Record<string, unknown> =
    removal.kind === 'purge'
      ? {
          event: PURGE_AUDIT_EVENT,
          ...(removal.entryId ? { entry_id: removal.entryId } : {}),
          ...(removal.recordCount !== undefined ? { record_count: removal.recordCount } : {}),
        }
      : { event: EMPTY_AUDIT_EVENT, removed: removal.removed };
  Object.assign(metadata, auditPerformerMetadata(caller?.performedBy, userId));
  const impersonatedBy = impersonatorOf(caller);
  if (impersonatedBy) metadata[IMPERSONATED_BY_KEY] = impersonatedBy;
  const row: Record<string, unknown> = {
    action: PURGE_AUDIT_ACTION,
    user_id: userId ?? null,
    object_name: removal.object,
    record_id: (removal.kind === 'purge' ? removal.recordId : undefined) ?? null,
    old_value: null,
    new_value: null,
    tenant_id: removal.organizationId ?? nonEmpty(caller?.tenantId) ?? null,
    metadata: JSON.stringify(metadata),
  };
  if (opts.hasActorColumn !== false) row.actor = userId ?? nonEmpty(caller?.actor) ?? null;
  return row;
}

interface RemovalAuditEngine {
  registerMiddleware(fn: (opCtx: any, next: () => Promise<void>) => Promise<void>): void;
  insert(object: string, data: unknown, options?: Record<string, unknown>): Promise<unknown>;
}

interface RemovalAuditLogger {
  error?(message: string, err?: Error, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;
}

const installedEngines = new WeakSet<object>();

/**
 * Install the removal writer on `engine`. Registered once per engine (the
 * engine has no per-middleware unregister). Answers whether it is installed.
 */
export function installRecycleBinRemovalAudit(engine: unknown, opts: { logger?: RemovalAuditLogger } = {}): boolean {
  const e = engine as RemovalAuditEngine | null | undefined;
  if (!e || typeof e.registerMiddleware !== 'function' || typeof e.insert !== 'function') return false;
  if (installedEngines.has(e as object)) return true;
  const logger = opts.logger;
  const hasField = createFieldPresenceProbe(e as any);

  const reportedCauses = new Set<string>();
  const reportWriteFailure = (object: string, err: unknown): void => {
    const detail = String((err as any)?.message ?? err);
    try {
      const cause = auditFailureCauseKey(object, err, 'sys_audit_log');
      if (reportedCauses.has(cause)) {
        logger?.debug?.('Recycle-bin removal audit write failed (already reported)', { object, err: detail, cause });
        return;
      }
      reportedCauses.add(cause);
      const message =
        `Recycle-bin removal audit write FAILED (${auditFailureCauseSummary(err, detail)}) — the compliance trail is ` +
        'now INCOMPLETE: the entries are gone for good, but the `sys_audit_log` row recording who removed them ' +
        'never landed, and nothing retries it. Every later purge failing THIS WAY loses its row the same way ' +
        '(this CAUSE is reported ONCE). Fix: resolve the driver fault quoted at the head of this line on the ' +
        'connection the ledger writes through.';
      if (logger?.error) logger.error(message, err instanceof Error ? err : new Error(detail), { object });
      else logger?.warn(message, { object, err: detail });
    } catch {
      /* logging must never break the removal's answer */
    }
  };

  /**
   * Write one ledger row. A NAMED callee so `pnpm check:durability-log-level`
   * anchors on it (`DURABILITY_CRITICAL_CALLEES`).
   */
  const persistRecycleBinRemovalAuditRow = async (row: Record<string, unknown>): Promise<void> => {
    await e.insert('sys_audit_log', row, { context: { isSystem: true } });
  };

  const record = async (opCtx: any): Promise<void> => {
    for (const removal of recycleBinRemovalsOf(opCtx)) {
      if (EXCLUDED.has(removal.object)) continue;
      try {
        const hasActorColumn = hasField('sys_audit_log', 'actor');
        await persistRecycleBinRemovalAuditRow(buildRecycleBinRemovalAuditRow(removal, opCtx.context, { hasActorColumn }));
      } catch (err) {
        reportWriteFailure(removal.object, err);
      }
    }
  };

  e.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    if (opCtx?.operation !== PURGE_OPERATION) return next();
    try {
      await next();
    } finally {
      // Also when the removal threw: what an empty had removed by then is gone.
      await record(opCtx);
    }
  });
  installedEngines.add(e as object);
  return true;
}
