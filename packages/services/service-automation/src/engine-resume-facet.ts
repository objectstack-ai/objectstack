// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38667] Resume and suspension: persisting and claiming a suspended run, resume authority, the suspension chain, recovering the stored flow, screen input, bubbling a subflow child to its parent, and restore refusals: the bodies of
 * `persistSuspendedRun`, `claimAdvance`, `resolveSuspendedNodeType`,
 * `resolveDeclaredResumeAuthority`, `resolveSuspensionChainForCancel`,
 * `hasSuspendedRun`, `unresumableSuspensionCause`, `recoverStoredFlow`,
 * `heldFlowVersion`, `suspendedMapParentOf`, `suspensionOf`,
 * `refuseInvalidScreenInput`, `buildSubflowResumeSignal`, `bubbleToParent`,
 * `refuseRestore`, `getSuspendedScreen`
 * moved out of `engine.ts` whole.
 *
 * A MOVE, not a redesign. {@link ResumeFacet} is a stateless facet of
 * `AutomationEngine`: each static method of it is the body of the
 * `AutomationEngine` method of the same name exactly as it stood, not
 * re-indented, not formatted, not edited, with a `this` parameter added when
 * the body reads the engine. The method stays on the class as a one-call stub
 * with its signature, so the published declaration, an instance spy and a
 * subclass override are what they were. A public method keeps its docblock on
 * the class, the contract; a private method's docblock moved here with its
 * body. The state stays on `AutomationEngine`.
 *
 * The bodies reach the engine through {@link ResumeHost}: exactly the
 * `AutomationEngine` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `resumeHost` in
 * `engine-facet-hosts.ts`, built once per engine by the class's static block.
 * Methods go as closures that call them on the engine at call time, so a spy
 * or a subclass override is still the one reached; fields go as getters, read
 * when the body reads them, and a field a body assigns also goes with a setter
 * that assigns it on the engine.
 *
 * The module imports `engine.ts` for types only, so the two modules form no
 * evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { FlowParsed, ActionDescriptor, FlowRunSummary } from '@objectstack/spec/automation';
