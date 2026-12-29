// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The run log: the log and history bounds, `nestedChildRunId`,
// `chainEntryOf`, `AutomationEngineOptions`, `StepLogEntry`,
// `compactStepLogForHistory` and `ExecutionLogEntry`: top-level declarations of
// `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type {
    ExecutionLog,
    ExecutionStepMetrics,
    ExecutionStepSkipReason,
    FlowRefusedWrites,
    FlowRunSummary,
} from '@objectstack/spec/automation';
import type { ScheduledWorkPolicy } from '@objectstack/types';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import type { CredentialResolver } from './credential-resolver.js';
import type { ChainRestoreEntry, SuspensionRestoreResult } from './engine-resume.js';

/**
 * Default ceiling on the in-memory execution-log ring buffer. Execution logs are
 * process-local and diagnostic only (launch-readiness P1-2, in
 * `docs/launch-readiness.md` as of commit df8aac41); the buffer keeps
 * the most recent N entries and evicts the oldest, so memory is bounded
 * regardless of throughput. Operators tune the window via
 * {@link AutomationServicePluginOptions.maxLogSize}. Durable, queryable run
 * history is the DB-backed `sys_automation_run` store (a post-GA HA item), not
 * this buffer.
 */
export const DEFAULT_MAX_EXECUTION_LOG_SIZE = 1000;

/**
 * Max steps persisted per terminal run-history row (#2585). The tail of the
 * step log is kept — the last steps carry the failure — so durable single-run
 * detail stays meaningful without letting a pathological loop-heavy run write
 * an unbounded `steps_json` column.
 */
export const MAX_PERSISTED_HISTORY_STEPS = 200;

/**
 * [ADR-0162 Execution item 8; seat ruling 7258590209 on #37767] Most child
 * run ids one step names ({@link StepLogEntry.childRunIds}). A `map` starts
 * up to its 10,000-item cap of item runs, and one run id is about 40
 * characters: named whole, one step could carry a run's step log past the
 * history row's byte cap and cost the row the steps it keeps. A step whose
 * execution started more names the first ones started and carries
 * `childRunIdsTruncated: true`, so a reader never takes the list for all of
 * them. The same number as the approvals plugin's cap on the runs one
 * judgement of an approval reads (`MAX_RUNS_READ_PER_APPROVAL` in
 * `@objectstack/plugin-approvals`): the plugin's real-engine reconciler
 * suite ties the two, asserting that a step of a map of one item more names
 * exactly that many runs.
 */
export const MAX_STEP_CHILD_RUN_IDS = 200;

/**
 * Cap on the in-memory `ConsumedSuspensionModule#consumedSuspensions` journal —
 * the hot half of the operator restore path (#13909).
 *
 * Bounded because each entry holds a whole suspension (variables, steps,
 * context), and SMALL because it is a cache, not the record: with a
 * {@link SuspendedRunStore} configured, the authoritative copy rides the run's
 * own terminal history row and outlives both this map and the process. A
 * store-less engine keeps only the newest N, and
 * {@link AutomationEngine.restoreConsumedSuspension} answers
 * `NO_CONSUMED_SUSPENSION` for an evicted one rather than implying the run was
 * never suspended.
 */
export const MAX_CONSUMED_SUSPENSIONS = 50;

/**
 * [#15222] How far a chain restore walks in either direction before it stops —
 * the same bound `failAncestors` puts on the walk that CREATED the chain, so
 * the repair can reach exactly as deep as the cascade could, and a corrupt
 * context cannot make either loop run forever.
 */
export const MAX_RESTORE_CHAIN_HOPS = 32;

/**
 * [#15222] The child run a parked run is awaiting, read off the correlation
 * the engine already writes when it parks a parent at a nested node —
 * `subflow:<childRunId>` for a subflow (`builtin/subflow-node.ts`) and
 * `map:<childRunId>` for a `map` unit (ADR-0037 A2).
 *
 * ⛔ Not a new link and not a new field: this is the SAME string the delegation
 * path in `resumeInternal` slices to find the child it must forward a signal
 * to. Naming it once here is what keeps the restore walk and the resume walk
 * reading one fact.
 */
export function nestedChildRunId(correlation: string | undefined): string | undefined {
    if (typeof correlation !== 'string') return undefined;
    for (const prefix of ['subflow:', 'map:']) {
        if (correlation.startsWith(prefix)) return correlation.slice(prefix.length) || undefined;
    }
    return undefined;
}

