// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D4] Which mapping a synced row belongs to: the pair a pull stamps
 * on `_sync_source` and `_sync_source_package`, and how a row last written
 * before the second column existed is told apart.
 *
 * ## The pair
 *
 * A mapping is addressed by `(package, name)` (ADR-0150 D3), and two packages
 * may each hold a mapping of one name on one target object. So a row says both,
 * in two columns (ADR-0150 D8: never one re-encoded value):
 *
 * - `_sync_source`: the mapping's name;
 * - `_sync_source_package`: the package that holds it, the same one its read
 *   position is kept by (`SyncRunScope.mappingPackage`), or `_env`, the address
 *   grammar's environment segment, for a mapping no package holds. No package
 *   id spells `_env`.
 *
 * The environment's mapping is written out so that an empty package has one
 * meaning for good: the row was last written before the column existed.
 *
 * ## Rows with no package
 *
 * Such a row does not say its holder, and its `_sync_run_id` does: the
 * `sys_sync_run` row of that run records the holder the pull resolved.
 * {@link SyncSourceRows} counts the row as this mapping's only when that record
 * says so. A row whose run record is gone (run retention) or was never kept is
 * nobody's: no pull marks it, and none guesses, not even where one mapping of
 * the name is left, since the package that wrote the row may have been
 * uninstalled. A pull that reads the row again stamps the pair, and so does a
 * mark written to it.
 */

import { ENVIRONMENT_ADDRESS_SEGMENT } from '@objectstack/spec/kernel';
import { SYNC_PROVENANCE_COLUMNS } from '@objectstack/spec/data';

type Rec = Record<string, unknown>;

const [SYNC_SOURCE, , , SYNC_RUN_ID, , SYNC_SOURCE_PACKAGE] = SYNC_PROVENANCE_COLUMNS;

/** The mapping a row names, as its two columns hold it. */
export interface SyncSource {
    /** `_sync_source`: the mapping's name. */
    mapping: string;
    /** `_sync_source_package`: its holder's id, or `_env`. */
    package: string;
}

/** The pair of the mapping `mapping` that `mappingPackage` holds, or no package when absent. */
export function syncSourceOf(mapping: string, mappingPackage?: string): SyncSource {
    return { mapping, package: mappingPackage ?? ENVIRONMENT_ADDRESS_SEGMENT };
}

/** The pair as the two columns a pull writes. */
export function syncSourceColumns(source: SyncSource): Rec {
    return { [SYNC_SOURCE]: source.mapping, [SYNC_SOURCE_PACKAGE]: source.package };
}

/** The rows that name the mapping `mapping` and no package, whoever wrote them: last written before the column existed. */
export function rowsWithoutPackage(mapping: string): Rec {
    return { [SYNC_SOURCE]: mapping, [SYNC_SOURCE_PACKAGE]: { $null: true } };
}

/** The rows that name no mapping, so belong to none: pulled before rows were stamped, or not written by a pull. */
export function rowsWithoutSource(): Rec {
    return { [SYNC_SOURCE]: { $null: true } };
}

/** Of `runIds`, the ones whose run record says this mapping's holder ran them (`SyncRunHandle.ownRuns`). */
export type OwnSyncRuns = (runIds: readonly string[]) => Promise<ReadonlySet<string>>;

/** {@link SyncSourceRows} of the mapping a run resolved (a `SyncRunHandle`, once identified). */
export function syncSourceRowsOf(run: { scope: { mapping: string; mappingPackage?: string }; ownRuns?: OwnSyncRuns }): SyncSourceRows {
    return new SyncSourceRows(syncSourceOf(run.scope.mapping, run.scope.mappingPackage), run.ownRuns);
}

/** The rows of one mapping on its target: those stamped with its pair, and the ones with no package its run records name. */
export class SyncSourceRows {
    /** What each run id was answered, so a run is asked about once. */
    private readonly asked = new Map<string, boolean>();

    /**
     * @param source the mapping's pair ({@link syncSourceOf}).
     * @param ownRuns absent when no ledger can say who ran a run: no row without a package can then be attributed.
     */
    constructor(
        readonly source: SyncSource,
        private readonly ownRuns?: OwnSyncRuns,
    ) {}

    /** The columns {@link own} reads, beside `id`. */
    readonly fields: readonly string[] = [SYNC_SOURCE_PACKAGE, SYNC_RUN_ID];

    /** Every row that may be this mapping's; {@link own} decides the ones with no package. */
    get where(): Rec {
        const stamped = { [SYNC_SOURCE_PACKAGE]: this.source.package };
        return {
            [SYNC_SOURCE]: this.source.mapping,
            ...(this.ownRuns ? { $or: [stamped, { [SYNC_SOURCE_PACKAGE]: { $null: true } }] } : stamped),
        };
    }

    /** Does `row` say no package, so a write to it should stamp the pair? */
    lacksPackage(row: Rec): boolean {
        return row[SYNC_SOURCE_PACKAGE] === null || row[SYNC_SOURCE_PACKAGE] === undefined;
    }

    /** Of the rows `where` found, the ones that are this mapping's. */
    async own(rows: readonly Rec[]): Promise<Rec[]> {
        const unasked = new Set<string>();
        for (const row of rows) {
            const runId = row[SYNC_RUN_ID];
            if (this.lacksPackage(row) && typeof runId === 'string' && runId !== '' && !this.asked.has(runId)) unasked.add(runId);
        }
        if (unasked.size > 0 && this.ownRuns) {
            const mine = await this.ownRuns([...unasked]);
            for (const runId of unasked) this.asked.set(runId, mine.has(runId));
        }
        return rows.filter((row) => !this.lacksPackage(row) || this.asked.get(String(row[SYNC_RUN_ID])) === true);
    }
}
