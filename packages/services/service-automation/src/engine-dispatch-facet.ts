// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] Dispatch and the run store: the scheduled-work policy, the slot-keyed run store, missed scheduled runs and the run-start ledger: the bodies of
 * `readScheduledWorkPolicy`, `slotKeyedRunStore`, `missedRunLimit`,
 * `recordMissedRun`, `noteRunStarted`
 * moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. {@link DispatchFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link DispatchHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `dispatchHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { AutomationContext } from '@objectstack/spec/contracts';
import { resolveScheduledWorkPolicy, type ScheduledWorkPolicy } from '@objectstack/types';
import { describeThrownForLog } from './thrown-cause-diagnostics.js';
import { qualifiedFlowKey, unfiledFlowKey } from './flow-slots.js';
import { flowSlotRunStore } from './flow-slot-run-store.js';
import { buildRunTrigger, missedRunId } from './engine-run-trigger.js';
import type { SuspendedRunStore } from './engine-resume.js';
import type { MissedScheduledRun, MissedRunOutcome } from './engine-dispatch-store.js';
import type { AutomationEngine } from './engine.js';

/**
 * The `AutomationEngine` members the bodies of {@link DispatchFacet} read — every one
 * of them, and no other. Each is typed AS the class member (an indexed access
 * on the class), so a change to a member's signature on the class is a change
 * here too. `readonly` members are the getters; the others are fields a body
 * assigns.
 */
export interface DispatchHost {
    readonly flowDispatchStore: AutomationEngine['flowDispatchStore'];
    readonly flowSlots: AutomationEngine['flowSlots'];
    readonly flows: AutomationEngine['flows'];
    readonly logger: AutomationEngine['logger'];
    readonly maxLogSize: AutomationEngine['maxLogSize'];
    readonly recordLog: AutomationEngine['recordLog'];
    readonly runsStartedByContext: AutomationEngine['runsStartedByContext'];
    readonly scheduledWorkPolicy: AutomationEngine['scheduledWorkPolicy'];
    readonly store: AutomationEngine['store'];
}

/** The bodies of the "Dispatch and the run store" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class DispatchFacet {
    /**
     * [#19834] The scheduled-work policy for THIS engine, read at each bind:
     * the per-kernel option when one was given, else the zero-argument
     * deployment resolver, unchanged.
     */
    static readScheduledWorkPolicy(this: Pick<DispatchHost, 'scheduledWorkPolicy'>): ScheduledWorkPolicy {
        const source = this.scheduledWorkPolicy;
        if (source === undefined) return resolveScheduledWorkPolicy();
        return typeof source === 'function' ? source() : source;
    }

    /**
     * [ADR-0150 D8 row R8, #31696] The attached store as the engine reads and
     * writes it: records keyed by slot key here, by `(flow name, flow
     * package)` in the store — see ./flow-slot-run-store.ts.
     */
    static slotKeyedRunStore(this: Pick<DispatchHost, 'flowSlots'>, store: SuspendedRunStore): SuspendedRunStore {
        return flowSlotRunStore(store, {
            // The flow's own name and package, never a key. The run's own
            // package (stamped at start) comes first, so a run whose key moved
            // in flight is still its own package's run. A key no slot files is
            // a qualified key moved back to the bare name: split at its last `/`.
            stored: (key, flowPackage) => {
                // [S3, N8] An unfiled key stores its name and no slot's package: the lone slot of a shared name is not its.
                if (key.startsWith('\u0000')) return { flowName: key.slice(1), ...(flowPackage ? { flowPackage } : {}) };
                const slot = this.flowSlots.slot(key);
                const cut = key.lastIndexOf('/');
                const flowName = slot?.name ?? (cut >= 0 ? key.slice(cut + 1) : key);
                const packageId = flowPackage || (slot ? slot.packageId ?? undefined : cut >= 0 ? key.slice(0, cut) : undefined);
                return { flowName, ...(packageId ? { flowPackage: packageId } : {}) };
            },
            key: (flowName, flowPackage) => {
                if (!flowPackage) return this.flowSlots.isShared(flowName) ? unfiledFlowKey(flowName) : flowName;
                const key = this.flowSlots.keyOf(flowName, flowPackage);
                if (key !== undefined) return key;
                // The package holds no flow of the name now: a key no slot
                // files, so the run reads as its flow's absence — never as
                // another package's flow of that name.
                return this.flowSlots.keysOf(flowName).length > 0 ? qualifiedFlowKey(flowPackage, flowName) : flowName;
            },
        });
    }

    /** The body of `AutomationEngine#missedRunLimit`; the method's docblock there is its contract. */
    static missedRunLimit(this: Pick<DispatchHost, 'flowDispatchStore' | 'maxLogSize' | 'store'>): number | null {
        const ledger = this.flowDispatchStore;
        if (!ledger || typeof ledger.read !== 'function') return null;
        const cap = this.store?.maxTerminalRunsPerFlow;
        return typeof cap === 'number' && cap > 0 ? cap : this.maxLogSize;
    }

    /** The body of `AutomationEngine#recordMissedRun`; the method's docblock there is its contract. */
    static async recordMissedRun(this: Pick<DispatchHost, 'flowDispatchStore' | 'flows' | 'logger' | 'recordLog'>, missed: MissedScheduledRun): Promise<MissedRunOutcome> {
        const store = this.flowDispatchStore;
        if (!store || typeof store.read !== 'function') return 'unverifiable';
        try {
            if (await store.read(missed.dispatchKey)) return 'dispatched';
            // [ADR-0150 D8 row R10] The transition read: the same window
            // claimed under its bare-shape key by a node of the previous release.
            if (missed.legacyDispatchKey && missed.legacyDispatchKey !== missed.dispatchKey
                && await store.read(missed.legacyDispatchKey)) return 'dispatched';
        } catch (err) {
            this.logger.warn(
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
        this.recordLog(
            {
                id: missedRunId(missed.flowName, missed.dueAt),
                flowName: missed.flowName,
                flowVersion: this.flows.get(missed.flowName)?.version,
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
    static noteRunStarted(this: Pick<DispatchHost, 'runsStartedByContext'>, context: AutomationContext | undefined, runId: string): void {
        if (context && typeof context === 'object') this.runsStartedByContext.set(context, runId);
    }
}
