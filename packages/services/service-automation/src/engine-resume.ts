// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// [#38667] Resume and suspension: the resume refusal codes, the engine-built
// resume signal, `applyResumeSignal`, `SuspendedRun`, the terminal run
// statuses, `RunRecord`, the consumed-suspension and restore shapes, and
// `SuspendedRunStore`: top-level declarations of `engine.ts`, moved out of it
// whole.
//
// A MOVE, not a redesign: each declaration below is the text it had in
// `engine.ts`, in the same order, comments and docblocks included, unedited
// but for an `export` on a declaration another module now reads. `engine.ts`
// re-exports every name it exported before, so `index.ts` and every module
// that imports `./engine.js` read what they read.

import type { ServedOrganizations } from '@objectstack/core';
import type { FlowRunSummary } from '@objectstack/spec/automation';
import type { AutomationContext, AutomationResult, ResumeSignal, ScreenSpec } from '@objectstack/spec/contracts';
import type { HandedOverResult } from './handed-over-result.js';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import type { FlowInnerRefusal } from '@objectstack/spec/api';
import { hasReservedVariableKeySegment, isEngineVariable } from './scope-key-segments.js';
import { namesAnsweredRecord, writeAnswer, writeStepOutput } from './step-answers.js';
import type { StepLogEntry } from './engine-run-log.js';

/**
 * The refusal codes {@link AutomationEngine.resumeInternal} answers for a
 * resume that NEVER RAN — the run is untouched, nothing executed, and it can
 * still go on once the cause is corrected or has passed (#14379). For
 * `PERMISSION_DENIED` and `RESUME_CHILD_PENDING` that is by the door the
 * refusal names.
 *
 * Read by the subflow delegation path, which forwards a parent's resume down
 * to the child the parent is parked on: a child answering one of these has
 * REFUSED, not failed, so the parent must answer the refusal rather than
 * record a failure. The set is the PRODUCER's own vocabulary — the codes this
 * file returns from that one method — which is why it is a closed list here
 * and not a predicate over state (triage ruling 2026-09-02: branch on the
 * child's `code`, ⛔ never on "is the child's suspension still live", a second
 * store read whose answer can race and which infers intent from state).
 *
 * ⛔ `RUN_NOT_FOUND` is deliberately absent, though `resumeInternal` returns it
 * too: it is the engine's terminal "this pause is gone for good" class (#8684)
 * — no suspension, an unregistered flow, or a node edited away underneath a
 * parked run — which a transport answers **404** and which no retry can fix.
 * A child in that state can never continue, so its parent cannot either.
 */
const RETRYABLE_RESUME_REFUSAL_CODES: ReadonlySet<string> = new Set([
    'INVALID_SCREEN_INPUT',
    'INVALID_SIGNAL',
    'PERMISSION_DENIED',
    'RESUME_CHILD_PENDING',
    'RESUME_IN_PROGRESS',
    'STORE_UNAVAILABLE',
] satisfies ReadonlyArray<NonNullable<AutomationResult['code']>>);

/** Whether an {@link AutomationResult} code names a resume that never ran. */
export function isRetryableResumeRefusal(code: AutomationResult['code']): boolean {
    return code !== undefined && RETRYABLE_RESUME_REFUSAL_CODES.has(code);
}

/**
 * Marks a {@link ResumeSignal} the ENGINE built for its own continuations —
 * the subflow output mapping and the `map` item handoff. Module-private and
 * symbol-keyed, so it cannot arrive from a transport (no JSON body produces a
 * symbol key) and no other package can mint one.
 *
 * Distinct from `RESUME_AUTHORITY_SERVICE`, which answers a different question:
 * that marker says "the owning service authorized this decision" (#3801) and
 * still may not write engine internals; this one says "the engine wrote this
 * signal itself", which is the only case that may.
 */
export const ENGINE_BUILT_SIGNAL = Symbol('objectstack.automation.resume.engineBuilt');

/** On an engine-built signal: the called run or `map` item whose end it tells. */
const ENDED_RUN = Symbol('objectstack.automation.resume.endedRun');

/**
 * Tag a signal the engine constructed for its own continuation. `endedRunId`
 * is the called run or `map` item whose end it tells: a resume goes on by it
 * only from the pause that waits for that run ({@link tellsEndOf}).
 */
export function engineBuilt(signal: ResumeSignal, endedRunId?: string): ResumeSignal {
    return Object.assign(signal, { [ENGINE_BUILT_SIGNAL]: true, ...(endedRunId ? { [ENDED_RUN]: endedRunId } : {}) });
}

/** Whether the engine built `signal` to tell the end of run `runId`. */
export function tellsEndOf(signal: ResumeSignal, runId: string): boolean {
    return isEngineBuilt(signal) && (signal as Record<symbol, unknown>)[ENDED_RUN] === runId;
}

/** Whether the engine built `signal` ({@link engineBuilt}). */
export function isEngineBuilt(signal: ResumeSignal): boolean {
    return (signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] === true;
}

/**
 * Whether `signal` is a caller's: neither the engine's own nor the owning
 * service's (`RESUME_AUTHORITY_SERVICE`: an approval's decision names its own
 * branch and values). A caller supplies only what the waiting step asks for.
 * Neither marker can arrive in a request body.
 */
export function isCallersSignal(signal: ResumeSignal): boolean {
    return !isEngineBuilt(signal) && !signal[RESUME_AUTHORITY_SERVICE];
}

/**
 * Whether an incoming resume signal ALREADY carries a completed subflow
 * child's output — the engine-built up-bubble, i.e. the signal
 * `bubbleToParent` builds with `buildSubflowResumeSignal` when a delegated
 * child finishes and continues its parent.
 *
 * The discriminator for the up-bubble's log branch, and deliberately NOT "is
 * the child run still there". On the up-bubble the child has COMPLETED, so its
 * suspension is already consumed and the `loadSuspendedRun` miss on the
 * parent's `subflow:` correlation says nothing about whether the parent
 * continues with the child's output — it only says the child is not SUSPENDED.
 * Branching on a second run lookup would move that same confusion one call
 * over; this asks the fact the message is actually about.
 *
 * The engine-built marker is load-bearing, not decoration: `output` is a
 * caller-writable field, and on this node the caller's signal is delegated
 * DOWN to the child, so shape alone would let a caller's own bag silence the
 * genuine degraded warning. Only the engine can mint the symbol.
 */
