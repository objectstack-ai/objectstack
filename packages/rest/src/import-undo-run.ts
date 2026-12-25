// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45260] The undo of an async import job, run in the background.
 *
 * An undo writes one record at a time, each under the object's own hooks,
 * permissions and recycle bin, so 5,000 rows take many minutes on a remote
 * database: longer than a request may last. The route starts the undo here,
 * waits {@link IMPORT_UNDO_ANSWER_MS} for it, and answers how far it got; the
 * job's progress and the history show the rest.
 *
 *  - **What is reverted is recorded as it goes.** Every write of the job row
 *    stores the undo log with only the rows that remain, so an undo that is cut
 *    off is continued from there by the next one.
 *  - **One undo at a time.** The route claims the job row at the version it read,
 *    and each later write names the undo it belongs to ({@link StoredImportUndo.runId}).
 *  - **The rest is `import-job-lifetime.ts`**: the undo writes its row through
 *    {@link ImportJobWriter}, so it shows that it is alive and stops when it
 *    cannot, and a reader ends one whose server is gone.
 *
 * ⛔ Not a predicate delete (`multi: true`): it writes no recycle-bin entry, and
 * one row a hook refuses stops all of them.
 */

import type { ImportUndoLog } from '@objectstack/core';
import {
    ImportJobWriter, lastUndo, pendingUndoIds, unrecordedRows,
    type ImportRowRange, type StoredImportUndo, type StoredImportUndoLog,
} from './import-job-lifetime.js';

/** How long the undo route waits for the undo before it answers that it is still running. */
export const IMPORT_UNDO_ANSWER_MS = 3_000;

/** An undo stores how far it got after this many rows, or after {@link IMPORT_UNDO_PROGRESS_MS}: what a cut-off can leave to be tried again. */
export const IMPORT_UNDO_PROGRESS_EVERY = 25;
export const IMPORT_UNDO_PROGRESS_MS = 2_000;

/** One reversal an import undo did not make: the row stays unreverted. */
export interface ImportUndoFailure {
    /** The record the reversal targeted. */
    id: string;
    /** `delete` for a record the job created, `restore` for one it updated. */
    action: 'delete' | 'restore';
    /** The ADR-0112 code the single-record write door answers the same failure with. */
    code: string;
    /** That door's sentence for it. */
    error: string;
}

/** The calls an undo makes, bound by the route to its protocol and caller. */
export interface ImportUndoStore {
    deleteRecord(id: string): Promise<unknown>;
    restoreRecord(id: string, before: Record<string, any>): Promise<unknown>;
    /** Whether the record is stored, whoever may see it. */
    exists(id: string): Promise<boolean>;
    /** A reversal that threw, as the answer reports it. */
    failure(id: string, action: ImportUndoFailure['action'], error: unknown): ImportUndoFailure;
    /** Read the job row. */
    loadJob(): Promise<Record<string, any> | undefined>;
    /** Write the job row at the version `row` was read at. */
    updateJob(row: Record<string, any>, data: Record<string, any>): Promise<unknown>;
    /** A write of the job row that failed. */
    onWriteError(error: unknown): void;
}

/**
 * Let the event loop turn once. A synchronous driver (better-sqlite3, wasm)
 * resolves every `await` as a microtask: without this the undo holds the whole
 * server, its own route's answer included, until the last row.
 */
const yieldToEventLoop = (): Promise<void> =>
    new Promise<void>((resolve) => {
        if (typeof setImmediate === 'function') setImmediate(resolve);
        else setTimeout(resolve, 0);
    });

/** One undo of one job: what is left to revert, and what became of the rest. */
export class ImportUndoRun {
    readonly failures: ImportUndoFailure[] = [];
    deleted = 0;
    restored = 0;
    private processed = 0;
    private state: StoredImportUndo['state'] = 'running';
    private readonly total: number;
    private readonly startedAt = new Date().toISOString();
    private endedAt: string | undefined;
    /** Records the import created, then those it had named when it was cut off and may not have created. */
    private readonly created: string[];
    private readonly unconfirmed: string[];
    private readonly updated: ImportUndoLog['updated'];
    /** Rows tried and not reverted: they stay in the log. */
    private readonly kept: ImportUndoLog = { created: [], updated: [] };
    /** The rows of the file the log may be silent about; no undo reaches them. */
    readonly unrecorded: ImportRowRange | undefined;

