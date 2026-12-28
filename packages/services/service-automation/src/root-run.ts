// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 Execution item 7, "The root run"] The run a tree of runs was
 * started on, and the run that carries a run's record, handed to every run of
 * the tree at any depth.
 *
 * A child run (a `subflow` body or a `map` item) knows its IMMEDIATE parent
 * only: the engine links it upward by `$parentRunId`, and nothing on the child
 * names the run at the top of the tree. A consumer that has to tell which runs
 * belong to one whole approval (the approvals plugin, which records both runs
 * on every request it opens) cannot walk those links itself: the plugin's
 * reader of a run does not answer a run's context. So the engine stamps both
 * on the run's context, where every node executor receives them:
 *
 *  - **the root run** (`$rootRun`): the run the tree was started on. A run with
 *    no parent is its own root, stamped at start (`execute()` and every retry
 *    attempt of it); a child carries its parent's over, because a `subflow` or
 *    `map` node builds the child's context from its own, and the stamp rides
 *    that copy and every suspension of it;
 *  - **the record run** (`$recordRun`): the highest run, from this run up,
 *    over which the record does not change. It is the root run, or the `map`
 *    item run whose item is itself a record (the `map` node hands that item to
 *    the child as its `record`). A `subflow` child, and a `map` item that is
 *    not a record, inherit their parent's record and so its record run. One
 *    whole approval can carry several records (one per `map` item); the record
 *    run tells them apart, where the root run cannot;
 *  - a run parked before these stamps existed carries neither key, and gets
 *    both when the engine resumes it, derived in one walk of its links to its
 *    parents ({@link deriveRunLinks}).
 *
 * A key present with the value `null` means the engine stamped the run and
 * could not place it (its tree could not be read whole): such a run is not
 * derived again on every resume, and a child it starts inherits the `null`.
 *
 * The stamp also keeps the record that set the whole tree off
 * (`$triggeringRecord`, {@link triggeringRecordOfRun}).
 *
 * The keys are plain strings, not symbols: a suspended run's context crosses
 * JSON on its way to the durable store and back, and a symbol does not.
 */

import type { TriggeringRecord } from '@objectstack/core';
import { recordChangeTriggerHookEvents } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { SystemFieldName } from '@objectstack/spec/system';

/**
 * The run a tree of runs was started on. Every member is the root run's own,
 * whichever run of the tree reads it.
 */
export interface RootRun {
    /** The root run's id. Equal to the reading run's own id on the root run itself. */
    runId: string;
    /** The key the engine files the root run's flow under (its slot key, `SuspendedRun.flowName`). */
    flowName: string;
    /**
     * The object the root run was started on (its context's `object`, whether
     * or not a record rides with it), or `null` for a root run that names none
     * (a batch sign-off that hands a `map` its items). Never a `map` item's
     * object: an item run's own `object` names its item.
     */
    object: string | null;
    /** When the root run started (ISO 8601), as its run history records it. */
    startedAt: string;
}

/**
 * The run that carries a run's record: the highest run, from that run up,
 * over which the record does not change. The root run, or a `map` item run
 * whose item is a record.
 */
export interface RecordRun {
    /** The record run's id. */
    runId: string;
    /** The object the record run's context names (`object`, with or without a record id), or `null` when it names none. */
    object: string | null;
    /** The id of the record it carries, or `null` for a run on no record. */
    recordId: string | null;
}

/** The context key the root run rides on. Engine-owned, like `$parentRunId`. */
export const ROOT_RUN_CONTEXT_KEY = '$rootRun';
/** The context key the steps ride on that judge whether a run goes on (./resume-judges.ts). Engine-owned as well. */
export const PASSED_STEPS_CONTEXT_KEY = '$passedSteps';
/** The context key the record run rides on. Engine-owned, like `$parentRunId`. */
export const RECORD_RUN_CONTEXT_KEY = '$recordRun';
/** The context key the record that set the tree off rides on, `null` for none. Engine-owned as well. */
export const TRIGGERING_RECORD_CONTEXT_KEY = '$triggeringRecord';
/** The context key that says a run goes on after a pause ({@link markResumed}). Engine-owned as well. */
const RESUMED_CONTEXT_KEY = '$resumed';

const MAX_DERIVATION_HOPS = 32;

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value !== '';
}

function nullableString(value: unknown): value is string | null {
    return value === null || isNonEmptyString(value);
}

/** The root run `context` carries, when it carries a well-formed one. */
export function readRootRun(context: unknown): RootRun | undefined {
    const raw = (context as Record<string, unknown> | undefined)?.[ROOT_RUN_CONTEXT_KEY] as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== 'object') return undefined;
    if (!isNonEmptyString(raw.runId) || !isNonEmptyString(raw.flowName) || !isNonEmptyString(raw.startedAt)) return undefined;
    if (!nullableString(raw.object)) return undefined;
    return { runId: raw.runId, flowName: raw.flowName, object: raw.object, startedAt: raw.startedAt };
}