export function carriesSubflowChildOutput(signal: ResumeSignal): boolean {
    if ((signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] !== true) return false;
    const output = signal.output;
    return typeof output === 'object' && output !== null && 'output' in output;
}

/**
 * The keys of a resume signal with a reserved segment — the resume door of
 * {@link RESERVED_VARIABLE_KEY_SEGMENTS} (`./scope-key-segments.ts`): each
 * key of `output` and of `variables` (a screen's submitted inputs), as the
 * caller spelled it, `output` keys prefixed `output.`. A CALLER's signal only:
 * a signal the engine built itself ({@link ENGINE_BUILT_SIGNAL} — the `map`
 * item handoff, the cancelled-item continuation, the subflow up-bubble) is
 * exempt, as it is from the `$` rule, so a run parked before this rule, or
 * under a key the door did not judge then, still completes.
 *
 * `resume` asks this FIRST — before the screen contract reads the submitted
 * values (a `visibleWhen` is evaluated over them) and before
 * {@link applyResumeSignal} folds anything — so a refused signal folds
 * nothing and the pause stays live. {@link applyResumeSignal} refuses the same
 * keys too, so no caller of the chokepoint can fold one.
 */
export function reservedResumeSignalKeys(signal: ResumeSignal): string[] {
    if ((signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] === true) return [];
    const keys: string[] = [];
    for (const key of Object.keys(signal.output ?? {})) {
        if (hasReservedVariableKeySegment(key)) keys.push(`output.${key}`);
    }
    for (const key of Object.keys(signal.variables ?? {})) {
        if (hasReservedVariableKeySegment(key)) keys.push(key);
    }
    return keys;
}

/**
 * Fold a resume signal into a run's variable map — **the one place a signal
 * reaches those variables** (#3853 follow-up).
 *
 * It exists as a chokepoint rather than three open-coded loops because the
 * shape of this seam is what produced two separate escapes: the map item
 * handoff was forgeable through `variables`, and — once that was guarded at the
 * route — through `output`, which lands under `${nodeId}.${key}` and so reaches
 * the very same `<mapNodeId>.$mapItemDone`. Guarding one field at a time
 * invites the next field. Every caller-supplied write now passes here, and a
 * new signal field is checked by construction.
 *
 * @returns the rejected key names (already in their final, prefixed form).
 *   Empty ⇒ every write was applied. An engine-built signal
 *   ({@link ENGINE_BUILT_SIGNAL}) is exempt: `bubbleToParent` legitimately
 *   writes the handoff keys, and it is not reachable from a transport. The
 *   signal is never absent here — `resume` normalises a missing one to `{}`
 *   (commit 7307191db), which folds nothing and rejects nothing.
 */
export function applyResumeSignal(
    variables: Map<string, unknown>,
    signal: ResumeSignal,
    nodeId: string,
): string[] {
    const trusted = (signal as Record<symbol, unknown>)[ENGINE_BUILT_SIGNAL] === true;
    const rejected: string[] = [];
    // `output` is merged under the suspended node's id, so downstream edges
    // branch on it exactly as for a normally-executed node.
    const output = signal.output ?? {};
    // Bare flow variables — a `screen` node's collected inputs land under their
    // plain names so downstream CEL envelopes, text-slot holes and conditions
    // read them directly (e.g. `new_assignee` → update_record fields).
    const inputs = signal.variables ?? {};

    for (const [name, value] of [
        ...Object.entries(output).map(([key, sent]) => [`${nodeId}.${key}`, sent] as const),
        ...Object.entries(inputs),
    ]) {
        if (trusted) break;
        if (isEngineVariable(name)) rejected.push(name);
        // The record of a step's answers, in the spelling that nests it.
        else if (namesAnsweredRecord(value)) rejected.push(`${name} (it holds a \`$answered\` key)`);
    }
    // No key with a reserved segment from a caller's signal (see
    // {@link reservedResumeSignalKeys}, which `resume` asks first).
    rejected.push(...reservedResumeSignalKeys(signal));
    // Reject as a whole — never a partial application.
    if (rejected.length) return rejected;

    // A caller's `output` takes only places the run does not hold, and is
    // recorded as the step's answer (`./step-answers.ts`).
    if (isCallersSignal(signal)) writeAnswer(variables, nodeId, output);
    else writeStepOutput(variables, nodeId, output);
    for (const [name, value] of Object.entries(inputs)) variables.set(name, value);
    return [];
}

/**
 * A run paused at a node, awaiting {@link AutomationEngine.resume} (ADR-0019).
 *
 * Held in an in-memory hot cache and — when a {@link SuspendedRunStore} is
 * configured — mirrored to durable storage so the pause survives a process
 * restart. Every field is JSON-serializable (the engine's variable `Map` is
 * snapshotted as a plain object) so the whole record round-trips through a
 * store.
 */
