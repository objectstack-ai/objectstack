// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43202] The row locks of the cross-object batch's version phase.
 *
 * `POST {basePath}/batch` judges every `expectedVersion` before its first write
 * (`batch-routes.ts`, `runOps`). Judged by a plain read, two batches holding
 * one version of one record both passed, and the later one overwrote the
 * earlier. The single-record door closes that race with the compare in its own
 * UPDATE (`expect`), which a batch cannot use: a line write moves its header's
 * version through the roll-up before the header's operation runs, so the batch
 * would lose the compare to itself.
 *
 * So the phase locks the rows it is about to judge, those the caller can read,
 * and holds them to the end of the transaction (`DriverOptions.lockRows`, `SELECT … FOR UPDATE`). The
 * second batch waits here for the first to commit, then reads the version the
 * first one left and answers 409.
 *
 * ## All rows first, then the comparisons
 *
 * Not one lock and one comparison per operation: on MySQL (REPEATABLE READ) a
 * transaction's plain reads answer from a snapshot taken at the FIRST of them.
 * A comparison between two locks would take that snapshot before the second
 * lock was granted, and the second comparison would then read the version as it
 * was before the wait, and pass.
 *
 * ## Only rows the caller can read
 *
 * {@link lockableVersionedRows} asks the engine, as the caller, which of the
 * rows it returns to them, and only those are locked: the lock read goes to
 * the driver, below the caller's tenant and read scope. The engine's own `find`
 * cannot take the lock itself (`lockRows` is not one of its options). It is
 * asked BEFORE the transaction opens, because a plain read inside it would fix
 * the snapshot described above. A row left out is judged and written as it was
 * without the lock: the comparison and the write door answer for it.
 *
 * ## One order
 *
 * Objects by table name, each object's rows by id, whatever order the
 * operations came in: two batches that carry a version for the same rows then
 * wait for each other and never in a cycle. A cycle with a write that carries
 * no version (another batch's, or a line saved alone whose roll-up then writes
 * the header this batch holds) is the database's to break, and the driver
 * answers its loser 409 `LOCK_CONFLICT`.
 *
 * ## Where no lock is taken
 *
 * - The object's driver does not declare `supports.lockRows` (the in-memory and
 *   MongoDB drivers): the comparison is only a read there, as it is for a
 *   cascading versioned delete (`DriverCapabilities.lockRows`).
 * - The object lives on another datasource than the default one, on which the
 *   engine opens the batch's transaction: the handle is not that driver's, and
 *   the engine refuses the operation's write itself. This reads the default
 *   driver as the transaction's owner, which holds because the route opens the
 *   transaction. A caller that ran it inside a unit opened on another driver
 *   would have to name that driver instead.
 */

import type { StandardErrorCode } from '@objectstack/spec/api';
import type { IDataDriver, IDataEngine } from '@objectstack/spec/contracts';
import type { DriverOptions, EngineQueryOptions } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';

/** The engine members the locks are taken through; an engine without the driver getters (a double) takes none. */
type LockingEngine = Pick<IDataEngine, 'find' | 'getDefaultDriverName' | 'getDriverByName' | 'getDriverForObject'> & {
    readonly registry?: { getObject?(name: string): Parameters<typeof StorageNameMapping.resolveTableName>[0] | undefined };
};

/** The security layer refusing the caller's read of the object, by its declared code (ADR-0112). */
const READ_REFUSED: StandardErrorCode = 'PERMISSION_DENIED';

/** The default driver, on which the batch's transaction opens, when it can lock rows. */
function lockingDriver(engine: LockingEngine): IDataDriver | undefined {
    const driver = engine.getDriverByName?.(engine.getDefaultDriverName?.() ?? '');
    return driver?.supports?.lockRows === true ? driver : undefined;
}

/** `records` as ids by key, each id once. */
function idsBy(records: Iterable<readonly [key: string, id: string]>): Map<string, Set<string>> {
    const grouped = new Map<string, Set<string>>();
    for (const [key, id] of records) {
        const ids = grouped.get(key) ?? new Set<string>();
        ids.add(id);
        grouped.set(key, ids);
    }
    return grouped;
}

/**
 * The stored rows of `records` {@link lockVersionedRows} may lock: the ones
 * the engine returns to `context`, on objects the locking driver serves. Call
 * it before the transaction opens. A caller refused the read of an object has
 * no row of it here; any other failure of the read propagates. An object no
 * one registered is left to the comparison, which refuses it.
 */
export async function lockableVersionedRows(
    engine: LockingEngine,
    records: ReadonlyArray<{ object: string; id: string }>,
    context: EngineQueryOptions['context'],
): Promise<Array<{ table: string; id: string }>> {
    const driver = lockingDriver(engine);
    if (!driver) return [];
    const lockable: Array<{ table: string; id: string }> = [];
    for (const [object, ids] of idsBy(records.map((r) => [r.object, r.id] as const))) {
        const schema = engine.registry?.getObject?.(object);
        if (!schema || engine.getDriverForObject?.(object) !== driver) continue;
        const table = StorageNameMapping.resolveTableName(schema);
        try {
            const rows = await engine.find(object, { where: { id: { $in: [...ids] } }, fields: ['id'], context });
            for (const row of rows) lockable.push({ table, id: String(row.id) });
        } catch (error: unknown) {
            if ((error as { code?: unknown } | null)?.code !== READ_REFUSED) throw error;
        }
    }
    return lockable;
}

/**
 * Lock `rows` until `transaction` ends, all of them, before any is compared.
 * A row that is gone by now locks nothing.
 */
export async function lockVersionedRows(
    engine: LockingEngine,
    rows: ReadonlyArray<{ table: string; id: string }>,
    transaction: DriverOptions['transaction'],
): Promise<void> {
    const driver = lockingDriver(engine);
    if (!driver || transaction === undefined) return;
    // By table, so two spellings of one object are one entry in the order.
    const idsByTable = idsBy(rows.map((r) => [r.table, r.id] as const));
    for (const table of [...idsByTable.keys()].sort()) {
        await driver.find(
            table,
            { fields: ['id'], where: { id: { $in: [...idsByTable.get(table)!] } }, orderBy: [{ field: 'id', order: 'asc' }] },
            { transaction, lockRows: true },
        );
    }
}
