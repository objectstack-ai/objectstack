// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38905 item 3] The node-type registry of `AutomationEngine`, and the state
 * behind it: the registered node executors and their published action
 * descriptors, whether the host has sealed the node-type vocabulary, and the
 * two once-per-engine records of what was already said about it (a vocabulary
 * never sealed, a pausing type that declares no resume authority). The bodies
 * that read that state live here too: executor and alias registration, the
 * vocabulary audit and its seal, the alias-resolved descriptor walk, the
 * registration check of node config keys, node execution, the release notice a
 * suspension's executor gets, and the settle of a suspension nothing can resume.
 *
 * {@link ExtensionsModule} OWNS that state. The engine builds one in its
 * constructor and keeps it in a private field; each public member of the engine
 * over this state is a one-line delegation to the method of the same name here,
 * and the method's docblock on the engine is its contract. A private member's
 * docblock moved here with its body. The module reads what it does not own
 * through a getter thunk or a forwarding arrow the engine hands its constructor,
 * read at call time: the engine's logger, its flow map and enablement gate, and
 * the run, resume and registration members that node execution, a suspension's
 * release and its settle call.
 *
 * The extensions cluster moves in two halves. This is the first: the trigger
 * bindings and the connector registries, with the bodies of
 * `engine-extensions-facet.ts` that read them, join this module in the second.
 *
 * The module imports `engine.ts` for types only. `index.ts` re-exports nothing
 * from this module.
 */

import { FLOW_STRUCTURAL_NODE_TYPES, type ActionDescriptor, type FlowNodeParsed, type FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, Logger } from '@objectstack/spec/contracts';
import type { AutomationEngine } from './engine.js';
import type { NodeExecutor, SuspensionReleaseReason } from './engine-node-contract.js';
import type { SuspendedRun } from './engine-resume.js';
import type { StepLogEntry, UnknownNodeTypeAuditEntry } from './engine-run-log.js';
import {
    registerNodeExecutor,
    warnIfResumeAuthorityUndeclared,
    registerNodeAlias,
    unregisterNodeExecutor,
} from './plugin-extension-api.js';
import { releaseSuspension } from './dispatch-claims.js';
import { unknownNodeTypes } from './node-text-rendering.js';
import { settleUnresumableSuspension } from './run-resume.js';
import { validateNodeConfigKeys, type RegistrationCheckRefusal } from './flow-registration-checks.js';
import { executeNode } from './dag-traversal.js';

/** Depth bound for the alias → canonical hop in {@link ExtensionsModule.resolveCanonicalDescriptor}. */
const MAX_ALIAS_HOPS = 4;

/** The node-type registry of one `AutomationEngine`, and the state it reads. */
export class ExtensionsModule {
    /** The registered node executors, by node type (ADR-0018). */
    private readonly nodeExecutors = new Map<string, NodeExecutor>();
    /** The published action descriptors, by node type (ADR-0018). */
    private readonly actionDescriptors = new Map<string, ActionDescriptor>();
    /**
     * Whether the node-type vocabulary can still grow implicitly (#4771).
     * `false` for the whole boot — ADR-0018 lets plugins contribute node types
     * from their own `init()`/`start()`, so an unknown type seen while flows
     * are being pulled means "not registered YET", not "will fail". The host
     * flips it via {@link ExtensionsModule.sealNodeTypeVocabulary} once every plugin has
     * started; only then is an unknown type a finding worth warning about.
     */
    private nodeTypeVocabularySealed = false;
    /**
     * Whether this engine has already told its host that
     * {@link ExtensionsModule.sealNodeTypeVocabulary} was never called (#4792). Per **instance**,
     * not per process: an embedded host that builds several engines (one per
     * tenant/environment is the common shape) forgot the call on each of them,
     * and a module-level flag would report only whichever engine ran first.
     */
    private nodeTypeSealOmissionWarned = false;
    /**
     * Node types already named by {@link ExtensionsModule.warnIfResumeAuthorityUndeclared}
     * (#5561). Per **instance** and per **type**, for the same reason
     * {@link ExtensionsModule.nodeTypeSealOmissionWarned} is per instance: a hot-reload or a
     * multi-tenant host re-registers the same executor repeatedly, and one
     * omission must read as one finding rather than as a log that grows with
     * uptime.
     */
    private readonly resumeAuthorityOmissionWarned = new Set<string>();

