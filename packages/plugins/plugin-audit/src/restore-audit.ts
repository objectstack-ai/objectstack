// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `restore` ledger row: one `sys_audit_log` row for every record a
 * recycle-bin restore writes back (ADR-0148 D2: "audit records a restore as a
 * restore").
 *
 * ## Why a writer of its own
 *
 * A restore writes its rows back through each object's driver and runs no
 * hook (a restore is never a create, ADR-0148 D2;
 * `objectql/src/recycle-bin/restore.ts`), so the CRUD mirror
 * (`audit-writers.ts`), which listens on `afterInsert` / `afterUpdate` /
 * `afterDelete`, never saw it: a delete left its row and the restore that
 * undid it left none. The restore is heard as the engine operation it is
 * dispatched as, the seam plugin-sharing (`bindRuleRestoreRecompute`) and
 * service-knowledge already use: one engine middleware for every object that
 * passes every other operation straight through and, once a `restore` has
 * answered, writes one row per restored record, the entry's master first, in
 * the order the restore names them. A restore that refuses or fails writes
 * nothing; one that landed with a stale roll-up (`ERR_SUMMARY_RECOMPUTE`, its
 * rows written) writes its rows and rethrows.
 *
 * ## The row
 *
 * `action: 'restore'`, the record's `object_name` and `record_id`, the caller
 * as `user_id` / `actor` (the CRUD mirror's rule), the record's own
 * organization as `tenant_id` (the mirror's rule: the record's organization
 * first, the caller's as the fallback), and `metadata` naming the recycle-bin
 * entry. It carries no values: the delete row about the same record already
 * holds the snapshot the restore wrote back, behind the ledger's field-level
 * redaction. The row is about a record, so the ledger's read gate judges it by
 * that record (`audit-log-read-visibility.ts`, `LEDGER_RECORD_ACTIONS`).
 *
 * An object the CRUD mirror leaves out (`AUDIT_EXCLUDED_OBJECTS`) is left out
 * here too: its delete wrote no row, so its restore writes none.
 *
 * Never fails the restore: a lost row is reported once per cause, at `error`,
 * as every ledger writer reports it.
 */

import {
  auditFailureCauseKey,
  auditFailureCauseSummary,
  AUDIT_EXCLUDED_OBJECTS,
  createFieldPresenceProbe,
} from './audit-writers.js';
import { createRecordOrganizationResolver } from '@objectstack/metadata-core';
import { isSummaryRecomputeRefusal } from '@objectstack/types';

/** The `sys_audit_log.action` value this writer emits. */
export const RESTORE_AUDIT_ACTION = 'restore';

/** The engine operation a recycle-bin restore is dispatched as. */
const RESTORE_OPERATION = 'restore';

/** `metadata.event` on a restore row, the way a `config_change` row names its event. */
export const RESTORE_AUDIT_EVENT = 'recycle_bin.restore';

const EXCLUDED = new Set<string>(AUDIT_EXCLUDED_OBJECTS);

/** One record a restore wrote back. */
export interface RestoredRecord {
  object: string;
  id: string;
}

/** The records a restore answered, read off `RecycleBinRestoreResult.rows`; `[]` for anything else. */
export function restoredRecordsOf(result: unknown): RestoredRecord[] {
  const rows = (result as { rows?: unknown } | null | undefined)?.rows;
  if (!Array.isArray(rows)) return [];
  const out: RestoredRecord[] = [];
  for (const row of rows) {
    const object = (row as { object?: unknown } | null)?.object;
    const id = (row as { id?: unknown } | null)?.id;
    if (typeof object === 'string' && object !== '' && (typeof id === 'string' || typeof id === 'number')) {
      out.push({ object, id: String(id) });
    }
  }
  return out;
}

/** The entry id a restore answered (`RecycleBinRestoreResult.entryId`), if any. */
function entryIdOf(result: unknown): string | undefined {
  const id = (result as { entryId?: unknown } | null | undefined)?.entryId;
  return typeof id === 'string' && id !== '' ? id : undefined;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** The caller's half of the row, off the restore's execution context. */
export interface RestoreCaller {
  userId?: unknown;
  actor?: unknown;
  tenantId?: unknown;
}

/**
 * The row for one restored record. Exported so its shape is pinned without an
 * engine. `organizationId` is the record's own organization when it has one.
 */
export function buildRestoreAuditRow(
  record: RestoredRecord,
  caller: RestoreCaller | undefined,
  opts: { entryId?: string; organizationId?: string; hasActorColumn?: boolean } = {},
): Record<string, unknown> {
  const userId = nonEmpty(caller?.userId);
  const metadata: Record<string, unknown> = { event: RESTORE_AUDIT_EVENT };
  if (opts.entryId) metadata.entry_id = opts.entryId;
  const row: Record<string, unknown> = {
    action: RESTORE_AUDIT_ACTION,
    user_id: userId ?? null,
    object_name: record.object,
    record_id: record.id,
    old_value: null,
    new_value: null,
    tenant_id: opts.organizationId ?? nonEmpty(caller?.tenantId) ?? null,
    metadata: JSON.stringify(metadata),
  };
  if (opts.hasActorColumn !== false) row.actor = userId ?? nonEmpty(caller?.actor) ?? null;
  return row;
}

interface RestoreAuditEngine {
  registerMiddleware(fn: (opCtx: any, next: () => Promise<void>) => Promise<void>): void;
  find(object: string, query?: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown[]>;
  insert(object: string, data: unknown, options?: Record<string, unknown>): Promise<unknown>;
}

interface RestoreAuditLogger {
  error?(message: string, err?: Error, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  debug?(message: string, meta?: Record<string, unknown>): void;
}

const installedEngines = new WeakSet<object>();

/**
 * Install the restore writer on `engine`. Registered once per engine (the
 * engine has no per-middleware unregister). Answers whether it is installed.
 */
export function installRestoreAudit(engine: unknown, opts: { logger?: RestoreAuditLogger } = {}): boolean {
  const e = engine as RestoreAuditEngine | null | undefined;
  if (!e || typeof e.registerMiddleware !== 'function' || typeof e.insert !== 'function') return false;
  if (installedEngines.has(e as object)) return true;
  const logger = opts.logger;
  const hasField = createFieldPresenceProbe(e as any);
  const orgOf = createRecordOrganizationResolver(e);

  const reportedCauses = new Set<string>();
  const reportWriteFailure = (record: RestoredRecord, err: unknown): void => {
    const detail = String((err as any)?.message ?? err);
    try {
      const cause = auditFailureCauseKey(record.object, err, 'sys_audit_log');
      if (reportedCauses.has(cause)) {
        logger?.debug?.('Restore audit write failed (already reported)', { object: record.object, err: detail, cause });
        return;
      }
      reportedCauses.add(cause);
      const message =
        `Restore audit write FAILED (${auditFailureCauseSummary(err, detail)}) — the compliance trail is now ` +
        'INCOMPLETE: the record came back from the recycle bin, but the `sys_audit_log` row recording who ' +
        'restored it never landed, and nothing retries it. Every later restore failing THIS WAY loses its row ' +
        'the same way (this CAUSE is reported ONCE). Fix: resolve the driver fault quoted at the head of this ' +
        'line on the connection the ledger writes through.';
      if (logger?.error) logger.error(message, err instanceof Error ? err : new Error(detail), { object: record.object });
      else logger?.warn(message, { object: record.object, err: detail });
    } catch {
      /* logging must never break the restore's answer */
    }
  };

  /**
   * Write one ledger row. A NAMED callee so `pnpm check:durability-log-level`
   * anchors on it (`DURABILITY_CRITICAL_CALLEES`).
   */
  const persistRestoreAuditRow = async (row: Record<string, unknown>): Promise<void> => {
    await e.insert('sys_audit_log', row, { context: { isSystem: true } });
  };

  /** The restored rows of one object, read back as the system for their organization column. */
  const readBack = async (object: string, ids: string[]): Promise<Map<string, unknown>> => {
    const out = new Map<string, unknown>();
    try {
      const rows = await e.find(object, { where: { id: { $in: ids } } }, { context: { isSystem: true } });
      for (const row of Array.isArray(rows) ? rows : []) {
        const id = (row as { id?: unknown } | null)?.id;
        if (id !== undefined && id !== null) out.set(String(id), row);
      }
    } catch {
      // The caller's organization answers instead (the mirror's fallback).
    }
    return out;
  };

  const record = async (result: unknown, caller: RestoreCaller | undefined): Promise<void> => {
    const records = restoredRecordsOf(result).filter((r) => !EXCLUDED.has(r.object));
    if (records.length === 0) return;
    const entryId = entryIdOf(result);
    const byObject = new Map<string, string[]>();
    for (const r of records) byObject.set(r.object, [...(byObject.get(r.object) ?? []), r.id]);
    const rowsByObject = new Map<string, Map<string, unknown>>();
    for (const [object, ids] of byObject) rowsByObject.set(object, await readBack(object, ids));
    const hasActorColumn = hasField('sys_audit_log', 'actor');
    for (const r of records) {
      const stored = rowsByObject.get(r.object)?.get(r.id);
      const organizationId = stored ? (orgOf.organizationOf(r.object, stored, null) ?? undefined) : undefined;
      try {
        await persistRestoreAuditRow(buildRestoreAuditRow(r, caller, { entryId, organizationId, hasActorColumn }));
      } catch (err) {
        reportWriteFailure(r, err);
      }
    }
  };

  /** Recording never fails the restore, nor replaces the error a restore answers with. */
  const recordSafely = async (result: unknown, caller: RestoreCaller | undefined): Promise<void> => {
    try {
      await record(result, caller);
    } catch (err) {
      const first = restoredRecordsOf(result)[0];
      if (first) reportWriteFailure(first, err);
    }
  };

  e.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    if (opCtx?.operation !== RESTORE_OPERATION) return next();
    try {
      await next();
    } catch (err) {
      // Landed with a stale roll-up: its rows are back, so they are recorded.
      // `written` IS the restore result the call would have answered (entry id included).
      if (isSummaryRecomputeRefusal(err)) await recordSafely((err as { written?: unknown }).written, opCtx?.context);
      throw err;
    }
    await recordSafely(opCtx?.result, opCtx?.context);
  });
  installedEngines.add(e as object);
  return true;
}
