// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Park a pause only if none is stored for the run: the cross-process claim of
 * a consumed-suspension restore.
 *
 * `restoreOneConsumedSuspension` (./consumed-suspension-restore.ts) guards a
 * second restore of one run with `restoring`, a set in one engine, and with a
 * strict read of the live pause. Two processes over one database both pass
 * both: each reads "not parked", each re-arms the pause, and each answers
 * restored. The decision has to be taken where the shared state lives, at the
 * write itself, so the restore re-arms through {@link ParksSuspensionIfAbsent}
 * and the store says which of the two wrote the pause.
 *
 * Its own module because `suspended-run-store.ts` is over the size at which a
 * new operation lives beside the file rather than in it; the stores there keep
 * one-line members that call in here.
 */

import type { SuspendedRun, SuspendedRunStore } from './engine.js';
import type { SuspendedRunStoreEngine } from './suspended-run-store.js';

/** The table `ObjectStoreSuspendedRunStore` keeps its pauses in, and the context it writes them under. */
const TABLE = 'sys_automation_run';
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/**
 * What {@link ParksSuspensionIfAbsent.parkIfAbsent} answers: `'parked'` when
 * THIS call wrote the pause, `'present'` when the store already held a pause
 * for the run, so this call wrote nothing.
 */
export type SuspensionParkOutcome = 'parked' | 'present';

/**
 * A store that writes a pause ONLY IF no pause is stored for the run yet, as
 * one decision against the shared state.
 *
 * ⛔ Not a member of {@link SuspendedRunStore}: a store without it is used
 * exactly as before, through the plain upsert, and two processes racing one
 * restore can then both answer restored. Both stores in
 * ./suspended-run-store.ts implement it.
 */
export interface ParksSuspensionIfAbsent {
    parkIfAbsent(run: SuspendedRun): Promise<SuspensionParkOutcome>;
}

/** Whether `store` can park a pause only if none is stored ({@link ParksSuspensionIfAbsent}). */
export function parksSuspensionIfAbsent(
    store: SuspendedRunStore | undefined,
): store is SuspendedRunStore & ParksSuspensionIfAbsent {
    return typeof (store as Partial<ParksSuspensionIfAbsent> | undefined)?.parkIfAbsent === 'function';
}

/**
 * The body of `ObjectStoreSuspendedRunStore#parkIfAbsent`: insert the paused
 * row, never update one.
 *
 * The row's id is the run id, and the table's primary key admits one row per
 * id, so of two inserts racing for one run the database refuses the second.
 * Only a pause carries the bare run id (history rows and the marks of called
 * runs have prefixed ids of their own), so a row found under it IS a pause.
 *
 * Three steps, each with one reading:
 *
 *  1. a row is already there: `'present'`, nothing written;
 *  2. the insert lands: `'parked'`;
 *  3. the insert throws: the row is read again. A row there now means another
 *     writer got it in first, and the throw was the primary key saying so:
 *     `'present'`. No row means the insert failed for another reason, and the
 *     error is thrown as it came, so the caller handles a store failure as it
 *     handles one from `save`.
 *
 * ⚠️ One reading step 3 cannot make: an insert that LANDED and still answered
 * an error (a connection lost on the way back) finds its own row and answers
 * `'present'`. The run is then parked once, which is the guarantee; the caller
 * is told another writer did it, and the next restore reads the pause and says
 * so.
 *
 * ⚠️ The guarantee is the table's primary key. `driver-memory` declares none
 * (`memory-unique-constraint.ts`), so over it two inserts racing for one id
 * both land; step 1 still answers a restore that arrives after the first one
 * finished.
 */
export async function parkRowIfAbsent(
    engine: SuspendedRunStoreEngine,
    runId: string,
    row: Record<string, unknown>,
): Promise<SuspensionParkOutcome> {
    const held = async (): Promise<boolean> => {
        const rows = await engine.find(TABLE, { where: { id: runId }, limit: 1, context: SYSTEM_CTX });
        return Array.isArray(rows) && rows[0] != null;
    };
    if (await held()) return 'present';
    const now = new Date().toISOString();
    try {
        await engine.insert(TABLE, { ...row, created_at: now, updated_at: now }, { context: SYSTEM_CTX });
        return 'parked';
    } catch (err) {
        let present: boolean;
        try {
            present = await held();
        } catch {
            // The read-back failed too: nothing is known beyond the insert's
            // own failure, so that is what is reported.
            throw err;
        }
        if (present) return 'present';
        throw err;
    }
}
