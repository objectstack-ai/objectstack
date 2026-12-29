// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The `download` row in the compliance ledger: one durable row per copy of a
 * stored file a person took, so an administrator who finds a contract outside
 * the company can answer who downloaded it, and when.
 *
 * ## Who calls it
 *
 * `@objectstack/service-storage`, through the `audit` service slot, each time
 * it handed a caller the link to a file and the request was a download: the
 * download doors (`GET /storage/files/:fileId/url` and `/storage/files/:fileId`),
 * the watermarked copy's (`/storage/files/:fileId/watermarked`), the preview doors when an API key asks, and the read of a record's file an
 * AI tool makes (`readRecordFileAs`). Which request is a download and which
 * only shows the file is decided there (`file-download-record.ts`), and so is
 * the record the file belongs to. This writer owns the row, as the other
 * writers on the slot do.
 *
 * A refused download is not a download and writes no row.
 *
 * ## The row
 *
 *  - `action: 'download'`;
 *  - `object_name` / `record_id`: the record that holds the file, else the
 *    `sys_file` row itself for a file no record holds. The ledger's read gate
 *    judges the row by it (`LEDGER_RECORD_ACTIONS`);
 *  - `file_name`: the file's name at that moment, so the row still says which
 *    file it was after a rename or a deletion;
 *  - `user_id` / `actor` from the caller's envelope, by the CRUD mirror's
 *    rules; `tenant_id` the file's own organization, the caller's as the
 *    fallback;
 *  - `metadata`: `file_id`, `mime_type`, `size`, the `field` that holds the
 *    file when a field does, `record_count` when more than one record holds
 *    it, `via`, `rendition` when the person took a copy made from the file
 *    (`'pdf'` the PDF copy of an Office file, `'watermarked'` the copy that
 *    names them), and the performer and impersonation keys every writer shares.
 *
 * ⛔ Never the link, the storage key or any byte of the file.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { isMissingTableError } from '@objectstack/types';
import {
  auditFailureCauseKey,
  auditFailureCauseSummary,
  auditPerformerMetadata,
  createFieldPresenceProbe,
} from './audit-writers.js';
import type { AuthEventAuditLogger } from './auth-event-audit.js';
import { IMPERSONATED_BY_KEY, impersonatorOf } from './impersonation-attribution.js';

/** The `sys_audit_log.action` value this writer emits. */
export const FILE_DOWNLOAD_AUDIT_ACTION = 'download' as const;

/** The width of `sys_audit_log.file_name`. */
export const AUDIT_FILE_NAME_MAX = 255;

/**
 * How the caller got the link: a signed-in session, an API key, or the read of
 * a record's file an AI tool makes for its user.
 */
export type FileDownloadVia = 'session' | 'api_key' | 'record_file_read';

/** One download, in the vocabulary of what happened. The storage service builds it. */
export interface FileDownloadAuditEvent {
  /** The caller's envelope. */
  context:
    | Pick<ExecutionContext, 'userId' | 'actor' | 'tenantId' | 'performedBy' | 'impersonatedBy'>
    | undefined;
  file: {
    id: string;
    name?: string | null;
    mimeType?: string | null;
    size?: number | null;
    organizationId?: string | null;
  };
  /** The record that holds the file. Absent: no record does. */
  record?: { object: string; id: string; field?: string };
  /** How many records hold the file, when more than one does. */
  recordCount?: number;
  via: FileDownloadVia;
  /** What was handed over, when not the file itself: the PDF copy of an Office file, or a watermarked copy. */
  rendition?: 'pdf' | 'watermarked';
}

/** What {@link createFileDownloadAuditWriter} adds to the `audit` slot. */
export interface FileDownloadAuditWriter {
  /**
   * Record one download in `sys_audit_log`. Never throws: a ledger that cannot
   * be written does not stop the download. A lost row is reported, once per cause.
   */
  recordFileDownload(event: FileDownloadAuditEvent): Promise<void>;
}

