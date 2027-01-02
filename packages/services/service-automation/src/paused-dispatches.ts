// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The dispatch claim of a run that pauses, from its first pause until it ends.
 *
 * A time trigger claims a key, starts the run and records how it ended. A run
 * that pauses has not ended, and the trigger is gone by the time it does: a
 * person, a timer or another server lets it go on. So the engine keeps the
 * claim of such a run itself:
 *
 * - Before the run's first pause is stored, its claims say `waiting` and name
 *   the run ({@link PausedDispatches.parking}). Written first, because a stored
 *   pause can be answered at once, on any server.
 * - The keys travel on the run's own context ({@link DISPATCH_CONTEXT_KEY}),
 *   which every suspension carries to the store and back. Every record of the
 *   run passes `RunModule#recordLog`, so the end is written from there, however
 *   the run ended, and an operator's restore of a failed run says `waiting`
 *   again ({@link PausedDispatches.noteRunLogged}).
 * - A claim names the run while it waits, and after a failure until a job run
 *   has named that failure ({@link PausedDispatches.takeFailures}).
 *
 * A write can be lost: the process stops between two of them, the ledger is
 * out, or an older server ends the run. So a claim that names a run is checked
 * against the run where it is read ({@link PausedDispatches.resolve}), and all
 * of them are before the first failures are taken, and then once an hour.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import { isTerminalRunStatus, type SuspendedRun } from './engine-resume.js';
import type { ExecutionLogEntry } from './engine-run-log.js';
import type {
    FlowDispatchClaim,
    FlowDispatchOutcome,
    PausedDispatchFailure,
    PausedRunState,
} from './engine-dispatch-store.js';

/** The context key a paused run's claim keys ride on. Engine-owned, like `$rootRun`. */
const DISPATCH_CONTEXT_KEY = '$dispatch';

/** The claims a dispatch was made under. They name their run: a called run's context starts as a copy of its caller's. */
interface DispatchStamp {
    runId: string;
    keys: string[];
}

function claimKeysOf(context: unknown, runId: string): string[] {
    const stamp = (context as Record<string, unknown> | null | undefined)?.[DISPATCH_CONTEXT_KEY] as DispatchStamp | undefined;
    return stamp?.runId === runId && Array.isArray(stamp.keys) ? stamp.keys : [];
}

/** What a claim holds of the run behind it. */
type ClaimState = Pick<FlowDispatchClaim, 'outcome' | 'runId'>;

/**
 * What a claim becomes when the paused run `runId` reaches `state`, or `null`
 * when nothing changes.
 *
 * `succeeded` stays, as in `isSettleAllowed`: a run that a forced replay
 * started in a delivered window changes only the run the claim names. And only
 * the run a claim names changes it, or any run while it has no outcome.
 */
export function pausedRunChange(claim: ClaimState, state: PausedRunState, runId: string): ClaimState | null {
    const named = claim.runId === runId;
    if (state === 'waiting') {
        if (claim.outcome === 'succeeded') return named ? null : { outcome: 'succeeded', runId };
        return named && claim.outcome === 'waiting' ? null : { outcome: 'waiting', runId };
    }
    if (claim.runId && !named) return null;
    if (state === 'succeeded') return claim.outcome === 'succeeded' && !named ? null : { outcome: 'succeeded', runId: null };
    if (claim.outcome === 'waiting' || claim.outcome === null) return { outcome: 'failed', runId };
    return null;
}

/** Where a run stands: `lost` when nothing knows it any more, `unsure` when that may not be so. */
type RunState = PausedRunState | 'lost' | 'unsure';

/** What a claim becomes once nothing is owed to the run it names: its failure was named, or it is gone. */
export function releasedClaim(claim: ClaimState, runId: string): ClaimState | null {
    if (claim.runId !== runId) return null;
    return { outcome: claim.outcome === 'waiting' ? null : claim.outcome, runId: null };
}

/**
 * How long nothing must know a run, at the first reading and again at a later
 * one, before it is taken for lost. Between two of its pauses a run has no
 * stored row, and where the servers share no cluster driver only the one that
 * goes on with it knows it; and a claim is written before its pause is.
 */
const LOST_AFTER_MS = 60_000;

/** How often every waiting claim is checked against its run, for the ends whose write was lost. */
const REVIEW_EVERY_MS = 3_600_000;

