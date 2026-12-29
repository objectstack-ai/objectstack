/**
 * ObjectUI — batchTransaction emulation
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * Client-side emulation of {@link DataSource.batchTransaction} for adapters
 * that lack a server-side transactional batch endpoint. This is the single,
 * tested home for the non-atomic fallback (ObjectStack objectui #2679 /
 * objectstack-ai/objectstack#1604 / ADR-0034 item 4): components call `runBatchTransaction`
 * unconditionally and never orchestrate cross-object writes themselves.
 *
 * The emulation runs operations sequentially — NOT the old `bulk('create')`
 * grouping — because sequential execution is what makes `{ $ref: i }`
 * resolution and ordered semantics correct (a child create must observe the
 * parent's freshly-minted id). Line-item counts are small, so the extra
 * round-trips are acceptable.
 */

import type { BatchTransactionOperation, BatchTransactionOptions, DataSource } from '@object-ui/types';

/** Best-effort id extraction across the record shapes adapters return. */
function idOf(rec: any): string | undefined {
  if (rec == null) return undefined;
  return rec.id ?? rec._id ?? rec.recordId;
}

/**
 * Replace top-level `{ $ref: i }` values in an op payload with the id produced
 * by operation `i`. Only backward references are valid — a forward or
 * unresolved ref throws (the builders only ever emit `{ $ref: 0 }` pointing at
 * an already-executed parent, so this is a guard, not a normal path).
 */
function resolveRefs(
  data: Record<string, any>,
  results: any[],
): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      typeof (value as any).$ref === 'number'
    ) {
      const refIndex = (value as any).$ref as number;
      const id = idOf(results[refIndex]);
      if (id === undefined) {
        throw new Error(
          `batchTransaction: field "${key}" references operation ${refIndex}, ` +
            `which has not produced an id (forward or invalid $ref)`,
        );
      }
      out[key] = id;
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Emulate an atomic batch over a plain DataSource by executing its `create`/
 * `update`/`delete` primitives in order.
 *
 * NOT atomic: on failure it best-effort compensates by deleting the records
 * it created (reverse order — children before parent), then rethrows the
 * original error. Updates and deletes that already ran cannot be undone; a
 * compensation delete that itself fails is swallowed (`Promise.allSettled`).
 * This is the documented reason a server-backed `batchTransaction` is
 * strictly better — a true transaction simply never commits.
 *
 * The rethrown error names the operation that failed the way a refused server
 * batch does, `details.failedOperation: { index, object }` (the client's
 * `details` bag is the refusal body, where the server puts it), so a caller
 * that answers a refusal per operation (the form's conflict dialog re-keying
 * only the stale record) can do so over the emulation too. Because the
 * emulation is not atomic it also says what did NOT roll back:
 * `details.committedOperations`, one `{ index, result }` per operation that
 * ran and is still written (every update and delete before the failure, and
 * any create whose compensation delete failed). A server batch never carries
 * that list — nothing it ran is still written — and a caller retrying the
 * batch leaves those operations out instead of writing them a second time.
 *
 * MutationEvents are deliberately NOT emitted here: the underlying
 * `create`/`update`/`delete` primitives already emit per-op on adapters that
 * support `onMutation`, so emitting here too would double-fire.
 */
export async function emulateBatchTransaction<T = any>(
  dataSource: DataSource<T>,
  operations: BatchTransactionOperation[],
): Promise<{ results: any[] }> {
  const results: any[] = [];
  const created: Array<{ index: number; object: string; id: string }> = [];
  // The operation being run: on a throw, the one that failed.
  let index = 0;

  try {
    for (; index < operations.length; index++) {
      const op = operations[index];
      const action = op.action ?? 'create';
      if (action === 'create') {
        const record = await dataSource.create(
          op.object,
          resolveRefs(op.data ?? {}, results) as Partial<T>,
        );
        results.push(record);
        const id = idOf(record);
        if (id) created.push({ index, object: op.object, id });
      } else if (action === 'update') {
        if (op.id == null) {
          throw new Error(`batchTransaction: update on "${op.object}" requires an id`);
        }
        results.push(
          await dataSource.update(
            op.object,
            op.id,
            resolveRefs(op.data ?? {}, results) as Partial<T>,
            // The operation's version token is the single write's `ifMatch`:
            // dropping it here would run a guarded save unguarded.
            ...(op.expectedVersion !== undefined ? [{ ifMatch: op.expectedVersion }] : []),
          ),
        );
      } else {
        if (op.id == null) {
          throw new Error(`batchTransaction: delete on "${op.object}" requires an id`);
        }
        results.push(await dataSource.delete(
          op.object,
          op.id,
          ...(op.expectedVersion !== undefined ? [{ ifMatch: op.expectedVersion }] : []),
        ));
      }
    }
    return { results };
  } catch (err) {
    // Best-effort compensation: undo the creates we made, newest first, so a
    // child is removed before the parent it points at. Failures are ignored —
    // there is nothing more we can do client-side — except that a create whose
    // delete failed is still written, and is reported as committed below.
    const newestFirst = [...created].reverse();
    const undone = newestFirst.length > 0
      ? await Promise.allSettled(newestFirst.map((c) => dataSource.delete(c.object, c.id)))
      : [];
    const stillCreated = new Set(
      newestFirst.filter((_, k) => undone[k].status === 'rejected').map((c) => c.index),
    );
    const committedOperations: Array<{ index: number; result: unknown }> = [];
    for (let k = 0; k < index && k < results.length; k++) {
      const action = operations[k].action ?? 'create';
      if (action !== 'create' || stillCreated.has(k)) committedOperations.push({ index: k, result: results[k] });
    }
    nameFailedOperation(err, { index, object: operations[index]?.object }, committedOperations);
    throw err;
  }
}

/**
 * Write the failing operation (and what stayed committed) into the refusal's
 * `details` bag, where a refused server batch puts `failedOperation`. A value
 * that is not an object (a thrown string) or whose `details` is not an object
 * is rethrown as it was: there is nowhere to put the index.
 */
function nameFailedOperation(
  err: unknown,
  failedOperation: { index: number; object: string | undefined },
  committedOperations: Array<{ index: number; result: unknown }>,
): void {
  if (!err || typeof err !== 'object') return;
  const e = err as { details?: unknown };
  if (e.details !== undefined && (e.details === null || typeof e.details !== 'object')) return;
  const details = (e.details ?? {}) as Record<string, unknown>;
  try {
    details.failedOperation = failedOperation;
    details.committedOperations = committedOperations;
    if (e.details === undefined) e.details = details;
  } catch {
    // A frozen error or bag: rethrown unannotated, as before.
  }
}

/**
 * Persist an ordered cross-object batch, preferring the adapter's native
 * (potentially atomic) `batchTransaction` and falling back to
 * {@link emulateBatchTransaction} when the adapter does not implement it.
 *
 * This is the single entry point UI components should call — they stay
 * ignorant of whether the underlying save is truly atomic. `options` reach the
 * adapter's own batch only: the emulation writes record by record, so nothing
 * tells a repeat of it apart, and it is never repeated by itself.
 */
export function runBatchTransaction<T = any>(
  dataSource: DataSource<T>,
  operations: BatchTransactionOperation[],
  options?: BatchTransactionOptions,
): Promise<{ results: any[] }> {
  return typeof dataSource.batchTransaction === 'function'
    ? dataSource.batchTransaction(operations, ...(options ? [options] : []))
    : emulateBatchTransaction(dataSource, operations);
}
