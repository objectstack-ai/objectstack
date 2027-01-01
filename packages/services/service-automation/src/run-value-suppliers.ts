// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who supplied the values a run works on (`value-suppliers.ts`,
 * `@objectstack/core`), kept with the run.
 *
 * The list rides on the run's context under an engine-owned key. No node
 * writes the context, no resume reaches it, and no door copies the key from a
 * request, so nothing but this module sets it. It is stored with a parked run.
 *
 *  - A run with no parent begins with its starter: the person, agent or guest
 *    that started it or whose write fired it, or nobody on a positive mark. One
 *    fired by a write of another run begins with that run's whole list, which
 *    rides on the run's data context (`resolveRunDataContext`).
 *  - A `subflow` or `map` child begins with its parent's whole list.
 *  - A resume that carries data adds whoever sent it, as the door said. One
 *    that carries data and whose door said nothing adds `unknown`.
 *  - A child's end hands its list up, with the outputs it hands over.
 *
 * Who is added later is kept with the step of the run their values came in at,
 * so that a step can leave out one whose values cannot be in what it reads
 * (`value-reach.ts`, {@link suppliersWhoCanReach}). Whoever a run begins with is
 * never left out, and a called run begins with its caller's whole list.
 */

import {
    STARTED_BY_KEY,
    mergeValueSuppliers,
    readValueSuppliers,
    valueSupplierOf,
    valueSuppliersOn,
    type ValueSupplier,
} from '@objectstack/core';
import type { FlowParsed } from '@objectstack/spec/automation';
import type { AutomationContext, ResumeSignal } from '@objectstack/spec/contracts';
import type { StepLogEntry } from './engine-run-log.js';
import { isEngineBuilt } from './engine-resume.js';
import { hasParentRun, isResumed } from './root-run.js';
import { runBeganForGuest, runGuestOrganization } from './runtime-identity.js';
import { canReach, landsWhereShown, type SlotReads } from './value-reach.js';
import {
    VALUE_SUPPLIERS_CONTEXT_KEY,
    placedValueSuppliers,
    stampedValueSuppliers,
    storedSuppliers,
    withSuppliersAt,
} from './value-suppliers-key.js';

/** The definition the run follows, on the context of a resumed segment. A symbol: a store never holds it. */
const FOLLOWED_FLOW = Symbol('objectstack.automation.followedFlow');

/** On an engine-built signal: the suppliers of the run whose end it tells. */
const CHILD_SUPPLIERS = Symbol('objectstack.automation.resume.childValueSuppliers');

/** The steps a run can pause at. */
const PAUSING_STEPS: ReadonlySet<string> = new Set(['screen', 'wait', 'approval', 'approval_revise', 'subflow', 'map']);

const UNKNOWN: ValueSupplier = { kind: 'unknown' };

/** Who started the run of `context`, which no decision has moved to another user. */
function starterOf(context: AutomationContext | undefined): ValueSupplier[] {
    const told = (context as Record<string, unknown> | undefined)?.[STARTED_BY_KEY];
    const starters = told === undefined
        ? [valueSupplierOf(context?.startedBySystem === true ? { ...context, isSystem: true } : context)]
        : readValueSuppliers(Array.isArray(told) && told.length > 0 ? told : [told])!;
    // A run a guest's write began is the guest's, whoever else it names.
    return runBeganForGuest(context) && !starters.some(({ kind }) => kind === 'guest')
        ? mergeValueSuppliers([{ kind: 'guest', ...runGuestOrganization(context) }], starters.filter(({ kind }) => kind === 'person' || kind === 'agent'))
        : starters;
}

/** Who supplied the values of the run of `context`. Never empty. */
export function runValueSuppliers(context: AutomationContext | undefined): readonly ValueSupplier[] {
    const list = stampedValueSuppliers(context);
    return list && list.length > 0 ? list : [UNKNOWN];
}

/**
 * The suppliers of the run of `context` whose values can be in what a slot of
 * a step reads: everybody the run began with, and of those who came later the
 * ones for whom it is not told that they cannot.
 */
