// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who may hold a record against other writers (`lockRows` on a read,
 * `ReadLockOptions` in `@objectstack/spec/contracts`).
 *
 * A held record makes every other writer of it wait, so holding one is judged
 * as a write of it is: a caller may hold a record they may edit. The engine
 * marks the read with the ids it is about (`OperationContext.recordHold`), and
 * this gate asks each id before the read runs, so a refused call holds nothing.
 *
 * ⛔ No second evaluator: the verdict is the by-id write gates' own, asked the
 * way a record's edit form asks it (`record-row-write-probe.ts`).
 *
 * A record the caller cannot read is not refused, because that would tell them
 * it exists. The read's own row filter leaves it out, of the lock and of the
 * answer.
 *
 * A platform system context is not asked, as on every write. App-authored
 * automation's is ({@link elevationSource}: a hook's `runAs: 'system'`, an
 * action body, a job, a flow's system run): the write gates judge its writes to
 * some objects too, and a held read by app automation is judged as a write of
 * that record.
 */

import type { PermissionDeniedError } from './errors.js';
import { elevationSource } from './flow-system-identity-write-refusal.js';

export interface RecordHoldGate {
  /** Would a by-id update of the record pass the row-level write gates? */
  isWritable(object: string, id: string, context: unknown): Promise<boolean>;
  /** The caller's own read of the record; `null` when they cannot read it. */
  read(object: string, id: string | number, context: unknown): Promise<unknown>;
  deny(developerMessage: string, details: Record<string, unknown>): PermissionDeniedError;
  logger: { warn(message: string, meta?: Record<string, unknown>): void };
}

/** Throw when `context` may read a record `opCtx` is about to hold and not edit it. */
export async function assertRecordsHoldable(
  opCtx: { object: string; operation: string; recordHold?: { ids: readonly (string | number)[] } },
  context: { isSystem?: boolean; userId?: string } | undefined,
  gate: RecordHoldGate,
): Promise<void> {
  if (opCtx.recordHold === undefined) return;
  if (context?.isSystem && elevationSource(context) === undefined) return;
  for (const id of opCtx.recordHold.ids) {
    if (await gate.isWritable(opCtx.object, String(id), context)) continue;
    if (!(await gate.read(opCtx.object, id, context))) continue;
    const developerMessage =
      `[Security] Access denied: not permitted to hold this '${opCtx.object}' record (lockRows), `
      + 'because the caller may read it and not edit it';
    const details = { operation: opCtx.operation, object: opCtx.object, recordId: id };
    gate.logger.warn(developerMessage, { ...details, userId: context?.userId ?? 'unknown' });
    throw gate.deny(developerMessage, details);
  }
}