/** What {@link PausedDispatches} asks of the engine. The ledger calls answer for both the persisted one and its fallback. */
export interface PausedDispatchesHost {
    /** Whether the ledger in use can say that a run waits. */
    recordsPauses(): boolean;
    claim(key: string): Promise<boolean>;
    settlePausedRun(key: string, state: PausedRunState, runId: string): Promise<void>;
    releasePausedRun(key: string, runId: string): Promise<void>;
    readClaim(key: string): Promise<FlowDispatchClaim | null>;
    /** The claims that name a run, the waiting ones or the others, of `keyPrefixes` or of every key. Throws when they cannot be read. */
    readPausedClaims(which: 'waiting' | 'ended', keyPrefixes?: readonly string[]): Promise<FlowDispatchClaim[]>;
    /** Which of `runIds` are parked. Throws when that cannot be read. */
    parkedRuns(runIds: readonly string[]): Promise<ReadonlySet<string>>;
    /** The run's status, or `undefined` when nothing knows the run. Throws when it cannot be read. */
    runStatus(runId: string): Promise<string | undefined>;
    /** Say that what the claims hold of their runs could not be checked. */
    reportUnread(err: unknown): void;
}

export class PausedDispatches {
    /** The claim keys a trigger handed over with the context it starts a run with. */
    private readonly keysByContext = new WeakMap<object, readonly string[]>();
    /** The same, by run, until its first pause or its end. A retry is a run of its own. */
    private readonly keysByRun = new Map<string, readonly string[]>();
    /** The last write for each run, so that two of one process land in order. */
    private readonly writes = new Map<string, Promise<void>>();
    /** The runs that nothing knew when they were last looked for, and since when. */
    private readonly unknownSince = new Map<string, number>();
    /** When every waiting claim was last checked against its run. */
    private reviewedAt = -Infinity;

    constructor(private readonly host: PausedDispatchesHost) {}

    /** A trigger starts a run with `context`, which it claimed `keys` for. Answers whether a pause will be recorded. */
    dispatching(context: AutomationContext, keys: readonly string[]): boolean {
        if (keys.length === 0 || !this.host.recordsPauses()) return false;
        this.keysByContext.set(context, keys);
        return true;
    }

    /** The run `runId` was started for `context`. */
    runStarted(context: AutomationContext | undefined, runId: string): void {
        const keys = context && this.keysByContext.get(context);
        if (keys) this.keysByRun.set(runId, keys);
    }

    /** `run` is about to store its first pause: its claims say that it waits, and the answer is the run to store. */
    async parking(run: SuspendedRun): Promise<SuspendedRun> {
        const keys = this.keysByRun.get(run.runId);
        if (!keys) return run;
        this.keysByRun.delete(run.runId);
        for (const key of keys) await this.host.settlePausedRun(key, 'waiting', run.runId);
        const stamp: DispatchStamp = { runId: run.runId, keys: [...keys] };
        return { ...run, context: { ...run.context, [DISPATCH_CONTEXT_KEY]: stamp } as AutomationContext };
    }

    /** A record of a run: what its claims say follows, in the background. Never throws. */
    noteRunLogged(entry: Pick<ExecutionLogEntry, 'id' | 'status'>, context: AutomationContext | undefined): void {
        this.keysByRun.delete(entry.id);
        const keys = claimKeysOf(context, entry.id);
        const state = entry.status === 'paused' ? 'waiting' : outcomeOf(entry.status);
        if (keys.length === 0 || !state) return;
        const write = (this.writes.get(entry.id) ?? Promise.resolve())
            .then(() => this.record(keys, state, entry.id))
            .catch((err) => this.host.reportUnread(err))
            .finally(() => { if (this.writes.get(entry.id) === write) this.writes.delete(entry.id); });
        this.writes.set(entry.id, write);
    }

    private async record(keys: readonly string[], state: PausedRunState, runId: string): Promise<void> {
        for (const key of keys) {
            // The ledger keeps a row for 30 days, and a run may wait longer. Its
            // failure is still to be named, so the row is made again.
            if (state === 'failed' && !(await this.host.readClaim(key))) await this.host.claim(key);
            await this.host.settlePausedRun(key, state, runId);
        }
    }