/** The record run `context` carries, when it carries a well-formed one. */
export function readRecordRun(context: unknown): RecordRun | undefined {
    const raw = (context as Record<string, unknown> | undefined)?.[RECORD_RUN_CONTEXT_KEY] as Record<string, unknown> | null | undefined;
    if (!raw || typeof raw !== 'object') return undefined;
    if (!isNonEmptyString(raw.runId) || !nullableString(raw.object) || !nullableString(raw.recordId)) return undefined;
    return { runId: raw.runId, object: raw.object, recordId: raw.recordId };
}

/**
 * Whether the engine has stamped `context` at all: `false` only for a run
 * parked before root runs were stamped, whose context carries no key.
 */
export function isRunLinkStamped(context: unknown): boolean {
    return context != null && typeof context === 'object' && ROOT_RUN_CONTEXT_KEY in context;
}

/** Whether `context` is a child run's: linked upward by `$parentRunId`, as the engine's own readers read it. */
export function hasParentRun(context: unknown): boolean {
    return isNonEmptyString((context as { $parentRunId?: unknown } | undefined)?.$parentRunId);
}

/** The record a run's context names: its object and its record's id, each `null` when absent. */
export function recordOf(context: unknown): { object: string | null; recordId: string | null } {
    const ctx = context as { object?: unknown; record?: { id?: unknown } } | undefined;
    const id = ctx?.record?.id;
    return {
        object: isNonEmptyString(ctx?.object) ? ctx.object : null,
        recordId: isNonEmptyString(id) ? id : typeof id === 'number' ? String(id) : null,
    };
}

export function sameRecord(a: { object: string | null; recordId: string | null }, b: { object: string | null; recordId: string | null }): boolean {
    return a.object === b.object && a.recordId === b.recordId;
}

/**
 * The hook events (`afterUpdate`) that the trigger word on `context` stands
 * for; none for a run no record change started. A record-change run's `event`
 * is its flow's own word (`record-after-update`), never the name of the hook,
 * and a run this one starts inherits it.
 */
export function triggerHookEventsOf(context: { event?: unknown } | undefined): string[] {
    const event = context?.event;
    return typeof event === 'string' ? recordChangeTriggerHookEvents(event) : [];
}

/**
 * `context`, of a run that goes on after a pause, with the mark that says so.
 * The runs it starts from here inherit the mark. The record change that
 * started the tree was answered when the run paused, so no save waits for it.
 */
export function markResumed<C extends AutomationContext | undefined>(context: C): C {
    return { ...context, [RESUMED_CONTEXT_KEY]: true } as unknown as C;
}

/** Whether the run of `context`, or a run that started it, went on after a pause ({@link markResumed}). */
export function isResumed(context: object | undefined): boolean {
    return (context as Record<string, unknown> | undefined)?.[RESUMED_CONTEXT_KEY] === true;
}

/**
 * The stored record a run with no parent was started on. `undefined` where its
 * context names no object or no record id: a schedule, a webhook, whose body is
 * a request's own words, a start by name; for a record its caller could not
 * read ({@link AutomationContext.recordLoadDenied}); and before the record is
 * created.
 */
function startedOn(context: AutomationContext): TriggeringRecord | undefined {
    const { object, recordId } = recordOf(context);
    if (object === null || recordId === null || context.recordLoadDenied) return undefined;
    const events = triggerHookEventsOf(context);
    // `record-before-write` is a create or an update; only an update has a row before it.
    if (events.includes('beforeInsert') && !context.previous) return undefined;
    const company = events.some((name) => name.endsWith('Delete')) ? context.record?.[SystemFieldName.OWNING_COMPANY_ID] : undefined;
    return { object, id: recordId, ...(isNonEmptyString(company) ? { deletedCompany: company } : {}) };
}

/**
 * [ADR-0117] The record that set off the tree of runs `context` belongs to,
 * which a record that a `runAs: 'system'` run creates takes its company from
 * (`triggering-record.ts`, `@objectstack/core`). Never an item of a `map` step,
 * though the item's run carries the item as its `record`.
 *
 * The engine keeps it on the context when a run starts ({@link stampRootRun}).
 * Without the key (a run parked before it existed) the run's own record
 * answers, except below a `map` step, where that may be the item: none then.
 */
export function triggeringRecordOfRun(context: AutomationContext): TriggeringRecord | undefined {
    const carried = context as AutomationContext & { $triggeringRecord?: TriggeringRecord | null; $parentMapNode?: unknown };
    if (carried[TRIGGERING_RECORD_CONTEXT_KEY] !== undefined) return carried[TRIGGERING_RECORD_CONTEXT_KEY] ?? undefined;
    return carried.$parentMapNode ? undefined : startedOn(context);
}

function recordRunOf(runId: string, context: unknown): RecordRun {
    return { runId, ...recordOf(context) };
}

