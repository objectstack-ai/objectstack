// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0153 D7] Close the pulls and purges a stopped server left `running` in
 * `sys_sync_run`, and leave those another server still runs.
 *
 * Where several servers share one database, a boot also finds the rows of the
 * runs the others have open. Every run holds its run lease from before its row
 * is written until after the row is closed (`./sync-lease.ts`), so a row whose
 * lease can be taken is nobody's run any more: it is closed while the lease is
 * held. One whose lease is busy, or whose lock does not answer, is left. A pull
 * that starts in the instant the boot holds its lease is skipped, and its next
 * run pulls.
 *
 * A server restarted within the lease's life finds its own old lease still
 * standing, so the rows a boot left are judged again once that life has passed,
 * until none is left. With no cluster lock the leases are this process's own,
 * nothing holds one at a boot, and every row is closed.
 */

import type { HeldLease } from '@objectstack/service-cluster';
import type { Logger } from '@objectstack/spec/contracts';
import { syncRunLeaseKey, type SyncLeases, type SyncRunLeaseScope } from './sync-lease.js';
import { SYNC_RUN_OBJECT, SYSTEM_CONTEXT, closeInterruptedSyncRuns, rowsOf, type SyncRunLedgerEngine } from './sync-run-ledger.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** What the run of a `sys_sync_run` row holds its lease on; none for a pull that ended before it knew its mapping. */
function leaseScopeOf(row: Record<string, unknown>): SyncRunLeaseScope | undefined {
    const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : undefined);
    const object = text(row.target_object);
    if (object === undefined) return undefined;
    const organizationId = text(row.organization_id);
    const of = organizationId ? { organizationId } : {};
    const mapping = String(row.mapping);
    if (row.operation === 'purge_without_source') return { kind: 'without_source', object, ...of };
    if (row.operation === 'purge_without_package') return { kind: 'without_package', mapping, ...of };
    const mappingPackage = text(row.mapping_package);
    return { kind: 'mapping', mapping, ...(mappingPackage ? { mappingPackage } : {}), ...of };
}

/** The boot's judge of the rows that read `running`. */
export class InterruptedSyncRuns {
    private recheck: ReturnType<typeof setTimeout> | undefined;
    private stopped = false;

    constructor(private readonly engine: SyncRunLedgerEngine, private readonly leases: SyncLeases, private readonly logger: Logger) {}

    /**
     * Judge the rows, or only `runIds`, the ones an earlier call left. Answers how many it judged
     * ended; a run that ends in between keeps its own ending, so fewer rows may be closed.
     */
    async close(runIds?: readonly string[]): Promise<number> {
        const running = rowsOf(await this.engine.find(SYNC_RUN_OBJECT, {
            where: { status: 'running', ...(runIds ? { id: { $in: [...runIds] } } : {}) },
            fields: ['id', 'operation', 'mapping', 'mapping_package', 'target_object', 'organization_id'],
            context: SYSTEM_CONTEXT,
        }));
        const held = new Map<string, HeldLease | null>();
        const ended: string[] = [];
        const left: string[] = [];
        let unanswered: unknown;
        try {
            for (const row of running) {
                const scope = leaseScopeOf(row);
                const key = scope && syncRunLeaseKey(scope);
                if (scope && key && !held.has(key)) {
                    held.set(key, await this.leases.run(scope).catch((err: unknown) => { unanswered = err; return null; }));
                }
                (key && !held.get(key) ? left : ended).push(String(row.id));
            }
            if (ended.length > 0) await closeInterruptedSyncRuns(this.engine, this.logger, ended);
        } finally {
            for (const lease of held.values()) await lease?.release();
        }
        const seconds = Math.ceil(this.leases.ttlMs / 1000) + 1;
        if (unanswered !== undefined) {
            this.logger.warn(
                '[Automation] the cluster lock did not answer, so it is not known whether another server still runs the pulls and purges '
                + `that read running in ${SYNC_RUN_OBJECT}. They are left as they are and judged again in ${seconds} s. `
                + "The lock's failure is in this record's meta.",
                describeThrownForLog(unanswered),
            );
        }
        if (left.length > 0 && !this.stopped) {
            this.recheck = setTimeout(() => {
                this.close(left).catch((err: unknown) => {
                    this.logger.warn(
                        '[Automation] the runs a stopped server may have left running could not be judged again: they keep reading '
                        + `running in ${SYNC_RUN_OBJECT} until the next boot. The failure is in this record's meta.`,
                        describeThrownForLog(err),
                    );
                });
            }, seconds * 1000);
            (this.recheck as { unref?: () => void }).unref?.();
        }
        return ended.length;
    }

    /** The server stops: judge nothing more. */
    stop(): void {
        this.stopped = true;
        clearTimeout(this.recheck);
    }
}
