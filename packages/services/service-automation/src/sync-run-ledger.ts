// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] The `sys_sync_run` ledger (`./sys-sync-run.object.ts`): the
 * one writer of the run record every pull leaves, and the one reader of the
 * read position the next pull starts from.
 *
 * `pullConnectorSource` (`./connector-pull.ts`) opens a run before it reads
 * the mapping and closes it when the pull ends. Both pulls describe it, read
 * the last committed position through it and commit through it: the datasource
 * pull (`./datasource-pull.ts`) at each window's end (ADR-0153 D2, invariant
 * 8), a connector source's once, after its last page. The plugin closes the runs a stopped server left `running`
 * at its next boot ({@link closeInterruptedSyncRuns}).
 *
 * Every read and write runs under a system context: the record is written by
 * the engine, never by the job's user, and the organization is a column the
 * writer fills from the job's, not a filter the context adds.
 */

import type { JobRunTrigger, Logger } from '@objectstack/spec/contracts';
import { leftRefusedSentence, readOpenRefusedRows, type OpenRefusedRows, type RefusedRow } from './refused-rows.js';

export const SYNC_RUN_OBJECT = 'sys_sync_run';

/**
 * What `mapping` carries on the run row of a purge of the rows that name no
 * mapping: the field is required and names the row. No mapping can be called
 * this (a name is a snake_case identifier), so no read by mapping name finds it.
 */
export const NO_SOURCE_MAPPING = '(no source)';

/** The reason a run a stopped server left `running` is closed with. */
export const SYNC_RUN_INTERRUPTED = 'interrupted';

/** `sys_sync_run.operation` of a purge (`./sync-purge.ts`); every other row is a pull. */
export const PURGE_OPERATIONS = ['purge', 'purge_without_package', 'purge_without_source'] as const;

export const SYSTEM_CONTEXT = { isSystem: true, positions: [], permissions: [] } as const;

/** How a run ended. */
export type SyncRunStatus = 'completed' | 'degraded' | 'failed';

/** What a run reads, written once the mapping's source is known. */
export interface SyncRunDescription {
    sourceKind: 'connector' | 'datasource';
    /** The federated object, or the connector instance. */
    source?: string;
    datasource?: string;
    readPath?: 'builtin' | 'floored';
    watermarkField?: string;
    /** Where the read started, in the field's storage form. */
    from?: string | number;
    /** The package that holds the mapping, as the pull resolved it (ADR-0150 D3); absent for the environment's own. */
    mappingPackage?: string;
    /** The mapping's `targetObject`. */
    targetObject?: string;
}

export interface SyncRunCounts {
    read: number;
    created: number;
    updated: number;
    refused: number;
    /** [ADR-0153 D3] Rows marked deleted at the source; absent counts none. */
    marked?: number;
    /** [ADR-0153 D3] Rows whose mark was cleared: the source has them again; absent counts none. */
    cleared?: number;
}

export interface SyncRunEnd {
    status: SyncRunStatus;
    counts: SyncRunCounts;
    failureReason?: string;
    failure?: string;
    /** [ADR-0153 D3] What the run did about deletes (`SyncDeletesNote`); absent on a failed run. */
    deletes?: string;
    /** [ADR-0153 D2 invariant 11] Source rows with a NULL watermark; a datasource run only. */
    skippedNullWatermark?: number;
    /** [ADR-0153 D6] Whether the run judged its mapped source fields (`SyncDriftNote`); absent on a failed run. */
    drift?: string;
    /** [ADR-0153 D2] The first rows this run refused; absent for none. */
    refusedRows?: readonly RefusedRow[];
    /** [ADR-0153 D2] How many rows were refused and not written since when the run ended; absent on a failed run. */
    openRefusedCount?: number;
    /** [ADR-0153 D7] Why the run is `degraded` ({@link pullDegradedReason}); absent on any other end. */
    degradedReason?: string;
}

/** What {@link pullDegradedReason} reads of a pull that ended. */
export interface PullEnd {
    pulled: number;
    summary?: { created?: number; updated?: number; skipped?: number; errors?: number };
    /** Rows an earlier pull refused that are still not written; absent for none. */
    left?: { rows: number; atLeast: boolean };
    /** The `paging.nextPath` the source's first answer held nothing at; absent when a marker was found or not looked for. */
    markerMissingAt?: string;
}

