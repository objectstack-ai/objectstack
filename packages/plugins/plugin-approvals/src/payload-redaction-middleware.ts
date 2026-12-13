// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import {
  redactHeldReadings,
  redactSnapshot,
  resolveReadableSnapshotFields,
  type FieldVisibilitySource,
  type SnapshotFieldAnswer,
} from './payload-redaction.js';

/**
 * [#10749] Read-time snapshot redaction on the GENERIC data door.
 *
 * ## Why a second seam exists at all
 *
 * `ApprovalService.getRequest` / `listRequests` are not the only way to read
 * `sys_approval_request`. The object declares `enable.apiMethods: ['get',
 * 'list']`, so a caller reaches the very same row — and the very same
 * `payload_json` string — straight through the generic data path, which never
 * touches the service and therefore never touches the service's redaction.
 *
 * That generic path is not one door but a family of them, all sharing a single
 * PRODUCER: `find` / `findOne` on the engine. Registering here, at the engine,
 * covers the whole family at once — the REST data routes, ObjectQL callers, the
 * CSV/XLSX export route (a read-derived projection), the MCP data tool and the
 * AI-context interceptor. Fixing them one consumer at a time is how most of
 * them would stay open, and a seam that covers the service door while leaving
 * this one manufactures the belief that the path is masked.
 *
 * ## Why middleware rather than an `afterFind` hook
 *
 * A hook receives `hookContext.session`, which `Engine.buildSession` builds
 * WITHOUT `onBehalfOf`. `getReadableFields` intersects the delegator's field
 * mask on an on-behalf-of read (ADR-0090 D10, fail-closed on a dangling
 * delegator), so a hook-based seam would silently drop that intersection and
 * answer a delegated read more permissively than the service door does.
 * Middleware carries `opCtx.context` — the real `ExecutionContext` — so both
 * doors narrow identically.
 *
 * ## The at-rest guarantee
 *
 * This rewrites `payload_json` only on the RESULT ROWS handed back from a read,
 * after the driver has answered. Storage is untouched: the full snapshot stays
 * in the column as the approval record's audit evidence of what was actually
 * submitted, which is the half of the maintainer's ruling that write-time
 * trimming would have given away.
 *
 * ## The prior values and the readings too (ADR-0019 R3, #40399)
 *
 * `prior_values_json` holds the same subject record's field values: the prior
 * values of the fields the triggering update changed, the reading of the record
 * as the request opened and, once sent back, the reading as the revise window
 * opened. R3 serves them "as the snapshot is", so the same pass narrows them,
 * with the same per-object answer the snapshot on that row is narrowed by
 * ({@link redactHeldReadings}). Where there is no such answer for the reader,
 * the column is not served at all. Storage is untouched for this column as
 * well.
 *
 * ## No answer for the reader
 *
 * Where a field-visibility source is installed but has no answer for the
 * reader, neither column is served ({@link resolveReadableSnapshotFields}
 * answers `withheld`): a direct read of the record is refused to the same
 * reader then. Where none is installed, the snapshot is served whole, as the
 * record is, and the prior values column is still not served.
 */

/** The engine surface this seam needs. */
export interface MiddlewareEngine {
  registerMiddleware(
    fn: (opCtx: any, next: () => Promise<void>) => Promise<void> | void,
    options?: { object?: string },
  ): void;
}

export const APPROVAL_REQUEST_OBJECT = 'sys_approval_request';

/** The column that holds the run's start copy of the record (`redactSnapshot`). */
const SNAPSHOT_COLUMN = 'payload_json';

/** The column that holds the prior values and the readings ({@link redactHeldReadings}). */
export const HELD_READINGS_COLUMN = 'prior_values_json';

/** The value-bearing columns this seam narrows, each by the subject object's field answer. */
const VALUE_COLUMNS = [SNAPSHOT_COLUMN, HELD_READINGS_COLUMN] as const;

/** Take every value-bearing column off a row. */
function withholdValueColumns(row: Record<string, unknown>): void {
  for (const column of VALUE_COLUMNS) if (row[column] !== undefined) delete row[column];
}

/** Parse a stored snapshot string; non-JSON is left alone. */
function parseSnapshot(raw: unknown): { ok: boolean; value: unknown } {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, value: undefined };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, value: undefined };
  }
}

/**
 * Redact `payload_json`, and the prior values and readings in
 * `prior_values_json`, on rows a generic read is about to hand back.
 *
 * Exported for direct testing: the middleware body is this function plus the
 * registration, so a test can pin the narrowing without standing up an engine.
 */