export interface SuspendedRun {
    runId: string;
    flowName: string;
    /**
     * [ADR-0150 D8 row R8, #31696] The package whose flow `flowName` names —
     * `sys_automation_run.flow_package` — absent for a flow no package holds.
     * The engine stamps it on every write and resumes a stored run by
     * `(flowName, flowPackage)`, so a paused run of one package's flow never
     * continues on another package's flow of that name.
     */
    flowPackage?: string;
    /** The author's `FlowSchema.version` integer, for display only: two bodies can carry one number. */
    flowVersion?: number;
    /**
     * [#28405, ADR-0146 D9 item 4] The content identity of the definition this
     * run is executing: `hashSpec(body, 'flow')` of the body that was handed
     * to {@link AutomationEngine.registerFlow}, the checksum
     * `sys_metadata_history` keys a stored flow's versions by. A resume
     * continues on the body with this identity, not on whatever is registered
     * under {@link flowName} now (see `resolveResumeTarget`).
     *
     * Absent on a row written before this field existed, and for a definition
     * that could not be hashed: such a run resumes on the registered flow, as
     * every run did before.
     */
    flowChecksum?: string;
    /** The node the run paused at; resume continues from its out-edges. */
    nodeId: string;
    /**
     * Registry type of the node that produced the pause (`approval`, `screen`,
     * `wait`, …), captured at suspend time. Keys the resume gate (#3801): the
     * descriptor's `resumeAuthority` decides whether a raw
     * {@link AutomationEngine.resume} is a legitimate continuation, and a type
     * that declares none is refused rather than assumed open (#5561).
     *
     * Recorded on the suspension rather than re-derived from the live flow so
     * the gate reflects what actually paused the run — a flow republished
     * mid-pause cannot re-type the node out from under it. Optional: rows
     * persisted before this field existed have none, and the gate falls back
     * to the flow definition for those.
     */
    nodeType?: string;
    /** Snapshot of the flow variable map at suspend time. */
    variables: Record<string, unknown>;
    steps: StepLogEntry[];
    context: AutomationContext;
    startedAt: string;
    startTime: number;
    /**
     * [#32284] The run's wait clock: the milliseconds it had spent EXECUTING
     * (its age at this pause minus every earlier pause) when it paused here.
     * Nothing executes while the run is parked, so at any later instant the
     * run's total wait is its age minus this — which is how one number sums
     * every pause of a run that suspends, resumes and suspends again
     * ({@link waitOfPausedRun}), and why a restore that re-arms a consumed
     * pause needs no clock of its own: the snapshot carries this value, and
     * the time from the pause to the restore is wait like the rest of it.
     *
     * Set at every site that builds a suspension ({@link activeMsAtPause});
     * carried unchanged by every re-save of the SAME pause (`{ ...run }`).
     * Absent on a suspension recorded before this field existed, or by a
     * host store that does not round-trip it: such a run's `waitMs` is not
     * recorded rather than guessed.
     */
    activeMs?: number;
    correlation?: string;
    /** Screen the run paused on (screen-flow runtime), for re-fetch + UI render. */
    screen?: ScreenSpec;
    /**
     * On a pause kept for a restore, or put back by one: the result the run it
     * waited for had handed over when a later step failed. The next resume of
     * the restored pause takes it, once. Absent when no result was handed over
     * (the run it waited for failed or was cancelled), and on every other
     * pause. A host store returns it as it was saved; where it does not, the
     * resume after a restore is refused, not given an empty result.
     */
    handedOver?: HandedOverResult;
    /**
     * The organization the stored row names, set by a store that read it off
     * one ({@link SuspendedRunStore.organizationOf} answers it). Absent on a
     * run no store read back, and where the row names none.
     */
    organizationId?: string;
}

/**
 * [#32284] The `activeMs` a suspension records: the run's age at the pause
 * minus the wait it has already accumulated. `undefined` when that wait is not
 * known (the run's previous pause carried no clock), so an unknown wait is
 * never turned into a precise-looking number further on.
 */
export function activeMsAtPause(elapsedMs: number, waitMs: number | undefined): number | undefined {
    return waitMs === undefined ? undefined : Math.max(0, elapsedMs - waitMs);
}

/**
 * [#32284] A paused run's total wait at the moment its pause ENDS — a resume
 * consumes it, or the run is cancelled, failed or settled where it waits, or a
 * restore records it paused again: its age then (`elapsedMs`, measured from
 * `startTime` like `durationMs`) minus the time it had spent executing when it
 * paused. `undefined` for a suspension with no clock ({@link SuspendedRun.activeMs}).
 *
 * Clamped at zero: `startTime` may have been stamped by another replica's
 * clock, and a published `waitMs` is never negative.
 */
export function waitOfPausedRun(run: Pick<SuspendedRun, 'activeMs'>, elapsedMs: number): number | undefined {
    return typeof run.activeMs === 'number' ? Math.max(0, elapsedMs - run.activeMs) : undefined;
}

/**
 * Pluggable durable store for suspended runs (ADR-0019). The engine persists a
 * {@link SuspendedRun} on suspend and deletes it on terminal completion; on
 * {@link AutomationEngine.resume} of a run not in the in-memory cache (e.g.
 * after a process restart) it rehydrates from here.
 *
 * The default is purely in-memory (no store); a host wires a DB-backed store
 * (`ObjectStoreSuspendedRunStore`, on `sys_automation_run`) for production /
 * serverless deployments where the process hibernates between suspend and
 * resume.
 */
/**
 * A terminal run summary persisted as durable run history (completed / failed)
 * for the "Runs" observability surface — distinct from a live {@link SuspendedRun}.
 */
/**
 * [#15223] The terminal states a run can be RECORDED in — the durable
 * run-history vocabulary, declared ONCE because three sites have to agree on
 * it: the writer (`RunModule#recordLog`'s terminal predicate),
 * the reader (`ObjectStoreSuspendedRunStore`'s row gate) and the stored
 * column (`sys_automation_run.status`, whose `Field.select` options and
 * retention `onlyWhen` scope enumerate the same members). A second copy of
 * this list is how a widened writer ends up with rows a reader filters away.
 *
 * These are exactly the `ExecutionStatus` members (`@objectstack/spec`) that
 * mean "this run has stopped and will not resume". `paused`, `running`,
 * `pending` and `retrying` are live states with no history row.
 *
 * [#15788] `refused` joins them, and the reason it was ABSENT is the reason it
 * is here now: this list may only enumerate values something can write, and
 * until lane 2 of the #14945 ruling landed, nothing could — the spec declared
 * the member and `executeNode` returned on every `end` node without reading its
 * config. `ExtensionsModule#executeNode` now produces it, so all three
 * sites widen together, in this change. ⛔ A refusal is NOT a failure: nothing
 * threw, the flow evaluated successfully and said no, and the authored reason
 * rides beside the status as `refusalMessage` rather than in `error`.
 *
 * [#25235] `missed` joins them on the same terms, in the same change as its one
 * producer ({@link AutomationEngine.recordMissedRun}): a scheduled due time
 * that passed while the kernel was not ticking, recorded by the next kernel.
 * It is a terminal that never started — nothing ran and nothing will — so it
 * is history, aged out like the rest, and ⛔ never a failure either.
 */