/** [#15222] One chain member's outcome, projected from its own restore result. */
export function chainEntryOf(runId: string, result: SuspensionRestoreResult): ChainRestoreEntry {
    return {
        runId,
        restored: result.restored,
        ...(result.refusal !== undefined ? { refusal: result.refusal } : {}),
        reason: result.reason,
        ...(result.flowName !== undefined ? { flowName: result.flowName } : {}),
        ...(result.nodeId !== undefined ? { nodeId: result.nodeId } : {}),
    };
}

/**
 * Level the one-line-per-terminal-run summary is logged at (#4354), or `'off'`.
 *
 * Defaults to `'info'` — deliberately. The whole premise of #4354 is that a
 * scheduled flow which silently stopped working emits **no signal at all**, and
 * a line nobody sees at their production log level is the same non-signal. A
 * host running very high-frequency record-change flows can turn the volume down
 * to `'debug'` (or off) via {@link AutomationServicePluginOptions.runSummaryLog},
 * which is a decision about noise, not about whether the platform measures.
 */
export type RunSummaryLogLevel = 'info' | 'debug' | 'off';

/**
 * One flow whose node types the (sealed) vocabulary does not cover — the
 * ADR-0018 §M1 audit entry produced by
 * {@link AutomationEngine.getUnknownNodeTypeAudit}.
 *
 * Structured rather than a log line because the finding has two consumers with
 * different needs: the plugin warns per entry at `kernel:bootstrapped`, and a
 * host (CLI startup summary, a health endpoint) reads the state off the engine
 * — the same split as {@link AutomationEngine.getTriggerBindingAudit}.
 */
export interface UnknownNodeTypeAuditEntry {
    /** Flow that references the unknown type(s). */
    flowName: string;
    /** Node `type` values no executor and no action descriptor covers. */
    unknownTypes: string[];
    /** The full vocabulary the audit judged against, for the operator's benefit. */
    knownTypes: string[];
}

/** Construction options for {@link AutomationEngine}. */
export interface AutomationEngineOptions {
    /**
     * Max in-memory execution-log entries retained (ring buffer; oldest evicted).
     * Defaults to {@link DEFAULT_MAX_EXECUTION_LOG_SIZE}. Must be > 0.
     */
    maxLogSize?: number;
    /**
     * The longest chain of record-change runs, each started by a write the run
     * before it made. The run past it is refused before its start condition is
     * evaluated: it is logged as an `error` and recorded as a failed run in the
     * flow's run history, both naming the chain's newest flows. The limit counts
     * the length of a chain, not how many records one run writes.
     * Defaults to {@link DEFAULT_MAX_RECORD_CHANGE_CHAIN_DEPTH} (16). Must be a
     * whole number of at least 1: any other value, `0` and `Infinity` included,
     * fails the engine's construction, and none turns the limit off.
     */
    maxRecordChangeChainDepth?: number;
    /**
     * Level for the per-terminal-run summary line (#4354). Defaults to `'info'`.
     * See {@link RunSummaryLogLevel}.
     */
    runSummaryLog?: RunSummaryLogLevel;
    /**
     * [#19834] THIS kernel's scheduled-work policy — a value, or a resolver
     * called at each bind. Absent (the default), the engine reads the
     * zero-argument deployment resolver `resolveScheduledWorkPolicy()` exactly
     * as before, so `OS_AUTOMATION_SCHEDULED_WORK_ENABLED` keeps its meaning.
     *
     * For a host that runs several kernels in one process whose plans differ
     * (one scheduled work OFF, its sibling ON): the per-kernel answer has
     * nowhere else to live, because the deployment resolver reads one
     * process-wide environment. A time-triggered flow this policy leaves
     * unarmed is reported through the same branch as a deployment-disabled one
     * — on the bind log, the binding audit and the status row — with the
     * sentence `scheduledWorkDisabledReason(policy)` answers [#21110]: the
     * policy's `hostDisabledReason` when the host gave one, else
     * `SCHEDULED_WORK_DISABLED_REASON`, which names the deployment switch.
     *
     * ⚠️ Hand the SAME policy to `ScheduleTriggerPlugin` and
     * `TimeRelativeTriggerPlugin` of the same kernel: each trigger keeps its own
     * gate (for a host that drives it without this engine), and a trigger
     * reading a different answer from this engine refuses what the engine let
     * through, which the audit then reports as a binding failure.
     *
     * ⚠️ A hand-built value owes the resolver's invariant:
     * `requiresActingOrganization === enabled && runOwnership === 'declared'`.
     * Spreading the deployment's reading and overriding only `enabled` breaks
     * it under an `isolated` posture.
     */
    scheduledWorkPolicy?: ScheduledWorkPolicy | (() => ScheduledWorkPolicy);
    /**
     * Resolves an `api` flow's start-node `config.secretRef` — the name of its
     * inbound hook secret, which the deployment fills — at every post. The
     * automation plugin hands its own `credentialResolver` here, so a
     * connector's `credentialRef` and a hook's `secretRef` resolve through one
     * resolver. Absent: {@link defaultEnvCredentialResolver}, an environment
     * variable of that name.
     */
    credentialResolver?: CredentialResolver;
}

