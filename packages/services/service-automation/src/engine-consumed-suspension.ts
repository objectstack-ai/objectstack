// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40550] The consumed-suspension journal and its restore: the suspensions
 * this process consumed on a resume that then failed downstream, and the
 * operator's way to put one back. {@link ConsumedSuspensionModule} OWNS the journal and the
 * in-process restore guard, one per engine, with every body that writes,
 * reconciles, inspects or restores a journalled suspension.
 *
 * It was part of `SuspensionModule` (#38905 item 5), which still hosts it:
 * that module builds this one in its constructor, and answers the rest of the
 * engine by delegation. The bodies moved unedited. What they read of another
 * owner (the parked runs and their store, the in-process resume gate, run
 * history and the run log) is handed to the constructor as a getter thunk (a
 * field) or a forwarding arrow (a method), read at call time. `getRun` is
 * reached back through the engine, so an instance spy on it is still the one
 * called.
 *
 * `index.ts` re-exports nothing from this module.
 */

import type { Logger } from '@objectstack/spec/contracts';
import { cloneVariablesAtPause } from './run-resume.js';
import {
    rowSupersedesJournal,
    resolveConsumedSuspensionWitnesses,
    restoreConsumedSuspension,
    resolveRestoreChain,
    peekConsumedSuspension,
    inspectConsumedSuspension,
    journalConsumedSuspension,
    restoreOneConsumedSuspension,
} from './consumed-suspension-restore.js';
import type { ResumeGate } from './late-branch-watch.js';
import type {
    ConsumedSuspension,
    ConsumedSuspensionDropNotice,
    ConsumedSuspensionInspection,
    RunRecord,
    SuspendedRun,
    SuspendedRunStore,
    SuspensionRestoreRefusal,
    SuspensionRestoreResult,
} from './engine-resume.js';
import type { AutomationEngine } from './engine.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { RunModule } from './engine-run.js';
import type { SuspendedRunsModule } from './engine-suspended-runs.js';

/** The consumed suspensions of one `AutomationEngine`, and their restore. */
export class ConsumedSuspensionModule {
    /**
     * [#13909] Suspensions this process consumed on a resume that then failed
     * downstream — the hot half of {@link ConsumedSuspensionModule.restoreConsumedSuspension}, mirrored
     * to the run's terminal history row when a {@link SuspendedRunsModule.store} is configured
     * (exactly the {@link SuspendedRunsModule.suspendedRuns} + {@link SuspendedRunsModule.store} pairing one field up).
     *
     * Bounded by {@link MAX_CONSUMED_SUSPENSIONS}, oldest first: each entry
     * holds a whole suspension, and the durable copy is the record.
     */
    private consumedSuspensions = new Map<string, ConsumedSuspension>();
    /**
     * [#13909] Run ids currently mid-RESTORE — the same synchronous in-process
     * guard shape as `SuspensionModule#resuming`, so two operators racing the verb produce
     * one restored pause and one refusal instead of two `restored: true`
     * answers. Across processes the guarantee is carried by the run's own
     * rows: a suspension is keyed by run id, so a second restore finds one
     * live and refuses `RUN_SUSPENDED`; and once the run has left that pause,
     * the history row no longer holds the snapshot the first restore took
     * (./suspension-park-if-absent.ts).
     */
    private restoring = new Set<string>();

    /** @param collaborators the engine's holder of its logger, read at call time. */
    constructor(
        private readonly collaborators: EngineCollaborators,
        private readonly readStore: SuspendedRunsModule['readStore'],
        private readonly readResuming: () => ResumeGate,
        private readonly loadSuspendedRunStrict: SuspendedRunsModule['loadSuspendedRunStrict'],
        private readonly persistSuspendedRun: SuspendedRunsModule['persistSuspendedRun'],
        private readonly parkSuspendedRunIfAbsent: SuspendedRunsModule['parkSuspendedRunIfAbsent'],
        private readonly getRun: AutomationEngine['getRun'],
        private readonly recordLog: RunModule['recordLog'],
    ) {}

    private get logger(): Logger { return this.collaborators.logger; }
    private get store(): SuspendedRunStore | undefined { return this.readStore(); }
    private get resuming(): ResumeGate { return this.readResuming(); }

    /** The consumed-suspension journal: what the run module reads through its thunk when it records a terminal row. */
    readConsumedSuspensions(): Map<string, ConsumedSuspension> {
        return this.consumedSuspensions;
    }

    /** Build a refusal from {@link ConsumedSuspensionModule.restoreConsumedSuspension}. */
    refuseRestore(
        runId: string,
        refusal: SuspensionRestoreRefusal,
        reason: string,
    ): SuspensionRestoreResult {
        return { restored: false, runId, refusal, reason };
    }

    /**
     * [#15660] The pause's variables, decoupled from the scope the resume is
     * about to hand the downstream nodes.
     *
     * Called once per resume of a suspended run, BEFORE the failed attempt can
     * run — see the call site for why no later placement works and for the
     * measured cost. A JSON clone specifically, not `structuredClone`: the
     * durable row for this same pause was written through `JSON` by the store,
     * so this keeps the hot journal and the durable row the same shape. A
     * `Date` that survived here as a `Date` while the row held a string would
     * make `restoreConsumedSuspension`'s two sources disagree about the pause
     * they both claim to describe.
     *
     * A value JSON cannot carry (a cycle) costs the copy, never the repair: the
     * fallback is the aliased object this method exists to replace, which is
     * exactly the behaviour that shipped before, so the operator exit is no
     * worse than it was. It is reported at `warn` — the exit still works, and
     * what it puts back may name post-resume state.
     */
    cloneVariablesAtPause(run: SuspendedRun, runId: string): SuspendedRun['variables'] {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof cloneVariablesAtPause> = {
            logger: this.logger,
        };
        return cloneVariablesAtPause.call(host, run, runId);
    }

    /**
     * Record the suspension a resume consumed before its downstream node threw
     * (#13909) — the one and only producer of a {@link ConsumedSuspension}.
     *
     * VERBATIM, and that word is load-bearing:
     *
     *  - `variablesAtPause` is the pause's OWN snapshot, deep-copied by
     *    {@link ConsumedSuspensionModule.cloneVariablesAtPause} before the failed attempt ran. The
     *    resume's signal was folded into a separate `Map` built from
     *    `run.variables`, never into this object, so what is journalled is the
     *    state at the pause, not the state the failed attempt was working from.
     *
     *    ⚠️ [#15660] That last sentence used to be written against
     *    `run.variables` itself, and was true only of its TOP-LEVEL keys. The
     *    scope the downstream nodes run against is `new Map(Object.entries(
     *    run.variables))` — the keys are copied, every value object is SHARED —
     *    so an executor that keeps state in the scope and updates it in place
     *    (`map`'s `<nodeId>.$mapState`) wrote through into this snapshot, and
     *    the operator exit handed back post-resume state stamped as the pause.
     *    Measured end to end in `consumed-suspension-snapshot-aliasing.test.ts`.
     *    ⛔ Do not route the copy back to this method: by the time this runs the
     *    mutation has already landed (the node mutates, THEN throws), so a copy
     *    taken here copies the corruption. It has to be taken before the failed
     *    attempt runs, which is where the caller takes it.
     *  - `run.steps` is the live array `traverseNext` appended to, so it is
     *    trimmed back to `stepCountAtPause` — the failed attempt's steps are
     *    NOT part of the thing an operator puts back.
     *  - Everything else (`nodeId`, `nodeType`, `context`, `correlation`,
     *    `screen`, `startedAt`, `startTime`) is carried across untouched.
     *
     * Still shallow HERE, and for the reason it always was: a JSON clone in
     * this method could throw on a circular value inside a catch arm that is
     * already handling a failure. The one field that needed copying is copied
     * by the caller instead, on the happy path, where a throw costs nothing.
     */
    journalConsumedSuspension(
        run: SuspendedRun,
        stepCountAtPause: number,
        error: string,
        variablesAtPause: SuspendedRun['variables'],
    ): ConsumedSuspension {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof journalConsumedSuspension> = {
            get store() { return readStore(); },
            consumedSuspensions: this.consumedSuspensions,
        };
        return journalConsumedSuspension.call(host, run, stepCountAtPause, error, variablesAtPause);
    }

    /**
     * [#13937] Does the durable row describe a LATER strand than this
     * process's hot copy? True only when the two name different pauses AND the
     * hot copy's own history write landed — then the row can only be a later
     * strand another replica recorded. Same pause: never (the hot copy is the
     * more faithful witness of it). Different pause but the hot copy's write
     * never reached the store (`persisted` not `'landed'`): never — the row
     * predates this strand and says nothing about it (the #13617 exception).
     * The pause identity is the pair {@link SuspendedRunStore.claimSuspension}
     * compares: the node, and the correlation when one was minted.
     */
    private rowSupersedesJournal(
        hot: ConsumedSuspension,
        rowPause: { nodeId?: string; correlation?: string },
    ): boolean {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        return rowSupersedesJournal(hot, rowPause);
    }

    /**
     * [#15358] The two-witness READ of a run's consumed suspension — this
     * process's hot journal against the durable terminal row — factored out of
     * {@link ConsumedSuspensionModule.restoreConsumedSuspension} so that {@link ConsumedSuspensionModule.inspectConsumedSuspension}
     * answers from the same reading and the two cannot disagree. PURE: it
     * mutates nothing. A hot copy the row proves stale is REPORTED
     * (`staleHot`) for the restore verb to drop; the read-only verb leaves it.
     *
     * [#13937] Two witnesses of one strand, and neither is trusted alone —
     * the contract review of that ruling's services half measured both
     * single-witness readings wrong, one store class apart:
     *
     *  - This process's HOT copy is the verbatim object the failure was
     *    journalled from: the pause's own node, variables, step log as of the
     *    pause. It is a per-process cache. The replica that stranded a run
     *    keeps it after another replica restored, resumed and FINISHED the
     *    run, and re-arming it then re-runs every node after the pause —
     *    shape 2's silent double-run, through the restore verb's side door
     *    (pinned in `stranded-run-status.test.ts`, red on the hot-only tree).
     *  - The DURABLE row is the record every replica can read, and a
     *    flattened, column-bounded copy of the same snapshot: the object
     *    store rebuilds it from columns, DROPS it over a byte budget — and
     *    says so in the row, `consumedSuspensionDropped` — and receives it
     *    fire-and-forget. Read alone, a snapshot-less row sent a run the
     *    store could not persist into NO_CONSUMED_SUSPENSION on the very
     *    replica holding its copy (pinned in `stranded-run-object-store.test.ts`,
     *    red on the durable-first tree).
     *
     * So: the hot copy is preferred whenever both describe the SAME pause
     * ({@link ConsumedSuspensionModule.rowSupersedesJournal}). When they describe different pauses,
     * the newest strand wins — a hot copy whose own write never landed
     * (`persisted` is not `'landed'`: the #13617 exception, a row the store
     * was never handed says nothing) beats the older row, and a landed hot
     * copy yields to the later strand another replica recorded. A row with
     * neither a snapshot nor a drop notice is "the run moved on" only for a
     * hot copy whose write did land — that copy is then stale rather than
     * honoured. A hot copy answers alone where there is no row to ask: no
     * store, no run history, a write that never landed or is still in flight.
     *
     * A consumed pause is put back at most once, and over a store that takes
     * it off the row (./suspension-park-if-absent.ts) two more readings follow.
     * A write can land and still answer an error, so a row without a snapshot
     * that ended no earlier than an unlanded hot copy is that strand's own row,
     * its snapshot taken, or a later one: the copy is stale. And where the
     * run's row is GONE, a copy that had landed is stale too: retention removed
     * the one place that said whether the pause was used.
     *
     * ⚠️ Sampling instant (#15358 contract review): the hot copy is read HERE,
     * i.e. AFTER the caller's `await loadTerminal(...)`, where the inline read
     * this replaced took it BEFORE that await. The decision table is the same;
     * the sample time is later. With {@link MAX_CONSUMED_SUSPENSIONS} bounding
     * the journal, an eviction that lands during that await now answers a
     * refusal (`NO_CONSUMED_SUSPENSION`) where the old read would have restored
     * from the copy it had already captured. The direction is refusal, never a
     * double-run — the copy is gone either way; only which of the two verbs
     * notices moved.
     *
     * @param terminal - The durable terminal row, already loaded by the
     *   caller (each caller owns its own outage posture for that read). `null`
     *   when the run is known to have none, `undefined` when there is no store
     *   to ask or its silence says nothing.
     */
    private resolveConsumedSuspensionWitnesses(
        runId: string,
        terminal: RunRecord | null | undefined,
    ): {
        consumed?: ConsumedSuspension;
        witness?: 'journal' | 'durable';
        dropped?: ConsumedSuspensionDropNotice;
        /** The hot copy describes a pause the run has since LEFT. */
        staleHot: boolean;
    } {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const host: ThisParameterType<typeof resolveConsumedSuspensionWitnesses> = {
            consumedSuspensions: this.consumedSuspensions,
            rowSupersedesJournal: (...a) => this.rowSupersedesJournal(...a),
        };
        return resolveConsumedSuspensionWitnesses.call(host, runId, terminal);
    }

    /** `AutomationEngine#restoreConsumedSuspension`; the method's docblock there is its contract. */
    restoreConsumedSuspension(
        runId: string,
        options?: { requestedBy?: string; reason?: string },
    ): Promise<SuspensionRestoreResult> {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const host: ThisParameterType<typeof restoreConsumedSuspension> = {
            resolveRestoreChain: (...a) => this.resolveRestoreChain(...a),
            restoreOneConsumedSuspension: (...a) => this.restoreOneConsumedSuspension(...a),
        };
        return restoreConsumedSuspension.call(host, runId, options);
    }

    /**
     * [#15222] The runs a chain restore of `runId` must re-arm besides it:
     * `below` deepest-first (the descendants it is parked awaiting) and
     * `above` nearest-first (the ancestors whose pauses its cascade consumed).
     *
     * READ-ONLY, and bounded in both directions by
     * {@link MAX_RESTORE_CHAIN_HOPS}. A run joins the chain only when it is
     * BOTH not currently suspended and holds a consumed-suspension snapshot —
     * which is what makes a second restore of an already-repaired chain
     * resolve to nothing and answer the flat `RUN_SUSPENDED`.
     *
     * The links are ones the engine already persists: a parent parked at a
     * nested node carries `<kind>:<childRunId>` as its correlation
     * ({@link nestedChildRunId}) and a child carries `$parentRunId` in its
     * context. ⛔ No new column and no new marker on the journal — a durable
     * marker would be a store change, and a hot-only one would make a chain
     * resolvable in the process that stranded it and not in the replica that
     * has to repair it after a restart, which is the one place this has to
     * work.
     */
    private resolveRestoreChain(runId: string): Promise<{ below: string[]; above: string[] }> {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const host: ThisParameterType<typeof resolveRestoreChain> = {
            peekConsumedSuspension: (...a) => this.peekConsumedSuspension(...a),
        };
        return resolveRestoreChain.call(host, runId);
    }

    /**
     * [#15222] Is there a consumed suspension to put back for `runId` — without
     * putting anything back, and without evicting the stale hot copy the
     * restore verb would drop? The read-only step of a chain walk, taking the
     * same two witnesses {@link ConsumedSuspensionModule.resolveConsumedSuspensionWitnesses} reconciles
     * for every other reader.
     *
     * A run that is still SUSPENDED answers `undefined`: it is not a member to
     * re-arm, and treating it as one would turn an idempotent second call into
     * a chain of `RUN_SUSPENDED`s where the flat answer is the truthful one.
     *
     * @param chainOf - The run whose chain is being walked. Present only for a
     *   HOP, and only so that an unreadable store is reported: the walk stops
     *   there, and a chain silently truncated by an outage would read to an
     *   operator as a complete repair. The named run's own read is not
     *   reported here because {@link ConsumedSuspensionModule.restoreOneConsumedSuspension} takes the
     *   identical read immediately afterwards and refuses `STORE_UNAVAILABLE`
     *   on it — one degradation, said once.
     */
    private peekConsumedSuspension(runId: string, chainOf?: string): Promise<ConsumedSuspension | undefined> {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof peekConsumedSuspension> = {
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            get store() { return readStore(); },
            resolveConsumedSuspensionWitnesses: (...a) => this.resolveConsumedSuspensionWitnesses(...a),
            logger: this.logger,
        };
        return peekConsumedSuspension.call(host, runId, chainOf);
    }

    /**
     * One run's half of {@link ConsumedSuspensionModule.restoreConsumedSuspension}: every guard, both
     * witnesses, the re-arm and the trace, for exactly one run id. The public
     * verb is this call for a flat run, and this call per member — in a fixed
     * order — for a nested chain (#15222).
     *
     * @param chainRestoreOf - Set when this run is being re-armed as a member
     *   of another run's chain. It shapes the trace only; every guard above is
     *   taken identically either way.
     */
    private restoreOneConsumedSuspension(
        runId: string,
        options?: { requestedBy?: string; reason?: string },
        chainRestoreOf?: string,
    ): Promise<SuspensionRestoreResult> {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof restoreOneConsumedSuspension> = {
            restoring: this.restoring,
            refuseRestore: (...a) => this.refuseRestore(...a),
            resuming: this.resuming,
            advancingRuns: this.collaborators.advancingRuns,
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
            get store() { return readStore(); },
            resolveConsumedSuspensionWitnesses: (...a) => this.resolveConsumedSuspensionWitnesses(...a),
            consumedSuspensions: this.consumedSuspensions,
            getRun: (...a) => this.getRun(...a),
            persistSuspendedRun: (...a) => this.persistSuspendedRun(...a),
            parkSuspendedRunIfAbsent: (...a) => this.parkSuspendedRunIfAbsent(...a),
            recordLog: (...a) => this.recordLog(...a),
        };
        return restoreOneConsumedSuspension.call(host, runId, options, chainRestoreOf);
    }

    /** `AutomationEngine#inspectConsumedSuspension`; the method's docblock there is its contract. */
    inspectConsumedSuspension(runId: string): Promise<ConsumedSuspensionInspection> {
        // The body lives in ./consumed-suspension-restore.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof inspectConsumedSuspension> = {
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            get store() { return readStore(); },
            resolveConsumedSuspensionWitnesses: (...a) => this.resolveConsumedSuspensionWitnesses(...a),
        };
        return inspectConsumedSuspension.call(host, runId);
    }
}
