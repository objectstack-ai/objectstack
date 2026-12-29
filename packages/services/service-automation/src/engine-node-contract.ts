// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] The node executor contract (the Plugin Extension Point a node type
// implements): `DEFAULT_BRANCH_LABEL`, `NodeExecutor`, the suspension release
// shapes, `NodeFailureClass` and `NodeExecutionResult`: top-level declarations
// of `engine.ts`, moved out of it whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { FlowNodeParsed, ActionDescriptor, ExecutionStepMetrics, FlowRefusedWrites } from '@objectstack/spec/automation';
import { FLOW_DECISION_DEFAULT_BRANCH_LABEL } from '@objectstack/spec/automation';
import type { AutomationContext, ScreenSpec } from '@objectstack/spec/contracts';
import type { FlowInnerRefusal } from '@objectstack/spec/api';
import type { DroppedFieldsEvent } from '@objectstack/spec/data';
import type { StepLogEntry } from './engine-run-log.js';

/**
 * The branch a `decision` node reports when it DECLARED `config.conditions` and
 * none of them matched — "fall through to the declared fallback".
 *
 * Two spellings claim it in `RunModule#traverseNext`: an out-edge
 * literally `label`led `'default'` (the historical, documented spelling) and an
 * out-edge marked `isDefault: true` (the BPMN default flow, canonical since
 * #4414). A decision that declares NO conditions reports no branch at all — it
 * has nothing to fall through *from*, and inventing a label for it is what made
 * every decision node in the repo emit an unclaimable `'default'`.
 *
 * [#36584] The word itself is the spec's `FLOW_DECISION_DEFAULT_BRANCH_LABEL`
 * (`@objectstack/spec/automation`), the one a drawing reads, imported rather
 * than spelled a second time here.
 */
export const DEFAULT_BRANCH_LABEL = FLOW_DECISION_DEFAULT_BRANCH_LABEL;

// ─── Node Executor Interface (Plugin Extension Point) ───────────────

/**
 * Each node type corresponds to a NodeExecutor.
 * Third-party plugins only need to implement this interface and register
 * it with the engine to extend automation capabilities.
 */
export interface NodeExecutor {
    /** Registry node type (built-in id or plugin-defined) */
    readonly type: string;

    /**
     * Optional ADR-0018 action descriptor. When present, it is published into
     * the engine's action registry and surfaced via {@link AutomationEngine.getActionDescriptors}
     * — feeding flow validation and the designer palette. Plugins SHOULD publish
     * one so their node appears in the palette and validates as a legal flow node.
     */
    readonly descriptor?: ActionDescriptor;

    /**
     * Execute a node
     * @param node - Current node definition
     * @param variables - Flow variable context (read/write)
     * @param context - Trigger context
     * @returns Execution result (may include output data, branch conditions, etc.)
     */
    execute(
        node: FlowNodeParsed,
        variables: Map<string, unknown>,
        context: AutomationContext,
    ): Promise<NodeExecutionResult>;

    /**
     * The mirror of `suspend: true` — called once a suspension THIS node type
     * created is consumed, whichever path consumed it (#5512).
     *
     * A pausing executor usually arms something external on entry (a one-shot
     * wake-up job, a reminder, a lease). Only its own wake path used to tear
     * that down, so a pause ended by *anything else* — an external
     * `resume(runId)` through the REST door, a {@link AutomationEngine.cancelRun},
     * a subflow ancestor failing — left the armature live: #5512 was a
     * `flow-wait` one-shot still `active` in `sys_job` a day after its run had
     * completed, pointed at a run that no longer existed.
     *
     * Called by `SuspensionModule#forgetSuspendedRun`, the single choke
     * point every consumption goes through, so an executor that implements this
     * disarms on **all** of them and never needs to know which one fired. It
     * runs after the suspension is gone from the cache and the durable store:
     * teardown is best-effort observability work and must not hold up (or fail)
     * the continuation — the engine catches and logs whatever it throws.
     *
     * @param release - Which suspension ended, and how. `correlation` is the
     *   handle the executor itself returned at suspend time.
     */
    onSuspensionReleased?(release: SuspensionRelease): Promise<void> | void;

    /**
     * Asked before a run goes on from a pause, whatever kind of pause and
     * whichever door resumes it, where a step of this type was passed: by the
     * run itself, by a run above it, or by a run it called, on the same record
     * ({@link PassedStep}). Nothing is asked for any other run
     * (`./resume-judges.ts`).
     *
     * The pause is not consumed yet. Answer `undefined` and the run goes on.
     * An executor that ended the run ({@link AutomationEngine.cancelRun})
     * answers why: the resume is refused `RUN_NOT_FOUND` with that reason, and
     * no edge is followed. The engine takes that on the executor's word: a run
     * it answers for and did not end stays parked, and is asked about again at
     * its next resume. A throw refuses the resume `STORE_UNAVAILABLE`: the
     * run stays parked, and the same resume can be made again. So does a resume
     * while plugins may still register node types, where the run, or a run that
     * waits for it, passed a step of a type that none has registered yet.
     */
    judgeResume?(resuming: ResumingRun): Promise<{ ended: string } | undefined>;
}