export async function redactRowsInPlace(
  rows: unknown,
  security: FieldVisibilitySource | undefined,
  context: unknown,
  logger?: { warn?: (msg: string, meta?: Record<string, any>) => void },
): Promise<void> {
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  if (list.length === 0) return;
  // One readable-field resolution per subject object, not per row.
  const cache = new Map<string, SnapshotFieldAnswer>();
  for (const row of list as any[]) {
    if (!row || typeof row !== 'object') continue;
    const parsed = parseSnapshot(row[SNAPSHOT_COLUMN]);
    const held = parseSnapshot(row[HELD_READINGS_COLUMN]);
    if (!parsed.ok && !held.ok) continue;
    const object = String(row.object_name ?? '').trim();
    if (!object) {
      // No subject object, no answer to narrow the columns by: neither is served.
      withholdValueColumns(row);
      continue;
    }
    if (!cache.has(object)) {
      cache.set(object, await resolveReadableSnapshotFields(security, object, context, logger));
    }
    const answer = cache.get(object)!;
    if (answer.kind === 'withheld') {
      // An installed source has no answer for this reader: neither column is served.
      withholdValueColumns(row);
      continue;
    }
    if (answer.kind === 'unnarrowed') {
      // No source installed: the snapshot is served whole, the prior values column is not.
      if (row[HELD_READINGS_COLUMN] !== undefined) delete row[HELD_READINGS_COLUMN];
      continue;
    }
    const readable = answer.fields;
    if (parsed.ok) {
      const { payload, redactedKeys } = redactSnapshot(parsed.value, readable);
      if (redactedKeys.length > 0) row[SNAPSHOT_COLUMN] = JSON.stringify(payload);
    }
    if (held.ok) {
      const { value, redactedKeys } = redactHeldReadings(held.value, readable);
      if (redactedKeys.length > 0) row[HELD_READINGS_COLUMN] = JSON.stringify(value);
    }
  }
}

/** The column the value-bearing columns are narrowed by. */
const SUBJECT_OBJECT_COLUMN = 'object_name';

/**
 * A projection naming a value-bearing column without the subject object
 * column gets that column added for the read; answers whether it added it, so
 * the caller removes it from what is served.
 */
function projectSubjectObject(ast: unknown): boolean {
  const fields = (ast as { fields?: unknown } | undefined)?.fields;
  if (!Array.isArray(fields) || fields.length === 0) return false;
  if (!fields.some((f) => (VALUE_COLUMNS as readonly string[]).includes(String(f)))) return false;
  if (fields.some((f) => String(f) === SUBJECT_OBJECT_COLUMN)) return false;
  fields.push(SUBJECT_OBJECT_COLUMN);
  return true;
}

function servedRows(result: unknown): Record<string, unknown>[] {
  const list = Array.isArray(result) ? result : result ? [result] : [];
  return list.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object');
}

/**
 * Register the generic-door seam. `getSecurity` is resolved lazily on each
 * read because the security plugin may register after this one.
 *
 * The snapshot and prior values columns are served under the reader's
 * field-level redaction on every read, whatever columns the read projects: a
 * projection that names either is read with the subject object column too
 * (removed again from the served rows). When the redaction fails, on a row
 * with no subject object, and where an installed field-visibility source has
 * no answer for the reader, neither column is served. Where no source is
 * installed, the snapshot is served whole and the prior values column is not
 * (`resolveReadableSnapshotFields`). A system read is served both whole.
 */
export function bindSnapshotRedactionMiddleware(
  engine: MiddlewareEngine,
  getSecurity: () => FieldVisibilitySource | undefined,
  logger?: { warn?: (msg: string, meta?: Record<string, any>) => void },
): void {
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    const judged =
      (opCtx?.operation === 'find' || opCtx?.operation === 'findOne') &&
      // A system read is the audit/replay channel — it gets the whole snapshot,
      // mirroring the `isSystem` skip every other field-visibility gate takes.
      !(opCtx?.context as any)?.isSystem;
    const added = judged ? projectSubjectObject(opCtx?.ast) : false;
    await next();
    if (!judged) return;
    try {
      await redactRowsInPlace(opCtx.result, getSecurity(), opCtx.context, logger);
    } catch (err: any) {
      logger?.warn?.('[approvals] snapshot redaction middleware failed; the snapshot and prior values columns are not served', {
        error: err?.message ?? String(err),
      });
      for (const row of servedRows(opCtx.result)) withholdValueColumns(row);
    }
    if (added) for (const row of servedRows(opCtx.result)) delete row[SUBJECT_OBJECT_COLUMN];
  }, { object: APPROVAL_REQUEST_OBJECT });
}