    constructor(private readonly runId: string, rawLog: unknown, log: ImportUndoLog) {
        this.created = [...log.created];
        this.unconfirmed = pendingUndoIds(rawLog).filter((id) => !log.created.includes(id));
        this.updated = [...log.updated];
        this.unrecorded = unrecordedRows(rawLog);
        this.total = this.created.length + this.unconfirmed.length + this.updated.length;
    }

    /** Whether the undo has ended: every row was tried, and the job row says so. */
    get finished(): boolean { return this.state === 'finished'; }

    /** `reverted_at` means EVERY row was reverted. */
    get reverted(): boolean { return this.finished && this.failures.length === 0 && !this.unrecorded; }

    /** The undo log as the job row stores it: the rows that remain, and how far the undo got. */
    stored(): { undo_log: StoredImportUndoLog; reverted_at?: string } {
        const { runId, state, startedAt, total, processed, deleted, restored } = this;
        return {
            undo_log: {
                created: [...this.kept.created, ...this.created],
                updated: [...this.kept.updated, ...this.updated],
                ...(this.unconfirmed.length > 0 ? { pending: [...this.unconfirmed] } : {}),
                failures: [...this.failures],
                ...(this.unrecorded ? { unrecorded: this.unrecorded } : {}),
                undo: { runId, state, startedAt, total, processed, deleted, restored },
            },
            ...(this.reverted ? { reverted_at: this.endedAt } : {}),
        };
    }

    /** Revert every row, records the import created first, and store how it ended. */
    async run(store: ImportUndoStore): Promise<void> {
        const job: ImportJobWriter = new ImportJobWriter((data) => this.write(store, data, job), false, () => this.stored());
        let storedRows = 0;
        let storedAt = performance.now();
        job.start();
        try {
            while (this.processed < this.total) {
                if (job.lost) return;
                await this.revertNext(store);
                await yieldToEventLoop();
                if (this.processed === this.total) break;
                if (this.processed - storedRows < IMPORT_UNDO_PROGRESS_EVERY && performance.now() - storedAt < IMPORT_UNDO_PROGRESS_MS) continue;
                if (!await job.patch({})) return;
                storedRows = this.processed;
                storedAt = performance.now();
            }
            this.state = 'finished';
            this.endedAt = new Date().toISOString();
            // Not stored: a later read of the row ends this undo as interrupted.
            if (!await job.patch({})) this.state = 'running';
        } finally {
            job.stop();
        }
    }

    /** The first row that remains. It leaves the lists only once it was answered, so no stored log is ever without it. */
    private async revertNext(store: ImportUndoStore): Promise<void> {
        const from = this.created.length > 0 ? this.created : this.unconfirmed;
        const id = from[0];
        if (id !== undefined) {
            const refusal = await this.deleteCreated(store, id);
            from.shift();
            if (refusal) this.kept.created.push(id);
            this.settle(refusal);
            return;
        }
        const next = this.updated[0]!;
        let refusal: ImportUndoFailure | undefined;
        try {
            await store.restoreRecord(next.id, next.before);
            this.restored++;
        } catch (error: unknown) {
            refusal = store.failure(next.id, 'restore', error);
            this.kept.updated.push(next);
        }
        this.updated.shift();
        this.settle(refusal);
    }

    private settle(refusal: ImportUndoFailure | undefined): void {
        if (refusal) this.failures.push(refusal);
        this.processed++;
    }

    /**
     * Delete one record the import created. One that is not stored any more is
     * undone: an undo that was cut off deleted it, somebody else did, or the
     * import never got to write it. One that is stored and out of the caller's
     * sight is a failure, like any other row that was not reverted.
     */
    private async deleteCreated(store: ImportUndoStore, id: string): Promise<ImportUndoFailure | undefined> {
        try {
            await store.deleteRecord(id);
            this.deleted++;
            return undefined;
        } catch (error: unknown) {
            const missing = (error as { code?: unknown } | null)?.code === 'RECORD_NOT_FOUND'
                && !(await store.exists(id).catch(() => true));
            return missing ? undefined : store.failure(id, 'delete', error);
        }
    }

    /**
     * Write the job row, if it is still this undo's. It is read first: a try
     * that failed may have been stored after all, so the version to write at
     * is the row's own, and the `runId` says whose the row is.
     */
    private async write(store: ImportUndoStore, data: Record<string, any>, job: ImportJobWriter): Promise<boolean> {
        try {
            const row = await store.loadJob();
            const undo = lastUndo(row);
            if (!row || undo?.runId !== this.runId || undo.state === 'interrupted') {
                job.giveUp();
                return false;
            }
            await store.updateJob(row, data);
            return true;
        } catch (error: unknown) {
            store.onWriteError(error);
            return false;
        }
    }
}