import { suspendedRunDelegation, type SuspendedRunDelegation } from './run-resume-delegation.js';
import { carryChildEndingDelegation, runDelegatedClientOf, runPersonOf } from './run-parent-delegation.js';
import type {
    AutomationContext,
    AutomationResult,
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
import { persistSuspendedRun } from './run-resume.js';
import { flowRunPackage } from './flow-slots.js';
import { MAX_CONSUMED_SUSPENSIONS } from './engine-run-log.js';
import type { ChildRunRefusal } from './engine-signals.js';
import {
    ENGINE_BUILT_SIGNAL,
    engineBuilt,
    type SuspendedRun,
    type SuspensionRestoreRefusal,
    type SuspensionRestoreResult,
    type SuspensionClaimOutcome,
    type AdvanceClaim,
} from './engine-resume.js';
import type { AutomationEngine } from './engine.js';
import type { ExtensionsModule } from './engine-extensions.js';

/**
 * The `AutomationEngine` members the bodies of {@link ResumeFacet} read — every one
 * of them, and no other. Each is typed AS the member it reads (an indexed
 * access on its class), so a change to a member's signature is a change here
 * too: an engine member is typed off `AutomationEngine`, and
 * `resolveCanonicalDescriptor`, which the node-type registry owns (#38905 item
 * 3), is typed off `ExtensionsModule`. `readonly` members are the getters; the
 * others are fields a body assigns.
 */
export interface ResumeHost {
    readonly buildSubflowResumeSignal: AutomationEngine['buildSubflowResumeSignal'];
    readonly cacheOnlySuspensions: AutomationEngine['cacheOnlySuspensions'];
    readonly canonicalizeFlow: AutomationEngine['canonicalizeFlow'];
    readonly evaluateCondition: AutomationEngine['evaluateCondition'];
    readonly flowChecksums: AutomationEngine['flowChecksums'];
    readonly flowHistorySource: AutomationEngine['flowHistorySource'];
    readonly flowKeyNow: AutomationEngine['flowKeyNow'];
    readonly flowVersionHistory: AutomationEngine['flowVersionHistory'];
    readonly flows: AutomationEngine['flows'];
    readonly loadSuspendedRun: AutomationEngine['loadSuspendedRun'];
    readonly loadSuspendedRunStrict: AutomationEngine['loadSuspendedRunStrict'];
    readonly logger: AutomationEngine['logger'];
    readonly resolveCanonicalDescriptor: ExtensionsModule['resolveCanonicalDescriptor'];
    readonly resolveResumeTarget: AutomationEngine['resolveResumeTarget'];
    readonly resumeInternal: AutomationEngine['resumeInternal'];
    readonly store: AutomationEngine['store'];
    readonly subflowParentStrands: AutomationEngine['subflowParentStrands'];
    readonly suspendedRuns: AutomationEngine['suspendedRuns'];
    readonly walkSuspensionChain: AutomationEngine['walkSuspensionChain'];
    readonly warnAdvanceClaimDegraded: AutomationEngine['warnAdvanceClaimDegraded'];
}

/** The bodies of the "Resume and suspension" members of `AutomationEngine`: a stateless facet, called by the class's stubs. */
export class ResumeFacet {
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
    static persistSuspendedRun(this: Pick<ResumeHost, 'cacheOnlySuspensions' | 'flowKeyNow' | 'logger' | 'store' | 'suspendedRuns'>, run: SuspendedRun): Promise<void> {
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
     * {@link resuming} is a per-PROCESS `Set`, which is a complete guard for
     * exactly one deployment shape: a single process. Put two replicas behind
     * a load balancer over one store and two decisions on one run arriving in
     * the same instant each pass their OWN `resuming` check, both read the
     * same fresh row through {@link loadSuspendedRunStrict}, both consume it,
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
     *  - **a run the store never accepted** ({@link cacheOnlySuspensions},
     *    #13617) — the store holds no row for it, so a compare-and-set would
     *    answer `lost` for a run that is legitimately resumable in this
     *    process, converting {@link persistSuspendedRun}'s documented
     *    degradation (a failed save costs cross-RESTART durability, not
     *    in-process resumability) into an unresumable run.
     *  - **a store without the member** — a third-party store predating it.
     *  - **a store answering `'unsupported'`** — one that cannot express the
     *    condition against its backing engine.
     *
     * The last two are announced once per engine rather than assumed silently,
     * which is the whole difference between a degradation and a lie.
     */
    static async claimAdvance(this: Pick<ResumeHost, 'cacheOnlySuspensions' | 'store' | 'warnAdvanceClaimDegraded'>, run: SuspendedRun): Promise<AdvanceClaim> {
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
    static resolveSuspendedNodeType(this: Pick<ResumeHost, 'flows'>, run: SuspendedRun): string | undefined {
        return run.nodeType ?? this.flows.get(run.flowName)?.nodes.find(n => n.id === run.nodeId)?.type;
    }

    /**
     * The authority a node type **declared**, following a deprecated ADR-0018
     * alias to its canonical type — `undefined` when nothing declared one.
     *
     * An alias's descriptor is synthesized by {@link registerNodeAlias} and does
     * NOT copy the canonical's capabilities, so reading it directly would hand
     * anyone who authors the old type name an ungated pause — the gate is
     * declared and not enforced, one rename away. Resolving live (rather than
     * snapshotting at alias-registration time) also keeps it correct whichever
     * order the two register in. No alias of a pausing type exists today; this
     * keeps it from becoming a hole the day one does.
     *
     * Split out from {@link resolveResumeAuthority} because since #5561 step two
     * the two facts differ: a type that declared `'service'` and a type that
     * declared nothing are both refused, but for opposite reasons, and the
     * refusal has to say which (one is working as designed, the other is a
     * missing one-line declaration). One walk, so the alias hop can never be
     * implemented twice and drift.
     */
    static resolveDeclaredResumeAuthority(this: Pick<ResumeHost, 'resolveCanonicalDescriptor'>, nodeType: string): ActionDescriptor['resumeAuthority'] {
        return this.resolveCanonicalDescriptor(nodeType)?.resumeAuthority;
    }

    /**
     * [#29333] {@link resolveSuspensionChain} for a caller that is about to
     * CANCEL the chain, read through the STRICT loader
     * ({@link loadSuspendedRunStrict}, the read {@link cancelRun} itself takes).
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
    static async resolveSuspensionChainForCancel(
        this: Pick<ResumeHost, 'loadSuspendedRunStrict' | 'walkSuspensionChain'>,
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
    static async hasSuspendedRun(this: Pick<ResumeHost, 'loadSuspendedRunStrict'>, runId: string): Promise<boolean> {
        return (await this.loadSuspendedRunStrict(runId)) !== null;
    }

    /**
     * [ADR-0090 D10] The body of `AutomationEngine#suspendedRunDelegation`:
     * the delegation the suspension behind `runId` carries, `{}` when it
     * carries none, `null` when no run is suspended under that id, read for
     * the doors that resume a run on a caller's request (a delegated agent
     * resumes only a run that carries its own delegation). Reads the store
     * strictly, as {@link hasSuspendedRun} does: an outage throws. See
     * ./run-resume-delegation.ts.
     */
    static async suspendedRunDelegation(this: Pick<ResumeHost, 'loadSuspendedRunStrict'>, runId: string): Promise<SuspendedRunDelegation | null> {
        return suspendedRunDelegation((id) => this.loadSuspendedRunStrict(id), runId);
    }

    /** The body of `AutomationEngine#unresumableSuspensionCause`; the method's docblock there is its contract. */
    static async unresumableSuspensionCause(this: Pick<ResumeHost, 'loadSuspendedRunStrict' | 'resolveResumeTarget'>, runId: string): Promise<string | undefined> {
        const run = await this.loadSuspendedRunStrict(runId);
        if (!run) return undefined;
        const target = await this.resolveResumeTarget(runId, run);
        return 'cause' in target ? target.cause : undefined;
    }

    /**
     * [#28405] The stored version of flow `name` whose identity is `checksum`,
     * read back through {@link setFlowHistorySource} and parsed the way
     * {@link registerFlow} parses (the shared canonicalization, no arming and
     * no registration checks: it executes one waiting run, it is not armed).
     * `undefined` when no source is attached, nothing is stored under that
     * identity, or the stored body no longer parses. REJECTS when the source
     * does — see {@link FlowHistorySource}.
     */
    static async recoverStoredFlow(this: Pick<ResumeHost, 'canonicalizeFlow' | 'flowChecksums' | 'flowHistorySource' | 'logger'>, name: string, checksum: string): Promise<FlowParsed | undefined> {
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
        this.flowChecksums.set(parsed, checksum);
        return parsed;
    }

    /**
     * [#28405] A body this process registered under `name` whose identity is
     * `checksum` — a code-loaded version, which has no history row (ADR-0009
     * §2.4) — or `undefined`. Read from {@link flowVersionHistory}, so it is
     * lost on restart and on {@link withdrawFlow}.
     */
    static heldFlowVersion(this: Pick<ResumeHost, 'flowChecksums' | 'flowVersionHistory'>, name: string, checksum: string): FlowParsed | undefined {
        const versions = this.flowVersionHistory.get(name) ?? [];
        for (let i = versions.length - 1; i >= 0; i--) {
            const definition = versions[i].definition;
            if (this.flowChecksums.get(definition) === checksum) return definition;
        }
        return undefined;
    }

    /** The body of `AutomationEngine#suspendedMapParentOf`; the method's docblock there is its contract. */
    static async suspendedMapParentOf(
        this: Pick<ResumeHost, 'loadSuspendedRunStrict'>,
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
    static async suspensionOf(
        this: Pick<ResumeHost, 'loadSuspendedRunStrict'>,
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
    static refuseInvalidScreenInput(
        this: Pick<ResumeHost, 'evaluateCondition' | 'logger'>,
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
    static buildSubflowResumeSignal(childContext: AutomationContext | undefined, childOutput: unknown): ResumeSignal {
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
     * own run id in {@link subflowParentStrands}, so the caller who resumed
     * that child (`resumeInternal` returns before this method's caller sees
     * anything beyond `success: true`) can retrieve it via
     * {@link takeSubflowParentStrand} and tell its OWN caller the truth. The
     * two tolerated arms below (`RESUME_IN_PROGRESS` / `STORE_UNAVAILABLE`)
     * record nothing — #15556's ruling is scoped to the strand, and those two
     * stay the functional degradation the old verdict already had right.
     */
    static async bubbleToParent(
        this: Pick<ResumeHost, 'buildSubflowResumeSignal' | 'logger' | 'resumeInternal' | 'subflowParentStrands'>,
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
         * {@link resumeInternal} as its own argument, ⛔ never folded into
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
            const parentRes = await this.resumeInternal(parentRunId, sig, false, summary, refusal, droppedFields);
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
                // and only {@link restoreConsumedSuspension} can re-arm it.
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

    /** Build a refusal from {@link restoreConsumedSuspension}. */
    static refuseRestore(
        runId: string,
        refusal: SuspensionRestoreRefusal,
        reason: string,
    ): SuspensionRestoreResult {
        return { restored: false, runId, refusal, reason };
    }

    /** The body of `AutomationEngine#getSuspendedScreen`; the method's docblock there is its contract. */
    static async getSuspendedScreen(this: Pick<ResumeHost, 'loadSuspendedRun'>, runId: string): Promise<ScreenSpec | null> {
        return (await this.loadSuspendedRun(runId))?.screen ?? null;
    }
}
