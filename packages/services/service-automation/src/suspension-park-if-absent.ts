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
 * ## A consumed pause is put back at most once
 *
 * "None is stored for the run" is also what a run looks like that was restored
 * and has gone on since: its resume took the pause. What the restore reads in
 * that case is the run's history row, and the row of a strand holds the pause
 * the strand consumed until the run's next terminal write replaces the row. That
 * write is not awaited and can fail, so the row can offer a pause the run has
 * already left. So the restore TAKES the snapshot off the row it read
 * ({@link TakesConsumedSuspension}): the paused row is written and the row's
 * snapshot is cleared as one decision, and only while the row is still the
 * record the restore read. A restore that does not get the snapshot parks
 * nothing.
 *
 * What follows from it: from the restore on, the paused row is the only stored
 * copy of the pause. A run that was restored, and whose process dies in the
 * middle of the resume that took that pause, has no snapshot to restore. That
 * is where a run stands that never stranded and dies in the middle of a
 * resume: the platform does not know how far it got.
 *
 * Its own module because `suspended-run-store.ts` is over the size at which a
 * new operation lives beside the file rather than in it; the stores there keep
 * one-line members that call in here.
 */

import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine.js';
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
 * What {@link TakesConsumedSuspension.takeConsumed} answers.
 *
 *  - `'parked'`: THIS call took the snapshot and wrote the pause.
 *  - `'present'`: the store already held a pause for the run.
 *  - `'superseded'`: the history row is no longer the record the caller read,
 *    or holds no snapshot any more: another restore took it, or the run has
 *    ended or stranded again since. This call leaves no pause behind.
 *  - `'unsupported'`: this store cannot decide it, and nothing was written. The
 *    caller restores as it does over a store without the member.
 */
export type ConsumedSuspensionTakeOutcome = SuspensionParkOutcome | 'superseded' | 'unsupported';

/**
 * A store that puts a consumed pause back by taking its snapshot off the run's
 * history row. See the module header for the rule.
 *
 * ⛔ Not a member of {@link SuspendedRunStore}: a store without it is used
 * exactly as before. Both stores in ./suspended-run-store.ts implement it.
 */
export interface TakesConsumedSuspension {
    /**
     * Park `run` and clear the snapshot (or the notice that it was dropped) of
     * the history row `from` was read from. `status` and `error` of that row
     * stay as they are: the run did fail.
     */
    takeConsumed(run: SuspendedRun, from: RunRecord): Promise<ConsumedSuspensionTakeOutcome>;
}

/** Whether `store` puts a consumed pause back by taking its snapshot ({@link TakesConsumedSuspension}). */
export function takesConsumedSuspension(
    store: SuspendedRunStore | undefined,
): store is SuspendedRunStore & TakesConsumedSuspension {
    return typeof (store as Partial<TakesConsumedSuspension> | undefined)?.takeConsumed === 'function';
}

/** Whether `record`'s row holds something a restore takes: the consumed pause, or the notice that it was dropped. */
export function holdsConsumedSuspension(record: RunRecord): boolean {
    return record.consumedSuspension !== undefined || record.consumedSuspensionDropped !== undefined;
}

/**
 * Whether the `failed` record `row` says that a run has ended although this
 * process still holds it, in memory only, at the pause `held`: the pause the
 * failure consumed is the held one, or a later one.
 *
 * `failed` alone does not say so. A run that was put back after a failure waits
 * beside the record of that failure, and where the put-back did not take the
 * snapshot off it ({@link TakesConsumedSuspension}), the record goes on holding
 * one. That snapshot stands at an earlier pause than the one held now, so what
 * is asked is where it stands. A run's step log only grows, so the snapshot
 * stands at the held pause or later when its log starts with the held one, step
 * by step, by node and status. At an equal length the pause has to be the same
 * one, by node and correlation. ⛔ No clock is compared: the two were read in
 * different processes. Whatever is missing or stands earlier says nothing.
 *
 * The length alone would not do. `ObjectStoreSuspendedRunStore` keeps one step
 * log per record, the whole run's, so a snapshot read from it also counts the
 * steps of the attempt that failed. A run that was put back and went on along
 * another branch can be held with fewer steps than that attempt had.
 *
 * ⚠️ One pause it cannot tell apart: a run that was put back at the pause its
 * record still holds, and is held at that same pause, reads as ended. It is not
 * lost, because the record offers that very pause to a restore. A log the store
 * cut to its byte limit no longer starts with the held one, and says nothing.
 */
export function failedAtOrAfter(held: SuspendedRun | undefined, row: RunRecord): boolean {
    const consumed = row.consumedSuspension;
    if (!held || !consumed || !Array.isArray(held.steps) || !Array.isArray(consumed.steps)) return false;
    const passed = consumed.steps;
    if (!held.steps.every((step, i) => step.nodeId === passed[i]?.nodeId && step.status === passed[i]?.status)) return false;
    if (passed.length !== held.steps.length) return true;
    return consumed.nodeId === held.nodeId && (consumed.correlation ?? undefined) === (held.correlation ?? undefined);
}