/** A step of a judging type ({@link NodeExecutor.judgeResume}) that was passed, and the record it was passed on. */
export interface PassedStep {
    type: string;
    /** The run that passed it. */
    runId: string;
    object: string | null;
    recordId: string | null;
}

/** A run about to go on from its pause, as {@link NodeExecutor.judgeResume} is asked about it. */
export interface ResumingRun {
    runId: string;
    /** The node it is parked at, and its type. */
    nodeId: string;
    nodeType: string;
    /** The context its next segment runs on. */
    context: AutomationContext;
    /** The passed steps of the asked type. Not empty. */
    passed: readonly PassedStep[];
}

/** How a suspension ended — see {@link SuspensionRelease}. */
export type SuspensionReleaseReason =
    /** Continued past the paused node (timer fired, signal arrived, screen submitted, …). */
    | 'resumed'
    /** Terminally failed while paused (e.g. a subflow descendant failed under it). */
    | 'failed'
    /** Terminally cancelled while paused ({@link AutomationEngine.cancelRun}, ADR-0044). */
    | 'cancelled';

/**
 * A consumed suspension, handed to {@link NodeExecutor.onSuspensionReleased} so
 * the node that armed a pause can tear down what it armed (#5512).
 */
export interface SuspensionRelease {
    runId: string;
    flowName: string;
    /** The node the run was paused at — the one whose executor is notified. */
    nodeId: string;
    /**
     * The correlation key the node returned with `suspend: true` (its own handle
     * on the pause — e.g. the `wait` node's one-shot job name). Absent when the
     * node suspended without one.
     */
    correlation?: string;
    reason: SuspensionReleaseReason;
}

/**
 * Why a node failed — the question a `fault` edge's routing decision turns on
 * (#3863).
 *
 *  - `runtime` — the world did not cooperate: an `http` node got a 404, a
 *    connector rate-limited, the data engine rejected a write. The metadata is
 *    fine and a later run could succeed. A declared `fault` edge routes it.
 *  - `guard` — the METADATA is wrong, and a refuse-to-execute guard said so:
 *    a filter operand evaluated to nothing (#3810), a data node names no
 *    object, a run would execute unscoped (ADR-0049/#1888). Re-running changes
 *    nothing, and the refusal IS the safety property. Not routable — it stays
 *    fatal whether or not a `fault` edge exists.
 *
 * The split exists because without it a `fault` edge is a one-edge switch that
 * turns off the platform's data-safety guarantees: attach one to a
 * `delete_record` and #3810's protection against emptying the object is gone,
 * while the run still reports success. Absent, this defaults to `runtime`, so
 * every executor written before the field keeps its current routing behaviour.
 */
export type NodeFailureClass = 'runtime' | 'guard';