/**
 * Execution step log entry. Part of a {@link SuspendedRun}'s persisted state, so
 * it survives serialization to a durable {@link SuspendedRunStore}.
 */
export interface StepLogEntry {
    nodeId: string;
    nodeType: string;
    nodeLabel?: string;
    status: 'success' | 'failure' | 'skipped';
    startedAt: string;
    completedAt?: string;
    durationMs?: number;
    error?: { code: string; message: string; stack?: string };
    /**
     * #3407: advisory warnings from the node executor ({@link NodeExecutionResult.warnings}).
     * A `success` step may carry warnings — e.g. an `update_record` whose
     * requested fields the data layer legally stripped (`readonly` /
     * `readonlyWhen`) — so the Runs surface shows WHY a successful write
     * partially didn't land instead of a silent success.
     */
    warnings?: string[];
    /**
     * #32861: the structured drop events behind those warnings
     * ({@link NodeExecutionResult.droppedFields}). On the step, not in a
     * run-scoped side table, so a run that pauses keeps them with the steps it
     * persists and the resumed run's terminal answer folds the whole run
     * (`dropEventsOf`).
     */
    droppedFields?: DroppedFieldsEvent[];
    /**
     * The records this step was given and the platform refused
     * ({@link NodeExecutionResult.refusedWrites}), on the step for the reason
     * {@link droppedFields} is.
     */
    refusedWrites?: FlowRefusedWrites[];
    /**
     * [ADR-0162 Execution item 8] The child runs this step started
     * ({@link NodeExecutionResult.childRunIds}), as `ExecutionStepLogSchema`
     * declares the member: a `subflow`'s one run, the item runs of a `map`,
     * at most {@link MAX_STEP_CHILD_RUN_IDS}. Absent where the step started
     * none.
     */
    childRunIds?: string[];
    /**
     * [ADR-0162 Execution item 8; seat ruling 7258590209 on #37767] `true`
     * where this step started more child runs than `childRunIds` names: its
     * execution started more than {@link MAX_STEP_CHILD_RUN_IDS}, or the
     * history row shed the step's links to fit its byte cap (`childRunIds`
     * is then absent). Absent where the list names every child run the step
     * started.
     */
    childRunIdsTruncated?: true;
    /**
     * #1479: structured-region grouping. When a step ran inside a `loop` /
     * `parallel` / `try_catch` body region, these tag it with its **immediate**
     * container so run observability can distinguish per-iteration / per-branch
     * body steps from top-level ones. Set by {@link AutomationEngine.runRegion}.
     *
     * #15230: the innermost region wins the IDENTITY fields — `parentNodeId`,
     * `regionKind`, `retryAttempt` name which region actually ran the step, and
     * a step a nested region already claimed keeps them. The INDEX fields
     * (`iteration`, `branch`) are instead carried THROUGH nesting: an enclosing
     * region fills the one the inner region left undefined rather than having
     * it discarded.
     *
     * ⚠️ This interface is NOT derived from the spec's `ExecutionStepLog`
     * (`packages/spec/src/automation/execution.zod.ts`). The two are held in
     * step by the type-level pin in `builtin/region-index-keys.test.ts` — by
     * that assertion, not by this comment.
     */
    parentNodeId?: string;
    /**
     * Zero-based iteration of the enclosing `loop`, carried through any
     * nesting. **Single-valued** (#15230, maintainer ruling 2026-09-03): it no
     * longer doubles as the parallel branch index — that lives on `branch`.
     * A step inside a `try` / `catch` region nested in a loop body carries the
     * enclosing loop's iteration here, because such a region has no index of
     * its own.
     */
    iteration?: number;
    /**
     * #15230: zero-based index of the enclosing `parallel` branch. Present only
     * on a step inside a parallel branch, absent everywhere else. When the
     * parallel node is itself inside a loop body the step carries BOTH — the
     * row through `iteration`, the branch through here — which is what the
     * overload could not express: the branch index won outright and no step of
     * that branch recorded which row it ran for.
     */
    branch?: number;
    /** Which region kind the step ran in: `loop-body` | `parallel-branch` | `try` | `catch`. */
    regionKind?: string;
    /**
     * #7546: zero-based `try_catch` attempt this step ran in — `0` is the first
     * try, `1` the first retry. Set only on `try`-region steps, and only by a
     * container that actually retries, so its presence is itself the signal
     * that a retry ladder ran.
     *
     * Not new vocabulary: `retryAttempt` has been declared on the spec's
     * `ExecutionStepLogSchema` since the schema was written, with exactly this
     * meaning ("Retry attempt number (0 = first try)") and — until now — no
     * producer anywhere in the engine. Surfacing failed attempts (#7546) is
     * what finally gives the declared key a writer, which is the direction
     * declared-=-enforced asks for: consume the existing declaration rather
     * than invent a second spelling beside it.
     */
    retryAttempt?: number;
    /**
     * #4354: records this step read / wrote, copied from
     * {@link NodeExecutionResult.metrics}. Folded into the run summary.
     */
    metrics?: ExecutionStepMetrics;
    /**
     * #4354: the gate that closed in front of this node, on a `skipped` step.
     * Written by `RunModule#traverseNext` when a conditional
     * out-edge evaluates false — the shape #4347 could not surface: a loop-body
     * edge that never opened left no trace at all, so a sweep that nudged
     * nobody looked exactly like a sweep with nobody to nudge.
     */
    skippedBy?: ExecutionStepSkipReason;
}