export const TERMINAL_RUN_STATUSES = ['completed', 'failed', 'cancelled', 'timed_out', 'refused', 'missed'] as const;

/** One member of {@link TERMINAL_RUN_STATUSES}. */
export type TerminalRunStatus = (typeof TERMINAL_RUN_STATUSES)[number];

/** Whether `status` is one of {@link TERMINAL_RUN_STATUSES}. */
export function isTerminalRunStatus(status: unknown): status is TerminalRunStatus {
    return (TERMINAL_RUN_STATUSES as readonly unknown[]).includes(status);
}

export interface RunRecord {
    runId: string;
    flowName: string;
    /** [ADR-0150 D8 row R8, #31696] As {@link SuspendedRun.flowPackage}. */
    flowPackage?: string;
    flowVersion?: number;
    /**
     * The terminal state this run reached, as the engine observed it.
     *
     * [#15223] This declared `'completed' | 'failed'` — TWO members — while
     * `RunModule#recordLog`'s own terminal predicate admitted
     * FOUR and `ExecutionStatus` (`@objectstack/spec`) declared them all.
     * Both ends folded: the write mapped everything that was not `completed`
     * to `failed`, and the read mapped everything that was not `failed` to
     * `completed`. The information was not hidden by that, it was DESTROYED
     * at write time, so the same run read `cancelled` in-process (`getRun`
     * prefers the ring entry) and `failed` after a restart or a ring
     * eviction.
     *
     * ⛔ The narrowing was INHERITED, not chosen — recorded here so the next
     * reader does not re-derive it. Nothing was paying for it: the column is a
     * `Field.select` that stores the string whatever its width, so there was
     * no storage cost to buy, and neither file stated a reason. It is simply
     * older than what it had to carry — the durable history row (#2585)
     * predates `cancelRun` (ADR-0044), and `timed_out` was in the spec's
     * vocabulary the whole time. ⛔ Do not re-narrow it to make a downstream
     * `switch` exhaustive; widen the switch.
     */
    status: TerminalRunStatus;
    startedAt: string;
    startTime?: number;
    /** When the run reached its terminal state. */
    finishedAt?: string;
    durationMs?: number;
    /**
     * [#32284] The run's {@link ExecutionLogEntry.waitMs}, persisted beside
     * `durationMs` (`sys_automation_run.wait_ms`) so a run read back after a
     * restart or a ring eviction still says how much of its duration was
     * waiting. Absent on a row written before the column existed.
     */
    waitMs?: number;
    /** Failure reason for a `failed` run — what a designer needs to fix it. */
    error?: string;
    /**
     * [#15788] The rendered refusal, set only when {@link status} is
     * `'refused'` — the `end` node's `message` template interpolated against
     * the run's variables at the moment the run reached it, so the stored text
     * names the record (`Refused: Acme Corp is a confirmed duplicate`).
     *
     * ⛔ Deliberately NOT folded into {@link error}, which would have needed no
     * new column: a refusal is not a failure, and a reader that finds authored
     * text in `error` has been told the run broke. The ruling is explicit that
     * the two are distinct, so the row carries them in distinct places — the
     * same reason `#15223` refused to keep folding `cancelled` into `failed`.
     */
    refusalMessage?: string;
    /**
     * The node this record is ABOUT. On an ordinary terminal record: the run's
     * last step. On a stranded run's record — `consumedSuspension` present, or
     * `consumedSuspensionDropped` — the PAUSE node, the node the consumed
     * snapshot re-arms, because the object store rebuilds the snapshot's node
     * from this one column and there is no other (#13937: written as the last
     * step, a restore from the row re-armed the run at the node that threw and
     * the next resume skipped it). The node that threw is still where the Runs
     * surface reads it: the last entry of `steps`, and `error`.
     */
    nodeId?: string;
    /**
     * [#10101] The ACTING context's tenant (`AutomationContext.tenantId`),
     * copied onto the record by `RunModule#recordLog` — the ruled
     * FALLBACK for the persisted `organization_id`, never the primary. The
     * primary is the SUBJECT record's own organization, which the DB-backed
     * store resolves from {@link RunRecord.triggerRecord} through the shared
     * platform-row resolver (`@objectstack/metadata-core`, the cloud#1395
     * Option A ruling) at write time. Before #10101 nothing set this field at
     * all, so every terminal history row persisted `organization_id = NULL`.
     */
    organizationId?: string | null;
    userId?: string | null;
    /**
     * Trigger attribution — **why** this run ran (#7533), flattened here the
     * same way `userId` already is (it, too, is a field of the run's trigger
     * block). Persisted as `sys_automation_run` COLUMNS so the durable history
     * answers the two questions the in-memory log answers:
     *
     *   - `triggerType` — 'record-after-update' / 'schedule' / 'api' / … Before
     *     this existed the terminal row carried no trigger information at all,
     *     so a scheduled run, a webhook intake and a record change became
     *     indistinguishable rows the moment the process restarted: the durable
     *     copy of the history was strictly LESS informative than the volatile
     *     one.
     *   - `triggerObject` / `triggerRecordId` — the record that caused the run.
     *
     * All optional: rows written before #7533 have none, and absent must read
     * as "not recorded", never as "no trigger".
     */
    triggerType?: string;
    triggerObject?: string;
    triggerRecordId?: string;
    /**
     * [ADR-0138] The run's origin, the run log's `trigger.metadata.origin`:
     * `'guest'` for a run that began for the guest principal, absent for
     * every other run and on a row written before the column existed
     * (`sys_automation_run.trigger_origin`).
     */
    triggerOrigin?: 'guest';
    /**
     * [#10101] The triggering record SNAPSHOT (`AutomationContext.record`),
     * carried for the store's write-time subject-organization resolution — the
     * same snapshot the suspended-run row resolves from, so a run's paused row
     * and its terminal row agree by construction. A write-time INPUT, not a
     * column: the DB-backed store reads the resolved organization column off
     * it and persists only `organization_id`. Absent for triggers that carry
     * no record (a plain scheduled sweep has no one subject), in which case
     * the acting-context fallback ({@link RunRecord.organizationId}) stands —
     * fabricating an acting organization for schedule/api triggers stays
     * vetoed (cloud#1395 Option C).
     */
    triggerRecord?: Record<string, unknown>;
    /**
     * Bounded per-node step log (see `RunModule#compactStepsForHistory`),
     * so "which node blew up?" survives a restart. Optional — history rows
     * written before this field existed have none.
     */
    steps?: StepLogEntry[];
    /**
     * #4354: the run's selected / acted / skipped rollup, computed from the
     * un-compacted step log. Persisted alongside `steps` so the Runs surface
     * and an operator's `selected > 0 AND acted = 0` alert both read exact
     * counts, not counts inferred from the 200 steps that survived compaction.
     * Optional — rows written before this field existed have none, and an
     * absent summary must never be read as "this run did nothing".
     */
    summary?: FlowRunSummary;
    /**
     * [#13909] The suspension this run's resume CONSUMED before the downstream
     * node threw — written only on that one path, so its presence is itself the
     * statement "this `failed` run had a pause and no longer has one".
     *
     * It rides the terminal row because that is the only durable artefact the
     * failure leaves: `forgetSuspendedRun` deleted the paused row before
     * `traverseNext` ran, and this row's `variables_json` / `context_json` /
     * `screen_json` columns already exist and were simply never written on
     * terminal rows (`sys_automation_run` says so at the field itself). No new
     * column, no new status value, no new table.
     *
     * Cleared by the next terminal record for the same run — a restored run
     * that resumes to completion upserts this row without a snapshot — so
     * "restorable" cannot outlive the condition it describes.
     *
     * ⛔ Not a run state. See {@link ConsumedSuspension}.
     */
    consumedSuspension?: SuspendedRun;
    /**
     * The checksum of the flow body the run ran ({@link SuspendedRun.flowChecksum}),
     * stamped on the run's context where it starts (`./run-flow-checksum.ts`)
     * and carried here from it, so a finished run still says which body it ran
     * after a restart or a re-registration of its flow. Absent for a run whose
     * context carries none (its body could not be hashed, it was parked
     * before the stamp and its suspension pinned none, or it resumed on
     * another body once the one it started on could no longer be found), for
     * a record that carries {@link consumedSuspension} (a strand can be
     * restored, and its row's `flow_checksum` is that pause's pin, not this),
     * and on rows written before this field existed.
     */
    flowChecksum?: string;
    /**
     * [#13937] The store could not persist the snapshot this run had — the
     * object store DROPS one over its row byte budget rather than truncating
     * it — and says so, with the pause it belonged to. Present exactly when a
     * snapshot existed and `consumedSuspension` is absent for THAT reason, so
     * a reader can tell "dropped" from "the run moved on": a terminal record
     * with neither field is a run that reached a terminal state which was not
     * a strand (completed, cancelled, cascade-failed), or never paused at all.
     * {@link AutomationEngine.restoreConsumedSuspension} honours a hot copy of
     * the same pause on this reading, and without one refuses naming the
     * budget. A store that cannot persist a snapshot MUST record it this way:
     * writing nothing reads as the run having moved on.
     */
    consumedSuspensionDropped?: ConsumedSuspensionDropNotice;
}