/**
 * [ADR-0153 D7] Why a pull that ended is `degraded`: the one sentence its run
 * row keeps (`degraded_reason`) and the pull answers
 * (`ConnectorSourcePullResult.degradedReason`), which the job run that drove it
 * records. `undefined` for a pull that ended `completed`: the status is read
 * from here, so the two histories cannot disagree about how a pull ended.
 *
 * Counts and a declared path only, never a source key or a value: any reader of
 * the run reads it.
 */
export function pullDegradedReason({ pulled, summary, left, markerMissingAt }: PullEnd): string | undefined {
    const reasons: string[] = [];
    const errors = Number(summary?.errors ?? 0);
    if (errors > 0) {
        reasons.push(`${errors} of ${pulled} pulled record(s) were refused by the import runner `
            + `(${Number(summary?.created ?? 0)} created, ${Number(summary?.updated ?? 0)} updated, ${Number(summary?.skipped ?? 0)} skipped)`);
    }
    if (markerMissingAt !== undefined) {
        reasons.push(`the source's answer held nothing at paging.nextPath "${markerMissingAt}", so the source may have more records than `
            + 'were read (check the path: it starts at the action\'s result, so a key of the response body starts with "body.")');
    }
    // Last: it ends with what to do, in a sentence of its own.
    if (left) reasons.push(leftRefusedSentence(left));
    return reasons.length > 0 ? reasons.join('; ') : undefined;
}

/** The read position the latest committed run of a mapping stored. */
export interface SyncRunPosition {
    runId: string;
    /** The source the position was read from (the federated object, or the connector instance). */
    source?: string;
    watermarkField?: string;
    /** The target the run that committed it wrote. */
    targetObject?: string;
    /** The position in the field's storage form, as stored (text). */
    position: string;
    /** [ADR-0153 D2] The rows refused up to that position and not written since; absent for none. */
    openRefused?: OpenRefusedRows;
}

/**
 * Which mapping, in which organization, a run belongs to. A mapping is
 * addressed by `(package, name)` (ADR-0150 D3), so two packages' mappings of
 * one name keep two read positions.
 */
export interface SyncRunScope {
    mapping: string;
    /**
     * The package that holds the mapping, once the pull has resolved it: the
     * holder, not the caller. Absent for a mapping the environment authored or
     * no package holds, and before the mapping is read.
     */
    mappingPackage?: string;
    /** The job's organization; absent for a pull in no organization. */
    organizationId?: string;
}

/**
 * The job run that drove a pull, as the job service told the job's handler
 * (`JobHandler`'s `runId` and `trigger`). Both absent for a pull no job drove.
 */
export interface SyncRunOrigin {
    /** The job service's run-history row, on the shipped adapters a `sys_job_run` id. */
    jobRunId?: string;
    /** The user who started the run by hand. */
    requestedBy?: string;
    trigger?: JobRunTrigger;
}

/** A run as {@link SyncRunLedger.open} wrote it. */
export interface SyncRunOpened {
    id: string;
    /**
     * The organization the row was STORED with, which every later read and
     * write of the run is scoped by: the engine may stamp one the writer did
     * not send (under `single`, the Default Organization, ADR-0131 D10), and a
     * scope re-derived from the job's context would then miss the row.
     */
    organizationId?: string;
}