export function suppliersWhoCanReach(context: AutomationContext | undefined, slot: SlotReads): readonly ValueSupplier[] {
    const placed = placedValueSuppliers(context);
    const flow = (context as { [FOLLOWED_FLOW]?: FlowParsed } | undefined)?.[FOLLOWED_FLOW];
    if (!placed || placed.length === 0 || !flow) return runValueSuppliers(context);
    return placed.filter(({ at }) => at === undefined || at.some((step) => canReach(flow, step, slot))).map(({ supplier }) => supplier);
}

/** Stamp the list a run begins with onto its own context, at run setup. */
export function stampValueSuppliers(runContext: AutomationContext): void {
    const begins = hasParentRun(runContext) ? (stampedValueSuppliers(runContext) ?? [UNKNOWN]) : starterOf(runContext);
    (runContext as Record<string, unknown>)[VALUE_SUPPLIERS_CONTEXT_KEY] = begins;
    // The caller's own, where it was resumed.
    delete (runContext as { [FOLLOWED_FLOW]?: FlowParsed })[FOLLOWED_FLOW];
}

/**
 * The list of a run parked before runs kept one: its starter, where its record
 * shows that nobody has resumed it. Its record names no resumer, so for every
 * other such run, and for a child, whose parents it does not tell of, one more
 * supplier is `unknown`.
 */
function suppliersOfEarlierRun(run: { context: AutomationContext; steps: readonly StepLogEntry[] }): ValueSupplier[] {
    const { context, steps } = run;
    const decided = Object.prototype.hasOwnProperty.call(context ?? {}, 'triggerUserId');
    const pausedBefore = steps.slice(0, -1).some((step) => PAUSING_STEPS.has(step.nodeType));
    if (decided || pausedBefore || isResumed(context) || hasParentRun(context)) return [UNKNOWN];
    return starterOf(context);
}

const hasValues = (bag: Record<string, unknown> | undefined): boolean => Object.keys(bag ?? {}).length > 0;

/** Whom `signal` adds: a called run's suppliers, or whoever sent the data it carries. */
function addedBy(signal: ResumeSignal): readonly ValueSupplier[] {
    const ofChild = (signal as Record<symbol, unknown>)[CHILD_SUPPLIERS];
    if (isEngineBuilt(signal)) return Array.isArray(ofChild) ? (ofChild as ValueSupplier[]) : [];
    if (!hasValues(signal.variables) && !hasValues(signal.output)) return [];
    return valueSuppliersOn(signal) ?? [UNKNOWN];
}

/**
 * `context`, the segment's own copy of what `run` was stored with, with the
 * suppliers `signal` adds. `flow` is the definition the run goes on with, and
 * `undefined` where that is not known to be the one it followed so far: nothing
 * tells then what became of the values it holds.
 */
export function withResumeSuppliers(
    context: AutomationContext,
    run: { context: AutomationContext; steps: readonly StepLogEntry[]; nodeId: string },
    signal: ResumeSignal,
    flow: FlowParsed | undefined,
): AutomationContext {
    const before = placedValueSuppliers(run.context) ?? suppliersOfEarlierRun(run).map((supplier) => ({ supplier }));
    const added = addedBy(signal);
    const at = flow && landsWhereShown(flow, run.nodeId, signal.variables) ? run.nodeId : undefined;
    const suppliers = withSuppliersAt(flow ? before : before.map(({ supplier }) => ({ supplier })), added, at);
    return { ...context, [VALUE_SUPPLIERS_CONTEXT_KEY]: storedSuppliers(suppliers), [FOLLOWED_FLOW]: flow } as AutomationContext;
}

/**
 * Hand `suppliers` up on `signal`, the parent resume the engine built for a
 * run that ended. Returns `signal`.
 */
export function handUpSuppliers(signal: ResumeSignal, suppliers: readonly ValueSupplier[] | undefined): ResumeSignal {
    return Object.assign(signal, { [CHILD_SUPPLIERS]: suppliers ?? [UNKNOWN] });
}

/** The suppliers a called run's end handed up on `signal`, for the result kept with the pause. */
export function handedUpSuppliers(signal: ResumeSignal): ValueSupplier[] | undefined {
    return readValueSuppliers((signal as Record<symbol, unknown>)[CHILD_SUPPLIERS]);
}
