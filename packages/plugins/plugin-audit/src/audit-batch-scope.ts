// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44313] The audit rows of one insert of several rows, written together.
 *
 * `audit-unit-rows.ts` holds the rows of a unit of work until it commits. An
 * insert of several rows outside a transaction (sample data, an import, a REST
 * `createMany`, an app's own call) has no unit: every row of it was followed by
 * an insert of its own into `sys_audit_log` and one into `sys_activity`, two
 * round trips a row to a database the rows themselves reached in one. Such an
 * insert is therefore a holder of its own, an {@link AuditBatch}: it takes the
 * place of the unit for the writes made while it runs, its after hooks'
 * included, and its rows are written before the insert answers its caller.
 *
 * It is no transaction, and the difference is what a stop of the process
 * costs. The record rows are stored by then, all of them, and the after hooks
 * run one row at a time: a stop has always lost the audit rows of the records
 * whose turn had not come. A held row adds to that loss, so little is held and
 * not for long: {@link MAX_BATCH_ENTRIES} writes, {@link MAX_BATCH_HOLD_MS}.
 * Those two bound what waits. A stop also loses the rows of an insert that is
 * on its way, as it did when each row went alone, and a slow one can carry as
 * many again, while the next rows go on collecting.
 *
 * [#45379] An unmanaged import is one batch too. It saves its items one after
 * another, each with the inserts of its own audit rows, so the saves' rows are
 * held here under the same two bounds, a refused import's rollback included.
 * The metadata protocol does not import this package: it finds the batch in
 * the engine's {@link AUDIT_BATCH_SLOT}.
 *
 * A batch belongs to one engine. One process can run several (an environment
 * each), and a hook of one can write to another: that write is not held here,
 * and an insert of several rows there is a batch of its own.
 *
 * A write made in a transaction is never held here, nor does a read made in
 * one write what is held here: it would wait for a second connection while it
 * keeps the first, which a pool of one (SQLite) never hands out. So a hook that
 * opens a transaction inside such an insert, and reads the ledger there, does
 * not find the rows of the last {@link MAX_BATCH_HOLD_MS}.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { openTransactionKind } from '@objectstack/objectql';
import type { OpenUnit } from '@objectstack/objectql/core';

/**
 * The most writes whose rows one batch holds, a fifth of what a unit may: the
 * rows of a unit are lost with the writes they record, these without them. At
 * 100 the two inserts are already a fiftieth of a round trip a write.
 */
export const MAX_BATCH_ENTRIES = 100;

/**
 * The longest a row is held, in milliseconds. The after hooks of a row may
 * call a slow service, and the ledger must not wait for the last of them.
 */
export const MAX_BATCH_HOLD_MS = 1_000;

/** The holder of one insert's audit rows; `beforeCommit` runs what is left to it before the insert returns. */
export interface AuditBatch extends OpenUnit {
  readonly maxEntries: number;
}

/**
 * The engine's slot for {@link runAsAuditBatch} on that engine, outside any
 * transaction, assigned by `installAuditUnitHooks`. A wiring seam, as
 * `CONTEXT_TIMEZONE_SLOT` (objectql) is: ⛔ not a member of `ObjectQL`, and ⛔
 * not re-exported by `index.ts`. Its reader, `asOneAuditBatch`
 * (`unmanaged-import-saves.ts`, metadata-protocol), declares the same key;
 * `unmanaged-import-store-rounds-45379.dogfood.test.ts` fails when they differ.
 */
export const AUDIT_BATCH_SLOT: unique symbol = Symbol.for('objectstack.audit.batchScope');

interface BatchScope {
  engine: unknown;
  batch: AuditBatch;
  /** What this insert runs inside: a batch of this engine is found through one of another. */
  outer: BatchScope | undefined;
  /** The insert is over: a write that outlived it is written at once. */
  closed: boolean;
}

const scopes = new AsyncLocalStorage<BatchScope>();

/** The innermost open batch of `engine` around the running code. */
function openScopeOf(engine: unknown): BatchScope | undefined {
  let scope = scopes.getStore();
  while (scope && (scope.closed || scope.engine !== engine)) scope = scope.outer;
  return scope;
}

/** The open batch the running write on `engine` may leave its audit rows to: none inside a transaction, whichever connection it is on. */
export function auditBatchOf(engine: unknown, transaction: unknown): AuditBatch | undefined {
  const scope = openScopeOf(engine);
  return scope && openTransactionKind(engine, transaction) === 'none' ? scope.batch : undefined;
}

/**
 * Run `insert`, an insert of several rows into `engine` or an import's saves, as an {@link AuditBatch}.
 * Inside another one of that engine, or in a transaction, it runs as it is: what holds the rows there
 * goes on holding them.
 */
export async function runAsAuditBatch(engine: unknown, transaction: unknown, insert: () => Promise<void>): Promise<void> {
  if (openScopeOf(engine) || openTransactionKind(engine, transaction) !== 'none') return insert();

  const due: Array<() => Promise<void>> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const running = new Set<Promise<void>>();
  const start = (): void => {
    clearTimeout(timer);
    timer = undefined;
    for (const run of due.splice(0)) {
      const written = run().finally(() => running.delete(written));
      running.add(written);
    }
  };
  const scope: BatchScope = {
    engine,
    outer: scopes.getStore(),
    closed: false,
    batch: {
      maxEntries: MAX_BATCH_ENTRIES,
      beforeCommit(run) {
        due.push(run);
        if (scope.closed) return start();
        if (timer) return;
        timer = setTimeout(start, MAX_BATCH_HOLD_MS);
        timer.unref?.();
      },
    },
  };
  try {
    await scopes.run(scope, insert);
  } finally {
    scope.closed = true;
    start();
    while (running.size > 0) await Promise.all(running);
  }
}