/** The run record's store. {@link ObjectStoreSyncRunLedger} is the one implementation. */
export interface SyncRunLedger {
    /**
     * [ADR-0153 D4] The id of a purge now removing rows of `scope`'s mapping
     * from `targetObject`, if one runs. Asked after the pull opened its own
     * row, so of a pull and a purge starting together at least one sees the
     * other. Optional: a ledger that records no purge has none to answer.
     */
    runningPurge?(scope: SyncRunScope, targetObject: string): Promise<string | undefined>;
    /**
     * [ADR-0153 D2] The open run of `scope`'s mapping, a pull or a purge of its
     * rows: what holds the run lease a second run found busy
     * (`./sync-lease.ts`). Optional: without it the refusal names no run.
     */
    openRun?(scope: SyncRunScope): Promise<{ id: string; purge: boolean } | undefined>;
    /**
     * Write a `running` row, with the job run that drove it when one did, and
     * the target once the mapping is known; answer its id and the organization
     * it was stored with.
     */
    open(scope: SyncRunScope, startedAt: Date, origin?: SyncRunOrigin, targetObject?: string): Promise<SyncRunOpened>;
    /** Say what the run reads, once the mapping's source is known. */
    describe(runId: string, description: SyncRunDescription): Promise<void>;
    /** The position the latest committed run of `scope` stored, if any. */
    lastCommitted(scope: SyncRunScope): Promise<SyncRunPosition | undefined>;
    /**
     * Of `runIds`, the runs of `scope`: those whose record says this mapping's
     * holder ran them, in this organization. A run closed before it said what
     * it reads names no holder, and is not among them. Optional: under a ledger
     * without it, a row with no `_sync_source_package` belongs to no mapping
     * (`./sync-source-identity.ts`).
     */
    ownRuns?(scope: SyncRunScope, runIds: readonly string[]): Promise<ReadonlySet<string>>;
    /**
     * Store the position the run reached. The row also takes
     * the read position over from every run of the scope that committed
     * earlier, so retention keeps the run committed last. `open`, the rows
     * refused and not written since, is stored in the same write, and leaves
     * the earlier runs with the position.
     *
     * [ADR-0153 D4] Where a purge of rows on the run's target ran beside it,
     * the position is recorded and not held: the purge can have removed rows
     * the run read before that position, so the next pull reads from the start.
     * The record is read for such a purge before the write and after it. One
     * case is left: a purge that both opens and ends between the first read and
     * the write, beside a server that stops before the second read.
     */
    commit(runId: string, scope: SyncRunScope, position: string | number, open?: OpenRefusedRows): Promise<void>;
    /**
     * [ADR-0153 D2] The open rows of a run of `scope`, other than `runId`, that
     * committed a position at or after `since` and still holds it: a run that
     * pulled the same mapping at the same time.
     */
    openRefusedSince?(runId: string, scope: SyncRunScope, since: Date): Promise<OpenRefusedRows[]>;
    /**
     * [ADR-0153 D2] Replace the open rows on the run that holds `scope`'s read
     * position, for a run that ended without committing one, or changed them
     * after its last commit. `holder` names the run they belong to (the one they
     * were read from, or the run itself): once another run holds the position,
     * nothing is written.
     */
    keepOpenRefused?(scope: SyncRunScope, open: OpenRefusedRows | undefined, holder?: string): Promise<void>;
    /** End the run. */
    close(runId: string, end: SyncRunEnd): Promise<void>;
}

/** The engine surface the ledger needs: ObjectQL's `find` / `insert` / `update`. */
export interface SyncRunLedgerEngine {
    find(object: string, query?: any): Promise<any>;
    insert(object: string, data: any, options?: any): Promise<any>;
    update(object: string, data: any, options?: any): Promise<any>;
}

export function rowsOf(found: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(found)) return found as Array<Record<string, unknown>>;
    const records = (found as { records?: unknown } | null)?.records;
    return Array.isArray(records) ? records as Array<Record<string, unknown>> : [];
}

/** How many rows a predicate update reports it changed; anything but a count reads as none. */
export function affectedRows(result: unknown): number {
    const count = typeof result === 'number' ? result : Number((result as { count?: unknown } | null)?.count);
    return Number.isFinite(count) ? count : 0;
}

/** A run id, as the automation engine's run ids are spelled. */
export function nextSyncRunId(): string {
    const g = globalThis as { crypto?: { randomUUID?: () => string } };
    const rand = g.crypto?.randomUUID
        ? g.crypto.randomUUID()
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
    return `sync_${rand}`;
}

/** The organization half of a run's `where`: the organization, or none. */
export function organizationWhere(organizationId: string | undefined): Record<string, unknown> {
    return organizationId ? { organization_id: organizationId } : { organization_id: { $null: true } };
}

/** The runs of one mapping in one organization: its holder package, its name, the organization. */
function scopeWhere(scope: SyncRunScope): Record<string, unknown> {
    return {
        mapping: scope.mapping,
        mapping_package: scope.mappingPackage ? scope.mappingPackage : { $null: true },
        ...organizationWhere(scope.organizationId),
    };
}

/** What a run that no longer holds the read position is written with. */
const LET_GO = { holds_position: false, open_refused_rows: null } as const;

