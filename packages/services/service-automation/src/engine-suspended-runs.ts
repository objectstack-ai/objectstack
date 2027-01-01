// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40550] The suspension store and its rekeying: the runs parked at a node,
 * the durable store behind them, and the runs this process could not hand to
 * that store. {@link SuspendedRunsModule} OWNS that state, one per engine, with
 * every body that reads it and nothing else of the cluster: persisting,
 * loading, evicting and forgetting a parked run, re-filing the runs of a moved
 * flow, and the reads that list or describe what is parked.
 *
 * It was part of `SuspensionModule` (#38905 item 5), which still hosts it:
 * that module builds this one in its constructor, and answers the rest of the
 * engine by delegation. The bodies moved unedited. What they read of another
 * owner (the slot table, the key a moved flow is filed under, the executor
 * release) is handed to the constructor as a getter thunk (a field) or a
 * forwarding arrow (a method), read at call time.
 *
 * `index.ts` re-exports nothing from this module.
 */

import type { Logger, ScreenSpec } from '@objectstack/spec/contracts';
import {
    suspendedRunDelegation,
    suspendedRunOrganization,
    type SuspendedRunDelegation,
    type SuspendedRunOrganization,
} from './run-resume-delegation.js';
import { runDelegatedClientOf, runPersonOf } from './run-parent-delegation.js';
import {
    loadSuspendedRun,
    loadSuspendedRunStrict,
    persistSuspendedRun,
    seatSuspendedRun,
    forgetSuspendedRun,
    evictConsumedSuspension,
} from './run-resume.js';
import { listSuspendedRuns, readSuspendedRuns } from './run-history.js';
import { readRunOrganization, runOrganizationOf } from './run-organization-scope.js';
import { parkedRunsOf } from './subflow-guards.js';
import { flowRunPackage } from './flow-slots.js';
import {
    parksSuspensionIfAbsent,
    takesConsumedSuspension,
    type ConsumedSuspensionTakeOutcome,
} from './suspension-park-if-absent.js';
import { slotKeyedRunStore } from './engine-dispatch.js';
import type { NodeExecutor, SuspensionReleaseReason } from './engine-node-contract.js';
import { holdsKeptResult } from './handed-over-result.js';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import type { RunRecord, SuspendedRun, SuspendedRunStore } from './engine-resume.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';

/** The parked runs of one `AutomationEngine`, and the store behind them. */
export class SuspendedRunsModule {
    /**
     * Runs paused at a node, keyed by runId (ADR-0019). Process-local copy of
     * the pause — mirrored to {@link SuspendedRunsModule.store} when one is configured, so a pause
     * survives a process restart. See {@link SuspendedRun}.
     *
     * [#13617] NOT a read-through cache sitting in front of the store. When a
     * store is configured the STORE is the authority and this map answers only
     * for the runs it never accepted ({@link SuspendedRunsModule.cacheOnlySuspensions}). Reading
     * this map first is what made a multi-replica approval flow re-create every
     * level — the mechanism is in {@link SuspendedRunsModule.loadSuspendedRunStrict}.
     */
    private suspendedRuns = new Map<string, SuspendedRun>();
    /**
     * [#13617] Runs whose durable save FAILED, so {@link SuspendedRunsModule.store} holds no row
     * for them and its "no such run" says nothing about them. These are the
     * only runs {@link SuspendedRunsModule.loadSuspendedRunStrict} will answer out of
     * {@link SuspendedRunsModule.suspendedRuns} while a store is configured — which is what keeps
     * {@link SuspendedRunsModule.persistSuspendedRun}'s documented degradation (a save failure
     * costs cross-restart durability, not in-process resumability) working.
     *
     * Written by {@link SuspendedRunsModule.persistSuspendedRun} — added when a save throws,
     * cleared when one lands — and dropped alongside the cache entry by
     * {@link SuspendedRunsModule.forgetSuspendedRun}, the single choke point every consumption
     * passes through, so it is bounded by the map it qualifies.
     */
    private cacheOnlySuspensions = new Set<string>();
    /**
     * Optional durable backing for {@link SuspendedRunsModule.suspendedRuns}. When set, suspended
     * runs are persisted on suspend and rehydrated on resume after a restart;
     * when absent, behaviour is purely in-memory (the historical default).
     */
    private store?: SuspendedRunStore;

    /**
     * @param store the store the engine was constructed with, wrapped slot-keyed as
     * {@link SuspendedRunsModule.setSuspendedRunStore} wraps one.
     * @param collaborators the engine's holder of its logger, read at call time.
     */
    constructor(
        store: SuspendedRunStore | undefined,
        private readonly collaborators: EngineCollaborators,
        private readonly readFlowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly flowKeyNow: FlowSlotsModule['flowKeyNow'],
        private readonly releaseSuspension: ExtensionsModule['releaseSuspension'],
    ) {
        this.store = store && this.slotKeyedRunStore(store);
    }

    private get logger(): Logger { return this.collaborators.logger; }
    private get flowSlots(): ReturnType<FlowSlotsModule['readFlowSlots']> { return this.readFlowSlots(); }

    /** The attached durable store, as the bodies read it: what the run and dispatch modules read through their thunks. */
    readStore(): SuspendedRunStore | undefined {
        return this.store;
    }

    /** The runs the store never accepted: what the advance claim reads through its thunk. */
    readCacheOnlySuspensions(): ReadonlySet<string> {
        return this.cacheOnlySuspensions;
    }

    /**
     * A slot move (ADR-0150 D8, #31696) re-files every run parked under
     * `from` to `to`, the key its flow is filed under now. The store needs
     * nothing: it keys records by `(flow name, flow package)`, which the move
     * does not change (./flow-slot-run-store.ts).
     */
    rekeyFlow(from: string, to: string): void {
        for (const [runId, run] of this.suspendedRuns) {
            if (run.flowName === from) this.suspendedRuns.set(runId, { ...run, flowName: to });
        }
    }

    /**
     * Persist a suspended run to the in-memory cache and (best-effort) the
     * durable store. A store failure does not fail the run — the in-memory copy
     * still allows in-process resume; only cross-restart durability is lost.
     *
     * Logged at ERROR, not warn: a durable pause that silently stayed
     * in-memory is data-loss-in-waiting. #4420 was exactly this — a store
     * pointed at a table that was never created, every save failing into a warn
     * nobody read, and every in-flight approval zombified by the next restart.
     */
    persistSuspendedRun(run: SuspendedRun): Promise<void> {
        run = this.filedSuspension(run);
        // The body lives in ./run-resume.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof persistSuspendedRun> = {
            suspendedRuns: this.suspendedRuns,
            get store() { return readStore(); },
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            logger: this.logger,
        };
        return persistSuspendedRun.call(host, run);
    }

    /**
     * The pause `run` is filed as now, by {@link SuspendedRunsModule.persistSuspendedRun} and
     * {@link SuspendedRunsModule.parkSuspendedRunIfAbsent} alike, before either writes it.
     */
    private filedSuspension(run: SuspendedRun): SuspendedRun {
        // [ADR-0150 D8 row R8, #31696] The run names the package whose flow
        // it runs, as stamped when it started, whatever key its slot is filed
        // under by the time it pauses.
        if (run.flowPackage === undefined) {
            const flowPackage = flowRunPackage(run.context);
            if (flowPackage !== undefined) run = { ...run, flowPackage };
        }
        const filed = this.flowKeyNow(run.flowName);
        if (filed !== run.flowName) run = { ...run, flowName: filed };
        return run;
    }

    /**
     * [#43798] Park `run` only if the store holds no pause for it yet
     * (./suspension-park-if-absent.ts): the write a consumed-suspension
     * restore re-arms through, so that of two processes restoring one run the
     * store decides which one did.
     *
     * Answers the store's outcome, or `undefined` when the store cannot park
     * only-if-absent, which leaves the re-arm to
     * {@link SuspendedRunsModule.persistSuspendedRun}. `'parked'` does here
     * what `persistSuspendedRun` does around a save that lands — the run is
     * filed as now before the write, seated in this engine's map
     * (`seatSuspendedRun`) and no longer cache-only — and makes no second
     * store write. It seats after the store answers, not before as
     * `persistSuspendedRun` does: `'present'` means this engine holds no pause
     * of the run, and so seats nothing. A store failure is thrown as it came,
     * with nothing changed here.
     *
     * `from` is the run's history row, given when it holds the pause being put
     * back: the store then takes it off that row in the same decision, and
     * answers `'superseded'` when it was not there to take. `undefined` again
     * means that the store cannot, and nothing was written.
     */
    async parkSuspendedRunIfAbsent(
        run: SuspendedRun,
        from?: RunRecord,
    ): Promise<Exclude<ConsumedSuspensionTakeOutcome, 'unsupported'> | undefined> {
        const store = this.store;
        run = this.filedSuspension(run);
        let outcome: ConsumedSuspensionTakeOutcome;
        if (from !== undefined) {
            if (!takesConsumedSuspension(store)) return undefined;
            outcome = await store.takeConsumed(run, from);
            if (outcome === 'unsupported') return undefined;
        } else {
            if (!parksSuspensionIfAbsent(store)) return undefined;
            outcome = await store.parkIfAbsent(run);
        }
        if (outcome === 'parked') {
            seatSuspendedRun.call({ suspendedRuns: this.suspendedRuns }, run);
            this.cacheOnlySuspensions.delete(run.runId);
        }
        return outcome;
    }

    /** The body of `AutomationEngine#hasSuspendedRun`; the method's docblock there is its contract. */
    async hasSuspendedRun(runId: string): Promise<boolean> {
        return (await this.loadSuspendedRunStrict(runId)) !== null;
    }

    /**
     * [ADR-0090 D10] The body of `AutomationEngine#suspendedRunDelegation`:
     * the delegation the suspension behind `runId` carries, `{}` when it
     * carries none, `null` when no run is suspended under that id, read for
     * the doors that resume a run on a caller's request (a delegated agent
     * resumes only a run that carries its own delegation). Reads the store
     * strictly, as {@link SuspendedRunsModule.hasSuspendedRun} does: an outage throws. See
     * ./run-resume-delegation.ts.
     */
    async suspendedRunDelegation(runId: string): Promise<SuspendedRunDelegation | null> {
        return suspendedRunDelegation((id) => this.loadSuspendedRunStrict(id), runId);
    }

    /**
     * [ADR-0093 D8.1] The body of `AutomationEngine#suspendedRunOrganization`:
     * the organization the suspension behind `runId` belongs to, as the
     * attached store stamps it (the acting tenant with no store, or one that
     * stamps none), `null` when no run is suspended under that id. Read for
     * the doors that continue a run on a caller's request. Reads the store
     * strictly: an outage throws. See ./run-resume-delegation.ts.
     */
    async suspendedRunOrganization(runId: string): Promise<SuspendedRunOrganization | null> {
        return suspendedRunOrganization((id) => this.loadSuspendedRunStrict(id), (run) => runOrganizationOf(this.store, run), runId);
    }

    /** The organization `run`'s row is stamped with, `undefined` where it cannot be told: `readRunOrganization`. */
    readRunOrganization(run: SuspendedRun): string | null | undefined {
        return readRunOrganization(this.store, run);
    }

    /** The body of `AutomationEngine#suspendedMapParentOf`; the method's docblock there is its contract. */
    async suspendedMapParentOf(
        itemRunId: string,
    ): Promise<{ runId: string; flowName: string; nodeId: string; correlation?: string } | undefined> {
        const item = await this.loadSuspendedRunStrict(itemRunId);
        const ctx = item?.context as Record<string, unknown> | undefined;
        const parentRunId = ctx?.$parentRunId;
        const mapNode = ctx?.$parentMapNode;
        if (typeof parentRunId !== 'string' || !parentRunId) return undefined;
        const parent = await this.loadSuspendedRunStrict(parentRunId);
        if (!parent || parent.nodeId !== mapNode || parent.correlation !== `map:${itemRunId}`) return undefined;
        return { runId: parent.runId, flowName: parent.flowName, nodeId: parent.nodeId, correlation: parent.correlation };
    }

    /** The body of `AutomationEngine#suspensionOf`; the method's docblock there is its contract. */
    async suspensionOf(
        runId: string,
    ): Promise<{ runId: string; flowName: string; nodeId: string; correlation?: string; parentRunId?: string; person?: string; clientId?: string; impersonatedBy?: string } | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        // Rule: an agent never moves another person's run. The parent a nested run wakes,
        // the person the run belongs to, and the agent client it acts through when it runs as its
        // person's delegation, for the approvals doors that judge that rule; and the
        // administrator the run's own context names as impersonating its user, which a
        // wake as the run's own person keeps.
        const parentRunId = (run.context as Record<string, unknown> | undefined)?.$parentRunId;
        const person = runPersonOf(run.context);
        const clientId = runDelegatedClientOf(run.context);
        const stamp = (run.context as Record<string, unknown> | undefined)?.impersonatedBy;
        const impersonatedBy = typeof stamp === 'string' && stamp.trim() !== '' ? stamp.trim() : undefined;
        return {
            runId: run.runId, flowName: run.flowName, nodeId: run.nodeId, correlation: run.correlation,
            ...(typeof parentRunId === 'string' && parentRunId !== '' ? { parentRunId } : {}),
            ...(person ? { person } : {}),
            ...(clientId ? { clientId } : {}),
            ...(impersonatedBy ? { impersonatedBy } : {}),
        };
    }

    /**
     * The body of `AutomationEngine#getSuspendedScreen`; the method's docblock
     * there is its contract, and this is the contract of `options.strict`
     * ([#43185], as `getRun` takes it): a store that cannot be read, for this
     * run's row or a called run's, throws `STORE_UNAVAILABLE` (`status` 503, the
     * store's failure as `cause`), so a resume door that reads an answer against
     * the screen never takes an unread pause for one with no screen.
     */
    async getSuspendedScreen(runId: string, options?: { strict?: boolean }): Promise<ScreenSpec | null> {
        const run = await this.awaitedPauseOf(runId, options);
        // It holds the result of the run whose form that was, and reads no form again.
        return !run || holdsKeptResult(run) ? null : run.screen ?? null;
    }

    /**
     * The body of `AutomationEngine#isSuspendedRunReadyToContinue`:
     * `IAutomationService`'s member is its contract. Reads the store strictly,
     * as `getSuspendedScreen` does with `strict`.
     */
    async isSuspendedRunReadyToContinue(runId: string, screenNodeId?: string, screenVisitId?: string): Promise<boolean> {
        const run = await this.awaitedPauseOf(runId, { strict: true });
        if (run === null || !holdsKeptResult(run)) return false;
        // The screen on its row is the one the call first paused at.
        const { screen } = run;
        if (screenNodeId !== undefined && screen?.nodeId !== screenNodeId) return false;
        // A row stored before a showing had an id cannot tell it, and is judged by the node id.
        return screenVisitId === undefined || (screen !== undefined && (screen.visitId ?? screenVisitId) === screenVisitId);
    }

    /**
     * The pause a caller of `runId` meets: the run's own, or, where it waits
     * for a run it called, the one THAT run is at, and so on down the calls.
     */
    private async awaitedPauseOf(runId: string, options?: { strict?: boolean }): Promise<SuspendedRun | null> {
        const load = async (id: string): Promise<SuspendedRun | null> => {
            if (!options?.strict) return this.loadSuspendedRun(id);
            try {
                return await this.loadSuspendedRunStrict(id);
            } catch (err) {
                this.logger.error(
                    `[automation] suspended run '${id}' could not be read from the store, so the screen run '${runId}' ` +
                        `waits on is unknown; the caller was told STORE_UNAVAILABLE and the run is left as it is. The ` +
                        `store's own failure is in this record's meta.`,
                    undefined,
                    describeThrownForLog(err),
                );
                // The resume's own code for this outage (`resumeInternal`), thrown.
                throw Object.assign(
                    new Error(`The screen run '${runId}' waits on could not be read. Retry once the store is available.`),
                    { code: 'STORE_UNAVAILABLE', status: 503, cause: err },
                );
            }
        };
        let run = await load(runId);
        // A run that waits for a run it called shows what THAT run waits on,
        // read from its own pause: the screen on this row is the one the call
        // first paused at.
        for (const seen = new Set<string>(); run?.correlation?.startsWith('subflow:') && !seen.has(run.runId); ) {
            seen.add(run.runId);
            const called: SuspendedRun | null = await load(run.correlation.slice('subflow:'.length));
            if (!called) break;
            run = called;
        }
        return run;
    }

    /** `AutomationEngine#setSuspendedRunStore`; the method's docblock there is its contract. */
    setSuspendedRunStore(store: SuspendedRunStore): void {
        this.store = this.slotKeyedRunStore(store);
    }

    /**
     * [ADR-0150 D8 row R8, #31696] The attached store as the engine reads and
     * writes it: records keyed by slot key here, by `(flow name, flow
     * package)` in the store — see ./flow-slot-run-store.ts.
     */
    private slotKeyedRunStore(store: SuspendedRunStore): SuspendedRunStore {
        return slotKeyedRunStore(store, () => this.flowSlots);
    }

    /**
     * Drop a suspended run from the in-memory cache and (best-effort) the
     * durable store. Called once the run is claimed for resume or reaches a
     * terminal state.
     *
     * This is the ONE choke point through which every consumption of a
     * suspension passes (resume, terminal failure, cancel), which is why it —
     * and not any individual caller — notifies the paused node's executor that
     * its pause is over ({@link NodeExecutor.onSuspensionReleased}, #5512). It
     * therefore takes the whole {@link SuspendedRun}: the notification needs the
     * node and the correlation the executor minted, not just the id.
     *
     * A durable-store `delete` failure does NOT fail the consumption — the run
     * has already left the node — but it is reported at `error`, not `warn`
     * (#4632/#6299): the cache entry is gone while the row survives, so the run
     * reads as terminal now and as still-suspended after a restart. See the
     * catch below for the full verdict.
     */
    forgetSuspendedRun(
        run: SuspendedRun,
        reason: SuspensionReleaseReason,
        /**
         * [#14333] Set only by the resume path, and only when
         * `ResumeAdmissionModule#claimAdvance` has ALREADY removed the durable row as its
         * compare-and-set. The unconditional delete below would then be a
         * second round-trip that can only re-delete what is gone — while the
         * rest of this choke point (the cache entry, the cache-only
         * qualifier, and the executor's release notification) is still owed
         * exactly once. Nothing else may pass it: for every other consumption
         * the durable row is still there and this method is what removes it.
         */
        durableRecordAlreadyConsumed = false,
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof forgetSuspendedRun> = {
            suspendedRuns: this.suspendedRuns,
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            get store() { return readStore(); },
            logger: this.logger,
            releaseSuspension: (...a) => this.releaseSuspension(...a),
        };
        return forgetSuspendedRun.call(host, run, reason, durableRecordAlreadyConsumed);
    }

    /**
     * [#15832] Drop a map entry for a run this process has a store-authoritative
     * per-id "no row" answer for — a run parked HERE and consumed by another
     * replica.
     *
     * ## Why this exists at all, and why not on the `'lost'` branch
     *
     * {@link SuspendedRunsModule.forgetSuspendedRun} is the one eviction site, and it runs in
     * whichever process CONSUMES the suspension. Put two replicas over one
     * store and the parking process is routinely not that one: A parks a run
     * and B resumes it, so A's entry is never removed by anything. The card
     * that found this located the leak on `resumeInternal`'s `'lost'` branch,
     * which returns before that choke point — but the NO-RACE shape leaks
     * identically (A parks, only B ever resumes, A never attempts a claim and
     * there is no `'lost'` at all), so an eviction hung on `'lost'` alone would
     * leave the ordinary multi-replica deployment untouched.
     *
     * The retained snapshot is not only memory. Two readers hand it back:
     * {@link SuspendedRunsModule.listSuspendedRuns} — synchronous, cache-only, and the one listing
     * on the `AutomationService` spec contract — and
     * {@link SuspendedRunsModule.listSuspendedRunsDurable}, which deliberately appends map entries
     * the durable list lacks. After the other replica COMPLETES the run both
     * report a phantom: a finished run listed as suspended, whose
     * {@link SuspendedRunsModule.getSuspendedScreen} answers `null`, so a consumer that lists and
     * then opens gets an entry it cannot act on.
     *
     * ## What this does NOT do
     *
     * ⛔ It does not touch the cache-only listing's contract. The spec says
     * `listSuspendedRuns()` lists "the currently suspended (paused) runs
     * awaiting a resume"; this engine's own docblock adds only that it may
     * OMIT runs (those parked in a previous process lifetime) because it reads
     * the cache alone. Removing an entry therefore moves nothing: under-
     * reporting is already inside that declared latitude, and over-reporting
     * was never inside the promise. Nothing here makes either listing
     * store-backed.
     *
     * ⛔ It does not notify the paused node's executor
     * ({@link NodeExecutor.onSuspensionReleased}). That notification belongs to
     * {@link SuspendedRunsModule.forgetSuspendedRun} because it is the choke point every
     * CONSUMPTION passes through, and an eviction is not a consumption — this
     * process consumed nothing, the replica that did fired its own. Firing one
     * here would tear down a pause twice, once per replica.
     *
     * ## The two guards, and why each is load-bearing
     *
     *  - **no store** — the map IS the authority (`loadSuspendedRunStrict`
     *    returns from it directly), so there is no second reader to be wrong
     *    about and nothing may be dropped.
     *  - **{@link SuspendedRunsModule.cacheOnlySuspensions}** — a run whose durable save failed was
     *    never handed to the store, so the store's "no row" is SILENCE about it
     *    rather than an answer (#13617). Evicting on that would convert
     *    {@link SuspendedRunsModule.persistSuspendedRun}'s documented degradation — a failed save
     *    costs cross-restart durability, not in-process resumability — into a
     *    run that vanishes from its own process.
     *
     * [#16129] Neither guard covers the MID-PARK WINDOW: `persistSuspendedRun`
     * writes its map entry BEFORE it awaits the durable save, so an entry can be
     * live here while the store legitimately has no row for it and the
     * cache-only qualifier is not yet set. Evicting it is bounded -- the run
     * stays resumable through the store-first strict load and only the
     * cache-only listing under-reports -- and
     * `suspended-run-mid-park-eviction-window.test.ts` pins that window.
     *
     * [#16151] The one COMPOUND case that escaped those bounds -- an eviction
     * here, and then that same save FAILING, leaving the run with neither a
     * durable row nor a map entry -- no longer does: `persistSuspendedRun`'s
     * catch re-seats the entry alongside the cache-only marking, so guard 2
     * above has something to guard again. The same pin file carries it, now at
     * the intended outcome rather than at the measured loss.
     *
     * A store read that THROWS must never reach here: an outage means the
     * run's existence is UNKNOWN, not "gone". Every caller below is on a path
     * where the store answered.
     */
    evictConsumedSuspension(runId: string): void {
        // The body lives in ./run-resume.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof evictConsumedSuspension> = {
            get store() { return readStore(); },
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            suspendedRuns: this.suspendedRuns,
        };
        evictConsumedSuspension.call(host, runId);
    }

    /**
     * [ADR-0126 §7.3] The runs each of `flowNames` holds PARKED — suspended
     * and resumable — read from BOTH run stores: this process's hot cache and
     * the durable {@link SuspendedRunStore}, including a run a previous
     * process parked that this one has never loaded.
     *
     * The ONE answer the disable direction of the subflow guard takes, for its
     * verdict and for its refusal text alike
     * (`EnablementModule#refuseUnderReachingCallers`), so the runs a refusal names
     * are exactly the runs that made it refuse.
     *
     * Read through {@link SuspendedRunsModule.readSuspendedRuns}, the same merge
     * {@link SuspendedRunsModule.listSuspendedRunsDurable} serves, with one difference: an
     * enumeration that FAILS throws here instead of degrading to the cache.
     * The listing is an operability read and says so in a warning; this
     * answer decides a write, and "the store could not say" is not "no parked
     * run" — read as one, it would let a disable land under a run a previous
     * process parked, the exact mid-run failure §7.3 refuses.
     *
     * [#20725] And it asks for THESE flows' runs, every one of them, rather
     * than reading the deployment-wide listing: that listing is one capped page
     * of paused rows, and a guard deciding on a caller's absence from it would
     * accept a disable whenever the caller's run fell past the page.
     *
     * A run that has ENDED — completed, failed, refused, cancelled — is not in
     * either store, so it never counts.
     */
    parkedRunsOf(flowNames: ReadonlySet<string>): Promise<Map<string, string[]>> {
        // The body lives in ./subflow-guards.ts (#25222).
        const host: ThisParameterType<typeof parkedRunsOf> = {
            readSuspendedRuns: (...a) => this.readSuspendedRuns(...a),
        };
        return parkedRunsOf.call(host, flowNames);
    }

    /** Read a suspended run from the hot cache, falling back to the durable
     *  store. Read-only — never consumes the suspension.
     *
     *  Degrading form: a store read failure becomes `null`, i.e. "no such run".
     *  Correct for the incidental readers (a gate lookup, a screen fetch) that
     *  only need a best-effort answer. NOT correct for `SuspensionModule#resumeInternal`,
     *  which must tell a dead run from an unreachable store — it uses
     *  {@link SuspendedRunsModule.loadSuspendedRunStrict}. */
    loadSuspendedRun(runId: string): Promise<SuspendedRun | null> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof loadSuspendedRun> = {
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
        };
        return loadSuspendedRun.call(host, runId);
    }

    /** {@link SuspendedRunsModule.loadSuspendedRun} without the degradation: a store read failure
     *  THROWS instead of reading as "no such run". So does a failed read of the
     *  history of a run held in memory only: such a run is served only when its
     *  history can be read and does not say that it has ended.
     *
     *  [#13617] STORE-AUTHORITATIVE. When a {@link SuspendedRunStore} is
     *  configured, the store answers and {@link SuspendedRunsModule.suspendedRuns} answers only for
     *  a run the store never accepted ({@link SuspendedRunsModule.cacheOnlySuspensions}). It used
     *  to be the other way round — this process's map first, the store only on
     *  a miss — which is a correct read for exactly one deployment shape: a
     *  single process. Put several replicas behind a load balancer over one
     *  database and that map is a per-replica snapshot of the node a run was
     *  parked at THE LAST TIME THIS REPLICA TOUCHED IT, and nothing invalidates
     *  it, because there is no invalidation channel to it at all.
     *
     *  The measured shape, a multi-level approval flow: replica A parks the run
     *  at `lv1` and keeps it in its map. The `lv1` decision round-robins to
     *  replica B, which advances the run to `lv2` in the store and in B's map;
     *  A's map still says `lv1`. The `lv2` decision lands back on A, which read
     *  its own map, resumed from `lv1`, and traversed to `lv2` a SECOND time —
     *  the same level re-created as a fresh pending request tens of
     *  milliseconds after the first one completed, so one approver approves
     *  every level twice. Land the same one-beat-stale read on the FINAL level
     *  and the run rolls back to the previous one instead of terminating. A
     *  single replica shows zero duplicates because there is one map and it is
     *  never behind.
     *
     *  Both callers that must not be wrong funnel through here: `resumeInternal`
     *  (which node does this resume continue from) and {@link SuspendedRunsModule.hasSuspendedRun}
     *  (the approvals pre-flight that decides whether to record a decision at
     *  all), so one seam settles both.
     *
     *  ⛔ NOT a re-ordering of the resume path. The suspension is still consumed
     *  before `traverseNext` and {@link SuspendedRunsModule.forgetSuspendedRun} is untouched —
     *  the #13937 shape-4 ruling (maintainer 2026-09-01) keeps that order, for
     *  exactly-once across a crash. This changes only WHICH suspension is
     *  read, never when it is consumed.
     *
     *  A run read out of {@link SuspendedRunsModule.suspendedRuns} (no store, or a run the store
     *  never accepted) is handed out as a store hands a row: the same record
     *  with its own copy of `variables`. So a resume that writes into its
     *  values changes neither the held pause nor a value the parked run
     *  shares (the trigger's record, the paused log entry). */
    loadSuspendedRunStrict(runId: string): Promise<SuspendedRun | null> {
        return this.readParked(runId);
    }

    /** {@link SuspendedRunsModule.loadSuspendedRunStrict}'s read. `answered` is the store's own answer for this
     *  run where the caller already has it (`null`: it holds no such run); absent, the store is asked. */
    private readParked(runId: string, answered?: SuspendedRun | null): Promise<SuspendedRun | null> {
        // The body lives in ./run-resume.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof loadSuspendedRunStrict> = {
            get store() { return readStore(); },
            suspendedRuns: this.suspendedRuns,
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            logger: this.logger,
        };
        return loadSuspendedRunStrict.call(host, runId, answered);
    }

    /**
     * [#43126] {@link SuspendedRunsModule.loadSuspendedRunStrict} for many runs,
     * the durable store asked once ({@link SuspendedRunStore.loadMany}): the
     * runs parked under these ids, and no entry for an id none is parked under.
     * A store without the batch read is asked run by run. THROWS when the store
     * cannot be read.
     */
    async loadSuspendedRunsStrict(runIds: readonly string[]): Promise<Map<string, SuspendedRun>> {
        const ids = [...new Set(runIds)];
        const store = this.store;
        const answered = typeof store?.loadMany === 'function'
            ? new Map((await store.loadMany(ids)).map((run) => [run.runId, run]))
            : undefined;
        const parked = new Map<string, SuspendedRun>();
        for (const id of ids) {
            const run = await this.readParked(id, answered && (answered.get(id) ?? null));
            if (run) parked.set(id, run);
        }
        return parked;
    }

    /** `AutomationEngine#listSuspendedRuns`; the method's docblock there is its contract. */
    listSuspendedRuns(): Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }> {
        // The body lives in ./run-history.ts (#25222).
        const host: ThisParameterType<typeof listSuspendedRuns> = {
            suspendedRuns: this.suspendedRuns,
        };
        return listSuspendedRuns.call(host);
    }

    /** `AutomationEngine#listSuspendedRunsDurable`; the method's docblock there is its contract. */
    async listSuspendedRunsDurable(): Promise<Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>> {
        return this.readSuspendedRuns('degrade');
    }

    /**
     * The ONE reader of "which runs are parked" over BOTH run stores — the
     * body of {@link SuspendedRunsModule.listSuspendedRunsDurable}, and the read the §7.3 disable
     * guard takes through {@link SuspendedRunsModule.parkedRunsOf}, so the listing and the guard
     * can never disagree about a run the store answered for.
     *
     * They differ in ONE thing, the posture on an enumeration that FAILS:
     *  - `'degrade'` — the listing: warn, and answer from the cache alone.
     *  - `'throw'` — a caller that decides a WRITE on what is ABSENT from the
     *    answer: an outage is "unknown", never "not parked", so the store's
     *    own failure propagates and nothing is decided on a short list.
     *
     * [#20725] And in WHAT it asks, through `flowNames`. Absent, it is the
     * deployment-wide listing — `store.list()`, which a DB-backed store serves
     * as one capped page. Given, it asks only for those flows' runs, and asks
     * the durable store for ALL of them ({@link SuspendedRunStore.listByFlow},
     * complete by contract, or `list()` filtered where a store offers only
     * that): a guard deciding on a caller's absence from the answer must not
     * read a page in which that caller's run could be row 1001. ⛔ Raising the
     * listing's cap would not have been this: a bigger page is still a page.
     */
    private readSuspendedRuns(
        onEnumerationFailure: 'degrade' | 'throw',
        flowNames?: ReadonlySet<string>,
    ): Promise<Array<{ runId: string; flowName: string; nodeId: string; correlation?: string }>> {
        // The body lives in ./run-history.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof readSuspendedRuns> = {
            get store() { return readStore(); },
            logger: this.logger,
            suspendedRuns: this.suspendedRuns,
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
        };
        return readSuspendedRuns.call(host, onEnumerationFailure, flowNames);
    }
}