/**
 * Compact a run's step log for durable history (#2585, #3234).
 *
 * Under {@link MAX_PERSISTED_HISTORY_STEPS} the log is persisted whole (only
 * `error.stack` is dropped — the code/message pair is the designer-facing "why";
 * stacks bloat rows without aiding the Runs surface).
 *
 * Over budget — a long `loop` alone can emit `iterations × body-steps` entries —
 * a plain tail-slice would drop the `loop`/`parallel`/`try_catch` **container**
 * step (it precedes all its body steps) and every early iteration, leaving the
 * Runs surface with body steps it can no longer nest and, worse, silently hiding
 * an early failure. Instead select a bounded, order-preserving subset that keeps
 * the run's structural backbone:
 *
 *  1. Every **top-level** step (`parentNodeId === undefined`) — `start`/`end`,
 *     main-graph nodes, and the region container steps. Bounded by the flow's
 *     static node count, not by loop iterations.
 *  2. Every **failure**, wherever it occurred — the reason the run is worth
 *     keeping — each pulled in with its ancestor container chain for context.
 *  3. The most **recent** body steps (the tail shows what the run was doing when
 *     it ended), each also pulled in with its ancestor chain.
 *
 * Every retained body step therefore keeps its enclosing container(s), so the
 * compacted log never contains an orphan and the observability surface's
 * per-iteration / per-region nesting still reconstructs; the result is
 * hard-capped at `max` so `steps_json` stays bounded (#2585).
 */
export function compactStepLogForHistory(
    steps: StepLogEntry[],
    max: number = MAX_PERSISTED_HISTORY_STEPS,
): StepLogEntry[] {
    const strip = (s: StepLogEntry): StepLogEntry =>
        s.error?.stack ? { ...s, error: { code: s.error.code, message: s.error.message } } : s;

    if (steps.length <= max) return steps.map(strip);

    // Nearest preceding container-instance index for each step (its parent), or
    // -1 when top-level / its container is not in the log. The flat log is
    // pre-order, so a step's container is the closest earlier step whose nodeId
    // equals this step's parentNodeId (the same instance `buildStepTree` nests
    // under). O(n) via a running last-seen-index map.
    const parentIdx = new Array<number>(steps.length).fill(-1);
    const lastSeen = new Map<string, number>();
    for (let i = 0; i < steps.length; i++) {
        const pid = steps[i].parentNodeId;
        if (pid !== undefined) parentIdx[i] = lastSeen.get(pid) ?? -1;
        lastSeen.set(steps[i].nodeId, i);
    }
    // Indices of `i`'s ancestor chain (i first) not already selected in `into`.
    const missingChain = (i: number, into: Set<number>): number[] => {
        const chain: number[] = [];
        for (let k = i; k >= 0 && !into.has(k); k = parentIdx[k]) chain.push(k);
        return chain;
    };

    const keep = new Set<number>();
    // (1) + (2): structural backbone + every failure, each with its container chain.
    for (let i = 0; i < steps.length; i++) {
        if (steps[i].parentNodeId === undefined || steps[i].status === 'failure') {
            for (const k of missingChain(i, keep)) keep.add(k);
        }
    }

    const emit = (): StepLogEntry[] => {
        let idx = [...keep].sort((a, b) => a - b);
        // The backbone alone can exceed the cap on a very large flow — keep the
        // most recent `max` selected steps so the row stays bounded.
        if (idx.length > max) idx = idx.slice(idx.length - max);
        return idx.map((i) => strip(steps[i]));
    };
    if (keep.size >= max) return emit();

    // (3): fill the remaining budget with the most recent body steps, each with
    // its ancestor chain so no retained body step is left orphaned.
    for (let i = steps.length - 1; i >= 0 && keep.size < max; i--) {
        if (keep.has(i)) continue;
        const chain = missingChain(i, keep);
        if (keep.size + chain.length <= max) for (const k of chain) keep.add(k);
    }
    return emit();
}

