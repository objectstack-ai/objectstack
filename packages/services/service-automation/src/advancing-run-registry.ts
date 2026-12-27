// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40798, ruling 7626593042] The runs an engine is advancing, seen from every
 * process of the deployment.
 *
 * A resume takes the run's pause row out of the shared store (the #14333
 * claim) before it runs the nodes behind the pause, and until the run parks
 * again or ends the store holds no row for it. Since #38708 the process that
 * resumes the run answers `running` for it ({@link AdvancingRuns.get}, the
 * in-process mark). This module carries the same fact to the other processes:
 * while the in-process mark stands, the engine also keeps an entry for the run
 * in the cluster KV (`IKV`, `@objectstack/spec/contracts` cluster-service),
 * with a time-to-live, renewed at a third of it, and withdrawn where the
 * in-process mark is cleared. `getRun` in a process that holds no mark for the
 * run reads the entry ({@link AdvancingRuns.readShared}) and answers `running`
 * while it is live. A process that dies mid-resume stops renewing, and its
 * entry lapses on the store's own clock: no row and no status is written for
 * it, and readers then read the stored rows as before.
 *
 * Shared only when the host attaches a KV ({@link shareAdvancingRuns}): the
 * automation plugin does so for a cluster driver whose state other processes
 * see. With the in-process driver, or no cluster service, nothing is written
 * and the engine behaves as it did.
 *
 * Three orderings the module keeps:
 * - The entry is first written AFTER the claim has taken the pause row (the
 *   resume calls {@link AdvancingRuns.hold} only once its claim won). A write
 *   before the claim could be overwritten by the claim's loser and then
 *   withdrawn with the loser's version. So for the length of one KV write a
 *   reader can see the pause gone and no entry yet; the approvals reconciler
 *   needs two such readings in a row past its age bound to act.
 * - A holder renews and withdraws only the version it wrote (`cas`, `delete`
 *   with `ifVersion`), so it never removes or extends another holder's entry.
 * - A reader ignores an entry its own engine wrote: for those runs the
 *   in-process mark is the authority, and it was already read.
 *
 * `index.ts` re-exports nothing from this module: the engine's public surface
 * is unchanged.
 */

import { randomUUID } from 'node:crypto';
import type { IKV, Logger } from '@objectstack/spec/contracts';
import type { SuspendedRun } from './engine-resume.js';
import type { ExecutionLogEntry } from './engine-run-log.js';
import { buildRunTrigger } from './engine-run-trigger.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';

/** The KV key of a run's entry. */
export const ADVANCING_RUN_KEY_PREFIX = 'automation:advancing-run:';

/** Default time-to-live of an entry, in seconds; renewed at a third of it. */
export const ADVANCING_RUN_TTL_SECONDS = 30;

/** What an entry holds: the fields `getRun` answers for a run another process advances. */
export interface SharedAdvancingRun {
    /** The engine that wrote the entry (one per engine instance, not per node). */
    holder: string;
    flowName: string;
    flowVersion?: number;
    startedAt: string;
    trigger: ExecutionLogEntry['trigger'];
    /**
     * The organization the run's row is stamped with, `null` where it names
     * none: whose members another process may serve the run to meanwhile.
     * Absent where it could not be told, and on an entry an earlier release
     * wrote; such a run is then served to no reader the organization bounds.
     */
    organizationId?: string | null;
}

/** Options of {@link shareAdvancingRuns}. */
export interface ShareAdvancingRunsOptions {
    /** Time-to-live of an entry, in whole seconds (≥ 1). Default {@link ADVANCING_RUN_TTL_SECONDS}. */
    ttlSeconds?: number;
}

interface Holding {
    version: bigint;
    value: SharedAdvancingRun;
    timer?: ReturnType<typeof setInterval>;
    /** Set once the run's mark is cleared: a renewal in flight then withdraws what it wrote. */
    released: boolean;
}

interface Shared {
    kv: IKV;
    ttlSeconds: number;
}

