// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48118] A new line and the roll-up totals of its parents are stored together.
 *
 * An insert stored the line, and then each total in a write of its own. A reader
 * between the two saw the line and the old total, and a process that stopped
 * there left the total wrong until a line of that parent was written again. So
 * the insert of ONE record that names a parent runs in a transaction, and the
 * totals, up the whole chain of parents, are its last statements.
 *
 * ## A total that cannot be stored costs nobody the line
 *
 * An insert keeps its line then and answers `ERR_SUMMARY_RECOMPUTE`. So the
 * totals have a savepoint of their own. When one fails, all of them are undone,
 * the line is committed, and they are stored after it as they were before
 * ({@link InsertTotalsUnit.around}): the ones that can be are, and the error
 * names the others. Without the savepoint PostgreSQL would take the line away
 * with the refused total.
 *
 * ## The hooks of the insert
 *
 * They run in the transaction although none asked for it, so each body has a
 * savepoint, as where one asked (`hook-write-unit.ts`): a hook that handles a
 * refused statement itself still does not cost the write. And a hook that fails
 * the insert once the record is written does not cost the record either, because
 * none asked for that (`HookSchema.onError`: only an app's `abort` takes it
 * back, and that opens a unit of its own). So the transaction is committed all
 * the same and the error leaves after it ({@link InsertTotalsUnit.around}).
 * What the failed hook itself wrote is undone with its savepoint.
 *
 * ## Where it is not opened, and the totals follow the line as before
 *
 * - A list of records: it would hold the rows of many parents until its end, in
 *   the order of its lines, and two lists could wait for each other.
 * - A line that names no parent, as the caller sent it. It has no total to keep,
 *   and pays nothing.
 * - A parent, at any level up, on another datasource than the line, or a driver
 *   without transactions or without row locks. Only short transactions (remote
 *   libSQL) are none here.
 * - An object with a hook, in a deployment that stores business records on a
 *   second datasource: the hook may write there, which a transaction refuses.
 * - Inside a roll-up batch that stores the totals once at its end.
 */

import type { ExecutionContext } from '@objectstack/spec/kernel';
import { hookMatchesObject, type HookEntry } from './engine-top-level.js';
import type { InsertHost } from './engine-insert.js';
import type { ObjectQL } from './engine.js';
import { canOpenUnitFor } from './hook-write-unit.js';
import { canRunInSavepoint } from './open-transaction.js';
import { withdrawStoredWriteRefusal } from './stored-write-refusal.js';
import { keepsItsRecord } from './stored-write-said.js';
import { SummaryRecomputeError, type SummaryRecomputeFailure } from './summary-errors.js';
import { WriteSavepoint } from './write-savepoint.js';

type Recompute = () => Promise<SummaryRecomputeFailure[]>;

/** Thrown to leave the savepoint of the totals. Never leaves this module. */
class TotalsNotStored extends Error {}

/** The transaction of one insert that stores its totals with its record. */
export class InsertTotalsUnit {
  readonly #engine: ObjectQL;
  readonly #host: Pick<InsertHost, 'inAfterAbortUnit'>;
  readonly #object: string;
  #stored: (() => void) | undefined;
  #owed: Recompute | undefined;
  #announce: (() => Promise<void>) | undefined;

  constructor(engine: ObjectQL, host: Pick<InsertHost, 'inAfterAbortUnit'>, object: string) {
    this.#engine = engine;
    this.#object = object;
    this.#host = host;
  }

