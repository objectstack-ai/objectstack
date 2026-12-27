// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] The run-level row of a synced-row purge in the compliance
 * ledger: who removed one mapping's rows from which object, in which
 * organization.
 *
 * The door (`POST /automation/_sync-purge`, `@objectstack/runtime`) hands one
 * event to the `audit` slot for each purge that STARTED; a refused one removed
 * nothing and writes none. The engine's own per-row `delete` rows, where the
 * object's writes are audited, name the same user; this row is the one that
 * says a person asked for the whole set, and which one.
 *
 * `action: 'delete'` is the ledger's own word for it, so no new value is
 * declared; `record_id: null` as every run-level row, and `metadata.purge`
 * tells it from a record's delete. How the purge ended is on the
 * `sys_sync_run` row `metadata.sync_run_id` names.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import {
  auditFailureCauseKey,
  auditFailureCauseSummary,
  auditPerformerMetadata,
  createFieldPresenceProbe,
} from './audit-writers.js';
import type { AuthEventAuditLogger } from './auth-event-audit.js';
import { IMPERSONATED_BY_KEY, impersonatorOf } from './impersonation-attribution.js';

/** One purge that started. */
export interface SyncPurgeAuditEvent {
  /** The caller's envelope, read for its attribution only. */
  context:
    | Pick<ExecutionContext, 'userId' | 'actor' | 'tenantId' | 'performedBy' | 'impersonatedBy'>
    | undefined;
  /** The `synced` object. */
  objectName: string;
  /** The `_sync_source` value purged: the mapping's name; `null` for the rows with none. */
  mapping: string | null;
  /** The `_sync_source_package` value purged; `null` for the rows with none. */
  package: string | null;
  /** The purge's `sys_sync_run` id. */
  runId: string;
  /** Rows found to remove. */
  rows: number;
  /** Rows of the name with no package that stay. */
  left: number;
}

/** What {@link createSyncPurgeAuditWriter} adds to the `audit` slot. */
export interface SyncPurgeAuditWriter {
  /** Record one started purge. Never throws, and reports a lost row at `error`, once per cause. */
  recordSyncPurge(event: SyncPurgeAuditEvent): Promise<void>;
}

const nonEmpty = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

/** The row for one purge — exported so the shape is pinned without an engine. */
export function buildSyncPurgeAuditRow(
  event: SyncPurgeAuditEvent,
  objectHasField: (objectName: string, field: string) => boolean = () => true,
): Record<string, unknown> {
  const ctx = event.context ?? {};
  const userId = nonEmpty(ctx.userId);
  const impersonatedBy = impersonatorOf(ctx);
  const row: Record<string, unknown> = {
    action: 'delete',
    user_id: userId ?? null,
    object_name: event.objectName,
    record_id: null,
    old_value: null,
    new_value: null,
    tenant_id: nonEmpty(ctx.tenantId) ?? null,
    metadata: JSON.stringify({
      purge: 'sync_source',
      sync_source: event.mapping,
      sync_source_package: event.package,
      sync_run_id: event.runId,
      row_count: event.rows,
      left_count: event.left,
      ...auditPerformerMetadata(ctx.performedBy, userId),
      ...(impersonatedBy ? { [IMPERSONATED_BY_KEY]: impersonatedBy } : {}),
    }),
  };
  if (objectHasField('sys_audit_log', 'actor')) row.actor = userId ?? nonEmpty(ctx.actor) ?? null;
  return row;
}

/** Create the synced-row purge writer for the `audit` service slot. */
export function createSyncPurgeAuditWriter(opts: {
  /** Resolve the data engine at CALL time — see `AuthEventAuditSinkOptions.getEngine`. */
  getEngine(): IDataEngine | undefined;
  logger?: AuthEventAuditLogger;
}): SyncPurgeAuditWriter {
  const reportedCauses = new Set<string>();
  return {
    async recordSyncPurge(event) {
      const engine = opts.getEngine();
      if (!engine) return;
      try {
        await engine.insert('sys_audit_log', buildSyncPurgeAuditRow(event, createFieldPresenceProbe(engine)), {
          context: { isSystem: true },
        });
      } catch (err) {
        const detail = String((err as { message?: unknown } | null)?.message ?? err);
        const cause = auditFailureCauseKey('sys_audit_log', err);
        if (reportedCauses.has(cause)) return;
        reportedCauses.add(cause);
        const message =
          `Synced-row purge audit write FAILED (${auditFailureCauseSummary(err, detail)}) — the compliance trail is now `
          + `INCOMPLETE: the row saying who purged ${event.mapping === null ? 'the rows with no source' : `mapping '${event.mapping}' (package ${event.package ?? 'none'})`} from '${event.objectName}' never landed and nothing `
          + `retries it. The purge itself runs; its record is sys_sync_run ${event.runId}. This cause is reported once.`;
        if (opts.logger?.error) opts.logger.error(message, err instanceof Error ? err : new Error(detail), { object: event.objectName });
        else opts.logger?.warn?.(message, { object: event.objectName, err: detail });
      }
    },
  };
}