export interface FileDownloadAuditWriterOptions {
  /** Resolve the data engine at CALL time — see `AuthEventAuditSinkOptions.getEngine`. */
  getEngine(): IDataEngine | undefined;
  logger?: AuthEventAuditLogger;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** At most `max` UTF-16 units, never cut inside a surrogate pair. */
function bounded(text: string, max: number): string {
  if (text.length <= max) return text;
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** The row for one download. Exported so the shape is pinned without an engine. */
export function buildFileDownloadAuditRow(
  event: FileDownloadAuditEvent,
  objectHasField: (objectName: string, field: string) => boolean = () => true,
): Record<string, unknown> {
  const ctx = event.context ?? {};
  const { file, record } = event;
  const userId = nonEmpty(ctx.userId);
  const impersonatedBy = impersonatorOf(ctx);

  const metadata: Record<string, unknown> = {
    file_id: file.id,
    mime_type: nonEmpty(file.mimeType) ?? null,
    size: typeof file.size === 'number' && Number.isFinite(file.size) ? file.size : null,
    ...(record?.field ? { field: record.field } : {}),
    ...(event.recordCount !== undefined && event.recordCount > 1 ? { record_count: event.recordCount } : {}),
    via: event.via,
    ...(event.rendition ? { rendition: event.rendition } : {}),
    ...auditPerformerMetadata(ctx.performedBy, userId),
    ...(impersonatedBy ? { [IMPERSONATED_BY_KEY]: impersonatedBy } : {}),
  };

  const row: Record<string, unknown> = {
    action: FILE_DOWNLOAD_AUDIT_ACTION,
    user_id: userId ?? null,
    object_name: record ? record.object : 'sys_file',
    record_id: record ? record.id : file.id,
    old_value: null,
    new_value: null,
    // The organization the file belongs to; the caller's when it names none.
    tenant_id: nonEmpty(file.organizationId) ?? nonEmpty(ctx.tenantId) ?? null,
    metadata: JSON.stringify(metadata),
  };
  // A ledger table an older release created may not have these columns yet.
  if (objectHasField('sys_audit_log', 'file_name')) {
    const name = nonEmpty(file.name);
    row.file_name = name === undefined ? null : bounded(name, AUDIT_FILE_NAME_MAX);
  }
  if (objectHasField('sys_audit_log', 'actor')) row.actor = userId ?? nonEmpty(ctx.actor) ?? null;
  return row;
}

/** Create the file-download writer for the `audit` service slot. */
export function createFileDownloadAuditWriter(opts: FileDownloadAuditWriterOptions): FileDownloadAuditWriter {
  const { getEngine, logger } = opts;
  let probe: ((objectName: string, field: string) => boolean) | undefined;
  let probedEngine: IDataEngine | undefined;

  /** Report a lost row, once per CAUSE, at `error`: the rule every ledger writer follows. */
  const reportedCauses = new Set<string>();
  const reportWriteFailure = (event: FileDownloadAuditEvent, err: unknown): void => {
    const detail = String((err as { message?: unknown } | null)?.message ?? err);
    const about = { fileId: event.file.id };
    try {
      const cause = auditFailureCauseKey('sys_audit_log', err);
      if (reportedCauses.has(cause)) {
        logger?.debug?.('File-download audit write failed (already reported)', { ...about, err: detail, cause });
        return;
      }
      reportedCauses.add(cause);
      const message =
        `File-download audit write FAILED (${auditFailureCauseSummary(err, detail)}) — the compliance trail ` +
        'is now INCOMPLETE. The download itself was answered, so nothing looks broken; only the ' +
        '`sys_audit_log` row recording WHO downloaded WHICH file never landed, and nothing retries it. Every ' +
        'later download failing THIS WAY loses its row the same way (this CAUSE is reported ONCE — raise the ' +
        'log level to `debug` to see the rest). ' +
        (isMissingTableError(err, 'sys_audit_log')
          ? 'Fix: confirm `sys_audit_log` is reachable from the connection this write ran on: its lifecycle ' +
            'class routes it to the dedicated `telemetry` datasource whenever one is registered. Set ' +
            '`OS_TELEMETRY_DB=0` to keep every lifecycle-classed object on the primary datasource.'
          : 'Fix: resolve the driver fault quoted at the head of this line on the connection this write ran on.');
      if (logger?.error) logger.error(message, err instanceof Error ? err : new Error(detail), about);
      else logger?.warn?.(message, { ...about, err: detail });
    } catch {
      /* logging must never break the download's answer */
    }
  };

  /** A NAMED callee, so `pnpm check:durability-log-level` anchors on it (`DURABILITY_CRITICAL_CALLEES`). */
  const persistFileDownloadAuditRow = async (engine: IDataEngine, row: Record<string, unknown>): Promise<void> => {
    await engine.insert('sys_audit_log', row, { context: { isSystem: true } });
  };

  return {
    async recordFileDownload(event: FileDownloadAuditEvent): Promise<void> {
      if (!event || !nonEmpty(event.file?.id)) return;
      const engine = getEngine();
      if (!engine) return;
      if (probe === undefined || probedEngine !== engine) {
        probe = createFieldPresenceProbe(engine);
        probedEngine = engine;
      }
      try {
        await persistFileDownloadAuditRow(engine, buildFileDownloadAuditRow(event, probe));
      } catch (err) {
        reportWriteFailure(event, err);
      }
    },
  };
}