  /** Run `write`, the engine body of the insert, in the transaction. What it left for after the commit runs then. */
  async around<T>(write: () => Promise<T>): Promise<T> {
    let failed: { readonly error: unknown } | undefined;
    const written = await this.#host.inAfterAbortUnit(async () => {
      try {
        return await write();
      } catch (error) {
        if (!this.#stored) throw error;
        failed = { error };
        return undefined as T;
      }
    }, 'required').catch((error: unknown) => {
      withdrawStoredWriteRefusal(); // the record is gone, so no error may say that it is stored
      throw failed ? failed.error : error;
    });
    this.#stored?.();
    if (failed) throw failed.error;
    const failures = await this.#owed?.() ?? [];
    await this.#announce?.();
    if (failures.length > 0) throw new SummaryRecomputeError(failures, written);
    return written;
  }

  /** The record is written: `tell` once it is committed. From here on an error does not take it back, as `hooks` are told. */
  stored(hooks: readonly object[], tell: () => void): void {
    this.#stored = tell;
    for (const context of hooks) keepsItsRecord(context);
  }

  /** Store the totals now, in the transaction. One that fails leaves all of them for after the commit. */
  async store(recompute: Recompute): Promise<void> {
    // Not `runInSavepoint`: what the writes of the totals leave for the commit (a flow on a
    // parent) is dropped with them, and comes again with the second attempt.
    const inSavepoint = canRunInSavepoint(this.#engine) ? new WriteSavepoint(this.#engine, this.#object, undefined).around() : undefined;
    if (inSavepoint) {
      try {
        await inSavepoint(async () => {
          if ((await recompute()).length > 0) throw new TotalsNotStored();
        });
        return;
      } catch (error) {
        // Each total's own failure is in the log, and is told after the commit if it fails again.
        if (!(error instanceof TotalsNotStored)) this.#engine['logger'].warn('Roll-up totals could not be stored with the new record, so they are stored after it', { error: (error as Error)?.message });
      }
    }
    this.#owed = recompute;
  }

  /** Tell the world of the record once it is committed, with its totals. */
  afterCommit(announce: () => Promise<void>): void {
    this.#announce = announce;
  }
}

/** The transaction an insert of `data` opens for its totals, or `undefined`: none. Asked where no hook asked for one. */
export function insertTotalsUnit(
  engine: ObjectQL,
  host: Pick<InsertHost, 'getSummaryDescriptors' | 'inAfterAbortUnit'>,
  object: string,
  data: unknown,
  context: ExecutionContext | undefined,
): InsertTotalsUnit | undefined {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return undefined;
  const rollUps = host.getSummaryDescriptors(object);
  if (!rollUps.some(({ fkField }) => (data as Record<string, unknown>)[fkField] != null && (data as Record<string, unknown>)[fkField] !== '')) return undefined;
  const named = context?.transaction;
  if (engine['txStore'].getStore()?.transaction !== undefined || (named !== undefined && !engine['isClosedUnitHandle'](named))) return undefined;
  const batch = engine['summaryBatchStore'].getStore();
  if (batch && !batch.closed && batch.owed.get(undefined)?.records) return undefined;

  const unitHost = { facade: engine, getDriver: (name: string) => engine['getDriver'](name) };
  const stored = new Set([object]);
  for (const from of stored) {
    if (!canOpenUnitFor(unitHost, from)) return undefined;
    for (const { parentObject } of host.getSummaryDescriptors(from)) stored.add(parentObject);
  }
  if (engine['getDriver'](object).supports?.lockRows !== true) return undefined;
  if (hasInsertHook(engine, object) && storesRecordsElsewhere(engine, object)) return undefined;
  return new InsertTotalsUnit(engine, host, object);
}

function hasInsertHook(engine: ObjectQL, object: string): boolean {
  return ['beforeInsert', 'afterInsert'].some((event) =>
    ((engine['hooks'].get(event) ?? []) as HookEntry[]).some((entry) => hookMatchesObject(entry, object)));
}

const elsewhere = new WeakMap<object, { readonly revision: unknown; readonly drivers: number; readonly answer: boolean }>();

/**
 * Is a business object stored by another driver than `object`'s? An append-only
 * ledger is none: a write of it leaves the transaction (`enforceTransactionOrigin`).
 * It asks every object, so the answer is kept until the registry changes or a
 * driver is added. One driver needs no asking.
 */
function storesRecordsElsewhere(engine: ObjectQL, object: string): boolean {
  const drivers = engine['drivers'].size;
  if (drivers < 2) return false;
  const registry = engine['_registry'];
  const { revision } = registry as { readonly revision?: unknown };
  const known = elsewhere.get(registry);
  if (known && revision !== undefined && known.revision === revision && known.drivers === drivers) return known.answer;
  const own = engine['getDriver'](object);
  const answer = registry.getAllObjects().some(({ name }) => {
    try {
      return engine['getDriver'](name) !== own && !engine['isSystemLedgerObject'](name);
    } catch {
      return false; // no driver serves it, so nothing writes it
    }
  });
  elsewhere.set(registry, { revision, drivers, answer });
  return answer;
}