    /**
     * The claims as their runs are now. A claim that names a run which still
     * waits, or is going on after its pause, reads `waiting`; one whose run has
     * ended is settled; one whose run nothing knows any more has no outcome,
     * as after a run that was cut off. Where the runs cannot be read, or it is
     * not sure yet that one is lost, a claim reads as it is stored.
     */
    async resolve(claims: readonly FlowDispatchClaim[]): Promise<FlowDispatchClaim[]> {
        const open = claims.filter((claim) => claim.runId && claim.outcome !== 'failed');
        if (open.length === 0) return [...claims];
        let states: Map<string, RunState>;
        try {
            states = await this.statesOf([...new Set(open.map((claim) => claim.runId!))]);
        } catch (err) {
            this.host.reportUnread(err);
            return [...claims];
        }
        const answered: FlowDispatchClaim[] = [];
        for (const claim of claims) {
            const state = claim.runId && claim.outcome !== 'failed' ? states.get(claim.runId) : undefined;
            if (!state) answered.push(claim);
            else answered.push({ ...claim, ...(await this.resolveOne(claim, claim.runId!, state)) });
        }
        return answered;
    }

    private async resolveOne(claim: FlowDispatchClaim, runId: string, state: RunState): Promise<ClaimState> {
        // Kept in this process alone, which knows its own runs.
        if (state === 'unsure' || (state === 'lost' && !claim.settledAt)) return claim;
        if (state === 'waiting') return { outcome: 'waiting', runId };
        if (state !== 'lost') {
            await this.host.settlePausedRun(claim.key, state, runId);
            return pausedRunChange(claim, state, runId) ?? claim;
        }
        await this.host.releasePausedRun(claim.key, runId);
        return releasedClaim(claim, runId) ?? claim;
    }

    private async statesOf(runIds: readonly string[]): Promise<Map<string, RunState>> {
        const parked = await this.host.parkedRuns(runIds);
        const states = new Map<string, RunState>();
        for (const runId of runIds) {
            const status = parked.has(runId) ? undefined : await this.host.runStatus(runId);
            let state: RunState | undefined = parked.has(runId) || status === 'running' ? 'waiting' : outcomeOf(status);
            // It may have been between two pauses at the first look, and wait again.
            if (!state && (await this.host.parkedRuns([runId])).has(runId)) state = 'waiting';
            if (state) this.unknownSince.delete(runId);
            // `paused` with no pause is this process's own old record: another one goes on with the run.
            states.set(runId, state ?? (status === undefined && this.isLost(runId) ? 'lost' : 'unsure'));
        }
        return states;
    }

    /** Nothing knows `runId` at this reading: whether that was so at an earlier one too, {@link LOST_AFTER_MS} ago or longer. */
    private isLost(runId: string): boolean {
        const since = this.unknownSince.get(runId);
        if (since === undefined) this.unknownSince.set(runId, Date.now());
        if (since === undefined || Date.now() - since < LOST_AFTER_MS) return false;
        this.unknownSince.delete(runId);
        return true;
    }

    /**
     * The runs that failed after a pause, whose claim key `isOwn` accepts, and
     * that no job run has named yet. Each is answered once: its claim names it
     * no longer. Empty when they cannot be read; the next call finds them.
     * `keyPrefixes` are what such a key can begin with: only those are read.
     */
    async takeFailures(isOwn: (key: string) => boolean, keyPrefixes: readonly string[]): Promise<PausedDispatchFailure[]> {
        const failures = new Map<string, PausedDispatchFailure>();
        try {
            if (Date.now() - this.reviewedAt >= REVIEW_EVERY_MS) {
                await this.resolve(await this.host.readPausedClaims('waiting'));
                this.reviewedAt = Date.now();
            }
            for (const claim of await this.host.readPausedClaims('ended', keyPrefixes)) {
                if (!isOwn(claim.key) || !claim.runId) continue;
                // A delivered claim names a run that a forced replay started: it may still wait.
                const state = claim.outcome === 'failed' ? 'failed' : (await this.statesOf([claim.runId])).get(claim.runId);
                if (state === 'waiting' || state === 'unsure') continue;
                await this.host.releasePausedRun(claim.key, claim.runId);
                if (state === 'failed') failures.set(claim.runId, { key: claim.key, runId: claim.runId });
            }
        } catch (err) {
            this.host.reportUnread(err);
        }
        return [...failures.values()];
    }
}

/**
 * How a run that ended counts for its claim. A run that was refused by its own
 * flow, or cancelled by a person, is done and nobody's failure, as it was
 * before a claim followed its run past a pause.
 */
function outcomeOf(status: string | undefined): FlowDispatchOutcome | undefined {
    if (!isTerminalRunStatus(status)) return undefined;
    return status === 'failed' || status === 'timed_out' ? 'failed' : 'succeeded';
}
