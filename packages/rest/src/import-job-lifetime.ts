// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44861] The lifetime of an async import job, seen from outside its worker.
 *
 * The worker of `POST /data/:object/import/jobs` is a promise in the process
 * that answered the request. When that process ends in mid-run, nothing is left
 * to end the job: its row would read `running` for good, and the rows it wrote
 * could not be undone. Two halves close that:
 *
 *  - **The worker shows that it is alive.** {@link ImportJobWriter} writes the
 *    job row at every progress boundary, and at least once every
 *    {@link IMPORT_JOB_HEARTBEAT_MS} between them. The engine stamps
 *    `updated_at` on each of those writes, so the sign of life needs no column
 *    of its own. Each write also carries the undo log so far.
 *  - **A reader ends a job whose worker is gone.** {@link settleImportJob} ends
 *    an unfinished job whose row has not moved for
 *    {@link IMPORT_JOB_STALE_MS}. The write carries the `updated_at` it judged
 *    as its version token, so a job that moved in between, on this server or
 *    on another, is not ended.
 *
 * ⛔ Not at boot. Right after a restart the row of a dead job is as fresh as
 * the row of a job another replica is still running, so a boot step could only
 * guess. A read decides once the difference shows.
 */

import type { ImportUndoLog } from '@objectstack/core';
import { logWarn } from './log.js';

/** The longest a live worker leaves its job row unwritten. */
export const IMPORT_JOB_HEARTBEAT_MS = 15_000;

/**
 * How long a job row may stand still before its worker counts as gone: eight
 * missed heartbeats, which leaves room for a slow database, a busy event loop
 * and servers whose clocks differ by some seconds.
 */
export const IMPORT_JOB_STALE_MS = 120_000;

/** The `code` of a job whose worker went away in mid-run. */
export const IMPORT_JOB_INTERRUPTED = 'IMPORT_JOB_INTERRUPTED';

type ImportJobRow = Record<string, any>;

/**
 * The undo log as the job row stores it. `pending` holds the ids of the batch
 * of creates being written: named before the write, so a worker that dies
 * during it leaves no created record out, and moved to `created` (or dropped,
 * for a refused row) once the batch is answered. Undo therefore checks whether
 * a `pending` record exists before it reports one it cannot delete.
 */
export interface StoredImportUndoLog extends ImportUndoLog {
    pending?: string[];
}

/** The `pending` ids of a stored undo log (the json column may arrive as object or string). */
export function pendingUndoIds(raw: unknown): string[] {
    let value: any = raw;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return []; } }
    return Array.isArray(value?.pending) ? value.pending.map(String) : [];
}

/**
 * Whether the job's worker still owes it an ending. A `cancelled` job is one
 * until `completed_at` is set: the cancel route marks the status at once, and
 * the worker goes on writing rows until its next progress boundary.
 */
export function isImportJobUnfinished(row: ImportJobRow | null | undefined): boolean {
    const status = String(row?.status ?? '');
    return status === 'pending' || status === 'running' || (status === 'cancelled' && !row?.completed_at);
}

function instantOf(value: unknown): number {
    if (value instanceof Date) return value.getTime();
    return typeof value === 'string' && value ? new Date(value).getTime() : Number.NaN;
}

/**
 * Whether an unfinished job's worker is gone: its row has not been written for
 * {@link IMPORT_JOB_STALE_MS}. A row with no readable `updated_at` is never
 * judged, because nothing then tells a dead worker from a live one.
 */
export function isImportJobAbandoned(row: ImportJobRow | null | undefined, now: number = Date.now()): boolean {
    const lastWrite = instantOf(row?.updated_at);
    return isImportJobUnfinished(row) && !Number.isNaN(lastWrite) && now - lastWrite >= IMPORT_JOB_STALE_MS;
}

/** What ending an interrupted job writes. A cancel the caller asked for keeps its status. */
export function interruptedJobPatch(row: ImportJobRow): ImportJobRow {
    const completed_at = new Date().toISOString();
    if (String(row.status) === 'cancelled') return { completed_at };
    return {
        status: 'failed',
        error: `The import was interrupted before it finished, for example by a server restart. It had processed at least ${
            Number(row.processed_rows ?? 0)} of ${Number(row.total_rows ?? 0)} rows; rows after that may not have been imported.`,
        error_code: IMPORT_JOB_INTERRUPTED,
        completed_at,
    };
}

/** The two calls {@link settleImportJob} makes, bound by the route to its protocol and caller. */
export interface ImportJobStore {
    /** Write the job row as the system, refused when its version is no longer `expectedVersion`. */
    update(jobId: string, data: ImportJobRow, expectedVersion: string): Promise<unknown>;
    /** Read the job row as the caller. */
    load(jobId: string): Promise<ImportJobRow | undefined>;
}

/**
 * The job row as a reader should see it: unchanged while its worker lives, and
 * ended when the worker is gone. A write that is refused or fails ends nothing;
 * the row is read again, so the answer is what the store holds.
 */
export async function settleImportJob(row: ImportJobRow, store: ImportJobStore): Promise<ImportJobRow> {
    if (!isImportJobAbandoned(row)) return row;
    const jobId = String(row.id);
    try {
        await store.update(jobId, interruptedJobPatch(row), new Date(instantOf(row.updated_at)).toISOString());
    } catch (error: any) {
        // The worker, or another reader, wrote the row first: not a failure.
        if (error?.code !== 'CONCURRENT_UPDATE') {
            logWarn(`[REST] could not end the interrupted import job ${jobId}; it still reads as unfinished:`, error);
        }
    }
    return (await store.load(jobId)) ?? row;
}

/**
 * The worker's side of its job row: every write goes through one queue, so an
 * older write never lands after a newer one, and a timer writes the undo log
 * so far whenever the worker has been silent for {@link IMPORT_JOB_HEARTBEAT_MS}.
 */
export class ImportJobWriter {
    /** What the import changed so far; the runner fills it in. */
    readonly undoLog: ImportUndoLog = { created: [], updated: [] };
    private pending: string[] = [];
    private queue: Promise<void> = Promise.resolve();
    private timer: ReturnType<typeof setInterval> | undefined;

    /**
     * @param write writes the job row; it reports its own failure and never throws
     * @param captureUndo whether this job keeps an undo log
     */
    constructor(
        private readonly write: (data: ImportJobRow) => Promise<void>,
        private readonly captureUndo: boolean,
    ) {}

    start(): void {
        this.timer = setInterval(() => { void this.patch({}); }, IMPORT_JOB_HEARTBEAT_MS);
        // A job in flight never keeps a process alive that wants to exit.
        this.timer.unref?.();
    }

    stop(): void {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    /** Write `data` and the undo log as it stands when the write's turn comes. */
    patch(data: ImportJobRow): Promise<void> {
        this.queue = this.queue.then(() => this.write({ ...data, ...this.storedUndoLog() }));
        return this.queue;
    }

    /** Name the records about to be created, before any of them is written. */
    announceCreates(ids: string[]): Promise<void> {
        this.pending = ids;
        return this.patch({});
    }

    /** The announced batch was answered: what it created is in {@link undoLog} now. */
    confirmCreates(): void {
        this.pending = [];
    }

    private storedUndoLog(): { undo_log?: StoredImportUndoLog } {
        if (!this.captureUndo) return {};
        return { undo_log: { ...this.undoLog, ...(this.pending.length > 0 ? { pending: this.pending } : {}) } };
    }
}