/**
 * [#13937] What a store records in place of a consumed-suspension snapshot it
 * could not persist — see {@link RunRecord.consumedSuspensionDropped}.
 */
export interface ConsumedSuspensionDropNotice {
    /** Size of the snapshot's JSON columns together, in bytes. */
    bytes: number;
    /** The store's budget the snapshot was over, in bytes. */
    budget: number;
    /** The pause the dropped snapshot belonged to — its identity, not its state. */
    nodeId?: string;
    correlation?: string;
}

/**
 * A suspension that a resume CONSUMED and then failed downstream of — the input
 * {@link AutomationEngine.restoreConsumedSuspension} puts back (#13909).
 *
 * `resumeInternal` consumes the suspension **before** running downstream nodes,
 * so a node that merely throws throws with the pause already gone and the catch
 * arm records the run `failed`. There is then no suspension left to resume —
 * and, before this journal existed, nothing anywhere to rebuild one from: the
 * durable paused row is deleted at consumption and the terminal history row
 * carries no `variables` / `context` / `screen` at all.
 *
 * ⛔ **This is not a run state.** The run's RECORDED status is `failed`
 * (`ExecutionStatus`, the run-row vocabulary, is unchanged) and this is a
 * SNAPSHOT of a deleted row, kept so a deliberate operator action can restore
 * it. What the condition is CALLED was settled by the #13937 shape-4 ruling
 * (maintainer 2026-09-01): `'stranded'`, on {@link AutomationResult.status}
 * (#14384) — and the catch arm that writes this journal is the one exit that
 * stamps it, so "a snapshot exists" and "the result said stranded" are one
 * fact stated twice.
 */
export interface ConsumedSuspension {
    /**
     * The suspension exactly as it stood when the resume consumed it —
     * VERBATIM: the resume signal is not folded in and the failed attempt's
     * steps are not included. See
     * {@link AutomationEngine.restoreConsumedSuspension} for why that is the
     * only shape that is safe to put back.
     */
    run: SuspendedRun;
    /** When the resume that consumed it recorded its downstream failure. */
    consumedAt: string;
    /** The downstream failure that left the run terminal and unresumable. */
    error: string;
    /**
     * [#13937] Whether THIS process's own history write for the strand reached
     * the store: `'pending'` while the fire-and-forget write is in flight,
     * `'landed'` once the store accepted it (the row now describes this strand
     * — as a snapshot, or as a drop notice), `'failed'` when it threw, absent
     * when no store writes history at all. The engine's own memory of what the
     * store was handed — the #13617 exception, for this journal: a row the
     * store never received says nothing about this copy, so
     * {@link AutomationEngine.restoreConsumedSuspension} reads a snapshot-less
     * row as "the run moved on" only when this is `'landed'`.
     */
    persisted?: 'pending' | 'landed' | 'failed';
}