/** The purges of rows of one object in one organization, whichever rows each removed. */
function purgesOf(targetObject: string, organizationId: string | undefined): Record<string, unknown> {
    return { target_object: targetObject, operation: { $in: [...PURGE_OPERATIONS] }, ...organizationWhere(organizationId) };
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** What this process knows of a run it opened, until the run is closed. */
interface OpenedRun {
    /** The run's target: a run that ends before its mapping is known has none. */
    targetObject?: string;
    /** The organization the row was stored with. */
    readonly organizationId?: string;
    /** The purges on the run's target, in its organization, that had ended when it opened. */
    readonly endedPurges: readonly string[];
    /** A purge ran beside the run, or nobody could say that none did: it holds no position. */
    purged: boolean;
}

/**
 * The `sys_sync_run` ledger over the data engine. The engine is the record, so
 * two replicas pulling one mapping read the same position.
 *
 * It keeps one thing itself, about a run it opened and has not closed: which
 * purges had ended by then (`commit`). Nothing takes a run over: the process
 * that opened it commits and closes it through this same object, and where that
 * process stops, the run is closed `failed` and the next pull is a new run. A
 * run this object did not open has no such note, and then every purge on the
 * record counts as one that ran beside it: the next pull reads from the start,
 * and no row is lost.
 */
export class ObjectStoreSyncRunLedger implements SyncRunLedger {
    private readonly opened = new Map<string, OpenedRun>();

    constructor(private readonly engine: SyncRunLedgerEngine) {}

    async open(scope: SyncRunScope, startedAt: Date, origin?: SyncRunOrigin, targetObject?: string): Promise<SyncRunOpened> {
        const id = nextSyncRunId();
        await this.engine.insert(SYNC_RUN_OBJECT, {
            id,
            organization_id: scope.organizationId ?? null,
            mapping: scope.mapping,
            mapping_package: scope.mappingPackage ?? null,
            target_object: targetObject ?? null,
            job_run_id: origin?.jobRunId ?? null,
            requested_by: origin?.requestedBy ?? null,
            trigger: origin?.trigger ?? null,
            status: 'running',
            started_at: startedAt.toISOString(),
            read_count: 0,
            created_count: 0,
            updated_count: 0,
            refused_count: 0,
            holds_position: false,
        }, { context: SYSTEM_CONTEXT });
        // Read back the organization the row holds: the one the run is scoped by.
        const stored = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { id }, fields: ['id', 'organization_id'], limit: 1, context: SYSTEM_CONTEXT,
        }))[0];
        if (!stored) throw new Error(`${SYNC_RUN_OBJECT}: the run row ${id} was not found after it was written`);
        const organizationId = text(stored.organization_id);
        // Before the caller reads the position or the source: a purge that ends
        // later than this is not among them.
        const endedPurges = targetObject === undefined ? [] : rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { ...purgesOf(targetObject, organizationId), status: { $ne: 'running' } }, fields: ['id'], context: SYSTEM_CONTEXT,
        })).map((row) => String(row.id));
        this.opened.set(id, { targetObject, organizationId, endedPurges, purged: false });
        return { id, ...(organizationId ? { organizationId } : {}) };
    }

    async describe(runId: string, d: SyncRunDescription): Promise<void> {
        const run = this.opened.get(runId);
        if (run) run.targetObject = d.targetObject;
        await this.engine.update(SYNC_RUN_OBJECT, {
            source_kind: d.sourceKind,
            source: d.source ?? null,
            datasource: d.datasource ?? null,
            read_path: d.readPath ?? null,
            watermark_field: d.watermarkField ?? null,
            watermark_from: d.from === undefined ? null : String(d.from),
            mapping_package: d.mappingPackage ?? null,
            target_object: d.targetObject ?? null,
        }, { where: { id: runId }, context: SYSTEM_CONTEXT });
    }

    async openRun(scope: SyncRunScope): Promise<{ id: string; purge: boolean } | undefined> {
        const row = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { ...scopeWhere(scope), target_object: { $null: false }, status: 'running' },
            // An older one is a row a stopped server left: the lease is the newest run's.
            orderBy: [{ field: 'started_at', order: 'desc' }],
            limit: 1,
            fields: ['id', 'operation'],
            context: SYSTEM_CONTEXT,
        }))[0];
        return row ? { id: String(row.id), purge: row.operation === 'purge' } : undefined;
    }

    async runningPurge(scope: SyncRunScope, targetObject: string): Promise<string | undefined> {
        const open = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: {
                ...purgesOf(targetObject, scope.organizationId), status: 'running',
            },
            fields: ['id', 'operation', 'mapping', 'mapping_package'],
            context: SYSTEM_CONTEXT,
        }));
        const mine = open.find((row) => row.operation === 'purge_without_source' || (row.mapping === scope.mapping
            && (row.operation === 'purge_without_package' || text(row.mapping_package) === scope.mappingPackage)));
        return mine ? String(mine.id) : undefined;
    }

    async lastCommitted(scope: SyncRunScope): Promise<SyncRunPosition | undefined> {
        const found = await this.engine.find(SYNC_RUN_OBJECT, {
            // `holds_position` is true on the run committed last until a purge of
            // rows on its target takes the position away (`./sync-purge.ts`).
            where: { ...scopeWhere(scope), watermark_committed: { $null: false }, holds_position: true },
            orderBy: [{ field: 'committed_at', order: 'desc' }],
            limit: 1,
            fields: ['id', 'source', 'watermark_field', 'target_object', 'watermark_committed', 'open_refused_rows'],
            context: SYSTEM_CONTEXT,
        });
        const row = rowsOf(found)[0];
        const position = text(row?.watermark_committed);
        if (!row || position === undefined) return undefined;
        const openRefused = readOpenRefusedRows(row.open_refused_rows);
        return {
            runId: String(row.id),
            source: text(row.source),
            watermarkField: text(row.watermark_field),
            targetObject: text(row.target_object),
            position,
            ...(openRefused ? { openRefused } : {}),
        };
    }

    async ownRuns(scope: SyncRunScope, runIds: readonly string[]): Promise<ReadonlySet<string>> {
        if (runIds.length === 0) return new Set();
        const found = await this.engine.find(SYNC_RUN_OBJECT, {
            // `describe` writes the holder and the target in one update, so a
            // row with a target has said its holder: an empty one is then the
            // environment, not a run that stopped before it resolved the mapping.
            where: { ...scopeWhere(scope), target_object: { $null: false }, id: { $in: [...runIds] } },
            limit: runIds.length,
            fields: ['id'],
            context: SYSTEM_CONTEXT,
        });
        return new Set(rowsOf(found).map((row) => String(row.id)));
    }

    async commit(runId: string, scope: SyncRunScope, position: string | number, open?: OpenRefusedRows): Promise<void> {
        const committedAt = new Date().toISOString();
        const run = this.opened.get(runId) ?? await this.notOpenedHere(runId);
        // Asked before the write as well: a server that stops right after it
        // leaves the row as written, so a purge already on record must never
        // meet a position that is held. One that fails stores nothing.
        run.purged ||= await this.purgedBeside(run);
        const holds = !run.purged;
        await this.engine.update(SYNC_RUN_OBJECT, {
            watermark_committed: String(position),
            committed_at: committedAt,
            holds_position: holds,
            open_refused_rows: holds ? open ?? null : null,
        }, { where: { id: runId }, context: SYSTEM_CONTEXT });
        if (!holds) return;
        // And after the write: a purge that opened since the first read is found
        // here, and one that opens later than this read finds the position and
        // drops it itself. Until the read has answered, the run counts as
        // purged: one that fails lets the position go too, and `close` does
        // where this write fails as well.
        run.purged = true;
        try {
            run.purged = await this.purgedBeside(run);
        } finally {
            if (run.purged) {
                await this.engine.update(SYNC_RUN_OBJECT, LET_GO, { where: { id: runId }, context: SYSTEM_CONTEXT });
            }
        }
        if (run.purged) return;
        // This row holds the position first, then every run committed EARLIER
        // lets it go: between the two writes both are kept, never neither. Only
        // earlier ones: two runs of one mapping interleaving their commits each
        // clear the other only when it is older, so the run committed last
        // keeps the flag whatever order the four writes land in.
        await this.engine.update(SYNC_RUN_OBJECT, LET_GO, {
            where: {
                ...scopeWhere(scope),
                holds_position: true,
                id: { $ne: runId },
                committed_at: { $lt: committedAt },
            },
            multi: true,
            context: SYSTEM_CONTEXT,
        });
    }

    /**
     * [ADR-0153 D4] Has a purge of rows on this run's target, in its
     * organization, been open at any moment since the run opened? That is every
     * purge but the ones that had ended by then. Told by id, never by time: the
     * purge and the pull may run on two servers whose clocks disagree.
     * Whichever mapping's rows it removed: two mappings may write the same rows.
     */
    private async purgedBeside({ targetObject, organizationId, endedPurges }: OpenedRun): Promise<boolean> {
        if (targetObject === undefined) return false;
        const purges = await this.engine.find(SYNC_RUN_OBJECT, {
            where: {
                ...purgesOf(targetObject, organizationId),
                ...(endedPurges.length > 0 ? { id: { $nin: [...endedPurges] } } : {}),
            },
            fields: ['id'],
            limit: 1,
            context: SYSTEM_CONTEXT,
        });
        return rowsOf(purges).length > 0;
    }

    /** What the record says of a run this object did not open: no purge is known to have ended before it. */
    private async notOpenedHere(runId: string): Promise<OpenedRun> {
        const row = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { id: runId }, fields: ['id', 'target_object', 'organization_id'], limit: 1, context: SYSTEM_CONTEXT,
        }))[0];
        return { targetObject: text(row?.target_object), organizationId: text(row?.organization_id), endedPurges: [], purged: false };
    }

    async openRefusedSince(runId: string, scope: SyncRunScope, since: Date): Promise<OpenRefusedRows[]> {
        const found = await this.engine.find(SYNC_RUN_OBJECT, {
            where: { ...scopeWhere(scope), holds_position: true, id: { $ne: runId }, committed_at: { $gte: since.toISOString() } },
            fields: ['id', 'open_refused_rows'],
            context: SYSTEM_CONTEXT,
        });
        return rowsOf(found).flatMap((row) => readOpenRefusedRows(row.open_refused_rows) ?? []);
    }

    async keepOpenRefused(scope: SyncRunScope, open: OpenRefusedRows | undefined, holder?: string): Promise<void> {
        await this.engine.update(SYNC_RUN_OBJECT, { open_refused_rows: open ?? null }, {
            where: { ...scopeWhere(scope), holds_position: true, ...(holder ? { id: holder } : {}) },
            multi: true,
            context: SYSTEM_CONTEXT,
        });
    }

    async close(runId: string, end: SyncRunEnd): Promise<void> {
        await this.engine.update(SYNC_RUN_OBJECT, {
            status: end.status,
            ended_at: new Date().toISOString(),
            read_count: end.counts.read,
            created_count: end.counts.created,
            updated_count: end.counts.updated,
            refused_count: end.counts.refused,
            marked_deleted_count: end.counts.marked ?? 0,
            cleared_deleted_count: end.counts.cleared ?? 0,
            deletes: end.deletes ?? null,
            skipped_null_watermark: end.skippedNullWatermark ?? null,
            drift: end.drift ?? null,
            refused_rows: end.refusedRows?.length ? [...end.refusedRows] : null,
            open_refused_count: end.openRefusedCount ?? null,
            degraded_reason: end.degradedReason ?? null,
            failure_reason: end.failureReason ?? null,
            failure: end.failure ?? null,
            ...(this.opened.get(runId)?.purged ? LET_GO : {}),
        }, { where: { id: runId }, context: SYSTEM_CONTEXT });
        this.opened.delete(runId);
    }
}

