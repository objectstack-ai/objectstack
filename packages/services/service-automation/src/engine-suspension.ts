// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 5] Suspensions and resume of `AutomationEngine`: the runs
 * parked at a node and the durable store behind them, the runs this process
 * could not hand to that store, the in-process resume and restore guards, the
 * failed descendants waiting for an ancestor's pause, the consumed-suspension
 * journal, the stranded subflow parents, and whether this engine has said its
 * cross-replica advance guarantee is missing. The bodies that read that state
 * live here too: persisting, claiming, loading and forgetting a suspended run,
 * the resume door and its gate (resume authority, the suspension chain, a
 * screen's input contract), the continuation of a parked run, bubbling a
 * subflow child to its parent, failing a parked run and its ancestors,
 * journalling and restoring a consumed suspension, the late-branch watch, and
 * listing the parked runs.
 *
 * {@link SuspensionModule} OWNS that state. The engine builds one in its
 * constructor and keeps it in a private field; each public member of the
 * engine over this state is a one-line delegation to the method of the same
 * name here, and the method's docblock on the engine is its contract. A
 * private member's docblock moved here with its body. The module reads what it
 * does not own through a getter thunk or a forwarding arrow the engine hands
 * its constructor, read at call time: its flow map, slot table, body
 * checksums, version history and history source, and the flow
 * canonicalization; the key a moved flow is filed under; condition evaluation
 * (reached back through the engine, below); the evaluation module's decision
 * segment context and terminal message (#38905 item 6); the run module's
 * log, credit, traversal and refused-run members; and the extensions module's
 * descriptor, release, settle and node execution members. The engine's logger
 * is read off the collaborators holder the engine hands it by reference
 * (#38905 item 6). Four engine members the bodies call, `resumeInternal`,
 * `getRun`, `cancelRun` and `evaluateCondition`, are reached back through
 * the engine, so an instance spy or a patched instance member of any of them
 * is still the one called, as it was from the engine and the facet this module
 * replaces.
 *
 * The suspension cluster moved in one step (#38905 item 5), which retired
 * `engine-resume-facet.ts` and its host. The bodies the facet held kept their
 * text; only their reads of state the facet reached through its host changed.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import type { FlowParsed, ActionDescriptor, FlowRunSummary } from '@objectstack/spec/automation';
import { suspendedRunDelegation, type SuspendedRunDelegation } from './run-resume-delegation.js';
import { carryChildEndingDelegation, runDelegatedClientOf, runPersonOf } from './run-parent-delegation.js';
import type {
    AutomationContext,
    AutomationResult,
    Logger,
    ResumeSignal,
    ScreenSpec,
    ScreenFieldSpec,
} from '@objectstack/spec/contracts';
import {
    validateScreenInputs,
    screenDeclaresInputContract,
    declaredScreenFieldNames,
    type ScreenFieldVisibility,
} from './screen-input-contract.js';
import { carriedRefusalOfResult } from './inner-refusal.js';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import {
    resume,
    refuseGatedResume,
    refuseUndeclaredSuspension,
    loadSuspendedRun,
    loadSuspendedRunStrict,
    resumeInternal,
    failSuspendedRun,
    resolveResumeTarget,
    cloneVariablesAtPause,
    failAncestors,
    persistSuspendedRun,
    forgetSuspendedRun,
    evictConsumedSuspension,
    takeSubflowParentStrand,
    type GatedResumeContinuation,
} from './run-resume.js';
import { listSuspendedRuns, readSuspendedRuns } from './run-history.js';
import { warnAdvanceClaimDegraded } from './dispatch-claims.js';
import { parkedRunsOf } from './subflow-guards.js';
import { ResumeGate, watchLateBranches, type PendingAncestorFailure } from './late-branch-watch.js';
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
import { readRecordRun, readRootRun, type RecordRun, type RootRun } from './root-run.js';
import { flowRunPackage } from './flow-slots.js';
import { slotKeyedRunStore } from './engine-dispatch.js';
import { MAX_CONSUMED_SUSPENSIONS } from './engine-run-log.js';
import type { ChildRunRefusal, FlowSuspendSignal } from './engine-signals.js';
import type { NodeExecutionResult, SuspensionReleaseReason } from './engine-node-contract.js';
import {
    ENGINE_BUILT_SIGNAL,
    engineBuilt,
    type SuspendedRun,
    type RunRecord,
    type ConsumedSuspensionDropNotice,
    type ConsumedSuspension,
    type ConsumedSuspensionInspection,
    type SubflowParentStrand,
    type SuspendedRunStore,
    type SuspensionRestoreRefusal,
    type SuspensionRestoreResult,
    type SuspensionClaimOutcome,
    type AdvanceClaim,
} from './engine-resume.js';
import type { AutomationEngine } from './engine.js';
import type { FlowCatalogModule } from './engine-flow-catalog.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import type { FlowEvaluation } from './engine-evaluation.js';
import type { RunModule } from './engine-run.js';
import type { ExtensionsModule } from './engine-extensions.js';
import type { FlowSlotsModule } from './engine-flow-slots.js';


/**
 * What an UNDECLARED `resumeAuthority` resolves to (#5561 step two).
 *
 * The single source of truth for the fail-closed default — the registration
 * warning, the refusal message and {@link SuspensionModule.resolveResumeAuthority} all speak
 * about the same constant rather than three copies of a string literal.
 * `ActionDescriptorSchema.resumeAuthority` deliberately carries no Zod
 * `.default()` (that is what makes an omission observable at all), so this is
 * the default in every sense that matters at run time.
 */
const RESUME_AUTHORITY_WHEN_UNDECLARED = 'service' as const;

/** Depth bound for the subflow chain walk — a corrupt correlation cycle
 *  must not spin the gate. Far above any real nesting. */
const MAX_SUSPENSION_CHAIN_DEPTH = 32;

/**
 * Linked-run correlation prefixes the gate walks (#3853). Both park a
 * parent on a child run, so in both the pending work — and therefore the
 * authority that governs continuing it — belongs to the CHILD, even though
 * `resumeInternal` handles the two oppositely:
 *
 *  - `subflow:` — the signal is DELEGATED down to the child, so the child's
 *    node is literally where it lands.
 *  - `map:` — the signal is not delegated; the `map` node RE-RUNS, and since
 *    `$mapState.started` was advanced past the in-flight item before the
 *    suspend, continuing here would advance the map *past* the item whose
 *    child is still parked. Judging the parent's own `map` node (always
 *    `resumeAuthority: 'any'`) let a raw resume skip a pending approval in a
 *    batch-approval flow — the gate has to read the item, not the loop. And
 *    since #27877 the gate does not let that advance happen at all: a
 *    resume that reaches a `map:` link whose child is still suspended is
 *    refused with a code naming the child run id, whatever the item's
 *    authority — so no parent completes past an item that never ran, and no
 *    item suspension is left orphaned. The engine's own up-bubble from the
 *    completed child goes through `resumeInternal` and is not gated.
 */
const LINKED_RUN_PREFIXES = ['subflow:', 'map:'] as const;

/** Suspensions and resume of one `AutomationEngine`. */
export class SuspensionModule {
    /**
     * Runs paused at a node, keyed by runId (ADR-0019). Process-local copy of
     * the pause — mirrored to {@link SuspensionModule.store} when one is configured, so a pause
     * survives a process restart. See {@link SuspendedRun}.
     *
     * [#13617] NOT a read-through cache sitting in front of the store. When a
     * store is configured the STORE is the authority and this map answers only
     * for the runs it never accepted ({@link SuspensionModule.cacheOnlySuspensions}). Reading
     * this map first is what made a multi-replica approval flow re-create every
     * level — the mechanism is in {@link SuspensionModule.loadSuspendedRunStrict}.
     */
    private suspendedRuns = new Map<string, SuspendedRun>();
    /**
     * [#13617] Runs whose durable save FAILED, so {@link SuspensionModule.store} holds no row
     * for them and its "no such run" says nothing about them. These are the
     * only runs {@link SuspensionModule.loadSuspendedRunStrict} will answer out of
     * {@link SuspensionModule.suspendedRuns} while a store is configured — which is what keeps
     * {@link SuspensionModule.persistSuspendedRun}'s documented degradation (a save failure
     * costs cross-restart durability, not in-process resumability) working.
     *
     * Written by {@link SuspensionModule.persistSuspendedRun} — added when a save throws,
     * cleared when one lands — and dropped alongside the cache entry by
     * {@link SuspensionModule.forgetSuspendedRun}, the single choke point every consumption
     * passes through, so it is bounded by the map it qualifies.
     */
    private cacheOnlySuspensions = new Set<string>();
    /**
     * Optional durable backing for {@link SuspensionModule.suspendedRuns}. When set, suspended
     * runs are persisted on suspend and rehydrated on resume after a restart;
     * when absent, behaviour is purely in-memory (the historical default).
     */
    private store?: SuspendedRunStore;
    /**
     * Run ids currently mid-resume — an in-process idempotency guard so a
     * duplicate `resume(runId)` can't re-enter and double-run side effects.
     * [#38876] A `Set` that can also be waited on: the late-branch watch
     * (`late-branch-watch.ts`) takes this same gate, waiting its turn.
     */
    private resuming = new ResumeGate();
    /**
     * [#38876] Failed descendants handed to an ancestor whose own pause was
     * not stored yet when the late-branch watch's ancestor walk read it; its
     * store step takes the entry (`late-branch-watch.ts`).
     */
    private pendingAncestorFailures = new Map<string, PendingAncestorFailure>();
    /**
     * [#13909] Suspensions this process consumed on a resume that then failed
     * downstream — the hot half of {@link SuspensionModule.restoreConsumedSuspension}, mirrored
     * to the run's terminal history row when a {@link SuspensionModule.store} is configured
     * (exactly the {@link SuspensionModule.suspendedRuns} + {@link SuspensionModule.store} pairing one field up).
     *
     * Bounded by {@link MAX_CONSUMED_SUSPENSIONS}, oldest first: each entry
     * holds a whole suspension, and the durable copy is the record.
     */
    private consumedSuspensions = new Map<string, ConsumedSuspension>();
    /**
     * [#15556] The subflow PARENT strand a child's completion bubbled into,
     * keyed by the CHILD run id — i.e. exactly the run id a caller resuming
     * the child already holds. {@link SuspensionModule.bubbleToParent} writes an entry only on
     * its `'stranded'` exit (never on the tolerated `RESUME_IN_PROGRESS` /
     * `STORE_UNAVAILABLE` arms, which stay functional per #15556's ruling);
     * {@link SuspensionModule.takeSubflowParentStrand} is the one reader, and it deletes on
     * read so an entry nobody asks for does not accumulate forever.
     *
     * Bounded by {@link MAX_CONSUMED_SUSPENSIONS} for the same reason that
     * bound exists one field up — a caller that never asks (a bare `resume()`
     * with no subflow-aware consumer) must not leak memory across restarts of
     * the same long-lived process.
     */
    private subflowParentStrands = new Map<string, SubflowParentStrand>();
    /**
     * [#13909] Run ids currently mid-RESTORE — the same synchronous in-process
     * guard shape as {@link SuspensionModule.resuming}, so two operators racing the verb produce
     * one restored pause and one refusal instead of two `restored: true`
     * answers. Across processes the guarantee is carried by the paused row
     * itself: a suspension is keyed by run id, so a second restore finds one
     * live and refuses `RUN_SUSPENDED`.
     */
    private restoring = new Set<string>();
    /**
     * [#14333] Whether this engine has already said that its cross-replica
     * advance guarantee is missing — the attached {@link SuspendedRunStore}
     * has no {@link SuspendedRunStore.claimSuspension}, or answered
     * `'unsupported'`. Once per instance: a silent fallback hides a
     * permanently weakened guarantee, and repeating it per resume is log spam.
     */
    private advanceClaimDegradationWarned = false;

    /**
     * @param store the store the engine was constructed with, wrapped slot-keyed as
     * {@link SuspensionModule.setSuspendedRunStore} wraps one.
     * @param collaborators the engine's holder of its logger, read at call time.
     * The others are the engine members the bodies read and do not own, each a
     * getter thunk (a field) or a forwarding arrow (a method), read at call time.
     */
    constructor(
        store: SuspendedRunStore | undefined,
        private readonly collaborators: EngineCollaborators,
        private readonly readFlows: () => AutomationEngine['flows'],
        private readonly readFlowSlots: () => ReturnType<FlowSlotsModule['readFlowSlots']>,
        private readonly stampChecksum: FlowCatalogModule['stampChecksum'],
        private readonly readFlowVersionHistory: FlowCatalogModule['readFlowVersionHistory'],
        private readonly readFlowHistorySource: FlowCatalogModule['readFlowHistorySource'],
        private readonly engineResumeInternal: AutomationEngine['resumeInternal'],
        private readonly getRun: AutomationEngine['getRun'],
        private readonly cancelRun: AutomationEngine['cancelRun'],
        private readonly canonicalizeFlow: FlowCatalogModule['canonicalizeFlow'],
        private readonly flowChecksumOf: FlowCatalogModule['flowChecksumOf'],
        private readonly flowKeyNow: FlowSlotsModule['flowKeyNow'],
        private readonly evaluateCondition: AutomationEngine['evaluateCondition'],
        private readonly resolveDecisionSegmentContext: FlowEvaluation['resolveDecisionSegmentContext'],
        private readonly renderFlowTerminalMessage: FlowEvaluation['renderFlowTerminalMessage'],
        private readonly recordLog: RunModule['recordLog'],
        private readonly creditChildRun: RunModule['creditChildRun'],
        private readonly traverseNext: RunModule['traverseNext'],
        private readonly finishRefusedRun: RunModule['finishRefusedRun'],
        private readonly resolveCanonicalDescriptor: ExtensionsModule['resolveCanonicalDescriptor'],
        private readonly releaseSuspension: ExtensionsModule['releaseSuspension'],
        private readonly settleUnresumableSuspension: ExtensionsModule['settleUnresumableSuspension'],
        private readonly executeNode: ExtensionsModule['executeNode'],
    ) {
        this.store = store && this.slotKeyedRunStore(store);
    }

    // The engine fields the bodies read, each read through its getter thunk at
    // the moment the body reads it, as the bodies read them on the engine.
    private get logger(): Logger { return this.collaborators.logger; }
    private get flows(): AutomationEngine['flows'] { return this.readFlows(); }
    private get flowSlots(): ReturnType<FlowSlotsModule['readFlowSlots']> { return this.readFlowSlots(); }
    private get flowVersionHistory(): ReturnType<FlowCatalogModule['readFlowVersionHistory']> { return this.readFlowVersionHistory(); }
    private get flowHistorySource(): ReturnType<FlowCatalogModule['readFlowHistorySource']> { return this.readFlowHistorySource(); }

    /** The attached durable store, as the bodies read it: what the run and dispatch modules read through their thunks. */
    readStore(): SuspendedRunStore | undefined {
        return this.store;
    }

    /** The consumed-suspension journal: what the run module reads through its thunk when it records a terminal row. */
    readConsumedSuspensions(): Map<string, ConsumedSuspension> {
        return this.consumedSuspensions;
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
        // [ADR-0150 D8 row R8, #31696] The run names the package whose flow
        // it runs, as stamped when it started, whatever key its slot is filed
        // under by the time it pauses.
        if (run.flowPackage === undefined) {
            const flowPackage = flowRunPackage(run.context);
            if (flowPackage !== undefined) run = { ...run, flowPackage };
        }
        const filed = this.flowKeyNow(run.flowName);
        if (filed !== run.flowName) run = { ...run, flowName: filed };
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
     * [#14333] Claim the right to advance this run past the node it is parked
     * at — the CROSS-REPLICA half of the resume idempotency guard.
     *
     * {@link SuspensionModule.resuming} is a per-PROCESS `Set`, which is a complete guard for
     * exactly one deployment shape: a single process. Put two replicas behind
     * a load balancer over one store and two decisions on one run arriving in
     * the same instant each pass their OWN `resuming` check, both read the
     * same fresh row through {@link SuspensionModule.loadSuspendedRunStrict}, both consume it,
     * and both traverse forward — every downstream side effect runs twice.
     * Measured on the two-engines-over-one-shared-store harness at 25/25
     * raced runs before this claim existed.
     *
     * So the decision is taken where the shared state lives:
     * {@link SuspendedRunStore.claimSuspension} removes the row only if it is
     * still parked at the node this replica read, atomically, and the loser is
     * TOLD. `resuming` stays as the cheap first gate — it is not replaced, and
     * it still refuses a same-process duplicate without any store round-trip.
     *
     * Four cases never reach the store, and each is a deliberate `unguarded`:
     *  - **no store** — nothing is shared, so there is no second replica to
     *    race and `resuming` is already the whole guarantee. Not a
     *    degradation: there is no cross-replica guarantee to weaken.
     *  - **a run the store never accepted** ({@link SuspensionModule.cacheOnlySuspensions},
     *    #13617) — the store holds no row for it, so a compare-and-set would
     *    answer `lost` for a run that is legitimately resumable in this
     *    process, converting {@link SuspensionModule.persistSuspendedRun}'s documented
     *    degradation (a failed save costs cross-RESTART durability, not
     *    in-process resumability) into an unresumable run.
     *  - **a store without the member** — a third-party store predating it.
     *  - **a store answering `'unsupported'`** — one that cannot express the
     *    condition against its backing engine.
     *
     * The last two are announced once per engine rather than assumed silently,
     * which is the whole difference between a degradation and a lie.
     */
    async claimAdvance(run: SuspendedRun): Promise<AdvanceClaim> {
        const store = this.store;
        if (!store) return { kind: 'unguarded' };
        if (this.cacheOnlySuspensions.has(run.runId)) return { kind: 'unguarded' };
        if (typeof store.claimSuspension !== 'function') {
            this.warnAdvanceClaimDegraded('the attached suspended-run store has no claimSuspension()');
            return { kind: 'unguarded' };
        }
        let outcome: SuspensionClaimOutcome;
        try {
            outcome = await store.claimSuspension(run.runId, {
                nodeId: run.nodeId,
                ...(run.correlation !== undefined ? { correlation: run.correlation } : {}),
            });
        } catch (err) {
            // Handed to the CALLER, so not a degradation and deliberately NOT a
            // log site (AGENTS.md "Degradation log levels": a failure the
            // requester was told about does not look normal from the outside).
            // The envelope is the same STORE_UNAVAILABLE the strict load
            // answers, for the same reason — existence is UNKNOWN, not "gone
            // for good" (#4420).
            //
            // ⛔ What this branch may NOT claim is that the suspension was not
            // consumed. A throw can arrive AFTER a committed delete — a dropped
            // connection on the way back from a landed statement — so the one
            // thing known here is that THIS resume did not continue the run.
            // The result text says exactly that and no more; a retry is what
            // resolves the ambiguity, answering RUN_NOT_FOUND if the row is in
            // fact gone.
            return { kind: 'unavailable', message: (err as Error).message };
        }
        if (outcome === 'unsupported') {
            this.warnAdvanceClaimDegraded("the attached suspended-run store answered 'unsupported'");
            return { kind: 'unguarded' };
        }
        return outcome === 'claimed' ? { kind: 'claimed' } : { kind: 'lost' };
    }

    /**
     * The registry type of the node a run is paused at: what the suspension
     * recorded at pause time, falling back to the live flow definition for rows
     * persisted before `nodeType` existed. Recorded-first on purpose — a flow
     * republished mid-pause must not re-type the node out from under a run
     * (see {@link SuspendedRun.nodeType}).
     */
    resolveSuspendedNodeType(run: SuspendedRun): string | undefined {
        return run.nodeType ?? this.flows.get(run.flowName)?.nodes.find(n => n.id === run.nodeId)?.type;
    }

    /**
     * The authority a node type **declared**, following a deprecated ADR-0018
     * alias to its canonical type — `undefined` when nothing declared one.
     *
     * An alias's descriptor is synthesized by {@link AutomationEngine.registerNodeAlias} and does
     * NOT copy the canonical's capabilities, so reading it directly would hand
     * anyone who authors the old type name an ungated pause — the gate is
     * declared and not enforced, one rename away. Resolving live (rather than
     * snapshotting at alias-registration time) also keeps it correct whichever
     * order the two register in. No alias of a pausing type exists today; this
     * keeps it from becoming a hole the day one does.
     *
     * Split out from {@link SuspensionModule.resolveResumeAuthority} because since #5561 step two
     * the two facts differ: a type that declared `'service'` and a type that
     * declared nothing are both refused, but for opposite reasons, and the
     * refusal has to say which (one is working as designed, the other is a
     * missing one-line declaration). One walk, so the alias hop can never be
     * implemented twice and drift.
     */
    resolveDeclaredResumeAuthority(nodeType: string): ActionDescriptor['resumeAuthority'] {
        return this.resolveCanonicalDescriptor(nodeType)?.resumeAuthority;
    }

    /**
     * [#29333] {@link SuspensionModule.resolveSuspensionChain} for a caller that is about to
     * CANCEL the chain, read through the STRICT loader
     * ({@link SuspensionModule.loadSuspendedRunStrict}, the read {@link AutomationEngine.cancelRun} itself takes).
     *
     * The degrading walk answers a link it cannot read as "nothing suspended
     * there" and stops, which is right for the incidental readers (the resume
     * gate) and wrong for a cancel: the runs below that link are left parked
     * and nothing at `error` says so. This walk stops at the same place but
     * says WHY: `unreadable` names the link whose read threw, with the cause,
     * so the caller can still cancel what it read and record the rest. A link
     * that is simply not found ends the chain as it does in the degrading walk.
     *
     * Same walk, same bounds: only the loader differs.
     */
    async resolveSuspensionChainForCancel(
        runId: string,
    ): Promise<{ chain: SuspendedRun[]; unreadable?: { runId: string; cause: unknown } }> {
        let unreadable: { runId: string; cause: unknown } | undefined;
        const chain = await this.walkSuspensionChain(runId, async (id) => {
            try {
                return await this.loadSuspendedRunStrict(id);
            } catch (cause) {
                unreadable = { runId: id, cause };
                return null;
            }
        });
        return unreadable ? { chain, unreadable } : { chain };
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
     * strictly, as {@link SuspensionModule.hasSuspendedRun} does: an outage throws. See
     * ./run-resume-delegation.ts.
     */
    async suspendedRunDelegation(runId: string): Promise<SuspendedRunDelegation | null> {
        return suspendedRunDelegation((id) => this.loadSuspendedRunStrict(id), runId);
    }

    /**
     * The body of `AutomationEngine#suspendedRunFlow`: the flow body the run
     * parked under `runId` resumes on, as its resume resolves it
     * ({@link SuspensionModule.resolveResumeTarget}, so the two cannot
     * disagree). That is the body the run started on, whatever is registered
     * under the name since; the body registered now for a run that recorded no
     * identity, or whose own body can no longer be found anywhere. `undefined`
     * when no run is suspended under that id, or when it can never resume
     * ({@link SuspensionModule.unresumableSuspensionCause}).
     *
     * For readers that show a waiting run its own graph; it is the engine's
     * own object, not a copy, as `getFlow` answers. Read-only: it consumes and
     * settles nothing. THROWS when the store or the metadata history cannot be
     * read: an outage means "unknown", never "not waiting".
     */
    async suspendedRunFlow(runId: string): Promise<FlowParsed | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        const target = await this.resolveResumeTarget(runId, run);
        return 'flow' in target ? target.flow : undefined;
    }

    /** The body of `AutomationEngine#unresumableSuspensionCause`; the method's docblock there is its contract. */
    async unresumableSuspensionCause(runId: string): Promise<string | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        const target = await this.resolveResumeTarget(runId, run);
        return 'cause' in target ? target.cause : undefined;
    }

    /**
     * [#28405] The stored version of flow `name` whose identity is `checksum`,
     * read back through {@link FlowCatalogModule.readFlowHistorySource} and parsed the way
     * {@link AutomationEngine.registerFlow} parses (the shared canonicalization, no arming and
     * no registration checks: it executes one waiting run, it is not armed).
     * `undefined` when no source is attached, nothing is stored under that
     * identity, or the stored body no longer parses. REJECTS when the source
     * does — see {@link FlowHistorySource}.
     */
    async recoverStoredFlow(name: string, checksum: string): Promise<FlowParsed | undefined> {
        const source = this.flowHistorySource;
        if (!source) return undefined;
        const body = await source(name, checksum);
        if (body === null || body === undefined) return undefined;
        let parsed: FlowParsed;
        try {
            // [#39282] The version a run started on is a body at rest: loaded
            // past an at-rest-tolerated rule, so the run can still resume on it.
            parsed = this.canonicalizeFlow(name, body, { posture: 'at-rest' }).parsed;
        } catch (err) {
            this.logger.warn(
                `[automation] the stored version of flow '${name}' with checksum ${checksum} no longer parses, so a ` +
                    `run that started on it cannot resume on it.`,
                describeThrownForLog(err),
            );
            return undefined;
        }
        // The identity it was found by, so a run resumed on it and paused
        // again stays pinned to it.
        this.stampChecksum(parsed, checksum);
        return parsed;
    }

    /**
     * [#28405] A body this process registered under `name` whose identity is
     * `checksum` — a code-loaded version, which has no history row (ADR-0009
     * §2.4) — or `undefined`. Read from {@link FlowCatalogModule.readFlowVersionHistory}, so it is
     * lost on restart and on {@link AutomationEngine.withdrawFlow}.
     */
    heldFlowVersion(name: string, checksum: string): FlowParsed | undefined {
        const versions = this.flowVersionHistory.get(name) ?? [];
        for (let i = versions.length - 1; i >= 0; i--) {
            const definition = versions[i].definition;
            if (this.flowChecksumOf(definition) === checksum) return definition;
        }
        return undefined;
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
     * Enforce a suspended `screen` node's declared field contract against the
     * submitted bag, returning a refusal or `null` to allow (#4477).
     *
     * The render half of `screen` always worked — the trigger response and
     * `GET …/runs/:runId/screen` carry `required` and `visibleWhen` intact, so
     * a renderer had everything it needed. There was no validation half:
     * `resume` accepted `{}` on a screen with an unconditional `required`
     * field, accepted a visible conditional field's value being absent, and
     * accepted keys the screen never declared — every one of them completing
     * the run. A client that skipped the dialog and posted here directly was
     * unconstrained by anything the flow author wrote.
     *
     * Scope, and the reasons for each edge:
     *
     *  - **Only `signal.variables`.** That is the screen's collected-values
     *    channel (the executor surfaces `fields`, the runner posts `inputs`).
     *    `signal.output` is the node-OUTPUT namespace, lands under
     *    `${nodeId}.${key}`, and belongs to the approval-style resume envelope
     *    — a different contract, not this one's to police.
     *  - **Only a screen that declares fields** — see
     *    {@link screenDeclaresInputContract}. An object-form screen and a
     *    message-only screen declare no keys, so they constrain none (the same
     *    pass-through `enforceActionParams` gives a param-less action).
     *  - **Never an engine-built signal.** The subflow output mapping and the
     *    `map` item handoff are the engine's own continuations; they carry
     *    author-named output variables, not a screen submission. This is the
     *    ONLY exemption, and it is spelled once: an absent signal is not a
     *    case here — `resume` normalises it to `{}` (commit 7307191db) — because a bare
     *    `if (!signal)` beside the flag was a second, unnamed spelling of the
     *    same exemption that let `resume(runId)` skip every `required` the
     *    author wrote.
     *
     * `visibleWhen` is evaluated against the SUBMITTED values first (layered
     * over the run's variables, so a predicate may reference a prior node),
     * because a hidden field's `required` must not fire — that is #3528's
     * dead-end reproduced server-side. An unevaluable predicate is reported and
     * treated as hidden: the client decides what the user saw, and a broken
     * predicate is not evidence a field was shown.
     */
    refuseInvalidScreenInput(
        run: SuspendedRun,
        runId: string,
        signal: ResumeSignal,
    ): AutomationResult | null {
        if ((signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] === true) return null;
        if (!screenDeclaresInputContract(run.screen)) return null;
        const fields = run.screen!.fields;

        const bag = (signal.variables ?? {}) as Record<string, unknown>;
        // Submitted values win over the snapshot: the predicate is about what
        // the user is filling in NOW, and the run's variables only supply the
        // wider context a `visibleWhen` may legitimately reference.
        const scope = new Map<string, unknown>(Object.entries(run.variables));
        for (const [k, v] of Object.entries(bag)) scope.set(k, v);

        const visibility = (field: ScreenFieldSpec): ScreenFieldVisibility => {
            try {
                return this.evaluateCondition(String(field.visibleWhen), scope, run.context);
            } catch (err) {
                // #6499 — BOTH spliced pieces were uncontrolled: the author's
                // own `visibleWhen` source (metadata text of any shape) and
                // the evaluator's thrown message (`evaluateCondition` composes
                // a deliberately multi-line one). Both go to the structured
                // slot; see `forgetSuspendedRun`'s catch above for the full
                // mechanism (#6299).
                //
                // #4632 verdict: FUNCTIONAL — stays `warn`: one field's
                // `required` is not enforced for one submission, the resume
                // caller reads the outcome directly, and nothing
                // claimed-persisted is involved.
                this.logger.warn(
                    `[automation] run '${runId}': screen field '${field.name}' has a visibleWhen that could not be ` +
                        `evaluated — its \`required\` is not enforced for this submission. The predicate and the ` +
                        `evaluator's failure are in this record's meta.`,
                    { visibleWhen: String(field.visibleWhen), ...describeThrownForLog(err) },
                );
                return undefined;
            }
        };

        const issues = validateScreenInputs(fields, bag, visibility);
        if (!issues.length) return null;

        const declared = declaredScreenFieldNames(fields);
        const summary = issues.map((i) => i.message).join('; ');
        // #6654 — the issue messages embed USER-SUBMITTED keys
        // (`validateScreenInputs`' `Unknown screen field "…"`,
        // screen-input-contract.ts), which nothing constrains against
        // newlines, so the findings ride the structured slot, never the
        // message; see `forgetSuspendedRun`'s catch for the full mechanism
        // (#6299). The returned INVALID_SCREEN_INPUT envelope below is
        // caller-facing refusal text, not a log record — it keeps the summary
        // (the envelope class is ruled elsewhere). #4632: FUNCTIONAL — stays
        // `warn`.
        this.logger.warn(
            `[automation] refused resume of run '${runId}': screen '${run.nodeId}' input violates its declared ` +
                `field contract — ${issues.length} issue(s); the field-level findings are in this record's meta.`,
            { issues },
        );
        return {
            success: false,
            code: 'INVALID_SCREEN_INPUT',
            error:
                `Invalid screen input: ${summary} — declared fields: ` +
                `${declared.map((n) => `'${n}'`).join(', ') || '(none)'}`,
            // [#37526] The same findings, one entry per finding, so a runner can place
            // each at its field in its own language rather than show `error`,
            // which names the screen's declared fields for logs and API callers.
            fields: issues.map(({ field, code, message }) => ({ field, code, message })),
        };
    }

    /**
     * Build the resume signal that maps a completed subflow child's output
     * into its parent — mirroring the synchronous path exactly: the engine's
     * standard `signal.output` merge lands it under `${subflowNodeId}.output`,
     * and `signal.variables` writes the bare `config.outputVariable` when the
     * child's context carries one (`$parentOutputVariable`).
     */
    buildSubflowResumeSignal(childContext: AutomationContext | undefined, childOutput: unknown): ResumeSignal {
        const outVar = (childContext as Record<string, unknown> | undefined)?.$parentOutputVariable;
        // Engine-built: `outVar` is the author's `config.outputVariable`, so the
        // reserved-name check would be a false positive on an oddly-named one.
        return engineBuilt({
            output: { output: childOutput ?? null },
            ...(typeof outVar === 'string' && outVar
                ? { variables: { [outVar]: childOutput ?? null } }
                : {}),
        });
    }

    /**
     * Up-bubble for the subflow chain: when a TERMINAL run carries
     * `$parentRunId`, resume that parent with this run's output. Recursion via
     * the parent's own terminal exit bubbles multi-level chains. Best-effort —
     * a failed parent continuation is logged, never thrown back at the
     * caller who resumed the child.
     *
     * [#18714] "Terminal" is two outcomes, not one. The completion path was the
     * only caller until this card, so a child that resumed to a REFUSAL left
     * its parent parked at the awaiting node forever — visible in
     * `listSuspendedRuns()`, resumable by nobody, because the child it waits on
     * no longer exists. The refusal arm calls this with `refusal` set; every
     * other thing this method does is identical on both outcomes.
     *
     * [#15556] Best-effort at the ENGINE layer only, since this call never
     * throws either way: on the `'stranded'` exit — the one #15556's ruling
     * names — it also records a {@link SubflowParentStrand} under the CHILD's
     * own run id in {@link SuspensionModule.subflowParentStrands}, so the caller who resumed
     * that child (`resumeInternal` returns before this method's caller sees
     * anything beyond `success: true`) can retrieve it via
     * {@link SuspensionModule.takeSubflowParentStrand} and tell its OWN caller the truth. The
     * two tolerated arms below (`RESUME_IN_PROGRESS` / `STORE_UNAVAILABLE`)
     * record nothing — #15556's ruling is scoped to the strand, and those two
     * stay the functional degradation the old verdict already had right.
     */
    async bubbleToParent(
        run: SuspendedRun,
        output: Record<string, unknown>,
        /** #4354 — this child's totals, credited to the parent's awaiting step. */
        summary?: FlowRunSummary,
        /**
         * [#18714] Set when this child finished `refused` rather than
         * `completed`. Everything about the bubble is unchanged — the same
         * mapped signal, the same best-effort contract, the same per-outcome
         * #4632 grading below — except that the parent ends on the child's
         * refusal instead of continuing past its awaiting node. Carried to
         * {@link SuspensionModule.resumeInternal} as its own argument, ⛔ never folded into
         * `sig`: the signal is the parent's variable map, and a refusal is
         * control flow, not a variable.
         */
        refusal?: ChildRunRefusal,
        /**
         * #33019 — this child's drop events (the ones its own terminal answer
         * carries), credited to the parent's awaiting step beside `summary`.
         */
        droppedFields?: readonly DroppedFieldsEvent[],
        /**
         * [ADR-0090 D10] The context this child's ending segment ran on: a
         * child ended through a delegation wakes its parent bounded as that
         * delegation (`./run-parent-delegation.ts`).
         */
        endingContext?: AutomationContext,
    ): Promise<void> {
        const ctx = run.context as Record<string, unknown> | undefined;
        const parentRunId = ctx?.$parentRunId;
        if (typeof parentRunId !== 'string' || !parentRunId) return;
        try {
            // A `map` child (ADR-0037 A2): hand the unit's output to the map
            // node + flag the completion, so on re-entry it records this item
            // and starts the next. A plain subflow child uses the 1:1 mapping.
            const mapNode = ctx?.$parentMapNode;
            const sig = typeof mapNode === 'string' && mapNode
                // Engine-built: these ARE the reserved handoff keys, and this is
                // the one writer allowed to set them (#3853 follow-up).
                ? engineBuilt({ variables: { [`${mapNode}.$mapItemOutput`]: output ?? null, [`${mapNode}.$mapItemDone`]: true } })
                : this.buildSubflowResumeSignal(run.context, output);
            carryChildEndingDelegation(sig, endingContext ?? run.context);
            const parentRes = await this.engineResumeInternal(parentRunId, sig, false, summary, refusal, droppedFields);
            if (!parentRes.success) {
                // #6499 — `parentRes.error` is the envelope field that carries
                // a failing node's / driver's text VERBATIM (#5912 left it
                // that way on purpose), so foreign newlines reach this message
                // second-hand; it goes to the structured slot. See
                // `forgetSuspendedRun`'s catch above for the full mechanism
                // (#6299).
                //
                // [#15556] The #4632 verdict is taken PER OUTCOME here, graded
                // by the engine's own discriminator and never by this seam's
                // guess at what went wrong upstream.
                //
                // The old verdict was FUNCTIONAL for the whole arm, on this
                // enumeration: "the parent either failed terminally (recorded
                // in run history) or stays visibly parked and resumable". A
                // reproduction of the composition the enumeration never
                // covered — a parent parked at a `subflow` node whose child
                // hosts an approval, resumed by the approvals decision door —
                // measured a THIRD outcome: `resumeInternal` answers
                // `{ success: false, status: 'stranded' }` (and no `code`),
                // because the parent consumed its suspension and then threw
                // downstream. That exit journals a repair snapshot and records
                // the parent `failed`, so the parent is neither parked nor
                // merely failed: nothing in the engine will ever move it again
                // and only {@link SuspensionModule.restoreConsumedSuspension} can re-arm it.
                //
                // That is AGENTS.md's DURABILITY class verbatim — persisted
                // state and runtime state disagree and nothing looks broken
                // from the outside: the approval row is durably terminal, the
                // child's own resume genuinely succeeded, and the decision
                // door therefore answered its caller success. ⛔ And the rule's
                // third legal answer (a failure handed to the CALLER is not a
                // degradation) does NOT apply: measured, no caller is told.
                //
                // ⛔ Deliberately NOT the whole arm. `RESUME_IN_PROGRESS` (a
                // replica is already advancing the parent) and
                // `STORE_UNAVAILABLE` (the parent's suspension was not
                // consumed, so it stays parked and the identical resume works
                // once the store recovers) are exactly the functional cases
                // the old verdict was right about, and escalating those is how
                // `error` becomes unreadable. `status === 'stranded'` is the
                // ONE exit that journalled a snapshot, so it is the one an
                // operator can and must act on.
                //
                // #15556 family ruling (#16472, maintainer 2026-09-07, decision
                // batch #76, option A): the LOG half stays exactly as it was
                // (below, unchanged) — the door's status code does not move —
                // and the strand is ALSO recorded here, under the CHILD's own
                // run id, so `takeSubflowParentStrand` can hand it to whichever
                // caller resumed that child. Not a widening of what this
                // method tells ITS OWN caller (still `void`, still never
                // thrown) — a sibling side-channel, read only by a caller that
                // asks for it by name.
                if (parentRes.status === 'stranded') {
                    this.subflowParentStrands.set(run.runId, {
                        runId: parentRunId,
                        repairable: true,
                        error: parentRes.error ?? 'unknown error',
                        // [#34638] The refusal the parent met, off its own
                        // result (`{}` when it met none) — so the caller that
                        // takes this strand tells WHY, not only THAT.
                        ...carriedRefusalOfResult(parentRes),
                    });
                    while (this.subflowParentStrands.size > MAX_CONSUMED_SUSPENSIONS) {
                        const oldest = this.subflowParentStrands.keys().next().value;
                        if (oldest === undefined) break;
                        this.subflowParentStrands.delete(oldest);
                    }
                    // THIRD argument per the `Logger` contract
                    // (`error(message, error?, meta?)`); the `Error` slot stays
                    // empty on purpose (#5575). The message owes the two things
                    // AGENTS.md's durability rule asks of an `error`: the
                    // CONSEQUENCE, concretely, and the FIX.
                    this.logger.error(
                        `[automation] subflow run '${run.runId}' completed, but its parent run ` +
                            `'${parentRunId}' is STRANDED — the parent consumed its suspension and then failed ` +
                            `downstream, so no resume, timer or restart will move it again, while this child's ` +
                            `resumer (an approvals decision door, a wait timer) was told the resume SUCCEEDED and ` +
                            `nothing else reports the parent. Repair it with ` +
                            `restoreConsumedSuspension('${parentRunId}') and re-issue the continuation. The ` +
                            `parent's failure envelope is in this record's meta.`,
                        undefined,
                        { error: parentRes.error ?? 'unknown error', parentRunId, status: parentRes.status },
                    );
                } else {
                    // #4632 verdict: FUNCTIONAL — stays `warn`, unchanged: on
                    // every other exit nothing claimed-persisted fails to land
                    // — the parent either failed terminally (recorded in run
                    // history) or stays visibly parked and resumable — and the
                    // child's own completion, which is what its resumer was
                    // told, is genuine.
                    this.logger.warn(
                        `[automation] subflow run '${run.runId}' completed but resuming parent '${parentRunId}' ` +
                            `failed — the parent's failure envelope is in this record's meta.`,
                        { error: parentRes.error ?? 'unknown error' },
                    );
                }
            }
        } catch (err) {
            // #6499 — thrown text to the structured slot; see
            // `forgetSuspendedRun`'s catch above for the full mechanism
            // (#6299). #4632 verdict: FUNCTIONAL — stays `warn`, the same
            // consequence envelope as the branch above: the parent's
            // suspension was either consumed with a recorded outcome or
            // survives parked and resumable; nothing reads as success that
            // is not.
            this.logger.warn(
                `[automation] subflow run '${run.runId}' completed but resuming parent '${parentRunId}' ` +
                    `threw — the thrown failure is in this record's meta.`,
                describeThrownForLog(err),
            );
        }
    }

    /** Build a refusal from {@link SuspensionModule.restoreConsumedSuspension}. */
    refuseRestore(
        runId: string,
        refusal: SuspensionRestoreRefusal,
        reason: string,
    ): SuspensionRestoreResult {
        return { restored: false, runId, refusal, reason };
    }

    /** The body of `AutomationEngine#getSuspendedScreen`; the method's docblock there is its contract. */
    async getSuspendedScreen(runId: string): Promise<ScreenSpec | null> {
        return (await this.loadSuspendedRun(runId))?.screen ?? null;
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
     * [#38876] Judge the branches still running beside a pause this run has
     * just stored: when one of them later suspends too, or ends in a branch or
     * region refusal, the parked run cannot carry it and is failed where it
     * waited (claimed as a resume claims it, its ancestors failed, every
     * child run the suspensions parked cancelled), and a failed descendant
     * left for this run by an ancestor walk that could not read its pause yet
     * fails it too. Armed by the three places that store a pause, after they
     * stored it, and never awaited, so it neither delays the pause nor waits
     * on a branch that never settles; it never rejects: a fault in it is said
     * at `error`.
     */
    watchLateBranches(runId: string, signal: FlowSuspendSignal): Promise<void> {
        // The body lives in ./late-branch-watch.ts.
        const host: ThisParameterType<typeof watchLateBranches> = {
            resuming: this.resuming,
            pendingAncestorFailures: this.pendingAncestorFailures,
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            loadSuspendedRun: (...a) => this.loadSuspendedRun(...a),
            claimAdvance: (...a) => this.claimAdvance(...a),
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            failSuspendedRun: (...a) => this.failSuspendedRun(...a),
            consumedSuspensions: this.consumedSuspensions,
            recordLog: (...a) => this.recordLog(...a),
            resolveSuspensionChainForCancel: (...a) => this.resolveSuspensionChainForCancel(...a),
            cancelRun: (...a) => this.cancelRun(...a),
            logger: this.logger,
        };
        return watchLateBranches.call(host, runId, signal);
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
         * {@link SuspensionModule.claimAdvance} has ALREADY removed the durable row as its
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
     * {@link SuspensionModule.forgetSuspendedRun} is the one eviction site, and it runs in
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
     * {@link SuspensionModule.listSuspendedRuns} — synchronous, cache-only, and the one listing
     * on the `AutomationService` spec contract — and
     * {@link SuspensionModule.listSuspendedRunsDurable}, which deliberately appends map entries
     * the durable list lacks. After the other replica COMPLETES the run both
     * report a phantom: a finished run listed as suspended, whose
     * {@link SuspensionModule.getSuspendedScreen} answers `null`, so a consumer that lists and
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
     * {@link SuspensionModule.forgetSuspendedRun} because it is the choke point every
     * CONSUMPTION passes through, and an eviction is not a consumption — this
     * process consumed nothing, the replica that did fired its own. Firing one
     * here would tear down a pause twice, once per replica.
     *
     * ## The two guards, and why each is load-bearing
     *
     *  - **no store** — the map IS the authority (`loadSuspendedRunStrict`
     *    returns from it directly), so there is no second reader to be wrong
     *    about and nothing may be dropped.
     *  - **{@link SuspensionModule.cacheOnlySuspensions}** — a run whose durable save failed was
     *    never handed to the store, so the store's "no row" is SILENCE about it
     *    rather than an answer (#13617). Evicting on that would convert
     *    {@link SuspensionModule.persistSuspendedRun}'s documented degradation — a failed save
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
     * [#14333] Say ONCE, per engine instance, that resume idempotency is
     * in-process only.
     *
     * #4632 verdict: FUNCTIONAL — `warn`, not `error`. Nothing that claims to
     * be persisted fails to land here; what is smaller than advertised is a
     * GUARANTEE, and the next person to run two replicas finds out the way
     * this line says they will. Byte-for-byte the call {@link AutomationEngine.claim}'s
     * missing-ledger branch makes one screen up, and for the same reason: a
     * silent fallback hides a permanently weakened guarantee, while an
     * `error` here would train everyone to skim `error`.
     */
    private warnAdvanceClaimDegraded(cause: string): void {
        // The body lives in ./dispatch-claims.ts (#25222).
        const readAdvanceClaimDegradationWarned = () => this.advanceClaimDegradationWarned;
        const writeAdvanceClaimDegradationWarned = (v: SuspensionModule['advanceClaimDegradationWarned']) => { this.advanceClaimDegradationWarned = v; };
        const host: ThisParameterType<typeof warnAdvanceClaimDegraded> = {
            get advanceClaimDegradationWarned() { return readAdvanceClaimDegradationWarned(); },
            set advanceClaimDegradationWarned(v) { writeAdvanceClaimDegradationWarned(v); },
            logger: this.logger,
        };
        warnAdvanceClaimDegraded.call(host, cause);
    }

    /** `AutomationEngine#rootRunOf`; the method's docblock there is its contract. */
    rootRunOf(context: AutomationContext | undefined): RootRun | undefined {
        return readRootRun(context);
    }

    /** `AutomationEngine#recordRunOf`; the method's docblock there is its contract. */
    recordRunOf(context: AutomationContext | undefined): RecordRun | undefined {
        return readRecordRun(context);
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
     * Read through {@link SuspensionModule.readSuspendedRuns}, the same merge
     * {@link SuspensionModule.listSuspendedRunsDurable} serves, with one difference: an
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

    /** `AutomationEngine#resume`; the method's docblock there is its contract. */
    resume(runId: string, signal?: ResumeSignal): Promise<AutomationResult> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resume> = {
            refuseGatedResume: (...a) => this.refuseGatedResume(...a),
            resumeInternal: (...a) => this.engineResumeInternal(...a),
        };
        return resume.call(host, runId, signal);
    }

    /**
     * The resume gate (#3801): decide whether `signal` may continue the run
     * `runId` is parked on, returning a refusal result or `null` to allow.
     *
     * Keyed on the SUSPENDED NODE, not the caller or the route — an `approval`
     * pause continues only through `ApprovalService` (which records the
     * decision and enforces the slate), while a `screen` pause stays open to
     * the flow-runner that owns it. The service-side resume proves itself with
     * an in-process symbol the transport cannot mint from a JSON body.
     *
     * Resolves the EFFECTIVE suspension first: a run parked on a `subflow` or
     * `map` node is really waiting on a CHILD run, so the gate follows that
     * chain and judges the node the signal lands on (subflow) or would advance
     * past (map) — see {@link LINKED_RUN_PREFIXES}. A run it cannot resolve at
     * all (unknown run id, nothing suspended, no resolvable node type) is left to
     * `resumeInternal`, which reports the machine-state error — the gate speaks
     * to authorization, and to the one machine-state fact only its chain walk
     * can see.
     *
     * **That fact is a skip (#27877).** When the chain passes a `map` link
     * whose item child is still suspended, continuing the id the caller holds
     * would re-run the map and advance it PAST that item without running it —
     * the parent completes and the item's suspension is left behind, orphaned.
     * Authority is judged first, so a service-owned item keeps its 403; an item
     * open to this route is refused with a coded 409 naming the child run id to
     * resume instead, before any state is touched. A `subflow` link is not a
     * skip — the signal is delegated to the child — and is unchanged. A map
     * whose item row is gone answers by that item's run history (#27971):
     * `cancelled` hands {@link SuspensionModule.resume} a continuation that records the item's
     * marker; anything else is refused with the same code.
     *
     * **An UNDECLARED node type is refused, not deferred** (#5561 step two). It
     * used to be let through on the schema default's inherited `'any'`; a pause
     * whose type never stated who may continue it is now closed until its author
     * states it. The refusal says WHICH of the two reasons applies, because they
     * ask opposite things of the reader: a declared `'service'` node is working
     * exactly as designed and the caller must go through the owning service,
     * while an undeclared one is a missing one-line declaration on a descriptor
     * and the fix belongs to whoever registered it. Emitting the `'service'`
     * wording for both would tell an author their node declares something it
     * never declared — the failure mode this whole issue is about, restated as a
     * log line.
     */
    private refuseGatedResume(runId: string, signal?: ResumeSignal): Promise<AutomationResult | GatedResumeContinuation | null> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof refuseGatedResume> = {
            resolveSuspensionChain: (...a) => this.resolveSuspensionChain(...a),
            resolveSuspendedNodeType: (...a) => this.resolveSuspendedNodeType(...a),
            resolveResumeAuthority: (...a) => this.resolveResumeAuthority(...a),
            resolveDeclaredResumeAuthority: (...a) => this.resolveDeclaredResumeAuthority(...a),
            getRun: (...a) => this.getRun(...a),
            logger: this.logger,
        };
        return refuseGatedResume.call(host, runId, signal);
    }

    /**
     * Refuse a suspension the node type never declared it could produce — the
     * runtime half of `supportsPause` (#6667, from #5703).
     *
     * Returns a guard refusal when the node type publishes a descriptor whose
     * (alias-resolved) `supportsPause` is not `true` and its executor just
     * returned `suspend: true`; `null` when there is nothing to refuse.
     *
     * ## Why refuse rather than pause-and-log
     *
     * Honouring the pause and logging `error` was the alternative, and it loses
     * on consequence. A type that leaves `supportsPause` false is, in the same
     * breath, a type `check:resume-authority-declared` does not gate and
     * {@link ExtensionsModule.warnIfResumeAuthorityUndeclared} does not warn about — both key on
     * `supportsPause: true` — so it almost certainly declares no
     * `resumeAuthority` either, and since #5561 step two an undeclared authority
     * resolves to `'service'`: the generic resume route REFUSES every pause it
     * creates. Honouring the suspension therefore writes a durable continuation
     * for a run that nothing can continue, and the `error` line is printed in the
     * process that paused — hours or a restart before anyone tries to resume and
     * gets a `PERMISSION_DENIED` that names `resumeAuthority`, not the
     * `supportsPause` that actually caused it. That is Prime Directive #10
     * exactly: advertising a capability (a resumable pause) the runtime does not
     * deliver, discovered by someone who cannot connect it back.
     *
     * Refusing fails the run at the moment of the mistake, in the process that
     * made it, with the failure handed to the run's own caller and NOTHING
     * durable written — and the message names the one-line fix. It is the same
     * direction #5561 chose for the neighbouring guess: the loud mistake is
     * discoverable by the person who made it; the silent one is not.
     *
     * No log line is emitted here, deliberately. This is AGENTS.md's third legal
     * answer under "Degradation log levels" — a failure handed to the CALLER is
     * not a degradation, and the run's own `failed` history row already carries
     * the message. A `logger.error` on top would fire once per execution of a
     * mis-declared node, which is what makes `error` unreadable.
     *
     * ## What it does NOT judge
     *
     *  - **The inverse.** `supportsPause: true` on a type that never suspends is
     *    not a mismatch: the declaration is a capability, not an obligation, and
     *    `wait` legitimately returns without suspending when its condition is
     *    already met.
     *  - **Silence.** A node type that publishes NO descriptor declares nothing —
     *    not even `false` — so there is no declaration for this gate to enforce,
     *    and `NodeExecutor.descriptor` is optional by contract. Its pauses are
     *    already fail-closed at the other end (#5561: an absent descriptor means
     *    an absent `resumeAuthority`, so the generic route refuses them and says
     *    so). Refusing here as well would delete that behaviour, which
     *    `resume-authority-gate.test.ts`'s `bare_pause` case pins on purpose.
     */
    refuseUndeclaredSuspension(nodeType: string): NodeExecutionResult | null {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof refuseUndeclaredSuspension> = {
            resolveCanonicalDescriptor: (...a) => this.resolveCanonicalDescriptor(...a),
        };
        return refuseUndeclaredSuspension.call(host, nodeType);
    }

    /**
     * The `resumeAuthority` in force for a node type: what it declared, or
     * {@link RESUME_AUTHORITY_WHEN_UNDECLARED} when it declared nothing.
     *
     * **The fallback is the whole of #5561 step two.** With no schema default on
     * `resumeAuthority` (step one), an undeclared descriptor arrives with the key
     * absent and this is the ONE place that resolves it — so this single
     * expression is where "a pause nobody claimed" is either open to the world or
     * closed to everyone. It used to resolve `'any'`, inherited from the schema
     * default step one removed; it now resolves `'service'`, and a pause whose
     * node type never stated who may continue it is refused on the generic route
     * until its author says otherwise.
     *
     * That is the direction #3823 was decided in: ADR-0044 pointed a revise edge
     * at a generic `wait`, `wait` is legitimately `'any'`, and the pause standing
     * in a service-owned position inherited a fail-open value nobody chose. The
     * cost of guessing wrong is asymmetric — guessing `'any'` walks past a
     * decision nothing recorded, guessing `'service'` returns a refusal that names
     * the one-line fix — so the guess is made in the direction that is loud
     * instead of the direction that is silent.
     */
    private resolveResumeAuthority(nodeType: string): NonNullable<ActionDescriptor['resumeAuthority']> {
        return this.resolveDeclaredResumeAuthority(nodeType) ?? RESUME_AUTHORITY_WHEN_UNDECLARED;
    }

    /**
     * Follow the linked-run chain from `runId` to the suspension whose node
     * actually governs a resume — see {@link LINKED_RUN_PREFIXES}. Returns every
     * suspension the walk loaded, the caller's own first: the LAST one, not the
     * id the caller holds, is what a resume really continues (or skips past),
     * and each `map:` link with a successor is an item still parked under it
     * (#27877). Empty when nothing is suspended under that id; stops at the
     * last resolvable link when a child row is gone (that run is where
     * `resumeInternal` will continue). The caller's own id is seen before the
     * walk starts, so a corrupt correlation cycle back to it ends the chain
     * there instead of listing the caller's run again as its own child.
     */
    private resolveSuspensionChain(runId: string): Promise<SuspendedRun[]> {
        return this.walkSuspensionChain(runId, (id) => this.loadSuspendedRun(id));
    }

    /** The one chain walk behind {@link SuspensionModule.resolveSuspensionChain} and
     *  {@link SuspensionModule.resolveSuspensionChainForCancel}; `load` answers `null` to stop. */
    private async walkSuspensionChain(
        runId: string,
        load: (runId: string) => Promise<SuspendedRun | null>,
    ): Promise<SuspendedRun[]> {
        const seen = new Set<string>([runId]);
        const chain: SuspendedRun[] = [];
        let run = await load(runId);
        for (let depth = 0; run && depth < MAX_SUSPENSION_CHAIN_DEPTH; depth++) {
            chain.push(run);
            const correlation = run.correlation;
            const prefix = typeof correlation === 'string'
                ? LINKED_RUN_PREFIXES.find(p => correlation.startsWith(p))
                : undefined;
            if (!prefix) return chain;
            const childRunId = correlation!.slice(prefix.length);
            if (!childRunId || seen.has(childRunId)) return chain;
            seen.add(childRunId);
            run = await load(childRunId);
        }
        // The depth bound stopped the walk on a run it loaded but never read.
        if (run) chain.push(run);
        return chain;
    }

    /** Read a suspended run from the hot cache, falling back to the durable
     *  store. Read-only — never consumes the suspension.
     *
     *  Degrading form: a store read failure becomes `null`, i.e. "no such run".
     *  Correct for the incidental readers (a gate lookup, a screen fetch) that
     *  only need a best-effort answer. NOT correct for {@link SuspensionModule.resumeInternal},
     *  which must tell a dead run from an unreachable store — it uses
     *  {@link SuspensionModule.loadSuspendedRunStrict}. */
    private loadSuspendedRun(runId: string): Promise<SuspendedRun | null> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof loadSuspendedRun> = {
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
        };
        return loadSuspendedRun.call(host, runId);
    }

    /** {@link SuspensionModule.loadSuspendedRun} without the degradation: a store read failure
     *  THROWS instead of reading as "no such run".
     *
     *  [#13617] STORE-AUTHORITATIVE. When a {@link SuspendedRunStore} is
     *  configured, the store answers and {@link SuspensionModule.suspendedRuns} answers only for
     *  a run the store never accepted ({@link SuspensionModule.cacheOnlySuspensions}). It used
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
     *  (which node does this resume continue from) and {@link SuspensionModule.hasSuspendedRun}
     *  (the approvals pre-flight that decides whether to record a decision at
     *  all), so one seam settles both.
     *
     *  ⛔ NOT a re-ordering of the resume path. The suspension is still consumed
     *  before `traverseNext` and {@link SuspensionModule.forgetSuspendedRun} is untouched —
     *  the #13937 shape-4 ruling (maintainer 2026-09-01) keeps that order, for
     *  exactly-once across a crash. This changes only WHICH suspension is
     *  read, never when it is consumed.
     *
     *  A run read out of {@link SuspensionModule.suspendedRuns} (no store, or a run the store
     *  never accepted) is handed out as a store hands a row: the same record
     *  with its own copy of `variables`. So a resume that writes into its
     *  values changes neither the held pause nor a value the parked run
     *  shares (the trigger's record, the paused log entry). */
    loadSuspendedRunStrict(runId: string): Promise<SuspendedRun | null> {
        // The body lives in ./run-resume.ts (#25222).
        const readStore = () => this.store;
        const host: ThisParameterType<typeof loadSuspendedRunStrict> = {
            get store() { return readStore(); },
            suspendedRuns: this.suspendedRuns,
            cacheOnlySuspensions: this.cacheOnlySuspensions,
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            logger: this.logger,
        };
        return loadSuspendedRunStrict.call(host, runId);
    }

    /**
     * [#26477, #28405] The one classification the resume and its pre-flight
     * share — the body the run resumes on and its parked node, or the cause it
     * can never continue. The body lives in ./run-resume.ts; its docblock is
     * the contract.
     */
    private resolveResumeTarget(
        runId: string,
        run: Pick<SuspendedRun, 'flowName' | 'nodeId' | 'flowChecksum'>,
    ): ReturnType<typeof resolveResumeTarget> {
        const host: ThisParameterType<typeof resolveResumeTarget> = {
            flows: this.flows,
            flowChecksumOf: (...a) => this.flowChecksumOf(...a),
            recoverStoredFlow: (...a) => this.recoverStoredFlow(...a),
            heldFlowVersion: (...a) => this.heldFlowVersion(...a),
        };
        return resolveResumeTarget.call(host, runId, run);
    }

    /**
     * @param skipBubble - Set when the caller is the subflow DELEGATION path,
     *   which continues the parent itself after the child completes — the
     *   child's own up-bubble must stay off so the parent isn't resumed twice.
     * @param childSummary - #4354: totals of the child run whose completion
     *   triggered this resume (the up-bubble path), credited to the awaiting step.
     * @param childRefusal - [#18714] Set ONLY by {@link SuspensionModule.bubbleToParent}'s
     *   refusal arm: the child this run is parked on finished `refused`, so
     *   this run must refuse too instead of continuing past its `subflow` /
     *   `map` node. Carried as a parameter rather than on the resume signal
     *   because it is engine-internal control flow, not data the parent's
     *   variable map should ever see — the reserved-name guard
     *   (`applyResumeSignal`) polices that map, and a refusal is not a variable.
     * @param childDroppedFields - #33019: the drop events of the child run
     *   whose completion triggered this resume (the up-bubble path), folded
     *   onto the awaiting step beside `childSummary`. A parameter for the same
     *   reason: the parent's answer reads them from its steps, never from its
     *   variable map.
     */
    resumeInternal(
        runId: string,
        // Never `undefined` past the public door: `resume` normalises an
        // absent caller signal to `{}` (commit 7307191db), and the engine's own
        // continuations (subflow delegation / up-bubble, `map` re-entry)
        // always hand over a built signal. Typed so, the chokepoints below
        // cannot grow a falsy-signal branch again.
        signal: ResumeSignal,
        skipBubble: boolean,
        childSummary?: FlowRunSummary,
        childRefusal?: ChildRunRefusal,
        childDroppedFields?: readonly DroppedFieldsEvent[],
    ): Promise<AutomationResult> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof resumeInternal> = {
            resuming: this.resuming,
            advancingRuns: this.collaborators.advancingRuns,
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
            resolveResumeTarget: (...a) => this.resolveResumeTarget(...a),
            flowChecksumOf: (...a) => this.flowChecksumOf(...a),
            settleUnresumableSuspension: (...a) => this.settleUnresumableSuspension(...a),
            creditChildRun: (...a) => this.creditChildRun(...a),
            loadSuspendedRun: (...a) => this.loadSuspendedRun(...a),
            resumeInternal: (...a) => this.engineResumeInternal(...a),
            persistSuspendedRun: (...a) => this.persistSuspendedRun(...a),
            watchLateBranches: (...a) => this.watchLateBranches(...a),
            failSuspendedRun: (...a) => this.failSuspendedRun(...a),
            consumedSuspensions: this.consumedSuspensions,
            buildSubflowResumeSignal: (...a) => this.buildSubflowResumeSignal(...a),
            refuseInvalidScreenInput: (...a) => this.refuseInvalidScreenInput(...a),
            cloneVariablesAtPause: (...a) => this.cloneVariablesAtPause(...a),
            resolveDecisionSegmentContext: (...a) => this.resolveDecisionSegmentContext(...a),
            claimAdvance: (...a) => this.claimAdvance(...a),
            evictConsumedSuspension: (...a) => this.evictConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            executeNode: (...a) => this.executeNode(...a),
            traverseNext: (...a) => this.traverseNext(...a),
            recordLog: (...a) => this.recordLog(...a),
            bubbleToParent: (...a) => this.bubbleToParent(...a),
            finishRefusedRun: (...a) => this.finishRefusedRun(...a),
            journalConsumedSuspension: (...a) => this.journalConsumedSuspension(...a),
            failAncestors: (...a) => this.failAncestors(...a),
            renderFlowTerminalMessage: (...a) => this.renderFlowTerminalMessage(...a),
        };
        return resumeInternal.call(host, runId, signal, skipBubble, childSummary, childRefusal, childDroppedFields);
    }

    /** `AutomationEngine#takeSubflowParentStrand`; the method's docblock there is its contract. */
    takeSubflowParentStrand(childRunId: string): SubflowParentStrand | undefined {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof takeSubflowParentStrand> = {
            subflowParentStrands: this.subflowParentStrands,
        };
        return takeSubflowParentStrand.call(host, childRunId);
    }

    /**
     * Terminally fail a suspended run: consume its continuation and record a
     * `failed` log so it stops surfacing as resumable. Used when a subflow
     * descendant fails — the ancestor awaiting it can never be resumed.
     *
     * [#15222] **And journal the pause it consumes, when the descendant whose
     * failure got us here is itself repairable.** This consumption is exactly
     * as terminal as the one `resumeInternal`'s catch arm makes — the paused
     * row is deleted, `resume` then answers `RUN_NOT_FOUND` and `cancelRun` is
     * a no-op — so leaving no snapshot left the operator exit reaching the
     * stranded leaf and NOTHING above it: restoring the leaf completed it into
     * an ancestor that never continues. The journal is written from the same
     * one producer ({@link SuspensionModule.journalConsumedSuspension}) and carried into the
     * durable terminal row by the same third argument to
     * `RunModule#recordLog` as the strand's own, so a chain is repairable from any
     * replica and across a restart, not only from this process's memory.
     *
     * @param repairableDescendant - The descendant run whose failure consumed
     *   this pause, and ONLY when a consumed-suspension snapshot is held for
     *   it. `undefined` journals nothing, which is the honest answer for a
     *   cascade nothing can re-arm from below: re-arming an ancestor whose
     *   descendant is beyond repair promises a chain repair that cannot be
     *   completed, and an operator acting on that promise resumes the ancestor
     *   past a nested node whose child never ran.
     *
     * ⛔ The snapshot is taken BEFORE `forgetSuspendedRun`, from a `run` no
     * traversal has touched: this seam is reached with the pause still live
     * (the ancestor never resumed at all, or — on the delegation path — its
     * own resume has not passed the consumption point yet), so `run.steps` is
     * the pause's own step log and `run.variables` the pause's own scope. That
     * is why there is no {@link SuspensionModule.cloneVariablesAtPause} here: the #15660
     * aliasing hazard is a FAILED ATTEMPT writing through a shared scope
     * object, and no attempt has run against this run.
     */
    private failSuspendedRun(
        run: SuspendedRun,
        error: string,
        repairableDescendant?: string,
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof failSuspendedRun> = {
            journalConsumedSuspension: (...a) => this.journalConsumedSuspension(...a),
            forgetSuspendedRun: (...a) => this.forgetSuspendedRun(...a),
            recordLog: (...a) => this.recordLog(...a),
        };
        return failSuspendedRun.call(host, run, error, repairableDescendant);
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
    private cloneVariablesAtPause(run: SuspendedRun, runId: string): SuspendedRun['variables'] {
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
     *    {@link SuspensionModule.cloneVariablesAtPause} before the failed attempt ran. The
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
    private journalConsumedSuspension(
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
     * {@link SuspensionModule.restoreConsumedSuspension} so that {@link SuspensionModule.inspectConsumedSuspension}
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
     * ({@link SuspensionModule.rowSupersedesJournal}). When they describe different pauses,
     * the newest strand wins — a hot copy whose own write never landed
     * (`persisted` is not `'landed'`: the #13617 exception, a row the store
     * was never handed says nothing) beats the older row, and a landed hot
     * copy yields to the later strand another replica recorded. A row with
     * neither a snapshot nor a drop notice is "the run moved on" only for a
     * hot copy whose write did land — that copy is then stale rather than
     * honoured. A hot copy answers alone where there is no row to ask: no
     * store, no run history, a write that never landed or is still in flight.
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
     *   caller (each caller owns its own outage posture for that read).
     */
    private resolveConsumedSuspensionWitnesses(
        runId: string,
        terminal: RunRecord | null,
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
     * same two witnesses {@link SuspensionModule.resolveConsumedSuspensionWitnesses} reconciles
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
     *   reported here because {@link SuspensionModule.restoreOneConsumedSuspension} takes the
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
     * One run's half of {@link SuspensionModule.restoreConsumedSuspension}: every guard, both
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
            loadSuspendedRunStrict: (...a) => this.loadSuspendedRunStrict(...a),
            logger: this.logger,
            get store() { return readStore(); },
            resolveConsumedSuspensionWitnesses: (...a) => this.resolveConsumedSuspensionWitnesses(...a),
            consumedSuspensions: this.consumedSuspensions,
            getRun: (...a) => this.getRun(...a),
            persistSuspendedRun: (...a) => this.persistSuspendedRun(...a),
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

    /**
     * Walk a failed run's `$parentRunId` chain and fail each suspended
     * ancestor (see {@link SuspensionModule.failSuspendedRun}). Bounded so a corrupt context
     * can't loop forever.
     *
     * [#15222] Each hop carries the run BELOW it, so every ancestor's pause is
     * journalled for as long as the thing under it is repairable — the leaf on
     * the first hop, the ancestor this walk just journalled on every hop after
     * it. The chain therefore stays restorable to its full depth by induction,
     * and stops being journalled at the exact hop where re-arming would stop
     * being honest (an evicted journal, a store that dropped the snapshot).
     *
     * @param strandedRunId - The run that stranded and started this cascade.
     *   Omitted by a caller that has no repairable run below the walk.
     */
    private failAncestors(
        context: AutomationContext | undefined,
        error: string,
        strandedRunId?: string,
    ): Promise<void> {
        // The body lives in ./run-resume.ts (#25222).
        const host: ThisParameterType<typeof failAncestors> = {
            loadSuspendedRun: (...a) => this.loadSuspendedRun(...a),
            failSuspendedRun: (...a) => this.failSuspendedRun(...a),
            consumedSuspensions: this.consumedSuspensions,
        };
        return failAncestors.call(host, context, error, strandedRunId);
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
     * body of {@link SuspensionModule.listSuspendedRunsDurable}, and the read the §7.3 disable
     * guard takes through {@link SuspensionModule.parkedRunsOf}, so the listing and the guard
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