/**
 * [#15556] What `SubflowBubbleModule#bubbleToParent` records — under the
 * CHILD's own run id — when resuming that child's completion up-bubbles into
 * a PARENT that consumed its suspension and then failed downstream. Read once
 * via {@link AutomationEngine.takeSubflowParentStrand}: exported only so the
 * class's public method can name its return type in this file's declaration
 * output, never re-exported from this package's index — the shape a consumer
 * reads is this file's own return value, not a type it imports.
 *
 * Recorded on exactly the arm {@link AutomationResult.status} calls
 * `'stranded'` — never on `RESUME_IN_PROGRESS` / `STORE_UNAVAILABLE`, which
 * stay the functional degradation #15556's ruling left alone.
 */
export interface SubflowParentStrand {
    /** The run that is actually stranded — the PARENT, never the child that just completed. */
    runId: string;
    /** Always `true`: the one arm that records an entry is the one the engine journals a repair snapshot for. */
    repairable: true;
    /** The parent's own downstream failure text, verbatim — `resumeInternal`'s `error` for that run. */
    error: string;
    /**
     * [#34638] The refusal the parent's downstream step met, as the parent's
     * own result reported it (`AutomationResult.innerRefusal`, ruling B′ on
     * #24914) — so the caller that reads this strand can tell WHY the parent
     * stopped, as the thrown `RESUME_FAILED` tells it for a run's own strand
     * (#34579). Absent when the parent stranded on a fault that met no
     * refusal; ⛔ never synthesised from {@link error}'s text.
     */
    innerRefusal?: FlowInnerRefusal;
    /** [#34638] That refusal's producer-marked end-user text (`AutomationResult.userMessage`), verbatim; absent when none was marked. */
    userMessage?: string;
}

/**
 * Why {@link AutomationEngine.restoreConsumedSuspension} declined (#13909).
 *
 * Every value is EARNED BY A SPECIFIC OBSERVATION, not by a catch-all "bad
 * input" arm: an operator whose repair is refused has to be able to tell "this
 * run is fine" from "this run is beyond this verb" from "I could not read the
 * store", because the remedy differs for each.
 *
 *  - `'RESTORE_IN_PROGRESS'` — another restore of this run is already running
 *    in this process. The in-process half of the idempotence guarantee.
 *  - `'RESUME_IN_PROGRESS'` — a resume is running for this run RIGHT NOW.
 *    ⚠️ The subtle one: "suspension gone, no terminal row yet" is exactly what
 *    a resume in flight looks like, so re-arming one of those races the live
 *    resume — the traversal would finish and record `completed` while a paused
 *    row it knows nothing about survives.
 *  - `'RUN_SUSPENDED'` — a live suspension already exists. The run is already
 *    resumable, so there is nothing to restore; this is also what a second
 *    restore of an already-restored run answers, in this process or after a
 *    restart, or by a restore in another process at the same moment, over a
 *    store that parks only-if-absent.
 *  - `'STORE_UNAVAILABLE'` — the durable store could not be read, so whether a
 *    suspension is live is UNKNOWN. Refused rather than guessed: reading an
 *    outage as "no suspension" is the one mistake that mints a second pause.
 *  - `'RUN_COMPLETED'` — the run finished. Nothing to exit from.
 *  - `'RUN_CANCELLED'` — the run was cancelled (ADR-0044). A restore would
 *    undo a decision somebody made on purpose.
 *  - `'NO_CONSUMED_SUSPENSION'` — the run exists, but no consumed suspension
 *    is available for it: it never paused, or its snapshot is gone (no store
 *    configured and the in-memory journal evicted it, or a later terminal
 *    record cleared it). Usually a terminal (`failed`) run, but this arm also
 *    answers when the log's last word on the run is non-terminal
 *    (`running` / `pending`) — the fall-through does not require terminality.
 *    Deliberately does NOT claim which cause —
 *    nothing in the engine can tell those apart, and the result's `reason`
 *    names the status actually observed instead of overclaiming.
 *  - `'RUN_NOT_FOUND'` — no record of this run at all.
 */
export type SuspensionRestoreRefusal =
    | 'RESTORE_IN_PROGRESS'
    | 'RESUME_IN_PROGRESS'
    | 'RUN_SUSPENDED'
    | 'STORE_UNAVAILABLE'
    | 'RUN_COMPLETED'
    | 'RUN_CANCELLED'
    | 'NO_CONSUMED_SUSPENSION'
    | 'RUN_NOT_FOUND';

/**
 * [#15222] What ONE run of a nested chain got out of a chain restore — see
 * {@link SuspensionRestoreResult.chain}.
 *
 * The same fields the top-level result carries for the run the operator named,
 * per member, and deliberately no more: a member is either re-armed or refused
 * for one of this verb's own reasons, and WHY it was part of the chain is
 * structural (its `$parentRunId`, its nested correlation), not a further
 * outcome to enumerate.
 *
 * ⛔ It carries no status word, and must not grow one. A cascade-failed
 * ancestor is not `'stranded'` — that is the resume result of a run that
 * consumed its OWN pause and then threw downstream, and nothing re-arms an
 * ancestor by resuming it. Its repairability is this entry and the journal
 * behind it.
 */
export interface ChainRestoreEntry {
    runId: string;
    /** `true` only when a suspension was put back for this run by THIS call. */
    restored: boolean;
    /** Absent exactly when `restored` is `true`. */
    refusal?: SuspensionRestoreRefusal;
    /** One sentence naming what was observed for this run — always present. */
    reason: string;
    /** This run's flow / node, when it was re-armed. */
    flowName?: string;
    nodeId?: string;
}