    /**
     * @param logger the engine's logger.
     * @param flows the engine's registered flows, read by the unknown-node-type audit.
     * @param isFlowEnabled the engine's enablement gate, read by the same audit.
     * @param collectUndeclaredConfigKeys the engine's config-key walk, read by {@link ExtensionsModule.validateNodeConfigKeys}.
     * @param resolveSuspendedNodeType the engine's reader of a suspension's node type, read by {@link ExtensionsModule.releaseSuspension}.
     * @param claimAdvance the engine's run-store claim, called by {@link ExtensionsModule.settleUnresumableSuspension}.
     * @param evictConsumedSuspension the engine's cache eviction, called by the same settle.
     * @param forgetSuspendedRun the engine's suspension removal, called by the same settle.
     * @param recordLog the engine's run log writer, called by the same settle.
     * @param renderRefusalMessage the engine's refusal renderer, called by {@link ExtensionsModule.executeNode}.
     * @param executeWithTimeout the engine's timed executor call, called by node execution.
     * @param setNodeError the engine's node error writer, called by node execution.
     * @param refuseUndeclaredSuspension the engine's `supportsPause` gate, called by node execution.
     * @param traverseNext the engine's out-edge traversal, called by node execution.
     */
    constructor(
        private readonly logger: () => Logger,
        private readonly flows: () => ReadonlyMap<string, FlowParsed>,
        private readonly isFlowEnabled: AutomationEngine['isFlowEnabled'],
        private readonly collectUndeclaredConfigKeys: AutomationEngine['collectUndeclaredConfigKeys'],
        private readonly resolveSuspendedNodeType: AutomationEngine['resolveSuspendedNodeType'],
        private readonly claimAdvance: AutomationEngine['claimAdvance'],
        private readonly evictConsumedSuspension: AutomationEngine['evictConsumedSuspension'],
        private readonly forgetSuspendedRun: AutomationEngine['forgetSuspendedRun'],
        private readonly recordLog: AutomationEngine['recordLog'],
        private readonly renderRefusalMessage: AutomationEngine['renderRefusalMessage'],
        private readonly executeWithTimeout: AutomationEngine['executeWithTimeout'],
        private readonly setNodeError: AutomationEngine['setNodeError'],
        private readonly refuseUndeclaredSuspension: AutomationEngine['refuseUndeclaredSuspension'],
        private readonly traverseNext: AutomationEngine['traverseNext'],
    ) {}

    /** The registered node executors, read-only: what the engine's dry run resolves a node's executor from. */
    readNodeExecutors(): ReadonlyMap<string, NodeExecutor> {
        return this.nodeExecutors;
    }

    /** Whether the host has sealed the node-type vocabulary ({@link ExtensionsModule.sealNodeTypeVocabulary}). */
    isNodeTypeVocabularySealed(): boolean {
        return this.nodeTypeVocabularySealed;
    }

