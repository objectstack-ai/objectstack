// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 2] The dispatch claims of `AutomationEngine`, and the state
 * behind them: the persisted dispatch ledger and its in-process fallback, the
 * two once-per-engine degradation flags, the run each caller's context last
 * started, and the per-kernel scheduled-work policy. Missed scheduled runs are
 * judged against that ledger here too.
 *
 * {@link DispatchModule} OWNS that state. The engine builds one in its
 * constructor and keeps it in a private field; each public dispatch member of
 * the engine is a one-line delegation to the method of the same name here, and
 * the method's docblock on the engine is its contract. The module reads four
 * things it does not own, each through a getter thunk or a forwarding arrow the
 * engine hands its constructor, read at call time: its flow map, its run store
 * and run-log bound, and its run log writer; and the engine's logger, off the
 * collaborators holder the engine hands it by reference (#38905 item 6).
 *
 * The claims of runs that pause are kept by {@link PausedDispatches}
 * (./paused-dispatches.ts), over the ledger here.
 *
 * {@link slotKeyedRunStore} is not dispatch state: it is the run store's view,
 * kept in this file as a free function until the suspension cluster moves.
 *
 * The module imports `engine.ts` for nothing, so the two modules form no
 * evaluation cycle; it imports `./engine-collaborators.ts` for a type only.
 * `index.ts` re-exports nothing from this module.
 */

import type { AutomationContext, Logger, ScheduledWorkState } from '@objectstack/spec/contracts';
import type { FlowParsed } from '@objectstack/spec/automation';
import { resolveScheduledWorkPolicy, scheduledWorkDisabledReason, type ScheduledWorkPolicy } from '@objectstack/types';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { qualifiedFlowKey, unfiledFlowKey, type FlowSlotTable } from './flow-slots.js';
import { flowSlotRunStore } from './flow-slot-run-store.js';
import type { EngineCollaborators } from './engine-collaborators.js';
import { buildRunTrigger, missedRunId } from './engine-run-trigger.js';
import type { SuspendedRunStore } from './engine-resume.js';
import type { RunModule } from './engine-run.js';
import type { SuspensionModule } from './engine-suspension.js';
import type { AutomationEngineOptions } from './engine-run-log.js';
import {
    IN_PROCESS_DISPATCH_CLAIM_TTL_MS,
    type FlowDispatchStore,
    type FlowDispatchClaim,
    type FlowDispatchOutcome,
    type MissedScheduledRun,
    type MissedRunOutcome,
    type PausedDispatchFailure,
    type PausedRunState,
} from './engine-dispatch-store.js';
import { PausedDispatches, pausedRunChange, releasedClaim } from './paused-dispatches.js';

/** The dispatch claims of one `AutomationEngine`, and the state they read. */
export class DispatchModule {
    /** [#19834] Per-kernel policy override; see {@link AutomationEngineOptions.scheduledWorkPolicy}. */
    private readonly scheduledWorkPolicy: AutomationEngineOptions['scheduledWorkPolicy'];
    /**
     * Optional persisted dispatch-claim ledger (#10220). When set, `claim()`
     * checks-and-records against `sys_flow_dispatch` so trigger dispatch dedup
     * survives kernel rebuild; when absent, `claim()` degrades to the
     * in-process map below — honestly, with a one-time warning.
     */
    private flowDispatchStore: FlowDispatchStore | null = null;
    /**
     * In-process dispatch-claim fallback: key → claim time (epoch ms) and the
     * outcome it settled to (#14501), `null` while unsettled. Used when no
     * persisted ledger is attached, and per-key when the ledger errors.
     * Entries expire after {@link IN_PROCESS_DISPATCH_CLAIM_TTL_MS}.
     */
    private readonly inProcessDispatchClaims = new Map<
        string,
        { at: number; outcome: PausedRunState | null; runId?: string | null }
    >();
    /** What the claims of runs that pause say: see ./paused-dispatches.ts. */
    readonly paused: PausedDispatches;
    /**
     * Whether this engine has already said its dispatch dedup is in-process
     * only (#10220). Once per instance: a silent fallback hides a permanently
     * weakened guarantee, but repeating it every sweep tick is log spam.
     */
    private dispatchClaimDegradationWarned = false;
    /**
     * [#14501] Whether this engine has already said that its attached ledger
     * records no claim OUTCOMES — same once-per-instance reason as the field
     * above: a silent fallback hides a permanently weakened guarantee,
     * repeating it per replay is log spam.
     */
    private dispatchOutcomeDegradationWarned = false;
    /**
     * [ADR-0162 Execution item 8] The run each context object handed to
     * `AutomationEngine#execute` last started, keyed by that object. A run that
     * completes, fails or refuses inside the call answers no `runId` (the
     * contract sets it on a paused run only), so a delegating node that must
     * record the child run it started asks {@link runStartedFor} with the
     * context it passed. Weakly held: an entry lives as long as the caller
     * keeps its context.
     */
    private readonly runsStartedByContext = new WeakMap<object, string>();

    /**
     * @param options the engine's construction options; only `scheduledWorkPolicy` is read.
     * @param collaborators the engine's holder of its logger, read when a claim says something.
     * @param flows the engine's registered flows, read when a missed run is recorded.
     * @param suspension the engine's suspensions: the run store, read when the missed-run bound is asked, and whether a run is parked, in the store or in this process alone.
     * @param runs the engine's runs: the run-log bound, read when the store declares no cap; the run log writer, which records a missed run; and the run reader, asked for the status of a run that is not parked.
     */
    constructor(
        options: Pick<AutomationEngineOptions, 'scheduledWorkPolicy'> | undefined,
        private readonly collaborators: EngineCollaborators,
        private readonly flows: () => ReadonlyMap<string, FlowParsed>,
        private readonly suspension: () => Pick<SuspensionModule, 'readStore' | 'hasSuspendedRun'>,
        private readonly runs: () => Pick<RunModule, 'readMaxLogSize' | 'recordLog' | 'getRun'>,
    ) {
        this.scheduledWorkPolicy = options?.scheduledWorkPolicy;
        this.paused = new PausedDispatches({
            recordsPauses: () => this.recordsPauses(),
            claim: (key) => this.claim(key),
            settlePausedRun: (...a) => this.settlePausedRun(...a),
            releasePausedRun: (...a) => this.releasePausedRun(...a),
            readClaim: (key) => this.readClaim(key),
            readPausedClaims: (...a) => this.readPausedClaims(...a),
            parkedRuns: (runIds) => this.parkedRuns(runIds),
            runStatus: async (runId) => (await this.runs().getRun(runId, { strict: true }))?.status,
            reportUnread: (err) => this.logger().warn(
                '[automation] what became of runs that paused could not be read or written against the dispatch claims, ' +
                    'so a claim may still say that its run waits. The next read of the claim tries again. The failure is ' +
                    "in this record's meta.",
                describeThrownForLog(err),
            ),
        });
    }

    /** The engine's logger, off the collaborators holder. */
    private logger(): Logger {
        return this.collaborators.logger;
    }

    /**
     * [#19834] The scheduled-work policy for THIS engine, read at each bind:
     * the per-kernel option when one was given, else the zero-argument
     * deployment resolver, unchanged.
     */
    readScheduledWorkPolicy(): ScheduledWorkPolicy {
        const source = this.scheduledWorkPolicy;
        if (source === undefined) return resolveScheduledWorkPolicy();
        return typeof source === 'function' ? source() : source;
    }

    /** `AutomationEngine#getScheduledWorkState`. */
    getScheduledWorkState(): ScheduledWorkState {
        const policy = this.readScheduledWorkPolicy();
        if (policy.enabled) return { enabled: true };
        const reason = scheduledWorkDisabledReason(policy);
        return policy.hostDisabledReason === undefined ? { enabled: false, reason } : { enabled: false, reason, hostDisabled: true };
    }

    /** `AutomationEngine#setFlowDispatchStore`; the method's docblock there is its contract. */
    setFlowDispatchStore(store: FlowDispatchStore): void {
        this.flowDispatchStore = store;
    }

    /** `AutomationEngine#claim`; the method's docblock there is its contract. */
    async claim(key: string): Promise<boolean> {
        if (this.flowDispatchStore) {
            try {
                return await this.flowDispatchStore.claim(key);
            } catch (err) {
                this.logger().warn(
                    `[automation] flow-dispatch claim '${key}' failed against the persisted ledger — ` +
                        `falling back to in-process dedup for this key (availability over strict-once: ` +
                        `the dispatch proceeds unless this process already made it; a kernel rebuild may re-dispatch it). ` +
                        `The store failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
                return this.claimInProcess(key);
            }
        }
        if (!this.dispatchClaimDegradationWarned) {
            this.dispatchClaimDegradationWarned = true;
            this.logger().warn(
                '[automation] no persisted flow-dispatch ledger (no ObjectQL engine, or sys_flow_dispatch not registered) — ' +
                    'trigger dispatch dedup is IN-PROCESS ONLY and will NOT survive a kernel rebuild: ' +
                    'the same record/window can be re-dispatched after a restart.',
            );
        }
        return this.claimInProcess(key);
    }

    /** In-process half of {@link claim}: TTL-pruned check-and-record. */
    private claimInProcess(key: string): boolean {
        const now = Date.now();
        this.pruneInProcessDispatchClaims(now);
        if (this.inProcessDispatchClaims.has(key)) return false;
        this.inProcessDispatchClaims.set(key, { at: now, outcome: null });
        return true;
    }

    /** Drop the in-process claims older than {@link IN_PROCESS_DISPATCH_CLAIM_TTL_MS} at `now`; one that stands for a paused run stays. */
    private pruneInProcessDispatchClaims(now: number): void {
        const cutoff = now - IN_PROCESS_DISPATCH_CLAIM_TTL_MS;
        for (const [k, rec] of this.inProcessDispatchClaims) {
            if (rec.at < cutoff && !rec.runId) this.inProcessDispatchClaims.delete(k);
        }
    }

    /** `AutomationEngine#settleDispatch`; the method's docblock there is its contract. */
    async settleDispatch(key: string, outcome: FlowDispatchOutcome): Promise<void> {
        const store = this.flowDispatchStore;
        if (store && typeof store.settle === 'function') {
            try {
                await store.settle(key, outcome);
                return;
            } catch (err) {
                this.logger().warn(
                    `[automation] flow-dispatch settle '${key}' → '${outcome}' failed against the persisted ledger — ` +
                        `the claim keeps the outcome it had, or stays UNSETTLED. Unless it already read 'succeeded', a later ` +
                        `replay may run this window again. The store failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
            }
        }
        const existing = this.inProcessDispatchClaims.get(key);
        // Same write rule as the persisted ledger: `succeeded` is absorbing, so
        // the fallback cannot reopen a re-delivery door the durable path keeps
        // shut. Kept here rather than imported so the engine stays free of a
        // dependency on the store module it merely drives.
        if (existing && !(existing.outcome === 'succeeded' && outcome === 'failed')) {
            this.inProcessDispatchClaims.set(key, { ...existing, outcome, runId: null });
        }
    }

    /** Whether the ledger in use can say that a run waits: an attached one that has every member it takes, or the fallback. */
    private recordsPauses(): boolean {
        const store = this.flowDispatchStore;
        return !store || !!(store.settlePausedRun && store.releasePausedRun && store.readPausedClaims && store.read);
    }

    /** {@link FlowDispatchStore.settlePausedRun}, against the ledger and the in-process fallback. */
    private async settlePausedRun(key: string, state: PausedRunState, runId: string): Promise<void> {
        try {
            await this.flowDispatchStore?.settlePausedRun?.(key, state, runId);
        } catch (err) {
            this.logger().warn(
                `[automation] flow-dispatch claim '${key}' could not record that run '${runId}', which paused, is ` +
                    `'${state}' — the claim keeps what it said before. ` +
                    (state === 'waiting'
                        ? 'It has no result while the run waits, so a replay may start a second run beside it. '
                        : 'The next read of the claim looks at the run and tries again. ') +
                    "The store failure is in this record's meta.",
                describeThrownForLog(err),
            );
        }
        const existing = this.inProcessDispatchClaims.get(key);
        const change = existing && pausedRunChange(existing, state, runId);
        if (change) this.inProcessDispatchClaims.set(key, { ...existing, ...change });
    }

    private async releasePausedRun(key: string, runId: string): Promise<void> {
        await this.flowDispatchStore?.releasePausedRun?.(key, runId);
        const existing = this.inProcessDispatchClaims.get(key);
        const change = existing && releasedClaim(existing, runId);
        if (change) this.inProcessDispatchClaims.set(key, { ...existing, ...change });
    }

    private async readPausedClaims(which: 'waiting' | 'ended', keyPrefixes?: readonly string[]): Promise<FlowDispatchClaim[]> {
        const kept = await this.flowDispatchStore?.readPausedClaims?.(which, keyPrefixes) ?? [];
        const held = [...this.inProcessDispatchClaims]
            .filter(([, rec]) => rec.runId && (rec.outcome === 'waiting') === (which === 'waiting'))
            .map(([key, rec]) => inProcessClaim(key, rec));
        return [...kept, ...held];
    }

    /** Which runs are parked: one read of ids where the store can, and a read of each run it does not hold. */
    private async parkedRuns(runIds: readonly string[]): Promise<ReadonlySet<string>> {
        const parked = new Set(await this.suspension().readStore()?.parkedIds?.(runIds) ?? []);
        for (const runId of runIds) if (!parked.has(runId) && await this.suspension().hasSuspendedRun(runId)) parked.add(runId);
        return parked;
    }

    /** `AutomationEngine#readDispatch`; the method's docblock there is its contract. */
    async readDispatch(key: string): Promise<FlowDispatchClaim | null> {
        const claim = await this.readClaim(key);
        return claim && (await this.paused.resolve([claim]))[0];
    }

    /** One claim as it is stored. */
    private async readClaim(key: string): Promise<FlowDispatchClaim | null> {
        const store = this.flowDispatchStore;
        if (store && typeof store.read === 'function') {
            try {
                return await store.read(key);
            } catch (err) {
                this.logger().warn(
                    `[automation] flow-dispatch read '${key}' failed against the persisted ledger — ` +
                        `reporting the key as UNCLAIMED (availability over strict-once: a replay proceeds rather ` +
                        `than being refused on a reading we could not make). The store failure is in this record's meta.`,
                    describeThrownForLog(err),
                );
                return null;
            }
        }
        if (store && !this.dispatchOutcomeDegradationWarned) {
            this.dispatchOutcomeDegradationWarned = true;
            // The ledger predates the outcome half of the claim contract.
            this.logger().warn(
                '[automation] the attached flow-dispatch ledger has no read() — this message describes the ' +
                    'ledger that has no read()/settle() AT ALL, where dispatch claims are still deduplicated ' +
                    'and the in-process fallback still records outcomes and still refuses WITHIN one process ' +
                    'lifetime, but nothing outlives a restart. A ledger that has settle() but no read() is ' +
                    'weaker still: outcomes are written durably and never read back, so no replay is ever ' +
                    'refused, in this lifetime or any other.',
            );
        }
        this.pruneInProcessDispatchClaims(Date.now());
        const rec = this.inProcessDispatchClaims.get(key);
        return rec ? inProcessClaim(key, rec) : null;
    }

    /** `AutomationEngine#readDispatches`; the method's docblock there is its contract. */
    async readDispatches(keys: readonly string[]): Promise<FlowDispatchClaim[] | null> {
        const claims = await this.readClaims(keys);
        return claims && this.paused.resolve(claims);
    }

    /** {@link readDispatches}, as the claims are stored. */
    private async readClaims(keys: readonly string[]): Promise<FlowDispatchClaim[] | null> {
        const store = this.flowDispatchStore;
        // Without `settle` its claims hold no outcome, and without a read nobody can ask.
        if (store && !(store.settle && (store.readMany || store.read))) return null;
        try {
            if (store?.readMany) return await store.readMany(keys);
            const claims: FlowDispatchClaim[] = [];
            for (const key of keys) {
                const claim = store?.read ? await store.read(key) : await this.readClaim(key);
                if (claim) claims.push(claim);
            }
            return claims;
        } catch (err) {
            this.logger().warn(
                `[automation] reading ${keys.length} flow-dispatch claim(s) failed against the persisted ledger — ` +
                    `answering that they cannot be read. The store failure is in this record's meta.`,
                describeThrownForLog(err),
            );
            return null;
        }
    }

    /**
     * The body of `AutomationEngine#takePausedRunFailures`: the runs that
     * failed after a pause and that no job run has named yet, among the
     * dispatches whose claim key `isOwn` accepts; `keyPrefixes` are what such a
     * key can begin with, and only those claims are read. A run that fails at once
     * fails the job run that started it; one that fails later has none, so the
     * next job run of its flow asks here and names it. Each is answered once.
     */
    takePausedRunFailures(isOwn: (key: string) => boolean, keyPrefixes: readonly string[]): Promise<PausedDispatchFailure[]> {
        return this.paused.takeFailures(isOwn, keyPrefixes);
    }

    /** `AutomationEngine#missedRunLimit`; the method's docblock there is its contract. */
    missedRunLimit(): number | null {
        const ledger = this.flowDispatchStore;
        if (!ledger || typeof ledger.read !== 'function') return null;
        const cap = this.suspension().readStore()?.maxTerminalRunsPerFlow;
        return typeof cap === 'number' && cap > 0 ? cap : this.runs().readMaxLogSize();
    }

    /** `AutomationEngine#recordMissedRun`; the method's docblock there is its contract. */
    async recordMissedRun(missed: MissedScheduledRun): Promise<MissedRunOutcome> {
        const store = this.flowDispatchStore;
        if (!store || typeof store.read !== 'function') return 'unverifiable';
        try {
            if (await store.read(missed.dispatchKey)) return 'dispatched';
            // [ADR-0150 D8 row R10] The transition read: the same window
            // claimed under its bare-shape key by a node of the previous release.
            if (missed.legacyDispatchKey && missed.legacyDispatchKey !== missed.dispatchKey
                && await store.read(missed.legacyDispatchKey)) return 'dispatched';
        } catch (err) {
            this.logger().warn(
                `[automation] missed-run check for flow '${missed.flowName}' due ${missed.dueAt} could not read ` +
                    `the dispatch ledger — NOT recording it as missed, since an unread claim may be a run that ` +
                    `landed. The store failure is in this record's meta.`,
                describeThrownForLog(err),
            );
            return 'unverifiable';
        }
        const context: AutomationContext = {
            event: 'schedule',
            ...(missed.organization ? { tenantId: missed.organization } : {}),
        };
        this.runs().recordLog(
            {
                id: missedRunId(missed.flowName, missed.dueAt),
                flowName: missed.flowName,
                flowVersion: this.flows().get(missed.flowName)?.version,
                status: 'missed',
                startedAt: missed.dueAt,
                completedAt: missed.detectedAt,
                trigger: buildRunTrigger(context),
                steps: [],
            },
            context,
        );
        return 'recorded';
    }

    /** Note that `runId` was started for the caller's `context` ({@link runsStartedByContext}). */
    noteRunStarted(context: AutomationContext | undefined, runId: string): void {
        if (context && typeof context === 'object') this.runsStartedByContext.set(context, runId);
        this.paused.runStarted(context, runId);
    }

    /** `AutomationEngine#runStartedFor`; the method's docblock there is its contract. */
    runStartedFor(context: AutomationContext): string | undefined {
        return this.runsStartedByContext.get(context);
    }
}

/** An in-process claim, as a reader sees it. */
function inProcessClaim(key: string, rec: { at: number; outcome: PausedRunState | null; runId?: string | null }): FlowDispatchClaim {
    return { key, claimedAt: new Date(rec.at).toISOString(), outcome: rec.outcome, settledAt: null, runId: rec.runId ?? null };
}

/**
 * [ADR-0150 D8 row R8, #31696] The attached store as the engine reads and
 * writes it: records keyed by slot key here, by `(flow name, flow
 * package)` in the store — see ./flow-slot-run-store.ts. `flowSlots` is the
 * engine's slot table, read each time a record is mapped.
 */
export function slotKeyedRunStore(store: SuspendedRunStore, flowSlots: () => FlowSlotTable): SuspendedRunStore {
    return flowSlotRunStore(store, {
        // The flow's own name and package, never a key. The run's own
        // package (stamped at start) comes first, so a run whose key moved
        // in flight is still its own package's run. A key no slot files is
        // a qualified key moved back to the bare name: split at its last `/`.
        stored: (key, flowPackage) => {
            // [S3, N8] An unfiled key stores its name and no slot's package: the lone slot of a shared name is not its.
            if (key.startsWith('\u0000')) return { flowName: key.slice(1), ...(flowPackage ? { flowPackage } : {}) };
            const slot = flowSlots().slot(key);
            const cut = key.lastIndexOf('/');
            const flowName = slot?.name ?? (cut >= 0 ? key.slice(cut + 1) : key);
            // [#42773] A package's own stored flow is armed in the package-less slot while it is alone. Its run
            // names that package, as the boot backfill would bind it: else, once a second package saves a flow
            // of the name, the run names neither after a restart and resumes on no flow.
            const packageId = flowPackage
                || (slot ? slot.packageId ?? flowSlots().soleHolder(slot.name) : cut >= 0 ? key.slice(0, cut) : undefined);
            return { flowName, ...(packageId ? { flowPackage: packageId } : {}) };
        },
        key: (flowName, flowPackage, flowChecksum) => {
            if (!flowPackage) {
                if (!flowSlots().isShared(flowName)) return flowName;
                // [#42773] A run an older version stored with no package. The body it ran says whose it is, when
                // exactly one of the flows is that body; else it is no flow's, never picked.
                return (flowChecksum && flowSlots().keyOfBody(flowName, flowChecksum)) || unfiledFlowKey(flowName);
            }
            const key = flowSlots().keyOf(flowName, flowPackage);
            if (key !== undefined) return key;
            // A row the boot backfill bound to the name's one durable holder
            // while the engine arms that holder's stored row in the name's
            // package-less slot (a package's own new item, armed as the
            // environment's overlay): the slot IS that package's item, so the
            // row reads as it. Asked of the registry, never picked.
            const packageless = flowSlots().keyOf(flowName, null);
            if (packageless !== undefined && flowSlots().keysOf(flowName).length === 1 && flowSlots().isHeldBy(flowName, flowPackage)) {
                return packageless;
            }
            // The package holds no flow of the name now: a key no slot
            // files, so the run reads as its flow's absence — never as
            // another package's flow of that name.
            return flowSlots().keysOf(flowName).length > 0 ? qualifiedFlowKey(flowPackage, flowName) : flowName;
        },
    });
}