/**
 * Outcome of {@link AutomationEngine.restoreConsumedSuspension} (#13909).
 *
 * Deliberately NOT an {@link AutomationResult}: this verb does not execute a
 * flow, and its refusal vocabulary is its own. Folding it into the platform
 * result type would put eight new codes into a contract every transport reads.
 * The condition this verb exits from IS platform vocabulary since the #13937
 * shape-4 ruling — `AutomationResult.status: 'stranded'`, stamped by the
 * resume that stranded the run — but the repair's own outcome stays here.
 */
export interface SuspensionRestoreResult {
    /** `true` only when a suspension was actually put back by THIS call. */
    restored: boolean;
    runId: string;
    /** Absent exactly when `restored` is `true`. */
    refusal?: SuspensionRestoreRefusal;
    /** One sentence naming what was observed — always present, both ways. */
    reason: string;
    /** The restored run's flow / node, when one was restored. */
    flowName?: string;
    nodeId?: string;
    /** When the resume that consumed the restored suspension failed. */
    consumedAt?: string;
    /**
     * [#15222] Every run this call re-armed when the named run was part of a
     * NESTED chain — leaf-first, including the named run itself, each with its
     * own outcome.
     *
     * **Absent for a flat run**, which is the whole compatibility story: a
     * single-run strand answers exactly what it always answered, and the six
     * fields above always describe the run the CALLER NAMED, wherever in the
     * chain that run sits.
     *
     * Present means the repair was a chain repair: a stranded descendant's
     * cascade consumed each ancestor's pause too, all of them were journalled,
     * and this call put every one of them back in a fixed order — deepest
     * first, so no ancestor becomes resumable before the run it is parked
     * awaiting is parked again.
     */
    chain?: ChainRestoreEntry[];
}

/**
 * [#15358] What {@link AutomationEngine.inspectConsumedSuspension} answers:
 * would {@link AutomationEngine.restoreConsumedSuspension} have a consumed
 * suspension to put back for this run? READ from the same two witnesses that
 * verb reads, and re-arming nothing.
 *
 * Every arm is earned by its own observation, and the three negative ones are
 * deliberately not folded into one boolean — a consumer that branches on
 * `repairable` alone reads the middle one wrong in both directions:
 *
 *  - `repairable: true` — a consumed-suspension snapshot is held for the run,
 *    in this process's hot journal or on the durable terminal row (`witness`
 *    says which). The restore verb re-arms it.
 *  - `'SNAPSHOT_DROPPED'` — the run DID strand, but the store could not
 *    persist the snapshot (over its row budget — the row says so,
 *    {@link RunRecord.consumedSuspensionDropped}) and THIS process holds no
 *    hot copy of it. Repairable only by the process that stranded it, while
 *    that process is still running; the restore verb refuses it here naming
 *    the budget. ⛔ Neither "unrepairable" nor "never a strand".
 *  - `'NO_CONSUMED_SUSPENSION'` — neither witness holds anything: the run
 *    reached a terminal state that was NOT a strand (completed, cancelled,
 *    cascade-failed — `failSuspendedRun` consumes an ancestor's pause and
 *    journals nothing), never paused at all, or DID strand and its snapshot
 *    is no longer held (the journal evicted a copy whose write never landed;
 *    the run was restored and then finished; a store class without
 *    `loadTerminal`, after a restart). Deliberately does not claim which:
 *    nothing in the engine can tell those apart, and the restore verb's own
 *    refusal text names the same three.
 *  - `'RUN_SUSPENDED'` — a live suspension exists, so the run is resumable
 *    already (typically: it was restored). Nothing to repair.
 */
export type ConsumedSuspensionInspection =
    | {
        repairable: true;
        runId: string;
        flowName: string;
        /**
         * The pause a restore would re-arm — its identity, the pair
         * {@link SuspendedRunStore.claimSuspension} compares.
         */
        nodeId: string;
        correlation?: string;
        /** Which of the two witnesses answered (see the restore verb's read). */
        witness: 'journal' | 'durable';
        /** When the resume that consumed the suspension failed. */
        consumedAt: string;
    }
    | { repairable: false; runId: string; reason: 'RUN_SUSPENDED'; nodeId: string }
    | { repairable: false; runId: string; reason: 'SNAPSHOT_DROPPED'; dropped: ConsumedSuspensionDropNotice }
    | { repairable: false; runId: string; reason: 'NO_CONSUMED_SUSPENSION' };

/**
 * [#14333] Where a suspension was parked when the caller READ it — the
 * condition a {@link SuspendedRunStore.claimSuspension} compare-and-set is
 * taken against.
 *
 * Both fields come off the {@link SuspendedRun} the caller loaded, never off
 * live engine state: the whole point is to ask the shared store whether the
 * row still says what this replica last saw it say.
 */
export interface SuspensionParkedAt {
    /** The node the row said the run was parked at. */
    nodeId: string;
    /**
     * The correlation the pausing executor minted, when the row carries one.
     * A store compares it only when it is set: a row persisted with no
     * correlation has nothing to compare, and the node condition still holds.
     */
    correlation?: string;
}

/**
 * [#14333] What {@link SuspendedRunStore.claimSuspension} answers.
 *
 * Three values, not a boolean, because "I cannot express this condition" is a
 * different fact from "you lost" — and an implementation that answered `false`
 * for it would stall every resume, while one that answered `true` would offer
 * no guarantee while claiming one. The third value is how a store says so out
 * loud; the engine turns it into a declared, one-time degradation.
 */
export type SuspensionClaimOutcome =
    /** THIS call consumed the durable row — the caller owns the advance. */
    | 'claimed'
    /** The row was already gone, or had moved on — another advance won it. */
    | 'lost'
    /** This store cannot express the condition; no guarantee was offered. */
    | 'unsupported';

/**
 * [#14333] What `SuspensionModule#claimAdvance` concluded — the engine's
 * reading of a {@link SuspensionClaimOutcome} once the cases a store never
 * sees are folded in (no store attached, a run the store never accepted, a
 * store that cannot express the condition, a store that could not be reached).
 * Module-private: it is a control-flow verdict, not a contract.
 */