export interface NodeExecutionResult {
    success: boolean;
    output?: Record<string, unknown>;
    error?: string;
    /**
     * Commit c5a7448d5 — the platform's own classified failure code (ADR-0112
     * `StandardErrorCode`, e.g. `DUPLICATE_RECORD`), when the executor chose
     * to surface one. `error` stays the human-readable sentence a run log or
     * a notification renders; `code` is what a `try_catch` catch region or a
     * `fault` edge handler can actually BRANCH on (`{$error.code}`) to tell
     * "the row is already there" apart from "the store is down" or any other
     * reason the same string-shaped `error` could otherwise describe.
     * Optional, and deliberately narrow per executor rather than "any
     * platform envelope, forwarded wholesale": the CRUD executors are the only
     * ones that set it today, each only for a code it classifies itself —
     * `create_record` for `DUPLICATE_RECORD` (commit c5a7448d5), `get_record`
     * for the data door's own code on a filter that evaluates the
     * stored-metadata family (#21623), and `create_record` / `update_record` /
     * `delete_record` for `PERMISSION_DENIED` on a stored-metadata family
     * target (#21624) — never a code a driver error might someday carry
     * unaudited. An executor that never classifies
     * a failure leaves it unset, exactly as before this field existed. See
     * `ExtensionsModule#executeNode`, which copies it onto `$error`
     * beside `message`, and `try_catch`'s executor, which preserves it
     * across its own `errorVariable` binding (subject to the identity guard
     * described there — a node that FAILS BY THROWING with no fault edge of
     * its own must not inherit an earlier failure's leftover `code`).
     */
    code?: string;
    /**
     * [#24914, ruling B′] The producer-marked END-USER text of the refusal this
     * node's data call met, verbatim (`declaredUserMessage`'s reading of the
     * caught error) — absent when the producer marked none. Only meaningful
     * when `success` is false. Never read by the flow itself: it is carried to
     * the run's caller as `AutomationResult.userMessage`, through the brand
     * `ExtensionsModule#executeNode` puts on the failure it throws
     * (`inner-refusal.ts`). `error` keeps its wording; this rides beside it.
     */
    userMessage?: string;
    /**
     * [#24914, ruling B′] The refusal this node's data call met, structured —
     * `{ code, message }`, `code` in its WIRE spelling (`UNIQUE_VIOLATION`
     * where {@link code} above says `DUPLICATE_RECORD` in-flow). Set by the
     * CRUD executors' catch arms, and only for a thrown value that declared a
     * 4xx answer (`refusalCarriedBy`, `inner-refusal.ts`). Carried to the
     * run's caller as `AutomationResult.innerRefusal`, exactly like
     * {@link userMessage}; ⛔ never synthesised from `error`'s text.
     */
    innerRefusal?: FlowInnerRefusal;
    /**
     * #3863 — why this failed, which decides whether a `fault` edge may route it.
     * Only meaningful when `success` is false; defaults to `runtime`.
     * See {@link NodeFailureClass}.
     */
    errorClass?: NodeFailureClass;
    /**
     * #3407: advisory warnings surfaced on the step's log entry. The step still
     * SUCCEEDS — a warning flags a legal-but-surprising outcome (e.g. an
     * `update_record` whose requested fields the data layer legally stripped as
     * `readonly`/`readonlyWhen`) so the run trace never shows a clean success
     * for a write that partially didn't land. `ExtensionsModule#executeNode`
     * copies them onto the {@link StepLogEntry}.
     */
    warnings?: string[];
    /**
     * #32861: the data engine's own drop events behind the strip warnings
     * above — the structured half a write node (`create_record` /
     * `update_record`) received from `onFieldsDropped`. Copied onto the
     * {@link StepLogEntry} beside `warnings`, and folded from there onto the
     * run's terminal answer (`AutomationResult.droppedFields`), so the door
     * that started the run can tell its caller which values never landed.
     * Omitted when nothing was dropped.
     */
    droppedFields?: DroppedFieldsEvent[];
    /**
     * The records this node was given and the platform refused to store, for a
     * node that takes a refusal as a result and goes on: one entry per object.
     * Copied onto the {@link StepLogEntry} and folded from there onto the
     * run's terminal answer (`AutomationResult.refusedWrites`). A node that
     * FAILS on a refusal sets {@link innerRefusal} instead. Omitted when
     * nothing was refused.
     */
    refusedWrites?: FlowRefusedWrites[];
    /** Used by decision nodes — returns the selected branch label */
    branchLabel?: string;
    /**
     * ADR-0019 durable pause. When `true`, the node has done its on-entry work
     * (e.g. opened an approval request) and the run should **suspend** here: the
     * engine persists a continuation, stops traversal, and `execute()` returns
     * `{ status: 'paused', runId }`. The run is continued later via
     * {@link AutomationEngine.resume}. Any `output` is written to variables
     * before suspending. The node reads its own run id from the `$runId`
     * flow variable so it can map the run to external state.
     */
    suspend?: boolean;
    /**
     * Optional correlation key surfaced on the suspended-run record (e.g. an
     * approval request id). For observability / lookup; not required to resume.
     */
    correlation?: string;
    /**
     * [ADR-0162 Execution item 8] The child runs this execution of the node
     * started — a `subflow`'s one run, the item runs of a `map` — on every exit,
     * paused, failed, refused or completed, where a run started and has an id
     * (a child that paused with no run id names none). The engine copies them
     * onto the step's {@link StepLogEntry} (`childRunIds`), so a reader of the
     * run's log reaches each child run without the parent's context: at most
     * {@link MAX_STEP_CHILD_RUN_IDS} of them, the first ones started, and
     * `childRunIdsTruncated` on the step where this execution started more.
     * Two bounds of the durable history can still leave a reader without a
     * link. A log of more than {@link MAX_PERSISTED_HISTORY_STEPS} steps is
     * compacted ({@link compactStepLogForHistory}), which can drop a step
     * with its link. And a step log over the history row's byte cap has its
     * links shed before any step is dropped, each step that named child runs
     * marked `childRunIdsTruncated` (`serializeStepsBounded` in
     * `suspended-run-store.ts`).
     */
    childRunIds?: string[];
    /**
     * Screen to render — set by a `screen` node that suspends to collect input.
     * Surfaced on the paused {@link AutomationResult} so a UI runner can render
     * the form and `resume()` with the values.
     */
    screen?: ScreenSpec;
    /**
     * [#18110 / #18555] Terminal REFUSAL. When `true`, the node evaluated
     * successfully and the answer is *no*: the engine stops traversal here and
     * the run finishes as a TERMINAL `refused` (a member of
     * {@link TERMINAL_RUN_STATUSES} since #15788 — ⛔ no new status value),
     * carrying {@link NodeExecutionResult.refusalMessage} onto the result and
     * the run-history row.
     *
     * **The twin of {@link NodeExecutionResult.suspend}, deliberately.** Both
     * are executor-facing flags asking `ExtensionsModule#executeNode` to
     * throw an internal unwinding signal, and both are read at the same point:
     * AFTER the node's success step is pushed, after its `childSteps` are
     * folded and after its output is written back. That position is the whole
     * design — it is what keeps a refusing node's own #4354 `metrics`
     * (`selected` / `acted` / `unmeasuredEffect`) in the run log and therefore
     * in the run summary, instead of losing them to an unwind that began
     * earlier. ⛔ Not a second unwinding protocol: `FlowRefusalSignal` already
     * reuses `FlowSuspendSignal`'s, and this member is that protocol's
     * executor-facing half, exactly as `suspend` is the pause's.
     *
     * ⚠️ `refused` here is the run OUTCOME — *a refusal is a successful
     * evaluation that says no* — ⛔ NOT this package's other `refused`, the
     * GUARD refusal (`refuseNode`, `guard-refusal.ts`, the resume-authority
     * gate), which is a kind of FAILURE. A node that failed says so with
     * `success: false`, and this flag is read only past the failure arm: on a
     * failing result it changes nothing, which is the right answer rather than
     * an oversight.
     *
     * **Precedence over `suspend`**: a refusal is terminal and a pause is a
     * promise to come back, so a result carrying both REFUSES. Persisting a
     * continuation for a decision the author already made would drop the
     * refusal on the floor — the same fail-open direction this channel exists
     * to close. No first-party executor sets both (`subflow` / `map` read one
     * child status); one that does has declared a contradiction.
     *
     * ⚠️ With ONE exception, and it is FAIL-CLOSED. The #6667
     * undeclared-suspension guard runs ahead of all of this and reads
     * {@link NodeExecutionResult.suspend} alone: when the node type resolves to
     * an action descriptor that does not declare `supportsPause: true`, that
     * guard REPLACES the whole result with a guard refusal, the failure arm
     * answers it, and `refuse` is never read at all — the run ends `failed`,
     * not `refused`. That is the correct end for a declaration defect (⛔ no
     * `fault` edge may route it, and re-running the flow unchanged can never
     * fix it), so ⛔ do not reorder the guard to let this member through. The
     * paragraph above describes the case the guard has nothing to say about:
     * a type with no descriptor, or one that declares the pause it uses.
     *
     * Set today by `subflow` (#18110) and `map` (#18555) when their child run
     * returned `status: 'refused'`: a refusal an author wrote inside a child
     * flow must not roll up to the parent as an ordinary success.
     */
    refuse?: boolean;
    /**
     * The rendered reason for {@link NodeExecutionResult.refuse}, surfaced as
     * `AutomationResult.refusalMessage` and on the terminal run-history row.
     *
     * For `subflow` / `map` this is the CHILD run's own `refusalMessage`,
     * already interpolated against the child's live variables — passed through,
     * ⛔ never re-rendered and ⛔ never replaced with text this node invented.
     * `undefined` only when the refusal carried none, recorded honestly rather
     * than filled in.
     */
    refusalMessage?: string;
    /**
     * #1479: step logs produced inside the node's structured region(s). A
     * container node (`loop` / `parallel` / `try_catch`) collects the
     * {@link AutomationEngine.runRegion} return value(s) here; `ExtensionsModule#executeNode`
     * appends them to the parent run log right after the container's own step,
     * so per-iteration / per-branch body steps surface in run observability.
     */
    childSteps?: StepLogEntry[];
    /**
     * #4354: how many records this execution **read** and **wrote**, reported by
     * the executor and folded into the run summary by {@link summarizeRun}.
     *
     * Declared by the node rather than inferred by the engine from `output`,
     * because only the node knows what its result *means*: `update_record`'s
     * `result` is a row count on a bulk write and the updated record on a
     * by-id one, `delete_record`'s can be a boolean, `notify`'s is a delivery
     * count. An engine that sniffed those shapes would be guessing, and a
     * machine-readable count that guesses is worse than none (ADR-0076 D12 —
     * "machine-readable surfaces must not lie").
     *
     * Omit it entirely for a node that touches no records (`decision`,
     * `assignment`): absent means "reads/writes nothing", which is a different
     * fact from `0`.
     */
    metrics?: ExecutionStepMetrics;
}
