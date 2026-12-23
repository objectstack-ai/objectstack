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
 * So the phase locks the rows it is about to judge and holds them to the end
 * of the transaction (`DriverOptions.lockRows`, `SELECT … FOR UPDATE`). The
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
 * ## One order
 *
 * Objects by table name, each object's rows by id, whatever order the
 * operations came in: two batches over the same rows then wait for each other
 * and never in a cycle. A cycle with some other writer (a line saved alone,
 * whose roll-up then writes the header this batch holds) is the database's to
 * break, and the driver answers its loser 409 `LOCK_CONFLICT`.
 *
 * ## Where no lock is taken
 *
 * - The object's driver does not declare `supports.lockRows` (the in-memory and
 *   MongoDB drivers): the comparison is only a read there, as it is for a
 *   cascading versioned delete (`DriverCapabilities.lockRows`).
 * - The object lives on another datasource than the transaction, which the
 *   engine opens on the default driver: the handle is not that driver's, and
 *   the engine refuses the operation's write itself.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { DriverOptions } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';

/** The engine members the locks are taken through; an engine without them (a double) takes none. */
type LockingEngine = Pick<IDataEngine, 'getDefaultDriverName' | 'getDriverByName' | 'getDriverForObject'> & {
    readonly registry?: { getObject?(name: string): Parameters<typeof StorageNameMapping.resolveTableName>[0] | undefined };
};

/**
 * Lock the stored rows of `records` until `transaction` ends, all of them,
 * before any is compared. A row that is not there locks nothing. An object no
 * one registered is left to the comparison, which refuses it.
 */
export async function lockVersionedRows(
    engine: LockingEngine,
    records: ReadonlyArray<{ object: string; id: string }>,
    transaction: DriverOptions['transaction'],
): Promise<void> {
    if (transaction === undefined) return;
    const defaultDriver = engine.getDriverByName?.(engine.getDefaultDriverName?.() ?? '');
    if (defaultDriver?.supports?.lockRows !== true) return;
    // By table, so two spellings of one object are one entry in the order.
    const idsByTable = new Map<string, Set<string>>();
    for (const { object, id } of records) {
        const schema = engine.registry?.getObject?.(object);
        if (!schema || engine.getDriverForObject?.(object) !== defaultDriver) continue;
        const table = StorageNameMapping.resolveTableName(schema);
        const ids = idsByTable.get(table) ?? new Set<string>();
        ids.add(id);
        idsByTable.set(table, ids);
    }
    for (const table of [...idsByTable.keys()].sort()) {
        await defaultDriver.find(
            table,
            { fields: ['id'], where: { id: { $in: [...idsByTable.get(table)!] } }, orderBy: [{ field: 'id', order: 'asc' }] },
            { transaction, lockRows: true },
        );
    }
}