export type AdvanceClaim =
    | { kind: 'claimed' }
    | { kind: 'lost' }
    | { kind: 'unguarded' }
    | { kind: 'unavailable'; message: string };

export interface SuspendedRunStore {
    /** Persist (insert or replace) a suspended run. */
    save(run: SuspendedRun): Promise<void>;
    /** Load a suspended run by id, or `null` if not stored. */
    load(runId: string): Promise<SuspendedRun | null>;
    /**
     * [#43126] The suspended runs stored under these ids, in one read; an id
     * with no stored run has no entry in the answer. An implementation MUST
     * answer every such run or throw, as {@link listByFlow} does: a run left
     * out reads as "not suspended", and the engine drops its own held copy of
     * that run, as it does after a {@link load} that answers `null`.
     *
     * OPTIONAL: a store without it is asked through {@link load}, once per run.
     */
    loadMany?(runIds: readonly string[]): Promise<SuspendedRun[]>;
    /**
     * Which of `runIds` {@link loadMany} would answer, without the runs. A run
     * left out is asked for through {@link load}. OPTIONAL: without it every
     * run is.
     */
    parkedIds?(runIds: readonly string[]): Promise<string[]>;
    /** Remove a suspended run's durable record (idempotent). */
    delete(runId: string): Promise<void>;
    /**
     * The organization this store files `run` under, `null` when it names
     * none: the value of the row's own organization column, answered from the
     * run without a read. The doors that continue a paused run check the
     * caller's membership against it.
     *
     * The run log asks it of a finished run's context too, whose terminal row
     * the store stamps from the same inputs.
     *
     * OPTIONAL: a store that stamps no organization leaves it out, and the
     * run's acting tenant (`context.tenantId`) answers instead.
     */
    organizationOf?(run: Pick<SuspendedRun, 'context' | 'organizationId'>): string | null;
    /** List all currently-stored suspended runs. */
    list(): Promise<SuspendedRun[]>;
    /**
     * [#20725] Every currently-stored suspended run of the named flows —
     * COMPLETE. An implementation MUST answer every such run or throw; ⛔ it
     * never answers a capped page, because its caller decides a write on what
     * is ABSENT from the answer (the ADR-0126 §7.3 disable guard: "does this
     * caller still hold a parked run?"), and a truncated answer reads as "no".
     *
     * OPTIONAL: a store without it is read through {@link list}, whose own
     * contract above is "all" — so the question is answered either way; this
     * member is how a store with a large table asks for a few flows' rows
     * instead of enumerating every run in the deployment.
     */
    listByFlow?(flowNames: readonly string[]): Promise<SuspendedRun[]>;
    /**
     * The newest `limit` paused runs of one flow whose row names one of
     * `organizations`; a `null` among them stands for the rows that name none.
     * What the run history serves a bounded reader
     * (`./run-organization-scope.ts`, which judges every row again).
     *
     * OPTIONAL: a store without it is read through {@link listByFlow}, else
     * {@link list}, and the rows are narrowed there.
     */
    listPausedWithin?(flowName: string, limit: number, organizations: ServedOrganizations): Promise<SuspendedRun[]>;
    /**
     * [#14333] CONDITIONALLY consume a suspension: remove the durable record
     * only if it is still parked where the caller read it — "delete only if
     * still at node N".
     *
     * This is the cross-replica half of the resume idempotency guard. The
     * engine's own `resuming` set is per-PROCESS, so two decisions on one run
     * arriving in the same instant on two replicas each pass their own check,
     * both read the same fresh row, and both traverse forward — running every
     * downstream side effect twice. The compare-and-set belongs where the
     * shared state lives, so it lives here.
     *
     * The condition, normatively: the stored row for `runId` is still parked
     * at `parkedAt.nodeId`, AND — when `parkedAt.correlation` is set — still
     * carries that correlation. An implementation MUST perform the test and
     * the removal as ONE atomic operation against the shared state; a read
     * followed by a separate delete re-opens the very window this closes.
     *
     * OPTIONAL, and its absence is a DECLARED degradation rather than a silent
     * one: the engine says once per store that the advance guarantee is
     * in-process only and then resumes exactly as it did before this member
     * existed. Same posture as {@link FlowDispatchStore}'s missing-ledger
     * branch — a weakened guarantee is announced, never assumed.
     */
    claimSuspension?(runId: string, parkedAt: SuspensionParkedAt): Promise<SuspensionClaimOutcome>;
    /**
     * Persist a TERMINAL run (completed / failed) as durable history for the
     * "Runs" observability surface. Optional — the in-memory / test defaults
     * still work without it. Implementations MUST key history rows separately
     * from live suspended runs (which are keyed by raw `runId`, status
     * `paused`, and deleted on completion) so the two lifecycles never collide.
     */
    recordTerminal?(record: RunRecord): Promise<void>;
    /**
     * Newest terminal run-history records for a flow (for the Runs tab). With
     * `organizations`, the newest whose row names one of them; a `null` among
     * them stands for the rows that name none. A store that ignores the
     * argument is still read correctly, at the price of wider windows: the reader judges every record again and asks for more until its
     * page is full (`./run-organization-scope.ts`).
     */
    listHistory?(flowName: string, limit: number, organizations?: ServedOrganizations): Promise<RunRecord[]>;
    /**
     * Load one terminal run-history record by its raw `runId`, or `null` when
     * none is stored. Backs {@link AutomationEngine.getRun}'s durable fallback
     * so "open a past failed run" works after a restart.
     */
    loadTerminal?(runId: string): Promise<RunRecord | null>;
    /**
     * [#25235] The per-flow cap on terminal history rows this store enforces
     * at write time, as configured; `0` when the cap is disabled. Optional — a
     * store that does not say is read as declaring none. Read by
     * {@link AutomationEngine.missedRunLimit}.
     */
    readonly maxTerminalRunsPerFlow?: number;
}