    /** `AutomationEngine#registerNodeExecutor`; the method's docblock there is its contract. */
    registerNodeExecutor(executor: NodeExecutor): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerNodeExecutor> = {
            nodeExecutors: this.nodeExecutors,
            logger: this.logger(),
            actionDescriptors: this.actionDescriptors,
            warnIfResumeAuthorityUndeclared: (...a) => this.warnIfResumeAuthorityUndeclared(...a),
        };
        registerNodeExecutor.call(host, executor);
    }

    /**
     * Name a pausing node type that never declared WHO may resume the pauses it
     * creates (#5561, the tracking item ADR-0044's amendment deferred).
     *
     * `resumeAuthority` carries no schema default precisely so this warning can
     * exist: with `.default('any')` an omission parsed into a descriptor
     * byte-identical to an author's explicit `'any'`, so the fact was gone
     * before the engine ever saw the object. Absent now means absent, and a
     * pausing type that leaves it absent is judged by nobody's decision —
     * #3823 is what that costs (a revise pause standing in a service-owned
     * position inherited `wait`'s legitimate `'any'`, and a raw resume walked
     * past an unrecorded decision).
     *
     * **Since #5561 step two this warning precedes a refusal, not a silence.**
     * An omission used to resolve `'any'`, so the line was pure advice about a
     * run-time behaviour that was already happening; it now resolves
     * `'service'` (`AutomationEngine#RESUME_AUTHORITY_WHEN_UNDECLARED`), so every pause the
     * named type creates will be refused on the generic resume route. The line
     * says so, and says the one-line fix, because registration is the earliest
     * moment the author can hear it — the alternative is hearing it from a user
     * whose run will not continue.
     *
     * **What it asserts, and why that is safe here.** Only the static fact that
     * THIS descriptor omits the key — a property of the object being registered,
     * fixed at authoring time, which no later registration can contradict. It
     * reads no registry and draws no conclusion from anything being absent from
     * one, so it is not the shape AGENTS.md "Startup registry reads" forbids and
     * needs no seal flag (contrast {@link ExtensionsModule.warnIfNodeTypeVocabularyNeverSealed},
     * which reports a missing CALL for the same reason).
     *
     * **Scope, stated up front:** the trigger is `supportsPause`, so a descriptor
     * that leaves it false is not asked this question at all. That used to be a
     * blind spot — the executor could suspend anyway and nothing said a word
     * (#5703) — and it is now closed at the other end instead of here:
     * `AutomationEngine#refuseUndeclaredSuspension` refuses the suspension itself at the
     * engine boundary (#6667), so the mismatch fails the run that produced it
     * rather than parking a continuation this gate never got to warn about.
     * A type that suspends therefore reaches this warning by the only route
     * left — declaring `supportsPause: true`, which is when the question about
     * `resumeAuthority` is worth asking.
     */
    private warnIfResumeAuthorityUndeclared(descriptor: ActionDescriptor): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof warnIfResumeAuthorityUndeclared> = {
            resumeAuthorityOmissionWarned: this.resumeAuthorityOmissionWarned,
            logger: this.logger(),
        };
        warnIfResumeAuthorityUndeclared.call(host, descriptor);
    }

    /** `AutomationEngine#registerNodeAlias`; the method's docblock there is its contract. */
    registerNodeAlias(
        alias: string,
        canonicalType: string,
        meta?: { name?: string; category?: ActionDescriptor['category']; paradigms?: ActionDescriptor['paradigms']; needsOutbox?: boolean },
    ): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof registerNodeAlias> = {
            registerNodeExecutor: (...a) => this.registerNodeExecutor(...a),
            logger: this.logger(),
            nodeExecutors: this.nodeExecutors,
        };
        registerNodeAlias.call(host, alias, canonicalType, meta);
    }

    /** `AutomationEngine#unregisterNodeExecutor`; the method's docblock there is its contract. */
    unregisterNodeExecutor(type: string): void {
        // The body lives in ./plugin-extension-api.ts (#25222).
        const host: ThisParameterType<typeof unregisterNodeExecutor> = {
            nodeExecutors: this.nodeExecutors,
            actionDescriptors: this.actionDescriptors,
            logger: this.logger(),
        };
        unregisterNodeExecutor.call(host, type);
    }

    /** `AutomationEngine#getRegisteredNodeTypes`; the method's docblock there is its contract. */
    getRegisteredNodeTypes(): string[] {
        return [...this.nodeExecutors.keys()];
    }

    /** `AutomationEngine#getActionDescriptors`; the method's docblock there is its contract. */
    getActionDescriptors(): ActionDescriptor[] {
        return [...this.actionDescriptors.values()];
    }

    /** `AutomationEngine#getActionDescriptor`; the method's docblock there is its contract. */
    getActionDescriptor(type: string): ActionDescriptor | undefined {
        return this.actionDescriptors.get(type);
    }

    /**
     * The node-type vocabulary this engine can validate against (ADR-0018).
     * A type is known if it is structural (start/end), has a registered
     * executor, or has a published action descriptor.
     */
    knownNodeTypes(): Set<string> {
        return new Set<string>([
            ...FLOW_STRUCTURAL_NODE_TYPES,
            ...this.nodeExecutors.keys(),
            ...this.actionDescriptors.keys(),
        ]);
    }

    /**
     * The node types one flow references that the CURRENT vocabulary does not
     * cover. Pure — it reports, it never logs; the callers below decide whether
     * the answer is authoritative yet.
     *
     * Covers nodes inside ADR-0031 regions (#4389). A node in a `loop` body is
     * as executable as one beside it, so leaving regions out meant the warning
     * that exists to predict NO_EXECUTOR went quiet on exactly the nodes whose
     * failure is hardest to place at run time.
     */
    unknownNodeTypes(flow: FlowParsed, known: Set<string>): string[] {
        // The body lives in ./node-text-rendering.ts (#25222).
        return unknownNodeTypes(flow, known);
    }

    /** `AutomationEngine#getUnknownNodeTypeAudit`; the method's docblock there is its contract. */
    getUnknownNodeTypeAudit(): UnknownNodeTypeAuditEntry[] {
        const known = this.knownNodeTypes();
        const audit: UnknownNodeTypeAuditEntry[] = [];
        for (const [flowName, flow] of this.flows()) {
            if (!this.isFlowEnabled(flowName)) continue;
            const unknownTypes = this.unknownNodeTypes(flow, known);
            if (unknownTypes.length > 0) {
                audit.push({ flowName, unknownTypes, knownTypes: [...known] });
            }
        }
        return audit;
    }

    /** `AutomationEngine#sealNodeTypeVocabulary`; the method's docblock there is its contract. */
    sealNodeTypeVocabulary(): UnknownNodeTypeAuditEntry[] {
        const alreadySealed = this.nodeTypeVocabularySealed;
        this.nodeTypeVocabularySealed = true;
        const audit = this.getUnknownNodeTypeAudit();
        if (!alreadySealed) {
            for (const entry of audit) this.warnUnknownNodeTypes(entry);
        }
        return audit;
    }

    /** `AutomationEngine#getSealedNodeTypeVocabulary`; the method's docblock there is its contract. */
    getSealedNodeTypeVocabulary(): string[] | undefined {
        return this.nodeTypeVocabularySealed ? [...this.knownNodeTypes()].sort() : undefined;
    }

    /**
     * Report — once per engine — that a flow ran on an engine whose node-type
     * vocabulary was never sealed, so the ADR-0018 §M1 check never ran (#4792).
     *
     * #4771 made {@link ExtensionsModule.sealNodeTypeVocabulary} the *only* moment node types are
     * validated. `AutomationServicePlugin` calls it at `kernel:bootstrapped`, so
     * every plugin-hosted deployment is covered — but a host that constructs
     * `new AutomationEngine()` itself has no plugin doing it, and before #4771
     * those hosts *did* get a verdict at `registerFlow` (an accurate one, since
     * an embedded host controls its own ordering and typically registers
     * executors first). For them the fix traded an unreliable warning for no
     * warning at all, discoverable only by reading a changeset. "Documented" is
     * not "enforced" (ADR-0049, #4632), so the omission has to say its own name.
     *
     * **Why the first `execute()` is the right moment.** It is the earliest point
     * that is both safe and certain to be reached: the engine cannot know when a
     * host has finished wiring, but a host that is *running flows* has finished —
     * this very run resolves its executors from the same registry, and would fail
     * `NO_EXECUTOR` otherwise. On the plugin path the seal already happened at
     * `kernel:bootstrapped`, strictly before any `execute()`, so that path can
     * never reach this line (pinned by test, so the warning cannot become noise).
     *
     * **Why it names the missing CALL and not the audit findings.** Running the
     * unknown-type audit here and warning about what it finds would be the exact
     * shape AGENTS.md "Startup registry reads" forbids: an unsealed engine is one
     * whose host has *not* declared the vocabulary closed, so "no executor for
     * `approval`" is still "not registered YET" — a verdict this process can
     * contradict a line later, recorded in a log nobody can retract. That is
     * #4771 rebuilt inside the embedded path. The missing call, by contrast, is a
     * fact about the host that no later registration can change. A host that
     * wants the findings without sealing has {@link ExtensionsModule.getUnknownNodeTypeAudit},
     * which is read-only by design.
     *
     * **Why it does not seal here.** Sealing would silently move the authority
     * over "the vocabulary is closed" from the host to the first execution, and
     * it would not be harmless: after the seal `registerFlow` validates inline,
     * so an embedded host that registers a plugin's executors *after* running a
     * flow — legal, ADR-0018 keeps the vocabulary open — would start getting the
     * false "will fail at execution time" assertions #4771 exists to delete. The
     * engine states the omission; the host still decides when the world is
     * closed.
     *
     * Keep this text clear of {@link ExtensionsModule.warnUnknownNodeTypes}'s "no registered
     * executor or descriptor" phrase: tests and log filters use that substring
     * to count *per-flow* findings, and a line that merely talks about them must
     * not be counted as one.
     */
    warnIfNodeTypeVocabularyNeverSealed(): void {
        if (this.nodeTypeVocabularySealed || this.nodeTypeSealOmissionWarned) return;
        this.nodeTypeSealOmissionWarned = true;
        this.logger().warn(
            `[automation] flow executed on an engine whose node-type vocabulary was never sealed — ` +
            `sealNodeTypeVocabulary() has not been called, so the ADR-0018 node-type check never ran and this ` +
            `engine has never reported a flow whose node types nothing has registered; such nodes now fail ` +
            `mid-run with NO_EXECUTOR instead of being named at startup. ` +
            `A host that constructs AutomationEngine directly must call engine.sealNodeTypeVocabulary() once every ` +
            `plugin has contributed its executors (AutomationServicePlugin does this at 'kernel:bootstrapped'); ` +
            `engine.getUnknownNodeTypeAudit() returns the same finding without closing the vocabulary. ` +
            `Reported once per engine instance.`,
        );
    }

    /** One warning per flow, shared by the boot audit and the post-seal path. */
    warnUnknownNodeTypes(entry: UnknownNodeTypeAuditEntry): void {
        // #6654 — the unknown type names are FLOW-AUTHOR metadata and the
        // registered vocabulary is plugin-supplied (neither is
        // schema-constrained against newlines), so both lists ride the
        // structured slot, never the message; see `forgetSuspendedRun`'s
        // catch for the full mechanism (#6299). The "no registered executor
        // or descriptor" phrase is load-bearing — tests and log filters count
        // per-flow findings by it. #4632: FUNCTIONAL — stays `warn`.
        this.logger().warn(
            `Flow '${entry.flowName}' references node type(s) with no registered executor or descriptor — ` +
                `the unknown type names and the registered vocabulary are in this record's meta. Every plugin ` +
                `has started, so nothing will register them now — these nodes fail at execution time with ` +
                `NO_EXECUTOR. Install/enable the plugin that contributes them.`,
            { unknownTypes: entry.unknownTypes, knownTypes: entry.knownTypes },
        );
    }

    /**
     * The descriptor whose CAPABILITY declarations govern a node type: the one
     * registered under that type, or — when that one is a deprecated ADR-0018
     * alias — the canonical descriptor it forwards to.
     *
     * The alias hop is the whole reason this is a function rather than a map
     * lookup, and the reasoning is {@link ExtensionsModule.registerNodeAlias}'s: an alias's
     * descriptor is SYNTHESIZED, so it carries the schema defaults for every
     * capability (`supportsPause: false`, `resumeAuthority` absent) rather than
     * the canonical's real values. Reading it directly would make each capability
     * gate answer "no" for the old type name — one rename away from either a hole
     * (#5561's, if the gate fails open) or a false refusal (#6667's, if it fails
     * closed). Resolving live rather than snapshotting at alias-registration time
     * also keeps the answer right whichever order the two register in. No alias
     * of a pausing type exists today; this keeps it from becoming a defect the
     * day one does.
     *
     * Extracted at #6667 so the two capability gates that need the hop —
     * `AutomationEngine#resolveDeclaredResumeAuthority` (who may resume) and
     * `AutomationEngine#refuseUndeclaredSuspension` (may this type pause at all) — share
     * ONE walk. Two copies of a four-line loop is exactly how one of them
     * acquires a bound the other lacks.
     */
    resolveCanonicalDescriptor(nodeType: string): ActionDescriptor | undefined {
        let descriptor = this.actionDescriptors.get(nodeType);
        for (let hop = 0; descriptor?.aliasOf && hop < MAX_ALIAS_HOPS; hop++) {
            const canonical = this.actionDescriptors.get(descriptor.aliasOf);
            if (!canonical || canonical === descriptor) break;
            descriptor = canonical;
        }
        return descriptor;
    }

    /**
     * REJECT node `config` keys the node type's descriptor does not declare
     * (#4277 — the error half of the #4045 unknown-key ladder; #4059 shipped
     * the warn half).
     *
     * `FlowNodeSchema.config` is `z.record(z.unknown())`, so before #4059 a
     * misspelled or invented config key was accepted in total silence:
     * `visibleIf` instead of `visibleWhen` registered cleanly and then did
     * nothing, which is exactly the failure shape that made #3528 take three
     * passes to diagnose. The key is never read, so there is no runtime error
     * to trace back — the only symptom is a feature that quietly does not
     * happen.
     *
     * **Why an error is safe now.** An undeclared key falls into three
     * populations, and when #4059 landed this seam could not tell them apart:
     * an author typo (reject), a key the executor genuinely reads that its
     * hand-written `configSchema` never declared (`notify.source` was exactly
     * this — rejecting those breaks working apps), and dead config nobody
     * reads. The #4045 reconciliation closed the second population — every
     * read-but-undeclared key across the schema-carrying builtins was either
     * declared on its descriptor or graduated into the ADR-0087 conversion
     * layer, with ledger tests ratcheting both directions — and the #4059
     * warning measured what remains in live metadata. What survives to this
     * check today is typos and dead config, and both are metadata bugs the
     * platform's contract-first rule says to reject at the producer, loudly
     * (Prime Directive #12; ADR-0032 no-silent-failure).
     *
     * The rejection carries its prescription (the `UNKNOWN_KEY_GUIDANCE`
     * pattern from `object.zod.ts`): every violation names its exact path, the
     * declared key set, a did-you-mean when edit distance allows, and — for
     * keys with documented history — a per-key tombstone from
     * `FLOW_NODE_UNKNOWN_KEY_GUIDANCE`.
     *
     * **[#21982] One judge per node type.** For every builtin the spec judges
     * (`builtinNodeConfigKeysJudged` (`@objectstack/spec`) — every builtin with an executor
     * contract, `try_catch` included since its `retry` closed, #22343), the
     * spec's key arm is the judge, at every door: `FlowSchema.parse` above
     * already refused such a key, anchored at `nodes.N.config.<key>` in the
     * contract's own words, before this walk runs. So this walk stands aside
     * for those types and keeps the rest: every PLUGIN node type, whose
     * contract the spec does not declare and whose descriptor `configSchema`
     * is the only declaration there is. No builtin reaches it any more — the
     * builtins it does not skip publish no `configSchema` (`decision`, `wait`,
     * `connector_action`) or are exempt (`assignment`). The per-key tombstones below
     * (`FLOW_NODE_UNKNOWN_KEY_GUIDANCE`) live on in the contracts' own
     * unknown-key prescriptions for the types the spec now judges.
     *
     * Deliberate exemptions, unchanged from the warn era:
     *  - **`assignment` is exempt wholesale**: with no `assignments` wrapper
     *    its top-level config keys ARE the author's variable names
     *    (logic-nodes.ts normalizes three shapes), so no fixed key set can
     *    describe it — pinned as un-reconcilable by the form↔Zod ledger.
     *  - Schemaless types (`decision`, `script`, `wait`, `subflow`,
     *    `connector_action`) publish no `configSchema` ⇒ nothing is declared,
     *    so nothing can be undeclared. `wait` / `connector_action` keep their
     *    contracts on FlowNode SIBLING blocks (`waitEventConfig` /
     *    `connectorConfig`), which this walk never touches.
     *  - keyValue maps (`additionalProperties: true`, no fixed `properties`)
     *    stop the walk: their keys are author data, not config keys.
     *
     * Hard-fail matches `AutomationEngine#validateFlowExpressions` below — a flow whose
     * metadata is wrong never registers, and every `registerFlow` call site
     * already try/catches per flow, so a bad flow is skipped loudly at boot
     * rather than crashing the kernel. [#23317] The refusal is returned, not
     * thrown: `registerFlow` throws it (`AutomationEngine#registrationChecks`).
     */
    validateNodeConfigKeys(flowName: string, flow: FlowParsed): RegistrationCheckRefusal | undefined {
        // The body lives in ./flow-registration-checks.ts (#25222).
        const host: ThisParameterType<typeof validateNodeConfigKeys> = {
            actionDescriptors: this.actionDescriptors,
            collectUndeclaredConfigKeys: this.collectUndeclaredConfigKeys,
        };
        return validateNodeConfigKeys.call(host, flowName, flow);
    }

    /**
     * Execute a node with timeout support, fault edge handling, and step logging.
     */
    executeNode(
        node: FlowNodeParsed,
        flow: FlowParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
        steps: StepLogEntry[],
    ): Promise<void> {
        // The body lives in ./dag-traversal.ts (#25222).
        const host: ThisParameterType<typeof executeNode> = {
            renderRefusalMessage: this.renderRefusalMessage,
            nodeExecutors: this.nodeExecutors,
            executeWithTimeout: this.executeWithTimeout,
            setNodeError: this.setNodeError,
            executeNode: (...a) => this.executeNode(...a),
            refuseUndeclaredSuspension: this.refuseUndeclaredSuspension,
            traverseNext: this.traverseNext,
        };
        return executeNode.call(host, node, flow, variables, context, steps);
    }

    /**
     * Tell the executor of the node a run was paused at that the pause is over,
     * so it can disarm whatever it armed on entry (#5512).
     *
     * Runs AFTER the suspension is gone from cache and store: the run has
     * definitively left the node, so a slow or broken job service can neither
     * delay the continuation nor resurrect the pause. Failures are logged and
     * swallowed for the same reason — a wake-up that outlives its run is a
     * misleading `sys_job` row, not a broken run, and the log names the handle
     * an operator needs to clean it up by hand.
     *
     * Routed by the node's own registry type (recorded on the suspension,
     * falling back to the live flow for rows persisted before `nodeType`
     * existed) rather than broadcast to every listener — the executor that
     * created the pause is the one that owns tearing it down, and nothing else
     * has to pattern-match correlation strings it does not own.
     */
    releaseSuspension(run: SuspendedRun, reason: SuspensionReleaseReason): Promise<void> {
        // The body lives in ./dispatch-claims.ts (#25222).
        const host: ThisParameterType<typeof releaseSuspension> = {
            resolveSuspendedNodeType: this.resolveSuspendedNodeType,
            nodeExecutors: this.nodeExecutors,
            logger: this.logger(),
        };
        return releaseSuspension.call(host, run, reason);
    }

    /**
     * [#23963] Answer a resume refused as GONE FOR GOOD, and settle the run it
     * names in the same act.
     *
     * `AutomationEngine#resumeInternal` reaches this from its two never-dispatched exits:
     * the run's flow is no longer registered, or the node it parked on was
     * edited away. Both are the terminal `RUN_NOT_FOUND` class (#8684). The
     * answer is unchanged, and the run now moves to the state the answer
     * describes: the parked row is consumed and a `failed` history row records
     * `cause`, the same text the caller is answered. `failed` and not
     * `cancelled`, for `AutomationEngine#failSuspendedRun`'s reason: nobody decided to end
     * this run (ADR-0044's `cancelled`, which a restore refuses as a deliberate
     * act). It can never continue, and `error` is the column that says why.
     * Retention's `onlyWhen` scope already holds `failed`, so the row ages out
     * like any other history row and nothing there changes.
     *
     * Three guards, each against a different way the verdict could be wrong:
     *
     *  - **The boot is still filling the flow registry.** Before the host
     *    seals the boot, an absent flow means "not registered YET": the plugin
     *    re-arms overdue wait timers in its `start()`, and those resume runs
     *    before its `kernel:ready` handler binds the inline app flows they
     *    belong to. Recording the verdict there would kill a run whose flow
     *    arrives a moment later (AGENTS.md "Startup registry reads"). The host
     *    declares the boot complete with {@link ExtensionsModule.sealNodeTypeVocabulary}, which
     *    `AutomationServicePlugin` calls at `kernel:bootstrapped`, strictly
     *    after every flow bind of the boot. Before the seal this answers the
     *    refusal and records nothing, which is exactly what shipped before.
     *    After it, a flow can leave only by an explicit withdrawal. An
     *    embedded host that never seals keeps the pre-#23963 behaviour.
     *  - **Another consumer got there first.** The row is consumed through
     *    `AutomationEngine#claimAdvance`, the compare-and-set the resume path takes: the
     *    store removes the row only while it is still parked where this
     *    replica read it. `lost` means a concurrent resume or cancel already
     *    consumed it and wrote its own outcome, so nothing is written here.
     *    The answer stays the refusal this replica reached.
     *  - **The store cannot say whether the row was consumed.** A claim that
     *    throws answers `STORE_UNAVAILABLE`, as the resume path's claim does.
     *    That tells the caller the row may still read `paused`, and a retry
     *    settles it. Answering `RUN_NOT_FOUND` there would tell the caller the
     *    matter is closed while the row it describes stayed parked.
     *
     * The history write is guarded the way the completion paths guard theirs
     * (#16274): the run is already consumed when it runs, so a throw out of
     * it must not turn the refusal into a rejected promise.
     */
    settleUnresumableSuspension(run: SuspendedRun, cause: string): Promise<AutomationResult> {
        // The body lives in ./run-resume.ts (#25222). The body reads the seal
        // once, before its first `await`, so the value passed is the one it read.
        const host: ThisParameterType<typeof settleUnresumableSuspension> = {
            nodeTypeVocabularySealed: this.nodeTypeVocabularySealed,
            claimAdvance: this.claimAdvance,
            evictConsumedSuspension: this.evictConsumedSuspension,
            forgetSuspendedRun: this.forgetSuspendedRun,
            recordLog: this.recordLog,
            logger: this.logger(),
        };
        return settleUnresumableSuspension.call(host, run, cause);
    }
}