/**
 * Whether two readings of a run's history row are the same terminal record. A
 * run can strand twice, at one node and with one error, so the snapshot being
 * there again does not make it the same one: when the record ended does. ⛔ The
 * snapshot is not compared, so a record whose snapshot was taken is still the
 * same record. Nor is the flow's name, which the engine reads as a slot key
 * (./flow-slot-run-store.ts).
 */
export function sameTerminalRecord(a: RunRecord, b: RunRecord): boolean {
    return a.runId === b.runId && a.status === b.status && a.nodeId === b.nodeId && a.error === b.error
        && a.startedAt === b.startedAt && a.finishedAt === b.finishedAt && a.durationMs === b.durationMs;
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

/** What {@link takeConsumedRow} writes and compares, in the store's own columns. */
export interface ConsumedRowTake {
    readonly runId: string;
    /** The paused row to insert, as `save` writes it. */
    readonly pause: Record<string, unknown>;
    /** The id of the run's history row. */
    readonly historyId: string;
    /** The columns of a history row that holds no snapshot. */
    readonly cleared: Record<string, unknown>;
    /** Whether a history row, as stored, is still the record the restore read. */
    readonly isRead: (row: Record<string, unknown>) => boolean;
    /** Told once per engine that it cannot count a multi-row update. */
    readonly onUncounted: (observed: string) => void;
}

/**
 * The body of `ObjectStoreSuspendedRunStore#takeConsumed`.
 *
 * Two rows change, the paused one and the history one, and they change in this
 * order:
 *
 *  1. the paused row is inserted, and the primary key refuses a second one;
 *  2. the history row's snapshot is cleared by ONE conditional statement whose
 *     affected-row count is the verdict: the row still has the status, the node
 *     and the duration this restore read, and still holds a snapshot;
 *  3. no row affected means the snapshot was not there to take, and the paused
 *     row inserted under 1 is removed again.
 *
 * In one transaction of the engine where it offers one, so no reader sees the
 * pause before 2 has decided, and a crash leaves neither write. The order is
 * what holds where there is none to be had: an engine without `transaction()`,
 * a driver that cannot roll back, or a history table kept on another datasource
 * than the engine's default, whose writes the engine carries out on that
 * datasource's own connection. A crash after 1 then leaves the pause parked AND
 * the snapshot in place, never neither. ⚠️ And in that composition alone the
 * pause can be seen between 1 and 3, so a resume arriving there takes it.
 *
 * An error, by where it was raised:
 *
 *  - 1 failed. PostgreSQL has aborted the transaction with it, so the row is
 *    read again after the transaction, as {@link parkRowIfAbsent} does.
 *  - 2 failed. The history row says whether it landed. A snapshot still there
 *    did not go, so the pause is removed again; a snapshot gone was taken by
 *    this call, since no other restore can park while this pause is there.
 *    Where the row cannot be read the pause STAYS: it may be the only copy.
 *  - the commit failed. A pause that is there afterwards means that it landed.
 *
 * ⚠️ That the paused row removed under 3 is the one inserted under 1 is the
 * primary key's doing, as it is in {@link parkRowIfAbsent}: over `driver-memory`
 * two restores of one run by two engines at the same moment are not told apart.
 *
 * In every case the error is thrown unless a pause is there. A lock conflict is
 * neither a fault nor an answer, so it is tried again first, from the reads on.
 */
export async function takeConsumedRow(
    engine: SuspendedRunStoreEngine,
    take: ConsumedRowTake,
): Promise<ConsumedSuspensionTakeOutcome> {
    if (!deletesRows(engine)) return 'unsupported';
    if (!(await countsMultiUpdate(engine, take))) return 'unsupported';
    for (let attempt = 1; ; attempt++) {
        try {
            return await takeOnce(engine, take);
        } catch (err) {
            if (attempt >= TAKE_ATTEMPTS || !isLockConflict(err)) throw err;
            await new Promise((resolve) => setTimeout(resolve, TAKE_RETRY_MS * attempt));
        }
    }
}

/** How often {@link takeConsumedRow} runs against a lock conflict, and the pause between two runs. */
const TAKE_ATTEMPTS = 4;
const TAKE_RETRY_MS = 25;

/** The SQL driver's own answer for one, or SQLite's code, which that driver passes on as it came. */
function isLockConflict(err: unknown): boolean {
    const code = String((err as { code?: unknown } | null | undefined)?.code);
    return code === 'LOCK_CONFLICT' || code.startsWith('SQLITE_BUSY');
}

type DeletingEngine = SuspendedRunStoreEngine & Required<Pick<SuspendedRunStoreEngine, 'delete'>>;

function deletesRows(engine: SuspendedRunStoreEngine): engine is DeletingEngine {
    return typeof engine.delete === 'function';
}

async function takeOnce(engine: DeletingEngine, take: ConsumedRowTake): Promise<ConsumedSuspensionTakeOutcome> {
    const rowOf = async (id: string, context: unknown = SYSTEM_CTX): Promise<Record<string, unknown> | undefined> => {
        const rows = await engine.find(TABLE, { where: { id }, limit: 1, context });
        return (Array.isArray(rows) ? rows[0] : undefined) ?? undefined;
    };
    if (await rowOf(take.runId)) return 'present';
    const read = await rowOf(take.historyId);
    if (!read || !take.isRead(read) || !holdsSnapshot(read)) return 'superseded';

    // A pause that could not be removed again must not be read below as one
    // that landed.
    let leftBehind = false;
    const work = async (context: Record<string, unknown>): Promise<ConsumedSuspensionTakeOutcome> => {
        const now = new Date().toISOString();
        await engine.insert(TABLE, { ...take.pause, created_at: now, updated_at: now }, { context });
        const withdraw = async (): Promise<void> => {
            leftBehind = true;
            await engine.delete(TABLE, {
                where: { id: take.runId, node_id: take.pause.node_id, status: 'paused' }, multi: true, context,
            });
            leftBehind = false;
        };
        let affected: unknown;
        try {
            affected = await engine.update(TABLE, { ...take.cleared, updated_at: now }, {
                where: stillRead(read), multi: true, context,
            });
            if (typeof affected !== 'number') {
                throw new Error(
                    `the data engine's multi-row update resolved ${typeof affected}, not an affected-row count, after ` +
                        `it answered a count for the capability probe`,
                );
            }
        } catch (err) {
            let after: Record<string, unknown> | undefined;
            try {
                after = await rowOf(take.historyId, context);
            } catch {
                // Unknown whether the snapshot went: the pause stays.
                throw err;
            }
            if (after && take.isRead(after) && !holdsSnapshot(after)) return 'parked';
            await withdraw();
            throw err;
        }
        if (affected > 0) return 'parked';
        await withdraw();
        return 'superseded';
    };
    try {
        return typeof engine.transaction === 'function'
            ? await engine.transaction((trx) => work(trx as Record<string, unknown>), { ...SYSTEM_CTX })
            : await work({ ...SYSTEM_CTX });
    } catch (err) {
        if (leftBehind) throw err;
        let present: boolean;
        try {
            present = (await rowOf(take.runId)) !== undefined;
        } catch {
            throw err;
        }
        if (present) return 'present';
        throw err;
    }
}

/** `variables_json` is what tells a history row that holds a snapshot, or the notice that one was dropped. */
function holdsSnapshot(row: Record<string, unknown>): boolean {
    return row.variables_json != null && row.variables_json !== '';
}

/**
 * The condition that the history row is still `read`. `duration_ms` is what
 * tells two strands of one run at one node apart: it counts from the run's
 * start, so a later end has a longer one. A number, and not `finished_at`: an
 * instant is stored and compared in a form of each dialect's own.
 */
function stillRead(read: Record<string, unknown>): Record<string, unknown> {
    const where: Record<string, unknown> = { id: read.id, status: read.status, variables_json: { $ne: null } };
    if (read.node_id != null) where.node_id = read.node_id;
    if (read.duration_ms != null) where.duration_ms = read.duration_ms;
    return where;
}

/**
 * Whether `engine` answers a multi-row update with an affected-row count, which
 * is what 2 of {@link takeConsumedRow} reads its verdict from.
 *
 * Asked once per engine, down that very route, of a condition no row meets: the
 * posture of `ObjectStoreSuspendedRunStore#probeCountedMultiDelete`, whose
 * docblock says what such an answer is worth and why the question comes before
 * a row is touched. A probe that throws is forgotten, for the reason given there.
 */
function countsMultiUpdate(engine: SuspendedRunStoreEngine, take: ConsumedRowTake): Promise<boolean> {
    const known = countedMultiUpdate.get(engine);
    if (known) return known;
    const pending = (async (): Promise<boolean> => {
        const where = { id: UPDATE_PROBE_SENTINEL, node_id: UPDATE_PROBE_SENTINEL, correlation: UPDATE_PROBE_SENTINEL };
        const affected = await engine.update(TABLE, { ...take.cleared }, { where, multi: true, context: SYSTEM_CTX });
        if (typeof affected === 'number') return true;
        take.onUncounted(typeof affected);
        return false;
    })();
    countedMultiUpdate.set(engine, pending);
    pending.catch(() => { countedMultiUpdate.set(engine, undefined); });
    return pending;
}

const countedMultiUpdate = new WeakMap<SuspendedRunStoreEngine, Promise<boolean> | undefined>();
/** No row carries it in one of the three columns, let alone in all of them. */
const UPDATE_PROBE_SENTINEL = '__objectstack_consumed_suspension_take_capability_probe__';