/**
 * [ADR-0153 D7] Close every run a stopped server left `running`: `failed`,
 * with the reason {@link SYNC_RUN_INTERRUPTED}. Its committed position is
 * untouched, so the next pull starts from the last position it stored.
 *
 * `runIds` are the rows no server runs any more (`./interrupted-sync-runs.ts`);
 * without it, every `running` row. A live run closed all the same writes its own
 * end when it finishes, and its position is read by when it was committed,
 * never by status, so the next pull starts where it would have. Answers how many
 * runs were closed.
 */
export async function closeInterruptedSyncRuns(engine: SyncRunLedgerEngine, logger: Logger, runIds?: readonly string[]): Promise<number> {
    const result = await engine.update(SYNC_RUN_OBJECT, {
        status: 'failed',
        failure_reason: SYNC_RUN_INTERRUPTED,
        failure: 'The server stopped while this run was open. A pull: rows it wrote stay written, and the next pull '
            + 'starts from the last position a pull of the mapping stored. A purge: rows it removed stay removed; run it '
            + 'again to remove the rest.',
        ended_at: new Date().toISOString(),
    }, { where: { status: 'running', ...(runIds ? { id: { $in: [...runIds] } } : {}) }, multi: true, context: SYSTEM_CONTEXT });
    const closed = affectedRows(result);
    if (closed > 0) {
        logger.info(`[Automation] ${closed} run(s) a stopped server left running were closed failed (interrupted) in ${SYNC_RUN_OBJECT}`);
    }
    return closed;
}
