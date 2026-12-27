// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44861] The lifetime of an async import job, seen from outside its worker.
 *
 * The worker of `POST /data/:object/import/jobs` is a promise in the process
 * that answered the request. When that process ends in mid-run, nothing is left
 * to end the job: its row would read `running` for good, and the rows it wrote
 * could not be undone. Four rules close that:
 *
 *  - **The worker shows that it is alive.** {@link ImportJobWriter} writes the
 *    job row at every progress boundary, and at least once every
 *    {@link IMPORT_JOB_HEARTBEAT_MS} between them. The engine stamps
 *    `updated_at` on each of those writes, so the sign of life needs no column
 *    of its own. Each write also carries the undo log so far.
 *  - **A reader ends a job whose worker is gone.** {@link settleImportJob} ends
 *    an unfinished job once this server has seen its row stand still for
 *    {@link IMPORT_JOB_STALE_MS} ({@link ImportJobWatch}). The write carries the
 *    `updated_at` it judged as its version token, so a job that moved in
 *    between, on this server or on another, is not ended.
 *  - **A worker that cannot show it is alive stops.** After
 *    {@link IMPORT_JOB_LEASE_MS} without a stored write it writes no further
 *    row, so it has stopped before any reader may end its job, and nothing is
 *    imported behind an undo.
 *  - **No further row before the last write is stored.** A write of the job row
 *    that fails is repeated until it is stored or the lease is lost
 *    ({@link ImportJobWriter.patch}), and the worker waits for it. So the stored
 *    row bounds what the import changed, whenever the process ends.
 *
 * [#45260] The undo of a job runs in the background too (`import-undo-run.ts`),
 * under the same four rules: it writes the same row, through the same writer,
 * and a reader ends an undo whose server is gone.
 *
 * No rule compares the clocks of two servers, but for {@link IMPORT_JOB_LOST_MS}.
 *
 * ⛔ Not at boot. Right after a restart the row of a dead job is as fresh as
 * the row of a job another replica is still running, so a boot step could only
 * guess. A read decides once the difference shows.
 */

import type { ImportUndoLog } from '@objectstack/core';
import { logWarn } from './log.js';

/** The longest a live worker leaves its job row unwritten. */
export const IMPORT_JOB_HEARTBEAT_MS = 15_000;

/** The wait before a job-row write that failed is repeated; each further one waits twice as long, up to {@link IMPORT_JOB_HEARTBEAT_MS}. */
export const IMPORT_JOB_RETRY_MS = 1_000;

/** How long a worker goes on writing rows after the last write of its job row that was stored. */
export const IMPORT_JOB_LEASE_MS = 90_000;

/**
 * How long one server must see a job row stand still before its worker counts
 * as gone: eight missed heartbeats, and longer than {@link IMPORT_JOB_LEASE_MS}
 * by more than one batch of rows takes to write.
 */
export const IMPORT_JOB_STALE_MS = 120_000;

/**
 * A row last written this long ago is ended at its first read, so a job that
 * died yesterday does not read `running` for two minutes more. This one
 * compares `updated_at`, which the worker's server stamped, with the reader's
 * clock: it leaves room for two clocks that are minutes apart.
 */
export const IMPORT_JOB_LOST_MS = 15 * 60_000;

/** The rows between two progress writes of the job row: what one interruption can leave unrecorded. */
export const IMPORT_JOB_PROGRESS_EVERY = 200;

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
    /** The batch being written holds records whose id came from the file, which `pending` leaves out. */
    unnamed?: true;
    /**
     * The rows that were being written when the job was cut off, set by the
     * reader that ended it: what they changed may be missing from this log.
     */
    unrecorded?: ImportRowRange;
    /** What refused each row the last undo tried and did not revert. */
    failures?: unknown[];
    /** The last undo of the job. Absent on a job nobody has undone. */
    undo?: StoredImportUndo;
}

/** [#45260] How far the last undo of a job got. */
export interface StoredImportUndo {
    /** Names one undo, so that it never writes over a later one. */
    runId: string;
    /** `interrupted`: its server went away, and the rows it did not reach are still in the log. */
    state: 'running' | 'interrupted' | 'finished';
    startedAt: string;
    /** The rows it set out to revert, and those it has tried. */
    total: number;
    processed: number;
    deleted: number;
    restored: number;
}

/** Rows of an import by number, counted from 1, both ends included. */
export interface ImportRowRange { fromRow: number; toRow: number }

/** A stored undo log as an object (the json column may arrive as object or string). */
function readUndoLog(raw: unknown): Partial<StoredImportUndoLog> | undefined {
    let value: any = raw;
    if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return undefined; } }
    return value && typeof value === 'object' ? value : undefined;
}

/** The `pending` ids of a stored undo log. */
export function pendingUndoIds(raw: unknown): string[] {
    const pending = readUndoLog(raw)?.pending;
    return Array.isArray(pending) ? pending.map(String) : [];
}