/**
 * Internal execution log entry — compatible with ExecutionLog from spec.
 */
export interface ExecutionLogEntry {
    id: string;
    flowName: string;
    flowVersion?: number;
    status: ExecutionLog['status'];
    startedAt: string;
    completedAt?: string;
    durationMs?: number;
    /**
     * [#32284] `ExecutionLogSchema.waitMs`: the part of `durationMs` the run
     * spent suspended, summed over every pause it has left — `0` on a run
     * that never paused, absent when not recorded. Written beside `durationMs`
     * at every site that writes one; never derived from it here.
     */
    waitMs?: number;
    trigger: { type: string; userId?: string; object?: string; recordId?: string; metadata?: Record<string, unknown> };
    // ↑ built by `buildRunTrigger` at EVERY site — see its doc comment for why
    // that is a chokepoint rather than eight object literals.
    steps: StepLogEntry[];
    /**
     * #7639: the run's variable map, written at the two `paused` sites only —
     * the point-in-time snapshot the run suspended holding, and the SAME object
     * handed to `SuspensionModule#persistSuspendedRun`.
     *
     * Not new vocabulary. `ExecutionLogSchema` has declared
     * `variables` ("Final state of flow variables") since the schema was
     * written, and this interface has declared it for as long — with no
     * producer anywhere, so the key `GET /automation/:name/runs/:runId`
     * publishes was never populated by anything. That is the same
     * declared-with-no-writer shape as `StepLogEntry.retryAttempt` (#7546):
     * consume the existing declaration rather than invent a second spelling.
     *
     * Why `paused` and not every status: a paused run is the one an operator
     * cannot otherwise inspect. A terminal run has already produced its
     * `output`, and its step log says what ran; a run stopped at an approval or
     * a screen has produced neither, so "what did the previous node actually
     * resolve, and why did the next one route the way it did?" was answerable
     * only by inference. Widening to `completed`/`failed` would be a disclosure
     * change with no card behind it — those runs keep exactly the fields they
     * had.
     *
     * SNAPSHOT, not a live read: taken at the suspend, never refreshed. The map
     * itself is dead by then (the run unwound; resume rebuilds a fresh one from
     * the continuation), so there is nothing later to diverge from — and
     * because the continuation gets this very object, the snapshot an operator
     * reads is by construction the state the run will resume from.
     */
    variables?: Record<string, unknown>;
    output?: unknown;
    error?: string;
    /**
     * [#15788] The rendered refusal, set only on a `refused` run — the `end`
     * node's interpolated `message`. Not new vocabulary: `ExecutionLogSchema`
     * (`@objectstack/spec`) declared `refusalMessage` when lane 1 landed, and
     * this interface is "compatible with ExecutionLog from spec", so the key is
     * consumed rather than invented. Absent on every other status — a failure's
     * reason is the failing step's `error`, and a completion's `successMessage`
     * is copied from the flow definition onto the RESULT, never stored here.
     */
    refusalMessage?: string;
    /**
     * #4354: what the run did, folded out of the FULL step log by
     * `RunModule#recordLog` — before history compaction, so a
     * 5000-iteration loop's counts are exact even though only 200 of its steps
     * are persisted.
     */
    summary?: FlowRunSummary;
}