/**
 * The runs one engine is advancing: the in-process mark of #38708, and, when a
 * KV is attached, its shared entry. One per engine, held on its collaborators.
 */
export class AdvancingRuns {
    private readonly local = new Map<string, SuspendedRun>();
    private readonly held = new Map<string, Holding>();
    private shared: Shared | null = null;
    /** Names this engine's entries, so a reader skips its own. */
    readonly holder = randomUUID();

    constructor(private readonly logger: Logger) {}

    /** The pause this process's resume claimed, for a run it is advancing. */
    get(runId: string): SuspendedRun | undefined {
        return this.local.get(runId);
    }

    /** Whether a KV is attached ({@link shareAdvancingRuns}). */
    isShared(): boolean {
        return this.shared !== null;
    }

    /** Attach the KV entries are kept in. */
    share(kv: IKV, options?: ShareAdvancingRunsOptions): void {
        const ttl = Math.floor(options?.ttlSeconds ?? ADVANCING_RUN_TTL_SECONDS);
        this.shared = { kv, ttlSeconds: ttl >= 1 ? ttl : ADVANCING_RUN_TTL_SECONDS };
    }

    /**
     * Mark `runId` as advanced by this process, from the moment its resume's
     * claim took the pause. With a KV attached, also write its entry and renew
     * it until {@link release}. A failed write is logged and the resume goes
     * on: other processes then read the stored rows, as before #40798.
     * `organizationId` is carried on the entry ({@link SharedAdvancingRun.organizationId}).
     */
    async hold(runId: string, run: SuspendedRun, organizationId?: string | null): Promise<void> {
        this.local.set(runId, run);
        const shared = this.shared;
        if (!shared) return;
        const value: SharedAdvancingRun = {
            holder: this.holder,
            flowName: run.flowName,
            ...(run.flowVersion !== undefined ? { flowVersion: run.flowVersion } : {}),
            startedAt: run.startedAt,
            trigger: buildRunTrigger(run.context),
            ...(organizationId !== undefined ? { organizationId } : {}),
        };
        const key = ADVANCING_RUN_KEY_PREFIX + runId;
        let entry;
        try {
            // A plain write: this resume won the claim, so an entry left here
            // by a process that died advancing the same run is stale.
            entry = await shared.kv.set(key, value, { ttl: shared.ttlSeconds });
        } catch (err) {
            this.logger.warn(
                `[Automation] the shared advancing mark of run '${runId}' could not be written — another process reads ` +
                    `this run from the stored rows while it is resumed here (no pause, no newer row yet). The resume goes on. ` +
                    `The KV's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
            return;
        }
        if (!this.local.has(runId)) {
            // Released while the write was in flight: withdraw it at once.
            void this.withdraw(shared.kv, runId, entry.version);
            return;
        }
        const holding: Holding = { version: entry.version, value, released: false };
        const periodMs = Math.max(1, Math.floor((shared.ttlSeconds * 1000) / 3));
        holding.timer = setInterval(() => { void this.renew(shared.kv, runId, holding); }, periodMs);
        (holding.timer as { unref?: () => void }).unref?.();
        this.held.set(runId, holding);
    }

    /**
     * Clear the mark of `runId`: the run parked again or ended, or its resume
     * returned. The shared entry is withdrawn in the background, by the
     * version this engine wrote.
     */
    release(runId: string): void {
        this.local.delete(runId);
        const holding = this.held.get(runId);
        if (!holding) return;
        this.held.delete(runId);
        holding.released = true;
        if (holding.timer) clearInterval(holding.timer);
        if (this.shared) void this.withdraw(this.shared.kv, runId, holding.version);
    }

    /**
     * The live entry another engine keeps for `runId`, or `undefined`. A KV
     * failure throws on a strict read (the caller decides on it, so the
     * failure is its answer); a default read logs it and answers `undefined`.
     */
    async readShared(runId: string, strict?: boolean): Promise<SharedAdvancingRun | undefined> {
        if (!this.shared) return undefined;
        let entry;
        try {
            entry = await this.shared.kv.get<SharedAdvancingRun>(ADVANCING_RUN_KEY_PREFIX + runId);
        } catch (err) {
            this.logger.warn(
                strict
                    ? `[Automation] the shared advancing mark of run '${runId}' could not be read — this strict read throws ` +
                        `the failure to its caller. The KV's failure is in this record's meta.`
                    : `[Automation] the shared advancing mark of run '${runId}' could not be read — this read answers from ` +
                        `the stored rows, so a run another process is resuming reads as those rows say. The KV's failure is ` +
                        `in this record's meta.`,
                describeThrownForLog(err),
            );
            if (strict) throw err;
            return undefined;
        }
        const value = entry?.value;
        if (!value || typeof value !== 'object' || value.holder === this.holder) return undefined;
        if (typeof value.flowName !== 'string' || typeof value.startedAt !== 'string') return undefined;
        return value;
    }