/** The rows a stored undo log may be silent about, if any. */
export function unrecordedRows(raw: unknown): ImportRowRange | undefined {
    return readUndoLog(raw)?.unrecorded;
}

/** The last undo of the job, if there was one. */
export function lastUndo(row: ImportJobRow | null | undefined): StoredImportUndo | undefined {
    return readUndoLog(row?.undo_log)?.undo;
}

/** The refusals the last undo of a job left. */
export function undoFailures(raw: unknown): unknown[] {
    return readUndoLog(raw)?.failures ?? [];
}

/** Whether an undo of the job has run: its log is no longer the import's to write. */
export function isUndoStarted(row: ImportJobRow | null | undefined): boolean {
    return !!row?.reverted_at || lastUndo(row) !== undefined || readUndoLog(row?.undo_log)?.failures !== undefined;
}

/** [#45260] Whether an undo of the job is under way, as far as the row says. */
export function isUndoRunning(row: ImportJobRow | null | undefined): boolean {
    return !row?.reverted_at && lastUndo(row)?.state === 'running';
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
 * What one server has seen of the unfinished jobs it was asked about: since
 * when, by its own steady clock, each row has carried the `updated_at` it has.
 */
export class ImportJobWatch {
    /** More jobs than anybody watches at once; the one seen first is forgotten first. */
    private static readonly MAX_JOBS = 1000;
    private readonly seen = new Map<string, { written: number; since: number }>();

    /**
     * Whether the worker of an unfinished job, or of an undo that reads
     * `running`, is gone: this server has seen its
     * row stand still for {@link IMPORT_JOB_STALE_MS}, or it was last written
     * {@link IMPORT_JOB_LOST_MS} ago. Each call counts as a sight of the row. A
     * row with no readable `updated_at` is never judged, because nothing then
     * tells a dead worker from a live one.
     */
    isAbandoned(row: ImportJobRow | null | undefined): boolean {
        const jobId = String(row?.id ?? '');
        const written = instantOf(row?.updated_at);
        if (!(isImportJobUnfinished(row) || isUndoRunning(row)) || Number.isNaN(written)) {
            this.seen.delete(jobId);
            return false;
        }
        if (Date.now() - written >= IMPORT_JOB_LOST_MS) return true;
        const first = this.seen.get(jobId);
        if (first?.written === written) return performance.now() - first.since >= IMPORT_JOB_STALE_MS;
        this.seen.delete(jobId);
        this.seen.set(jobId, { written, since: performance.now() });
        if (this.seen.size > ImportJobWatch.MAX_JOBS) this.seen.delete(this.seen.keys().next().value!);
        return false;
    }
}

/**
 * The rows a dead worker may have written without its undo log saying so: the
 * ones after its last progress write. An import that only creates names each
 * batch before it writes it, so it has none, unless the batch holds ids from
 * the file.
 */
function rowsLeftUnrecorded(row: ImportJobRow, log: Partial<StoredImportUndoLog>): ImportRowRange | undefined {
    const processed = Number(row.processed_rows ?? 0);
    const total = Number(row.total_rows ?? 0);
    if (processed >= total || (String(row.write_mode ?? 'insert') === 'insert' && !log.unnamed)) return undefined;
    return { fromRow: processed + 1, toRow: Math.min(processed + IMPORT_JOB_PROGRESS_EVERY, total) };
}

/** What ending an interrupted job, or its interrupted undo, writes. A cancel the caller asked for keeps its status. */
export function interruptedJobPatch(row: ImportJobRow): ImportJobRow {
    if (isUndoRunning(row)) return interruptedUndoPatch(row);
    return { ...interruptedEnding(row), ...withUnrecordedRows(row) };
}

/**
 * [#45260] The log already holds exactly the rows the undo did not record as
 * reverted, so only its state changes, and the job can be undone again for them.
 */
function interruptedUndoPatch(row: ImportJobRow): ImportJobRow {
    const log = readUndoLog(row.undo_log)!;
    // Cut off between its last row and its ending: nothing is left to undo again.
    const done = !log.created?.length && !log.updated?.length && !log.pending?.length;
    return {
        undo_log: { ...log, undo: { ...log.undo, state: done ? 'finished' : 'interrupted' } },
        ...(done && !log.unrecorded ? { reverted_at: new Date().toISOString() } : {}),
    };
}

function withUnrecordedRows(row: ImportJobRow): ImportJobRow {
    const log = readUndoLog(row.undo_log);
    const unrecorded = log && rowsLeftUnrecorded(row, log);
    return unrecorded ? { undo_log: { ...log, unrecorded } } : {};
}

/** The ending alone, for the worker itself: it knows its undo log is complete. */
export function interruptedEnding(row: ImportJobRow): ImportJobRow {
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

/** The version token of the job row as it was read. */
export function versionOf(row: ImportJobRow): string {
    return new Date(instantOf(row.updated_at)).toISOString();
}

/**
 * `data` as it may be written over `row`: a cancel that is stored stands, so a
 * write that would set another status leaves the status and its reason out.
 */
export function keepingCancel(row: ImportJobRow, data: ImportJobRow): ImportJobRow {
    if (String(row.status) !== 'cancelled' || data.status === undefined) return data;
    const { status: _status, error: _error, error_code: _code, ...rest } = data;
    return rest;
}

/** The calls {@link settleImportJob} makes, bound by the route to its protocol and caller. */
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
export async function settleImportJob(row: ImportJobRow, store: ImportJobStore, watch: ImportJobWatch): Promise<ImportJobRow> {
    if (!watch.isAbandoned(row)) return row;
    const jobId = String(row.id);
    try {
        await store.update(jobId, interruptedJobPatch(row), versionOf(row));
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
 *
 * It also holds the worker's lease: {@link lost} turns true, for good, once no
 * write was stored for {@link IMPORT_JOB_LEASE_MS}. From then on a reader may
 * end the job and an undo may run, so the worker writes no row of the import
 * and none of the job but its ending, at the version it just read.
 */
export class ImportJobWriter {
    /** What the import changed so far; the runner fills it in. */
    readonly undoLog: ImportUndoLog = { created: [], updated: [] };
    private pending: string[] = [];
    private unnamed = false;
    private storedAt = performance.now();
    private hasLost = false;
    private queue: Promise<boolean> = Promise.resolve(true);
    /** The writes issued and not yet answered. */
    private open = 0;
    private timer: ReturnType<typeof setInterval> | undefined;

    /**
     * @param write writes the job row and answers whether it was stored; it
     *   reports its own failure and never throws. `again`: the same data was
     *   tried before, and somebody else may have written the row since
     * @param captureUndo whether this job keeps an undo log
     * @param carried what each write carries besides its data, for a worker
     *   other than the import's; without it, the undo log of the import
     */
    constructor(
        private readonly write: (data: ImportJobRow, again: boolean) => Promise<boolean>,
        private readonly captureUndo: boolean,
        private readonly carried?: () => ImportJobRow,
    ) {}

    start(): void {
        this.timer = setInterval(() => this.beat(), IMPORT_JOB_HEARTBEAT_MS);
        // A job in flight never keeps a process alive that wants to exit.
        this.timer.unref?.();
    }

    stop(): void {
        clearInterval(this.timer);
        this.timer = undefined;
    }

    /** Whether the worker may write no further row. */
    get lost(): boolean {
        this.hasLost ||= performance.now() - this.storedAt >= IMPORT_JOB_LEASE_MS;
        return this.hasLost;
    }

    /** The row is somebody else's now: the worker stops as one whose lease ran out. */
    giveUp(): void {
        this.hasLost = true;
    }

    /**
     * Write `data` and the undo log as it stands when the write's turn comes.
     * A write that fails is repeated until it is stored, so the caller goes on
     * only with its row stored: answers `true` then, and `false` once the lease
     * is lost.
     */
    patch(data: ImportJobRow): Promise<boolean> {
        return this.enqueue(async () => {
            let again = false;
            for (let wait = IMPORT_JOB_RETRY_MS; !this.lost; wait = Math.min(2 * wait, IMPORT_JOB_HEARTBEAT_MS)) {
                if (await this.store(data, again)) return true;
                again = true;
                await new Promise<void>((resolve) => { setTimeout(resolve, wait).unref?.(); });
            }
            return false;
        });
    }

    /** One sign of life, not repeated: the next one is due soon. None while a write is open, which is one itself. */
    private beat(): void {
        if (this.open === 0) void this.enqueue(async () => !this.lost && this.store({}));
    }

    private enqueue(step: () => Promise<boolean>): Promise<boolean> {
        this.open++;
        this.queue = this.queue.then(step).finally(() => { this.open--; });
        return this.queue;
    }

    private async store(data: ImportJobRow, again = false): Promise<boolean> {
        // The lease runs from before the write, so a slow one never lengthens it.
        const from = performance.now();
        const stored = await this.write({ ...data, ...(this.carried?.() ?? this.storedUndoLog()) }, again);
        if (stored) this.storedAt = from;
        return stored;
    }

    /**
     * Name the records about to be created, before any of them is written.
     * `unnamed`: the batch also holds records whose id came from the file.
     */
    announceCreates(ids: string[], unnamed: boolean): Promise<boolean> {
        this.pending = ids;
        this.unnamed = unnamed;
        return this.patch({});
    }

    /** The announced batch was answered: what it created is in {@link undoLog} now. */
    confirmCreates(): void {
        this.pending = [];
        this.unnamed = false;
    }

    /** The undo log as the job row stores it; nothing for a job that keeps none. */
    storedUndoLog(): { undo_log?: StoredImportUndoLog } {
        if (!this.captureUndo) return {};
        return {
            undo_log: {
                ...this.undoLog,
                ...(this.pending.length > 0 ? { pending: this.pending } : {}),
                ...(this.unnamed ? { unnamed: true as const } : {}),
            },
        };
    }
}