/**
 * Stamp a starting run's own context (the run context the engine built for
 * it, never the caller's) with its root run and its record run.
 *
 * A run with no parent is its own root and its own record run, whatever an
 * incoming context carried: that context's tree is not this run's. A child
 * keeps the root it inherited from its parent's context, and its parent's
 * record run where it carries the same record, else is its own record run. A
 * child whose parent could not be placed (no root, or a `null` one) is stamped
 * `null` on both: a child is never mistaken for a root.
 *
 * A run with no parent also keeps the record it was started on, and a child
 * the one its parent's context hands it ({@link triggeringRecordOfRun}).
 */
export function stampRootRun(
    runContext: object,
    self: { runId: string; flowName: string; startedAt: string },
): void {
    const stamped = runContext as Record<string, unknown>;
    if (hasParentRun(runContext)) {
        const inheritedRoot = readRootRun(runContext);
        if (!inheritedRoot) {
            stamped[ROOT_RUN_CONTEXT_KEY] = null;
            stamped[RECORD_RUN_CONTEXT_KEY] = null;
            return;
        }
        stamped[ROOT_RUN_CONTEXT_KEY] = inheritedRoot;
        const inheritedRecord = readRecordRun(runContext);
        stamped[RECORD_RUN_CONTEXT_KEY] = inheritedRecord && sameRecord(inheritedRecord, recordOf(runContext))
            ? inheritedRecord
            : recordRunOf(self.runId, runContext);
        return;
    }
    delete stamped[PASSED_STEPS_CONTEXT_KEY];
    delete stamped[RESUMED_CONTEXT_KEY];
    stamped[TRIGGERING_RECORD_CONTEXT_KEY] = startedOn(runContext as AutomationContext) ?? null;
    stamped[ROOT_RUN_CONTEXT_KEY] = {
        runId: self.runId,
        flowName: self.flowName,
        object: recordOf(runContext).object,
        startedAt: self.startedAt,
    } satisfies RootRun;
    stamped[RECORD_RUN_CONTEXT_KEY] = recordRunOf(self.runId, runContext);
}

/** The parked runs {@link deriveRunLinks} reads: a run's id, the key its flow is filed under, its context and its start. */
export interface ParkedRunLink {
    runId: string;
    flowName: string;
    context: AutomationContext;
    startedAt: string;
}

/**
 * What {@link deriveRunLinks} found for a run that carries no stamp.
 *
 *  - `derived`: the root run, read off the top of the run's chain of parents
 *    (or off the first parent that already carries one), and the record run,
 *    the highest run of that chain over which the record does not change;
 *  - `unplaced`: a parent the chain names is not parked, or the chain is
 *    longer than any nesting the engine runs, so the run's tree cannot be
 *    read whole. `reason` says why.
 *
 * A parked run's parent that the store cannot READ is neither: the loader's
 * throw propagates, so the caller can refuse the resume before it consumes
 * anything, and the identical resume can be retried.
 */
export type RunLinkDerivation =
    | { kind: 'derived'; rootRun: RootRun; recordRun: RecordRun }
    | { kind: 'unplaced'; reason: string };

/**
 * Derive the root run and the record run of a parked run that carries no
 * stamp: a run parked before the engine stamped them. One walk of the run's
 * `$parentRunId` links through the parked runs (a parent stays parked at its
 * `subflow` or `map` node while its child is parked). `load` must be the
 * STRICT loader: it answers `null` only for a run that is not parked, and
 * throws when the store cannot be read.
 */
export async function deriveRunLinks(
    run: ParkedRunLink,
    load: (runId: string) => Promise<ParkedRunLink | null>,
): Promise<RunLinkDerivation> {
    let current = run;
    let recordRun: RecordRun | undefined;
    for (let hops = 0; hops <= MAX_DERIVATION_HOPS; hops++) {
        if (hops > 0) {
            const carried = readRootRun(current.context);
            if (carried) {
                return {
                    kind: 'derived',
                    rootRun: carried,
                    recordRun: recordRun ?? readRecordRun(current.context) ?? recordRunOf(current.runId, current.context),
                };
            }
        }
        if (!hasParentRun(current.context)) {
            return {
                kind: 'derived',
                rootRun: {
                    runId: current.runId,
                    flowName: current.flowName,
                    object: recordOf(current.context).object,
                    startedAt: current.startedAt,
                },
                recordRun: recordRun ?? recordRunOf(current.runId, current.context),
            };
        }
        const parentId = (current.context as { $parentRunId: string }).$parentRunId;
        const parent = await load(parentId);
        if (!parent) {
            return { kind: 'unplaced', reason: `its parent run '${parentId}' is not parked` };
        }
        if (recordRun === undefined && !sameRecord(recordOf(current.context), recordOf(parent.context))) {
            recordRun = recordRunOf(current.runId, current.context);
        }
        current = parent;
    }
    return { kind: 'unplaced', reason: `its chain of parent runs is longer than ${MAX_DERIVATION_HOPS} links` };
}