    private async renew(kv: IKV, runId: string, holding: Holding): Promise<void> {
        const shared = this.shared;
        if (!shared || holding.released) return;
        const key = ADVANCING_RUN_KEY_PREFIX + runId;
        try {
            let next = await kv.cas(key, holding.version, holding.value, { ttl: shared.ttlSeconds });
            // Lapsed before this renewal (a late timer): write it anew, only
            // where no other holder's entry stands.
            if (!next) next = await kv.cas(key, 0n, holding.value, { ttl: shared.ttlSeconds });
            if (!next) {
                if (holding.timer) clearInterval(holding.timer);
                this.logger.warn(
                    `[Automation] the shared advancing mark of run '${runId}' is held by another process now — this ` +
                        `process stops renewing it.`,
                );
                return;
            }
            holding.version = next.version;
            if (holding.released) void this.withdraw(kv, runId, next.version);
        } catch (err) {
            this.logger.warn(
                `[Automation] the shared advancing mark of run '${runId}' could not be renewed — it lapses on its own ` +
                    `time-to-live unless a later renewal lands. The KV's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    private async withdraw(kv: IKV, runId: string, version: bigint): Promise<void> {
        try {
            await kv.delete(ADVANCING_RUN_KEY_PREFIX + runId, { ifVersion: version });
        } catch (err) {
            // A version mismatch is another holder's entry, which is not ours
            // to remove; anything else leaves ours to lapse on its own.
            if ((err as { name?: string } | undefined)?.name === 'VersionMismatchError') return;
            this.logger.warn(
                `[Automation] the shared advancing mark of run '${runId}' could not be withdrawn — it lapses on its own ` +
                    `time-to-live. The KV's failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }
}

/** The `getRun` answer for a run another process is advancing, from its entry (no step log: that is the other process's). */
export function sharedAdvancingRunToLogEntry(runId: string, run: SharedAdvancingRun): ExecutionLogEntry {
    return {
        id: runId,
        flowName: run.flowName,
        ...(run.flowVersion !== undefined ? { flowVersion: run.flowVersion } : {}),
        status: 'running',
        startedAt: run.startedAt,
        trigger: run.trigger ?? { type: 'unknown' },
        steps: [],
    };
}

const byEngine = new WeakMap<object, AdvancingRuns>();

/** Record which {@link AdvancingRuns} an engine holds; called by the engine's constructor. */
export function bindAdvancingRuns(engine: object, runs: AdvancingRuns): void {
    byEngine.set(engine, runs);
}

/**
 * Keep `engine`'s advancing marks in `kv` too, so every process that reads the
 * same KV sees them. The automation plugin calls it with the cluster KV of a
 * driver whose state other processes share.
 */
export function shareAdvancingRuns(engine: object, kv: IKV, options?: ShareAdvancingRunsOptions): void {
    const runs = byEngine.get(engine);
    if (!runs) throw new Error('shareAdvancingRuns: not an AutomationEngine');
    runs.share(kv, options);
}
